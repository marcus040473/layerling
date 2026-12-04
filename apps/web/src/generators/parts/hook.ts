import type { CrossSection } from "manifold-3d";
import { box, extrudeProfileY, insideCornerFillet, polygon, unionAll, type ProfilePoint } from "@/generators/engine/primitives";
import type { BuildContext, ParamValues, PartDefinition } from "@/generators/types";

/*
 * Part A, the hook: a back plate, an arm out of its foot and a tip standing up at the arm's end, seen from the side
 * like an L with a lip. The inside corners are rounded, where a hook breaks first. With two prongs the back plate
 * runs on under both arms.
 */

const n = (p: ParamValues, key: string) => Number(p[key]);

function hookWidth(p: ParamValues) {
  const width = n(p, "width");
  return p.prongs === "doppelt" ? 2 * width + n(p, "prongGap") : width;
}

/** How far the tip leans out at its top. */
function tipLean(p: ParamValues) {
  const angle = (n(p, "tipAngle") * Math.PI) / 180;
  return n(p, "tipHeight") * Math.sin(angle) + n(p, "thickness") * (Math.cos(angle) - 1);
}

function armProfile(ctx: BuildContext, p: ParamValues): CrossSection {
  const t = n(p, "thickness");
  const length = n(p, "length");
  const tip = n(p, "tipHeight");
  const back = n(p, "backHeight");
  const angle = (n(p, "tipAngle") * Math.PI) / 180;
  const fillet = n(p, "fillet");
  const reach = t + length;
  const pieces: CrossSection[] = [polygon(ctx, [[0, 0], [reach, 0], [reach, t], [0, t]])];
  if (tip >= 0.1) {
    // The tip turns about its inner foot, its top leaning away from the wall.
    const sin = Math.sin(angle), cos = Math.cos(angle);
    const foot: ProfilePoint = [reach - t, t];
    const turn = ([dx, dz]: ProfilePoint): ProfilePoint => [foot[0] + dx * cos + dz * sin, foot[1] - dx * sin + dz * cos];
    pieces.push(polygon(ctx, [[reach - t, 0], [reach, 0], turn([t, 0]), turn([t, tip]), turn([0, tip]), foot]));
    const tipFillet = Math.min(fillet, length / 2, tip * 0.8);
    const rounded = insideCornerFillet(ctx, foot, [-1, 0], [sin, cos], tipFillet);
    if (rounded) pieces.push(rounded);
  }
  const backFillet = Math.min(fillet, length / 2, Math.max(0, back - t));
  const corner = insideCornerFillet(ctx, [t, t], [1, 0], [0, 1], backFillet);
  if (corner) pieces.push(corner);
  return ctx.keep(ctx.manifold.CrossSection.union(pieces));
}

export const hookPart: PartDefinition = {
  id: "hook",
  name: "wallGen.part.hook",
  category: "haken",
  summary: "wallGen.summary.hook",
  params: [
    { kind: "number", key: "length", label: "wallGen.param.length", unit: "mm", default: 55, min: 10, max: 150, group: "basis" },
    { kind: "number", key: "tipHeight", label: "wallGen.param.tipHeight", help: "wallGen.help.tipHeight", unit: "mm", default: 14, min: 0, max: 60, group: "basis" },
    { kind: "number", key: "width", label: "wallGen.param.width", unit: "mm", default: 12, min: 5, max: 80, group: "basis" },
    {
      kind: "enum",
      key: "prongs",
      label: "wallGen.param.prongs",
      options: [
        { value: "einfach", label: "wallGen.option.prongs.single" },
        { value: "doppelt", label: "wallGen.option.prongs.double" },
      ],
      default: "einfach",
      group: "basis",
    },
    { kind: "number", key: "prongGap", label: "wallGen.param.prongGap", help: "wallGen.help.prongGap", unit: "mm", default: 30, min: 10, max: 120, group: "basis", showIf: (p) => p.prongs === "doppelt" },
    { kind: "number", key: "thickness", label: "wallGen.param.thickness", unit: "mm", default: 6, min: 3, max: 20, group: "erweitert" },
    { kind: "number", key: "tipAngle", label: "wallGen.param.tipAngle", unit: "deg", default: 0, min: 0, max: 30, group: "erweitert", showIf: (p) => Number(p.tipHeight) > 0 },
    { kind: "number", key: "fillet", label: "wallGen.param.fillet", help: "wallGen.help.fillet", unit: "mm", default: 2, min: 0, max: 6, group: "erweitert" },
    { kind: "number", key: "backHeight", label: "wallGen.param.backHeight", help: "wallGen.help.backHeight", unit: "mm", default: 40, min: 15, max: 120, group: "erweitert" },
  ],
  rules: [
    {
      test: (p) => n(p, "backHeight") >= n(p, "thickness") + 5,
      message: (p) => ({ key: "wallGen.rule.hookBackLow", values: { min: n(p, "thickness") + 5 } }),
      severity: "fehler",
      fields: ["backHeight", "thickness"],
    },
  ],
  printHint: (p) => (p.prongs === "doppelt"
    ? { orientation: "upright", supports: "baumstuetzen" }
    : { orientation: "side", supports: "keine" }),
  build: (p, ctx) => {
    const t = n(p, "thickness");
    const width = n(p, "width");
    const total = hookWidth(p);
    const profile = armProfile(ctx, p);
    const arms = p.prongs === "doppelt"
      ? [extrudeProfileY(ctx, profile, 0, width), extrudeProfileY(ctx, profile, total - width, total)]
      : [extrudeProfileY(ctx, profile, 0, width)];
    return unionAll(ctx, [box(ctx, 0, 0, 0, t, total, n(p, "backHeight")), ...arms]);
  },
  mountArea: (p) => ({ width: hookWidth(p), height: n(p, "backHeight") }),
  labelFace: (p) => {
    const t = n(p, "thickness");
    const bottom = t + n(p, "fillet") + 1;
    const height = n(p, "backHeight") - bottom - 1;
    if (height < 5) return null;
    return { x: t, y: hookWidth(p) / 2, z: bottom + height / 2, width: hookWidth(p) - 2, height };
  },
  outerSize: (p) => ({
    x: n(p, "thickness") + n(p, "length") + Math.max(0, tipLean(p)),
    y: hookWidth(p),
    // The tip's highest point is its inner top corner.
    z: Math.max(n(p, "backHeight"), n(p, "tipHeight") >= 0.1 ? n(p, "thickness") + n(p, "tipHeight") * Math.cos((n(p, "tipAngle") * Math.PI) / 180) : n(p, "thickness")),
  }),
};
