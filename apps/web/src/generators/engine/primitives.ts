import type { CrossSection, Manifold, Mat4 } from "manifold-3d";
import type { BuildContext } from "@/generators/types";

/*
 * Small building blocks the parts share. Every function hands what it makes to ctx.keep, so the build frees it all at
 * its end; a caller only has to keep its own intermediate results the same way.
 */

/** A point in a part's side view: x out of the wall, z up. */
export type ProfilePoint = readonly [number, number];

/** Pieces of a full circle for the build's quality. */
export function circleSegments(ctx: BuildContext, radius = 10): number {
  const full = ctx.quality === "fein" ? 64 : 24;
  // Small circles (a 1 mm drill hole) do not need the full count.
  return radius < 2 ? Math.max(12, Math.round(full / 2)) : full;
}

/** A box from corner to corner. */
export function box(ctx: BuildContext, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Manifold {
  const { Manifold } = ctx.manifold;
  const sx = Math.max(1e-4, x1 - x0), sy = Math.max(1e-4, y1 - y0), sz = Math.max(1e-4, z1 - z0);
  const cube = ctx.keep(Manifold.cube([sx, sy, sz]));
  return ctx.keep(cube.translate([x0, y0, z0]));
}

/** An upright cylinder (along z) standing at (x, y) from z0 to z1; `sides` for a prism instead of a round one. */
export function cylinderZ(ctx: BuildContext, radius: number, x: number, y: number, z0: number, z1: number, sides?: number): Manifold {
  const { Manifold } = ctx.manifold;
  const made = ctx.keep(Manifold.cylinder(Math.max(1e-4, z1 - z0), radius, radius, sides ?? circleSegments(ctx, radius)));
  return ctx.keep(made.translate([x, y, z0]));
}

/** A cylinder lying along x from x0 to x1, its axis at (y, z). */
export function cylinderX(ctx: BuildContext, radius: number, y: number, z: number, x0: number, x1: number): Manifold {
  const { Manifold } = ctx.manifold;
  const made = ctx.keep(Manifold.cylinder(Math.max(1e-4, x1 - x0), radius, radius, circleSegments(ctx, radius)));
  // The cylinder stands along z; turned about y by +90° it lies along +x.
  const turned = ctx.keep(made.rotate([0, 90, 0]));
  return ctx.keep(turned.translate([x0, y, z]));
}

/** A closed outline as a cross-section; points in either winding. */
export function polygon(ctx: BuildContext, points: readonly ProfilePoint[]): CrossSection {
  const { CrossSection } = ctx.manifold;
  return ctx.keep(new CrossSection([points.map(([a, b]) => [a, b] as [number, number])], "NonZero"));
}

/**
 * A side view (x out of the wall, z up) made solid from y0 to y1. The cross-section is extruded along its own z and
 * turned about x by +90°, which takes (x, z, depth) to (x, -depth, z), and then moved so it reaches from y0 to y1.
 */
export function extrudeProfileY(ctx: BuildContext, profile: CrossSection, y0: number, y1: number): Manifold {
  const { Manifold } = ctx.manifold;
  const solid = ctx.keep(Manifold.extrude(profile, Math.max(1e-4, y1 - y0)));
  const turned = ctx.keep(solid.rotate([90, 0, 0]));
  return ctx.keep(turned.translate([0, y1, 0]));
}

/** A floor plan (x, y) made solid from z0 to z1. */
export function extrudePlanZ(ctx: BuildContext, plan: CrossSection, z0: number, z1: number): Manifold {
  const { Manifold } = ctx.manifold;
  const solid = ctx.keep(Manifold.extrude(plan, Math.max(1e-4, z1 - z0)));
  return ctx.keep(solid.translate([0, 0, z0]));
}

/**
 * Something drawn on a front face (u along y, v along z) made solid out of that face: from x0 to x0 + depth. The
 * cross-section is extruded along its own z and its axes turned round (u, v, depth) to (depth, u, v), a turn and not
 * a mirror, so the outline is not flipped.
 */
export function extrudeFaceX(ctx: BuildContext, drawing: CrossSection, x0: number, depth: number): Manifold {
  const { Manifold } = ctx.manifold;
  const solid = ctx.keep(Manifold.extrude(drawing, Math.max(1e-4, depth)));
  // Column-major: x' = z + x0, y' = x, z' = y.
  const turn: Mat4 = [0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, x0, 0, 0, 1];
  return ctx.keep(solid.transform(turn));
}

/** Everything in the list as one body; an empty list gives an empty body. */
export function unionAll(ctx: BuildContext, parts: readonly Manifold[]): Manifold {
  const { Manifold } = ctx.manifold;
  if (parts.length === 0) return ctx.keep(Manifold.union([]));
  if (parts.length === 1) return parts[0];
  return ctx.keep(Manifold.union([...parts]));
}

/** `body` with everything in `cuts` taken out. */
export function cutAll(ctx: BuildContext, body: Manifold, cuts: readonly Manifold[]): Manifold {
  if (cuts.length === 0) return body;
  return ctx.keep(body.subtract(unionAll(ctx, cuts)));
}

/**
 * The material that rounds an inside corner: the square of side r in the corner minus the circle that touches both
 * walls. `corner` is the corner's point and `dirA`, `dirB` the unit directions along the two walls away from it.
 */
export function insideCornerFillet(ctx: BuildContext, corner: ProfilePoint, dirA: ProfilePoint, dirB: ProfilePoint, radius: number): CrossSection | null {
  if (radius <= 0.05) return null;
  const { CrossSection } = ctx.manifold;
  const [cx, cz] = corner;
  const a: ProfilePoint = [cx + dirA[0] * radius, cz + dirA[1] * radius];
  const b: ProfilePoint = [cx + dirB[0] * radius, cz + dirB[1] * radius];
  const far: ProfilePoint = [cx + (dirA[0] + dirB[0]) * radius, cz + (dirA[1] + dirB[1]) * radius];
  // The square sticks a little into both walls, so the union leaves no seam.
  const back = 0.01;
  const square = polygon(ctx, [
    [cx - (dirA[0] + dirB[0]) * back, cz - (dirA[1] + dirB[1]) * back],
    a,
    far,
    b,
  ]);
  const circle = ctx.keep(ctx.keep(CrossSection.circle(radius, circleSegments(ctx, radius))).translate([far[0], far[1]]));
  return ctx.keep(square.subtract(circle));
}

/** Rounds a value to a tenth of a millimetre for showing. */
export function roundTenth(value: number): number {
  return Math.round(value * 10) / 10;
}
