import { describe, expect, it } from "vitest";
import Module from "manifold-3d";
import { clickBumpPlaces, LID_DEFAULTS, lidClickBumpCountFits, lidForSolid, lidPanelAsk, MAX_CLICK_BUMP_COUNT, normalizeLidOptions, type LidOptions } from "@/lib/lidTool";
import { mcpLidUsed } from "@/lib/mcpActiveParts";
import { idleSettingNote } from "@/lib/mcpIdleSettings";

/* How many click bumps the longest side of a lid gets (Discussion #3344), for long lids such as a cable duct's. */

type Body = import("manifold-3d").Manifold;
const rectangle = (width: number, depth: number): [number, number][] => [[-width / 2, -depth / 2], [width / 2, -depth / 2], [width / 2, depth / 2], [-width / 2, depth / 2]];
const circle = (radius: number): [number, number][] => Array.from({ length: 96 }, (_, index) => [Math.cos((index / 48) * Math.PI) * radius, Math.sin((index / 48) * Math.PI) * radius]);

/** An open box standing on the plate, its walls 2 mm, in `columns` compartments with dividers 2 mm thick. */
async function box(width: number, depth: number, columns = 1) {
  const kernel = await Module();
  kernel.setup();
  const { cube } = kernel.Manifold;
  let body: Body = cube([width, 30, depth], true).translate([0, 15, 0]).subtract(cube([width - 4, 30, depth - 4], true).translate([0, 17, 0]));
  for (let index = 1; index < columns; index += 1) body = body.add(cube([2, 30, depth - 3.8], true).translate([-width / 2 + 2 + ((width - 4) * index) / columns, 15, 0]));
  return { kernel, body };
}

function made({ kernel, body }: Awaited<ReturnType<typeof box>>, options: Partial<LidOptions>) {
  const result = lidForSolid(kernel, body, normalizeLidOptions({ type: "plug", clickBumps: true, ...options }));
  if ("error" in result) throw new Error(result.error.code);
  const dimples = result.clickBumps!.dimples.decompose().map((dimple) => {
    const { min, max } = dimple.boundingBox();
    return { x: (min[0] + max[0]) / 2, z: (min[2] + max[2]) / 2 };
  });
  return { result, dimples };
}

describe("the number of click bumps on the longest side", () => {
  it("is a whole number from 0, automatic, to 20", () => {
    expect(LID_DEFAULTS.clickBumpCount).toBe(0);
    expect(MAX_CLICK_BUMP_COUNT).toBe(20);
    for (const [given, taken] of [[0, 0], [1, 1], [20, 20], [21, 20], [-3, 0], ["5", 5], [2.6, 3], ["x", 0], [null, 0]] as const) {
      expect(normalizeLidOptions({ clickBumpCount: given as number }).clickBumpCount).toBe(taken);
    }
  });

  it("spreads them evenly, with fewer on the shorter sides", () => {
    const places = clickBumpPlaces([rectangle(200, 80)], 5);
    const front = places.filter(({ outward }) => outward[1] < -0.9).map(({ point }) => Math.round(point[0]));
    expect(front).toEqual([-80, -40, 0, 40, 80]);
    expect(places.filter(({ outward }) => outward[0] > 0.9)).toHaveLength(2);
    expect(places).toHaveLength(14);
  });

  it("gives every side at least one, and no more than one for every 12 mm", () => {
    expect(clickBumpPlaces([rectangle(200, 20)], 1)).toHaveLength(4);
    expect(clickBumpPlaces([rectangle(36, 12)], 20)).toHaveLength(2 * 3 + 2);
    expect(clickBumpPlaces([rectangle(240, 11)], 20)).toHaveLength(2 * 20);
  });

  it("goes round a round lid, as many as fit", () => {
    expect(clickBumpPlaces([circle(40)], 6)).toHaveLength(6);
    expect(clickBumpPlaces([circle(40)], 1)).toHaveLength(1);
    expect(clickBumpPlaces([circle(10)], 20)).toHaveLength(5);
  });

  it("makes them on a long lid, lip or rim, with a dimple for each", { timeout: 60_000 }, async () => {
    const duct = await box(200, 30);
    for (const type of ["plug", "cap", "both"] as const) {
      const { result, dimples } = made(duct, { type, clickBumpCount: 5 });
      expect(result.clickBumps!.count, type).toBe(12);
      expect(dimples, type).toHaveLength(12);
      expect(result.lid.decompose(), type).toHaveLength(1);
      expect(made(duct, { type }).result.clickBumps!.count, type).toBe(6);
    }
  });

  it("leaves the hinge's side free and reckons with the other ones", { timeout: 60_000 }, async () => {
    const { dimples } = made(await box(200, 30), { clickBumpCount: 6, hinge: true });
    expect(dimples.filter(({ z }) => z > 10)).toHaveLength(6);
    expect(dimples.filter(({ z }) => z < -10)).toHaveLength(0);
  });

  it("keeps clear of a finger notch, none on top of another", { timeout: 60_000 }, async () => {
    const duct = await box(200, 30);
    for (const type of ["plug", "cap"] as const) {
      for (const clickBumpCount of [1, 3, 7, 15, 20]) {
        const { result, dimples } = made(duct, { type, clickBumpCount, handle: "notch", notches: 2 });
        // Two dimples that ran into each other would be one piece.
        expect(dimples, `${type} ${clickBumpCount}`).toHaveLength(result.clickBumps!.count);
        expect(result.clickBumps!.count).toBeGreaterThanOrEqual(2 * Math.min(clickBumpCount, 13));
      }
    }
  });

  it("counts on the longest divider when only the dividers get them", { timeout: 60_000 }, async () => {
    const { dimples } = made(await box(260, 60, 2), { clickBumpCount: 3, clickBumpsOn: "dividers" });
    expect(dimples.length).toBe(6);
    expect(dimples.every(({ x }) => Math.abs(x) < 3)).toBe(true);
  });

  it("gives the two sides of a thin divider theirs clear of each other, under split lids too", { timeout: 60_000 }, async () => {
    const { kernel, body } = await box(120, 100);
    const thin = { kernel, body: body.add(kernel.Manifold.cube([1.2, 30, 96.2], true).translate([0, 15, 0])) };
    for (const split of ["none", "each"] as const) {
      // The divider is 95.6 mm long inside the gap: room for seven of the eight.
      const { result, dimples } = made(thin, { clickBumpCount: 8, split });
      expect(dimples.filter(({ x }) => Math.abs(x) < 3), split).toHaveLength(14);
      expect(dimples, split).toHaveLength(result.clickBumps!.count);
    }
  });

  it("measures a cap over compartments by its own rim, not by theirs", { timeout: 60_000 }, async () => {
    const { dimples } = made(await box(200, 80, 4), { type: "cap", clickBumpCount: 5 });
    expect(dimples.filter(({ z }) => z > 35)).toHaveLength(5);
    expect(dimples).toHaveLength(14);
  });

  it("does not take the cut of a split cap for its longest side", { timeout: 60_000 }, async () => {
    const { dimples } = made(await box(120, 80, 3), { type: "cap", split: "each", clickBumpCount: 2 });
    // The outer lids' longest side is the box's 80 mm end, the middle one's its piece of the front and back.
    expect(dimples.filter(({ x, z }) => Math.abs(x) < 20 && Math.abs(z) > 35)).toHaveLength(4);
  });

  it("stays in one piece beside magnets and screws in the corners", { timeout: 60_000 }, async () => {
    const wide = await box(200, 60);
    for (const extra of [{ magnets: true, thickness: 4 }, { cornerScrews: true, thickness: 3 }] as Partial<LidOptions>[]) {
      for (const clickBumpCount of [5, 20]) {
        const { result, dimples } = made(wide, { ...extra, clickBumpCount });
        expect(result.lid.decompose(), JSON.stringify([extra, clickBumpCount])).toHaveLength(1);
        expect(dimples).toHaveLength(result.clickBumps!.count);
      }
    }
  });

  it("counts only for bumps on a lip or a rim", () => {
    const options = (patch: Partial<LidOptions>) => normalizeLidOptions({ clickBumps: true, clickBumpCount: 5, ...patch });
    for (const type of ["plug", "cap", "both"] as const) expect(lidPanelAsk(options({ type })).clickBumpCount).toBe(5);
    for (const type of ["slide", "slideOver", "flat", "screw"] as const) {
      expect(lidClickBumpCountFits(options({ type })), type).toBe(false);
      expect(lidPanelAsk(options({ type })).clickBumpCount, type).toBe(0);
    }
    expect(lidPanelAsk(options({ clickBumps: false })).clickBumpCount).toBe(0);
  });

  it("tells an AI when it did nothing", () => {
    expect(mcpLidUsed(normalizeLidOptions({ clickBumps: true, clickBumpCount: 5 }), false)).toMatchObject({ clickBumpCount: 5 });
    expect(mcpLidUsed(normalizeLidOptions({ type: "slide", clickBumps: true, clickBumpCount: 5 }), false)).not.toHaveProperty("clickBumpCount");
    expect(idleSettingNote("make_lid", { clickBumps: true, clickBumpCount: 5 }, { object: {} }, [])).toBeNull();
    expect(idleSettingNote("make_lid", { type: "slide", clickBumps: true, clickBumpCount: 5 }, { slide: {} }, [])).toMatch(/^clickBumpCount had no effect/);
    expect(idleSettingNote("make_lid", { clickBumpCount: 5 }, { object: {} }, [])).toMatch(/^clickBumpCount had no effect/);
    expect(idleSettingNote("make_lid", { clickBumpCount: 0 }, { object: {} }, [])).toBeNull();
    expect(idleSettingNote("make_lid", { type: "slide", clickBumpCount: "0" }, { slide: {} }, [])).toBeNull();
  });
});
