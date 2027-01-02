import * as THREE from "three";
import { beforeAll, describe, expect, it, vi } from "vitest";
import manifoldModule from "manifold-3d";
import { lostItsColors } from "@/components/workplane/groupColorsAsPaint";
import { exportColorOrder, groupedShape } from "@/lib/editorBooleans";
import { articulateShapes, normalizeFlexiOptions } from "@/lib/flexiJoints";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { normalizePaintTool } from "@/lib/paint";
import { paintBrushStroke } from "@/lib/paintMesh";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";
import { runMcpAction } from "./helpers/mcpActionHarness";

const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/editorMeshCore")>()),
  getManifoldRuntime: () => kernel.runtime,
}));

beforeAll(async () => {
  kernel.runtime = manifoldModule().then((runtime) => {
    runtime.setup();
    rememberManifoldRuntime(runtime);
    return runtime;
  });
  await kernel.runtime;
});

function makeBox(id: string, extra: Partial<WorkplaneShape> = {}): WorkplaneShape {
  return canonicalizeShape({
    id,
    name: id,
    kind: "box",
    color: "#ef4444",
    x: 0,
    z: 0,
    elevation: 0,
    size: 80,
    width: 80,
    depth: 20,
    height: 12,
    rotation: 0,
    ...extra,
  });
}

describe("Audit gp58-04: Flexi joints report cleared paint and multicolor colors", () => {
  it("detects cleared paint on articulated painted bodies and reports paintRemoved through MCP flexi_joints", async () => {
    const raw = makeBox("flexi-painted");
    const stroke = paintBrushStroke(
      raw,
      [
        { point: new THREE.Vector3(-4, 12, 0), normal: new THREE.Vector3(0, 1, 0) },
        { point: new THREE.Vector3(4, 12, 0), normal: new THREE.Vector3(0, 1, 0) },
      ],
      normalizePaintTool({ mode: "brush", color: "#2563eb", diameter: 6 }),
    )!;
    const painted = canonicalizeShape({ ...raw, paint: [stroke] });

    const articulated = await articulateShapes([painted], normalizeFlexiOptions({ joints: 2 }));
    expect(articulated.links?.length).toBe(3);
    const bundle = canonicalizeShape({ ...groupedShape(articulated.links!)!, groupOperation: "bundle" });
    expect(lostItsColors(painted, bundle)).toBe(true);
    expect(exportColorOrder([painted])).toHaveLength(2);
    expect(exportColorOrder([bundle])).toHaveLength(1);

    const mcpWithPaint = await runMcpAction("flexi_joints", { ids: [painted.id] }, {
      mcpObjectIds: (v: unknown) => (Array.isArray(v) ? v : v ? [v] : []),
      currentShapes: () => [painted],
      normalizeFlexiOptions,
      mcpShapeSummary: (s: unknown) => s,
      makeFlexi: async () => ({ ok: true, id: bundle.id, joints: 2, links: 3, swing: 30, axis: "x", bend: "side", paintRemoved: true }),
    });
    expect(mcpWithPaint.paintRemoved).toBe(true);

    const mcpPlain = await runMcpAction("flexi_joints", { ids: [raw.id] }, {
      mcpObjectIds: (v: unknown) => (Array.isArray(v) ? v : v ? [v] : []),
      currentShapes: () => [raw],
      normalizeFlexiOptions,
      mcpShapeSummary: (s: unknown) => s,
      makeFlexi: async () => ({ ok: true, id: bundle.id, joints: 2, links: 3, swing: 30, axis: "x", bend: "side", paintRemoved: false }),
    });
    expect(mcpPlain.paintRemoved).toBeUndefined();
  });
});
