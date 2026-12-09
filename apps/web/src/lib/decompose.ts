import { MAX_SPLIT_PIECES, modelSplitPlane, splitPiecePositions, type ModelSplitPlane } from "@/lib/modelSplit";
import {
  clampSplitFitMargin,
  MAX_SPLIT_FIT_PIECES,
  SPLIT_FIT_AXES,
  splitFitBedRoom,
  splitFitPieceFits,
  type SplitFitAxisPlan,
  type SplitFitBed,
  type SplitFitPieceSize,
  type SplitFitPlan,
} from "@/lib/splitFit";
import type { SplitConnectorKind, SplitConnectorTally } from "@/lib/splitConnectors";
import { clampColorSplitDepth, COLOR_SPLIT_DEPTH_DEFAULT, COLOR_SPLIT_DEPTH_MAX, COLOR_SPLIT_DEPTH_MIN } from "@/lib/colorSplit";
import type { MessageKey } from "@/lib/messages.en";
import type { AlignAxis } from "@/types/layerling";

/*
 * Decompose (working name "Decompose & assemble"): its own tool for a part too large for the printer, or one to be cut
 * into a set number of pieces, in four steps the window walks through one after the other and can always go back in:
 *
 *   1. Cut      - where the planes go: to fit the printer's plate ("By build volume"), into N pieces in each direction
 *                 ("Into N pieces"), or along the colours ("By colours", colorSplit.ts: each colour an inlay);
 *   2. Connect  - the connectors of the Split tool on every cut face, shown in the view before anything is cut;
 *   3. Compute  - the cut in the worker, with its progress and a Stop button; loose bodies a cut leaves in a piece are
 *                 taken apart and named after it;
 *   4. Release  - a check per piece and per seam, measured on what was made, before anything is downloaded.
 *
 * It cuts with the same planes, connectors and worker as Split's Fit printer mode (splitFit.ts), whose sums it takes
 * over: the room a piece has is the plate less the margin on both sides less what the connector actually chosen stands
 * out of a piece. What it adds is worked out here:
 *
 * - An uneven split where it saves a piece. A plug's peg stands on the piece below each plane, so the last piece along
 *   an axis carries none and may be as long as the plate's room: 361 mm on a plate with 185 mm of room and 6 mm pegs
 *   needs three even pieces (179 mm of room each) but only two uneven ones (about 177.5 + 183.5).
 * - A grid of cells as long as the room, shifted by an offset along each axis, or with what is left over shared out on
 *   both ends ("centre the rest"), as the grid tools on the web do.
 * - Into N pieces: an even split with a count of its own in each direction, whatever the plate.
 * - The release check (decomposeReport): each piece measured on its own mesh with its connectors, whether it is closed,
 *   whether it was loose bodies that were taken apart, and each seam with the connectors it got.
 */

/**
 * The name the tool goes by, as the key of its text in the message files: the toolbar's button, the window's title and
 * the status messages all read it from there, so a new name is one line in each language.
 */
export const DECOMPOSE_NAME_KEY = "decompose.title";

/** How the parts are cut: to fit the plate, into a count, or along the colours (Etappe 3, not ready yet). */
export type DecomposeMode = "bed" | "count" | "colors";
export const DECOMPOSE_MODES: readonly DecomposeMode[] = ["bed", "count", "colors"];
/** The modes that work today: all three (by colours since Etappe 3, colorSplit.ts). */
export function decomposeModeReady(mode: DecomposeMode) {
  return DECOMPOSE_MODES.includes(mode);
}

/** By build volume: as few pieces of the same length as fit, or a grid of cells as long as the room. */
export type DecomposeDistribution = "even" | "grid";

/** The window's four steps, in order. */
export type DecomposeStep = "cut" | "connect" | "compute" | "release";
export const DECOMPOSE_STEPS: readonly DecomposeStep[] = ["cut", "connect", "compute", "release"];

/** Per scene axis: x, y (up) and z, as the split planes name them. */
export type DecomposeAxes<T> = { x: T; y: T; z: T };

export type DecomposeSettings = {
  mode: DecomposeMode;
  distribution: DecomposeDistribution;
  /** How far the grid is shifted along each axis, in mm (grid only). */
  offset: DecomposeAxes<number>;
  /** The grid shares what is left over out on both ends instead of leaving it all at the far end. */
  center: boolean;
  /** Into N pieces: how many along each axis, 1 to MAX_SPLIT_PIECES. */
  counts: DecomposeAxes<number>;
  /** By colours (colorSplit.ts): how deep each colour other than the main one goes into the body, in mm. */
  colorDepth: number;
  /** By colours: the colour that keeps the body, or null for the one with the most area. */
  colorBase: string | null;
};

/** The grid's offset reaches this far either way, in mm: past a cell it only goes round again. */
export const DECOMPOSE_OFFSET_MAX = 500;

export const DECOMPOSE_DEFAULTS: DecomposeSettings = {
  mode: "bed",
  distribution: "even",
  offset: { x: 0, y: 0, z: 0 },
  center: false,
  counts: { x: 2, y: 1, z: 1 },
  colorDepth: COLOR_SPLIT_DEPTH_DEFAULT,
  colorBase: null,
};

export function clampDecomposeCount(value: unknown) {
  const count = typeof value === "number" && Number.isFinite(value) ? Math.round(value) : 1;
  return Math.min(MAX_SPLIT_PIECES, Math.max(1, count));
}

export function clampDecomposeOffset(value: unknown) {
  const offset = typeof value === "number" && Number.isFinite(value) ? value : 0;
  return Math.min(DECOMPOSE_OFFSET_MAX, Math.max(-DECOMPOSE_OFFSET_MAX, offset));
}

/** Settings from anything (a saved choice, the AI's parameters), each field in its range, the rest from `base`. */
export function normalizeDecomposeSettings(patch: Partial<Omit<DecomposeSettings, "offset" | "counts">> & { offset?: Partial<DecomposeAxes<number>>; counts?: Partial<DecomposeAxes<number>> }, base: DecomposeSettings = DECOMPOSE_DEFAULTS): DecomposeSettings {
  const mode = patch.mode && DECOMPOSE_MODES.includes(patch.mode) ? patch.mode : base.mode;
  const distribution = patch.distribution === "even" || patch.distribution === "grid" ? patch.distribution : base.distribution;
  const axes = (source: Partial<DecomposeAxes<number>> | undefined, fallback: DecomposeAxes<number>, clamp: (value: unknown) => number) => ({
    x: clamp(source?.x ?? fallback.x),
    y: clamp(source?.y ?? fallback.y),
    z: clamp(source?.z ?? fallback.z),
  });
  return {
    mode,
    distribution,
    offset: axes(patch.offset, base.offset, clampDecomposeOffset),
    center: typeof patch.center === "boolean" ? patch.center : base.center,
    counts: axes(patch.counts, base.counts, clampDecomposeCount),
    colorDepth: patch.colorDepth !== undefined ? clampColorSplitDepth(patch.colorDepth) : base.colorDepth,
    colorBase: patch.colorBase === undefined ? base.colorBase : typeof patch.colorBase === "string" && /^#[0-9a-f]{6}$/i.test(patch.colorBase) ? patch.colorBase.toLowerCase() : null,
  };
}

/** One axis of a plan, with whether its pieces are of two lengths (the uneven split that saves a piece). */
export type DecomposeAxisPlan = SplitFitAxisPlan & { uneven?: boolean };

/** A hair of room, as splitFit.ts has it, so a piece exactly as long as its room is not cut once more. */
const TOLERANCE = 1e-6;

/** The fewest pieces along an axis with every piece as long as `room` but the last, which may be `lastRoom`. */
export function decomposeUnevenCount(extent: number, room: number, lastRoom: number) {
  if (extent <= lastRoom + TOLERANCE) return 1;
  return 1 + Math.max(1, Math.ceil((extent - lastRoom) / room - TOLERANCE));
}

/**
 * Where the planes go along one axis for the room on the plate: `room` for a piece carrying a peg, `lastRoom` for the
 * last one, which carries none. Even: the fewest pieces of the same length - or, where the last piece's extra room saves
 * one, pieces in the proportion of their rooms. Grid: cells as long as `room` from the start, shifted by `offset`, or
 * with the rest shared out on both ends.
 */
export function decomposeAxisPositions(min: number, max: number, room: number, lastRoom: number, distribution: DecomposeDistribution, offset = 0, center = false) {
  const extent = max - min;
  if (!(extent > TOLERANCE) || extent <= lastRoom + TOLERANCE) return { positions: [] as number[], uneven: false };
  if (distribution === "grid") {
    const count = Math.max(1, Math.ceil(extent / room - TOLERANCE));
    const rest = count * room - extent;
    let first = min + room - (center ? rest / 2 : 0) + offset;
    // The offset only shifts the grid: a whole cell further is the same grid.
    first = min + ((((first - min) % room) + room) % room);
    if (first - min <= TOLERANCE) first += room;
    const positions: number[] = [];
    for (let position = first; position < max - TOLERANCE; position += room) positions.push(position);
    return { positions, uneven: false };
  }
  const even = Math.max(1, Math.ceil(extent / room - TOLERANCE));
  const uneven = decomposeUnevenCount(extent, room, lastRoom);
  // Not splitPiecePositions: it stops at the most pieces Split takes, and a count past it must come out as too many.
  if (uneven >= even) return { positions: Array.from({ length: even - 1 }, (_, index) => min + (extent * (index + 1)) / even), uneven: false };
  // As long as their rooms allow, in proportion: the slack is shared out over all pieces.
  const scale = extent / ((uneven - 1) * room + lastRoom);
  const length = room * scale;
  return { positions: Array.from({ length: uneven - 1 }, (_, index) => min + length * (index + 1)), uneven: true };
}

type Points = ReadonlyArray<readonly [number, number, number]>;

/**
 * The plan for the settings: by build volume or into N pieces, as Split's Fit printer plans it (splitFitPlan) - the same
 * statuses, planes and axes, so the view, the connectors' preview and the cut take it as they take that one.
 * `overhang` is how far the connector chosen stands out of a piece (splitFitConnectorOverhang).
 */
export function decomposePlan(points: Points, settings: DecomposeSettings, bed: SplitFitBed, margin: number, overhang: number): SplitFitPlan | null {
  if (settings.mode === "count") return decomposeCountPlan(points, settings.counts);
  if (settings.mode !== "bed") return null;
  const straight = decomposeBedPlan(points, settings, bed, margin, overhang);
  if (bed.round || bed.width === bed.depth) return straight;
  const turned = decomposeBedPlan(points, settings, { ...bed, width: bed.depth, depth: bed.width }, margin, overhang);
  const usable = (plan: SplitFitPlan | null) => plan?.status === "ready" || plan?.status === "fits" ? plan : null;
  const [asLaid, across] = [usable(straight), usable(turned)];
  if (!across || (asLaid && asLaid.total <= across.total)) return straight;
  return { ...across, turned: true };
}

function finishPlan(points: Points, axes: DecomposeAxisPlan[]): SplitFitPlan {
  const total = axes.reduce((product, entry) => product * entry.count, 1);
  if (total > MAX_SPLIT_FIT_PIECES) return { status: "tooMany", total };
  const planes = axes.flatMap((entry) => entry.positions
    .map((position) => modelSplitPlane(points, entry.axis, position))
    .filter((plane): plane is ModelSplitPlane => plane !== null));
  const longest = (axis: AlignAxis) => {
    const entry = axes.find((each) => each.axis === axis);
    if (!entry) return 0;
    const cuts = [entry.min, ...entry.positions, entry.max];
    return Math.max(...cuts.slice(1).map((cut, index) => cut - cuts[index]));
  };
  return { status: total > 1 ? "ready" : "fits", axes, planes, total, pieceSize: { x: longest("x"), y: longest("z"), z: longest("y") } };
}

function decomposeBedPlan(points: Points, settings: DecomposeSettings, bed: SplitFitBed, margin: number, overhang: number): SplitFitPlan | null {
  const axes: DecomposeAxisPlan[] = [];
  for (const axis of SPLIT_FIT_AXES) {
    const range = modelSplitPlane(points, axis);
    if (!range) return null;
    const extent = range.max - range.min;
    const bedRoom = splitFitBedRoom(bed, axis, clampSplitFitMargin(margin));
    const fitsWhole = extent <= bedRoom + TOLERANCE;
    const room = fitsWhole ? bedRoom : bedRoom - Math.max(0, overhang);
    if (!fitsWhole && !(room > TOLERANCE)) return { status: "noRoom", axis, room: Math.max(0, room) };
    const { positions, uneven } = fitsWhole
      ? { positions: [], uneven: false }
      : decomposeAxisPositions(range.min, range.max, room, bedRoom, settings.distribution, settings.offset[axis], settings.center);
    const count = positions.length + 1;
    if (count > MAX_SPLIT_PIECES) return { status: "tooMany", total: count, axis };
    axes.push({ axis, min: range.min, max: range.max, room, count, positions, ...(uneven ? { uneven: true } : {}) });
  }
  return finishPlan(points, axes);
}

function decomposeCountPlan(points: Points, counts: DecomposeAxes<number>): SplitFitPlan | null {
  const axes: DecomposeAxisPlan[] = [];
  for (const axis of SPLIT_FIT_AXES) {
    const range = modelSplitPlane(points, axis);
    if (!range) return null;
    const count = range.max - range.min > TOLERANCE ? clampDecomposeCount(counts[axis]) : 1;
    axes.push({ axis, min: range.min, max: range.max, room: Infinity, count, positions: count > 1 ? splitPiecePositions(range.min, range.max, count) : [] });
  }
  return finishPlan(points, axes);
}

/** A light of the release check: all good, worth a look, or not ready to print. */
export type DecomposeLight = "green" | "yellow" | "red";

export type DecomposePartFacts = {
  id: string;
  name: string;
  /** Its measures on its own mesh, connectors included. */
  size: SplitFitPieceSize | null;
  closed: boolean;
  /** It was cut from a piece of loose bodies and taken apart from them (the piece's name with a letter). */
  fromLoose: boolean;
  /** Loose bodies it still is (when it could not be taken apart). */
  bodies: number;
  /** The loose dowels or filament pieces of the connectors: printed beside the pieces, not part of them. */
  dowels?: boolean;
};

export type DecomposePartReport = DecomposePartFacts & {
  fits: boolean;
  light: DecomposeLight;
  /** The message keys of what is not right, worst first. */
  problems: MessageKey[];
};

/** One cut plane as the cut made it: its axis and place, and what its connectors came to. */
export type DecomposeSeamFacts = { axis: AlignAxis; position: number; tally?: SplitConnectorTally };

export type DecomposeSeamReport = DecomposeSeamFacts & { light: DecomposeLight; problems: MessageKey[] };

export type DecomposeReport = {
  light: DecomposeLight;
  parts: DecomposePartReport[];
  seams: DecomposeSeamReport[];
};

function worst(lights: readonly DecomposeLight[]): DecomposeLight {
  return lights.includes("red") ? "red" : lights.includes("yellow") ? "yellow" : "green";
}

/**
 * The release check, before anything is downloaded: each piece fits the plate as it was made, with its connectors
 * (when there is a plate to fit: Into N pieces has none and `bed` null), is closed, and is one body; each seam got
 * connectors, and where some were left out or made smaller it says so.
 */
export function decomposeReport(parts: readonly DecomposePartFacts[], seams: readonly DecomposeSeamFacts[], bed: SplitFitBed | null, connectors: SplitConnectorKind): DecomposeReport {
  const partReports = parts.map((part): DecomposePartReport => {
    // The loose dowels lie in a row beside the pieces and are printed laid out anew: they are listed, not checked.
    if (part.dowels) return { ...part, fits: true, light: "green", problems: [] };
    const fits = !bed || part.size === null || splitFitPieceFits(part.size, bed);
    const problems: MessageKey[] = [];
    if (!fits) problems.push("decompose.problem.tooBig");
    if (!part.closed) problems.push("decompose.problem.open");
    if (part.bodies > 1) problems.push("decompose.problem.loose");
    if (part.fromLoose) problems.push("decompose.problem.separated");
    const light: DecomposeLight = !fits || !part.closed || part.bodies > 1 ? "red" : part.fromLoose ? "yellow" : "green";
    return { ...part, fits, light, problems };
  });
  const seamReports = seams.map((seam): DecomposeSeamReport => {
    const problems: MessageKey[] = [];
    let light: DecomposeLight = "green";
    if (connectors === "none") {
      problems.push("decompose.problem.noConnectors");
      light = "yellow";
    } else if (seam.tally && seam.tally.faces > 0) {
      if (seam.tally.placed === 0) {
        problems.push("decompose.problem.seamEmpty");
        light = "red";
      } else {
        if (seam.tally.tooSmall > 0) problems.push("decompose.problem.seamTooSmall");
        if (seam.tally.tooThin > 0) problems.push("decompose.problem.seamTooThin");
        if (seam.tally.lipDepth !== undefined) problems.push("decompose.problem.seamShallower");
        if (problems.length) light = "yellow";
      }
    }
    return { ...seam, light, problems };
  });
  return {
    light: worst([...partReports.map((part) => part.light), ...seamReports.map((seam) => seam.light)]),
    parts: partReports,
    seams: seamReports,
  };
}

/** The name of a loose body taken apart from a piece: the piece's name and a letter, "Box (X2 Y1) a", then "b". */
export function decomposeLooseName(name: string, index: number) {
  let letters = "";
  let rest = index;
  do {
    letters = String.fromCharCode(97 + (rest % 26)) + letters;
    rest = Math.floor(rest / 26) - 1;
  } while (rest >= 0);
  return `${name} ${letters}`;
}

/** How far through the cut is, from 0 to 1: the planes cut so far of all of them. */
export function decomposeProgress(done: number, total: number) {
  if (!(total > 0)) return 0;
  return Math.min(1, Math.max(0, done / total));
}

/**
 * Decompose's settings from the AI's parameters (layerling_decompose), checked against the ranges the window takes;
 * an error names the parameter. Axes as in a slicer: countY and gridOffsetY are the scene's z, countZ and gridOffsetZ
 * its height (y).
 */
export function decomposeSettingsFromParams(params: Record<string, unknown>): DecomposeSettings {
  const mode = params.mode === undefined ? "bed" : params.mode;
  if (mode !== "bed" && mode !== "count" && mode !== "colors") throw new Error("mode must be bed, count or colors");
  if (mode !== "colors" && (params.colorDepth !== undefined || params.baseColor !== undefined)) throw new Error("colorDepth and baseColor go with mode colors");
  if (mode === "colors" && (params.distribution !== undefined || ["countX", "countY", "countZ", "gridOffsetX", "gridOffsetY", "gridOffsetZ", "gridCenter"].some((field) => params[field] !== undefined))) {
    throw new Error("mode colors cuts along the colours - leave out distribution, the counts and the grid's settings");
  }
  if (params.colorDepth !== undefined && !(typeof params.colorDepth === "number" && params.colorDepth >= COLOR_SPLIT_DEPTH_MIN && params.colorDepth <= COLOR_SPLIT_DEPTH_MAX)) {
    throw new Error(`colorDepth must be a number of millimetres from ${COLOR_SPLIT_DEPTH_MIN} to ${COLOR_SPLIT_DEPTH_MAX}`);
  }
  if (params.baseColor !== undefined && !(typeof params.baseColor === "string" && /^#[0-9a-f]{6}$/i.test(params.baseColor))) throw new Error("baseColor must be a colour like #ff0000");
  const distribution = params.distribution === undefined ? "even" : params.distribution;
  if (distribution !== "even" && distribution !== "grid") throw new Error("distribution must be even or grid");
  const countFields = ["countX", "countY", "countZ"] as const;
  const gridFields = ["gridOffsetX", "gridOffsetY", "gridOffsetZ", "gridCenter"] as const;
  if (mode === "bed" && countFields.some((field) => params[field] !== undefined)) throw new Error("countX, countY and countZ go with mode count");
  if (mode === "count" && (params.distribution !== undefined || gridFields.some((field) => params[field] !== undefined))) throw new Error("distribution and the grid's settings go with mode bed");
  if (distribution !== "grid" && gridFields.some((field) => params[field] !== undefined)) throw new Error("gridOffsetX, gridOffsetY, gridOffsetZ and gridCenter go with distribution grid");
  for (const field of countFields) {
    const value = params[field];
    if (value !== undefined && !(typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_SPLIT_PIECES)) throw new Error(`${field} must be a whole number from 1 to ${MAX_SPLIT_PIECES}`);
  }
  for (const field of ["gridOffsetX", "gridOffsetY", "gridOffsetZ"] as const) {
    const value = params[field];
    if (value !== undefined && !(typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= DECOMPOSE_OFFSET_MAX)) throw new Error(`${field} must be a number of millimetres from -${DECOMPOSE_OFFSET_MAX} to ${DECOMPOSE_OFFSET_MAX}`);
  }
  if (params.gridCenter !== undefined && typeof params.gridCenter !== "boolean") throw new Error("gridCenter must be true or false");
  const number = (field: string, fallback: number) => (params[field] as number | undefined) ?? fallback;
  return normalizeDecomposeSettings({
    mode,
    ...(mode === "colors" ? { colorDepth: params.colorDepth as number | undefined ?? COLOR_SPLIT_DEPTH_DEFAULT, colorBase: (params.baseColor as string | undefined) ?? null } : {}),
    distribution,
    center: params.gridCenter === true,
    counts: { x: number("countX", 1), y: number("countZ", 1), z: number("countY", 1) },
    offset: { x: number("gridOffsetX", 0), y: number("gridOffsetZ", 0), z: number("gridOffsetY", 0) },
  });
}
