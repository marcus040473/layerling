import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { OcctKernel, type ShapeHandle } from "occt-wasm";
import type { SketchProfile, WorkplaneShape } from "@/types/layerling";
import { cutHoldsWhatItShould, joinHoldsAll } from "@/lib/cadFuzzyCut";
import { hasCutTurnedCurve, heldByMesh } from "@/lib/cadQuickVolume";
import { buildRevolvedSketchSolid } from "@/lib/cadSketchRevolve";
import { cadModifierProfileForShape } from "@/lib/cadProfileExtrusion";
import { profileExtrusionSolid } from "@/lib/cadProfileSolid";
import { canonicalizeShape } from "@/lib/workplaneShapes";

let cad: OcctKernel;

beforeAll(async () => {
  const wasm = join(dirname(fileURLToPath(import.meta.resolve("occt-wasm"))), "occt-wasm.wasm");
  cad = await OcctKernel.init({ wasm });
});

function makeDome(radius: number, height: number): ShapeHandle {
  const profile: SketchProfile = {
    points: [
      { id: "a", x: 0, z: 0, mode: "corner", handleIn: { x: -radius, z: 0 } },
      { id: "b", x: 0, z: height, mode: "corner", handleOut: { x: -radius, z: height } },
    ],
    segments: [
      { id: "s", startId: "a", endId: "b", kind: "line" },
      { id: "t", startId: "b", endId: "a", kind: "bezier" },
    ],
  };
  return buildRevolvedSketchSolid(cad, profile, 0, 360);
}

function spyCutTurnedCalls(kernel: OcctKernel) {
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

describe("audit gp57-51: tighten mended 2-body missing-piece limit and avoid fine-mesh chord false rejects on cuts", () => {
  afterEach(() => vi.restoreAllMocks());

  it("joinHoldsAll(mended=true) rejects a 2-body dome join missing a 0.25 mm³ bite from the larger body", () => {
    const mark = cad.checkpoint();
    try {
      const dome = makeDome(8.5, 4.2);
      const b = cad.getBoundingBox(dome, { precise: false });
      const part = cad.translate(cad.makeBox(3.5, 3.0, 3.0), b.xmax - 1.4, 0.5, -1.5);
      const realJoin = cad.fuse(cad.copy(dome), cad.copy(part));
      // Cut a ~0.22 mm³ bite from the dome (larger than heldTogether's ~0.06 mm³ slack, smaller than 10*MISSED_NUDGE*domeArea ≈ 0.31 mm³).
      const bite = cad.translate(cad.makeBox(0.85, 0.85, 0.85), b.xmin + 1.2, 0.8, -0.425);
      const wrongJoin = cad.cut(cad.copy(realJoin), cad.copy(bite));
      const missing = cad.cut(cad.copy(dome), cad.copy(wrongJoin));
      const missingVol = heldByMesh(cad, missing, true)!.volume;
      expect(missingVol).toBeGreaterThan(0.10);
      expect(missingVol).toBeLessThan(0.30);

      const calls = spyCutTurnedCalls(cad);
      const handlesBefore = cad.shapeCount;
      expect(joinHoldsAll(cad, [dome, part], realJoin, false)).toBe(true);
      expect(joinHoldsAll(cad, [dome, part], realJoin, true)).toBe(true);
      expect(joinHoldsAll(cad, [dome, part], wrongJoin, false)).toBe(false);
      expect(joinHoldsAll(cad, [dome, part], wrongJoin, true)).toBe(false);
      expect(cad.shapeCount).toBe(handlesBefore);
      expect(calls).toEqual([]);
    } finally {
      cad.releaseSince(mark);
    }
  });

  it("cutHoldsWhatItShould accepts a valid hollow cylinder vase 3-overlapping-hole cut despite inner-wall chord drift and rejects missing bites or extra lumps", () => {
    const mark = cad.checkpoint();
    try {
      const vaseShape = canonicalizeShape({
        id: "v", name: "Vase", kind: "vase", color: "#78b96b",
        x: 0, z: 0, elevation: 0, size: 24, width: 24, depth: 24, height: 32, rotation: 0,
        vase: { body: "hohl", wall: 2.2, bottom: 2.2, profile: "zylinder" },
      } as WorkplaneShape);
      const vase = profileExtrusionSolid(cad, cadModifierProfileForShape(vaseShape)!);
      const vb = cad.getBoundingBox(vase, { precise: false });
      // Cut across the hollow cylinder wall where OCCT inner-wall tessellation chord drift exceeds fineUnsure (repro of #268)
      // and also check a smaller 3-hole cut with an extra lump fused outside the body and a missing 2 mm³ bite (mended=true).
      const h1 = cad.translate(cad.makeBox(4.5, 4.5, 4.5), vb.xmax - 3.2, -1.5, 14);
      const h2 = cad.translate(cad.copy(h1), 0.7, 0.3, 0.5);
      const h3 = cad.translate(cad.copy(h1), -0.6, 0.2, 0.7);
      const holes = [h1, h2, h3];
      const validCut = cad.cutAll(cad.copy(vase), holes.map((h) => cad.copy(h)));
      expect(cad.isValid(validCut)).toBe(true);

      const t1 = cad.translate(cad.makeBox(6.0, 12.0, 4.5), vb.xmax - 4.0, -4.0, 11);
      const t2 = cad.translate(cad.copy(t1), 0.7, 0.3, 0.5);
      const t3 = cad.translate(cad.copy(t1), -0.6, 0.2, 0.7);
      const tallHoles = [t1, t2, t3];
      const tallCut = cad.cutAll(cad.copy(vase), tallHoles.map((h) => cad.copy(h)));
      expect(cad.isValid(tallCut)).toBe(true);

      // Wrong cut: extra lump fused outside the vase body (must be caught even when fineDiff is skipped for checkable cuts).
      const extraLump = cad.translate(cad.makeBox(3, 3, 3), vb.xmin - 2.0, -1.5, 14);
      const lumpCut = cad.fuse(cad.copy(validCut), cad.copy(extraLump));
      // Wrong cut: ~2 mm³ bite missing outside the holes (smaller than 10*MISSED_NUDGE*vaseArea ≈ 5.1 mm³).
      const extraBite = cad.translate(cad.makeBox(2.0, 2.0, 2.0), vb.xmin + 0.3, -1.0, 14);
      const biteCut = cad.cut(cad.copy(validCut), cad.copy(extraBite));

      const calls = spyCutTurnedCalls(cad);
      const handlesBefore = cad.shapeCount;
      expect(cutHoldsWhatItShould(cad, vase, holes, validCut, false)).toBe(true);
      expect(cutHoldsWhatItShould(cad, vase, holes, validCut, true)).toBe(true);
      expect(cutHoldsWhatItShould(cad, vase, tallHoles, tallCut, false)).toBe(true);
      expect(cutHoldsWhatItShould(cad, vase, tallHoles, tallCut, true)).toBe(true);
      expect(cutHoldsWhatItShould(cad, vase, holes, lumpCut, false)).toBe(false);
      expect(cutHoldsWhatItShould(cad, vase, holes, biteCut, false)).toBe(false);
      expect(cutHoldsWhatItShould(cad, vase, holes, biteCut, true)).toBe(false);
      expect(cad.shapeCount).toBe(handlesBefore);
      expect(calls).toEqual([]);
    } finally {
      cad.releaseSince(mark);
    }
  });
});
