import { expect } from "vitest";
import { cadModifierThreadForShape, cadProfileExpectation } from "@/lib/cadProfileExtrusion";
import { threadPartSolid } from "@/lib/threadSolid";
import { THREAD_SIZES, threadSizeById } from "@/lib/threadGeometry";
import { cad, displayMesh, thread } from "./threadHarness";

export const THREAD_32_TPI_SIZES = THREAD_SIZES.filter((size) => Math.abs(25.4 / size.pitch - 32) < 1e-6).map((size) => size.id);

export const THREAD_32_ROLES = ["rod", "screw", "nut", "bore"] as const;
export type Thread32Role = (typeof THREAD_32_ROLES)[number];

export function thread32Cases(sizeIds: readonly string[]): Array<readonly [string, Thread32Role]> {
  return sizeIds.flatMap((id) => THREAD_32_ROLES.map((role) => [id, role] as const));
}

export function checkThread32PerInch(id: string, role: Thread32Role) {
  const size = threadSizeById(id)!;
  const shape = thread({ threadRole: role, hole: role === "bore", threadDiameter: size.diameter, threadPitch: size.pitch, height: role === "nut" ? size.nutHeight : size.headHeight + 8 });
  const before = cad.shapeCount;
  const solid = threadPartSolid(cad, cadModifierThreadForShape(shape)!, { retrySew: true });
  try {
    expect(cad.isValid(solid)).toBe(true);
    expect(cad.subShapeCount(solid, "solid")).toBe(1);
    const mesh = displayMesh(shape);
    const expected = cadProfileExpectation(mesh.vertices, mesh.faces);
    expect(Math.abs(cad.getVolume(solid) - expected.volume) / expected.volume).toBeLessThan(0.01);
  } finally {
    cad.release(solid);
  }
  expect(cad.shapeCount).toBe(before);
}
