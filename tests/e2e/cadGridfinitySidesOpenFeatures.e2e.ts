import { describe, it } from "vitest";
import { bin, expectBuilt } from "./helpers/gridfinityHarness";
import { ALL_OPEN_SIDES } from "./helpers/gridfinitySidesCases";

/*
 * Open Gridfinity bins combined with scoops, shelves, compartments, and compartment labels.
 * Split from cadGridfinitySides.e2e.ts so CI runs it in parallel.
 */

describe("exact Gridfinity bins with open sides (scoops, shelves and compartments)", () => {
  it("builds open bins with scoops, shelves, compartments and their labels as one valid solid with the mesh's volume", () => {
    const labels = [{ column: 0, row: 0, side: "left" as const }, { column: 1, row: 1, side: "back" as const }, { column: 2, row: 1, side: "right" as const }, { column: 1, row: 0, side: "back" as const, length: 50 }];
    for (const opening of [{ gridfinityOpenFront: true }, { gridfinityOpenLeft: true }, { gridfinityOpenFront: true, gridfinityOpenBack: true }, { gridfinityOpenFront: true, gridfinityOpenRight: true }, { gridfinityOpenBack: true, gridfinityOpenFront: true, gridfinityOpenLeft: true }, ALL_OPEN_SIDES]) {
      expectBuilt(bin({ ...opening, gridfinityScoopBack: true, gridfinityScoopFront: true, gridfinityScoopLeft: true, gridfinityScoopRight: true }));
      expectBuilt(bin({ ...opening, gridfinityLabelBack: true, gridfinityLabelFront: true, gridfinityLabelLeft: true, gridfinityLabelRight: true }));
      expectBuilt(bin({ ...opening, gridfinityLabelBack: true, gridfinityLabelLeftLength: 20, gridfinityLabelLeft: true, gridfinityLabelCorner: "chamfer" }));
      expectBuilt(bin({ ...opening, gridfinityCompartmentsX: 3, gridfinityCompartmentsZ: 2, gridfinityScoopFront: true, gridfinityScoopLeft: true, gridfinityCompartmentLabels: labels }));
      expectBuilt(bin({ ...opening, gridfinityCompartmentsX: 3, gridfinityCompartmentsZ: 2, gridfinityLip: false, height: 21, gridfinityMagnets: true }));
    }
  }, 300_000);
});
