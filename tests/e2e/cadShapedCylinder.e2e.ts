import { describe, expect, it } from "vitest";
import { CANNOT_OFFSET_MESSAGE } from "@/lib/cadShell";
import { createShapedCylinderGeometry, shapedHeightForEdge } from "@/lib/shapedCylinder";
import { movedShapedCylinderPart, movedShapedCylinderSolid, shapedCylinderSolid } from "@/lib/shapedCylinderSolid";
import { SHAPED_CASES } from "../unit/shapedCylinderCases";
import { cad, meshVolume } from "./helpers/shapedCylinderHarness";

/*
 * The shaped cylinder's exact body, sudden-bend width, and over-offset limits.
 * The normal-offset suite lives in cadShapedCylinderOffsetRound.e2e.ts,
 * cadShapedCylinderOffsetOval.e2e.ts and cadShapedCylinderOffsetBean.e2e.ts so CI runs them in parallel.
 */

describe("the shaped cylinder's exact body", () => {
  for (const [name, size, edge, fields] of SHAPED_CASES) {
    it(`${name}: valid, one piece, the same as its mesh`, () => {
      const height = shapedHeightForEdge(size, fields, edge);
      const solid = shapedCylinderSolid(cad, { ...fields, ...size, height });
      expect(cad.isValid(solid)).toBe(true);
      expect(cad.getSubShapes(solid, "solid").length).toBe(1);
      const drawn = createShapedCylinderGeometry(size.width, height, size.depth, fields);
      expect(cad.getVolume(solid) / meshVolume(drawn)).toBeCloseTo(1, 2);
      const box = cad.getBoundingBox(solid);
      expect(box.ymin).toBeCloseTo(0, 1);
      expect(box.ymax).toBeCloseTo(height, 1);
      // The edge tool rounds the sharp edges that are left.
      const faces = cad.getSubShapes(solid, "face").length;
      expect(faces).toBeLessThan(40);
      cad.release(solid);
    }, 120_000);
  }
});

describe("the shaped cylinder's exact body beside a sudden bend", () => {
  // The widest place near the front or the back: a gentle curve runs into a tight one there, and the splines swung past it.
  it.each([
    ["widest far back", { width: 164.38, depth: 31.59 }, 21, { shapedTop: 2.32, shapedBottomMode: "mirror", shapedBottomRim: 1.04, shapedWall: 8.12, shapedSide: 49, shapedWidest: 16 }],
    ["widest near the front, with an opening", { width: 60.21, depth: 60.21 }, 10, { shapedTop: 11.99, shapedTopRim: 6.93, shapedWall: 13.91, shapedSide: 3, shapedWidest: 78 }],
    ["small and full", { width: 18.74, depth: 13.44 }, 6.6, { shapedTop: 2.79, shapedBottom: 2.07, shapedTopRim: 0.48, shapedBottomRim: 1.2, shapedSide: 88, shapedWidest: 86, shapedFullness: 97 }],
  ] as const)("is as wide as it is drawn: %s", (_, size, edge, fields) => {
    const height = shapedHeightForEdge(size, fields, edge);
    const solid = shapedCylinderSolid(cad, { ...fields, ...size, height });
    expect(cad.isValid(solid)).toBe(true);
    const { positions } = cad.tessellate(solid, { linearDeflection: 0.01, angularDeflection: 0.1 });
    let widest = 0;
    for (let i = 0; i < positions.length; i += 3) widest = Math.max(widest, Math.abs(positions[i]));
    expect(Math.abs(2 * widest - size.width)).toBeLessThan(0.025);
    cad.release(solid);
  }, 120_000);
});

describe("the shaped cylinder grown further than its own shape lets it", () => {
  /** The least a point of the grown body is away from the body. */
  const nearest = (fields: Parameters<typeof shapedCylinderSolid>[1], grow: number) => {
    const next = movedShapedCylinderSolid(cad, fields, grow);
    if (next === null) return null;
    const solid = shapedCylinderSolid(cad, fields);
    const [shell] = cad.getSubShapes(solid, "shell");
    const { positions } = cad.tessellate(next, { linearDeflection: 0.5, angularDeflection: 0.3 });
    const step = 3 * Math.max(1, Math.floor(positions.length / 3 / 60));
    let least = Infinity;
    for (let i = 0; i + 2 < positions.length; i += step) {
      const point = cad.makeVertex(positions[i], positions[i + 1], positions[i + 2]);
      least = Math.min(least, cad.distanceBetween(point, shell));
      cad.release(point);
    }
    for (const shape of [next, shell, solid]) cad.release(shape);
    return least;
  };

  // Before, the surfaces ran through each other there: "valid", but a hole of 1 mm stayed in the opening that had closed.
  it.each([
    ["the pushed in side fills", { width: 60, depth: 40, height: 14, shapedTop: 2, shapedSide: -100, shapedTopRim: 1.5, shapedBottomRim: 1 }, 3, 14],
    ["the opening closes", { width: 40, depth: 40, height: 14, shapedWall: 17, shapedTopRim: 1 }, 2, 4],
    ["the dish folds beside its humps", { width: 89.67, depth: 47.52, height: 33.49, shapedTop: -6.99, shapedBottomMode: "follow", shapedTopRim: 5.4, shapedSide: -60, shapedWidest: 86 }, 1, 5.7],
  ] as const)("is made as far as it goes, and not beyond: %s", (_, fields, fits, tooFar) => {
    expect(nearest(fields, fits)!).toBeGreaterThan(fits - 0.05);
    expect(nearest(fields, tooFar)).toBeNull();
  }, 120_000);

  it("says so at once where the kernel would leave the hole or take minutes", () => {
    const fields = { width: 40, depth: 40, height: 14, shapedWall: 17, shapedTopRim: 1 };
    expect(() => movedShapedCylinderPart(cad, { kind: "shapedCylinder", fields }, 4)).toThrow(CANNOT_OFFSET_MESSAGE);
    // The kernel folded this dish as well: 4.87 mm from the body instead of 5.7.
    const dish = { width: 89.67, depth: 47.52, height: 33.49, shapedTop: -6.99, shapedBottomMode: "follow" as const, shapedTopRim: 5.4, shapedSide: -60, shapedWidest: 86 };
    expect(() => movedShapedCylinderPart(cad, { kind: "shapedCylinder", fields: dish }, 5.7)).toThrow(CANNOT_OFFSET_MESSAGE);
    const grown = movedShapedCylinderPart(cad, { kind: "shapedCylinder", fields }, 2);
    expect(grown).not.toBeNull();
    cad.release(grown!);
  }, 120_000);
});
