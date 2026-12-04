import type { Manifold } from "manifold-3d";
import { box, extrudeProfileY, polygon } from "@/generators/engine/primitives";
import type { MountAdapter, MountPoint } from "@/generators/mounts/types";
import type { BuildContext, ParamDef, ParamValues } from "@/generators/types";

/*
 * IKEA Skådis. IKEA publishes no measures for the board; the ones below were measured by many people and agree with
 * each other, but they are not confirmed by the maker. They are where the first print starts, not frozen values:
 * measure your own board and print the fit test before trusting them.
 *
 * Where each number comes from is written beside it: "measured" for the board's measures taken from community
 * measurements, "own" for what this generator decided itself. The shape of the clip is our own design.
 */

/** Slot width (measured). */
export const SKADIS_SLOT_WIDTH = 5;
/** Slot height, ends half round with a radius of half the width (measured). */
export const SKADIS_SLOT_HEIGHT = 15;
/** Board thickness (measured). */
export const SKADIS_BOARD = 5;
/** Distance between columns (measured). */
export const SKADIS_PITCH_Y = 20;
/** Distance between two slots in the same column (measured). */
export const SKADIS_PITCH_Z = 40;
/** Neighbouring columns are shifted by this much (measured; the direction is not certain, so the part alternates). */
export const SKADIS_STAGGER = 20;
/** How tall the tab through the slot is (own). */
export const CLIP_TAB = 3;
/** How deep the nose behind the board is (own). */
export const CLIP_NOSE_DEPTH = 5;
/** How far the nose reaches down behind the board (own). */
export const CLIP_NOSE_DROP = 6;
/** The 45° chamfer on the back of the nose (own). */
export const CLIP_NOSE_CHAMFER = 2.5;
/** How far a clip reaches into the part's back so the two join without a seam (own). */
const CLIP_ROOT = 0.3;
/** The anti-swing peg: how tall, how deep into the slot (own). Low, so it still enters while the clips go in. */
export const PEG_HEIGHT = 3;
export const PEG_DEPTH = 4;
/** Distance from a clip to the edge of the back (own). */
const EDGE_MARGIN = 2;
/** The back must be at least this high for the anti-swing peg (own). */
export const PEG_MIN_BACK = 55;
/** The lowest back a clip fits on (own). */
export const MIN_BACK_HEIGHT = 15;
/** Clips leave this much room to the top of the back (own). */
const TOP_MARGIN = 2;

export type SkadisStagger = "jede-zweite-spalte" | "keiner";

/** The play, held inside its range. */
export function skadisFit(p: ParamValues): number {
  const fit = Number(p.fit);
  return Number.isFinite(fit) ? Math.min(1, Math.max(0, fit)) : 0.2;
}

/** How wide a clip is for a play: the slot less the play. */
export function skadisClipWidth(fit: number): number {
  return SKADIS_SLOT_WIDTH - fit;
}

const params: ParamDef[] = [
  { kind: "number", key: "fit", label: "wallGen.param.fit", help: "wallGen.help.fit", unit: "mm", default: 0.2, min: 0, max: 1, step: 0.05, group: "wand" },
  {
    kind: "enum",
    key: "stagger",
    label: "wallGen.param.stagger",
    help: "wallGen.help.stagger",
    options: [
      { value: "jede-zweite-spalte", label: "wallGen.option.stagger.alternate" },
      { value: "keiner", label: "wallGen.option.stagger.none" },
    ],
    default: "jede-zweite-spalte",
    group: "wand",
  },
  { kind: "bool", key: "antiSwing", label: "wallGen.param.antiSwing", help: "wallGen.help.antiSwing", default: true, group: "wand" },
];

/**
 * Where the clips go on a back of this size. One per column (20 mm), centred on the back, at least 2 mm from its
 * edges. Because neighbouring columns are shifted by 20 mm, neighbouring clips sit 20 mm higher and lower in turn;
 * on a back too low for that, only every second column gets a clip, all in one row. A back of 55 mm or more gets a
 * peg 40 mm under the lowest clips that leave room for one, at the outer two of them.
 */
export function skadisLayout(area: { width: number; height: number }, p: ParamValues): MountPoint[] {
  const { width, height } = area;
  if (!(width > 0) || !(height >= MIN_BACK_HEIGHT)) return [];
  const half = skadisClipWidth(skadisFit(p)) / 2;
  const span = width - 2 * (EDGE_MARGIN + half);
  const columns = span < 0 ? 1 : Math.max(1, Math.min(Math.floor(width / SKADIS_PITCH_Y), Math.floor(span / SKADIS_PITCH_Y) + 1));
  const top = height - TOP_MARGIN - CLIP_TAB;
  const staggered = p.stagger !== "keiner";
  const lowRowFits = top - SKADIS_STAGGER >= 0;
  const points: MountPoint[] = [];
  for (let i = 0; i < columns; i += 1) {
    const y = width / 2 + (i - (columns - 1) / 2) * SKADIS_PITCH_Y;
    if (!staggered) points.push({ y, z: top, role: "clip" });
    else if (lowRowFits) points.push({ y, z: i % 2 === 0 ? top : top - SKADIS_STAGGER, role: "clip" });
    else if (i % 2 === 0) points.push({ y, z: top, role: "clip" });
  }
  if (p.antiSwing !== false && height >= PEG_MIN_BACK) {
    // The slot 40 mm under a clip, in the same column; the peg rests on its lower end as the clip's tab does.
    const rows = [...new Set(points.map((point) => point.z))].sort((a, b) => a - b);
    const row = rows.find((z) => z - SKADIS_PITCH_Z >= 0);
    if (row !== undefined) {
      const inRow = points.filter((point) => point.z === row).sort((a, b) => a.y - b.y);
      const chosen = inRow.length > 1 ? [inRow[0], inRow[inRow.length - 1]] : inRow;
      chosen.forEach((point) => points.push({ y: point.y, z: row - SKADIS_PITCH_Z, role: "stift" }));
    }
  }
  return points;
}

/**
 * One clip, or one peg, at the origin: its bottom middle where it leaves the back. The clip is a flat tab through the
 * slot; behind the board a nose reaches down, its back chamfered at 45°. The peg is a short plain block that goes
 * into the slot but not through, so the part cannot swing away from the wall at the bottom.
 */
export function skadisClip(role: "clip" | "stift", p: ParamValues, ctx: BuildContext): Manifold {
  const fit = skadisFit(p);
  const half = skadisClipWidth(fit) / 2;
  if (role === "stift") return box(ctx, -PEG_DEPTH, -half, 0, CLIP_ROOT, half, PEG_HEIGHT);
  const behind = SKADIS_BOARD + fit;
  const back = behind + CLIP_NOSE_DEPTH;
  const profile = polygon(ctx, [
    [CLIP_ROOT, 0],
    [-behind, 0],
    [-behind, -CLIP_NOSE_DROP],
    [-(back - CLIP_NOSE_CHAMFER), -CLIP_NOSE_DROP],
    [-back, -CLIP_NOSE_DROP + CLIP_NOSE_CHAMFER],
    [-back, CLIP_TAB],
    [CLIP_ROOT, CLIP_TAB],
  ]);
  return extrudeProfileY(ctx, profile, -half, half);
}

export const skadisMount: MountAdapter = {
  id: "skadis",
  name: "wallGen.mount.skadis",
  pitch: { y: SKADIS_PITCH_Y, z: SKADIS_PITCH_Z },
  depthBehind: SKADIS_BOARD + 1 + CLIP_NOSE_DEPTH,
  params,
  layout: skadisLayout,
  clip: skadisClip,
};
