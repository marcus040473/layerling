import { describe, expect, it } from "vitest";
import {
  DECOMPOSE_DEFAULTS,
  DECOMPOSE_OFFSET_MAX,
  clampDecomposeCount,
  clampDecomposeOffset,
  decomposeAxisPositions,
  decomposeLooseName,
  decomposeModeReady,
  decomposePlan,
  decomposeProgress,
  decomposeReport,
  decomposeSettingsFromParams,
  decomposeUnevenCount,
  normalizeDecomposeSettings,
  type DecomposeAxisPlan,
  type DecomposePartFacts,
  type DecomposeSettings,
} from "@/lib/decompose";
import { MAX_SPLIT_PIECES } from "@/lib/modelSplit";
import { MAX_SPLIT_FIT_PIECES, splitFitPlan, type SplitFitBed } from "@/lib/splitFit";

/*
 * Decompose: its own tool for parts too large for the printer, which plans its planes by build volume (evenly, unevenly
 * where that saves a piece, or on a shifted grid) or into N pieces, and checks every piece and seam before download.
 */

/** The corners of a box `width` x `depth` x `height` (mm, X x Y x Z as the panel names them) standing on the plate. */
function corners(width: number, depth: number, height: number): Array<[number, number, number]> {
  const out: Array<[number, number, number]> = [];
  for (const x of [-width / 2, width / 2]) for (const y of [0, height]) for (const z of [-depth / 2, depth / 2]) out.push([x, y, z]);
  return out;
}

const bed = (width: number, depth: number, height = 0): SplitFitBed => ({ width, depth, height });
const settings = (patch: Partial<DecomposeSettings> = {}): DecomposeSettings => ({ ...DECOMPOSE_DEFAULTS, ...patch });

function ready(plan: ReturnType<typeof decomposePlan>) {
  if (!plan || (plan.status !== "ready" && plan.status !== "fits")) throw new Error(`no plan: ${JSON.stringify(plan)}`);
  return plan;
}

function axisOf(plan: ReturnType<typeof ready>, axis: "x" | "y" | "z") {
  return plan.axes.find((entry) => entry.axis === axis) as DecomposeAxisPlan;
}

describe("decompose: settings", () => {
  it("clamps counts to 1 .. MAX_SPLIT_PIECES and rounds them", () => {
    expect(clampDecomposeCount(0)).toBe(1);
    expect(clampDecomposeCount(-3)).toBe(1);
    expect(clampDecomposeCount(1)).toBe(1);
    expect(clampDecomposeCount(2.4)).toBe(2);
    expect(clampDecomposeCount(MAX_SPLIT_PIECES)).toBe(MAX_SPLIT_PIECES);
    expect(clampDecomposeCount(MAX_SPLIT_PIECES + 1)).toBe(MAX_SPLIT_PIECES);
    expect(clampDecomposeCount(Number.NaN)).toBe(1);
    expect(clampDecomposeCount("3")).toBe(1);
  });

  it("clamps the grid's offset to its range, the ends included", () => {
    expect(clampDecomposeOffset(DECOMPOSE_OFFSET_MAX)).toBe(DECOMPOSE_OFFSET_MAX);
    expect(clampDecomposeOffset(-DECOMPOSE_OFFSET_MAX)).toBe(-DECOMPOSE_OFFSET_MAX);
    expect(clampDecomposeOffset(DECOMPOSE_OFFSET_MAX + 1)).toBe(DECOMPOSE_OFFSET_MAX);
    expect(clampDecomposeOffset(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it("normalizes a patch onto a base and keeps what the patch leaves out", () => {
    const base = normalizeDecomposeSettings({ mode: "count", counts: { x: 3 } });
    expect(base.mode).toBe("count");
    expect(base.counts).toEqual({ x: 3, y: 1, z: 1 });
    const next = normalizeDecomposeSettings({ counts: { z: 99 }, distribution: "grid", center: true, offset: { y: -999 } }, base);
    expect(next).toMatchObject({ mode: "count", distribution: "grid", center: true, counts: { x: 3, y: 1, z: MAX_SPLIT_PIECES }, offset: { x: 0, y: -DECOMPOSE_OFFSET_MAX, z: 0 } });
    expect(normalizeDecomposeSettings({ mode: "nope" as never }).mode).toBe("bed");
  });

  it("has all three modes ready, by colours too, which plans no planes", () => {
    expect(decomposeModeReady("bed")).toBe(true);
    expect(decomposeModeReady("count")).toBe(true);
    expect(decomposeModeReady("colors")).toBe(true);
    expect(decomposePlan(corners(300, 100, 50), settings({ mode: "colors" }), bed(200, 200), 5, 0)).toBeNull();
  });

  it("keeps the colours' depth in its range and takes a main colour only as #rrggbb", () => {
    expect(normalizeDecomposeSettings({ colorDepth: 0 }).colorDepth).toBe(0.2);
    expect(normalizeDecomposeSettings({ colorDepth: 99 }).colorDepth).toBe(20);
    expect(normalizeDecomposeSettings({ colorBase: "#FF0000" }).colorBase).toBe("#ff0000");
    expect(normalizeDecomposeSettings({ colorBase: "red" }).colorBase).toBeNull();
    expect(normalizeDecomposeSettings({}, { ...DECOMPOSE_DEFAULTS, colorBase: "#00ff00" }).colorBase).toBe("#00ff00");
  });
});

describe("decompose: by build volume", () => {
  it("takes the margin on both sides and the connector's overhang off the plate", () => {
    // 200 plate, 5 margin: 190 of room; a 6 mm peg leaves 184 for a piece that carries one.
    const plan = ready(decomposePlan(corners(360, 100, 50), settings(), bed(200, 200), 5, 6));
    const x = axisOf(plan, "x");
    expect(x.room).toBeCloseTo(184);
    expect(x.count).toBe(2);
    expect(plan.total).toBe(2);
  });

  it("splits unevenly where the last piece, which carries no peg, saves one (361 mm)", () => {
    // Room 185 (195 - 2 x 5), pegs 6: 179 for a piece with a peg, 185 for the last one.
    const points = corners(361, 100, 50);
    const even = splitFitPlan(points, bed(195, 195), 5, 6);
    expect(even && even.status === "ready" ? even.total : 0).toBe(3);
    const plan = ready(decomposePlan(points, settings(), bed(195, 195), 5, 6));
    const x = axisOf(plan, "x");
    expect(x.count).toBe(2);
    expect(x.uneven).toBe(true);
    const first = x.positions[0] - x.min;
    const last = x.max - x.positions[0];
    expect(first).toBeLessThanOrEqual(179 + 1e-6);
    expect(last).toBeLessThanOrEqual(185 + 1e-6);
    expect(last).toBeGreaterThan(first);
  });

  it("keeps an even split where the uneven one saves nothing, and without an overhang", () => {
    const plan = ready(decomposePlan(corners(500, 100, 50), settings(), bed(200, 200), 5, 0));
    const x = axisOf(plan, "x");
    expect(x.count).toBe(3);
    expect(x.uneven).toBeUndefined();
    expect(x.positions.map((position) => position - x.min)).toEqual([500 / 3, 1000 / 3].map((value) => expect.closeTo(value, 6)));
  });

  it("counts the uneven split's pieces exactly at its boundaries", () => {
    expect(decomposeUnevenCount(185, 179, 185)).toBe(1);
    expect(decomposeUnevenCount(185.01, 179, 185)).toBe(2);
    expect(decomposeUnevenCount(364, 179, 185)).toBe(2);
    expect(decomposeUnevenCount(364.01, 179, 185)).toBe(3);
  });

  it("lays a grid of cells as long as the room from the start, the rest at the far end", () => {
    const { positions } = decomposeAxisPositions(0, 250, 100, 100, "grid");
    expect(positions).toEqual([100, 200]);
  });

  it("centres the rest of the grid on both ends", () => {
    const { positions } = decomposeAxisPositions(0, 250, 100, 100, "grid", 0, true);
    // Three cells of 100 hold 300: 50 left over, 25 on each end.
    expect(positions).toEqual([75, 175]);
  });

  it("shifts the grid by its offset, and a whole cell further is the same grid", () => {
    expect(decomposeAxisPositions(0, 250, 100, 100, "grid", 30).positions).toEqual([30, 130, 230]);
    expect(decomposeAxisPositions(0, 250, 100, 100, "grid", 130).positions.map((value) => Number(value.toFixed(6)))).toEqual([30, 130, 230]);
    expect(decomposeAxisPositions(0, 250, 100, 100, "grid", -30).positions).toEqual([70, 170]);
    // An offset of exactly one cell puts no plane on the part's edge.
    expect(decomposeAxisPositions(0, 250, 100, 100, "grid", 100).positions).toEqual([100, 200]);
  });

  it("never makes a grid cell longer than the room", () => {
    for (const offset of [0, 7, 33, 50, 99.9, -12]) {
      for (const center of [false, true]) {
        const { positions } = decomposeAxisPositions(0, 437, 90, 96, "grid", offset, center);
        const cuts = [0, ...positions, 437];
        for (let index = 1; index < cuts.length; index += 1) expect(cuts[index] - cuts[index - 1]).toBeLessThanOrEqual(90 + 1e-6);
      }
    }
  });

  it("says a part that fits needs no cut, and tries the plate turned", () => {
    expect(decomposePlan(corners(150, 100, 50), settings(), bed(200, 200), 5, 6)?.status).toBe("fits");
    // 120 x 180 fits a 200 x 140 plate turned, whole.
    const plan = decomposePlan(corners(120, 180, 50), settings(), bed(200, 140), 5, 0);
    expect(plan?.status).toBe("fits");
    expect(plan && "turned" in plan ? plan.turned : undefined).toBe(true);
  });

  it("refuses when the margin and the connector leave no room, or too many pieces", () => {
    expect(decomposePlan(corners(400, 100, 50), settings(), bed(20, 20), 5, 10)?.status).toBe("noRoom");
    const many = decomposePlan(corners(2000, 100, 50), settings(), bed(100, 100), 5, 0);
    expect(many?.status).toBe("tooMany");
    const all = decomposePlan(corners(900, 900, 50), settings(), bed(100, 100), 5, 0);
    expect(all?.status === "tooMany" && all.total > MAX_SPLIT_FIT_PIECES).toBe(true);
  });

  it("cuts the height only with a build height", () => {
    const without = ready(decomposePlan(corners(100, 100, 500), settings(), bed(200, 200, 0), 5, 0));
    expect(without.status).toBe("fits");
    const withHeight = ready(decomposePlan(corners(100, 100, 500), settings(), bed(200, 200, 250), 5, 0));
    expect(axisOf(withHeight, "y").count).toBe(2);
  });

  it("names the longest piece in each direction in pieceSize", () => {
    const plan = ready(decomposePlan(corners(361, 100, 50), settings(), bed(195, 195), 5, 6));
    const x = axisOf(plan, "x");
    expect(plan.pieceSize.x).toBeCloseTo(x.max - x.positions[0]);
  });
});

describe("decompose: into N pieces", () => {
  it("cuts each direction into its count, whatever the plate", () => {
    const plan = ready(decomposePlan(corners(300, 200, 100), settings({ mode: "count", counts: { x: 3, y: 2, z: 1 } }), bed(10, 10), 5, 50));
    expect(axisOf(plan, "x").count).toBe(3);
    expect(axisOf(plan, "y").count).toBe(2);
    expect(axisOf(plan, "z").count).toBe(1);
    expect(plan.total).toBe(6);
    expect(plan.planes).toHaveLength(3);
  });

  it("says one piece in every direction cuts nothing, and refuses more than it cuts at once", () => {
    expect(decomposePlan(corners(300, 200, 100), settings({ mode: "count", counts: { x: 1, y: 1, z: 1 } }), bed(10, 10), 5, 0)?.status).toBe("fits");
    const plan = decomposePlan(corners(300, 200, 100), settings({ mode: "count", counts: { x: 10, y: 10, z: 1 } }), bed(10, 10), 5, 0);
    expect(plan?.status).toBe("tooMany");
  });

  it("has no plan without points", () => {
    expect(decomposePlan([], settings({ mode: "count" }), bed(200, 200), 5, 0)).toBeNull();
    expect(decomposePlan([], settings(), bed(200, 200), 5, 0)).toBeNull();
  });
});

describe("decompose: the release check", () => {
  const part = (patch: Partial<DecomposePartFacts> = {}): DecomposePartFacts => ({ id: "a", name: "A", size: { width: 100, depth: 100, height: 50 }, closed: true, fromLoose: false, bodies: 1, ...patch });
  const tally = (patch = {}) => ({ placed: 4, faces: 1, tooSmall: 0, tooThin: 0, ...patch });

  it("is green when every piece fits, is closed and one body, and every seam got connectors", () => {
    const report = decomposeReport([part(), part({ id: "b" })], [{ axis: "x", position: 0, tally: tally() }], { width: 200, depth: 200, height: 0 }, "dowels");
    expect(report.light).toBe("green");
    expect(report.parts.every((entry) => entry.fits && entry.problems.length === 0)).toBe(true);
  });

  it("is red for a piece too big as made, measured with its connectors, and takes it turned", () => {
    const tooBig = decomposeReport([part({ size: { width: 205, depth: 100, height: 50 } })], [], { width: 200, depth: 200, height: 0 }, "dowels");
    expect(tooBig.light).toBe("red");
    expect(tooBig.parts[0].problems).toContain("decompose.problem.tooBig");
    const turned = decomposeReport([part({ size: { width: 100, depth: 190, height: 50 } })], [], { width: 200, depth: 120, height: 0 }, "dowels");
    expect(turned.parts[0].fits).toBe(true);
    const tall = decomposeReport([part({ size: { width: 100, depth: 100, height: 260 } })], [], { width: 200, depth: 200, height: 250 }, "dowels");
    expect(tall.parts[0].fits).toBe(false);
  });

  it("is red for an open piece or one of loose bodies, yellow for one taken apart and named", () => {
    expect(decomposeReport([part({ closed: false })], [], null, "dowels").light).toBe("red");
    expect(decomposeReport([part({ bodies: 2 })], [], null, "dowels").light).toBe("red");
    const apart = decomposeReport([part({ fromLoose: true })], [], null, "dowels");
    expect(apart.light).toBe("yellow");
    expect(apart.parts[0].problems).toEqual(["decompose.problem.separated"]);
  });

  it("checks no plate for into N pieces", () => {
    expect(decomposeReport([part({ size: { width: 2000, depth: 2000, height: 2000 } })], [], null, "dowels").light).toBe("green");
  });

  it("rates each seam: none placed is red, some left out or smaller is yellow, no connectors at all is yellow", () => {
    const seams = decomposeReport([part()], [
      { axis: "x", position: 0, tally: tally({ placed: 0, tooSmall: 1 }) },
      { axis: "x", position: 50, tally: tally({ tooThin: 1 }) },
      { axis: "y", position: 10, tally: tally() },
      { axis: "y", position: 20, tally: tally({ faces: 0, placed: 0 }) },
    ], null, "dowels");
    expect(seams.seams.map((seam) => seam.light)).toEqual(["red", "yellow", "green", "green"]);
    expect(seams.seams[0].problems).toEqual(["decompose.problem.seamEmpty"]);
    expect(seams.seams[1].problems).toEqual(["decompose.problem.seamTooThin"]);
    expect(seams.light).toBe("red");
    const none = decomposeReport([part()], [{ axis: "x", position: 0 }], null, "none");
    expect(none.seams[0].problems).toEqual(["decompose.problem.noConnectors"]);
    expect(none.light).toBe("yellow");
  });
});

describe("decompose: names and progress", () => {
  it("names loose bodies with letters after the piece's name, past z too", () => {
    expect(decomposeLooseName("Box (X2 Y1)", 0)).toBe("Box (X2 Y1) a");
    expect(decomposeLooseName("Box", 1)).toBe("Box b");
    expect(decomposeLooseName("Box", 25)).toBe("Box z");
    expect(decomposeLooseName("Box", 26)).toBe("Box aa");
  });

  it("goes from 0 to 1 and stays there", () => {
    expect(decomposeProgress(0, 0)).toBe(0);
    expect(decomposeProgress(1, 4)).toBe(0.25);
    expect(decomposeProgress(5, 4)).toBe(1);
  });
});

describe("decompose: the release check leaves the dowels out", () => {
  it("lists a row of dowels wider than the plate as fine, and keeps the light of the pieces", () => {
    const report = decomposeReport([
      { id: "a", name: "A", size: { width: 100, depth: 100, height: 20 }, closed: true, fromLoose: false, bodies: 1 },
      { id: "d", name: "Dowels", size: { width: 600, depth: 10, height: 10 }, closed: true, fromLoose: false, bodies: 24, dowels: true },
    ], [], { width: 200, depth: 200, height: 0 }, "dowels");
    expect(report.parts[1]).toMatchObject({ light: "green", fits: true, problems: [] });
    expect(report.light).toBe("green");
  });
});

describe("decompose: the AI's settings", () => {
  it("takes the slicer's axes: Y is the scene's z, Z its height", () => {
    const settings = decomposeSettingsFromParams({ mode: "count", countX: 3, countY: 2, countZ: 4 });
    expect(settings.counts).toEqual({ x: 3, y: 4, z: 2 });
    const grid = decomposeSettingsFromParams({ distribution: "grid", gridOffsetX: 10, gridOffsetY: -20, gridOffsetZ: 30, gridCenter: true });
    expect(grid).toMatchObject({ mode: "bed", distribution: "grid", center: true, offset: { x: 10, y: 30, z: -20 } });
    expect(decomposeSettingsFromParams({})).toMatchObject({ mode: "bed", distribution: "even", center: false });
  });

  it("takes the ranges' ends and refuses past them", () => {
    expect(decomposeSettingsFromParams({ mode: "count", countX: 1, countY: MAX_SPLIT_PIECES }).counts).toMatchObject({ x: 1, z: MAX_SPLIT_PIECES });
    expect(decomposeSettingsFromParams({ distribution: "grid", gridOffsetX: DECOMPOSE_OFFSET_MAX, gridOffsetY: -DECOMPOSE_OFFSET_MAX }).offset).toMatchObject({ x: DECOMPOSE_OFFSET_MAX, z: -DECOMPOSE_OFFSET_MAX });
    expect(() => decomposeSettingsFromParams({ mode: "count", countX: 0 })).toThrow(/countX/);
    expect(() => decomposeSettingsFromParams({ mode: "count", countX: MAX_SPLIT_PIECES + 1 })).toThrow(/countX/);
    expect(() => decomposeSettingsFromParams({ mode: "count", countX: 2.5 })).toThrow(/countX/);
    expect(() => decomposeSettingsFromParams({ distribution: "grid", gridOffsetZ: DECOMPOSE_OFFSET_MAX + 1 })).toThrow(/gridOffsetZ/);
  });

  it("takes the colours' settings only by colours, and refuses settings of the other modes and unknown values", () => {
    expect(decomposeSettingsFromParams({ mode: "colors", colorDepth: 2, baseColor: "#FF0000" })).toMatchObject({ mode: "colors", colorDepth: 2, colorBase: "#ff0000" });
    expect(decomposeSettingsFromParams({ mode: "colors" })).toMatchObject({ colorDepth: 1.2, colorBase: null });
    expect(() => decomposeSettingsFromParams({ mode: "colors", colorDepth: 0.1 })).toThrow(/colorDepth/);
    expect(() => decomposeSettingsFromParams({ mode: "colors", colorDepth: 20.5 })).toThrow(/colorDepth/);
    expect(decomposeSettingsFromParams({ mode: "colors", colorDepth: 0.2 }).colorDepth).toBe(0.2);
    expect(decomposeSettingsFromParams({ mode: "colors", colorDepth: 20 }).colorDepth).toBe(20);
    expect(() => decomposeSettingsFromParams({ mode: "colors", baseColor: "red" })).toThrow(/baseColor/);
    expect(() => decomposeSettingsFromParams({ mode: "colors", countX: 2 })).toThrow(/mode colors/);
    expect(() => decomposeSettingsFromParams({ colorDepth: 2 })).toThrow(/go with mode colors/);
    expect(() => decomposeSettingsFromParams({ mode: "nope" })).toThrow(/mode/);
    expect(() => decomposeSettingsFromParams({ countX: 2 })).toThrow(/mode count/);
    expect(() => decomposeSettingsFromParams({ mode: "count", distribution: "grid" })).toThrow(/mode bed/);
    expect(() => decomposeSettingsFromParams({ gridCenter: true })).toThrow(/distribution grid/);
    expect(() => decomposeSettingsFromParams({ distribution: "grid", gridCenter: "yes" })).toThrow(/gridCenter/);
  });
});
