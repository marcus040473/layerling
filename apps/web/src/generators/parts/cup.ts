import type { Manifold } from "manifold-3d";
import { box, cutAll, cylinderZ, unionAll } from "@/generators/engine/primitives";
import type { BuildContext, ParamValues, PartDefinition } from "@/generators/types";

/*
 * Part C, the cup or ring: a round or many-sided tube in front of a back plate, the space between the two filled so
 * the cup sits firm. Open at the bottom it is a ring for spray cans and tape; tilted forward, pens are easier to take.
 * More than one compartment splits the inside like a star from the middle.
 */

const n = (p: ParamValues, key: string) => Number(p[key]);

/** The cup's outline: its corners (a circle has many), turned so a flat side faces the wall. */
function cupSides(p: ParamValues, ctx?: BuildContext): number {
  if (p.shape === "vieleckig") return Math.max(3, Math.round(n(p, "sides")));
  return ctx ? (ctx.quality === "fein" ? 96 : 32) : 96;
}

/** The measures of the cup in its own frame, before tilting: centre, extents and heights. */
export function cupFrame(p: ParamValues, ctx?: BuildContext) {
  const wall = n(p, "wall");
  const height = n(p, "height");
  const inner = n(p, "innerDiameter") / 2;
  const outer = inner + wall;
  const sides = cupSides(p, ctx);
  const polygonal = p.shape === "vieleckig";
  // A many-sided cup's inside diameter is measured across its flats; a round one's corners are so many that the
  // flats are where the circle is.
  const corner = polygonal ? 1 / Math.cos(Math.PI / sides) : 1;
  const turn = polygonal && sides % 2 === 0 ? Math.PI / sides : 0;
  const angles = Array.from({ length: sides }, (_, k) => (2 * Math.PI * k) / sides + turn);
  const extentX = polygonal ? Math.max(...angles.map((a) => Math.cos(a))) * outer * corner : outer;
  const extentBack = polygonal ? Math.max(...angles.map((a) => -Math.cos(a))) * outer * corner : outer;
  const extentY = polygonal ? Math.max(...angles.map((a) => Math.abs(Math.sin(a)))) * outer * corner : outer;
  const back = Math.max(3, wall);
  const tilt = (Math.min(25, Math.max(0, n(p, "tilt"))) * Math.PI) / 180;
  const centerX = back + extentBack - wall / 2;
  const width = 2 * extentY;
  const top = height * Math.cos(tilt) + (extentBack + extentX) * Math.sin(tilt);
  const front = centerX + extentX + height * Math.sin(tilt);
  return { wall, height, inner, outer, sides, corner, turn, extentX, extentBack, back, tilt, centerX, centerY: width / 2, width, top, front, polygonal };
}

export const cupPart: PartDefinition = {
  id: "cup",
  name: "wallGen.part.cup",
  category: "koecher",
  summary: "wallGen.summary.cup",
  params: [
    { kind: "number", key: "innerDiameter", label: "wallGen.param.innerDiameter", unit: "mm", default: 45, min: 10, max: 200, group: "basis" },
    { kind: "number", key: "height", label: "wallGen.param.height", unit: "mm", default: 80, min: 10, max: 250, group: "basis" },
    {
      kind: "enum",
      key: "bottom",
      label: "wallGen.param.bottom",
      options: [
        { value: "geschlossen", label: "wallGen.option.bottom.closed" },
        { value: "offen", label: "wallGen.option.bottom.open" },
        { value: "gelocht", label: "wallGen.option.bottom.holes" },
      ],
      default: "geschlossen",
      group: "basis",
    },
    { kind: "number", key: "compartments", label: "wallGen.param.compartments", unit: "-", default: 1, min: 1, max: 6, step: 1, integer: true, group: "basis" },
    {
      kind: "enum",
      key: "shape",
      label: "wallGen.param.shape",
      options: [
        { value: "rund", label: "wallGen.option.shape.round" },
        { value: "vieleckig", label: "wallGen.option.shape.polygon" },
      ],
      default: "rund",
      group: "erweitert",
    },
    { kind: "number", key: "sides", label: "wallGen.param.sides", unit: "-", default: 6, min: 3, max: 24, step: 1, integer: true, group: "erweitert", showIf: (p) => p.shape === "vieleckig" },
    { kind: "number", key: "tilt", label: "wallGen.param.tilt", help: "wallGen.help.tilt", unit: "deg", default: 0, min: 0, max: 25, group: "erweitert" },
    { kind: "number", key: "wall", label: "wallGen.param.wall", unit: "mm", default: 2, min: 0.8, max: 8, step: 0.1, group: "erweitert", belowMin: "wallGen.rule.wallThin" },
  ],
  rules: [
    {
      test: (p) => n(p, "wall") <= n(p, "innerDiameter") / 2,
      message: () => ({ key: "wallGen.rule.wallVsInside" }),
      severity: "fehler",
      fields: ["wall", "innerDiameter"],
    },
    {
      test: (p) => cupFrame(p).top >= 15,
      message: () => ({ key: "wallGen.rule.backTooLow" }),
      severity: "fehler",
      fields: ["height"],
    },
    {
      test: (p) => Math.round(n(p, "compartments")) <= 1 || n(p, "innerDiameter") >= 20,
      message: () => ({ key: "wallGen.rule.cupTooSmallForCompartments" }),
      severity: "fehler",
      fields: ["compartments", "innerDiameter"],
    },
    {
      test: (p) => p.bottom !== "geschlossen" || n(p, "height") > n(p, "wall") + 2,
      message: () => ({ key: "wallGen.rule.noBodyLeft" }),
      severity: "fehler",
      fields: ["height", "wall"],
    },
  ],
  printHint: () => ({ orientation: "upright", supports: "nur-unter-clips" }),
  build: (p, ctx) => buildCup(p, ctx),
  mountArea: (p) => ({ width: cupFrame(p).width, height: cupFrame(p).top }),
  labelFace: (p) => {
    const f = cupFrame(p);
    // Only a flat front that stands upright takes a label: an even-sided cup that is not tilted.
    if (!f.polygonal || f.sides % 2 !== 0 || f.tilt > 0) return null;
    const side = 2 * f.outer * Math.tan(Math.PI / f.sides);
    return { x: f.centerX + f.extentX, y: f.centerY, z: f.height / 2, width: side - 1, height: f.height - 2 };
  },
  magnetFloor: (p) => {
    const f = cupFrame(p);
    if (p.bottom !== "geschlossen" || f.tilt > 0) return null;
    const half = f.inner * 0.7;
    return { x0: f.centerX - half, x1: f.centerX + half, y0: f.centerY - half, y1: f.centerY + half, z0: 0, z1: f.wall, field: "wall" };
  },
  outerSize: (p) => {
    const f = cupFrame(p);
    return { x: f.front, y: f.width, z: f.top };
  },
};

function buildCup(p: ParamValues, ctx: BuildContext): Manifold {
  const f = cupFrame(p, ctx);
  const { Manifold } = ctx.manifold;
  const turnDegrees = (f.turn * 180) / Math.PI;
  const tiltDegrees = (f.tilt * 180) / Math.PI;
  /** From the cup's own frame (axis at the origin, bottom at z = 0) to the part: tilted about its bottom front edge. */
  const place = (made: Manifold) => {
    const toPivot = ctx.keep(made.translate([-f.extentX, 0, 0]));
    const tilted = ctx.keep(toPivot.rotate([0, tiltDegrees, 0]));
    return ctx.keep(tilted.translate([f.centerX + f.extentX, f.centerY, 0]));
  };
  const tube = (radius: number, z0: number, z1: number) => {
    const made = cylinderZ(ctx, radius * f.corner, 0, 0, z0, z1, f.sides);
    return turnDegrees ? ctx.keep(made.rotate([0, 0, turnDegrees])) : made;
  };
  const outer = place(tube(f.outer, 0, f.height));
  const plate = box(ctx, 0, 0, 0, f.back, f.width, f.top);
  // The hull fills the room between cup and plate, so the cup does not hang on a thin seam.
  const body = ctx.keep(Manifold.hull([outer, plate]));
  const open = p.bottom === "offen";
  const floorTop = open ? -1 : f.wall;
  const cuts: Manifold[] = [place(tube(f.inner, floorTop, f.height + f.outer * 2 + 10))];
  if (p.bottom === "gelocht") {
    const holes: Manifold[] = [cylinderZ(ctx, Math.max(2, f.inner * 0.25), 0, 0, -1, f.wall + 1)];
    if (f.inner >= 15) {
      for (let k = 0; k < 6; k += 1) {
        const a = (2 * Math.PI * k) / 6;
        holes.push(cylinderZ(ctx, Math.max(1.5, f.inner * 0.1), Math.cos(a) * f.inner * 0.62, Math.sin(a) * f.inner * 0.62, -1, f.wall + 1));
      }
    }
    holes.forEach((hole) => cuts.push(place(hole)));
  }
  // Below the part's foot nothing may stay: the tilted hull is cut flat at z = 0.
  const flat = box(ctx, -1, -1, -50, f.front + 50, f.width + 1, 0);
  let made = cutAll(ctx, body, [...cuts, flat]);
  const compartments = Math.max(1, Math.round(n(p, "compartments")));
  if (compartments > 1) {
    const plates: Manifold[] = [];
    for (let k = 0; k < compartments; k += 1) {
      const blade = box(ctx, 0, -f.wall / 2, open ? 0 : f.wall - 0.01, f.inner + 0.3, f.wall / 2, f.height);
      plates.push(place(ctx.keep(blade.rotate([0, 0, (360 * k) / compartments]))));
    }
    made = unionAll(ctx, [made, ...plates]);
  }
  return made;
}
