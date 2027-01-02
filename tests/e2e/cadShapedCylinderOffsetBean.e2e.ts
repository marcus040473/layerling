import { describe, it } from "vitest";
import { checkMovedShapedCylinder, SHAPED_OFFSET_BEAN } from "./helpers/shapedCylinderHarness";

/*
 * Shaped cylinder normal-offset tests (bean, bean ring, deepest bean).
 * Split from cadShapedCylinder.e2e.ts so CI runs them in parallel.
 */

describe("the shaped cylinder moved in or out along its own normals (bean)", () => {
  for (const [name, size, edge, fields] of SHAPED_OFFSET_BEAN) {
    it(`${name}: closed, and as far from the body as asked`, () => {
      checkMovedShapedCylinder(size, edge, fields);
    }, 120_000);
  }
});
