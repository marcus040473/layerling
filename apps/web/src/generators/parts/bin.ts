import type { Manifold } from "manifold-3d";
import { box, cutAll, cylinderZ, extrudeProfileY, polygon, unionAll, type ProfilePoint } from "@/generators/engine/primitives";
import type { BuildContext, ParamValues, PartDefinition } from "@/generators/types";

/*
 * Part B, the bin or shelf. Its three main measures are inside measures: the outside grows by the walls. A front lower
 * than the inside makes it a shelf with a lip, a front of 0 an open shelf. The slope cuts the sides from the top of the
 * back wall down towards the front, so things are easy to reach; the back wall always keeps its full height, it is
 * where the clips sit.
 */

const n = (p: ParamValues, key: string) => Number(p[key]);

/** The bin's measures along x (out of the wall), y and z. */
export function binFrame(p: ParamValues) {
  const wall = n(p, "wall");
  const back = wall + n(p, "backExtra");
  const depth = n(p, "innerDepth");
  const width = n(p, "innerWidth");
  const floor = n(p, "floor");
  const top = floor + n(p, "innerHeight");
  const slope = Math.tan((Math.min(89, Math.max(0, n(p, "slopeAngle"))) * Math.PI) / 180);
  const frontX = back + depth + wall;
  /** Where the slope stands at the front, measured from the bottom; the front wall goes no higher. */
  const slopeAtFront = top - (frontX - back) * slope;
  const frontTop = Math.max(floor, Math.min(top, floor + n(p, "frontHeight"), slopeAtFront));
  const dividers = Math.max(0, Math.round(n(p, "dividers")));
  const compartment = (width - dividers * wall) / (dividers + 1);
  return { wall, back, depth, width, floor, top, slope, frontX, outerWidth: width + 2 * wall, frontTop, slopeAtFront, dividers, compartment };
}

export const binPart: PartDefinition = {
  id: "bin",
  name: "wallGen.part.bin",
  category: "behaelter",
  summary: "wallGen.summary.bin",
  params: [
    { kind: "number", key: "innerWidth", label: "wallGen.param.innerWidth", unit: "mm", default: 80, min: 10, max: 300, group: "basis" },
    { kind: "number", key: "innerDepth", label: "wallGen.param.innerDepth", unit: "mm", default: 50, min: 10, max: 200, group: "basis" },
    { kind: "number", key: "innerHeight", label: "wallGen.param.innerHeight", unit: "mm", default: 50, min: 5, max: 200, group: "basis" },
    { kind: "number", key: "frontHeight", label: "wallGen.param.frontHeight", help: "wallGen.help.frontHeight", unit: "mm", default: 50, min: 0, max: 200, group: "basis" },
    { kind: "number", key: "dividers", label: "wallGen.param.dividers", unit: "-", default: 0, min: 0, max: 9, step: 1, integer: true, group: "basis" },
    { kind: "number", key: "wall", label: "wallGen.param.wall", unit: "mm", default: 2, min: 0.8, max: 10, step: 0.1, group: "erweitert", belowMin: "wallGen.rule.wallThin" },
    { kind: "number", key: "floor", label: "wallGen.param.floor", unit: "mm", default: 2, min: 0.8, max: 10, step: 0.1, group: "erweitert" },
    { kind: "number", key: "slopeAngle", label: "wallGen.param.slopeAngle", help: "wallGen.help.slopeAngle", unit: "deg", default: 20, min: 0, max: 60, group: "erweitert", aboveMax: "wallGen.rule.slopeTooSteep" },
    { kind: "bool", key: "drainHole", label: "wallGen.param.drainHole", help: "wallGen.help.drainHole", default: false, group: "erweitert" },
    { kind: "number", key: "backExtra", label: "wallGen.param.backExtra", help: "wallGen.help.backExtra", unit: "mm", default: 2, min: 0, max: 10, group: "erweitert" },
  ],
  rules: [
    {
      test: (p) => n(p, "wall") <= Math.min(n(p, "innerWidth"), n(p, "innerDepth")) / 2,
      message: () => ({ key: "wallGen.rule.wallVsInside" }),
      severity: "fehler",
      fields: ["wall", "innerWidth", "innerDepth"],
    },
    {
      test: (p) => n(p, "floor") >= n(p, "wall"),
      message: () => ({ key: "wallGen.rule.floorThin" }),
      severity: "fehler",
      fields: ["floor"],
    },
    {
      test: (p) => binFrame(p).top >= 15,
      message: () => ({ key: "wallGen.rule.backTooLow" }),
      severity: "fehler",
      fields: ["innerHeight", "floor"],
    },
    {
      test: (p) => binFrame(p).compartment >= 5,
      message: () => ({ key: "wallGen.rule.tooManyDividers" }),
      severity: "fehler",
      fields: ["dividers", "innerWidth"],
    },
    {
      test: (p) => n(p, "frontHeight") <= n(p, "innerHeight"),
      message: () => ({ key: "wallGen.rule.frontAboveInside" }),
      severity: "warnung",
      fields: ["frontHeight"],
    },
    {
      test: (p) => binFrame(p).slopeAtFront > binFrame(p).floor,
      message: () => ({ key: "wallGen.rule.slopeEatsSides" }),
      severity: "warnung",
      fields: ["slopeAngle"],
    },
  ],
  printHint: () => ({ orientation: "upright", supports: "nur-unter-clips" }),
  build: (p, ctx) => buildBin(p, ctx),
  mountArea: (p) => ({ width: binFrame(p).outerWidth, height: binFrame(p).top }),
  labelFace: (p) => {
    const f = binFrame(p);
    return { x: f.frontX, y: f.outerWidth / 2, z: f.frontTop / 2, width: f.outerWidth - 2, height: f.frontTop - 2 };
  },
  magnetFloor: (p) => {
    const f = binFrame(p);
    return { x0: f.back, x1: f.back + f.depth, y0: f.wall, y1: f.wall + f.width, z0: 0, z1: f.floor, field: "floor" };
  },
  outerSize: (p) => {
    const f = binFrame(p);
    return { x: f.frontX, y: f.outerWidth, z: f.top };
  },
};

function buildBin(p: ParamValues, ctx: BuildContext): Manifold {
  const f = binFrame(p);
  const reach = f.frontX + 1;
  let body = box(ctx, 0, 0, 0, f.frontX, f.outerWidth, f.top);
  body = cutAll(ctx, body, [box(ctx, f.back, f.wall, f.floor, f.back + f.depth, f.wall + f.width, f.top + 1)]);
  // Dividers are as deep as the inside and stand on the floor; the slope cuts them as it cuts the sides.
  const dividers: Manifold[] = [];
  for (let j = 1; j <= f.dividers; j += 1) {
    const y = f.wall + j * f.compartment + (j - 1) * f.wall;
    dividers.push(box(ctx, f.back - 0.01, y, f.floor - 0.01, f.back + f.depth + 0.01, y + f.wall, f.top));
  }
  body = unionAll(ctx, [body, ...dividers]);
  const cuts: Manifold[] = [];
  if (f.slope > 1e-4) {
    // From the top of the back wall's inside face down at the slope, never into the floor.
    const reachFloorAt = f.back + (f.top - f.floor) / f.slope;
    const outline: ProfilePoint[] = [[f.back, f.top]];
    if (reachFloorAt < reach) outline.push([reachFloorAt, f.floor], [reach, f.floor]);
    else outline.push([reach, f.top - (reach - f.back) * f.slope]);
    outline.push([reach, f.top + 10], [f.back, f.top + 10]);
    cuts.push(extrudeProfileY(ctx, polygon(ctx, outline), -1, f.outerWidth + 1));
  }
  if (f.frontTop < f.top) {
    // The front wall ends at its own height; the sides keep theirs.
    cuts.push(box(ctx, f.back + f.depth - 0.01, -1, f.frontTop, reach, f.outerWidth + 1, f.top + 1));
  }
  if (p.drainHole === true) {
    // One hole in the middle of each compartment's floor.
    const radius = Math.max(1, Math.min(4, f.compartment / 4, f.depth / 4));
    for (let j = 0; j <= f.dividers; j += 1) {
      const y = f.wall + j * (f.compartment + f.wall) + f.compartment / 2;
      cuts.push(cylinderZ(ctx, radius, f.back + f.depth / 2, y, -1, f.floor + 1));
    }
  }
  return cutAll(ctx, body, cuts);
}
