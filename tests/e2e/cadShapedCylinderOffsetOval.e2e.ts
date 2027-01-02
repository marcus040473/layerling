import { describe, expect, it } from "vitest";
import { shapedHeightForEdge } from "@/lib/shapedCylinder";
import { movedShapedCylinderSolid } from "@/lib/shapedCylinderSolid";
import { SHAPED_CASES } from "../unit/shapedCylinderCases";
import { cad, checkMovedShapedCylinder, SHAPED_OFFSET_OVAL } from "./helpers/shapedCylinderHarness";

/*
 * Shaped cylinder normal-offset tests (oval and dished-bean cases, plus oval volume checks).
 * Split from cadShapedCylinder.e2e.ts so CI runs them in parallel.
 */

describe("the shaped cylinder moved in or out along its own normals (oval and dished bean)", () => {
  for (const [name, size, edge, fields] of SHAPED_OFFSET_OVAL) {
    it(`${name}: closed, and as far from the body as asked`, () => {
      checkMovedShapedCylinder(size, edge, fields);
    }, 120_000);
  }

  // The first two are the kernel's own offset. The third, a wall wider than the rims, is measured point by point from the
  // mesh (6428 +- 7): the kernel leaves 6379 there.
  it("has the volume it should have", () => {
    const [, size, edge, fields] = SHAPED_CASES.find(([name]) => name === "oval")!;
    const height = shapedHeightForEdge(size, fields, edge);
    for (const [grow, volume] of [[-0.8, 11765], [-1.2, 10377], [-2.5, 6432]] as const) {
      const next = movedShapedCylinderSolid(cad, { ...fields, ...size, height }, grow)!;
      expect(cad.getVolume(next) / volume).toBeCloseTo(1, 3);
      cad.release(next);
    }
  }, 120_000);
});
