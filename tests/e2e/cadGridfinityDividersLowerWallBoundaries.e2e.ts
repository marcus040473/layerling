import { describe, it } from "vitest";
import { expectBuilt } from "./helpers/gridfinityHarness";
import { divided, tray } from "./helpers/gridfinityDividersLowerHelper";

/*
 * Gridfinity bins and trays with lower dividers meeting wall/tray label undersides.
 * Split from cadGridfinityDividersLower.e2e.ts so CI runs it in parallel.
 */

describe("exact Gridfinity bins with lower dividers (wall and tray label boundaries)", () => {
  it("builds a label on the wall whose underside meets the lower dividers' top at the wall or where the corner rounds", () => {
    // A shelf 14 mm wide on the 2 mm wall crosses 10.05 mm, a height of 4.1, 1.75 mm out from the wall; one 11.2 mm
    // wide on the 0.95 mm wall meets the wall at 10.81, a height of 4.86, and crosses 12.85, 6.9, 2.8 mm out.
    const right = divided({ gridfinityWallThickness: 2, gridfinityCompartmentLabels: [{ column: 2, row: 1, side: "right" }] });
    const back = divided({ gridfinityCompartmentLabels: [{ column: 0, row: 0, side: "back" }] });
    // Each, and 0.005 mm either side of it.
    for (const [part, height] of [[right, 4.1], [back, 4.86], [back, 6.9]] as const) {
      for (const step of [-1, 0, 1]) expectBuilt({ ...part, gridfinityDividerHeight: height + step * 0.005 });
    }
  });

  it("builds dividers whose top lands near the land or the top of a tray's label lowered for a text", () => {
    // A shelf with a text stands at 19.6, its land's bottom at 18.4: heights of 18.4 and 17.2 over the floor at 1.2. At 9.06
    // the wall's shelf, narrowed, passes over the dividers' top 2.8 mm out, where the corner rounds.
    const wall = tray({ gridfinityCompartmentsX: 2, gridfinityCompartmentLabels: [{ column: 0, row: 0, side: "back", text: "A" }] });
    const divider = tray({ gridfinityCompartmentsX: 2, gridfinityCompartmentLabels: [{ column: 0, row: 0, side: "right", text: "A" }] });
    for (const [part, height] of [[wall, 17.2], [wall, 18.4], [divider, 18.4], [wall, 9.06]] as const) {
      for (const step of [-1, 0, 1]) expectBuilt({ ...part, gridfinityDividerHeight: height + step * 0.005 });
    }
  });
});
