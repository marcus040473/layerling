import { describe, expect, it } from "vitest";
import { cad, plate, cachedSolid, meshVolume, meshBounds } from "./helpers/gridfinityHarness";

/*
 * Large 16 x 16 Gridfinity baseplate as an exact body.
 * Split from cadGridfinityShape.e2e.ts so CI runs it in parallel.
 */

describe("exact Gridfinity bodies (16 x 16 large plate)", () => {
  it("builds a large plate of 16 x 16 units as one valid solid with the mesh's volume and box", () => {
    const part = plate({ width: 672, depth: 672, gridfinityLargePlate: true });
    const solid = cachedSolid(part);
    expect(cad.isValid(solid)).toBe(true);
    const exact = Math.abs(cad.getVolume(solid));
    // The mesh draws the arcs as polygons inside them, so it is a little smaller.
    expect(Math.abs(exact - meshVolume(part)) / exact).toBeLessThan(0.002);
    const box = cad.getBoundingBox(solid);
    const { min, max } = meshBounds(part);
    [box.xmin - min[0], box.ymin - min[1], box.zmin - min[2], box.xmax - max[0], box.ymax - max[1], box.zmax - max[2]].forEach((d) => expect(Math.abs(d)).toBeLessThan(0.01));
  });
});
