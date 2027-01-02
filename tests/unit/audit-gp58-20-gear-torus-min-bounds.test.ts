// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import manifoldModule from "manifold-3d";
import { getShapeProperties } from "@/components/workplane/ShapeInspector";
import { patchFromInspector } from "@/components/WorkplaneViewport";
import { meshForShape } from "@/lib/editorMeshCore";
import { gearModuleOf, minGearModule } from "@/lib/gearGeometry";
import { exportLylProject, importLylProject } from "@/lib/lylProject";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { libraryShapeAssets, makeShapeFromAsset } from "@/lib/shapeCatalog";
import { normalizeTorusAngle } from "@/lib/torusShape";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";
import { openMcpEditor, prepareBrowser } from "./helpers/mcpRealEditor";

vi.mock("@/components/WorkplaneViewport", async (original) => ({ ...(await original<object>()), WorkplaneViewport: () => null }));
vi.setConfig({ testTimeout: 60000 });

let rt: Awaited<ReturnType<typeof manifoldModule>>;
let editor: Awaited<ReturnType<typeof openMcpEditor>> | null = null;

beforeAll(async () => {
  prepareBrowser();
  rt = await manifoldModule();
  rt.setup();
  rememberManifoldRuntime(rt);
  await import("@/components/LayerlingEditor");
}, 240000);

afterEach(async () => {
  await editor?.close();
  editor = null;
});

function applyProp(shape: WorkplaneShape, id: string, value: unknown): WorkplaneShape {
  let applied: Partial<WorkplaneShape> = {};
  let opts: Parameters<typeof patchFromInspector>[2];
  const props = getShapeProperties(shape, (p, o) => { applied = p; opts = o; }, DEFAULT_WORKPLANE_WORKSPACE);
  const prop = props.find((entry) => entry.id === id) as { onChange: (v: unknown) => void };
  prop.onChange(value);
  return { ...shape, ...patchFromInspector(shape, applied, opts, false, null) } as WorkplaneShape;
}

function manifoldCheck(shape: WorkplaneShape) {
  const mesh = meshForShape(shape)!;
  const flat = new Float32Array(mesh.faces.length * 9);
  let minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < mesh.faces.length; i += 1) {
    const [a, b, c] = mesh.faces[i];
    for (const idx of [a, b, c]) {
      const y = mesh.vertices[idx][1];
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    flat.set(mesh.vertices[a], i * 9);
    flat.set(mesh.vertices[b], i * 9 + 3);
    flat.set(mesh.vertices[c], i * 9 + 6);
  }
  const m = new rt.Mesh({ numProp: 3, vertProperties: flat, triVerts: Uint32Array.from({ length: mesh.faces.length * 3 }, (_, i) => i) });
  m.merge();
  const sol = rt.Manifold.ofMesh(m);
  try {
    return { status: sol.status(), vol: sol.volume(), sizeY: maxY - minY };
  } finally {
    sol.delete();
  }
}

type Dims = { width: number; depth: number; height: number };
const dimsOf = (res: Awaited<ReturnType<NonNullable<typeof editor>["run"]>>) =>
  (res.data?.object as { dimensions?: Dims; settings?: Record<string, unknown> } | undefined);

describe("Audit gp58-20: sensible minimum bounds for gear module and torus length/angle", () => {
  it("enforces gearModule >= 0.1 in Shape Inspector without breaking saved tiny gears", async () => {
    const gear0 = makeShapeFromAsset(libraryShapeAssets.find((a) => a.id === "gear")!);
    const gearRound = applyProp(gear0, "gearProfile", "round");
    const props = getShapeProperties(gearRound, () => {}, DEFAULT_WORKPLANE_WORKSPACE);
    const modProp = props.find((p) => p.id === "gearModule") as { min: number };
    expect(modProp.min).toBeGreaterThanOrEqual(0.1);
    expect(minGearModule(gearRound)).toBeGreaterThanOrEqual(0.1);

    const atMinMod = applyProp(gearRound, "gearModule", 0.001);
    expect(gearModuleOf({ ...atMinMod, width: atMinMod.width!, depth: atMinMod.depth! })).toBeGreaterThanOrEqual(0.1 - 1e-6);
    const chk = manifoldCheck(atMinMod);
    expect(chk.status).toBe("NoError");
    expect(chk.vol).toBeGreaterThan(1);

    const atTinyWidth = applyProp(gearRound, "width", 0.01);
    expect(gearModuleOf({ ...atTinyWidth, width: atTinyWidth.width!, depth: atTinyWidth.depth! })).toBeGreaterThanOrEqual(0.1 - 1e-6);

    // Saved tiny gear still round-trips through .lyl unchanged.
    const savedTinyGear: WorkplaneShape = { ...gearRound, id: "saved-gear", width: 0.0132, depth: 0.0132, size: 0.0132 };
    const savedBytes = await exportLylProject({
      projectName: "tiny-gear",
      createdAt: 1,
      modifiedAt: 1,
      shapes: [savedTinyGear],
      history: [],
      historyIndex: -1,
      assets: [],
      workspace: DEFAULT_WORKPLANE_WORKSPACE,
      snapGrid: 1,
      placementElevation: 0,
    });
    const restored = await importLylProject(savedBytes);
    expect(restored.shapes[0].width).toBeCloseTo(0.0132, 6);
  });

  it("enforces torus min size >= 0.2 and torusAngle >= 1 in Shape Inspector without breaking saved tori", async () => {
    const torus0 = makeShapeFromAsset(libraryShapeAssets.find((a) => a.id === "torus")!);
    const props = getShapeProperties(torus0, () => {}, DEFAULT_WORKPLANE_WORKSPACE);
    const lengthProp = props.find((p) => p.id === "length") as { min: number };
    const widthProp = props.find((p) => p.id === "width") as { min: number };
    const angleProp = props.find((p) => p.id === "torusAngle") as { min: number };
    expect(lengthProp.min).toBeGreaterThanOrEqual(0.2);
    expect(widthProp.min).toBeGreaterThanOrEqual(0.2);
    expect(angleProp.min).toBeGreaterThanOrEqual(1);

    let t = applyProp(torus0, "length", 0.01);
    t = applyProp(t, "torusAngle", 1);
    expect(t.torusAngle).toBe(1);
    // A cut of 1 degree through a tube this thin is next to nothing; from 15 degrees on it is a body.
    t = applyProp(t, "torusAngle", 15);
    expect(t.depth).toBeGreaterThanOrEqual(0.2);
    expect(t.torusAngle).toBeGreaterThanOrEqual(1);
    const chk = manifoldCheck(t);
    expect(chk.status).toBe("NoError");
    expect(chk.vol).toBeGreaterThan(1e-4);
    expect(chk.sizeY).toBeGreaterThan(0.01);

    // Saved extreme torus still loads unchanged.
    expect(normalizeTorusAngle(1)).toBe(1);
    const savedTinyTorus: WorkplaneShape = { ...torus0, id: "saved-torus", depth: 0.01, torusAngle: 1 };
    const savedBytes = await exportLylProject({
      projectName: "tiny-torus",
      createdAt: 1,
      modifiedAt: 1,
      shapes: [savedTinyTorus],
      history: [],
      historyIndex: -1,
      assets: [],
      workspace: DEFAULT_WORKPLANE_WORKSPACE,
      snapGrid: 1,
      placementElevation: 0,
    });
    const restored = await importLylProject(savedBytes);
    expect(restored.shapes[0].depth).toBeCloseTo(0.01, 6);
    expect(restored.shapes[0].torusAngle).toBe(1);
  });

  it("enforces gear and torus minimum bounds in MCP create_shape and update_object while keeping saved designs", async () => {
    const gear0 = makeShapeFromAsset(libraryShapeAssets.find((a) => a.id === "gear")!);
    const torus0 = makeShapeFromAsset(libraryShapeAssets.find((a) => a.id === "torus")!);
    const savedGear: WorkplaneShape = { ...gear0, id: "saved-g", gearProfile: "round", width: 0.0132, depth: 0.0132, size: 0.0132 };
    const savedTorus: WorkplaneShape = { ...torus0, id: "saved-t", depth: 0.01, torusAngle: 1 };

    editor = await openMcpEditor([savedGear, savedTorus]);

    // Unrelated update leaves saved designs untouched.
    const gColor = await editor.run("update_object", { id: "saved-g", color: "#123456" });
    expect(dimsOf(gColor)?.dimensions?.width).toBeCloseTo(0.0132, 6);
    const tColor = await editor.run("update_object", { id: "saved-t", color: "#123456" });
    expect(dimsOf(tColor)?.dimensions?.depth).toBeCloseTo(0.01, 6);
    expect(dimsOf(tColor)?.settings?.torusAngle).toBe(1);

    // Creating / updating a round gear with tiny size clamps module >= 0.1.
    const createdGear = await editor.run("create_shape", { kind: "gear", gearProfile: "round", width: 0.01, depth: 0.01 });
    expect(createdGear.ok).toBe(true);
    expect(dimsOf(createdGear)?.dimensions?.width).toBeGreaterThanOrEqual(1.3);

    const gId = (createdGear.data!.object as { id: string }).id;
    const shrunkGear = await editor.run("update_object", { id: gId, width: 0.01, depth: 0.01 });
    expect(shrunkGear.ok).toBe(true);
    expect(dimsOf(shrunkGear)?.dimensions?.width).toBeGreaterThanOrEqual(1.3);

    // Creating / updating a torus with depth 0.01 and torusAngle 1 clamps to >= 0.2, the angle stays.
    const createdTorus = await editor.run("create_shape", { kind: "torus", depth: 0.01, torusAngle: 1 });
    expect(createdTorus.ok).toBe(true);
    expect(dimsOf(createdTorus)?.dimensions?.depth).toBeGreaterThanOrEqual(0.2);
    expect(Number(dimsOf(createdTorus)?.settings?.torusAngle)).toBeGreaterThanOrEqual(1);

    const tId = (createdTorus.data!.object as { id: string }).id;
    const shrunkTorus = await editor.run("update_object", { id: tId, depth: 0.01, torusAngle: 1 });
    expect(shrunkTorus.ok).toBe(true);
    expect(dimsOf(shrunkTorus)?.dimensions?.depth).toBeGreaterThanOrEqual(0.2);
    expect(Number(dimsOf(shrunkTorus)?.settings?.torusAngle)).toBeGreaterThanOrEqual(1);
  });
});
