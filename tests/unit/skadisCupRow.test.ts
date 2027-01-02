import { beforeAll, describe, expect, it } from "vitest";
import manifoldModule, { type ManifoldToplevel } from "manifold-3d";
import { createSkadisGeometry, MAX_SKADIS_CUP_ROW_DEPTH, MAX_SKADIS_CUP_ROW_WIDTH, skadisCadPart, skadisCupDiametersSetting, skadisCupRowInside, skadisCupRowIsRound, skadisCupRowSize, skadisDepthForHolder, skadisHolderDepth, skadisNotches, type SkadisGeometryOptions } from "@/lib/skadisGeometry";
import { normalizeSkadisCompartmentWidths } from "@/lib/shapeSettingLimits";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { libraryShapeAssets, makeShapeFromAsset } from "@/lib/shapeCatalog";
import { idleSettingNote } from "@/lib/mcpIdleSettings";
import { mcpSkadisUpdatePatch } from "@/lib/mcpShapeSettings";
import { normalizeShapeCustomizations } from "@/lib/workplaneSettings";
import { canonicalizeShape, shapeDepth, shapeWidth } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

/*
 * Several Nordic Cups in a row on one mount (Discussion #3303): round cups of different sizes side by side, each as wide
 * inside as its number says.
 */

let runtime: ManifoldToplevel;

beforeAll(async () => {
  runtime = await manifoldModule();
  runtime.setup();
  rememberManifoldRuntime(runtime);
});

/** A row in the size its diameters ask for. */
function row(skadisCupDiameters: string, fields: Partial<SkadisGeometryOptions> = {}): SkadisGeometryOptions {
  const { width, holder } = skadisCupRowSize(skadisCupDiameters.split(" ").map(Number), fields.skadisWall);
  return { width, height: 90, depth: skadisDepthForHolder(holder), skadisPart: "cup", skadisCupDiameters, ...fields } as SkadisGeometryOptions;
}

function body(options: SkadisGeometryOptions) {
  const geometry = createSkadisGeometry(options);
  const positions = geometry.getAttribute("position").array;
  const mesh = new runtime.Mesh({ numProp: 3, vertProperties: Float32Array.from(positions), triVerts: Uint32Array.from({ length: positions.length / 3 }, (_, index) => index) });
  mesh.merge();
  geometry.dispose();
  return new runtime.Manifold(mesh);
}

/** The middle of a cup in x and z, from its place in the row and the size inside. */
function middles(options: SkadisGeometryOptions, wall = 2) {
  let left = -options.width / 2;
  const plateBack = options.depth! / 2 - skadisHolderDepth(options.depth!);
  return skadisCupRowInside(options)!.map(({ width, depth }) => {
    const x = left + wall + width / 2;
    left += width + wall;
    return { x, z: plateBack + wall + depth / 2, width, depth };
  });
}

/** How much of a thin upright pin at (x, z) between two heights is filled, from 0 to 1. */
function filled(solid: ReturnType<typeof body>, x: number, z: number, from: number, to: number) {
  const pin = runtime.Manifold.cube([0.1, to - from, 0.1]).translate([x - 0.05, from, z - 0.05]);
  return solid.intersect(pin).volume() / pin.volume();
}

const cup = (fields: Partial<WorkplaneShape> = {}): WorkplaneShape => ({ ...makeShapeFromAsset(libraryShapeAssets.find((item) => item.id === "skadisCup")!, { x: 0, z: 0 }), ...fields });

describe("several Nordic Cups in a row (Discussion #3303)", () => {
  it("takes the size at which every cup is round and as wide inside as its number", () => {
    const options = row("60 90 30");
    expect(options.width).toBeCloseTo(180 + 4 * 2, 9);
    expect(skadisHolderDepth(options.depth!)).toBeCloseTo(94, 9);
    const inside = skadisCupRowInside(options)!;
    [60, 90, 30].forEach((diameter, index) => {
      expect(inside[index].width).toBeCloseTo(diameter, 6);
      expect(inside[index].depth).toBeCloseTo(diameter, 6);
    });
    expect(skadisCupRowIsRound(options)).toBe(true);
    expect(skadisCupRowIsRound({ ...options, width: 250 })).toBe(false);
  });

  it("is one sound body with a floor and an open room in every cup", () => {
    for (const diameters of ["60 90 30", "50 50", "25 100 25", "40 40.1", "12 14 90 14 12"]) for (const more of [{}, { skadisSnapLock: true }, { skadisFloor: 0 }] as Partial<SkadisGeometryOptions>[]) {
      const options = row(diameters, more);
      const solid = body(options);
      const what = `${diameters} ${JSON.stringify(more)}`;
      expect(solid.status(), what).toBe("NoError");
      expect(solid.decompose(), what).toHaveLength(1);
      const box = solid.boundingBox();
      expect(box.max[0] - box.min[0], what).toBeCloseTo(options.width, 2);
      expect(box.max[2], what).toBeCloseTo(options.depth! / 2, 1);
      for (const { x, z, width } of middles(options)) {
        // Two thirds of the way to the front, clear of the thick back of a small cup.
        const at = z + width / 4;
        expect(filled(solid, x, at, 3, 90), what).toBeCloseTo(0, 6);
        expect(filled(solid, x, at, 0, 1), what).toBeCloseTo("skadisFloor" in more ? 0 : 1, 6);
        // Its front wall, half way through.
        expect(filled(solid, x, z + width / 2 + 1, 0, 90), what).toBeCloseTo(1, 6);
      }
    }
  });

  it("joins a small cup to a large one with a web between their middles", () => {
    const options = row("30 90");
    const solid = body(options);
    const [small, large] = middles(options);
    const length = Math.hypot(large.x - small.x, large.z - small.z);
    // Between the two outer walls the web stands from the bottom to the rim.
    const along = (17 + (length - 47)) / 2 / length;
    expect(length).toBeGreaterThan(17 + 47 + 1);
    expect(filled(solid, small.x + (large.x - small.x) * along, small.z + (large.z - small.z) * along, 0, 90)).toBeCloseTo(1, 6);
  });

  it("gives each cup its own front notch and the outer two the side ones", () => {
    const options = row("60 90 30", { skadisNotchFront: true, skadisNotchLeft: true, skadisNotchRight: true, skadisNotchDepth: 20 });
    const notches = skadisNotches(options);
    expect(notches.map((notch) => notch.side)).toEqual(["left", "front", "front", "front", "right"]);
    const solid = body(options);
    expect(solid.decompose()).toHaveLength(1);
    const cups = middles(options);
    for (const { x, z, width } of cups) {
      expect(filled(solid, x, z + width / 2 + 1, 75, 90)).toBeCloseTo(0, 6);
      expect(filled(solid, x, z + width / 2 + 1, 0, 69)).toBeCloseTo(1, 6);
    }
    expect(filled(solid, cups[0].x - 31, cups[0].z, 75, 90)).toBeCloseTo(0, 6);
    expect(filled(solid, cups[2].x + 16, cups[2].z, 75, 90)).toBeCloseTo(0, 6);
    // The walls between the cups stay whole.
    expect(filled(solid, cups[1].x - 46, cups[1].z, 0, 90)).toBeCloseTo(1, 6);
    expect(filled(solid, cups[1].x + 46, cups[1].z, 0, 90)).toBeCloseTo(1, 6);
  });

  it("is a single cup without room for the row, and never larger than the largest size", () => {
    expect(skadisCupRowInside({ ...row("60 90 30"), width: 8 })).toBeNull();
    expect(skadisCupRowInside(row("1 90"))).toBeNull();
    for (const diameters of ["1000 1000", "1000 10", Array(31).fill("1000").join(" ")]) {
      const { width, holder } = skadisCupRowSize(diameters.split(" ").map(Number));
      expect(width).toBeLessThanOrEqual(MAX_SKADIS_CUP_ROW_WIDTH + 1e-9);
      expect(holder).toBeLessThanOrEqual(MAX_SKADIS_CUP_ROW_DEPTH + 1e-9);
    }
    const plain = { width: 60, height: 90, depth: skadisDepthForHolder(60), skadisPart: "cup" } as SkadisGeometryOptions;
    expect(skadisCupRowInside(plain)).toBeNull();
    expect(skadisCupRowInside({ ...plain, skadisPart: "bin", skadisCupDiameters: "60 30" })).toBeNull();
    expect(skadisCadPart(plain)).toMatchObject({ part: "cup", row: null });
  });

  it("reads numbers in another unit and refuses a text that is none", () => {
    expect(normalizeSkadisCompartmentWidths("2.375 3.5", 25.4)).toBe("60.33 88.9");
    expect(normalizeSkadisCompartmentWidths("0.065 0.09", 1000)).toBe("65 90");
    expect(normalizeSkadisCompartmentWidths("2 40", 25.4)).toBeNull();
    for (const wrong of ["wide", "60", 60]) expect(() => skadisCupDiametersSetting(wrong, "cup")).toThrow(/skadisCupDiameters must be/);
    expect(skadisCupDiametersSetting("60, 30", "cup")).toBe("60 30");
    expect(skadisCupDiametersSetting("60 30", "bin")).toBeUndefined();
    expect(skadisCupDiametersSetting("", "cup")).toBeUndefined();
  });

  it("sizes the cup over the AI interface", () => {
    const update = (target: WorkplaneShape, params: Record<string, unknown>) => {
      const { skadisCupDiameters: _diameters, ...plain } = params;
      const patch = plain as Partial<WorkplaneShape>;
      return canonicalizeShape({ ...target, ...patch, ...mcpSkadisUpdatePatch(target, patch, params) });
    };
    const inside = (target: WorkplaneShape) => skadisCupRowInside({ ...target, width: shapeWidth(target), depth: shapeDepth(target) })?.map((each) => [Math.round(each.width * 100) / 100, Math.round(each.depth * 100) / 100]);
    const made = update(cup(), { skadisCupDiameters: "60 90 30" });
    expect(made.skadisCupDiameters).toBe("60 90 30");
    expect(inside(made)).toEqual([[60, 60], [90, 90], [30, 30]]);
    // Another wall keeps the rooms; another width shares them out in the same ratio, round; a depth of its own holds.
    expect(inside(update(made, { skadisWall: 3 }))).toEqual([[60, 60], [90, 90], [30, 30]]);
    expect(inside(update(made, { skadisCupDiameters: "60 90 30", width: 98 }))).toEqual([[30, 30], [45, 45], [15, 15]]);
    expect(shapeDepth(update(made, { skadisCupDiameters: "40 40", depth: 80 }))).toBe(80);
    const single = update(made, { skadisCupDiameters: "" });
    expect(single.skadisCupDiameters).toBeUndefined();
    expect(shapeWidth(single)).toBeCloseTo(94, 6);
    expect(mcpSkadisUpdatePatch(made, { skadisPart: "bin" }, { skadisPart: "bin" })).toHaveProperty("skadisCupDiameters", undefined);
    expect(mcpSkadisUpdatePatch(cup(), { height: 50 }, { height: 50 })).not.toHaveProperty("width");
  });

  it("says over the AI interface when the diameters have no effect", () => {
    const note = (target: WorkplaneShape) => idleSettingNote("update_object", { skadisCupDiameters: "60 90" }, { object: { id: target.id } }, [target]);
    const { width, holder } = skadisCupRowSize([60, 90]);
    expect(note(cup({ width, depth: skadisDepthForHolder(holder), skadisCupDiameters: "60 90" }))).toBeNull();
    expect(note(cup({ width: 24.5, skadisWall: 8, skadisCupDiameters: "60 90" }))).toContain("do not fit");
    expect(note(cup({ skadisPart: "bin" }))).toContain("skadisPart cup");
  });

  it("is kept with the shape's own defaults", () => {
    const saved = normalizeShapeCustomizations({ skadis: { skadisPart: "cup", skadisCupDiameters: "60, 90" } } as never);
    expect(saved.skadis?.skadisCupDiameters).toBe("60 90");
    const broken = normalizeShapeCustomizations({ skadis: { skadisPart: "cup", skadisCupDiameters: "x" } } as never);
    expect(broken.skadis?.skadisCupDiameters).toBeUndefined();
  });
});
