import type { ManifoldToplevel, Mat4 } from "manifold-3d";
import { disposeManifold, targetsToManifoldSolid } from "@/lib/editorBooleans";
import { getManifoldRuntime, type ManifoldSolid } from "@/lib/editorMeshCore";
import {
  areLinesCollinear,
  evaluateFlexiLines,
  flexiLineSizeFeasibility,
  normalizeFlexiLines,
  type FlexiLine,
  type FlexiLineIssue,
  type FlexiOutline,
  type FlexiPoint2,
} from "@/lib/flexiLines";
import { t } from "@/lib/i18n";
import { formatLengthWithUnit } from "@/lib/measurementUnits";
import { isProgramLoadErrorMessage } from "@/lib/programLoadError";
import { localizedErrorDetail } from "@/lib/userErrors";
import { createLocalId } from "@/lib/localIds";
import { NO_SPLIT_ROTATION, splitPlanePreviewForBounds, splitShapeFromWorldPositions, type ModelSplitPlane } from "@/lib/modelSplit";
import { displayShapeName } from "@/lib/shapeCatalog";
import { canonicalizeShape, isNonSolidShape } from "@/lib/workplaneShapes";
import { noteManifoldFault } from "@/lib/manifoldHandle";
import type { WorkplaneShape, WorkplaneWorkspaceSettings } from "@/types/layerling";

export type FlexiLengthWorkspace = Pick<WorkplaneWorkspaceSettings, "units" | "scale" | "accuracy"> & { inchFormat?: WorkplaneWorkspaceSettings["inchFormat"] };
const DEFAULT_FLEXI_WORKSPACE: FlexiLengthWorkspace = { units: "Metric (Default)", scale: "1:1 (millimeters)", accuracy: 1 };

/**
 * Flexi joints: a body lying flat on the plate is cut across its length into links, and every cut gets a joint printed
 * in place, so the links swing to the sides once printed (Liane's mail, 29.10.2026). One link carries a knuckle, an
 * upright column that is wider in the middle than at its ends (cones of 45 degrees, which print without support), on a
 * neck; the next one holds it in a socket round it with the clearance all round, open towards the neck, so the knuckle
 * can neither be pulled out to the side nor slide out upwards. The cut between the links is a V that opens outwards by
 * the swing angle, so the links can turn that far either way before they touch.
 *
 * Everything is worked out in the joint frame: u along the axis the body is cut across, v to the side, w up. The links
 * are meshes, made with Manifold as the split is.
 *
 * The links can instead fold up and down (Michael's mail, 01.11.2026, after HL ModTech's flexi eggs): then the axis of
 * every joint lies flat across the cut, halfway up the body, and the cut is a hinge of knuckles side by side, those of
 * the two links taking turns, with a cone on each knuckle of the one link reaching into the next knuckle of the other.
 * The cut beside the knuckles is a V seen from the side, open upwards and downwards by the fold angle.
 */

/** The axis of the scene the links follow: x, or z (the depth, shown as Y). */
export type FlexiAxis = "x" | "z";

/** Which way the links move: to the sides, in the plate's plane; up and down, folding about the cut; or in all directions. */
export type FlexiBend = "side" | "fold" | "any";

/**
 * How many joints (left out: as many as the body's length and width suggest), the clearance and the swing to either side,
 * in mm and degrees; the knuckle's diameter at its widest (left out: the largest that fits, up to 12 mm); how far the
 * first joint lies from the body's start and the last from its end along the axis, in mm (left out: the links are as long
 * as one another); or `positions`, the distance of each joint from the body's start along the axis in mm (when given and
 * not empty, it decides the count and the places, and `joints`, `start` and `end` are ignored). With `bend` "fold" the
 * swing is how far the links fold up and down, and the hinge takes its size from the body's height.
 */
export type FlexiOptions = {
  axis?: FlexiAxis;
  bend?: FlexiBend;
  joints?: number;
  clearance: number;
  swing: number;
  size?: number;
  start?: number;
  end?: number;
  positions?: number[];
  lines?: FlexiLine[];
};

export const FLEXI_DEFAULTS: FlexiOptions = { clearance: 0.4, swing: 30 };
export const MIN_FLEXI_CLEARANCE = 0.1;
export const MAX_FLEXI_CLEARANCE = 1;
export const MIN_FLEXI_SWING = 5;
export const MAX_FLEXI_SWING = 60;
/** How far folding links bend up and down at most, and by default. */
export const MAX_FLEXI_FOLD = 90;
export const DEFAULT_FLEXI_FOLD = 45;
/** How far all-direction links bend (sideways, up and down): min, max and default, in degrees. */
export const MIN_FLEXI_ANY_SWING = 10;
export const MAX_FLEXI_ANY_SWING = 35;
export const DEFAULT_FLEXI_ANY_SWING = 25;
/** Scale limits for all-direction ball-and-ring joints: smallest allowed, automatic ceiling, and largest allowed. */
export const MIN_ANY_SCALE = 0.75;
export const AUTO_ANY_SCALE = 1;
export const MAX_ANY_SCALE = 1.8;
/** All-direction joint ratios at scale k: ring tube radius, crossbar radius, ball wall, foot flattening, extra sag gap under crossbar, and roll clearance (degrees). */
const ANY_TUBE = 1.1;
const ANY_BAR = 1.3;
const ANY_WALL = 2;
const ANY_FLAT = 0.7;
const ANY_SAG_GAP = 0.2;
const ANY_ROLL = 8;
/** Removes sub-micron slivers left where rotated channel toruses meet tangentially, which collapse into non-manifold edges on 1e-4 mm weld. */
const ANY_SLIVER_TOLERANCE = 2e-3;
/** The lowest body a folding hinge fits in, in mm. */
export const MIN_FOLD_HEIGHT = 3.5;
export const MAX_FLEXI_JOINTS = 30;
/** The knuckle's radius at its widest, in mm: smaller ones break, larger ones the automatic size does not make. */
const MIN_KNUCKLE = 2;
const AUTO_KNUCKLE = 6;
const MAX_KNUCKLE = 15;
/** The flat foot and top of the knuckle below and above its cones, in mm. */
const KNUCKLE_FOOT = 0.4;
/** The bulge of the knuckle must be at least this much to hold it in its socket, in mm. */
const MIN_BULGE = 0.6;
/** Half the neck's width at least, in mm. */
const MIN_NECK = 0.6;
/** How much of the knuckle's wall stays round it beyond the socket, in mm (and a tenth of the knuckle's radius more). */
const RING_WALL = 1.2;

function finiteNumber(value: unknown) {
  if (value === undefined || value === null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/** The options with a missing, mistyped or out-of-range value replaced by the nearest allowed one. */
export function normalizeFlexiOptions(value?: Partial<Record<keyof FlexiOptions, unknown>> | null): FlexiOptions {
  const result: FlexiOptions = { ...FLEXI_DEFAULTS };
  const axis = typeof value?.axis === "string" ? value.axis.trim().toLowerCase() : "";
  // The panel and the AI name the depth Y, as the Position card does.
  if (axis === "x") result.axis = "x";
  else if (axis === "y" || axis === "z") result.axis = "z";
  const bend = typeof value?.bend === "string" ? value.bend.trim().toLowerCase() : "";
  if (bend === "fold") {
    result.bend = "fold";
    result.swing = DEFAULT_FLEXI_FOLD;
  } else if (bend === "any") {
    result.bend = "any";
    result.swing = DEFAULT_FLEXI_ANY_SWING;
  }
  const joints = finiteNumber(value?.joints);
  if (joints !== null && joints >= 1) result.joints = clamp(Math.round(joints), 1, MAX_FLEXI_JOINTS);
  const clearance = finiteNumber(value?.clearance);
  if (clearance !== null) result.clearance = clamp(clearance, MIN_FLEXI_CLEARANCE, MAX_FLEXI_CLEARANCE);
  const swing = finiteNumber(value?.swing);
  if (swing !== null) {
    const minSwing = result.bend === "any" ? MIN_FLEXI_ANY_SWING : MIN_FLEXI_SWING;
    const maxSwing = result.bend === "fold" ? MAX_FLEXI_FOLD : result.bend === "any" ? MAX_FLEXI_ANY_SWING : MAX_FLEXI_SWING;
    result.swing = clamp(swing, minSwing, maxSwing);
  }
  const size = finiteNumber(value?.size);
  if (size !== null && size > 0) {
    if (result.bend === "any") {
      const range = flexiAnySizeRange(result.clearance, result.swing);
      result.size = clamp(size, range.min, range.max);
    } else {
      result.size = clamp(size, 2 * MIN_KNUCKLE, 2 * MAX_KNUCKLE);
    }
  }
  const start = finiteNumber(value?.start);
  if (start !== null && start > 0) result.start = start;
  const end = finiteNumber(value?.end);
  if (end !== null && end > 0) result.end = end;
  if (Array.isArray(value?.positions)) {
    const sorted = value.positions
      .filter((entry): entry is number => typeof entry === "number" && Number.isFinite(entry))
      .map((entry) => (Object.is(entry, -0) ? 0 : entry))
      .sort((first, second) => first - second)
      .slice(0, MAX_FLEXI_JOINTS);
    if (sorted.length > 0) result.positions = sorted;
  }
  if (result.bend === "fold") {
    const lines = normalizeFlexiLines(value?.lines);
    if (lines && lines.length > 0) result.lines = lines;
  }
  return result;
}

/** The radial gap between two 45 degree cones that leaves `clearance` measured across their surfaces. */
function coneGap(clearance: number) {
  return clearance * Math.SQRT2;
}

function ringWall(knuckle: number) {
  return RING_WALL + 0.1 * knuckle;
}

/** The outer radius of the socket's ring round a knuckle `knuckle` wide at its widest. */
export function flexiRingRadius(knuckle: number, clearance: number) {
  return knuckle + coneGap(clearance) + ringWall(knuckle);
}

/** The largest knuckle radius whose ring fits in `halfWidth` to either side of the axis. */
export function flexiKnuckleForHalfWidth(halfWidth: number, clearance: number) {
  return (halfWidth - 0.3 - coneGap(clearance) - RING_WALL) / 1.1;
}

/** One joint as it is built. */
export type FlexiJointPlan = {
  /** Where along the axis (u) and to the side (v) the knuckle stands, and from where to where the body reaches there (w). */
  u: number;
  v: number;
  bottom: number;
  top: number;
  /** The knuckle's radius at its widest and at its foot and top, and how high each of its cones is. */
  knuckle: number;
  foot: number;
  bulge: number;
  ring: number;
  /** Half the neck's width, how far the socket is open to either side (radians), and the swing (radians). */
  neck: number;
  opening: number;
  swing: number;
  /** Half the body's width across the cut, from v (the V opens over all of it). */
  halfWidth: number;
  /** Set where the link before the joint comes apart beside it: no smaller joint there would keep it whole. */
  apart?: true;
};

/** The heights of a knuckle `knuckle` wide in a body `height` high: how high each cone is, and its radius at foot and top. */
export function flexiKnuckleProfile(knuckle: number, height: number) {
  const bulge = Math.min(0.45 * knuckle, (height - 2 * KNUCKLE_FOOT) / 2);
  return { bulge, foot: knuckle - bulge };
}

/**
 * How far the socket opens round a knuckle and how wide the neck can be for the swing asked: the socket still holds the
 * knuckle where it is widest, and the neck turned as far as the swing still clears the opening where the socket is
 * narrowest, round the knuckle's foot and top. Null when no neck fits.
 */
export function flexiNeck(knuckle: number, foot: number, clearance: number, swingDegrees: number) {
  const socket = knuckle + coneGap(clearance);
  const narrowest = foot + coneGap(clearance);
  const grip = Math.max(0.5, 0.15 * knuckle);
  const opening = Math.asin(Math.min(0.95, (knuckle - grip) / socket));
  const widest = opening - Math.asin(Math.min(1, (MIN_NECK + clearance) / narrowest));
  const swing = Math.min((swingDegrees * Math.PI) / 180, widest);
  if (swing < (MIN_FLEXI_SWING * Math.PI) / 180) return null;
  const neck = Math.min(narrowest * Math.sin(opening - swing) - clearance, 0.9 * foot);
  return { opening, swing, neck: Math.max(MIN_NECK, neck) };
}

/** Where the joints lie along the axis, the body reaching from `min` to `max` there. */
export function flexiJointPositions(min: number, max: number, count: number, start?: number, end?: number) {
  const length = max - min;
  if (count === 1) {
    if (start !== undefined) return [min + start];
    if (end !== undefined) return [max - end];
    return [min + length / 2];
  }
  const first = start !== undefined ? min + start : min + length / (count + 1);
  const last = end !== undefined ? max - end : max - length / (count + 1);
  return Array.from({ length: count }, (_, index) => first + ((last - first) * index) / (count - 1));
}

function cleanFlexiMm(value: number) {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Minimum distance a placed joint stays inside either end of a body `length` long, in mm. */
export function flexiJointEndMargin(length: number) {
  if (!(length > 0)) return 0;
  return length > 2.2 ? 1.05 : length / 4;
}

/** Minimum distance between two placed joints during interactive drag or edit, in mm. */
const MIN_INTERACTIVE_JOINT_GAP = 0.5;

/** Joint distances from the body's start along a body `length` long, rounded cleanly for the panel. */
export function flexiSpreadPositions(length: number, count: number, start?: number, end?: number) {
  const safeCount = clamp(Math.round(count) || 1, 1, MAX_FLEXI_JOINTS);
  return flexiJointPositions(0, length, safeCount, start, end).map(cleanFlexiMm);
}

/**
 * Keeps custom joint distances when every one still lies inside a body `length` long; if any falls outside
 * (for example after switching axis or shortening the body), spreads the same number of joints evenly again.
 */
export function flexiFitCustomPositions(positions: readonly number[], length: number) {
  const count = clamp(positions.length || 1, 1, MAX_FLEXI_JOINTS);
  if (!(length > 0)) return [];
  const margin = length > 2 ? 1 : 0;
  const allInside = positions.length > 0 && positions.every((pos) => Number.isFinite(pos) && pos > margin && pos < length - margin);
  if (allInside) {
    const sorted = [...positions].sort((a, b) => a - b);
    if (sorted.every((pos, index) => index === 0 || pos - sorted[index - 1] > 1e-6)) return sorted;
  }
  return flexiSpreadPositions(length, count);
}

/** Inserts one new joint in the middle of the longest link, or returns null once at MAX_FLEXI_JOINTS. */
export function flexiAddJointPosition(positions: readonly number[], length: number) {
  if (!(length > 0) || positions.length >= MAX_FLEXI_JOINTS) return null;
  const sorted = [...positions].filter((pos) => Number.isFinite(pos) && pos > 0 && pos < length).sort((a, b) => a - b);
  const margin = flexiJointEndMargin(length);
  const low = margin;
  const high = Math.max(low, length - margin);
  const stops = [0, ...sorted, length];
  let bestAdded: number | null = null;
  let bestSpan = -1;
  for (let index = 0; index + 1 < stops.length; index += 1) {
    const span = stops[index + 1] - stops[index];
    if (span <= bestSpan) continue;
    const candidate = cleanFlexiMm(clamp(stops[index] + span / 2, low, high));
    if (!(candidate > 0 && candidate < length)) continue;
    if (sorted.some((pos) => Math.abs(pos - candidate) <= 1e-6)) continue;
    bestSpan = span;
    bestAdded = candidate;
  }
  if (bestAdded === null) return null;
  return [...sorted, bestAdded].sort((a, b) => a - b);
}

/**
 * Sets joint `index` to `targetMm` (distance from body start) in the panel, clamping inside the body and keeping it at
 * least the interactive minimum gap away from every other joint so two joints never land on the same place.
 */
export function flexiSetJointPosition(positions: readonly number[], index: number, targetMm: number, length: number) {
  if (index < 0 || index >= positions.length || !(length > 0) || !Number.isFinite(targetMm)) return [...positions];
  const margin = flexiJointEndMargin(length);
  const low = margin;
  const high = Math.max(low, length - margin);
  const clamped = cleanFlexiMm(clamp(targetMm, low, high));
  const others = positions.filter((_, i) => i !== index).sort((a, b) => a - b);
  if (others.length === 0) return [clamped];
  const gap = Math.min(MIN_INTERACTIVE_JOINT_GAP, Math.max(0.05, (high - low) / Math.max(2, positions.length * 2)));
  if (others.every((other) => Math.abs(clamped - other) >= gap - 1e-9)) {
    return [...others, clamped].sort((a, b) => a - b);
  }
  const previousValue = positions[index];
  let best: number | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  let bestSidePenalty = Number.POSITIVE_INFINITY;
  const tryInterval = (start: number, end: number) => {
    if (end < start - 1e-9) return;
    const candidate = cleanFlexiMm(clamp(clamped, start, end));
    if (candidate < low - 1e-9 || candidate > high + 1e-9) return;
    if (others.some((other) => Math.abs(candidate - other) < gap - 1e-6)) return;
    const dist = Math.abs(candidate - clamped);
    // On a tie, stay on the side the joint came from so typing a neighbour's value stops just short of it.
    const sidePenalty = previousValue < clamped ? (candidate <= clamped ? 0 : 1) : previousValue > clamped ? (candidate >= clamped ? 0 : 1) : 0;
    if (dist < bestDist - 1e-6 || (Math.abs(dist - bestDist) <= 1e-6 && sidePenalty < bestSidePenalty)) {
      best = candidate;
      bestDist = dist;
      bestSidePenalty = sidePenalty;
    }
  };
  let cursor = low;
  for (const other of others) {
    tryInterval(cursor, Math.min(high, other - gap));
    cursor = Math.max(cursor, other + gap);
  }
  tryInterval(cursor, high);
  if (best === null) return [...positions];
  return [...others, best].sort((a, b) => a - b);
}

/**
 * Moves joint `index` towards `targetMm` (distance from body start), snapping to `stepMm` when > 0 (otherwise tenths
 * of a millimetre) and clamping so it never crosses a neighbour or leaves the body.
 */
export function flexiDragJointPosition(positions: readonly number[], index: number, targetMm: number, length: number, stepMm: number) {
  if (index < 0 || index >= positions.length || !(length > 0)) return [...positions];
  const margin = flexiJointEndMargin(length);
  const prev = index > 0 ? positions[index - 1] : undefined;
  const next = index + 1 < positions.length ? positions[index + 1] : undefined;
  const gapPrev = prev !== undefined ? Math.min(MIN_INTERACTIVE_JOINT_GAP, Math.max(0.05, ((next ?? length) - prev) / 3)) : 0;
  const gapNext = next !== undefined ? Math.min(MIN_INTERACTIVE_JOINT_GAP, Math.max(0.05, (next - (prev ?? 0)) / 3)) : 0;
  const low = prev !== undefined ? prev + gapPrev : margin;
  const high = next !== undefined ? next - gapNext : length - margin;
  if (!(high >= low)) return [...positions];
  let snapped: number;
  if (stepMm > 0) {
    const raw = Math.round(targetMm / stepMm) * stepMm;
    const minStep = Math.ceil((low - 1e-9) / stepMm) * stepMm;
    const maxStep = Math.floor((high + 1e-9) / stepMm) * stepMm;
    snapped = minStep <= maxStep ? clamp(raw, minStep, maxStep) : clamp(raw, low, high);
    snapped = Math.round(snapped * 1e4) / 1e4;
  } else {
    snapped = clamp(Math.round(targetMm * 10) / 10, low, high);
  }
  const result = [...positions];
  result[index] = Object.is(snapped, -0) ? 0 : snapped;
  return result;
}

/** How far the side of a joint's V lies off its apex along the axis: half the clearance off the V's ray (as jointSides). */
function flexiVShift(swing: number, clearance: number) {
  return clearance / 2 / Math.cos(swing / 2);
}

/**
 * How far apart two neighbouring joints must be, so that neither one's socket nor knuckle reaches into the other's cut,
 * and the two V cuts do not meet anywhere across the body: each opens by tan(swing / 2) over the whole width there, so
 * on a wide body V cuts that crossed left the link between them without its sides (Antigravity round 30, 7).
 */
export function flexiMinimumSpacing(previous: Pick<FlexiJointPlan, "v" | "ring" | "swing" | "halfWidth">, next: Pick<FlexiJointPlan, "v" | "ring" | "swing" | "halfWidth">, clearance: number) {
  const lean = Math.tan(Math.max(previous.swing, next.swing) / 2);
  const side = Math.abs(next.v - previous.v);
  // The link between them is narrowest at the body's edges: the gap there is both V sides' lean from their own apex.
  const edges = [Math.min(previous.v - previous.halfWidth, next.v - next.halfWidth), Math.max(previous.v + previous.halfWidth, next.v + next.halfWidth)];
  const vOpen = Math.max(
    ...edges.map((y) => Math.abs(y - previous.v) * Math.tan(previous.swing / 2) + Math.abs(y - next.v) * Math.tan(next.swing / 2)),
  );
  return Math.max(
    previous.ring + next.ring + 2 * clearance + 0.5,
    next.ring + 2 * clearance + 0.5 + (side + next.ring) * lean,
    previous.ring + 2 * clearance + 0.5 + (side + previous.ring) * lean,
    flexiVShift(previous.swing, clearance) + flexiVShift(next.swing, clearance) + 0.5 + vOpen,
  );
}

export type FlexiError =
  | { code: "notClosed" | "kernel"; message?: string }
  | { code: "tooShort"; joint?: number }
  | { code: "tooThin" | "tooFlat" | "tooClose" | "empty"; joint: number; value?: number }
  | { code: "foldTooThin"; joint: number; value: number; need: number }
  | { code: "anyTooFlat"; joint: number; value: number; need: number }
  | { code: "foldTwoParts"; joint: number }
  | { code: "lineInvalid"; issue: FlexiLineIssue };

type Frame = { along: [number, number, number]; side: [number, number, number] };

/**
 * The joint frame, right-handed so nothing is mirrored: along the axis, to the side, and up (the scene's y). Along x the
 * side is -z, along z it is x.
 */
function frameFor(axis: FlexiAxis): Frame {
  return axis === "x" ? { along: [1, 0, 0], side: [0, 0, -1] } : { along: [0, 0, 1], side: [1, 0, 0] };
}

/** World to joint frame: the frame's axes as rows (column-major). */
function toFrame({ along, side }: Frame): Mat4 {
  return [along[0], side[0], 0, 0, along[1], side[1], 1, 0, along[2], side[2], 0, 0, 0, 0, 0, 1];
}

/** Joint frame to world: the frame's axes as columns. */
function toWorld({ along, side }: Frame): Mat4 {
  return [along[0], along[1], along[2], 0, side[0], side[1], side[2], 0, 0, 1, 0, 0, 0, 0, 0, 1];
}

/** (u, v, w) to (v, w, u): the axis up, so `slice` cuts across it. */
const ALONG_UP: Mat4 = [0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1];

type Rect = { min: readonly [number, number] | number[]; max: readonly [number, number] | number[] };

/**
 * Where a joint goes in the body's cross-section at `u` (in v and w): in its largest piece, at the middle of the width
 * that piece has halfway up, and from its foot to its top there, and into how many parts the cut goes. Null where the
 * plane misses the body.
 */
function jointSite(runtime: ManifoldToplevel, alongUp: ManifoldSolid, u: number, created: { delete?: () => void }[]) {
  const section = alongUp.slice(u);
  created.push(section);
  const pieces = section.decompose();
  created.push(...pieces);
  const piece = pieces.reduce<(typeof pieces)[number] | null>((best, candidate) => (!best || candidate.area() > best.area() ? candidate : best), null);
  if (!piece || piece.area() <= 1e-6) return null;
  const bounds = piece.bounds() as Rect;
  const rect = (x0: number, y0: number, x1: number, y1: number) => runtime.CrossSection.ofPolygons([[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]);
  const middle = (bounds.min[1] + bounds.max[1]) / 2;
  const band = rect(bounds.min[0] - 1, middle - 0.05, bounds.max[0] + 1, middle + 0.05);
  created.push(band);
  const across = piece.intersect(band);
  created.push(across);
  const spans = across.decompose();
  created.push(...spans);
  const widest = spans.reduce<{ from: number; to: number } | null>((best, span) => {
    const box = span.bounds() as Rect;
    return !best || box.max[0] - box.min[0] > best.to - best.from ? { from: box.min[0], to: box.max[0] } : best;
  }, null);
  if (!widest) return null;
  const v = (widest.from + widest.to) / 2;
  const post = rect(v - 0.05, bounds.min[1] - 1, v + 0.05, bounds.max[1] + 1);
  created.push(post);
  const upright = piece.intersect(post);
  created.push(upright);
  const column = upright.bounds() as Rect;
  if (!(column.max[1] > column.min[1])) return null;
  // How many separate parts the cut goes through (crumbs of a mesh left out).
  const parts = pieces.filter((candidate) => candidate.area() > 0.5).length;
  return { v, halfWidth: (widest.to - widest.from) / 2, bottom: column.min[1], top: column.max[1], parts };
}

/**
 * The joints for a body in the joint frame, sized to its cross-section at each cut and checked that the socket's ring
 * lies in the body there; or why they do not fit (joints counted from 1).
 */
function planJoints(
  runtime: ManifoldToplevel,
  body: ManifoldSolid,
  positions: readonly number[],
  options: FlexiOptions,
  minU: number,
  maxU: number,
  low: number,
  high: number,
  far: number,
  created: { delete?: () => void }[],
): FlexiJointPlan[] | FlexiError {
  const alongUp = body.transform(ALONG_UP);
  created.push(alongUp);
  const plans: FlexiJointPlan[] = [];
  for (const [index, u] of positions.entries()) {
    const previous = plans[plans.length - 1];
    if (previous && u - previous.u <= 1e-9) {
      return { code: "tooClose", joint: index + 1, value: flexiMinimumSpacing(previous, previous, options.clearance) };
    }
    const site = jointSite(runtime, alongUp, u, created);
    if (!site) return { code: "tooThin", joint: index + 1, value: 0 };
    // The cut goes through two parts lying side by side (a U, a ring, a hook beside the stem): the joint would hold only
    // one of them, the other would come apart there with no joint (as planFolds).
    if (site.parts > 1) return { code: "foldTwoParts", joint: index + 1 };
    const height = site.top - site.bottom;
    const fits = flexiKnuckleForHalfWidth(site.halfWidth, options.clearance);
    let knuckle = Math.min(options.size !== undefined ? options.size / 2 : AUTO_KNUCKLE, fits);
    if (knuckle < MIN_KNUCKLE) return { code: "tooThin", joint: index + 1, value: 2 * site.halfWidth };
    let plan: FlexiJointPlan | null = null;
    let splitLink0 = false;
    // The largest joint that fits but for a link it would cut apart: taken where no smaller one keeps that link whole.
    let largest: FlexiJointPlan | null = null;
    while (knuckle >= MIN_KNUCKLE) {
      const { bulge, foot } = flexiKnuckleProfile(knuckle, height);
      if (bulge < MIN_BULGE) return { code: "tooFlat", joint: index + 1, value: height };
      const ring = flexiRingRadius(knuckle, options.clearance);
      // The ring round the socket must lie in the body all round, or the socket breaks open at the side.
      // Each is listed as it is made, so a failure in the next step leaves none behind.
      const disc = runtime.CrossSection.circle(ring, 48);
      created.push(disc);
      const column = disc.extrude(height - 2 * KNUCKLE_FOOT);
      created.push(column);
      const probe = column.translate([u, site.v, site.bottom + KNUCKLE_FOOT]);
      created.push(probe);
      const inside = body.intersect(probe);
      created.push(inside);
      const neck = flexiNeck(knuckle, foot, options.clearance, options.swing);
      if (inside.volume() >= 0.97 * probe.volume() && neck) {
        const candidate: FlexiJointPlan = { u, v: site.v, bottom: site.bottom, top: site.top, knuckle, foot, bulge, ring, neck: neck.neck, opening: neck.opening, swing: neck.swing, halfWidth: site.halfWidth };
        // Verify the actual cut keeps the link before it in one piece: if the socket's clearance circle slices past the
        // start of the body, or past the near side of a leg that stands across (an L), and disconnects the neck from the
        // side wings, try a smaller knuckle. Negative-volume shells are internal cavities inside the link, not
        // disconnected solid pieces.
        const behind = plans[plans.length - 1];
        let near = body;
        if (behind) {
          near = body.trimByPlane([1, 0, 0], behind.u);
          created.push(near);
        }
        const sideA = jointSideA(runtime, candidate, options.clearance, low, high, far, created);
        const link = near.intersect(sideA);
        created.push(link);
        const pieces = link.decompose();
        created.push(...pieces);
        const bodies = pieces.filter((piece) => piece.volume() > 0);
        if (bodies.length > 1) {
          const beforeCut = near.trimByPlane([-1, 0, 0], -(candidate.u + candidate.knuckle));
          created.push(beforeCut);
          const baseParts = beforeCut.decompose();
          created.push(...baseParts);
          const baseBodies = baseParts.filter((piece) => piece.volume() > 0).length;
          if (bodies.length > baseBodies) {
            if (behind) largest ??= { ...candidate, apart: true };
            else splitLink0 = true;
            knuckle *= 0.85;
            continue;
          }
        }
        plan = candidate;
        break;
      }
      knuckle *= 0.85;
    }
    plan ??= largest;
    if (!plan) {
      const minRing = flexiRingRadius(MIN_KNUCKLE, options.clearance);
      if (splitLink0 || u - minRing < minU || u + minRing > maxU) return { code: "tooShort", joint: index + 1 };
      return { code: "tooThin", joint: index + 1, value: 2 * site.halfWidth };
    }
    if (previous && plan.u - previous.u < flexiMinimumSpacing(previous, plan, options.clearance)) {
      return { code: "tooClose", joint: index + 1, value: flexiMinimumSpacing(previous, plan, options.clearance) };
    }
    plans.push(plan);
  }
  return plans;
}

/** A polygon in the (u, v) plane stood up from `low` to `high`. */
function prism(runtime: ManifoldToplevel, polygon: [number, number][], low: number, high: number, created: { delete?: () => void }[]) {
  const section = runtime.CrossSection.ofPolygons([polygon]);
  created.push(section);
  const raised = section.extrude(high - low);
  created.push(raised);
  const solid = raised.translate([0, 0, low]);
  created.push(solid);
  return solid;
}

/** The knuckle's column, `grow` wider all round (the socket), from `low` to `high`; its cones where the body is at the joint. */
function knuckleColumn(runtime: ManifoldToplevel, plan: FlexiJointPlan, grow: number, low: number, high: number, created: { delete?: () => void }[]) {
  const base = plan.bottom + KNUCKLE_FOOT;
  const crown = plan.top - KNUCKLE_FOOT;
  const outline: [number, number][] = [
    [0, low],
    [plan.foot + grow, low],
    [plan.foot + grow, base],
    [plan.knuckle + grow, base + plan.bulge],
    [plan.knuckle + grow, crown - plan.bulge],
    [plan.foot + grow, crown],
    [plan.foot + grow, high],
    [0, high],
  ];
  const points = outline.filter((point, index) => index === 0 || Math.abs(point[0] - outline[index - 1][0]) > 1e-9 || Math.abs(point[1] - outline[index - 1][1]) > 1e-9);
  const segments = clamp(Math.ceil((2 * Math.PI * (plan.knuckle + grow)) / 0.5), 32, 128);
  const section = runtime.CrossSection.ofPolygons([points]);
  created.push(section);
  const turned = section.revolve(segments);
  created.push(turned);
  const solid = turned.translate([plan.u, plan.v, 0]);
  created.push(solid);
  return solid;
}

/** The A side of a joint (towards -u): its side of the V beyond the socket's ring, the knuckle and the neck. */
function jointSideA(runtime: ManifoldToplevel, plan: FlexiJointPlan, clearance: number, low: number, high: number, far: number, created: { delete?: () => void }[]) {
  const track = <T extends { delete?: () => void }>(value: T) => {
    created.push(value);
    return value;
  };
  const half = Math.PI / 2 - plan.swing / 2;
  // Each side's edges lie half the clearance off the V's rays, so the apex moves along the axis.
  const shift = clearance / 2 / Math.sin(half);
  const ray = (from: [number, number], angle: number, length: number): [number, number] => [from[0] + length * Math.cos(angle), from[1] + length * Math.sin(angle)];
  const sector = (apex: [number, number], middle: number, spread: number, length: number) => prism(runtime, [apex, ray(apex, middle - spread, length), ray(apex, middle, length), ray(apex, middle + spread, length)], low, high, created);

  const sideA = sector([plan.u - shift, plan.v], Math.PI, half, far);
  const clear = track(runtime.CrossSection.circle(plan.ring + clearance, 96));
  const clearRaised = track(clear.extrude(high - low));
  const clearColumn = track(clearRaised.translate([plan.u, plan.v, low]));
  const outerA = track(sideA.subtract(clearColumn));
  const knuckle = knuckleColumn(runtime, plan, 0, low, high, created);
  const reach = plan.ring + clearance + 0.5;
  const neck = prism(runtime, [[plan.u - reach, plan.v - plan.neck], [plan.u, plan.v - plan.neck], [plan.u, plan.v + plan.neck], [plan.u - reach, plan.v + plan.neck]], low, high, created);
  return track(runtime.Manifold.union([outerA, knuckle, neck]));
}

/**
 * The two sides of a joint: what the link before it (A, towards -u) and the link after it (B) may have there. A has its
 * side of the V beyond the socket's ring, the knuckle and the neck; B its side of the V, the ring round the socket open
 * towards the neck, without the socket. The two never come nearer than the clearance, also turned by the swing.
 */
function jointSides(runtime: ManifoldToplevel, plan: FlexiJointPlan, clearance: number, low: number, high: number, far: number, created: { delete?: () => void }[]) {
  // Listed as it is made (as in foldSides), so a failure in a later step leaves none behind.
  const track = <T extends { delete?: () => void }>(value: T) => {
    created.push(value);
    return value;
  };
  const half = Math.PI / 2 - plan.swing / 2;
  const shift = clearance / 2 / Math.sin(half);
  const ray = (from: [number, number], angle: number, length: number): [number, number] => [from[0] + length * Math.cos(angle), from[1] + length * Math.sin(angle)];
  const sector = (apex: [number, number], middle: number, spread: number, length: number) => prism(runtime, [apex, ray(apex, middle - spread, length), ray(apex, middle, length), ray(apex, middle + spread, length)], low, high, created);
  const pivot: [number, number] = [plan.u, plan.v];

  const a = jointSideA(runtime, plan, clearance, low, high, far, created);

  const sideB = sector([plan.u + shift, plan.v], 0, half, far);
  const disc = track(runtime.CrossSection.circle(plan.ring, 96));
  const ringRaised = track(disc.extrude(high - low));
  const ringColumn = track(ringRaised.translate([plan.u, plan.v, low]));
  const opening = sector(pivot, Math.PI, plan.opening, 2 * plan.ring + 2);
  const ring = track(ringColumn.subtract(opening));
  const socket = knuckleColumn(runtime, plan, coneGap(clearance), low, high, created);
  const joined = track(runtime.Manifold.union([sideB, ring]));
  const b = track(joined.subtract(socket));
  return { a, b };
}

/** One folding hinge as it is built. */
export type FlexiFoldPlan = {
  /** Where along the axis (u) the hinge's axis lies and at what height (w); the knuckles' radius. */
  u: number;
  w: number;
  bottom: number;
  top: number;
  radius: number;
  /** The cone on a knuckle: its radius where it leaves the knuckle and at its tip, and how far it reaches into the next. */
  pin: number;
  tip: number;
  reach: number;
  /** Where the knuckles meet along the hinge (v), from one side of the body to the other; the knuckles before the first, between every second pair and after the last belong to the link before the cut. */
  bounds: number[];
  /** How far the links fold up and down (radians). */
  swing: number;
};

/** The flat foot and top a folding knuckle keeps where it meets the plate and the body's top, as a share of the body's height. */
const FOLD_RADIUS = 0.55;
/** The wall round a cone's socket, and its tip at least, in mm. */
const FOLD_WALL = 0.5;
const MIN_FOLD_PIN = 0.6;
/** The cone's radius at most, in mm: grown with the height it made the knuckles so wide that a tall body found no room (Discussion #1144). */
const MAX_FOLD_PIN = 2.5;
/** How many knuckles a hinge has at most (always an odd number, so the link before the cut holds the other at both ends). */
const MAX_FOLD_KNUCKLES = 5;

/** The measures of a folding hinge in a body `height` high: the knuckles' radius, and the cone's radius, tip and reach. Null when it is too low. */
export function flexiFoldProfile(height: number, clearance: number) {
  const radius = FOLD_RADIUS * height;
  const pin = Math.min(0.6 * radius, height / 2 - FOLD_WALL - coneGap(clearance), MAX_FOLD_PIN);
  if (height < MIN_FOLD_HEIGHT || pin < MIN_FOLD_PIN) return null;
  const tip = Math.max(0.2, 0.3 * pin);
  return { radius, pin, tip, reach: pin - tip };
}

/** How wide a knuckle must be at least: room for a socket from either side and a wall between them. */
export function flexiFoldKnuckleWidth(reach: number, clearance: number) {
  return Math.max(3, 2 * (reach + coneGap(clearance)) + 1.6);
}

/** The cone's radius for which it reaches `reach` into the next knuckle (the inverse of flexiFoldProfile's tip and reach). */
function foldPinForReach(reach: number) {
  return reach >= 0.7 * (0.2 / 0.3) ? reach / 0.7 : reach + 0.2;
}

/**
 * The hinge for a body `width` wide where it goes: the profile as the height makes it when three knuckles of that size fit
 * across, otherwise with the cones made smaller until they do (Discussion #2283: a stem 18 mm wide and 8 mm high was
 * refused, though a smaller cone fits). Null when not even the smallest cone leaves room for three knuckles.
 */
export function flexiFoldFit(profile: NonNullable<ReturnType<typeof flexiFoldProfile>>, width: number, clearance: number) {
  const knuckle = (width - 1.2) / 3 - 1e-6;
  if (knuckle < flexiFoldKnuckleWidth(profile.reach, clearance) - 1e-9) {
    const reach = (knuckle - 1.6) / 2 - coneGap(clearance);
    const pin = Math.min(profile.pin, foldPinForReach(reach));
    if (knuckle < 3 || pin < MIN_FOLD_PIN - 1e-9) return null;
    const tip = Math.max(0.2, 0.3 * pin);
    return { ...profile, pin, tip, reach: pin - tip };
  }
  return profile;
}

/** How wide a body must be at least for a folding hinge: three knuckles with the smallest cone. */
export function flexiFoldMinimumWidth(clearance: number) {
  return 3 * flexiFoldKnuckleWidth(MIN_FOLD_PIN - Math.max(0.2, 0.3 * MIN_FOLD_PIN), clearance) + 1.2;
}

/** Where the knuckles of a hinge meet, the body `from` to `to` wide there: an odd number of them, as many as fit up to five. */
export function flexiFoldBounds(from: number, to: number, knuckleWidth: number) {
  const span = to - from - 1.2;
  let count = Math.min(MAX_FOLD_KNUCKLES, Math.floor(span / knuckleWidth));
  if (count % 2 === 0) count -= 1;
  if (count < 3) return null;
  const width = span / count;
  return Array.from({ length: count - 1 }, (_, index) => from + 0.6 + width * (index + 1));
}

/** How far apart two folding hinges must be, so that neither one's knuckles nor V reaches into the other's cut. */
function flexiFoldSpacing(previous: FlexiFoldPlan, next: FlexiFoldPlan, clearance: number) {
  const lean = Math.max(previous.top - previous.bottom, next.top - next.bottom) * Math.tan(Math.max(previous.swing, next.swing) / 2);
  return previous.radius + next.radius + 2 * clearance + 0.5 + lean;
}

/**
 * The folding hinges for a body in the joint frame: each sized to the body's height at its cut, with its knuckles across
 * the width the body has there (the narrowest of where the knuckles reach to either side); or why they do not fit.
 */
function planFolds(runtime: ManifoldToplevel, body: ManifoldSolid, positions: readonly number[], options: FlexiOptions, created: { delete?: () => void }[]): FlexiFoldPlan[] | FlexiError {
  const alongUp = body.transform(ALONG_UP);
  created.push(alongUp);
  const plans: FlexiFoldPlan[] = [];
  for (const [index, u] of positions.entries()) {
    const previous = plans[plans.length - 1];
    if (previous && u - previous.u <= 1e-9) {
      return { code: "tooClose", joint: index + 1, value: flexiFoldSpacing(previous, previous, options.clearance) };
    }
    const site = jointSite(runtime, alongUp, u, created);
    if (!site) return { code: "tooThin", joint: index + 1, value: 0 };
    // The cut goes through two parts lying side by side (a hook beside the stem): the hinge would hold only one of them,
    // the other would come loose.
    if (site.parts > 1) return { code: "foldTwoParts", joint: index + 1 };
    const height = site.top - site.bottom;
    const tall = flexiFoldProfile(height, options.clearance);
    if (!tall) return { code: "tooFlat", joint: index + 1, value: height };
    let from = site.v - site.halfWidth;
    let to = site.v + site.halfWidth;
    for (const offset of [-tall.radius - options.clearance, tall.radius + options.clearance]) {
      const beside = jointSite(runtime, alongUp, u + offset, created);
      // The knuckles reach past the body's end.
      if (!beside) return { code: "tooShort", joint: index + 1 };
      from = Math.max(from, beside.v - beside.halfWidth);
      to = Math.min(to, beside.v + beside.halfWidth);
    }
    // In front of the cut the knuckles reach into one part of the body and behind it into another lying beside it (a hook
    // beside the stem): a hinge cannot cross from the one into the other.
    if (to <= from) return { code: "foldTwoParts", joint: index + 1 };
    const profile = flexiFoldFit(tall, to - from, options.clearance);
    const bounds = profile ? flexiFoldBounds(from, to, flexiFoldKnuckleWidth(profile.reach, options.clearance)) : null;
    if (!profile || !bounds) return { code: "foldTooThin", joint: index + 1, value: to - from, need: flexiFoldMinimumWidth(options.clearance) };
    const plan: FlexiFoldPlan = { u, w: (site.bottom + site.top) / 2, bottom: site.bottom, top: site.top, ...profile, bounds, swing: (options.swing * Math.PI) / 180 };
    if (previous && plan.u - previous.u < flexiFoldSpacing(previous, plan, options.clearance)) {
      return { code: "tooClose", joint: index + 1, value: flexiFoldSpacing(previous, plan, options.clearance) };
    }
    plans.push(plan);
  }
  return plans;
}

/** (u, w, along) to (u, v, w), the third axis pointing to -v, so a section in the side view is stood up across the body. */
const SIDE_VIEW: Mat4 = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1];

/**
 * The two sides of a folding hinge, as jointSides makes them for one that swings: the link before the cut (A) has its side
 * of the V, its knuckles and the cones on them; the link after it (B) its side of the V and its knuckles with the cones'
 * sockets. Round the other link's knuckles each keeps the clearance, also folded by the swing either way.
 */
function foldSides(runtime: ManifoldToplevel, plan: FlexiFoldPlan, clearance: number, low: number, high: number, far: number, created: { delete?: () => void }[]) {
  const track = <T extends { delete?: () => void }>(value: T) => {
    created.push(value);
    return value;
  };
  /** A section of the side view (u, w) stood across the body from v0 to v1. */
  const across = (polygon: [number, number][], v0: number, v1: number) => {
    const section = track(runtime.CrossSection.ofPolygons([polygon]));
    return track(track(track(section.extrude(v1 - v0)).transform(SIDE_VIEW)).translate([0, v1, 0]));
  };
  /** A round rod along v about the hinge's axis, `r0` wide at v0 and `r1` at v1. */
  const rod = (v0: number, v1: number, r0: number, r1: number) => {
    const segments = clamp(Math.ceil((2 * Math.PI * Math.max(r0, r1)) / 0.4), 32, 96);
    const [lowV, highV, lowR, highR] = v0 <= v1 ? [v0, v1, r0, r1] : [v1, v0, r1, r0];
    return track(track(track(runtime.Manifold.cylinder(highV - lowV, highR, lowR, segments)).transform(SIDE_VIEW)).translate([plan.u, highV, plan.w]));
  };
  const half = Math.PI / 2 - plan.swing / 2;
  const shift = clearance / 2 / Math.sin(half);
  const ray = (from: [number, number], angle: number): [number, number] => [from[0] + far * Math.cos(angle), from[1] + far * Math.sin(angle)];
  const wedge = (apex: [number, number], middle: number) => across([apex, ray(apex, middle - half), ray(apex, middle), ray(apex, middle + half)], -far, far);
  const sideA = wedge([plan.u - shift, plan.w], Math.PI);
  const sideB = wedge([plan.u + shift, plan.w], 0);
  const clear = rod(-far, far, plan.radius + clearance, plan.radius + clearance);
  const box = (v0: number, v1: number) => across([[plan.u - far, low], [plan.u + far, low], [plan.u + far, high], [plan.u - far, high]], v0, v1);

  const edges = [-far, ...plan.bounds, far];
  const knucklesA: ManifoldSolid[] = [];
  const knucklesB: ManifoldSolid[] = [];
  const pins: ManifoldSolid[] = [];
  const sockets: ManifoldSolid[] = [];
  const gap = coneGap(clearance);
  for (let index = 0; index + 1 < edges.length; index += 1) {
    const v0 = index === 0 ? edges[index] : edges[index] + clearance / 2;
    const v1 = index + 2 === edges.length ? edges[index + 1] : edges[index + 1] - clearance / 2;
    const ownSide = index % 2 === 0 ? sideA : sideB;
    const knuckle = track(track(runtime.Manifold.union([ownSide, rod(v0, v1, plan.radius, plan.radius)])).intersect(box(v0, v1)));
    (index % 2 === 0 ? knucklesA : knucklesB).push(knuckle);
  }
  // At every meeting the A knuckle's cone crosses the gap and reaches into the B knuckle, which has its socket.
  plan.bounds.forEach((bound, index) => {
    const direction = index % 2 === 0 ? 1 : -1;
    const faceA = bound - (direction * clearance) / 2;
    const faceB = bound + (direction * clearance) / 2;
    pins.push(rod(faceA - direction * 0.05, faceB, plan.pin, plan.pin), rod(faceB, faceB + direction * plan.reach, plan.pin, plan.tip));
    // As much wider where it starts before the face, so that its cone keeps its distance from the pin's.
    sockets.push(rod(faceB - direction * 0.05, faceB + direction * (plan.reach + gap), plan.pin + gap + 0.05, plan.tip));
  });
  const outerA = track(sideA.subtract(clear));
  const outerB = track(sideB.subtract(clear));
  const a = track(runtime.Manifold.union([outerA, ...knucklesA, ...pins]));
  const joinedB = track(runtime.Manifold.union([outerB, ...knucklesB]));
  const b = track(joinedB.subtract(track(runtime.Manifold.union(sockets))));
  return { a, b };
}

export type FlexiAnyPlan = {
  /** Where along the axis (u) and to the side (v) the joint stands, and the body's bottom and top there (w). */
  u: number;
  v: number;
  bottom: number;
  top: number;
  /** Scale factor k (0.75..1.8) and derived ring/ball measures, in mm. */
  scale: number;
  rt: number;
  bar: number;
  Rc: number;
  Rb: number;
  /** Pivot height above the body's bottom at the joint, in mm. */
  c: number;
  /** Maximum bend angle in all directions (radians). */
  swing: number;
  /** Half the body's width across the cut, from v. */
  halfWidth: number;
};

/** Dimensions of an all-direction ball-and-ring joint at scale `scale` (0.75..1.8), clearance (mm) and swing (degrees). */
export function flexiAnyProfile(scale: number, clearance: number, swingDegrees: number) {
  const swing = (swingDegrees * Math.PI) / 180;
  const rt = ANY_TUBE * scale;
  const bar = ANY_BAR * scale;
  const Rc = bar + clearance + ANY_SAG_GAP + rt;
  const reach = Rc * Math.sin(swing) + rt + clearance;
  const Rb = reach + ANY_WALL * scale;
  const c = Rc + rt * (1 - ANY_FLAT);
  return { scale, rt, bar, Rc, Rb, c, swing, minHeight: c + Rc + rt, minWidth: 2 * Rb };
}

/** Scale factor k whose ball diameter (2 * Rb) equals `diameter` at the given clearance and swing (degrees). */
export function flexiAnyScaleForDiameter(diameter: number, clearance: number, swingDegrees: number) {
  const sinA = Math.sin((swingDegrees * Math.PI) / 180);
  const coeff = (ANY_BAR + ANY_TUBE) * sinA + ANY_TUBE + ANY_WALL;
  const offset = (clearance + ANY_SAG_GAP) * sinA + clearance;
  return (diameter / 2 - offset) / coeff;
}

/** Largest scale factor k whose minimum height (c + Rc + rt) fits in `height` at the given clearance. */
export function flexiAnyScaleForHeight(height: number, clearance: number) {
  const coeff = 2 * (ANY_BAR + ANY_TUBE) + (2 - ANY_FLAT) * ANY_TUBE;
  const offset = 2 * (clearance + ANY_SAG_GAP);
  return (height - offset) / coeff;
}

/** Allowed ball diameter range (min, automatic ceiling, max) in mm for an all-direction joint. */
export function flexiAnySizeRange(clearance: number, swingDegrees: number) {
  return {
    min: flexiAnyProfile(MIN_ANY_SCALE, clearance, swingDegrees).minWidth,
    auto: flexiAnyProfile(AUTO_ANY_SCALE, clearance, swingDegrees).minWidth,
    max: flexiAnyProfile(MAX_ANY_SCALE, clearance, swingDegrees).minWidth,
  };
}

/**
 * Minimum distance between two neighbouring all-direction joints: room for the left ball cutout and right ring channel
 * with solid wall between them, and so the two open cones never meet at the body's edges.
 */
export function flexiAnyMinimumSpacing(
  previous: Pick<FlexiAnyPlan, "v" | "bottom" | "top" | "Rb" | "Rc" | "rt" | "c" | "swing" | "halfWidth">,
  next: Pick<FlexiAnyPlan, "v" | "bottom" | "top" | "Rb" | "Rc" | "rt" | "c" | "swing" | "halfWidth">,
  clearance: number,
) {
  const ballGap = previous.Rb + next.Rc + next.rt + 2 * clearance + 1.2;
  const vEdges = [Math.min(previous.v - previous.halfWidth, next.v - next.halfWidth), Math.max(previous.v + previous.halfWidth, next.v + next.halfWidth)];
  const wEdges = [Math.min(previous.bottom, next.bottom), Math.max(previous.top, next.top)];
  const prevW = previous.bottom + previous.c;
  const nextW = next.bottom + next.c;
  let vOpen = 0;
  for (const y of vEdges) {
    for (const z of wEdges) {
      const open = Math.hypot(y - previous.v, z - prevW) * Math.tan(previous.swing / 2)
        + Math.hypot(y - next.v, z - nextW) * Math.tan(next.swing / 2);
      if (open > vOpen) vOpen = open;
    }
  }
  return Math.max(ballGap, flexiVShift(previous.swing, clearance) + flexiVShift(next.swing, clearance) + 0.5 + vOpen);
}

/**
 * Plans all-direction ball-and-ring joints along `positions`, sizing each to the body's height and width at its cut and
 * checking that the ball lies inside the body there; or returns the failing joint and reason.
 */
function planAnyJoints(
  runtime: ManifoldToplevel,
  body: ManifoldSolid,
  positions: readonly number[],
  options: FlexiOptions,
  boundsMinU: number,
  boundsMaxU: number,
  created: { delete?: () => void }[],
): FlexiAnyPlan[] | FlexiError {
  const track = <T extends { delete?: () => void }>(value: T) => {
    created.push(value);
    return value;
  };
  const alongUp = track(body.transform(ALONG_UP));
  const minProfile = flexiAnyProfile(MIN_ANY_SCALE, options.clearance, options.swing);
  const plans: FlexiAnyPlan[] = [];
  for (const [index, u] of positions.entries()) {
    const previous = plans[plans.length - 1];
    if (previous && u - previous.u <= 1e-9) {
      return { code: "tooClose", joint: index + 1, value: flexiAnyMinimumSpacing(previous, previous, options.clearance) };
    }
    const site = jointSite(runtime, alongUp, u, created);
    if (!site) return { code: "tooThin", joint: index + 1, value: 0 };
    if (site.parts > 1) return { code: "foldTwoParts", joint: index + 1 };
    const height = site.top - site.bottom;
    if (height < minProfile.minHeight - 1e-6) {
      return { code: "anyTooFlat", joint: index + 1, value: height, need: minProfile.minHeight };
    }
    if (2 * site.halfWidth < minProfile.minWidth - 1e-6) {
      return { code: "tooThin", joint: index + 1, value: 2 * site.halfWidth };
    }
    const byHeight = flexiAnyScaleForHeight(height, options.clearance);
    const byWidth = flexiAnyScaleForDiameter(2 * site.halfWidth, options.clearance, options.swing);
    const requested = options.size !== undefined
      ? clamp(flexiAnyScaleForDiameter(options.size, options.clearance, options.swing), MIN_ANY_SCALE, MAX_ANY_SCALE)
      : AUTO_ANY_SCALE;
    let scale = Math.min(requested, byHeight, byWidth);
    if (scale < MIN_ANY_SCALE - 1e-6) {
      if (byHeight < byWidth) return { code: "anyTooFlat", joint: index + 1, value: height, need: minProfile.minHeight };
      return { code: "tooThin", joint: index + 1, value: 2 * site.halfWidth };
    }
    scale = Math.max(MIN_ANY_SCALE, scale);
    const leftNeed = (profile: ReturnType<typeof flexiAnyProfile>) => Math.max(profile.Rb, profile.Rc + profile.rt + options.clearance);
    const rightNeed = (profile: ReturnType<typeof flexiAnyProfile>) => profile.Rb + options.clearance + profile.rt;
    let plan: FlexiAnyPlan | null = null;
    for (;;) {
      const profile = flexiAnyProfile(scale, options.clearance, options.swing);
      if (u - leftNeed(profile) >= boundsMinU - 1e-6 && u + rightNeed(profile) <= boundsMaxU + 1e-6) {
        const sphere = track(runtime.Manifold.sphere(profile.Rb, 32));
        const placed = track(sphere.translate([u, site.v, site.bottom + profile.c]));
        const trimBot = track(placed.trimByPlane([0, 0, 1], site.bottom));
        const probe = track(trimBot.trimByPlane([0, 0, -1], -site.top));
        const inside = track(body.intersect(probe));
        if (probe.volume() > 1e-6 && inside.volume() >= 0.97 * probe.volume()) {
          // Verify the ring's stub anchors into solid material behind clearBall (Rb + clearance) so Link B stays whole.
          const anchorCyl = track(runtime.Manifold.cylinder(profile.rt, profile.rt, profile.rt, 16));
          const anchor = track(track(anchorCyl.rotate([0, 90, 0])).translate([u + profile.Rb + options.clearance, site.v, site.bottom + profile.c]));
          const anchorInside = track(body.intersect(anchor));
          if (anchor.volume() > 1e-6 && anchorInside.volume() >= 0.9 * anchor.volume()) {
            plan = {
              u,
              v: site.v,
              bottom: site.bottom,
              top: site.top,
              scale: profile.scale,
              rt: profile.rt,
              bar: profile.bar,
              Rc: profile.Rc,
              Rb: profile.Rb,
              c: profile.c,
              swing: profile.swing,
              halfWidth: site.halfWidth,
            };
            break;
          }
        }
      }
      if (scale <= MIN_ANY_SCALE + 1e-6) break;
      const nextScale = scale * 0.85;
      scale = nextScale < MIN_ANY_SCALE ? MIN_ANY_SCALE : nextScale;
    }
    if (!plan) {
      if (u - leftNeed(minProfile) < boundsMinU - 1e-6 || u + rightNeed(minProfile) > boundsMaxU + 1e-6) {
        return { code: "tooShort", joint: index + 1 };
      }
      return { code: "tooThin", joint: index + 1, value: 2 * site.halfWidth };
    }
    if (previous && plan.u - previous.u < flexiAnyMinimumSpacing(previous, plan, options.clearance)) {
      return { code: "tooClose", joint: index + 1, value: flexiAnyMinimumSpacing(previous, plan, options.clearance) };
    }
    plans.push(plan);
  }
  return plans;
}

/**
 * The two sides of an all-direction joint (ported from the verified kernel probe):
 * - Side A (-u): outer cone + ball of radius Rb round pivot P, with the swept ring channel and stub cone carved out,
 *   leaving a solid crossbar inside the ball.
 * - Side B (+u): outer cone minus the cleared ball, plus an upright torus ring round P and a stub to its body.
 * Identical `(scale, swing)` joints share their origin-centred template and only translate to their pivot.
 */
function anySides(
  runtime: ManifoldToplevel,
  plan: FlexiAnyPlan,
  clearance: number,
  far: number,
  created: { delete?: () => void }[],
  templateCache: Map<string, { a: ManifoldSolid; b: ManifoldSolid }>,
) {
  const track = <T extends { delete?: () => void }>(value: T) => {
    created.push(value);
    return value;
  };
  const key = `${plan.scale.toFixed(6)}:${plan.swing.toFixed(6)}`;
  let template = templateCache.get(key);
  if (!template) {
    // Fine enough to keep the gap within a few hundredths, coarse enough for a long chain (about 13,000 triangles a joint).
    const N = 32;
    const { Rc, rt, Rb, swing: a } = plan;
    const swingDeg = (a * 180) / Math.PI;
    const alongU = (m: ManifoldSolid) => track(m.rotate([0, 90, 0]));
    const torus = (major: number, minor: number) => {
      const circle = track(runtime.CrossSection.circle(minor, 20));
      const shifted = track(circle.translate([major, 0]));
      const revolved = track(shifted.revolve(N));
      return track(revolved.rotate([90, 0, 0]));
    };
    const cone = (dir: 1 | -1) => {
      const r = far;
      const h = r * Math.tan(a / 2);
      const profile = track(runtime.CrossSection.ofPolygons([[[0, 0], [r, h], [r, far], [0, far]]]));
      const revolved = track(profile.revolve(N));
      return track(revolved.rotate([0, dir > 0 ? 90 : -90, 0]));
    };
    const shift = clearance / 2 / Math.cos(a / 2);
    const ring = torus(Rc, rt);
    const stubCyl = track(runtime.Manifold.cylinder(Rb + clearance + 2 * rt - Rc, rt, rt, 20));
    const stub = alongU(track(stubCyl.translate([0, 0, Rc])));

    const big = torus(Rc, rt + clearance);
    const grown: ManifoldSolid[] = [];
    for (let step = -4; step <= 4; step += 1) {
      const yaw = (swingDeg * step) / 4;
      for (const roll of [-ANY_ROLL, 0, ANY_ROLL]) {
        const rolled = roll === 0 ? big : track(big.rotate([roll, 0, 0]));
        grown.push(yaw === 0 ? rolled : track(rolled.rotate([0, 0, yaw])));
      }
    }
    const slotLen = Rb + clearance + 2;
    const slotCone = alongU(track(runtime.Manifold.cylinder(slotLen, rt + clearance, rt + clearance + slotLen * Math.tan(a), N)));
    const slotInner = track(runtime.Manifold.sphere(Rc * Math.cos(a) * 0.98, N));
    const slot = track(slotCone.subtract(slotInner));
    const channel = track(track(runtime.Manifold.union([...grown, slot])).simplify(ANY_SLIVER_TOLERANCE));

    const coneA = track(cone(-1).translate([-shift, 0, 0]));
    const ballA = track(runtime.Manifold.sphere(Rb, 48));
    const solidA = track(coneA.add(ballA));
    const localA = track(track(solidA.subtract(channel)).simplify(ANY_SLIVER_TOLERANCE));

    const coneB = track(cone(1).translate([shift, 0, 0]));
    const clearBall = track(runtime.Manifold.sphere(Rb + clearance, 48));
    const outerB = track(coneB.subtract(clearBall));
    const localB = track(runtime.Manifold.union([outerB, ring, stub]));

    template = { a: localA, b: localB };
    templateCache.set(key, template);
  }
  const offset: [number, number, number] = [plan.u, plan.v, plan.bottom + plan.c];
  return {
    a: track(template.a.translate(offset)),
    b: track(template.b.translate(offset)),
  };
}

export type FlexiResult = { links: ManifoldSolid[]; plans: FlexiJointPlan[]; folds: FlexiFoldPlan[]; anys: FlexiAnyPlan[] } | { error: FlexiError };

/**
 * How many joints a body `length` long and `width` wide gets when none are asked for: as many as leave links long enough
 * for the spacing two joints of the automatic size need (flexiMinimumSpacing, the body straight), and for their V cuts
 * across the whole width.
 */
export function automaticFlexiJoints(length: number, width: number, clearance = FLEXI_DEFAULTS.clearance, swing = FLEXI_DEFAULTS.swing) {
  const knuckle = Math.max(MIN_KNUCKLE, Math.min(AUTO_KNUCKLE, flexiKnuckleForHalfWidth(width / 2, clearance)));
  const ring = flexiRingRadius(knuckle, clearance);
  const radians = (swing * Math.PI) / 180;
  // Also as far apart as the two V cuts need across the whole width, or a wide body's links lose their sides.
  const joint = { v: 0, ring, swing: radians, halfWidth: width / 2 };
  const spacing = Math.max(2 * ring + 2 * clearance + 0.5 + 2 * ring * Math.tan(radians / 2), flexiMinimumSpacing(joint, joint, clearance));
  return clamp(Math.floor(length / spacing) - 1, 1, 15);
}

/** How many folding hinges a body `length` long gets when none are asked for: bands about 11 mm wide, as on a flexi keychain, and no closer than `height` allows. */
export function automaticFoldJoints(length: number, height?: number, clearance = FLEXI_DEFAULTS.clearance, swing = DEFAULT_FLEXI_FOLD) {
  const byBand = Math.round(length / 11) - 1;
  if (height === undefined || !(height > 0)) return clamp(byBand, 1, 15);
  const radians = (swing * Math.PI) / 180;
  const radius = FOLD_RADIUS * height;
  const spacing = 2 * radius + 2 * clearance + 0.5 + height * Math.tan(radians / 2);
  return clamp(Math.min(byBand, Math.floor((length - 1e-6) / spacing) - 1), 1, 15);
}

/** How many all-direction joints a body `length` long, `width` wide and `height` high gets when none are asked for. */
export function automaticAnyJoints(length: number, width: number, height?: number, clearance = FLEXI_DEFAULTS.clearance, swing = DEFAULT_FLEXI_ANY_SWING) {
  const byWidth = flexiAnyScaleForDiameter(width, clearance, swing);
  const byHeight = height !== undefined && height > 0 ? flexiAnyScaleForHeight(height, clearance) : AUTO_ANY_SCALE;
  const scale = clamp(Math.min(AUTO_ANY_SCALE, byWidth, byHeight), MIN_ANY_SCALE, AUTO_ANY_SCALE);
  const profile = flexiAnyProfile(scale, clearance, swing);
  const top = height !== undefined && height > 0 ? height : profile.minHeight;
  const sample = { v: 0, bottom: 0, top, halfWidth: width / 2, ...profile };
  const spacing = flexiAnyMinimumSpacing(sample, sample, clearance);
  return clamp(Math.floor((length - 1e-6) / spacing) - 1, 1, 15);
}

/**
 * Cuts a closed body (in the scene's coordinates) into links with a joint between each two, as `options` asks. The
 * links come back in the scene's coordinates, from the body's start along the axis to its end; the caller frees them.
 * Without a joint count, fewer joints are tried when the ones the size suggests lie too close.
 */
export function articulateSolid(runtime: ManifoldToplevel, body: ManifoldSolid, given: FlexiOptions): FlexiResult {
  const created: { delete?: () => void }[] = [];
  // The links are the caller's once they are handed back; until then a failure or a link that came out empty frees them.
  const links: ManifoldSolid[] = [];
  let handedOver = false;
  try {
    const box = body.boundingBox();
    const axis = given.axis ?? (box.max[0] - box.min[0] >= box.max[2] - box.min[2] ? "x" : "z");
    const options = { ...given, axis };
    const frame = frameFor(axis);
    const local = body.transform(toFrame(frame));
    created.push(local);
    const bounds = local.boundingBox();
    const length = bounds.max[0] - bounds.min[0];
    const width = bounds.max[1] - bounds.min[1];
    const height = bounds.max[2] - bounds.min[2];
    const low = bounds.min[2] - 1;
    const high = bounds.max[2] + 1;
    const far = 4 * Math.hypot(length, width, high - low) + 20;
    const bend: FlexiBend = options.bend ?? "side";
    const fold = bend === "fold";
    const any = bend === "any";
    if (fold && options.lines && options.lines.length > 0) {
      const lineResult = articulateLinesSolid(runtime, body, options, created);
      if ("error" in lineResult) return lineResult;
      links.push(...lineResult.links);
      handedOver = true;
      return { links, plans: [], folds: lineResult.folds, anys: [] };
    }
    const customPositions = options.positions && options.positions.length > 0 ? options.positions : null;
    let count = customPositions
      ? customPositions.length
      : (options.joints ?? (fold ? automaticFoldJoints(length) : any ? automaticAnyJoints(length, width, height, options.clearance, options.swing) : automaticFlexiJoints(length, width, options.clearance, options.swing)));
    let plans: FlexiJointPlan[] | FlexiFoldPlan[] | FlexiAnyPlan[] | FlexiError;
    // As many joints as suit the body but one of which cuts a link apart: fewer may all stand where none does.
    let apart: FlexiJointPlan[] | null = null;
    for (;;) {
      const positions = customPositions
        ? customPositions.map((offset) => bounds.min[0] + offset)
        : flexiJointPositions(bounds.min[0], bounds.max[0], count, options.start, options.end);
      const outOfBounds = positions.findIndex((u) => u <= bounds.min[0] + 1 || u >= bounds.max[0] - 1);
      if (outOfBounds >= 0) {
        return { error: customPositions ? { code: "tooShort", joint: outOfBounds + 1 } : { code: "tooShort" } };
      }
      if (!customPositions && positions.some((u, index) => index > 0 && u <= positions[index - 1])) {
        return { error: { code: "tooShort" } };
      }
      plans = fold
        ? planFolds(runtime, local, positions, options, created)
        : any
          ? planAnyJoints(runtime, local, positions, options, bounds.min[0], bounds.max[0], created)
          : planJoints(runtime, local, positions, options, bounds.min[0], bounds.max[0], low, high, far, created);
      const cutsApart = bend === "side" && !("code" in plans) && (plans as FlexiJointPlan[]).some((plan) => plan.apart);
      if (cutsApart) apart ??= plans as FlexiJointPlan[];
      if (customPositions || options.joints !== undefined || count <= 1) break;
      if (!cutsApart && (!("code" in plans) || (plans.code !== "tooClose" && !((fold || any) && plans.code === "tooShort") && !apart))) break;
      count -= 1;
    }
    if (apart && ("code" in plans || (plans as FlexiJointPlan[]).some((plan) => plan.apart))) plans = apart;
    if ("code" in plans) return { error: plans };

    const anyTemplates = new Map<string, { a: ManifoldSolid; b: ManifoldSolid }>();
    const sides = fold
      ? (plans as FlexiFoldPlan[]).map((plan) => foldSides(runtime, plan, options.clearance, low, high, far, created))
      : any
        ? (plans as FlexiAnyPlan[]).map((plan) => anySides(runtime, plan, options.clearance, far, created, anyTemplates))
        : (plans as FlexiJointPlan[]).map((plan) => jointSides(runtime, plan, options.clearance, low, high, far, created));
    for (let index = 0; index <= plans.length; index += 1) {
      const before = index > 0 ? sides[index - 1].b : null;
      const after = index < plans.length ? sides[index].a : null;
      let region = before ?? after;
      if (before && after) {
        region = before.intersect(after);
        created.push(region);
      }
      const link = local.intersect(region as ManifoldSolid);
      created.push(link);
      if (link.status() !== "NoError" || link.volume() <= 1e-3) return { error: { code: "empty", joint: index + 1 } };
      links.push(link.transform(toWorld(frame)));
    }
    handedOver = true;
    return fold
      ? { links, plans: [], folds: plans as FlexiFoldPlan[], anys: [] }
      : any
        ? { links, plans: [], folds: [], anys: plans as FlexiAnyPlan[] }
        : { links, plans: plans as FlexiJointPlan[], folds: [], anys: [] };
  } catch (error) {
    noteManifoldFault(error);
    return { error: { code: "kernel", message: error instanceof Error ? error.message : String(error ?? "") } };
  } finally {
    Array.from(new Set(handedOver ? created : [...created, ...links])).forEach(disposeManifold);
  }
}

/** Extracts the body's projected footprint in mm from its left and front edge, for live line validation. */
export function extractFlexiOutlineFromSolid(
  runtime: ManifoldToplevel,
  body: ManifoldSolid,
  created: { delete?: () => void }[],
): FlexiOutline | null {
  const frame = frameFor("x");
  const local = body.transform(toFrame(frame));
  created.push(local);
  const localBox = local.boundingBox();
  const width = localBox.max[0] - localBox.min[0];
  const depth = localBox.max[1] - localBox.min[1];
  const height = localBox.max[2] - localBox.min[2];
  if (!(width > 1e-4 && depth > 1e-4 && height > 1e-4)) return null;
  const section = local.project();
  created.push(section);
  const simple = section.simplify(0.002);
  created.push(simple);
  const rawPolys = simple.toPolygons() as FlexiPoint2[][];
  const polygons: FlexiPoint2[][] = rawPolys
    .filter((ring) => ring.length >= 3)
    .map((ring) => ring.map(([x, y]): FlexiPoint2 => [x - localBox.min[0], y - localBox.min[1]]));
  if (!polygons.length) return null;
  const worldBox = body.boundingBox();
  return {
    polygons,
    width,
    depth,
    height,
    minX: worldBox.min[0],
    maxX: worldBox.max[0],
    minY: worldBox.min[1],
    maxY: worldBox.max[1],
    minZ: worldBox.min[2],
    maxZ: worldBox.max[2],
  };
}

/**
 * Cuts a flat body along user-drawn lines with local folding hinges (ported from `linien.mjs`).
 * Every line has a local V-groove and one or more three-knuckle hinges (A | B | A with 45° cones).
 * Verifies every hinge connects two distinct links, no piece hangs loose, and no two non-collinear lines lock the same pair.
 */
function articulateLinesSolid(
  runtime: ManifoldToplevel,
  body: ManifoldSolid,
  options: FlexiOptions,
  created: { delete?: () => void }[],
): { links: ManifoldSolid[]; folds: FlexiFoldPlan[] } | { error: FlexiError } {
  const track = <T extends { delete?: () => void }>(value: T) => {
    created.push(value);
    return value;
  };
  const outline = extractFlexiOutlineFromSolid(runtime, body, created);
  if (!outline || !outline.polygons.length) return { error: { code: "notClosed" } };
  const lines = options.lines ?? [];
  const c = options.clearance;
  const swingDeg = options.swing;
  const { resolved, issues } = evaluateFlexiLines(outline, lines, c, swingDeg);
  if (issues.length > 0) return { error: { code: "lineInvalid", issue: issues[0] } };

  const frame = frameFor("x");
  const local = track(body.transform(toFrame(frame)));
  const localBox = local.boundingBox();
  const originX = localBox.min[0];
  const originY = localBox.min[1];
  const bottom = localBox.min[2];
  const bodyTop = localBox.max[2];
  const shifted = track(local.translate([-originX, -originY, 0]));
  const origParts = shifted.decompose().filter((part) => part.volume() > 0.01);
  created.push(...origParts);
  const origBoxes = origParts.map((part) => part.boundingBox());

  const across = (poly: [number, number][], v0: number, v1: number) => {
    const sec = track(runtime.CrossSection.ofPolygons([poly]));
    return track(track(track(sec.extrude(v1 - v0)).transform(SIDE_VIEW)).translate([0, v1, 0]));
  };
  const rod = (w: number, v0: number, v1: number, r0: number, r1: number) => {
    const [a, b, ra, rb] = v0 <= v1 ? [v0, v1, r0, r1] : [v1, v0, r1, r0];
    return track(track(track(runtime.Manifold.cylinder(b - a, rb, ra, 48)).transform(SIDE_VIEW)).translate([0, b, w]));
  };

  let cut: ManifoldSolid = shifted;
  const adds: ManifoldSolid[] = [];
  const folds: FlexiFoldPlan[] = [];
  const hingeInfos: {
    lineIndex: number;
    lineNumber: number;
    place: (m: ManifoldSolid) => ManifoldSolid;
    v: number;
    w: number;
    R: number;
    spot: FlexiPoint2;
  }[] = [];

  const halfSwingRad = (swingDeg * Math.PI) / 360;
  const swingRad = (swingDeg * Math.PI) / 180;

  for (const r of resolved) {
    const dx = r.to[0] - r.from[0];
    const dy = r.to[1] - r.from[1];
    const L = r.length;
    const deg = (Math.atan2(dy, dx) * 180) / Math.PI - 90;
    const place = (m: ManifoldSolid) => track(track(m.rotate([0, 0, deg])).translate([r.from[0], r.from[1], 0]));

    // All hinges of one line share one straight axis: take the lowest top over the line's hinges; bottom is the plate side.
    let lineTop = bodyTop;
    for (const v of r.hinges) {
      const hx = r.from[0] + r.dir[0] * v;
      const hy = r.from[1] + r.dir[1] * v;
      const col = track(track(runtime.Manifold.cube([0.4, 0.4, bodyTop - bottom + 2], true)).translate([hx, hy, (bottom + bodyTop) / 2]));
      const hit = track(shifted.intersect(col));
      if (hit.volume() > 1e-6) {
        const hitBox = hit.boundingBox();
        if (hitBox.max[2] < lineTop) lineTop = hitBox.max[2];
      }
    }
    const lineH = lineTop - bottom;
    let feas = flexiLineSizeFeasibility(lineH, c, r.size);
    if (!feas.ok) {
      if (r.autoSize) {
        const allFeas = (["thick", "medium", "thin"] as const).map((sz) => flexiLineSizeFeasibility(lineH, c, sz));
        const best = allFeas.reduce((acc, cur) => {
          const accC = acc.ok ? Number.POSITIVE_INFINITY : (acc.maxClearance ?? -1);
          const curC = cur.ok ? Number.POSITIVE_INFINITY : (cur.maxClearance ?? -1);
          return curC > accC ? cur : acc;
        });
        if (!best.ok) feas = best;
      }
      if (!feas.ok) {
        const firstV = r.hinges[0] ?? L / 2;
        return {
          error: {
            code: "lineInvalid",
            issue: {
              line: r.number,
              code: feas.code,
              spot: [r.from[0] + r.dir[0] * firstV, r.from[1] + r.dir[1] * firstV],
              value: lineH,
              need: feas.needHeight,
              maxClearance: feas.maxClearance,
            },
          },
        };
      }
    }
    const s = feas.metrics;
    const w = bottom + lineH / 2;
    const sh = c / 2 / Math.cos(halfSwingRad);
    const extentZ = Math.max(bodyTop - w, w - bottom) + 1;
    const o = sh + extentZ * Math.tan(halfSwingRad);
    const groove = across(
      [[-sh, w], [-o, w - extentZ], [o, w - extentZ], [sh, w], [o, w + extentZ], [-o, w + extentZ]],
      0,
      L,
    );
    let remove: ManifoldSolid = groove;
    const D = s.R + c + 0.6;
    const waZ = halfSwingRad > 1e-6 ? Math.min(extentZ, Math.max(0.01, (D - sh) / Math.tan(halfSwingRad))) : extentZ;
    const waO = sh + waZ * Math.tan(halfSwingRad);
    const wa = (sg: -1 | 1): [number, number][] => (
      waO >= D - 1e-6
        ? (sg < 0
            ? [[-sh, w], [-D, w + waZ], [-D, w - waZ]]
            : [[sh, w], [D, w - waZ], [D, w + waZ]])
        : (sg < 0
            ? [[-sh, w], [-waO, w + waZ], [-D, w + waZ], [-D, w - waZ], [-waO, w - waZ]]
            : [[sh, w], [waO, w - waZ], [D, w - waZ], [D, w + waZ], [waO, w + waZ]])
    );

    for (const v of r.hinges) {
      const b0 = v - s.W / 2 - c / 2;
      const b1 = v + s.W / 2 + c / 2;
      const e0 = b0 - c / 2 - s.E;
      const e1 = b1 + c / 2 + s.E;
      remove = track(remove.add(rod(w, e0 - c, e1 + c, s.R + c, s.R + c)));
      const side = (sg: -1 | 1, v0: number, v1: number) => track(across(wa(sg), v0, v1).add(rod(w, v0, v1, s.R, s.R)));
      const fill = (sg: -1 | 1, v0: number, v1: number) => across(wa(sg), v0, v1);
      let A = track(side(-1, e0, b0 - c / 2).add(side(-1, b1 + c / 2, e1)));
      let B = side(1, b0 + c / 2, b1 - c / 2);
      // Refill own side where the clearance cylinder grazed past the outer knuckle ends.
      A = track(track(A.add(fill(-1, e0 - c - 0.01, e0 + 0.1))).add(fill(-1, e1 - 0.1, e1 + c + 0.01)));
      for (const [b, d] of [[b0, 1], [b1, -1]] as const) {
        const fa = b - (d * c) / 2;
        const fb = b + (d * c) / 2;
        A = track(track(A.add(rod(w, fa - d * 0.05, fb, s.pin, s.pin))).add(rod(w, fb, fb + d * s.reach, s.pin, s.tip)));
        B = track(B.subtract(rod(w, fb - d * 0.05, fb + d * (s.reach + s.g), s.pin + s.g + 0.05, s.tip)));
      }
      adds.push(track(place(A).intersect(shifted)), track(place(B).intersect(shifted)));
      hingeInfos.push({
        lineIndex: r.index,
        lineNumber: r.number,
        place,
        v,
        w,
        R: s.R,
        spot: [r.from[0] + r.dir[0] * v, r.from[1] + r.dir[1] * v],
      });
      folds.push({ u: v, w, bottom, top: lineTop, radius: s.R, pin: s.pin, tip: s.tip, reach: s.reach, bounds: [b0, b1], swing: swingRad });
    }
    cut = track(cut.subtract(place(remove)));
  }

  const all = track(runtime.Manifold.union([cut, ...adds]));
  const rawParts = all.decompose();
  created.push(...rawParts);
  const rawLinks = rawParts.filter((part) => part.volume() > 0.01);
  if (rawLinks.length === 0) {
    return { error: { code: "lineInvalid", issue: { line: 1, code: "hingeOutside", spot: resolved[0].from } } };
  }

  // Truth check on the decomposed 3D links:
  // 1) Every hinge's A and B sides must belong to two distinct links (A === B means the line did not separate the body).
  // 2) No two non-collinear lines may join the same pair of links (they would lock).
  // 3) Within each original solid piece, all resulting links must form one connected component via the hinges.
  const nearLink = (info: (typeof hingeInfos)[number], sg: -1 | 1) => {
    const cube = track(runtime.Manifold.cube([0.2, 0.2, 0.2], true));
    const shiftedCube = track(cube.translate([sg * (info.R + c + 0.5), info.v, info.w]));
    const probe = info.place(shiftedCube);
    let best = -1;
    let bestVol = 0;
    for (let i = 0; i < rawLinks.length; i += 1) {
      const hit = track(rawLinks[i].intersect(probe));
      const vol = hit.volume();
      if (vol > bestVol) {
        bestVol = vol;
        best = i;
      }
    }
    return best;
  };

  const adj: Set<number>[] = Array.from({ length: rawLinks.length }, () => new Set<number>());
  const pairToLine = new Map<string, number>();

  for (const info of hingeInfos) {
    const A = nearLink(info, -1);
    const B = nearLink(info, 1);
    if (A < 0 || B < 0) {
      return { error: { code: "lineInvalid", issue: { line: info.lineNumber, code: "hingeOutside", spot: info.spot } } };
    }
    if (A === B) {
      return { error: { code: "lineInvalid", issue: { line: info.lineNumber, code: "notSeparated", spot: info.spot } } };
    }
    adj[A].add(B);
    adj[B].add(A);
    const pairKey = A < B ? `${A}:${B}` : `${B}:${A}`;
    const existingLine = pairToLine.get(pairKey);
    if (existingLine !== undefined && existingLine !== info.lineIndex) {
      if (!areLinesCollinear(resolved[existingLine], resolved[info.lineIndex])) {
        return {
          error: {
            code: "lineInvalid",
            issue: { line: info.lineNumber, otherLine: existingLine + 1, code: "locksLinks", spot: info.spot },
          },
        };
      }
    } else if (existingLine === undefined) {
      pairToLine.set(pairKey, info.lineIndex);
    }
  }

  // BFS connectivity check per original body piece: never commit a result with a newly loose piece.
  const groups: number[][] = origParts.length <= 1
    ? [rawLinks.map((_, i) => i)]
    : (() => {
      const buckets: number[][] = Array.from({ length: origParts.length }, () => []);
      for (let i = 0; i < rawLinks.length; i += 1) {
        const lb = rawLinks[i].boundingBox();
        let bestOrig = 0;
        let bestVol = -1;
        for (let k = 0; k < origParts.length; k += 1) {
          const ob = origBoxes[k];
          if (
            lb.max[0] < ob.min[0] - 1e-4 || lb.min[0] > ob.max[0] + 1e-4
            || lb.max[1] < ob.min[1] - 1e-4 || lb.min[1] > ob.max[1] + 1e-4
            || lb.max[2] < ob.min[2] - 1e-4 || lb.min[2] > ob.max[2] + 1e-4
          ) {
            continue;
          }
          const vol = track(rawLinks[i].intersect(origParts[k])).volume();
          if (vol > bestVol) {
            bestVol = vol;
            bestOrig = k;
          }
        }
        buckets[bestOrig].push(i);
      }
      return buckets;
    })();

  for (const group of groups) {
    if (group.length <= 1) continue;
    const inGroup = new Set(group);
    const visited = new Set<number>([group[0]]);
    const queue = [group[0]];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const next of adj[cur]) {
        if (inGroup.has(next) && !visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    if (visited.size < group.length) {
      const looseIdx = visited.size < group.length - visited.size ? group[0] : (group.find((i) => !visited.has(i)) ?? group[0]);
      const lb = rawLinks[looseIdx].boundingBox();
      const cx = (lb.min[0] + lb.max[0]) / 2;
      const cy = (lb.min[1] + lb.max[1]) / 2;
      const pointToSegmentDist = (px: number, py: number, x0: number, y0: number, x1: number, y1: number) => {
        const sx = x1 - x0;
        const sy = y1 - y0;
        const len2 = sx * sx + sy * sy;
        const t = len2 > 1e-12 ? Math.max(0, Math.min(1, ((px - x0) * sx + (py - y0) * sy) / len2)) : 0;
        return Math.hypot(px - (x0 + t * sx), py - (y0 + t * sy));
      };
      // Prefer the nearest unhinged body stretch so an asymmetrically extended line does not shift blame onto another line.
      let bestLine = resolved[0].number;
      let bestDist = Number.POSITIVE_INFINITY;
      let bestUnhinged = false;
      for (const r of resolved) {
        const unhinged = r.stretches.filter(([a, b]) => !r.hinges.some((v) => v > a && v < b));
        const segments = unhinged.length > 0 ? unhinged : (r.stretches.length > 0 ? r.stretches : [[0, r.length] as [number, number]]);
        const isUnhinged = unhinged.length > 0;
        let lineDist = Number.POSITIVE_INFINITY;
        for (const [a, b] of segments) {
          const d = pointToSegmentDist(
            cx,
            cy,
            r.from[0] + r.dir[0] * a,
            r.from[1] + r.dir[1] * a,
            r.from[0] + r.dir[0] * b,
            r.from[1] + r.dir[1] * b,
          );
          if (d < lineDist) lineDist = d;
        }
        if ((isUnhinged && !bestUnhinged) || (isUnhinged === bestUnhinged && lineDist < bestDist)) {
          bestUnhinged = isUnhinged;
          bestDist = lineDist;
          bestLine = r.number;
        }
      }
      return { error: { code: "lineInvalid", issue: { line: bestLine, code: "stretchNoHinge", spot: [cx, cy] } } };
    }
  }

  // Stable link ordering by centre along the longer axis.
  const longAxis = outline.width >= outline.depth ? 0 : 1;
  const shortAxis = 1 - longAxis;
  const sorted = rawLinks
    .map((solid) => {
      const bb = solid.boundingBox();
      return {
        solid,
        primary: (bb.min[longAxis] + bb.max[longAxis]) / 2,
        secondary: (bb.min[shortAxis] + bb.max[shortAxis]) / 2,
      };
    })
    .sort((a, b) => (Math.abs(a.primary - b.primary) > 1e-4 ? a.primary - b.primary : a.secondary - b.secondary));

  const worldMat = toWorld(frame);
  const worldLinks: ManifoldSolid[] = [];
  for (const item of sorted) {
    if (item.solid.status() !== "NoError" || item.solid.volume() <= 1e-3) {
      worldLinks.forEach(disposeManifold);
      return { error: { code: "empty", joint: worldLinks.length + 1 } };
    }
    const unshifted = track(item.solid.translate([originX, originY, 0]));
    worldLinks.push(unshifted.transform(worldMat));
  }
  return { links: worldLinks, folds };
}

/** Localized reason why a custom hinge line cannot be built. */
export function flexiLineIssueMessage(issue: FlexiLineIssue, workspace: FlexiLengthWorkspace = DEFAULT_FLEXI_WORKSPACE) {
  const length = (value = 0) => formatLengthWithUnit(value, workspace);
  switch (issue.code) {
    case "endInside":
      return t("flexi.lineError.endInside", { line: issue.line });
    case "missesBody":
      return t("flexi.lineError.missesBody", { line: issue.line });
    case "hingeOutside":
      return t("flexi.lineError.hingeOutside", { line: issue.line });
    case "stretchNoHinge":
      return t("flexi.lineError.stretchNoHinge", { line: issue.line });
    case "notSeparated":
      return t("flexi.lineError.notSeparated", { line: issue.line });
    case "linesCross":
      return t("flexi.lineError.linesCross", { line: issue.line, other: issue.otherLine ?? issue.line });
    case "tooLow":
      return issue.maxClearance !== undefined
        ? t("flexi.lineError.tooLowClearance", {
          line: issue.line,
          size: length(issue.value),
          need: length(issue.need ?? MIN_FOLD_HEIGHT),
          clearance: length(issue.maxClearance),
        })
        : t("flexi.lineError.tooLow", {
          line: issue.line,
          size: length(issue.value),
          need: length(issue.need ?? MIN_FOLD_HEIGHT),
        });
    case "reachTooSmall":
      return t("flexi.lineError.reachTooSmall", {
        line: issue.line,
        clearance: length(issue.maxClearance ?? MIN_FLEXI_CLEARANCE),
      });
    case "tooNarrow":
      return t("flexi.lineError.tooNarrow", {
        line: issue.line,
        size: length(issue.value),
        need: length(issue.need),
      });
    case "locksLinks":
      return t("flexi.lineError.locksLinks", { line: issue.line, other: issue.otherLine ?? issue.line });
  }
}

/** The message for why the joints could not be made. */
export function flexiErrorMessage(error: FlexiError, workspace: FlexiLengthWorkspace = DEFAULT_FLEXI_WORKSPACE) {
  const length = (value = 0) => formatLengthWithUnit(value, workspace);
  switch (error.code) {
    case "lineInvalid":
      return flexiLineIssueMessage(error.issue, workspace);
    case "notClosed":
      return t("flexi.error.notClosed");
    case "tooShort":
      return t("flexi.error.tooShort");
    case "tooThin":
      return t("flexi.error.tooThin", { joint: error.joint, size: length(error.value) });
    case "foldTooThin":
      return t("flexi.error.foldTooThin", { joint: error.joint, size: length(error.value), need: length(error.need) });
    case "foldTwoParts":
      return t("flexi.error.foldTwoParts", { joint: error.joint });
    case "tooFlat":
      return t("flexi.error.tooFlat", { joint: error.joint, size: length(error.value) });
    case "anyTooFlat":
      return t("flexi.error.anyTooFlat", { joint: error.joint, size: length(error.value), need: length(error.need) });
    case "tooClose":
      return t("flexi.error.tooClose", { joint: error.joint, size: length(error.value) });
    case "empty":
      return t("flexi.error.empty", { link: error.joint });
    default:
      if (error.message && isProgramLoadErrorMessage(error.message)) return localizedErrorDetail(error.message);
      return error.message ? t("flexi.error.kernel", { message: localizedErrorDetail(error.message) }) : t("flexi.error.kernelUnknown");
  }
}

function positionsOf(mesh: ReturnType<ManifoldSolid["getMesh"]>) {
  const positions: number[] = [];
  for (let index = 0; index < mesh.triVerts.length; index += 1) {
    const offset = mesh.triVerts[index] * mesh.numProp;
    positions.push(mesh.vertProperties[offset], mesh.vertProperties[offset + 1], mesh.vertProperties[offset + 2]);
  }
  return positions;
}

export type FlexiExtent = {
  x: number;
  y: number;
  z: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
};

export function flexiExtentFromBounds(bounds: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }): FlexiExtent {
  return {
    x: bounds.maxX - bounds.minX,
    y: bounds.maxY - bounds.minY,
    z: bounds.maxZ - bounds.minZ,
    minX: bounds.minX,
    maxX: bounds.maxX,
    minY: bounds.minY,
    maxY: bounds.maxY,
    minZ: bounds.minZ,
    maxZ: bounds.maxZ,
  };
}

export type FlexiPreviewJointMark = {
  number: number;
  index: number;
  point: [number, number, number];
  position: number;
  offsetMm: number;
  error: boolean;
};

/**
 * Parallel cut-plane previews and numbered marks for the Flexi tool from a pre-measured extent.
 * Runs in O(joints) without touching mesh vertices: all planes share the same cross-section reach and only shift
 * their centre along the cut axis.
 */
export function buildFlexiPreview(
  extent: FlexiExtent,
  settings: {
    axis: "auto" | FlexiAxis;
    placement: "even" | "ends" | "custom";
    joints: number;
    start: number;
    end: number;
    positions: readonly number[];
    errorJoint?: number | null;
  },
): {
  axis: FlexiAxis;
  startCoord: number;
  endCoord: number;
  length: number;
  offsets: number[];
  planes: ModelSplitPlane[];
  jointMarks: FlexiPreviewJointMark[];
} | null {
  const axis: FlexiAxis = settings.axis === "auto" ? (extent.x >= extent.z ? "x" : "z") : settings.axis;
  const length = axis === "x" ? extent.x : extent.z;
  if (!(length > 0)) return null;
  const startCoord = axis === "x" ? extent.minX : extent.minZ;
  const endCoord = axis === "x" ? extent.maxX : extent.maxZ;
  const endMax = Math.max(1, Math.floor(length / 2));
  const offsets = settings.placement === "custom"
    ? flexiFitCustomPositions(settings.positions, length)
    : settings.placement === "ends"
      ? flexiSpreadPositions(length, settings.joints, Math.min(settings.start, endMax), Math.min(settings.end, endMax))
      : flexiSpreadPositions(length, settings.joints);
  if (!offsets.length) return null;
  const normal: [number, number, number] = axis === "x" ? [1, 0, 0] : [0, 0, 1];
  const midX = (extent.minX + extent.maxX) / 2;
  const midY = (extent.minY + extent.maxY) / 2;
  const midZ = (extent.minZ + extent.maxZ) / 2;
  const size = Math.max(10, Math.hypot(extent.x, extent.y, extent.z) * 1.1);
  // All joint planes are parallel along `axis`, so their cross-section reach is computed once and only the centre shifts.
  const basePreview = splitPlanePreviewForBounds(extent, axis, startCoord);
  const topOffsetX = basePreview.v[0] * (basePreview.height / 2);
  const topOffsetY = basePreview.v[1] * (basePreview.height / 2);
  const topOffsetZ = basePreview.v[2] * (basePreview.height / 2);
  const planes: ModelSplitPlane[] = [];
  const jointMarks: FlexiPreviewJointMark[] = [];
  for (let index = 0; index < offsets.length; index += 1) {
    const offset = offsets[index];
    const worldPos = startCoord + offset;
    const cleanPos = Math.abs(worldPos) < 1e-9 ? 0 : worldPos;
    const origin: [number, number, number] = axis === "x" ? [worldPos, midY, midZ] : [midX, midY, worldPos];
    const center: [number, number, number] = axis === "x"
      ? [cleanPos, basePreview.center[1], basePreview.center[2]]
      : [basePreview.center[0], basePreview.center[1], cleanPos];
    const preview = { ...basePreview, center };
    planes.push({
      axis,
      rotation: NO_SPLIT_ROTATION,
      normal,
      origin,
      position: worldPos,
      min: startCoord,
      max: endCoord,
      size,
      preview,
      fixed: true,
    });
    jointMarks.push({
      number: index + 1,
      index,
      point: [center[0] + topOffsetX, center[1] + topOffsetY, center[2] + topOffsetZ],
      position: worldPos,
      offsetMm: offset,
      error: settings.errorJoint === index + 1,
    });
  }
  return { axis, startCoord, endCoord, length, offsets, planes, jointMarks };
}

/**
 * World bounding box of the joined body after holes are subtracted, matching the exact solid `articulateShapes` cuts.
 * Called once per target change off-thread when targets include holes so preview marks match where joints are built.
 */
export async function flexiBodyBounds(targets: readonly WorkplaneShape[]): Promise<FlexiExtent | null> {
  const shown = targets.filter((shape) => !shape.hidden);
  const solids = shown.filter((shape) => !shape.hole && !isNonSolidShape(shape));
  if (!solids.length) return null;
  const created: ManifoldSolid[] = [];
  try {
    const runtime = await getManifoldRuntime();
    const body = targetsToManifoldSolid(runtime, shown, created);
    if (!body) return null;
    const box = body.boundingBox();
    return flexiExtentFromBounds({
      minX: box.min[0],
      maxX: box.max[0],
      minY: box.min[1],
      maxY: box.max[1],
      minZ: box.min[2],
      maxZ: box.max[2],
    });
  } catch (error) {
    noteManifoldFault(error);
    return null;
  } finally {
    Array.from(new Set(created)).forEach(disposeManifold);
  }
}

/**
 * Footprint halfway up the joined body (after holes are subtracted), for live validation of user-drawn hinge lines.
 * Called once off-thread when the Own lines mode is opened, never per pointer move.
 */
export async function flexiBodyOutline(targets: readonly WorkplaneShape[]): Promise<FlexiOutline | null> {
  const shown = targets.filter((shape) => !shape.hidden);
  const solids = shown.filter((shape) => !shape.hole && !isNonSolidShape(shape));
  if (!solids.length) return null;
  const created: { delete?: () => void }[] = [];
  try {
    const runtime = await getManifoldRuntime();
    const body = targetsToManifoldSolid(runtime, shown, created as ManifoldSolid[]);
    if (!body) return null;
    return extractFlexiOutlineFromSolid(runtime, body, created);
  } catch (error) {
    noteManifoldFault(error);
    return null;
  } finally {
    Array.from(new Set(created)).forEach((item) => disposeManifold(item as ManifoldSolid));
  }
}

export type FlexiShapesResult =
  | { links: WorkplaneShape[]; joints: number; swing: number; axis: FlexiAxis; bend: FlexiBend }
  | { links: null; error: string; errorJoint?: number };

/**
 * The selected bodies made into links: the solids joined, the holes among them cut away, then cut into links with joints
 * between them. The links are meshes named after the first body and keep its colour.
 */
export async function articulateShapes(targets: readonly WorkplaneShape[], given: FlexiOptions, workspace?: FlexiLengthWorkspace): Promise<FlexiShapesResult> {
  // A hidden body is left out, as the export leaves it out; holes stick out a hair, as the mould and the lid cut them
  // (Antigravity, rounds 34 and 35), so one flush with a face leaves no skin over it.
  const shown = targets.filter((shape) => !shape.hidden);
  const solids = shown.filter((shape) => !shape.hole && !isNonSolidShape(shape));
  if (!solids.length) return { links: null, error: t("flexi.error.needsBody") };
  const created: ManifoldSolid[] = [];
  try {
    const runtime = await getManifoldRuntime();
    const body = targetsToManifoldSolid(runtime, shown, created);
    if (!body) {
      return { links: null, error: flexiErrorMessage({ code: "notClosed" }, workspace) };
    }
    const result = articulateSolid(runtime, body, given);
    if ("error" in result) {
      const errorJoint = result.error.code === "lineInvalid"
        ? result.error.issue.line
        : ("joint" in result.error && result.error.code !== "empty" ? result.error.joint : undefined);
      return { links: null, error: flexiErrorMessage(result.error, workspace), errorJoint };
    }
    created.push(...result.links);
    const source = solids[0];
    const links: WorkplaneShape[] = [];
    for (const [index, link] of result.links.entries()) {
      const mesh = link.getMesh();
      const shape = splitShapeFromWorldPositions(source, positionsOf(mesh), createLocalId(`${source.id}-flexi-${index + 1}`), t("flexi.linkName", { name: displayShapeName(source), number: index + 1 }));
      if (!shape) return { links: null, error: flexiErrorMessage({ code: "empty", joint: index + 1 }) };
      links.push(canonicalizeShape({ ...shape, hidden: false }));
    }
    const swing = Math.min(...[...result.plans, ...result.folds, ...result.anys].map((plan) => (plan.swing * 180) / Math.PI));
    const box = body.boundingBox();
    const axis = given.axis ?? (box.max[0] - box.min[0] >= box.max[2] - box.min[2] ? "x" : "z");
    return { links, joints: result.plans.length + result.folds.length + result.anys.length, swing: Math.round(swing), axis, bend: given.bend ?? "side" };
  } catch (error) {
    noteManifoldFault(error);
    return { links: null, error: flexiErrorMessage({ code: "kernel", message: error instanceof Error ? error.message : String(error ?? "") }) };
  } finally {
    Array.from(new Set(created)).forEach(disposeManifold);
  }
}
