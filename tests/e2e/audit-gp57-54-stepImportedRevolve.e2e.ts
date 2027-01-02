import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { OcctKernel, type ShapeHandle } from "occt-wasm";
import type { SketchProfile } from "@/types/layerling";
import { hasCutTurnedCurve, quickVolume } from "@/lib/cadQuickVolume";
import { buildRevolvedSketchSolid } from "@/lib/cadSketchRevolve";

/*
 * STEP export rewrites a revolved Bezier meridian/seam edge as a B-spline with constant azimuth `u`.
 * After STEP import, an uncut revolved dome must still be recognised as uncut so quickVolume and STEP
 * export keep using the kernel's fast exact volume instead of fine tessellation, while a genuinely cut
 * revolved dome (whose intersection B-spline crosses azimuth `u`) still triggers hasCutTurnedCurve.
 */

let cad: OcctKernel;

beforeAll(async () => {
  const wasm = join(dirname(fileURLToPath(import.meta.resolve("occt-wasm"))), "occt-wasm.wasm");
  cad = await OcctKernel.init({ wasm });
});

function makeDome(radius: number, height: number, sweep = 360): ShapeHandle {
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
  return buildRevolvedSketchSolid(cad, profile, 0, sweep);
}

describe("audit gp57-54: hasCutTurnedCurve distinguishes STEP meridian B-splines from cross-meridian cuts", () => {
  afterEach(() => vi.restoreAllMocks());

  it("treats STEP-reimported uncut 360° and 180° revolved domes as uncut without tessellation", () => {
    const mark = cad.checkpoint();
    try {
      const dome360 = makeDome(10, 7, 360);
      const dome180 = makeDome(10, 7, 180);
      const step360 = cad.importStep(cad.exportStep(dome360));
      const step180 = cad.importStep(cad.exportStep(dome180));
      const exact360 = Math.abs(cad.getVolume(dome360));
      const exact180 = Math.abs(cad.getVolume(dome180));

      const handlesBefore = cad.shapeCount;
      expect(hasCutTurnedCurve(cad, dome360)).toBe(false);
      expect(hasCutTurnedCurve(cad, step360)).toBe(false);
      expect(hasCutTurnedCurve(cad, dome180)).toBe(false);
      expect(hasCutTurnedCurve(cad, step180)).toBe(false);
      expect(cad.shapeCount).toBe(handlesBefore);

      const tessSpy = vi.spyOn(cad, "tessellate");
      expect(quickVolume(cad, step360)).toBeCloseTo(exact360, 2);
      expect(tessSpy).not.toHaveBeenCalled();
      expect(Math.abs(cad.getVolume(step180))).toBeCloseTo(exact180, 2);
    } finally {
      cad.releaseSince(mark);
    }
  });

  it("still flags a revolved dome cut by a cylinder or box, both native and after STEP round-trip", () => {
    const mark = cad.checkpoint();
    try {
      const dome = makeDome(10, 7, 360);
      const cyl = cad.translate(cad.makeCylinder(3, 20), 2, -2, 0);
      const box = cad.translate(cad.makeBox(4, 20, 4), 2, -2, -2);
      const cylCut = cad.cut(cad.copy(dome), cad.copy(cyl));
      const boxCut = cad.cut(cad.copy(dome), cad.copy(box));
      const stepCylCut = cad.importStep(cad.exportStep(cylCut));

      const handlesBefore = cad.shapeCount;
      expect(hasCutTurnedCurve(cad, cylCut)).toBe(true);
      expect(hasCutTurnedCurve(cad, boxCut)).toBe(true);
      expect(hasCutTurnedCurve(cad, stepCylCut)).toBe(true);
      expect(cad.shapeCount).toBe(handlesBefore);
    } finally {
      cad.releaseSince(mark);
    }
  });
});
