import type { ManifoldToplevel } from "manifold-3d";
import { expect } from "vitest";
import { cad } from "../exactBodyChecks";
import { createSkadisGeometry, skadisCadPart, type SkadisGeometryOptions } from "@/lib/skadisGeometry";
import { skadisPartSolid } from "@/lib/skadisSolid";
import { bodyFromPositions, initSkadisManifold, thickestDifference, type SkadisHolderOptions as Options } from "./skadisHolderHarness";

export function compareSkadisExact(m: ManifoldToplevel, options: SkadisGeometryOptions) {
  const what = JSON.stringify(options);
  const geometry = createSkadisGeometry(options);
  const mesh = bodyFromPositions(m, geometry.getAttribute("position").array);
  geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  const mark = cad.checkpoint();
  try {
    const solid = skadisPartSolid(cad, skadisCadPart(options)!);
    expect(cad.isValid(solid), what).toBe(true);
    expect(cad.isSolid(solid) ? 1 : cad.getSubShapes(solid, "solid").length, what).toBe(mesh.decompose().length);
    const own = cad.getBoundingBox(solid, { precise: true });
    for (const [a, b] of [[own.xmin, box.min.x], [own.xmax, box.max.x], [own.ymin, box.min.y], [own.ymax, box.max.y], [own.zmin, box.min.z], [own.zmax, box.max.z]]) expect(Math.abs(a - b), what).toBeLessThan(0.02);
    const drawn = cad.tessellate(solid, { linearDeflection: 0.01, angularDeflection: 0.2 });
    const exact = bodyFromPositions(m, drawn.positions, drawn.indices);
    expect(exact.status(), what).toBe("NoError");
    expect(thickestDifference(mesh, exact), what).toBeLessThan(0.05);
  } finally {
    cad.releaseSince(mark);
    geometry.dispose();
  }
}

export const initExactSkadis = initSkadisManifold;

export const SKADIS_EXACT_BOXES: Options[] = [
  {},
  { skadisCornerRadius: 0, skadisFillet: 0 },
  { width: 24, height: 20, holder: 40, skadisCornerRadius: 20 },
  { width: 90, height: 95, skadisHookEveryRow: true, skadisWall: 6, skadisRound: 1.5, skadisClearance: 0.5 },
  { width: 110, height: 60, skadisHookMarks: "HP-/P-H", skadisNotchFront: true, skadisNotchLeft: true, skadisNotchRight: true, skadisNotchWidth: 24, skadisNotchDepth: 12 },
  { skadisDividersX: 2, skadisDividersZ: 1, skadisNotchFront: true, skadisNotchLeft: true, skadisCornerRadius: 12 },
  { skadisDividersX: 1, skadisDividersZ: 1, skadisDividerInsert: true, skadisDividerThickness: 2.4, skadisDividerHeight: 30, skadisNotchLeft: true, skadisNotchFront: true, skadisNotchDepth: 30 },
  // Compartments of different widths, each with its own notch (Discussion #3303), fixed and as a loose insert.
  { width: 150, skadisDividersX: 2, skadisCompartmentWidths: "60 90 30", skadisNotchFront: true, skadisNotchWidth: 40 },
  { width: 150, skadisDividersX: 2, skadisCompartmentWidths: "30 90 60", skadisDividerInsert: true, skadisNotchFront: true, skadisNotchDepth: 25 },
  // A loose insert without any divider, and one whose wall the notches leave whole (Discussion #3354).
  { skadisInsert: true, skadisNotchLeft: true, skadisNotchFront: true },
  { skadisInsert: true, skadisNotchBoxOnly: true, skadisNotchLeft: true, skadisNotchRight: true, skadisNotchFront: true, skadisNotchDepth: 30, skadisDividerHeight: 40 },
  { skadisInsert: true, skadisNotchBoxOnly: true, skadisDividersX: 1, skadisSnapLock: true, skadisNotchFront: true, skadisLabel: false },
  { width: 80, skadisLabel: true, skadisLabelThickness: 1.5, skadisDividersX: 3 },
  { holder: 5, skadisWall: 6 },
  { skadisSnapLock: true },
  { skadisSnapLock: true, width: 10, height: 20, holder: 5 },
  { skadisSnapLock: true, width: 90, holder: 21, skadisCornerRadius: 12, skadisLabel: true },
  { skadisSnapLock: true, width: 60, holder: 9, skadisWall: 1.2, skadisCornerRadius: 11, skadisNotchFront: true, skadisDividersX: 1 },
  // Two hooks spread over four slots, and one in the middle of two (Discussion #3172).
  { width: 130, height: 60, skadisHookCount: 2 },
  { skadisSnapLock: true, width: 60, skadisHookCount: 1 },
];

export const SKADIS_EXACT_CUPS: Options[] = [
  {},
  { width: 50 },
  { width: 50, holder: 80, skadisFloor: 0 },
  { width: 110, height: 95, skadisWall: 3, skadisHookEveryRow: true, skadisRound: 1 },
  { width: 90, skadisNotchFront: true, skadisNotchLeft: true, skadisNotchRight: true, skadisNotchWidth: 16, skadisNotchDepth: 30 },
  { width: 16, holder: 12 },
  { width: 16, holder: 5, skadisWall: 0.8 },
  { width: 100, holder: 5, skadisWall: 0.8 },
  { width: 60, holder: 5, skadisWall: 8 },
  { skadisSnapLock: true, skadisNotchFront: true },
  { skadisSnapLock: true, width: 30, holder: 6, skadisNotchFront: true },
  // Its front notch takes the skin beside the plate too (skadisCupNotchBeside).
  { skadisSnapLock: true, width: 30, height: 40, holder: 5.8, skadisWall: 1.6, skadisNotchFront: true, skadisNotchWidth: 22 },
  { skadisSnapLock: true, width: 100, holder: 5, skadisWall: 1 },
  { skadisSnapLock: true, width: 100, height: 70, holder: 40, skadisHookMarks: "PH-/HPP", skadisRound: 0.6 },
  { width: 100, skadisHookCount: 1 },
  { skadisSnapLock: true, width: 100, height: 70, holder: 40, skadisHookCount: 2, skadisRound: 0.6 },
  // Several cups in a row (Discussion #3303): round and oval, of one size and of several, with every notch.
  { width: 188, height: 60, holder: 94, skadisCupDiameters: "60 90 30", skadisNotchFront: true, skadisNotchLeft: true, skadisNotchRight: true },
  { width: 106, holder: 54, skadisCupDiameters: "50 50", skadisFloor: 0 },
  { width: 84, holder: 44, skadisWall: 3, skadisCupDiameters: "38 37" },
  { width: 150, holder: 40, skadisSnapLock: true, skadisCupDiameters: "40 80 40", skadisNotchFront: true },
  { width: 120, holder: 90, skadisWall: 1.2, skadisHookCount: 2, skadisRound: 0.6, skadisCupDiameters: "20 90 20" },
];
