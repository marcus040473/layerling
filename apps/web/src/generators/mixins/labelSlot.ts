import type { Manifold } from "manifold-3d";
import { box, cutAll, extrudeFaceX, unionAll } from "@/generators/engine/primitives";
import { fittedTextHeight, strokeText, unknownCharacters } from "@/generators/engine/strokeFont";
import type { BuildContext, LabelFace, ParamDef, ParamValues, PartDefinition, Rule } from "@/generators/types";

/*
 * The label pocket: a flat frame on the part's front face that holds a strip of paper or a label tape. The strip lies
 * in a pocket 0.8 mm deep and is held by lips 1 mm wide on the left, the right and at the bottom; it slides in from
 * the top. The frame stands on the face instead of being cut into it, so a thin wall is not weakened. With a text the
 * text is raised 0.6 mm instead.
 */

/** How deep the pocket is, how wide the lips are and how thick the lip layer in front of it is (own). */
export const LABEL_POCKET = 0.8;
export const LABEL_LIP = 1;
const LABEL_FRONT = 0.8;
/** How far a raised text stands out (own). */
export const LABEL_RELIEF = 0.6;

export const LABEL_PARAMS: readonly ParamDef[] = [
  { kind: "bool", key: "labelSlot", label: "wallGen.param.labelSlot", help: "wallGen.help.labelSlot", default: false, group: "erweitert" },
  { kind: "number", key: "labelWidth", label: "wallGen.param.labelWidth", unit: "mm", default: 40, min: 10, max: 200, group: "erweitert", showIf: (p) => p.labelSlot === true },
  { kind: "number", key: "labelHeight", label: "wallGen.param.labelHeight", unit: "mm", default: 12, min: 6, max: 60, group: "erweitert", showIf: (p) => p.labelSlot === true },
  { kind: "text", key: "labelText", label: "wallGen.param.labelText", help: "wallGen.help.labelText", default: "", maxLength: 24, group: "erweitert", showIf: (p) => p.labelSlot === true },
];

/** Where the label goes on the face: as wide and high as asked, at the top of the room, in the middle. */
function labelBox(face: LabelFace, p: ParamValues) {
  const width = Number(p.labelWidth);
  const height = Number(p.labelHeight);
  const outerWidth = width + 2 * LABEL_LIP;
  const outerHeight = height + LABEL_LIP;
  const top = face.z + face.height / 2;
  return { width, height, outerWidth, outerHeight, y: face.y, bottom: top - outerHeight, top };
}

function hasText(p: ParamValues) {
  return typeof p.labelText === "string" && p.labelText.trim() !== "";
}

/** The checks the label adds for a part: it has to fit on the face. */
export function labelRules(part: PartDefinition): Rule[] {
  return [
    {
      test: (p) => {
        if (p.labelSlot !== true) return true;
        const face = part.labelFace?.(p);
        if (!face) return true;
        const label = labelBox(face, p);
        return label.outerWidth <= face.width + 1e-9 && label.outerHeight <= face.height + 1e-9;
      },
      message: (p) => {
        const face = part.labelFace?.(p);
        return {
          key: "wallGen.rule.labelTooBig",
          values: { width: Math.floor(Math.max(0, (face?.width ?? 0) - 2 * LABEL_LIP)), height: Math.floor(Math.max(0, (face?.height ?? 0) - LABEL_LIP)) },
        };
      },
      severity: "fehler",
      fields: ["labelWidth", "labelHeight"],
    },
    {
      test: (p) => p.labelSlot !== true || !hasText(p) || unknownCharacters(String(p.labelText)).length === 0,
      message: (p) => ({ key: "wallGen.rule.labelUnknownCharacters", values: { characters: unknownCharacters(String(p.labelText)).join(" ") } }),
      severity: "warnung",
      fields: ["labelText"],
    },
  ];
}

/** Whether the label applies to this part with these values. */
export function labelApplies(part: PartDefinition, p: ParamValues): boolean {
  return !part.noLabel && Boolean(part.labelFace?.(p));
}

/** The part with its label frame or raised text added. */
export function addLabel(ctx: BuildContext, part: PartDefinition, body: Manifold, p: ParamValues): Manifold {
  if (p.labelSlot !== true) return body;
  const face = part.labelFace?.(p);
  if (!face || part.noLabel) return body;
  const label = labelBox(face, p);
  if (hasText(p)) {
    const text = String(p.labelText);
    const height = fittedTextHeight(text, label.width, label.height);
    const drawn = strokeText(ctx, text, height);
    if (!drawn) return body;
    const placed = ctx.keep(drawn.drawing.translate([label.y - drawn.width / 2, label.bottom + (label.outerHeight - height) / 2]));
    return unionAll(ctx, [body, extrudeFaceX(ctx, placed, face.x - 0.01, LABEL_RELIEF + 0.01)]);
  }
  const x0 = face.x - 0.01;
  const y0 = label.y - label.outerWidth / 2;
  const y1 = label.y + label.outerWidth / 2;
  const frame = box(ctx, x0, y0, label.bottom, face.x + LABEL_POCKET + LABEL_FRONT, y1, label.top);
  const pocket = box(ctx, face.x, y0 + LABEL_LIP, label.bottom + LABEL_LIP, face.x + LABEL_POCKET, y1 - LABEL_LIP, label.top + 1);
  const window = box(ctx, face.x + LABEL_POCKET - 0.01, y0 + 2 * LABEL_LIP, label.bottom + 2 * LABEL_LIP, face.x + LABEL_POCKET + LABEL_FRONT + 1, y1 - 2 * LABEL_LIP, label.top + 1);
  return unionAll(ctx, [body, cutAll(ctx, frame, [pocket, window])]);
}
