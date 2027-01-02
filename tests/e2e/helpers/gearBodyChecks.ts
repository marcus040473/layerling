import { expect } from "vitest";
import type { ShapeHandle } from "occt-wasm";
import type { WorkplaneShape } from "@/types/layerling";
import { cadModifierHelicalGearForShape, cadModifierProfileForShape } from "@/lib/cadProfileExtrusion";
import { cadProfileSolidMismatch, profileExtrusionSolid } from "@/lib/cadProfileSolid";
import { cadTransformRequiresGeneralTransform } from "@/lib/cadModifierRuntime";
import { helicalGearPartSolid } from "@/lib/gearSolid";
import { gearSettings } from "@/lib/gearGeometry";
import { cad, gear, displayMesh, body, outlineVolume, surfaceSides, sectionPoints } from "./gearHarness";

const builtBodies = new Map<string, ShapeHandle>();
export const cachedGearBody = (shape: WorkplaneShape) => {
  const key = JSON.stringify(shape);
  let solid = builtBodies.get(key);
  if (!solid) {
    solid = body(shape);
    builtBodies.set(key, solid);
  }
  return solid;
};

export function checkHelicalOrBevelGear(extra: Partial<WorkplaneShape>) {
  const shape = gear(extra);
  const solid = cachedGearBody(shape);
  expect(cad.isValid(solid)).toBe(true);
  const expected = displayMesh(shape);
  expect(cadProfileSolidMismatch(cad, solid, expected)).toBeNull();
  // Bounds: the mesh's tooth tips are the body's.
  const box = cad.getBoundingBox(solid);
  [box.xmin, box.ymin, box.zmin, box.xmax, box.ymax, box.zmax].forEach((value, index) => expect(Math.abs(value - expected.bounds[index])).toBeLessThan(0.01));
  // A bevel gear's sides are planes, not B-splines that happen to be flat.
  if (gearSettings(shape).gearType === "bevel") {
    const planes = cad.getSubShapes(solid, "face").filter((face) => cad.surfaceType(face) === "plane").length;
    expect(planes).toBe(gearSettings(shape).teeth * 4 + 2);
  }
  const volume = cad.getVolume(solid);
  expect(Math.abs(volume - outlineVolume(shape)) / volume).toBeLessThan(1e-5);
  expect(Math.abs(expected.volume - volume) / volume).toBeLessThan(0.01);
  const inside = surfaceSides(solid);
  const points = sectionPoints(shape, 0.02);
  for (const { p, inside: expectInside } of points) expect(inside(p, 0.5)).toBe(expectInside);
  expect(points.length).toBeGreaterThan(80);
}

export function checkInvoluteGear(extra: Partial<WorkplaneShape>) {
  const shape = gear({ width: 28, depth: 28, size: 28, gearProfile: "involute", gearPressureAngle: 20, gearBacklash: 0.2, centerHoleSize: 5, ...extra });
  const started = performance.now();
  let solid: ShapeHandle;
  if (gearSettings(shape).gearType === "helical") {
    const part = cadModifierHelicalGearForShape(shape);
    expect(part).not.toBeNull();
    const local = helicalGearPartSolid(cad, part!);
    solid = !part!.transform ? local : cadTransformRequiresGeneralTransform(part!.transform) ? cad.generalTransform(local, part!.transform) : cad.transform(local, part!.transform);
  } else {
    const part = cadModifierProfileForShape(shape);
    expect(part).not.toBeNull();
    const local = profileExtrusionSolid(cad, part!);
    solid = !part!.transform ? local : cadTransformRequiresGeneralTransform(part!.transform) ? cad.generalTransform(local, part!.transform) : cad.transform(local, part!.transform);
  }
  const seconds = (performance.now() - started) / 1000;
  expect(cad.isValid(solid)).toBe(true);
  const expected = displayMesh(shape);
  expect(cadProfileSolidMismatch(cad, solid, expected)).toBeNull();
  // The tip circle spans width x depth (the bevel gear's foot does).
  const box = cad.getBoundingBox(solid);
  expect(Math.max(box.xmax - box.xmin, box.zmax - box.zmin)).toBeLessThanOrEqual(shape.width + 0.01);
  expect(Math.abs(cad.getVolume(solid) - expected.volume) / expected.volume).toBeLessThan(0.01);
  // A guard against minutes of building (#679), not a stopwatch: 500 teeth take up to 20 s on a busy CI machine.
  expect(seconds).toBeLessThan(40);
}

export function checkRoundGear(extra: Partial<WorkplaneShape>) {
  const shape = gear({ width: 26.4, depth: 26.4, size: 26.4, gearProfile: "round", gearBacklash: 0.2, centerHoleSize: 5, ...extra });
  let solid: ShapeHandle;
  if (gearSettings(shape).gearType === "helical") {
    const part = cadModifierHelicalGearForShape(shape);
    expect(part).not.toBeNull();
    const local = helicalGearPartSolid(cad, part!);
    solid = !part!.transform ? local : cadTransformRequiresGeneralTransform(part!.transform) ? cad.generalTransform(local, part!.transform) : cad.transform(local, part!.transform);
  } else {
    const part = cadModifierProfileForShape(shape);
    expect(part).not.toBeNull();
    // Two arcs a tooth and nothing else.
    expect(part!.loops[0].segments.every((segment) => segment.kind === "arc")).toBe(true);
    expect(part!.loops[0].segments).toHaveLength(2 * (shape.teeth ?? 12));
    const local = profileExtrusionSolid(cad, part!);
    solid = !part!.transform ? local : cadTransformRequiresGeneralTransform(part!.transform) ? cad.generalTransform(local, part!.transform) : cad.transform(local, part!.transform);
  }
  expect(cad.isValid(solid)).toBe(true);
  const expected = displayMesh(shape);
  expect(cadProfileSolidMismatch(cad, solid, expected)).toBeNull();
  const box = cad.getBoundingBox(solid);
  expect(Math.max(box.xmax - box.xmin, box.zmax - box.zmin)).toBeLessThanOrEqual(shape.width + 0.01);
  expect(Math.abs(cad.getVolume(solid) - expected.volume) / expected.volume).toBeLessThan(0.01);
}
