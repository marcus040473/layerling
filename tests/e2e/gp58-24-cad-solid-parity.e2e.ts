import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { OcctKernel, type ShapeHandle } from "occt-wasm";
import type { WorkplaneShape } from "@/types/layerling";
import { loadTextFonts } from "@/lib/textFonts";
import { libraryShapeAssets, makeShapeFromAsset, toolbarShapeAssets } from "@/lib/shapeCatalog";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import {
  cadModifierEnclosureForShape,
  cadModifierProfileForShape,
  cadModifierThreadForShape,
} from "@/lib/cadProfileExtrusion";
import { profileExtrusionSolid } from "@/lib/cadProfileSolid";
import { threadPartSolid } from "@/lib/threadSolid";
import { enclosurePartSolid } from "@/lib/enclosureSolid";
import { panelScaleResolvedLayout } from "@/lib/panelScaleText";
import type { PanelScaleFields } from "@/lib/panelScale";

/*
 * Parity checks for the GP58-24 exact CAD solid speedups across pulley, cagedLadder,
 * thread, panelScale and knurl: verifies that fast STEP builds match the default
 * (edge-order-preserving) builds in validity, bounding box, volume and analytic surface types.
 */

let cad: OcctKernel;
const assetsById = new Map([...toolbarShapeAssets, ...libraryShapeAssets].map((a) => [a.id, a]));

function catalogShape(id: string, extra: Partial<WorkplaneShape> = {}): WorkplaneShape {
  return canonicalizeShape({
    ...makeShapeFromAsset(assetsById.get(id)!, { x: 0, z: 0, elevation: 0 }),
    ...extra,
  } as WorkplaneShape);
}

function panelScaleShape(fields: PanelScaleFields): WorkplaneShape {
  const asset = toolbarShapeAssets.find((entry) => entry.kind === "panelScale")!;
  const base = { ...makeShapeFromAsset(asset), ...fields } as WorkplaneShape;
  const layout = panelScaleResolvedLayout(base, base.height);
  return canonicalizeShape({
    ...base,
    width: layout.width,
    depth: layout.depth,
    height: layout.height,
    size: Math.max(layout.width, layout.depth),
  });
}

function inspect(solid: ShapeHandle) {
  const valid = cad.isValid(solid);
  const volume = cad.getVolume(solid);
  const box = cad.getBoundingBox(solid);
  const faces = cad.getSubShapes(solid, "face");
  const surfaceTypes: Record<string, number> = {};
  for (const face of faces) {
    const kind = cad.surfaceType(face);
    surfaceTypes[kind] = (surfaceTypes[kind] ?? 0) + 1;
    cad.release(face);
  }
  return {
    valid,
    volume,
    bounds: [box.xmin, box.ymin, box.zmin, box.xmax, box.ymax, box.zmax] as const,
    surfaceTypes,
  };
}

function expectParity(
  baseSolid: ShapeHandle,
  fastSolid: ShapeHandle,
  { exactCounts = true }: { exactCounts?: boolean } = {},
) {
  try {
    const a = inspect(baseSolid);
    const b = inspect(fastSolid);
    expect(a.valid).toBe(true);
    expect(b.valid).toBe(true);
    expect(b.volume).toBeGreaterThan(0);
    expect(Math.abs(b.volume - a.volume) / Math.max(1e-9, Math.abs(a.volume))).toBeLessThan(1e-5);
    for (let i = 0; i < 6; i += 1) {
      expect(Math.abs(b.bounds[i] - a.bounds[i])).toBeLessThan(1e-4);
    }
    if (exactCounts) {
      expect(b.surfaceTypes).toEqual(a.surfaceTypes);
    } else {
      expect(Object.keys(b.surfaceTypes).sort()).toEqual(Object.keys(a.surfaceTypes).sort());
    }
  } finally {
    cad.release(baseSolid);
    cad.release(fastSolid);
  }
}

beforeAll(async () => {
  await loadTextFonts();
  const wasm = join(dirname(fileURLToPath(import.meta.resolve("occt-wasm"))), "occt-wasm.wasm");
  cad = await OcctKernel.init({ wasm });
}, 60_000);

afterAll(() => {
  cad?.[Symbol.dispose]();
});

describe("GP58-24 exact CAD solid speedup parity", () => {
  it.each<[string, Partial<WorkplaneShape>, boolean]>([
    ["default GT2 pulley", {}, true],
    ["pulley without flanges", { pulleyFlange: 0 }, true],
    ["pulley without hub", { pulleyHubHeight: 0 }, true],
    ["bare toothed band", { pulleyFlange: 0, pulleyHubHeight: 0, centerHoleSize: 0 }, true],
    // Equal-radius flange and hub merge into one continuous cylinder (123 instead of 124 split cylinders).
    ["pulley with hub as wide as flanges", { pulleyHubDiameter: 100 }, false],
    ["pulley with thrust rings", { pulleyThrustRing: true }, true],
    ["pulley with D-flat bore", { boreForm: "d", boreFlat: 1 }, true],
    ["pulley with single bearing seat", { pulleyBearing: "608", pulleyBearingCount: 1, pulleyHubHeight: 0 }, true],
    ["pulley with dual bearing seats", { pulleyBearing: "608", pulleyBearingCount: 2, pulleyBeltWidth: 18, pulleyHubHeight: 0 }, true],
    ["60-tooth GT2 pulley", { teeth: 60, centerHoleSize: 8, pulleyHubDiameter: 22 }, true],
  ])("pulley STEP direct-sew matches default build: %s", (_label, extra, exactCounts) => {
    const part = cadModifierProfileForShape(catalogShape("pulley", extra), { single: true })!;
    expectParity(
      profileExtrusionSolid(cad, part, { forStep: false }),
      profileExtrusionSolid(cad, part, { forStep: true }),
      { exactCounts },
    );
  });

  it.each<[string, Partial<WorkplaneShape>]>([
    ["default caged ladder", {}],
    ["tall caged ladder without cage", { height: 90, ladderCage: false }],
    ["narrow-rung caged ladder", { height: 80, ladderRail: 1.2, ladderRung: 0.6 }],
    ["dense caged ladder", { height: 150, ladderRungSpacing: 3, ladderHoopSpacing: 12 }],
  ])("cagedLadder STEP builder matches default build: %s", (_label, extra) => {
    const part = cadModifierEnclosureForShape(catalogShape("cagedLadder", extra))!;
    expectParity(
      enclosurePartSolid(cad, part, { forStep: false }),
      enclosurePartSolid(cad, part, { forStep: true }),
    );
  });

  it.each<[string, PanelScaleFields]>([
    ["default dial with arc", { panelScaleType: "dial", panelScaleArc: true }],
    ["full 360 dial with arc", { panelScaleType: "dial", panelScaleArc: true, panelScaleAngle: 360, panelScaleSteps: 8, panelScaleMinor: 1 }],
    ["dense dial with arc", { panelScaleType: "dial", panelScaleArc: true, panelScaleSteps: 12, panelScaleMinor: 3, panelScaleDiameter: 60 }],
    ["linear scale", { panelScaleType: "linear", panelScaleSteps: 10, panelScaleMinor: 2, panelScaleLength: 60 }],
  ])("panelScale STEP 2D union matches default build: %s", (_label, fields) => {
    const part = cadModifierEnclosureForShape(panelScaleShape(fields))!;
    expectParity(
      enclosurePartSolid(cad, part, { forStep: false }),
      enclosurePartSolid(cad, part, { forStep: true }),
    );
  });

  it.each<[string, Partial<WorkplaneShape>, boolean]>([
    // Default knurl has a shallow chamfer that does not reach the root circle: rotating the revolve seam
    // out of the first wedge avoids the two seam-split cone artifacts on tooth 0 (60 cones instead of 62).
    ["default straight knurl", {}, false],
    ["deep-chamfer straight knurl", { knurlCount: 40, knurlChamfer: 1 }, true],
    ["round knurl with chamfer", { knurlPattern: "round", knurlCount: 30, knurlChamfer: 1 }, true],
    ["twisted knurl with chamfer", { knurlCount: 20, knurlChamfer: 1, extrudeTwist: 45 }, true],
  ])("knurl STEP builder matches default build: %s", (_label, extra, exactCounts) => {
    const part = cadModifierProfileForShape(catalogShape("knurl", extra), { single: true })!;
    expectParity(
      profileExtrusionSolid(cad, part, { forStep: false }),
      profileExtrusionSolid(cad, part, { forStep: true }),
      { exactCounts },
    );
  });

  it.each<[string, Partial<WorkplaneShape>]>([
    ["default thread", {}],
    ["long M6 rod", { threadRole: "rod", threadDiameter: 6, threadPitch: 1, height: 30 }],
    ["M8 nut", { threadRole: "nut", threadDiameter: 8, threadPitch: 1.25, height: 8 }],
    ["M8 hex screw", { threadRole: "screw", threadHead: "hex", threadDiameter: 8, threadPitch: 1.25, height: 24 }],
    ["M8 star-knob screw", { threadRole: "screw", threadHead: "knob", threadKnobLobes: 6, width: 32, depth: 32, threadDiameter: 8, threadPitch: 1.25, height: 28 }],
    ["M8 wing screw", { threadRole: "screw", threadHead: "wing", width: 32, depth: 32, threadDiameter: 8, threadPitch: 1.25, height: 28 }],
    ["two-start rod", { threadRole: "rod", threadStarts: 2, height: 20 }],
  ])("thread STEP builder matches default build: %s", (_label, extra) => {
    const part = cadModifierThreadForShape(catalogShape("thread", extra))!;
    expectParity(
      threadPartSolid(cad, part, { retrySew: false, forStep: false }),
      threadPartSolid(cad, part, { retrySew: true, forStep: true }),
    );
  });
});
