// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getShapeProperties } from "@/components/workplane/ShapeInspector";
import { patchFromInspector } from "@/components/WorkplaneViewport";
import { meshForShape } from "@/lib/editorMeshCore";
import { hingePlan } from "@/lib/hingeGeometry";
import { makeShapeFromAsset, toolbarShapeAssets } from "@/lib/shapeCatalog";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";
import { openMcpEditor, prepareBrowser } from "./helpers/mcpRealEditor";

vi.mock("@/components/WorkplaneViewport", async (original) => ({ ...(await original<object>()), WorkplaneViewport: () => null }));
vi.setConfig({ testTimeout: 60000 });

let editor: Awaited<ReturnType<typeof openMcpEditor>> | null = null;
beforeAll(async () => { prepareBrowser(); await import("@/components/LayerlingEditor"); }, 240000);
afterEach(async () => { await editor?.close(); editor = null; });

function defaultHinge(): WorkplaneShape {
  const asset = toolbarShapeAssets.find((entry) => entry.kind === "hinge")!;
  return makeShapeFromAsset(asset);
}

function meshDepth(shape: WorkplaneShape) {
  const mesh = meshForShape(shape)!;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [, , z] of mesh.vertices) {
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return maxZ - minZ;
}

type Dims = { width: number; depth: number; height: number };
const dimsOf = (res: Awaited<ReturnType<NonNullable<typeof editor>["run"]>>) => (res.data?.object as { dimensions?: Dims } | undefined)?.dimensions;

describe("Audit gp58-20: hinge carries open width along with knuckle diameter", () => {
  it("raises open width (depth) in Shape Inspector when knuckle diameter exceeds it", () => {
    const start = defaultHinge();
    expect(start.depth).toBe(40);
    expect(start.height).toBe(8);

    let applied: Partial<WorkplaneShape> = {};
    let options: Parameters<typeof patchFromInspector>[2];
    const props = getShapeProperties(start, (patch, opts) => {
      applied = patch;
      options = opts;
    }, DEFAULT_WORKPLANE_WORKSPACE);
    const heightProp = props.find((prop) => prop.id === "height") as { onChange: (value: number) => void };
    heightProp.onChange(55);

    const next = { ...start, ...patchFromInspector(start, applied, options, false, null) } as WorkplaneShape;
    expect(next.height).toBe(55);
    expect(next.depth).toBeGreaterThanOrEqual(55);
    expect(meshDepth(next)).toBeCloseTo(next.depth!, 2);

    // Open width field enforces min >= knuckle diameter when narrowed back down.
    let depthApplied: Partial<WorkplaneShape> = {};
    const nextProps = getShapeProperties(next, (patch) => { depthApplied = patch; }, DEFAULT_WORKPLANE_WORKSPACE);
    const lengthProp = nextProps.find((prop) => prop.id === "length") as { min: number; onChange: (value: number) => void };
    expect(lengthProp.min).toBeGreaterThanOrEqual(55);
    lengthProp.onChange(20);
    expect(depthApplied.depth).toBeGreaterThanOrEqual(55);
  });

  it("carries open width along in MCP create_shape and update_object without changing saved designs", async () => {
    const saved: WorkplaneShape = { ...defaultHinge(), id: "saved-hinge", width: 40, depth: 40, height: 55 };
    // Saved hinge loads with its original plan & mesh unchanged.
    expect(hingePlan(saved).depth).toBe(40);

    editor = await openMcpEditor([saved]);

    // Changing an unrelated property on a saved hinge leaves its stored depth untouched.
    const recolored = await editor.run("update_object", { id: "saved-hinge", color: "#ff0000" });
    expect(recolored.ok).toBe(true);
    expect(dimsOf(recolored)?.depth).toBe(40);

    // Creating a hinge via MCP with height > default depth carries depth along.
    const created = await editor.run("create_shape", { kind: "hinge", height: 55 });
    expect(created.ok).toBe(true);
    expect(dimsOf(created)?.height).toBe(55);
    expect(dimsOf(created)?.depth).toBeGreaterThanOrEqual(55);

    // Updating a default hinge's height via MCP carries depth along.
    const base = await editor.run("create_shape", { kind: "hinge" });
    const baseId = base.data!.object!.id;
    const grown = await editor.run("update_object", { id: baseId, height: 55 });
    expect(grown.ok).toBe(true);
    expect(dimsOf(grown)?.height).toBe(55);
    expect(dimsOf(grown)?.depth).toBeGreaterThanOrEqual(55);

    // Narrowing depth below knuckle diameter via MCP clamps to >= height.
    const narrowed = await editor.run("update_object", { id: baseId, depth: 20 });
    expect(narrowed.ok).toBe(true);
    expect(dimsOf(narrowed)?.depth).toBeGreaterThanOrEqual(55);
  });
});
