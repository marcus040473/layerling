import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { OcctKernel } from "occt-wasm";
import { getManifoldRuntime, setManifoldAssetBase } from "@/lib/editorMeshCore";
import { GRIDFINITY_GRID, gridfinitySize } from "@/lib/gridfinityGeometry";
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
import * as readBack from "@/lib/stepReadBack";
import { exportShapesToStep } from "@/lib/stepExport";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

/*
 * Audit gp57-63 (2): Identical bodies in STEP export read-back (withBodiesThatComeBack) are checked once per exact
 * geometry key instead of re-writing and re-importing every duplicate (25 identical Gridfinity swallowtail plates).
 * Bodies differing by 0.01 mm, mirroring, modifications, rotation, pole faces, or far-from-origin pose are never merged,
 * and if a representative fails, every body in its group is checked individually.
 */

vi.mock("@/lib/stepReadBack", async (original) => {
  const real = await original<typeof readBack>();
  return { ...real, bodiesComeBack: vi.fn(real.bodiesComeBack), facettedBrep: vi.fn(real.facettedBrep) };
});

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

let cad: OcctKernel;

beforeAll(async () => {
  const { loadBrepWithOcct, occtKernel } = await import("@/lib/brepKernel");
  await loadBrepWithOcct();
  cad = occtKernel()!;
  setManifoldAssetBase(pathToFileURL(resolve("node_modules/manifold-3d") + sep).href);
  await getManifoldRuntime();
}, 60_000);

const plateSize = gridfinitySize("baseplate", { x: 1, z: 1, y: 1 }, false, GRIDFINITY_GRID, {}, true, false);

function makeSwallowtailPlate(id: string, x: number, z: number, patch: Partial<WorkplaneShape> = {}): WorkplaneShape {
  return canonicalizeShape({
    id,
    name: `Plate ${id}`,
    kind: "gridfinity",
    color: "#4a90e2",
    x,
    z,
    elevation: 0,
    size: plateSize.width,
    width: plateSize.width,
    depth: plateSize.depth,
    height: plateSize.height,
    rotation: 0,
    gridfinityType: "baseplate",
    gridfinityLip: false,
    gridfinityMagnets: false,
    gridfinitySwallowtail: true,
    ...patch,
  });
}

describe("audit gp57-63: deduplicated geometry-keyed STEP read-back in withBodiesThatComeBack", () => {
  afterEach(() => {
    vi.mocked(readBack.bodiesComeBack).mockRestore();
    vi.mocked(readBack.facettedBrep).mockRestore();
    vi.restoreAllMocks();
  });

  it("reads back only 1 representative for 25 identical Gridfinity swallowtail plates and exports all 25 valid solids", async () => {
    const plates: WorkplaneShape[] = [];
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        plates.push(makeSwallowtailPlate(`p-${r}-${c}`, c * (plateSize.width + 10), r * (plateSize.depth + 10)));
      }
    }

    const cameBackCounts: number[] = [];
    const realComeBack = (await vi.importActual<typeof readBack>("@/lib/stepReadBack")).bodiesComeBack;
    vi.mocked(readBack.bodiesComeBack).mockImplementation((kernel, bodies, step, evenUnsound) => {
      cameBackCounts.push(bodies.length);
      return realComeBack(kernel, bodies, step, evenUnsound);
    });

    const result = await exportShapesToStep(plates);
    expect(result.skipped).toEqual([]);
    expect(result.exportedCount).toBe(25);
    // All 25 identical plates must collapse to a single representative check, not 18.
    expect(cameBackCounts).toEqual([1]);

    const back = cad.importStep(await result.blob.text());
    try {
      expect(cad.subShapeCount(back, "solid")).toBe(25);
      expect(cad.isValid(back)).toBe(true);
    } finally {
      cad.release(back);
    }
  }, 120_000);

  it("never treats bodies differing by 0.01 mm, mirroring, modification, rotation, or far pose as equal", async () => {
    const realComeBack = (await vi.importActual<typeof readBack>("@/lib/stepReadBack")).bodiesComeBack;
    const recordCheckedCount = async (shapes: WorkplaneShape[]) => {
      const counts: number[] = [];
      vi.mocked(readBack.bodiesComeBack).mockImplementation((kernel, bodies, step, evenUnsound) => {
        counts.push(bodies.length);
        return realComeBack(kernel, bodies, step, evenUnsound);
      });
      const res = await exportShapesToStep(shapes);
      expect(res.skipped).toEqual([]);
      expect(res.exportedCount).toBe(shapes.length);
      return counts;
    };

    // Baseline: 2 identical translated plates -> 1 checked body
    expect(await recordCheckedCount([
      makeSwallowtailPlate("same-0", 0, 0),
      makeSwallowtailPlate("same-1", 60, 60),
    ])).toEqual([1]);

    // Differ by 0.01 mm in geometry (a cut hole shifted by 0.01 mm on one plate, or scaled by 0.01 mm)
    const basePlate = makeSwallowtailPlate("diff-base", 0, 0);
    const holeA = canonicalizeShape({
      id: "h-a", name: "HoleA", kind: "box", color: "#ef4444", hole: true,
      x: 10, z: 0, elevation: -1, size: 4, width: 4, depth: 4, height: 10, rotation: 0,
    });
    const holeB = canonicalizeShape({
      id: "h-b", name: "HoleB", kind: "box", color: "#ef4444", hole: true,
      x: 10.01, z: 0, elevation: -1, size: 4, width: 4, depth: 4, height: 10, rotation: 0,
    });
    const cutA = (await buildGroupedShapeFromSelection([basePlate, holeA], 200_000)).group!;
    const cutB = { ...(await buildGroupedShapeFromSelection([makeSwallowtailPlate("diff-base2", 0, 0), holeB], 200_000)).group!, x: 60 };
    expect(await recordCheckedCount([cutA, cutB])).toEqual([2]);

    // Differ in mirroring (mirrorX: true vs false)
    expect(await recordCheckedCount([
      makeSwallowtailPlate("mir-0", 0, 0, { mirrorX: false }),
      makeSwallowtailPlate("mir-1", 60, 0, { mirrorX: true }),
    ])).toEqual([2]);

    // Differ in a modification (magnets added on one plate)
    expect(await recordCheckedCount([
      makeSwallowtailPlate("mod-0", 0, 0),
      makeSwallowtailPlate("mod-1", 60, 0, { gridfinityMagnets: true }),
    ])).toEqual([2]);

    // Differ in oblique rotation (0° vs 37°)
    expect(await recordCheckedCount([
      makeSwallowtailPlate("rot-0", 0, 0, { rotation: 0 }),
      makeSwallowtailPlate("rot-1", 60, 0, { rotation: 37 }),
    ])).toEqual([2]);

    // Far from origin (x = 5000 mm) vs origin: spatial pose outside safe radius is never merged
    expect(await recordCheckedCount([
      makeSwallowtailPlate("far-0", 0, 0),
      makeSwallowtailPlate("far-1", 5000, 0),
    ])).toEqual([2]);
  }, 120_000);

  it("proves pole-face translation affects STEP read-back and checks each body individually when a representative fails", async () => {
    const realComeBack = (await vi.importActual<typeof readBack>("@/lib/stepReadBack")).bodiesComeBack;
    // Direct proof: a sphere grazed by a cylinder passes STEP read-back at origin, but fails after a 52 mm Y-translation.
    const mark = cad.checkpoint();
    try {
      const grazed = cad.cut(cad.makeSphere(10), cad.translate(cad.makeCylinder(4, 25), 6.0002, 0, -12.5));
      const movedY = cad.translate(cad.copy(grazed), 0, 52, 0);
      expect(realComeBack(cad, [grazed], cad.exportStep(grazed))).toBe(true);
      expect(realComeBack(cad, [movedY], cad.exportStep(movedY))).toBe(false);
    } finally {
      cad.releaseSince(mark);
    }

    // Representative failure fallback: 3 identical plates where the representative fails read-back -> all 3 must be checked individually.
    const plates = [
      makeSwallowtailPlate("fb-0", 0, 0),
      makeSwallowtailPlate("fb-1", 60, 0),
      makeSwallowtailPlate("fb-2", 120, 0),
    ];
    let callIdx = 0;
    const batchSizes: number[] = [];
    vi.mocked(readBack.bodiesComeBack).mockImplementation((_kernel, bodies, _step, evenUnsound) => {
      callIdx += 1;
      batchSizes.push(bodies.length);
      // Fail the initial representative batch check (call 1), then pass evenUnsound for plate 0 and pass individual checks for plates 1 & 2.
      if (callIdx === 1) return false;
      if (evenUnsound) return true;
      return true;
    });
    vi.mocked(readBack.facettedBrep).mockReturnValue(null);

    const res = await exportShapesToStep(plates);
    expect(res.skipped).toEqual([]);
    expect(res.exportedCount).toBe(3);
    // Call 1: representative check (size 1, failed); then plate 0 fallback (evenUnsound, size 1), plate 1 individual check (size 1), plate 2 individual check (size 1).
    expect(batchSizes).toEqual([1, 1, 1, 1]);
  }, 120_000);
});
