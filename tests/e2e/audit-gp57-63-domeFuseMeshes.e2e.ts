import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { OcctKernel, type ShapeHandle } from "occt-wasm";
import type { SketchProfile, WorkplaneShape } from "@/types/layerling";
import { checkedFuse } from "@/lib/cadFuzzyCut";
import { hasCutTurnedCurve, hasMovedFace, heldByMesh } from "@/lib/cadQuickVolume";
import { offsetSolid } from "@/lib/cadShell";
import { buildRevolvedSketchSolid } from "@/lib/cadSketchRevolve";
import { cadModifierProfileForShape } from "@/lib/cadProfileExtrusion";
import { profileExtrusionSolid } from "@/lib/cadProfileSolid";
import { sketchPrimitiveGeometry } from "@/lib/sketchPrimitives";
import { canonicalizeShape } from "@/lib/workplaneShapes";

/*
 * Audit gp57-63 (1): Uniting two offset revolved Bezier domes enters meshesShowBoth because `joined` has a cut turned curve,
 * even though both operands are uncut and unmoved. Using exact kernel volume/surface for operands where neither hasMovedFace
 * nor hasCutTurnedCurve holds eliminates 4 of 7 tessellations while keeping mesh checks for moved/cut operands and `joined`.
 */

let cad: OcctKernel;
const isValid = (kernel: OcctKernel, shape: ShapeHandle) => kernel.isValid(shape);

beforeAll(async () => {
  const wasm = join(dirname(fileURLToPath(import.meta.resolve("occt-wasm"))), "occt-wasm.wasm");
  cad = await OcctKernel.init({ wasm });
});

function domeProfile(width: number, height: number): SketchProfile {
  return {
    points: [
      { id: "a", x: 0, z: 0, mode: "corner", handleIn: { x: -width, z: 0 } },
      { id: "b", x: 0, z: height, mode: "corner", handleOut: { x: -width, z: height } },
    ],
    segments: [
      { id: "s", startId: "a", endId: "b", kind: "line" },
      { id: "t", startId: "b", endId: "a", kind: "bezier" },
    ],
  };
}

function sCurveProfile(r1: number, r2: number, height: number): SketchProfile {
  return {
    points: [
      { id: "a", x: 0, z: 0, mode: "corner" },
      { id: "b", x: -r1, z: 0, mode: "corner", handleOut: { x: -r1 - 4, z: height * 0.35 } },
      { id: "c", x: -r2, z: height, mode: "corner", handleIn: { x: -r2 + 3, z: height * 0.65 } },
      { id: "d", x: 0, z: height, mode: "corner" },
    ],
    segments: [
      { id: "s1", startId: "a", endId: "b", kind: "line" },
      { id: "s2", startId: "b", endId: "c", kind: "bezier" },
      { id: "s3", startId: "c", endId: "d", kind: "line" },
      { id: "s4", startId: "d", endId: "a", kind: "line" },
    ],
  };
}

function hollowCupProfile(outerR: number, height: number, wall: number, base: number): SketchProfile {
  const innerR = outerR - wall;
  return {
    points: [
      { id: "a", x: 0, z: 0, mode: "corner" },
      { id: "b", x: -outerR * 0.7, z: 0, mode: "corner", handleOut: { x: -outerR, z: height * 0.35 } },
      { id: "c", x: -outerR * 0.85, z: height, mode: "corner", handleIn: { x: -outerR * 1.05, z: height * 0.75 } },
      { id: "d", x: -innerR * 0.85, z: height, mode: "corner", handleOut: { x: -innerR * 1.05, z: height * 0.75 } },
      { id: "e", x: -innerR * 0.7, z: base, mode: "corner", handleIn: { x: -innerR, z: base + (height - base) * 0.35 } },
      { id: "f", x: 0, z: base, mode: "corner" },
    ],
    segments: [
      { id: "s1", startId: "a", endId: "b", kind: "line" },
      { id: "s2", startId: "b", endId: "c", kind: "bezier" },
      { id: "s3", startId: "c", endId: "d", kind: "line" },
      { id: "s4", startId: "d", endId: "e", kind: "bezier" },
      { id: "s5", startId: "e", endId: "f", kind: "line" },
      { id: "s6", startId: "f", endId: "a", kind: "line" },
    ],
  };
}

function offAxisRingProfile(innerX: number, outerX: number, height: number): SketchProfile {
  return {
    points: [
      { id: "a", x: -innerX, z: 0, mode: "corner", handleIn: { x: -outerX, z: 0 } },
      { id: "b", x: -innerX, z: height, mode: "corner", handleOut: { x: -outerX, z: height } },
    ],
    segments: [
      { id: "s1", startId: "a", endId: "b", kind: "line" },
      { id: "s2", startId: "b", endId: "a", kind: "bezier" },
    ],
  };
}

function offAxisSleeveProfile(innerX: number, outerX: number, height: number): SketchProfile {
  return {
    points: [
      { id: "a", x: -innerX, z: 0, mode: "corner" },
      { id: "b", x: -outerX, z: 0, mode: "corner", handleOut: { x: -outerX - 3, z: height * 0.4 } },
      { id: "c", x: -outerX, z: height, mode: "corner", handleIn: { x: -outerX - 3, z: height * 0.6 } },
      { id: "d", x: -innerX, z: height, mode: "corner", handleOut: { x: -innerX - 2, z: height * 0.6 } },
      { id: "e", x: -innerX, z: 0, mode: "corner" },
    ],
    segments: [
      { id: "s1", startId: "a", endId: "b", kind: "line" },
      { id: "s2", startId: "b", endId: "c", kind: "bezier" },
      { id: "s3", startId: "c", endId: "d", kind: "line" },
      { id: "s4", startId: "d", endId: "a", kind: "bezier" },
    ],
  };
}

function ellipseProfile(centerX: number, width: number, depth: number): SketchProfile {
  let id = 0;
  return sketchPrimitiveGeometry("ellipse", { x: centerX, z: 0 }, (prefix) => `${prefix}${id++}`, width, { depth }) as SketchProfile;
}

function vaseSolid(body: "hohl" | "massiv", profile: "bauchig" | "zylinder", width = 26, height = 36): ShapeHandle {
  const shape = canonicalizeShape({
    id: `v-${body}-${profile}`,
    name: "Vase",
    kind: "vase",
    color: "#78b96b",
    x: 0,
    z: 0,
    elevation: 0,
    size: width,
    width,
    depth: width,
    height,
    rotation: 0,
    vase: { body, wall: 2, bottom: 2.5, profile },
  } as WorkplaneShape);
  return profileExtrusionSolid(cad, cadModifierProfileForShape(shape)!);
}

function grownBlock(): ShapeHandle {
  const wall = cad.makeBSplineEdge([-12, 0, 10, -4, 0, 15, 4, 0, 5, 12, 0, 10], [], [0, 1], [4, 4], 3);
  const line = (a: [number, number], b: [number, number]) => cad.makeLineEdge({ x: a[0], y: 0, z: a[1] }, { x: b[0], y: 0, z: b[1] });
  const outline = cad.makeWire([wall, line([12, 10], [12, -10]), line([12, -10], [-12, -10]), line([-12, -10], [-12, 10])]);
  return offsetSolid(cad, cad.extrude(cad.makeFace(outline), 0, 18, 0), 2, false, "sharp");
}

function spyDangerousKernelCalls(kernel: OcctKernel) {
  const dangerous: string[] = [];
  const origVol = kernel.getVolume.bind(kernel);
  const origArea = kernel.getSurfaceArea.bind(kernel);
  vi.spyOn(kernel, "getVolume").mockImplementation((shape) => {
    if (!hasMovedFace(kernel, shape) && !hasCutTurnedCurve(kernel, shape)) return origVol(shape);
    dangerous.push("getVolume");
    return heldByMesh(kernel, shape, true)?.volume ?? origVol(shape);
  });
  vi.spyOn(kernel, "getSurfaceArea").mockImplementation((shape) => {
    if (!hasMovedFace(kernel, shape) && !hasCutTurnedCurve(kernel, shape)) return origArea(shape);
    dangerous.push("getSurfaceArea");
    return heldByMesh(kernel, shape, true)?.surface ?? origArea(shape);
  });
  return dangerous;
}

describe("audit gp57-63: meshesShowBoth uses exact kernel values for uncut/unmoved operands", () => {
  afterEach(() => vi.restoreAllMocks());

  it("unites two offset revolved Bezier domes with at most 3 tessellations and no kernel calls on cut turned curves", () => {
    const mark = cad.checkpoint();
    try {
      const a = buildRevolvedSketchSolid(cad, domeProfile(30, 20), 0, 360);
      const b = cad.translate(buildRevolvedSketchSolid(cad, domeProfile(30, 20), 0, 360), 15, 0, 0);
      const volA = Math.abs(cad.getVolume(a));
      const volB = Math.abs(cad.getVolume(b));
      const common = cad.common(cad.copy(a), cad.copy(b));
      const sharedVol = heldByMesh(cad, common, true)!.volume;
      cad.release(common);

      const dangerous = spyDangerousKernelCalls(cad);
      const tessSpy = vi.spyOn(cad, "tessellate");
      const joined = checkedFuse(cad, a, b, isValid);

      // Only `common` (fine) and `joined` (coarse + fine) should be tessellated; uncut `a` and `b` use exact kernel values.
      expect(tessSpy.mock.calls.length).toBeLessThanOrEqual(3);
      expect(dangerous).toEqual([]);
      expect(cad.isValid(joined)).toBe(true);
      expect(cad.subShapeCount(joined, "solid")).toBe(1);
      const joinedMesh = heldByMesh(cad, joined, true)!;
      const expectedVol = volA + volB - sharedVol;
      expect(Math.abs(joinedMesh.volume - expectedVol)).toBeLessThan(joinedMesh.slack);
      expect(Math.abs(joinedMesh.volume - expectedVol) / expectedVol).toBeLessThan(0.002);
    } finally {
      cad.releaseSince(mark);
    }
  });

  it("keeps mesh measurement for a moved or cut operand while using exact values for the uncut partner", () => {
    const mark = cad.checkpoint();
    try {
      const moved = grownBlock();
      const post = cad.translate(cad.makeBox(12, 20, 12), -6, 15, -6);
      expect(hasMovedFace(cad, moved)).toBe(true);
      expect(hasMovedFace(cad, post)).toBe(false);

      const dangerous = spyDangerousKernelCalls(cad);
      const tessSpy = vi.spyOn(cad, "tessellate");
      const joinedMoved = checkedFuse(cad, moved, post, isValid);
      expect(dangerous).toEqual([]);
      expect(cad.isValid(joinedMoved)).toBe(true);
      expect(cad.subShapeCount(joinedMoved, "solid")).toBe(1);
      // `post` is not tessellated; `moved` (coarse [+ fine]) + `joined` (coarse [+ fine]) + `common` (exact box/moved? moved -> fine) <= 5, never 7.
      expect(tessSpy.mock.calls.length).toBeLessThanOrEqual(5);

      tessSpy.mockClear();
      const dome = buildRevolvedSketchSolid(cad, domeProfile(12, 8), 0, 360);
      const hole = cad.translate(cad.makeBox(3, 15, 3), 2, -2, -1.5);
      const cutDome = cad.cut(cad.copy(dome), cad.copy(hole));
      const box = cad.translate(cad.makeBox(6, 6, 6), -10, 0, -3);
      expect(hasCutTurnedCurve(cad, cutDome)).toBe(true);
      expect(hasCutTurnedCurve(cad, box)).toBe(false);

      const joinedCut = checkedFuse(cad, cutDome, box, isValid);
      expect(dangerous).toEqual([]);
      expect(cad.isValid(joinedCut)).toBe(true);
      expect(cad.subShapeCount(joinedCut, "solid")).toBe(1);
      expect(tessSpy.mock.calls.length).toBeLessThanOrEqual(5);
    } finally {
      cad.releaseSince(mark);
    }
  });

  it("proves exact kernel volume and surface area match fine mesh across 36 diverse uncut revolved bodies", () => {
    const mark = cad.checkpoint();
    try {
      const rotX = (s: ShapeHandle, deg: number) => cad.rotate(s, { point: { x: 0, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 } }, (deg * Math.PI) / 180);
      const rotY = (s: ShapeHandle, deg: number) => cad.rotate(s, { point: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 1, z: 0 } }, (deg * Math.PI) / 180);
      const rotZ = (s: ShapeHandle, deg: number) => cad.rotate(s, { point: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 0, z: 1 } }, (deg * Math.PI) / 180);
      const mirrorX = (s: ShapeHandle) => cad.transform(s, [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
      const mirrorZ = (s: ShapeHandle) => cad.transform(s, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0]);
      const viaStep = (s: ShapeHandle) => cad.importStep(cad.exportStep(s));

      const cases: Array<[string, () => ShapeHandle]> = [
        // Bezier domes touching axis
        ["bezier dome 8x5 360°", () => buildRevolvedSketchSolid(cad, domeProfile(8, 5), 0, 360)],
        ["bezier dome 30x20 360°", () => buildRevolvedSketchSolid(cad, domeProfile(30, 20), 0, 360)],
        ["bezier slender dome 6x25 360°", () => buildRevolvedSketchSolid(cad, domeProfile(6, 25), 0, 360)],
        ["bezier flat dome 25x4 360°", () => buildRevolvedSketchSolid(cad, domeProfile(25, 4), 0, 360)],
        ["bezier s-curve 10-7x18 360°", () => buildRevolvedSketchSolid(cad, sCurveProfile(10, 7, 18), 0, 360)],
        ["bezier s-curve 6-12x14 360°", () => buildRevolvedSketchSolid(cad, sCurveProfile(6, 12, 14), 0, 360)],
        // Partial sweeps: 90°, 180°, 270°
        ["bezier dome 90°", () => buildRevolvedSketchSolid(cad, domeProfile(14, 10), 0, 90)],
        ["bezier dome 180°", () => buildRevolvedSketchSolid(cad, domeProfile(14, 10), 0, 180)],
        ["bezier dome 270° start 30°", () => buildRevolvedSketchSolid(cad, domeProfile(14, 10), 30, 270)],
        ["bezier s-curve 90°", () => buildRevolvedSketchSolid(cad, sCurveProfile(9, 6, 15), 15, 90)],
        ["bezier s-curve 180°", () => buildRevolvedSketchSolid(cad, sCurveProfile(9, 6, 15), 45, 180)],
        // Off-axis (not touching axis)
        ["bezier ring off-axis 360°", () => buildRevolvedSketchSolid(cad, offAxisRingProfile(5, 14, 8), 0, 360)],
        ["bezier ring off-axis 180°", () => buildRevolvedSketchSolid(cad, offAxisRingProfile(5, 14, 8), 0, 180)],
        ["bezier ring off-axis 90°", () => buildRevolvedSketchSolid(cad, offAxisRingProfile(5, 14, 8), 0, 90)],
        ["bezier hollow sleeve off-axis 360°", () => buildRevolvedSketchSolid(cad, offAxisSleeveProfile(6, 10, 14), 0, 360)],
        ["bezier hollow sleeve off-axis 180°", () => buildRevolvedSketchSolid(cad, offAxisSleeveProfile(6, 10, 14), 0, 180)],
        // Hollow revolved cups/bowls touching axis at base
        ["hollow bezier cup 360°", () => buildRevolvedSketchSolid(cad, hollowCupProfile(14, 18, 2, 2), 0, 360)],
        ["hollow bezier cup 180°", () => buildRevolvedSketchSolid(cad, hollowCupProfile(14, 18, 2, 2), 0, 180)],
        ["hollow bezier cup 90°", () => buildRevolvedSketchSolid(cad, hollowCupProfile(14, 18, 2, 2), 0, 90)],
        ["hollow bezier thin bowl 360°", () => buildRevolvedSketchSolid(cad, hollowCupProfile(16, 10, 1.5, 1.5), 0, 360)],
        // Ellipses touching axis & off-axis, 90/180/360°
        ["ellipse touching axis 360°", () => buildRevolvedSketchSolid(cad, ellipseProfile(-5, 10, 6), 0, 360)],
        ["ellipse touching axis 180°", () => buildRevolvedSketchSolid(cad, ellipseProfile(-5, 10, 6), 0, 180)],
        ["ellipse touching axis 90°", () => buildRevolvedSketchSolid(cad, ellipseProfile(-5, 10, 6), 0, 90)],
        ["ellipse off-axis 360°", () => buildRevolvedSketchSolid(cad, ellipseProfile(-10, 8, 12), 0, 360)],
        ["ellipse off-axis 180°", () => buildRevolvedSketchSolid(cad, ellipseProfile(-10, 8, 12), 0, 180)],
        // Vases (hollow & solid)
        ["hollow bauchig vase", () => vaseSolid("hohl", "bauchig")],
        ["hollow zylinder vase", () => vaseSolid("hohl", "zylinder")],
        ["solid bauchig vase", () => vaseSolid("massiv", "bauchig")],
        // Rotated, translated, mirrored
        ["rotated + translated bezier dome", () => cad.translate(rotZ(rotX(buildRevolvedSketchSolid(cad, domeProfile(12, 8), 0, 360), 37), 52), 120, -45, 80)],
        ["rotated 180° ellipse", () => rotX(rotY(buildRevolvedSketchSolid(cad, ellipseProfile(-9, 8, 10), 0, 180), 60), 25)],
        ["mirrored X bezier dome", () => mirrorX(buildRevolvedSketchSolid(cad, domeProfile(12, 8), 0, 360))],
        ["mirrored Z + rotated hollow cup 180°", () => rotY(mirrorZ(buildRevolvedSketchSolid(cad, hollowCupProfile(12, 14, 2, 2), 0, 180)), 33)],
        // Re-imported from STEP
        ["STEP roundtrip bezier dome 360°", () => viaStep(buildRevolvedSketchSolid(cad, domeProfile(12, 8), 0, 360))],
        ["STEP roundtrip bezier dome 180°", () => viaStep(buildRevolvedSketchSolid(cad, domeProfile(12, 8), 0, 180))],
        ["STEP roundtrip ellipse off-axis 360°", () => viaStep(buildRevolvedSketchSolid(cad, ellipseProfile(-10, 8, 10), 0, 360))],
        ["STEP roundtrip rotated hollow cup 360°", () => viaStep(rotX(buildRevolvedSketchSolid(cad, hollowCupProfile(12, 15, 2, 2), 0, 360), 28))],
      ];

      expect(cases.length).toBeGreaterThanOrEqual(30);
      for (const [label, build] of cases) {
        const subMark = cad.checkpoint();
        try {
          const shape = build();
          expect(hasMovedFace(cad, shape), `${label}: hasMovedFace`).toBe(false);
          expect(hasCutTurnedCurve(cad, shape), `${label}: hasCutTurnedCurve`).toBe(false);
          const vol = Math.abs(cad.getVolume(shape));
          const area = Math.abs(cad.getSurfaceArea(shape));
          const mesh = heldByMesh(cad, shape, true);
          expect(mesh, `${label}: fine mesh closed`).not.toBeNull();
          expect(vol, `${label}: positive volume`).toBeGreaterThan(1);
          expect(Math.abs(vol - mesh!.volume), `${label}: exact=${vol} mesh=${mesh!.volume} slack=${mesh!.slack}`).toBeLessThanOrEqual(mesh!.slack + 1e-3 * vol);
          expect(Math.abs(vol - mesh!.volume) / vol, `${label}: vol rel err`).toBeLessThan(0.005);
          expect(Math.abs(area - mesh!.surface) / area, `${label}: area rel err`).toBeLessThan(0.015);
        } finally {
          cad.releaseSince(subMark);
        }
      }
    } finally {
      cad.releaseSince(mark);
    }
  }, 120_000);

  it("still rejects lost parts, missing bites, unjoined overlaps, and extra lumps on offset dome joins", () => {
    const mark = cad.checkpoint();
    try {
      const a = buildRevolvedSketchSolid(cad, domeProfile(12, 8), 0, 360);
      const b = cad.translate(buildRevolvedSketchSolid(cad, domeProfile(12, 8), 0, 360), 6, 0, 0);
      const realJoin = cad.fuse(cad.copy(a), cad.copy(b));
      const trueVol = heldByMesh(cad, realJoin, true)!.volume;

      // 1) Lost second dome: fuzzyFuse returns only `a`
      const brokenLostPart = () => cad.copy(a);
      // 2) Missing bite inside combined bbox: valid 1-solid reaching as far as both domes, missing ~45 mm³
      const bite = cad.translate(cad.makeBox(4, 4, 4), -2, 0.5, -2);
      const withBite = cad.cut(cad.copy(realJoin), cad.copy(bite));
      const biteVol = trueVol - heldByMesh(cad, withBite, true)!.volume;
      expect(biteVol).toBeGreaterThan(30);
      const brokenBite = () => cad.copy(withBite);
      // 3) Doubled overlap: unjoined 2-solid compound
      const brokenCompound = () => cad.makeCompound([cad.copy(a), cad.copy(b)]);
      // 4) Extra lump inside combined bbox: valid 1-solid reaching as far as both domes, ~120 mm³ too heavy
      const lump = cad.translate(cad.makeBox(5, 6, 4), 1, 5.5, -2);
      const withLump = cad.fuse(cad.copy(realJoin), cad.copy(lump));
      const lumpVol = heldByMesh(cad, withLump, true)!.volume - trueVol;
      expect(lumpVol).toBeGreaterThan(40);
      const brokenLump = () => cad.copy(withLump);

      const brokenCases: Array<[string, () => ShapeHandle]> = [
        ["lost second dome", brokenLostPart],
        ["missing bite inside bbox", brokenBite],
        ["unjoined overlapping compound", brokenCompound],
        ["extra lump inside bbox", brokenLump],
      ];

      for (const [label, makeBroken] of brokenCases) {
        // Answer slow kernel getVolume on cut turned curves via fine mesh during fallback recovery so recovery finishes quickly.
        const origVol = cad.getVolume.bind(cad);
        const origArea = cad.getSurfaceArea.bind(cad);
        const volSpy = vi.spyOn(cad, "getVolume").mockImplementation((s) =>
          hasCutTurnedCurve(cad, s) ? (heldByMesh(cad, s, true)?.volume ?? origVol(s)) : origVol(s));
        const areaSpy = vi.spyOn(cad, "getSurfaceArea").mockImplementation((s) =>
          hasCutTurnedCurve(cad, s) ? (heldByMesh(cad, s, true)?.surface ?? origArea(s)) : origArea(s));

        const broken = makeBroken();
        const isMultiSolid = cad.subShapeCount(broken, "solid") > 1;
        const fuseSpy = vi.spyOn(cad, "fuse").mockImplementationOnce(() => broken);
        const boolSpy = isMultiSolid
          ? vi.spyOn(cad, "booleanOp").mockImplementationOnce(() => ({ result: makeBroken() }) as ReturnType<OcctKernel["booleanOp"]>)
          : null;

        const recovered = checkedFuse(cad, a, b, isValid);
        fuseSpy.mockRestore();
        boolSpy?.mockRestore();
        volSpy.mockRestore();
        areaSpy.mockRestore();

        expect(cad.isValid(recovered), label).toBe(true);
        expect(cad.subShapeCount(recovered, "solid"), label).toBe(1);
        const recVol = heldByMesh(cad, recovered, true)!.volume;
        expect(Math.abs(recVol - trueVol), `${label}: got=${recVol} expected=${trueVol}`).toBeLessThan(3);
        cad.release(recovered);
      }
    } finally {
      cad.releaseSince(mark);
    }
  }, 120_000);
});
