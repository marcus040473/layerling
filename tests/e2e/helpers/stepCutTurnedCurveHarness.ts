import { beforeAll, vi } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import type { OcctKernel } from "occt-wasm";
import type { SketchProfile, WorkplaneShape } from "@/types/layerling";
import { hasCutTurnedCurve, heldByMesh } from "@/lib/cadQuickVolume";
import { buildRevolvedSketchSolid } from "@/lib/cadSketchRevolve";
import { shapeFromCadMesh } from "@/lib/editorSketchCad";
import { canonicalizeShape } from "@/lib/workplaneShapes";

vi.mock("@/lib/brepKernel", async () => {
  const brep = await import("brepjs");
  const { OcctKernel } = await import("occt-wasm");
  const wasm = join(dirname(fileURLToPath(import.meta.resolve("occt-wasm"))), "occt-wasm.wasm");
  let ready: Promise<typeof brep> | null = null;
  let raw: Awaited<ReturnType<typeof OcctKernel.init>> | null = null;
  return {
    occtKernel: () => raw,
    dropOcctKernel: () => undefined,
    loadBrepWithOcct: () =>
      (ready ??= (async () => {
        const kernel = await OcctKernel.init({ wasm });
        raw = kernel;
        brep.registerKernel("occt-wasm", brep.OcctWasmAdapter.fromKernel(kernel));
        return brep;
      })()),
  };
});

export let exportShapesToStep: typeof import("@/lib/stepExport").exportShapesToStep;
export let cad: OcctKernel;

beforeAll(async () => {
  ({ exportShapesToStep } = await import("@/lib/stepExport"));
  const brepKernel = await import("@/lib/brepKernel");
  await brepKernel.loadBrepWithOcct();
  cad = brepKernel.occtKernel()!;
});

export const domeProfile: SketchProfile = {
  points: [
    { id: "a", x: 0, z: 0, mode: "corner", handleIn: { x: -8, z: 0 } },
    { id: "b", x: 0, z: 5, mode: "corner", handleOut: { x: -8, z: 5 } },
  ],
  segments: [
    { id: "s", startId: "a", endId: "b", kind: "line" },
    { id: "t", startId: "b", endId: "a", kind: "bezier" },
  ],
};

export function makeShape(overrides: Partial<WorkplaneShape>): WorkplaneShape {
  return canonicalizeShape({
    id: Math.random().toString(36).slice(2),
    name: "Shape",
    kind: "box",
    color: "#78b96b",
    x: 0,
    z: 0,
    elevation: 0,
    size: 10,
    width: 10,
    depth: 10,
    height: 10,
    rotation: 0,
    ...overrides,
  } as WorkplaneShape);
}

export function makeRevolvedShape(profile: SketchProfile, name: string): WorkplaneShape {
  const solid = buildRevolvedSketchSolid(cad, profile, 0, 360);
  const brep = cad.toBREP(solid);
  const copy = cad.copy(solid);
  const { positions, normals, indices } = cad.tessellate(copy, { linearDeflection: 0.1, angularDeflection: 0.3 });
  cad.release(copy);
  cad.release(solid);
  const source = makeShape({
    name,
    kind: "mesh",
    size: 1,
    width: 1,
    depth: 1,
    height: 1,
    sketchProfile: profile,
    sketchOperation: "revolve",
    sketchRevolve: { startAngle: 0, sweepAngle: 360, smoothness: 32 },
  });
  const built = shapeFromCadMesh(source, positions, normals, indices, brep, 0.1, 0);
  if (!built) throw new Error("shapeFromCadMesh failed");
  return built;
}

/**
 * Counts kernel getVolume / getSurfaceArea calls on shapes with a cut turned curve; answers those with heldByMesh so a failing
 * run does not spend minutes inside OCCT.
 */
export function spyCutTurnedCalls(kernel: OcctKernel) {
  const calls: string[] = [];
  const origVol = kernel.getVolume.bind(kernel);
  const origArea = kernel.getSurfaceArea.bind(kernel);
  vi.spyOn(kernel, "getVolume").mockImplementation((shape) => {
    if (!hasCutTurnedCurve(kernel, shape)) return origVol(shape);
    calls.push("getVolume");
    return heldByMesh(kernel, shape, true)?.volume ?? origVol(shape);
  });
  vi.spyOn(kernel, "getSurfaceArea").mockImplementation((shape) => {
    if (!hasCutTurnedCurve(kernel, shape)) return origArea(shape);
    calls.push("getSurfaceArea");
    return heldByMesh(kernel, shape, true)?.surface ?? origArea(shape);
  });
  return calls;
}
