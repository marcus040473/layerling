import type { CrossSection } from "manifold-3d";
import type { BuildContext } from "@/generators/types";
import { circleSegments } from "@/generators/engine/primitives";

/*
 * A small stroke font of our own for raised lettering: the digits of the fit test, the sizes under a drill stand's
 * holes and a label's text. Each letter is a few lines on a grid 4 wide and 6 high, drawn as strokes of one width
 * with round ends, so the letters print with a 0.4 mm nozzle. No outside font is used: the editor's fonts live on
 * the page, and the generator also runs in a worker.
 */

type Stroke = readonly (readonly [number, number])[];

const O: Stroke = [[1, 0], [3, 0], [4, 1], [4, 5], [3, 6], [1, 6], [0, 5], [0, 1], [1, 0]];
const P: Stroke = [[0, 0], [0, 6], [3, 6], [4, 5], [4, 4], [3, 3], [0, 3]];
const DOT_L: Stroke = [[1.2, 7.2], [1.21, 7.2]];
const DOT_R: Stroke = [[2.8, 7.2], [2.81, 7.2]];
const A: Stroke[] = [[[0, 0], [2, 6], [4, 0]], [[0.7, 2], [3.3, 2]]];
const U: Stroke = [[0, 6], [0, 1], [1, 0], [3, 0], [4, 1], [4, 6]];

const GLYPHS: Record<string, readonly Stroke[]> = {
  "0": [[[0, 0], [4, 0], [4, 6], [0, 6], [0, 0]], [[0, 0], [4, 6]]],
  "1": [[[1, 5], [2, 6], [2, 0]], [[1, 0], [3, 0]]],
  "2": [[[0, 5], [1, 6], [3, 6], [4, 5], [4, 4], [0, 0], [4, 0]]],
  "3": [[[0, 6], [4, 6], [2, 3.5], [3, 3.5], [4, 2.5], [4, 1], [3, 0], [1, 0], [0, 1]]],
  "4": [[[3, 0], [3, 6], [0, 2], [4, 2]]],
  "5": [[[4, 6], [0, 6], [0, 3.5], [3, 3.5], [4, 2.5], [4, 1], [3, 0], [0, 0]]],
  "6": [[[4, 6], [1, 6], [0, 5], [0, 1], [1, 0], [3, 0], [4, 1], [4, 2.5], [3, 3.5], [0, 3.5]]],
  "7": [[[0, 6], [4, 6], [1.5, 0]]],
  "8": [[[1, 3.5], [0, 4.5], [0, 5.2], [0.8, 6], [3.2, 6], [4, 5.2], [4, 4.5], [3, 3.5], [1, 3.5], [0, 2.5], [0, 0.8], [0.8, 0], [3.2, 0], [4, 0.8], [4, 2.5], [3, 3.5]]],
  "9": [[[0, 0], [3, 0], [4, 1], [4, 5], [3, 6], [1, 6], [0, 5], [0, 3.5], [1, 2.5], [4, 2.5]]],
  A,
  B: [[[0, 0], [0, 6], [3, 6], [4, 5], [4, 4], [3, 3], [0, 3]], [[3, 3], [4, 2], [4, 1], [3, 0], [0, 0]]],
  C: [[[4, 1], [3, 0], [1, 0], [0, 1], [0, 5], [1, 6], [3, 6], [4, 5]]],
  D: [[[0, 0], [0, 6], [2.5, 6], [4, 4.5], [4, 1.5], [2.5, 0], [0, 0]]],
  E: [[[4, 0], [0, 0], [0, 6], [4, 6]], [[0, 3], [3, 3]]],
  F: [[[0, 0], [0, 6], [4, 6]], [[0, 3], [3, 3]]],
  G: [[[4, 5], [3, 6], [1, 6], [0, 5], [0, 1], [1, 0], [3, 0], [4, 1], [4, 3], [2, 3]]],
  H: [[[0, 0], [0, 6]], [[4, 0], [4, 6]], [[0, 3], [4, 3]]],
  I: [[[1, 0], [3, 0]], [[2, 0], [2, 6]], [[1, 6], [3, 6]]],
  J: [[[0, 1], [1, 0], [2, 0], [3, 1], [3, 6]], [[1.5, 6], [4, 6]]],
  K: [[[0, 0], [0, 6]], [[4, 6], [0, 2.5]], [[1.3, 3.6], [4, 0]]],
  L: [[[0, 6], [0, 0], [4, 0]]],
  M: [[[0, 0], [0, 6], [2, 3], [4, 6], [4, 0]]],
  N: [[[0, 0], [0, 6], [4, 0], [4, 6]]],
  O: [O],
  P: [P],
  Q: [O, [[2.5, 1.5], [4, 0]]],
  R: [P, [[2, 3], [4, 0]]],
  S: [[[4, 5], [3, 6], [1, 6], [0, 5], [0, 4], [1, 3], [3, 3], [4, 2], [4, 1], [3, 0], [1, 0], [0, 1]]],
  T: [[[0, 6], [4, 6]], [[2, 6], [2, 0]]],
  U: [U],
  V: [[[0, 6], [2, 0], [4, 6]]],
  W: [[[0, 6], [1, 0], [2, 4], [3, 0], [4, 6]]],
  X: [[[0, 0], [4, 6]], [[0, 6], [4, 0]]],
  Y: [[[0, 6], [2, 3], [4, 6]], [[2, 3], [2, 0]]],
  Z: [[[0, 6], [4, 6], [0, 0], [4, 0]]],
  Ä: [...A, DOT_L, DOT_R],
  Ö: [O, DOT_L, DOT_R],
  Ü: [U, DOT_L, DOT_R],
  "-": [[[1, 3], [3, 3]]],
  "+": [[[0, 3], [4, 3]], [[2, 1], [2, 5]]],
  ".": [[[2, 0], [2.01, 0]]],
  ",": [[[2, 0.4], [1.4, -1]]],
  ":": [[[2, 0.5], [2.01, 0.5]], [[2, 4], [2.01, 4]]],
  "/": [[[0, 0], [4, 6]]],
  "×": [[[1, 1.5], [3, 4.5]], [[1, 4.5], [3, 1.5]]],
  "(": [[[3, 6], [2, 5], [2, 1], [3, 0]]],
  ")": [[[1, 6], [2, 5], [2, 1], [1, 0]]],
  "#": [[[1.3, 0], [1.3, 6]], [[2.7, 0], [2.7, 6]], [[0, 2], [4, 2]], [[0, 4], [4, 4]]],
  " ": [],
};

/** Grid units from one letter's start to the next one's. */
const ADVANCE = 5.6;
const GRID_WIDTH = 4;
const GRID_HEIGHT = 6;
/** The thinnest stroke a 0.4 mm nozzle lays down cleanly, in mm. */
export const MIN_STROKE = 0.8;

/** The text in the letters this font has: lower case as capitals, ß as SS. */
export function fontText(text: string): string {
  return text.toLocaleUpperCase("de").replace(/ẞ/g, "SS");
}

/** The characters of `text` this font cannot draw (they are left out). */
export function unknownCharacters(text: string): string[] {
  return [...new Set([...fontText(text)].filter((char) => !(char in GLYPHS)))];
}

/** How a text of this many letters is laid out at a cap height: the stroke and its width in mm. */
export function textMetrics(text: string, height: number): { width: number; stroke: number; scale: number } {
  const chars = [...fontText(text)].filter((char) => char in GLYPHS);
  const stroke = Math.max(MIN_STROKE, height * 0.14);
  const scale = Math.max(0.01, (height - stroke) / GRID_HEIGHT);
  const width = chars.length === 0 ? 0 : ((chars.length - 1) * ADVANCE + GRID_WIDTH) * scale + stroke;
  return { width, stroke, scale };
}

/** The largest cap height (at most `maxHeight`) at which `text` fits into `maxWidth`. */
export function fittedTextHeight(text: string, maxWidth: number, maxHeight: number): number {
  let height = maxHeight;
  for (let step = 0; step < 40 && height > 1; step += 1) {
    if (textMetrics(text, height).width <= maxWidth) return height;
    height *= 0.92;
  }
  return height;
}

/**
 * The text as one cross-section, its bottom left corner at (0, 0), `height` mm from the foot of a capital to its
 * top (the dots of Ä, Ö and Ü reach above). Null when nothing of it can be drawn.
 */
export function strokeText(ctx: BuildContext, text: string, height: number): { drawing: CrossSection; width: number } | null {
  const { CrossSection } = ctx.manifold;
  const chars = [...fontText(text)].filter((char) => char in GLYPHS);
  const { width, stroke, scale } = textMetrics(text, height);
  const half = stroke / 2;
  const pieces: CrossSection[] = [];
  const dot = (x: number, y: number) => {
    const circle = ctx.keep(CrossSection.circle(half, Math.max(8, Math.round(circleSegments(ctx, half) / 2))));
    pieces.push(ctx.keep(circle.translate([x, y])));
  };
  chars.forEach((char, index) => {
    const left = index * ADVANCE * scale + half;
    for (const line of GLYPHS[char]) {
      const points = line.map(([gx, gy]) => [left + gx * scale, half + gy * scale] as const);
      points.forEach(([x, y]) => dot(x, y));
      for (let i = 1; i < points.length; i += 1) {
        const [ax, ay] = points[i - 1];
        const [bx, by] = points[i];
        const length = Math.hypot(bx - ax, by - ay);
        if (length < 1e-6) continue;
        const nx = (-(by - ay) / length) * half;
        const ny = ((bx - ax) / length) * half;
        pieces.push(ctx.keep(new CrossSection([[[ax + nx, ay + ny], [ax - nx, ay - ny], [bx - nx, by - ny], [bx + nx, by + ny]]], "NonZero")));
      }
    }
  });
  if (pieces.length === 0) return null;
  return { drawing: ctx.keep(CrossSection.union(pieces)), width };
}
