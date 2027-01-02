import { describe, expect, it } from "vitest";
import { gridfinityPlan } from "@/lib/gridfinityGeometry";
import { cad, bin, plate, cachedSolid, meshVolume, overlap, expectBuilt } from "./helpers/gridfinityHarness";

/*
 * Gridfinity plates with half cells in their padding and half-size bins as exact bodies.
 * Split from cadGridfinityPlatesAndBins.e2e.ts so CI runs them in parallel.
 */

describe("exact Gridfinity bodies (half cells and half-size bins)", () => {
  it("builds plates with half cells in their padding as one valid solid with the mesh's volume and box (Discussion #2078)", () => {
    for (const part of [
      plate({ depth: 67, gridfinityPaddingBack: 25, gridfinityHalfCells: true }),
      plate({ depth: 63, gridfinityPaddingBack: 21, gridfinityHalfCells: true }),
      plate({ width: 114, depth: 67, gridfinityPaddingBack: 25, gridfinityPaddingLeft: 30, gridfinityHalfCells: true }),
      plate({ width: 84, depth: 84, gridfinityPaddingBack: 21, gridfinityPaddingFront: 21, gridfinityPaddingLeft: 21, gridfinityPaddingRight: 21, gridfinityHalfCells: true }),
      plate({ width: 105, depth: 63, gridfinityPaddingBack: 21, gridfinityPaddingLeft: 21, gridfinityCornerRadius: 0, gridfinityHalfCells: true }),
      plate({ depth: 67, gridfinityPaddingBack: 25, gridfinitySwallowtail: true, gridfinityHalfCells: true }),
      plate({ depth: 67, gridfinityPaddingBack: 25, gridfinityClipNotches: true, gridfinityHalfCells: true }),
    ]) {
      const solid = expectBuilt(part);
      // Each half cell takes its socket out of the exact body as well: 1506.94 mm3, from its section with true arcs.
      const without = Math.abs(cad.getVolume(cachedSolid({ ...part, gridfinityHalfCells: false })));
      const taken = (without - Math.abs(cad.getVolume(solid))) / (gridfinityPlan(part).halfCells.length * 1506.94);
      expect(taken, JSON.stringify(part)).toBeGreaterThan(0.999);
      expect(taken, JSON.stringify(part)).toBeLessThan(1.001);
    }
    // A side whose half cells reach it is cut for its pockets and notches as well (Discussion #2236): two of each at the
    // back of 2 x 1 units, about 111 and 100 mm3 each, against the same plate 0.01 mm deeper there, whose side has none.
    const joining = { gridfinitySwallowtail: true, gridfinityClipNotches: true, gridfinityHalfCells: true };
    const reaching = expectBuilt(plate({ depth: 63, gridfinityPaddingBack: 21, ...joining }));
    const deeper = cachedSolid(plate({ depth: 63.01, gridfinityPaddingBack: 21.01, ...joining }));
    expect(Math.abs(cad.getVolume(deeper)) - Math.abs(cad.getVolume(reaching))).toBeGreaterThan(400);
    expectBuilt(plate({ width: 84, depth: 84, gridfinityPaddingBack: 21, gridfinityPaddingFront: 21, gridfinityPaddingLeft: 21, gridfinityPaddingRight: 21, ...joining }));
    // 0.01 mm left outside a row: a border that thin has edges shorter than 0.01 mm at the corners, as a padding of
    // 0.01 mm has, but the plate is still one valid solid with the mesh's volume.
    for (const thin of [
      plate({ depth: 63.01, gridfinityPaddingBack: 21.01, gridfinityHalfCells: true }),
      plate({ width: 105.01, depth: 65.38, gridfinityPaddingBack: 23.37, gridfinityPaddingFront: 0.01, gridfinityPaddingLeft: 21.01, gridfinityHalfCells: true }),
    ]) {
      const solid = cachedSolid(thin);
      expect(cad.isValid(solid)).toBe(true);
      expect(cad.isSolid(solid) ? 1 : cad.getSubShapes(solid, "solid").length).toBe(1);
      expect(Math.abs(Math.abs(cad.getVolume(solid)) - meshVolume(thin)) / Math.abs(cad.getVolume(solid))).toBeLessThan(0.002);
    }
  });

  it("seats a half-size bin in a half cell, and one reaching from it into a whole socket, as a bin in a whole socket", () => {
    // 2 units and 21 mm on the left: the row's cells are at x = -42, z = -10.5 and 10.5, the grid from x = -31.5.
    const row = cachedSolid(plate({ width: 105, gridfinityPaddingLeft: 21, gridfinityHalfCells: true }));
    for (const [width, x] of [[20.5, -42], [62.5, -21]]) {
      const seated = cad.translate(cachedSolid(bin({ gridfinityHalfGrid: true, width, depth: 20.5 })), x, 0.25, 10.5);
      expect(overlap(seated, row)).toBeLessThan(0.01);
      expect(overlap(cad.translate(seated, -0.3, 0, 0), row)).toBeGreaterThan(0.5);
    }
  });

  it("builds half-size bins as one valid solid with the mesh's volume, and four of their feet stand in one socket", () => {
    for (const part of [
      bin({ gridfinityHalfGrid: true, width: 20.5, depth: 20.5 }),
      bin({ gridfinityHalfGrid: true, width: 62.5, depth: 41.5, gridfinityMagnets: true }),
      bin({ gridfinityHalfGrid: true, width: 41.5, depth: 20.5, gridfinityLip: false, gridfinityMagnets: true, gridfinityScoopFront: true }),
    ]) {
      const solid = cachedSolid(part);
      expect(cad.isValid(solid)).toBe(true);
      const exact = Math.abs(cad.getVolume(solid));
      expect(Math.abs(exact - meshVolume(part)) / exact).toBeLessThan(0.002);
    }
    // A bin of 2 x 2 half units in a baseplate of one unit: seated 0.25 mm up it touches nothing; 0.3 mm sideways it would.
    const quarters = cad.translate(cachedSolid(bin({ gridfinityHalfGrid: true, width: 41.5, depth: 41.5 })), 0, 0.25, 0);
    const socket = cachedSolid(plate({ width: 42, depth: 42 }));
    expect(overlap(quarters, socket)).toBeLessThan(0.01);
    expect(overlap(cad.translate(quarters, 0.3, 0, 0), socket)).toBeGreaterThan(1);
  });
});
