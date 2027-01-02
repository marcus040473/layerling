import { SKETCH_CAD_DEFLECTION } from "@/lib/cadModifierRuntime";
import type { CadModifierDeflection } from "@/lib/cadModifierTypes";
import type { SketchProfile, SketchRevolveSmoothness, SketchSmoothness, WorkplaneShape } from "@/types/layerling";

/**
 * A sketch with this many curves is a drawing, traced or imported (an SVG), not an outline drawn by hand.
 * #573: a traced drawing of about 900 curves, 60 mm wide, came out of the kernel as 353,000 triangles, and a few copies
 * of it could not be joined (the limit is 250,000). Its small curves were cut into pieces of 9 degrees each, where the
 * 0.05 mm of the linear deflection was long met.
 */
export const DENSE_SKETCH_CURVES = 200;
/** The angle for such a drawing: the linear deflection of 0.05 mm still holds, only the extra pieces on tiny curves go (35,000 triangles). */
export const DENSE_SKETCH_ANGULAR_DEFLECTION = 0.5;

/**
 * The finer cuts of an exact sketch body (revolved, extruded, swept or lofted; Discussions #1426, #3380). The usual
 * 0.05 mm and 0.16 rad left a large curved body with visible facets on a print; extraFine is a quarter of that in the
 * angle. Both stay above the 0.005 mm under which a body counts as over-fine and is lightened when a design opens
 * (lib/cadMeshRelief.ts).
 */
export const SKETCH_REVOLVE_SMOOTHNESS: Record<SketchRevolveSmoothness, CadModifierDeflection> = {
  fine: { linear: 0.02, angular: 0.08 },
  extraFine: { linear: 0.01, angular: 0.04 },
};
export const SKETCH_SMOOTHNESS: Record<SketchSmoothness, CadModifierDeflection> = SKETCH_REVOLVE_SMOOTHNESS;

export function normalizeSketchSmoothness(value: unknown): SketchSmoothness | undefined {
  return value === "fine" || value === "extraFine" ? value : undefined;
}

/**
 * The finest deliberately chosen sketch smoothness (`sketchSmoothness` or `sketchRevolve.smoothness`) on a body or any
 * descendant inside its `groupedShapes`, or undefined when none was set (Discussion #3380).
 */
export function groupSketchSmoothnessDeflection(
  shape: Pick<WorkplaneShape, "sketchSmoothness" | "sketchRevolve" | "groupedShapes"> | null | undefined,
): CadModifierDeflection | undefined {
  if (!shape) return undefined;
  let linear = Number.POSITIVE_INFINITY;
  let angular = Number.POSITIVE_INFINITY;
  const fold = (smoothness: unknown) => {
    const normalized = normalizeSketchSmoothness(smoothness);
    if (!normalized) return;
    const d = SKETCH_SMOOTHNESS[normalized];
    linear = Math.min(linear, d.linear);
    angular = Math.min(angular, d.angular);
  };
  const visit = (entry: Pick<WorkplaneShape, "sketchSmoothness" | "sketchRevolve" | "groupedShapes">) => {
    fold(entry.sketchSmoothness);
    fold(entry.sketchRevolve?.smoothness);
    entry.groupedShapes?.forEach(visit);
  };
  visit(shape);
  return Number.isFinite(linear) ? { linear, angular } : undefined;
}

/**
 * The finest CAD deflection floor a body asks edge tools / modifiers to keep: its own `cadMeshDeflection` folded with
 * any deliberately chosen `sketchSmoothness` / `sketchRevolve.smoothness` on itself or its grouped parts. Without a
 * smoothness setting on the body or its children, returns `shape.cadMeshDeflection` unchanged.
 */
export function shapeMinCadDeflection(
  shape: Pick<WorkplaneShape, "cadMeshDeflection" | "sketchSmoothness" | "sketchRevolve" | "groupedShapes"> | null | undefined,
): CadModifierDeflection | undefined {
  if (!shape) return undefined;
  const own = shape.cadMeshDeflection;
  const chosen = groupSketchSmoothnessDeflection(shape);
  if (!chosen) return own;
  if (!own) return chosen;
  return {
    linear: Math.min(own.linear, chosen.linear),
    angular: Math.min(own.angular, chosen.angular),
  };
}

/** How finely the kernel cuts an exact sketch body: the usual for its sketch, or finer as its smoothness asks. */
export function sketchSmoothCadDeflection(profile: Pick<SketchProfile, "segments">, smoothness: SketchSmoothness | undefined): CadModifierDeflection {
  const usual = sketchCadDeflection(profile);
  const finer = smoothness ? SKETCH_SMOOTHNESS[smoothness] : undefined;
  return finer ? { linear: Math.min(usual.linear, finer.linear), angular: Math.min(usual.angular, finer.angular) } : usual;
}

/** How finely the kernel cuts a revolved sketch body: the usual for its sketch, or finer as its smoothness asks. */
export function sketchRevolveCadDeflection(profile: Pick<SketchProfile, "segments">, smoothness: SketchRevolveSmoothness | undefined): CadModifierDeflection {
  return sketchSmoothCadDeflection(profile, smoothness);
}

/** How finely the kernel cuts the surfaces of this sketch's body: the usual, or coarser in the angle for a drawing with very many curves. */
export function sketchCadDeflection(profile: Pick<SketchProfile, "segments">): CadModifierDeflection {
  const curves = profile.segments.filter((segment) => !segment.construction && segment.kind !== undefined && segment.kind !== "line").length;
  return curves > DENSE_SKETCH_CURVES ? { linear: SKETCH_CAD_DEFLECTION.linear, angular: DENSE_SKETCH_ANGULAR_DEFLECTION } : SKETCH_CAD_DEFLECTION;
}
