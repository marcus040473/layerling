import { afterEach, describe, expect, it, vi } from "vitest";
import type { SketchProfile } from "@/types/layerling";
import { joinHoldsAll } from "@/lib/cadFuzzyCut";
import { buildRevolvedSketchSolid } from "@/lib/cadSketchRevolve";
import { cadModifierProfileForShape } from "@/lib/cadProfileExtrusion";
import { profileExtrusionSolid } from "@/lib/cadProfileSolid";
import { sketchPrimitiveGeometry } from "@/lib/sketchPrimitives";
import { cad, domeProfile, makeShape, spyCutTurnedCalls } from "./helpers/stepCutTurnedCurveHarness";

/*
 * STEP export join volume checks over cut turned freeform walls.
 * Split from audit-gp57-43-stepCutTurnedCurve.e2e.ts so CI runs it in parallel.
 */

describe("audit gp57-43: STEP volume checks over cut turned freeform walls (join)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("joinHoldsAll checks 2-body and 3-body joins over cut turned curves without kernel calls on them", () => {
    const mark = cad.checkpoint();
    try {
      const dome = buildRevolvedSketchSolid(cad, domeProfile, 0, 360);
      const box1 = cad.translate(cad.makeBox(2, 20, 2), 1, -5, -1);
      const box2 = cad.translate(cad.makeBox(2, 20, 2), -3, -5, -1);
      const joined2 = cad.fuse(cad.copy(dome), cad.copy(box1));
      const joined3 = cad.fuseAll([cad.copy(dome), cad.copy(box1), cad.copy(box2)]);
      const unjoined = cad.makeCompound([cad.copy(dome), cad.copy(box1)]);

      let id = 0;
      const ellipseProfile = sketchPrimitiveGeometry("ellipse", { x: -5, z: 0 }, (prefix) => `${prefix}${id++}`, 10, { depth: 5 }) as SketchProfile;
      const ellipse = buildRevolvedSketchSolid(cad, ellipseProfile, 0, 360);
      const ellBox = cad.translate(cad.makeBox(2, 20, 2), -1, -5, -1);
      const ellJoined = cad.fuse(cad.copy(ellipse), cad.copy(ellBox));

      const vaseShape = makeShape({ kind: "vase", width: 40, depth: 40, height: 60, size: 40, vase: { body: "hohl", wall: 2, bottom: 3, profile: "bauchig" } });
      const vaseBody = profileExtrusionSolid(cad, cadModifierProfileForShape(vaseShape)!);
      const vaseBox = cad.translate(cad.makeBox(14, 10, 20), 11, -5, 20);
      const vaseJoined = cad.fuse(cad.copy(vaseBody), cad.copy(vaseBox));

      const calls = spyCutTurnedCalls(cad);
      expect(joinHoldsAll(cad, [dome, box1], joined2)).toBe(true);
      expect(joinHoldsAll(cad, [dome, box1], dome)).toBe(false);
      expect(joinHoldsAll(cad, [dome, box1], unjoined)).toBe(false);
      expect(joinHoldsAll(cad, [dome, box1, box2], joined3)).toBe(true);
      expect(joinHoldsAll(cad, [dome, box1, box2], joined2)).toBe(false);
      expect(joinHoldsAll(cad, [ellipse, ellBox], ellJoined)).toBe(true);
      expect(joinHoldsAll(cad, [ellipse, ellBox], ellipse)).toBe(false);
      expect(joinHoldsAll(cad, [vaseBody, vaseBox], vaseJoined)).toBe(true);
      expect(joinHoldsAll(cad, [vaseBody, vaseBox], vaseBody)).toBe(false);
      expect(calls).toEqual([]);
    } finally {
      cad.releaseSince(mark);
    }
  });
});
