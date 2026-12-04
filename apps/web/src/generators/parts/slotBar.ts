import type { Manifold } from "manifold-3d";
import { box, cutAll, cylinderZ, extrudeFaceX, unionAll } from "@/generators/engine/primitives";
import { fittedTextHeight, strokeText } from "@/generators/engine/strokeFont";
import type { BuildContext, ParamValues, PartDefinition } from "@/generators/types";

/*
 * Part D, the slot bar: a bar standing out of the foot of a back plate, with a row of holes, slots or open U notches
 * for bits, screwdrivers, pliers or drills. With an end size the holes grow from the first size to the last one: a
 * drill stand. The spacing is from middle to middle; where two holes would leave less than 2 mm between them, it grows
 * on its own.
 */

const n = (p: ParamValues, key: string) => Number(p[key]);

/** The back plate's thickness (own). */
const BACK = 4;
/** The least material between two openings, and to the bar's ends (own). */
const MIN_WEB = 2;
/** The least material round an opening towards the back and the front (own). */
const EDGE = 2;
/** How far the size numbers stand out (own). */
const RELIEF = 0.6;

/** The size of each opening, from the first to the last. */
export function slotSizes(p: ParamValues): number[] {
  const count = Math.max(1, Math.round(n(p, "slots")));
  const first = n(p, "slotSize");
  const last = n(p, "slotSizeEnd");
  if (!(last > 0) || count < 2) return Array.from({ length: count }, () => first);
  return Array.from({ length: count }, (_, i) => first + ((last - first) * i) / (count - 1));
}

/** The middle of each opening along the bar, the bar's length and whether the spacing had to grow. */
export function slotLayout(p: ParamValues) {
  const sizes = slotSizes(p);
  const spacing = n(p, "spacing");
  const centers: number[] = [];
  let widened = false;
  let y = Math.max(spacing / 2, sizes[0] / 2 + MIN_WEB + 1);
  sizes.forEach((size, i) => {
    if (i > 0) {
      const needed = (sizes[i - 1] + size) / 2 + MIN_WEB;
      if (needed > spacing + 1e-9) widened = true;
      y += Math.max(spacing, needed);
    }
    centers.push(y);
  });
  const length = y + Math.max(spacing / 2, sizes[sizes.length - 1] / 2 + MIN_WEB + 1);
  return { sizes, centers, length, widened };
}

/** How deep the bar has to be for its largest opening at its tilt. */
export function slotDepthNeeded(p: ParamValues): number {
  const largest = Math.max(...slotSizes(p));
  const angle = (n(p, "angle") * Math.PI) / 180;
  const lean = n(p, "barHeight") * Math.tan(angle);
  if (p.slotType === "u-nut") return largest / 2 + lean + EDGE + 3;
  return largest / Math.cos(angle) + lean + 2 * EDGE;
}

function slotFrame(p: ParamValues) {
  const layout = slotLayout(p);
  const depth = n(p, "depth");
  const bar = n(p, "barHeight");
  const height = Math.max(n(p, "backHeight"), bar);
  return { ...layout, depth, bar, height, front: BACK + depth };
}

/** A size as it is written under its opening: 6, 6.5. */
export function sizeText(size: number): string {
  const rounded = Math.round(size * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export const slotBarPart: PartDefinition = {
  id: "slotBar",
  name: "wallGen.part.slotBar",
  category: "leisten",
  summary: "wallGen.summary.slotBar",
  params: [
    { kind: "number", key: "slots", label: "wallGen.param.slots", unit: "-", default: 5, min: 1, max: 30, step: 1, integer: true, group: "basis" },
    {
      kind: "enum",
      key: "slotType",
      label: "wallGen.param.slotType",
      options: [
        { value: "bohrung", label: "wallGen.option.slotType.hole" },
        { value: "schlitz", label: "wallGen.option.slotType.slot" },
        { value: "u-nut", label: "wallGen.option.slotType.notch" },
      ],
      default: "bohrung",
      group: "basis",
    },
    { kind: "number", key: "slotSize", label: "wallGen.param.slotSize", help: "wallGen.help.slotSize", unit: "mm", default: 8, min: 1, max: 60, step: 0.1, group: "basis" },
    { kind: "number", key: "slotSizeEnd", label: "wallGen.param.slotSizeEnd", help: "wallGen.help.slotSizeEnd", unit: "mm", default: 0, min: 0, max: 60, step: 0.1, group: "basis" },
    { kind: "number", key: "spacing", label: "wallGen.param.spacing", help: "wallGen.help.spacing", unit: "mm", default: 20, min: 5, max: 80, group: "basis" },
    { kind: "number", key: "depth", label: "wallGen.param.depth", unit: "mm", default: 25, min: 10, max: 120, group: "erweitert" },
    { kind: "number", key: "barHeight", label: "wallGen.param.barHeight", unit: "mm", default: 15, min: 8, max: 60, group: "erweitert" },
    { kind: "number", key: "angle", label: "wallGen.param.angle", help: "wallGen.help.angle", unit: "deg", default: 0, min: 0, max: 45, group: "erweitert" },
    { kind: "number", key: "backHeight", label: "wallGen.param.backHeight", help: "wallGen.help.backHeight", unit: "mm", default: 30, min: 15, max: 120, group: "erweitert" },
    { kind: "bool", key: "sizeLabels", label: "wallGen.param.sizeLabels", help: "wallGen.help.sizeLabels", default: false, group: "erweitert", showIf: (p) => p.slotType !== "u-nut" },
  ],
  rules: [
    {
      test: (p) => n(p, "depth") >= slotDepthNeeded(p) - 1e-9,
      message: (p) => ({ key: "wallGen.rule.barTooShallow", values: { min: Math.ceil(slotDepthNeeded(p) * 10) / 10 } }),
      severity: "fehler",
      fields: ["depth", "slotSize", "slotSizeEnd"],
    },
    {
      test: (p) => !slotLayout(p).widened,
      message: () => ({ key: "wallGen.rule.spacingWidened" }),
      severity: "warnung",
      fields: ["spacing"],
    },
    {
      test: (p) => !(n(p, "slotSizeEnd") > 0) || Math.round(n(p, "slots")) >= 2,
      message: () => ({ key: "wallGen.rule.rowNeedsTwo" }),
      severity: "warnung",
      fields: ["slotSizeEnd", "slots"],
    },
    {
      test: (p) => n(p, "backHeight") >= n(p, "barHeight"),
      message: () => ({ key: "wallGen.rule.backBelowBar" }),
      severity: "warnung",
      fields: ["backHeight", "barHeight"],
    },
  ],
  printHint: () => ({ orientation: "upright", supports: "nur-unter-clips" }),
  build: (p, ctx) => buildSlotBar(p, ctx),
  mountArea: (p) => ({ width: slotFrame(p).length, height: slotFrame(p).height }),
  labelFace: (p) => {
    const f = slotFrame(p);
    const above = f.height - f.bar - 2;
    if (above >= 6) return { x: BACK, y: f.length / 2, z: f.bar + 1 + above / 2, width: f.length - 2, height: above };
    if (p.slotType === "u-nut" || p.sizeLabels === true) return null;
    return { x: f.front, y: f.length / 2, z: f.bar / 2, width: f.length - 2, height: f.bar - 2 };
  },
  outerSize: (p) => {
    const f = slotFrame(p);
    const labels = p.sizeLabels === true && p.slotType !== "u-nut" ? RELIEF : 0;
    return { x: f.front + labels, y: f.length, z: f.height };
  },
};

function buildSlotBar(p: ParamValues, ctx: BuildContext): Manifold {
  const f = slotFrame(p);
  const { Manifold } = ctx.manifold;
  const body = unionAll(ctx, [box(ctx, 0, 0, 0, BACK, f.length, f.height), box(ctx, 0, 0, 0, f.front, f.length, f.bar)]);
  const angle = Math.min(45, Math.max(0, n(p, "angle")));
  const middle = f.bar / 2;
  const reach = f.bar * 3 + 20;
  const cuts = f.sizes.map((size, i) => {
    const y = f.centers[i];
    const radius = size / 2;
    let cutter: Manifold;
    let pivotX: number;
    if (p.slotType === "u-nut") {
      // Open towards the front, its round end far enough in to hold.
      const end = Math.max(BACK + EDGE + radius, f.front - Math.max(radius + 3, f.depth * 0.6));
      pivotX = end;
      cutter = ctx.keep(Manifold.hull([cylinderZ(ctx, radius, end, y, middle - reach, middle + reach), cylinderZ(ctx, radius, f.front + size + reach, y, middle - reach, middle + reach)]));
    } else if (p.slotType === "schlitz") {
      // A long slot from near the back to near the front.
      const from = BACK + EDGE + radius;
      const to = Math.max(from, f.front - EDGE - radius);
      pivotX = (from + to) / 2;
      cutter = ctx.keep(Manifold.hull([cylinderZ(ctx, radius, from, y, middle - reach, middle + reach), cylinderZ(ctx, radius, to, y, middle - reach, middle + reach)]));
    } else {
      pivotX = BACK + f.depth / 2;
      cutter = cylinderZ(ctx, radius, pivotX, y, middle - reach, middle + reach);
    }
    if (angle <= 0) return cutter;
    // Tilted about the opening's middle, its top away from the wall.
    const centred = ctx.keep(cutter.translate([-pivotX, -y, -middle]));
    const tilted = ctx.keep(centred.rotate([0, angle, 0]));
    return ctx.keep(tilted.translate([pivotX, y, middle]));
  });
  // Nothing may stick out behind the back plate or above it.
  let made = cutAll(ctx, body, cuts);
  made = ctx.keep(made.intersect(box(ctx, 0, 0, 0, f.front + 1, f.length, f.height)));
  if (p.sizeLabels === true && p.slotType !== "u-nut") {
    const labels: Manifold[] = [];
    f.sizes.forEach((size, i) => {
      const text = sizeText(size);
      const room = i === 0 ? f.centers[1] !== undefined ? f.centers[1] - f.centers[0] : f.length : f.centers[i] - f.centers[i - 1];
      const height = fittedTextHeight(text, Math.max(2, room - 1.5), Math.min(7, f.bar - 3));
      const drawn = strokeText(ctx, text, height);
      if (!drawn) return;
      const placed = ctx.keep(drawn.drawing.translate([f.centers[i] - drawn.width / 2, (f.bar - height) / 2]));
      labels.push(extrudeFaceX(ctx, placed, f.front - 0.01, RELIEF + 0.01));
    });
    made = unionAll(ctx, [made, ...labels]);
  }
  return made;
}
