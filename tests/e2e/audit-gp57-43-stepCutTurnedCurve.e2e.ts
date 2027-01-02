import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import type { OcctKernel, ShapeHandle } from "occt-wasm";
import type { SketchProfile, WorkplaneShape } from "@/types/layerling";
import { cutHoldsWhatItShould, joinHoldsAll } from "@/lib/cadFuzzyCut";
import { hasCutTurnedCurve, heldByMesh, quickVolume } from "@/lib/cadQuickVolume";
import { buildRevolvedSketchSolid } from "@/lib/cadSketchRevolve";
import { buildGroupedShapeFromSelection, groupedShape } from "@/lib/editorBooleans";
import { shapeFromCadMesh } from "@/lib/editorSketchCad";
import { cadModifierProfileForShape } from "@/lib/cadProfileExtrusion";
import { profileExtrusionSolid } from "@/lib/cadProfileSolid";
import { sketchPrimitiveGeometry } from "@/lib/sketchPrimitives";
import { canonicalizeShape } from "@/lib/workplaneShapes";

/*
 * STEP export volume checks over cut turned freeform walls (a sketched dome, revolved ellipse, or vase cut by a hole or joined to
 * another solid): cutHoldsWhatItShould, joinHoldsAll, sharedPiece, quickVolume, and stepExport's volumeAlone/speck/seam checks asked
 * the kernel for volumes and surface areas of bodies with a cut turned curve. Over such faces the kernel takes 5-12 s per call and
 * can come out ~31% too small, causing valid cuts to spend 35-42 s re-checking and valid single-color joins (dome + box) to be
 * rejected after ~191 s and exported as two overlapping solids. Counted here are kernel calls over cut turned curves, not wall time.
 */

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

let exportShapesToStep: typeof import("@/lib/stepExport").exportShapesToStep;
let cad: OcctKernel;

const domeProfile: SketchProfile = {
  points: [
    { id: "a", x: 0, z: 0, mode: "corner", handleIn: { x: -8, z: 0 } },
    { id: "b", x: 0, z: 5, mode: "corner", handleOut: { x: -8, z: 5 } },
  ],
  segments: [
    { id: "s", startId: "a", endId: "b", kind: "line" },
    { id: "t", startId: "b", endId: "a", kind: "bezier" },
  ],
};

function makeShape(overrides: Partial<WorkplaneShape>): WorkplaneShape {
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

function makeRevolvedShape(profile: SketchProfile, name: string): WorkplaneShape {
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

beforeAll(async () => {
  ({ exportShapesToStep } = await import("@/lib/stepExport"));
  const brepKernel = await import("@/lib/brepKernel");
  await brepKernel.loadBrepWithOcct();
  cad = brepKernel.occtKernel()!;
});

describe("audit gp57-43: STEP volume checks over cut turned freeform walls", () => {
  afterEach(() => vi.restoreAllMocks());

  it("cutHoldsWhatItShould checks 1 hole, 2 overlapping holes, and a hollow vase without kernel calls on cut turned curves", () => {
    const mark = cad.checkpoint();
    try {
      const dome = buildRevolvedSketchSolid(cad, domeProfile, 0, 360);
      const hole1 = cad.translate(cad.makeBox(2, 20, 2), 1, -5, -1);
      const hole2 = cad.translate(cad.makeBox(2, 20, 2), 2, -5, 0);
      const cylHole = cad.translate(cad.rotate(cad.makeCylinder(1.5, 20), { point: { x: 0, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 } }, -Math.PI / 2), 2, -5, 0);
      const cut1 = cad.cut(cad.copy(dome), cad.copy(hole1));
      const cut2 = cad.cutAll(cad.copy(dome), [cad.copy(hole1), cad.copy(hole2)]);
      const cutCyl = cad.cut(cad.copy(dome), cad.copy(cylHole));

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
      cad.releaseSince(mark);
    }
  });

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

  it("exportShapesToStep exports a sketched dome with cylinder hole(s) and with attached solid(s) as joined single solid without kernel calls on cut turned curves", async () => {
    const domeShape = makeRevolvedShape(domeProfile, "Dome");
    const cylHole1 = makeShape({ name: "CylHole1", kind: "cylinder", hole: true, x: 2, z: 0, width: 3, depth: 3, height: 20, elevation: -5 });
    const cylHole2 = makeShape({ name: "CylHole2", kind: "cylinder", hole: true, x: -2, z: 1, width: 3, depth: 3, height: 20, elevation: -5 });
    const attachBox1 = makeShape({ name: "AttachBox1", x: 2, z: 0, width: 2, depth: 2, height: 20, elevation: -5 });
    const attachBox2 = makeShape({ name: "AttachBox2", x: -2, z: 0, width: 2, depth: 2, height: 20, elevation: -5 });

    const oneHoleGroup = (await buildGroupedShapeFromSelection([domeShape, cylHole1], 200_000)).group!;
    const twoHolesGroup = (await buildGroupedShapeFromSelection([domeShape, cylHole1, cylHole2], 200_000)).group!;
    const joinedOneBox = { ...groupedShape([domeShape, attachBox1])!, multicolor: false };
    const joinedTwoBoxes = { ...groupedShape([domeShape, attachBox1, attachBox2])!, multicolor: false };

    const calls = spyCutTurnedCalls(cad);

    for (const [label, shapes, expectedVol] of [
      ["dome + 1 cyl hole (group)", [oneHoleGroup], 354.2],
      ["dome + 2 cyl holes (group)", [twoHolesGroup], 322.0],
      ["dome + 1 attached box (group)", [joinedOneBox], 448.4],
      ["dome + 2 attached boxes (group)", [joinedTwoBoxes], 509.5],
    ] as const) {
      const res = await exportShapesToStep([...shapes]);
      expect(res.skipped, label).toEqual([]);
      expect(res.exportedCount, label).toBe(1);
      const back = cad.importStep(await res.blob.text());
      try {
        expect(cad.subShapeCount(back, "solid"), label).toBe(1);
        expect(cad.isValid(back), label).toBe(true);
        const vol = heldByMesh(cad, back, true)!.volume;
        expect(Math.abs(vol - expectedVol), `${label}: vol=${vol}`).toBeLessThan(2);
      } finally {
        cad.release(back);
      }
    }

    expect(calls).toEqual([]);
  });

  it("quickVolume uses the mesh for a cut turned curve without a plane and keeps kernel getVolume for an uncut dome", () => {
    const mark = cad.checkpoint();
    try {
      const dome = buildRevolvedSketchSolid(cad, domeProfile, 0, 360);
      const cylHole = cad.translate(cad.rotate(cad.makeCylinder(1.5, 20), { point: { x: 0, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 } }, -Math.PI / 2), 2, -5, 0);
      const cutCyl = cad.cut(cad.copy(dome), cad.copy(cylHole));

      const tessSpy = vi.spyOn(cad, "tessellate");
      const uncutVol = quickVolume(cad, dome);
      expect(tessSpy).not.toHaveBeenCalled();
      expect(uncutVol).toBeCloseTo(387.76, 1);

      const calls = spyCutTurnedCalls(cad);
      const cutVol = quickVolume(cad, cutCyl);
      expect(calls).toEqual([]);
      expect(cutVol).toBeCloseTo(354.2, 0);
    } finally {
      cad.releaseSince(mark);
    }
  });
});
