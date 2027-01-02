import { describe, it } from "vitest";
import { expectBuilt } from "./helpers/gridfinityHarness";
import { divided, tray } from "./helpers/gridfinityDividersLowerHelper";

/*
 * Gridfinity bins with lower dividers: labels on dividers/walls, scoops, and lowest/highest heights.
 * Split from cadGridfinityDividersLower.e2e.ts so CI runs it in parallel.
 */

describe("exact Gridfinity bins with lower dividers (labels and scoops)", () => {
  it("builds labels on a divider and on the wall, scoops under the lower top, and the lowest and highest heights", () => {
    const labels = [
      { column: 0, row: 0, side: "back" as const },
      { column: 1, row: 0, side: "front" as const },
      { column: 2, row: 0, side: "left" as const, length: 50 },
      { column: 1, row: 1, side: "back" as const, width: 6 },
      { column: 2, row: 1, side: "right" as const },
    ];
    for (const part of [
      divided({ gridfinityScoopFront: true, gridfinityCompartmentLabels: labels, gridfinityDividerHeight: 8 }),
      divided({ gridfinityScoopFront: true, gridfinityDividerHeight: 6 }),
      divided({ gridfinityScoopFront: true, gridfinityScoopBack: true, gridfinityDividerHeight: 4 }),
      divided({ gridfinityScoopFront: true, gridfinityDividerHeight: 3 }),
      // 13.4 mm puts the dividers' top on the foot of the lip's support, 19.35.
      divided({ gridfinityScoopFront: true, gridfinityCompartmentLabels: labels, gridfinityDividerHeight: 13.4 }),
      divided({ gridfinityLip: false, height: 21, gridfinityScoopFront: true, gridfinityDividerHeight: 8 }),
      divided({ gridfinityWallThickness: 2, gridfinityLipChamfer: 0.5, gridfinityScoopFront: true, gridfinityDividerHeight: 8 }),
      divided({ gridfinityFloorHeight: 10, gridfinityScoopFront: true, gridfinityDividerHeight: 5 }),
      tray({ gridfinityCompartmentsX: 3, gridfinityCompartmentsZ: 2, gridfinityScoopFront: true, gridfinityCompartmentLabels: labels, gridfinityDividerHeight: 8 }),
    ]) expectBuilt(part);
  });
});
