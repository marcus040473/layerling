import { describe, it } from "vitest";
import { expectBuilt } from "./helpers/gridfinityHarness";
import { divided } from "./helpers/gridfinityDividersLowerHelper";

/*
 * Gridfinity bins with lower dividers landing near a label's land or the lip support's foot.
 * Split from cadGridfinityDividersLower.e2e.ts so CI runs it in parallel.
 */

describe("exact Gridfinity bins with lower dividers (land and lip support boundaries)", () => {
  it("builds dividers whose top lands near a label's land on the wall or the foot of the lip's support", () => {
    // The land's bottom at 18.95, a height of 13; the support's foot at 19.35, 13.4. Each, and 0.005 and 0.01 mm either side.
    const back = divided({ gridfinityCompartmentLabels: [{ column: 0, row: 0, side: "back" }] });
    for (const [part, height] of [[back, 13], [divided(), 13.4]] as const) {
      for (const step of [-2, -1, 0, 1, 2]) expectBuilt({ ...part, gridfinityDividerHeight: height + step * 0.005 });
    }
  });
});
