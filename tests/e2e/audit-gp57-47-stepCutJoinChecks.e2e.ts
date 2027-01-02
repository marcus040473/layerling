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

describe("audit gp57-47: tighten mesh volume checks in cutHoldsWhatItShould and joinHoldsAll", () => {
  afterEach(() => vi.restoreAllMocks());

  it("cutHoldsWhatItShould rejects a dome cut that lost an extra bite outside the hole", () => {
    const mark = cad.checkpoint();
    try {
      const dome = makeDome(7.4, 6.5);
      const box = cad.getBoundingBox(dome, { precise: false });
      const hole = cad.translate(cad.makeBox(2.5, 20, 2.5), 1, -5, -1.25);
      const realCut = cad.cut(cad.copy(dome), cad.copy(hole));
      const extraBite = cad.translate(cad.makeBox(2.0, 2.0, 2.0), box.xmin + 0.3, 0.5, -1.0);
      const wrongCut = cad.cut(cad.copy(realCut), cad.copy(extraBite));

      const calls = spyCutTurnedCalls(cad);
      const handlesBefore = cad.shapeCount;
      expect(cutHoldsWhatItShould(cad, dome, [hole], realCut, false)).toBe(true);
      expect(cutHoldsWhatItShould(cad, dome, [hole], wrongCut, false)).toBe(false);
      expect(cutHoldsWhatItShould(cad, dome, [hole], wrongCut, true)).toBe(false);
      expect(cad.shapeCount).toBe(handlesBefore);
      expect(calls).toEqual([]);
    } finally {
      cad.releaseSince(mark);
    }
  });

  it("joinHoldsAll rejects 2-body and 3-body dome joins missing a small bite and unjoined shallow overlaps", () => {
    const mark = cad.checkpoint();
    try {
      // Unjoined shallow overlap on uncut dome + skim box (non-mesh 2-body branch where shared.slack > overlap)
      const dome10 = makeDome(10, 6);
      const b10 = cad.getBoundingBox(dome10, { precise: false });
      const skim05 = cad.translate(cad.makeBox(16, 1.5, 16), -8, b10.ymax - 0.05, -8);
      const unjoined05 = cad.makeCompound([cad.copy(dome10), cad.copy(skim05)]);
      const skim09 = cad.translate(cad.makeBox(16, 1.5, 16), -8, b10.ymax - 0.09, -8);
      const unjoined09 = cad.makeCompound([cad.copy(dome10), cad.copy(skim09)]);

      // 2-body dome join missing 1.7 mm³ bite
      const dome7 = makeDome(7.4, 6.5);
      const b7 = cad.getBoundingBox(dome7, { precise: false });
      const att = cad.translate(cad.makeBox(4, 4, 4), b7.xmax - 1.5, 1.0, -2.0);
      const j2 = cad.fuse(cad.copy(dome7), cad.copy(att));
      const bite2 = cad.translate(cad.makeBox(2.0, 2.0, 2.0), b7.xmin + 0.3, 0.5, -1.0);
      const j2Wrong = cad.cut(cad.copy(j2), cad.copy(bite2));

      // 3-body dome join missing ~6 mm³ bite (previously swallowed by dome13.slack ≈ 7.9 mm³)
      const dome13 = makeDome(13, 8.5);
      const b13 = cad.getBoundingBox(dome13, { precise: false });
      const side1 = cad.translate(cad.makeBox(4, 4, 4), b13.xmax - 1.5, 1.0, -2.0);
      const side2 = cad.translate(cad.makeBox(4, 4, 4), b13.xmin - 2.5, 1.0, -2.0);
      const j3 = cad.fuseAll([cad.copy(dome13), cad.copy(side1), cad.copy(side2)]);
      const bite6 = cad.translate(cad.makeBox(3.5, 3.5, 3.5), -1.75, 1.0, b13.zmax - 2.5);
      const j3Wrong = cad.cut(cad.copy(j3), cad.copy(bite6));

      const calls = spyCutTurnedCalls(cad);
      const handlesBefore = cad.shapeCount;
      expect(joinHoldsAll(cad, [dome10, skim05], unjoined05, false)).toBe(false);
      expect(joinHoldsAll(cad, [dome10, skim09], unjoined09, true)).toBe(false);
      expect(joinHoldsAll(cad, [dome7, att], j2, false)).toBe(true);
      expect(joinHoldsAll(cad, [dome7, att], j2Wrong, false)).toBe(false);
      expect(joinHoldsAll(cad, [dome7, att], j2Wrong, true)).toBe(false);
      expect(joinHoldsAll(cad, [dome13, side1, side2], j3, false)).toBe(true);
      expect(joinHoldsAll(cad, [dome13, side1, side2], j3Wrong, false)).toBe(false);
      expect(joinHoldsAll(cad, [dome13, side1, side2], j3Wrong, true)).toBe(false);
      expect(cad.shapeCount).toBe(handlesBefore);
      expect(calls).toEqual([]);
    } finally {
      cad.releaseSince(mark);
    }
  });

  it("joinHoldsAll accepts a valid hollow cylinder vase 2-body join despite inner-wall mesh chord drift", () => {
    const mark = cad.checkpoint();
    try {
      const vaseShape = canonicalizeShape({
        id: "v", name: "Vase", kind: "vase", color: "#78b96b",
        x: 0, z: 0, elevation: 0, size: 22, width: 22, depth: 22, height: 29, rotation: 0,
        vase: { body: "hohl", wall: 2, bottom: 2, profile: "zylinder" },
      } as WorkplaneShape);
      const vaseZ = profileExtrusionSolid(cad, cadModifierProfileForShape(vaseShape)!);
      const vb = cad.getBoundingBox(vaseZ, { precise: false });
      const box1 = cad.translate(cad.makeBox(6, 6, 5), vb.xmax - 3.5, 1, 15.8333333333);
      const box2 = cad.translate(cad.makeBox(6, 6, 5), vb.xmax - 3.5, 1, 20.0);
      const j1 = cad.fuse(cad.copy(vaseZ), cad.copy(box1));
      const j2 = cad.fuse(cad.copy(vaseZ), cad.copy(box2));

      const calls = spyCutTurnedCalls(cad);
      const handlesBefore = cad.shapeCount;
      expect(joinHoldsAll(cad, [vaseZ, box1], j1, false)).toBe(true);
      expect(joinHoldsAll(cad, [vaseZ, box2], j2, false)).toBe(true);
      expect(cad.shapeCount).toBe(handlesBefore);
      expect(calls).toEqual([]);
    } finally {
      cad.releaseSince(mark);
    }
  });
});
