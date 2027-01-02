import { describe, it } from "vitest";
import { plate, expectBuilt } from "./helpers/gridfinityHarness";

/*
 * Large 12 x 12 Swallowtail Gridfinity baseplate as an exact body.
 * Split from cadGridfinityShape.e2e.ts so CI runs it in parallel.
 */

describe("exact Gridfinity bodies (12 x 12 Swallowtail plate)", () => {
  it("builds a Swallowtail plate of 12 x 12 units, its 48 pockets in the same cut as its sockets", () => {
    expectBuilt(plate({ width: 504, depth: 504, gridfinityLargePlate: true, gridfinitySwallowtail: true }));
  });
});
