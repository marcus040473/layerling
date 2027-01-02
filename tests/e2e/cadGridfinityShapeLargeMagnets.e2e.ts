import { describe, it } from "vitest";
import { plate, expectBuilt } from "./helpers/gridfinityHarness";

/*
 * Large 16 x 16 Gridfinity baseplate with 1024 magnet holes as an exact body.
 * Split from cadGridfinityShape.e2e.ts so CI runs it in parallel.
 */

describe("exact Gridfinity bodies (16 x 16 magnet plate)", () => {
  it("builds a plate of 16 x 16 units with its 1024 magnet holes in the same cut as its sockets", () => {
    expectBuilt(plate({ width: 672, depth: 672, height: 8.6, gridfinityLargePlate: true, gridfinityMagnets: true }));
  });
});
