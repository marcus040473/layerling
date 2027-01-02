import { describe, expect, it } from "vitest";
import { gridfinityPlan } from "@/lib/gridfinityGeometry";
import { cadModifierGridfinityForShape } from "@/lib/cadProfileExtrusion";
import { applyCadTransform } from "@/lib/cadModifierRuntime";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";
import { cad, runtime, plate, cachedSolid, meshVolume, meshBounds, overlap } from "./helpers/gridfinityHarness";

/*
 * Gridfinity baseplates with the GridFlock puzzle as exact bodies.
 * Split from cadGridfinityPlatesAndBins.e2e.ts so CI runs it in parallel.
 */

describe("exact Gridfinity bodies (GridFlock puzzle plates)", () => {
  it("builds plates with the GridFlock puzzle as one valid solid with the mesh's volume and box, set off as the mesh is", () => {
    const sides = ["back", "front", "left", "right"] as const;
    for (const fields of [
      { width: 85.77, depth: 43.77, gridfinityPuzzleSides: [...sides], gridfinityPuzzleFit: 1 },
      { width: 43.19, depth: 84, gridfinityPuzzleSides: ["right" as const] },
      { width: 42.26, depth: 84, gridfinityPuzzleSides: ["left" as const], gridfinityPuzzleFit: 0 },
      { width: 137.19, depth: 94.48, gridfinityPaddingLeft: 10, gridfinityPaddingBack: 10, gridfinityPuzzleSides: [...sides] },
      { width: 85.19, depth: 85.19, gridfinityPuzzleSides: ["back" as const, "right" as const], gridfinitySwallowtail: true },
      { width: 85.67, depth: 85.67, gridfinityPuzzleSides: [...sides], gridfinityClipNotches: true },
      // Half cells along the left (Discussion #2078): the end of the front's puzzle reaches into that padding beside one.
      { width: 109, depth: 42.48, gridfinityPaddingLeft: 25, gridfinityPuzzleSides: ["front" as const], gridfinityHalfCells: true },
    ]) {
      const part = plate({ gridfinityPuzzle: true, ...fields });
      const context = JSON.stringify(part);
      const plan = gridfinityPlan(part);
      expect(plan.box, context).toEqual({ width: part.width, depth: part.depth });
      const solid = cachedSolid(part);
      expect(cad.isValid(solid), context).toBe(true);
      expect(cad.isSolid(solid) ? 1 : cad.getSubShapes(solid, "solid").length, context).toBe(1);
      const exact = Math.abs(cad.getVolume(solid));
      expect(Math.abs(exact - meshVolume(part)) / exact, context).toBeLessThan(0.002);
      // The mesh is drawn round the body's middle and set off in the box by the plan's offset, as the body is built.
      const box = cad.getBoundingBox(solid);
      const { min, max } = meshBounds(part);
      [box.xmin - min[0] - plan.offset.x, box.ymin - min[1], box.zmin - min[2] - plan.offset.z, box.xmax - max[0] - plan.offset.x, box.ymax - max[1], box.zmax - max[2] - plan.offset.z].forEach((d) => expect(Math.abs(d), context).toBeLessThan(0.01));
      [box.xmin + part.width / 2, box.xmax - part.width / 2, box.zmin + part.depth / 2, box.zmax - part.depth / 2].forEach((d) => expect(Math.abs(d), context).toBeLessThan(0.02));
    }
    // Two plates side by side: the tabs of the left one stand in the sockets of the right one, touching at most in slivers.
    const left = cachedSolid(plate({ gridfinityPuzzle: true, width: 43.19, depth: 84, gridfinityPuzzleSides: ["right"] }));
    const right = cachedSolid(plate({ gridfinityPuzzle: true, width: 42.48, depth: 84, gridfinityPuzzleSides: ["left"] }));
    const leftBody = cad.translate(left, -21 + 0.595, 0, 0);
    const rightBody = cad.translate(right, 21 - 0.24, 0, 0);
    expect(overlap(leftBody, rightBody)).toBeLessThan(0.15);
    expect(cad.getBoundingBox(leftBody).xmax).toBeCloseTo(1.18, 2);
    // As the editor places it (Discussion #2232): 4 x 4 units with the puzzle on the right are 168 + 1.18 mm wide in a box
    // of 169.19, not stretched by 169.19 / 168 to 170.378 mm. The puzzle is in the part only once Manifold has loaded.
    rememberManifoldRuntime(runtime);
    const piece = cadModifierGridfinityForShape(canonicalizeShape({ id: "p", name: "plate", kind: "gridfinity", x: 0, z: 0, elevation: 0, size: 168, rotation: 0, color: "#4f7fa8", ...plate({ width: 169.19, depth: 168, gridfinityPuzzle: true, gridfinityPuzzleSides: ["right"] }) } as WorkplaneShape))!;
    const placed = cad.getBoundingBox(applyCadTransform(cad, cachedSolid(piece), piece.transform));
    expect(placed.xmax - placed.xmin).toBeCloseTo(169.18, 2);
  });
});
