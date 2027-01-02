import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ShapeHandle } from "occt-wasm";
import { cutHoldsWhatItShould } from "@/lib/cadFuzzyCut";
import { quickVolume } from "@/lib/cadQuickVolume";
import { buildRevolvedSketchSolid } from "@/lib/cadSketchRevolve";
import { cadModifierProfileForShape } from "@/lib/cadProfileExtrusion";
import { profileExtrusionSolid } from "@/lib/cadProfileSolid";
import { cad, domeProfile, makeShape, spyCutTurnedCalls } from "./helpers/stepCutTurnedCurveHarness";

/*
 * STEP export volume checks over cut turned freeform walls: cutHoldsWhatItShould and quickVolume.
 * Join and STEP export checks live in audit-gp57-43-stepCutTurnedCurveJoin.e2e.ts and
 * audit-gp57-43-stepCutTurnedCurveExport.e2e.ts so CI runs them in parallel.
 */

describe("audit gp57-43: STEP volume checks over cut turned freeform walls", () => {
  let mark = 0;
  let dome: ShapeHandle;
  let cylHole: ShapeHandle;
  let cutCyl: ShapeHandle;

  beforeAll(() => {
    mark = cad.checkpoint();
    dome = buildRevolvedSketchSolid(cad, domeProfile, 0, 360);
    cylHole = cad.translate(cad.rotate(cad.makeCylinder(1.5, 20), { point: { x: 0, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 } }, -Math.PI / 2), 2, -5, 0);
    cutCyl = cad.cut(cad.copy(dome), cad.copy(cylHole));
  });

  afterAll(() => {
    cad.releaseSince(mark);
  });

  afterEach(() => vi.restoreAllMocks());

  it("cutHoldsWhatItShould checks 1 hole, 2 overlapping holes, and a hollow vase without kernel calls on cut turned curves", () => {
    const innerMark = cad.checkpoint();
    try {
      const hole1 = cad.translate(cad.makeBox(2, 20, 2), 1, -5, -1);
      const hole2 = cad.translate(cad.makeBox(2, 20, 2), 2, -5, 0);
      const cut1 = cad.cut(cad.copy(dome), cad.copy(hole1));
      const cut2 = cad.cutAll(cad.copy(dome), [cad.copy(hole1), cad.copy(hole2)]);

      const vaseShape = makeShape({ kind: "vase", width: 40, depth: 40, height: 60, size: 40, vase: { body: "hohl", wall: 2, bottom: 3, profile: "bauchig" } });
      const vasePart = cadModifierProfileForShape(vaseShape)!;
      const vaseBody = profileExtrusionSolid(cad, vasePart);
      const vaseHole = cad.translate(cad.makeBox(12, 12, 20), 10, -6, 20);
      const vaseCut = cad.cut(cad.copy(vaseBody), cad.copy(vaseHole));

      const calls = spyCutTurnedCalls(cad);
      expect(cutHoldsWhatItShould(cad, dome, [hole1], cut1)).toBe(true);
      expect(cutHoldsWhatItShould(cad, dome, [hole1], dome)).toBe(false);
      expect(cutHoldsWhatItShould(cad, dome, [hole1, hole2], cut2)).toBe(true);
      expect(cutHoldsWhatItShould(cad, dome, [hole1, hole2], cut1)).toBe(false);
      expect(cutHoldsWhatItShould(cad, dome, [cylHole], cutCyl)).toBe(true);
      expect(cutHoldsWhatItShould(cad, dome, [cylHole], dome)).toBe(false);
      expect(cutHoldsWhatItShould(cad, vaseBody, [vaseHole], vaseCut)).toBe(true);
      expect(cutHoldsWhatItShould(cad, vaseBody, [vaseHole], vaseBody)).toBe(false);
      expect(calls).toEqual([]);
    } finally {
      cad.releaseSince(innerMark);
    }
  });

  it("quickVolume uses the mesh for a cut turned curve without a plane and keeps kernel getVolume for an uncut dome", () => {
    const tessSpy = vi.spyOn(cad, "tessellate");
    const uncutVol = quickVolume(cad, dome);
    expect(tessSpy).not.toHaveBeenCalled();
    expect(uncutVol).toBeCloseTo(387.76, 1);

    const calls = spyCutTurnedCalls(cad);
    const cutVol = quickVolume(cad, cutCyl);
    expect(calls).toEqual([]);
    expect(cutVol).toBeCloseTo(354.2, 0);
  });
});
