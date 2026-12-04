import type { Manifold } from "manifold-3d";
import { box, extrudeFaceX, unionAll } from "@/generators/engine/primitives";
import { fittedTextHeight, strokeText } from "@/generators/engine/strokeFont";
import { skadisClip } from "@/generators/mounts/skadis";
import type { BuildContext, PartDefinition } from "@/generators/types";

/*
 * Part E, the fit test: five small tags in a strip, each with one clip of its own play from 0.10 to 0.30 mm and that
 * play written on it in raised figures (".10" is 0.10 mm). Thin bridges hold the strip together for printing; break
 * the tags apart and try each in the board: the one that goes in without force and does not wobble gives the play to
 * set. The value is remembered in this browser.
 */

export const FIT_TEST_VALUES = [0.1, 0.15, 0.2, 0.25, 0.3] as const;

const TAG_WIDTH = 16;
const TAG_HEIGHT = 32;
const TAG_THICKNESS = 3;
const GAP = 3;
const RELIEF = 0.6;
const STRIP_WIDTH = FIT_TEST_VALUES.length * TAG_WIDTH + (FIT_TEST_VALUES.length - 1) * GAP;

/** ".10" for 0.10 mm: the figures on a tag. */
export function fitLabel(fit: number): string {
  return `.${Math.round(fit * 100).toString().padStart(2, "0")}`;
}

export const fitTestPart: PartDefinition = {
  id: "fitTest",
  name: "wallGen.part.fitTest",
  category: "kalibrierung",
  summary: "wallGen.summary.fitTest",
  params: [],
  rules: [],
  printHint: () => ({ orientation: "upright", supports: "nur-unter-clips", note: { key: "wallGen.hint.fitTest" } }),
  ownMount: true,
  noLabel: true,
  build: (_p, ctx) => buildFitTest(ctx),
  mountArea: () => ({ width: STRIP_WIDTH, height: TAG_HEIGHT }),
  outerSize: () => ({ x: TAG_THICKNESS + RELIEF, y: STRIP_WIDTH, z: TAG_HEIGHT }),
};

function buildFitTest(ctx: BuildContext): Manifold {
  const parts: Manifold[] = [];
  const clipZ = TAG_HEIGHT - 2 - 3;
  FIT_TEST_VALUES.forEach((fit, i) => {
    const y0 = i * (TAG_WIDTH + GAP);
    parts.push(box(ctx, 0, y0, 0, TAG_THICKNESS, y0 + TAG_WIDTH, TAG_HEIGHT));
    const clip = skadisClip("clip", { fit }, ctx);
    parts.push(ctx.keep(clip.translate([0, y0 + TAG_WIDTH / 2, clipZ])));
    const text = fitLabel(fit);
    const height = fittedTextHeight(text, TAG_WIDTH - 2, 8);
    const drawn = strokeText(ctx, text, height);
    if (drawn) {
      const placed = ctx.keep(drawn.drawing.translate([y0 + (TAG_WIDTH - drawn.width) / 2, 4]));
      parts.push(extrudeFaceX(ctx, placed, TAG_THICKNESS - 0.01, RELIEF + 0.01));
    }
    if (i > 0) {
      // A thin bridge at the foot, easy to break.
      parts.push(box(ctx, 0, y0 - GAP - 0.01, 1, 0.8, y0 + 0.01, 2.2));
    }
  });
  return unionAll(ctx, parts);
}
