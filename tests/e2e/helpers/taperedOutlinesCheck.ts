import { expect } from "vitest";
import type { WorkplaneShape } from "@/types/layerling";
import { cadProfileSolidMismatch } from "@/lib/cadProfileSolid";
import { body, cad, trueBounds } from "./taperedBodiesHarness";

export const OUTLINE_PLACEMENT = { x: 12.5, z: -7, elevation: 4, rotation: 33, rotationX: 90, rotationZ: 15, mirrorX: true };

export function outlinePlacementsOf(cases: Array<[string, WorkplaneShape]>): Array<[string, string, WorkplaneShape]> {
  return cases.flatMap(([name, source]) => [
    [name, "where the display mesh stands", source],
    [name, "turned and mirrored", { ...source, ...OUTLINE_PLACEMENT }],
  ]);
}

export function checkTaperedOutline(placed: WorkplaneShape) {
  const { solid, expected } = body(placed);
  expect(cadProfileSolidMismatch(cad, solid, expected)).toBeNull();
  trueBounds(solid).forEach((value, index) => expect(Math.abs(value - expected.bounds[index])).toBeLessThan(0.15));
  expect(Math.abs(cad.getVolume(solid) / expected.volume - 1)).toBeLessThan(0.015);
}
