import { describe, it } from "vitest";
import { GRIDFINITY_LIP_HEIGHT } from "@/lib/gridfinityGeometry";
import { bin, expectBuilt } from "./helpers/gridfinityHarness";
import { OPEN_SIDE_COMBINATIONS } from "./helpers/gridfinitySidesCases";

/*
 * Exhaustive 15 open-side combinations on Gridfinity bins (lip, no lip, magnets, half-grid, raised floor, 1u height).
 * Split from cadGridfinitySides.e2e.ts so CI runs it in parallel.
 */

describe("exact Gridfinity bins with open sides (all 15 side combinations)", () => {
  it("builds every open bin as one valid solid with the mesh's volume and box, with the lip and without", () => {
    for (const opening of OPEN_SIDE_COMBINATIONS) {
      for (const extra of [{}, { gridfinityLip: false, height: 21 }, { gridfinityMagnets: true }]) expectBuilt(bin({ ...opening, ...extra }));
    }
  });

  it("builds every open bin on the half-size grid, on a raised floor and 1 height unit high", () => {
    for (const opening of OPEN_SIDE_COMBINATIONS) {
      for (const extra of [{ gridfinityHalfGrid: true, width: 20.5, depth: 41.5 }, { gridfinityFloorHeight: 12.5 }, { height: 7 + GRIDFINITY_LIP_HEIGHT }]) expectBuilt(bin({ ...opening, ...extra }));
    }
  });
});
