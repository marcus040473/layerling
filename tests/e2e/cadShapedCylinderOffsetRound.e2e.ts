import { describe, it } from "vitest";
import { checkMovedShapedCylinder, SHAPED_OFFSET_ROUND } from "./helpers/shapedCylinderHarness";

/*
 * Shaped cylinder normal-offset tests (round, dished, ring, flat-back, and full-outline cases).
 * Split from cadShapedCylinder.e2e.ts so CI runs them in parallel.
 */

describe("the shaped cylinder moved in or out along its own normals (round and ring)", () => {
  for (const [name, size, edge, fields] of SHAPED_OFFSET_ROUND) {
    it(`${name}: closed, and as far from the body as asked`, () => {
      checkMovedShapedCylinder(size, edge, fields);
    }, 120_000);
  }
});
