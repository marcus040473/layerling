import * as THREE from "three";
import { toCreasedNormals } from "@/lib/creasedNormals";
import type { ManifoldToplevel } from "manifold-3d";
import { loadedManifoldRuntime, requestManifoldRuntime } from "@/lib/manifoldHandle";
import type { WorkplaneShape } from "@/types/layerling";

/*
 * The Skådis hook (Discussion #1427): a plate with hooks on its back that hang in the slots of an IKEA Skådis
 * pegboard. The board has slots 5 mm wide and 15 mm tall on a 40 mm grid, with a second, staggered grid 20 mm across
 * and 20 mm down in between, and it is about 5 mm thick.
 *
 * The shape stands as it hangs on the wall: width (x) and height (y) are the plate's, the back (-z) faces the board.
 * Its depth is the whole depth, plate and hooks together, so the box the editor shows is the body's. Along the top of
 * the plate sits a row of hooks 40 mm apart, as many as the width holds, centred: each a tab that goes through a slot
 * and a lip that drops behind the board. Every 40 mm further down that the plate reaches, a row of straight pegs in
 * the slots below keeps the plate from tilting. Hook and lip together are shorter than the slot, so the hook goes in
 * straight and drops down; lifting it takes it off again.
 *
 * Something to hold - a cup, a shelf, a box - is drawn on the plate's front and combined with it.
 */

/** The IKEA Skådis board: its slots, their grid and its thickness, in mm. */
export const SKADIS_SLOT_WIDTH = 5;
export const SKADIS_SLOT_HEIGHT = 15;
export const SKADIS_PITCH = 40;
export const SKADIS_BOARD_THICKNESS = 5;

export const DEFAULT_SKADIS_WIDTH = 30;
export const DEFAULT_SKADIS_HEIGHT = 30;
export const DEFAULT_SKADIS_PLATE = 4;
export const DEFAULT_SKADIS_CLEARANCE = 0.2;
export const MAX_SKADIS_CLEARANCE = 1;
export const MIN_SKADIS_PLATE = 1;

/** How tall the tab through the slot is, and how far the lip reaches below it and how thick it is. */
const TAB_HEIGHT = 5;
const LIP_DROP = 6;
const LIP_THICKNESS = 3;
/** Room left between the top of the plate and the top of the hooks. */
const TOP_MARGIN = 2;
/** Room left between an outer hook and the side of the plate. */
const SIDE_MARGIN = 1;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function normalizeSkadisClearance(value?: number) {
  return clamp(Number.isFinite(value) ? (value as number) : DEFAULT_SKADIS_CLEARANCE, 0, MAX_SKADIS_CLEARANCE);
}

/** How deep the hooks reach behind the plate: through the board, with room, and the lip behind it. */
export function skadisHookDepth(clearance?: number) {
  return SKADIS_BOARD_THICKNESS + 2 * normalizeSkadisClearance(clearance) + LIP_THICKNESS;
}

/** The plate's thickness: the shape's depth less the hooks behind it, at least 1 mm. */
export function skadisPlateThickness(depth: number, clearance?: number) {
  return Math.max(MIN_SKADIS_PLATE, depth - skadisHookDepth(clearance));
}

/** The shape's depth for a plate of this thickness. */
export function skadisDepthForPlate(plate: number, clearance?: number) {
  return Math.max(MIN_SKADIS_PLATE, plate) + skadisHookDepth(clearance);
}

/** The smallest plate that still carries one hook: as wide as the tab, as tall as the lip below the top margin. */
export const MIN_SKADIS_WIDTH = SKADIS_SLOT_WIDTH;
export const MIN_SKADIS_HEIGHT = TAB_HEIGHT + LIP_DROP + TOP_MARGIN;

export type SkadisLayout = {
  /** The centres of the hook columns along x. */
  columns: number[];
  /** Where the tab of the top row starts and ends in y. */
  tabBottom: number;
  tabTop: number;
  /** The bottoms of the tabs of the peg rows further down (y), 40 mm apart. */
  pegRows: number[];
  /** The tab's width across the slot. */
  tabWidth: number;
};

/** Where the hooks and pegs sit on a plate of this size. */
export function skadisLayout(width: number, height: number, clearance?: number): SkadisLayout {
  const gap = normalizeSkadisClearance(clearance);
  const tabWidth = SKADIS_SLOT_WIDTH - 2 * gap;
  const safeWidth = Math.max(MIN_SKADIS_WIDTH, width);
  const safeHeight = Math.max(MIN_SKADIS_HEIGHT, height);
  const reach = Math.max(0, safeWidth - tabWidth - 2 * SIDE_MARGIN);
  const count = Math.floor(reach / SKADIS_PITCH + 1e-9) + 1;
  const columns = Array.from({ length: count }, (_, index) => (index - (count - 1) / 2) * SKADIS_PITCH);
  const tabTop = safeHeight - TOP_MARGIN;
  const tabBottom = tabTop - TAB_HEIGHT;
  const pegRows: number[] = [];
  for (let bottom = tabBottom - SKADIS_PITCH; bottom >= 0; bottom -= SKADIS_PITCH) pegRows.push(bottom);
  return { columns, tabBottom, tabTop, pegRows, tabWidth };
}

export type SkadisBox = { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number };

/** The body as boxes: the plate, and per column the hook's tab and lip and the pegs below. */
export function skadisBoxes(shape: Pick<WorkplaneShape, "width" | "height" | "depth" | "skadisClearance">): SkadisBox[] {
  const width = Math.max(MIN_SKADIS_WIDTH, shape.width);
  const height = Math.max(MIN_SKADIS_HEIGHT, shape.height);
  const gap = normalizeSkadisClearance(shape.skadisClearance);
  const plate = skadisPlateThickness(shape.depth ?? DEFAULT_SKADIS_PLATE, gap);
  const depth = plate + skadisHookDepth(gap);
  const front = depth / 2;
  const plateBack = front - plate;
  return [{ x0: -width / 2, x1: width / 2, y0: 0, y1: height, z0: plateBack, z1: front }, ...skadisHookBoxes(width, height, plateBack, gap)];
}

/**
 * The hooks and pegs alone, for a back of this width and height whose back face lies at `plateBack`: per column the
 * hook's tab and lip and the pegs below. `overlap` lets each piece reach that far into the one in front of it, so that
 * Manifold joins them as one body rather than as pieces touching face to face.
 */
export function skadisHookBoxes(width: number, height: number, plateBack: number, clearance?: number, overlap = 0): SkadisBox[] {
  const gap = normalizeSkadisClearance(clearance);
  const tabBack = plateBack - (SKADIS_BOARD_THICKNESS + 2 * gap);
  const lipBack = tabBack - LIP_THICKNESS;
  const layout = skadisLayout(width, height, gap);
  const half = layout.tabWidth / 2;
  const boxes: SkadisBox[] = [];
  for (const x of layout.columns) {
    boxes.push({ x0: x - half, x1: x + half, y0: layout.tabBottom, y1: layout.tabTop, z0: tabBack, z1: plateBack + overlap });
    boxes.push({ x0: x - half, x1: x + half, y0: Math.max(0, layout.tabBottom - LIP_DROP), y1: layout.tabTop, z0: lipBack, z1: tabBack + overlap });
    for (const bottom of layout.pegRows) {
      boxes.push({ x0: x - half, x1: x + half, y0: bottom, y1: bottom + TAB_HEIGHT, z0: tabBack, z1: plateBack + overlap });
    }
  }
  return boxes;
}

function sortedStops(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.filter((value, index) => index === 0 || value - sorted[index - 1] > 1e-6);
}

/**
 * A closed, watertight body from boxes that touch only face to face. The boxes are laid on one grid through all their
 * sides; a face of the grid becomes part of the surface where a filled cell meets an empty one, so the corners on the
 * grid are shared and the surface has no cracks or T-junctions.
 */
function boxesToGeometry(boxes: SkadisBox[]) {
  const xs = sortedStops(boxes.flatMap((box) => [box.x0, box.x1]));
  const ys = sortedStops(boxes.flatMap((box) => [box.y0, box.y1]));
  const zs = sortedStops(boxes.flatMap((box) => [box.z0, box.z1]));
  const nx = xs.length - 1;
  const ny = ys.length - 1;
  const nz = zs.length - 1;
  const filled = new Uint8Array(Math.max(0, nx * ny * nz));
  const cell = (i: number, j: number, k: number) => (i * ny + j) * nz + k;
  for (let i = 0; i < nx; i += 1) {
    const cx = (xs[i] + xs[i + 1]) / 2;
    for (let j = 0; j < ny; j += 1) {
      const cy = (ys[j] + ys[j + 1]) / 2;
      for (let k = 0; k < nz; k += 1) {
        const cz = (zs[k] + zs[k + 1]) / 2;
        if (boxes.some((box) => cx > box.x0 && cx < box.x1 && cy > box.y0 && cy < box.y1 && cz > box.z0 && cz < box.z1)) {
          filled[cell(i, j, k)] = 1;
        }
      }
    }
  }
  const isFilled = (i: number, j: number, k: number) => i >= 0 && j >= 0 && k >= 0 && i < nx && j < ny && k < nz && filled[cell(i, j, k)] === 1;

  const positions: number[] = [];
  const indices: number[] = [];
  const corners = new Map<number, number>();
  const corner = (i: number, j: number, k: number) => {
    const key = (i * (ny + 1) + j) * (nz + 1) + k;
    let index = corners.get(key);
    if (index === undefined) {
      index = positions.length / 3;
      positions.push(xs[i], ys[j], zs[k]);
      corners.set(key, index);
    }
    return index;
  };
  // One quad, its corners counter-clockwise seen from outside.
  const quad = (a: number, b: number, c: number, d: number) => indices.push(a, b, c, a, c, d);
  for (let i = 0; i < nx; i += 1) {
    for (let j = 0; j < ny; j += 1) {
      for (let k = 0; k < nz; k += 1) {
        if (!isFilled(i, j, k)) continue;
        if (!isFilled(i - 1, j, k)) quad(corner(i, j, k), corner(i, j, k + 1), corner(i, j + 1, k + 1), corner(i, j + 1, k));
        if (!isFilled(i + 1, j, k)) quad(corner(i + 1, j, k), corner(i + 1, j + 1, k), corner(i + 1, j + 1, k + 1), corner(i + 1, j, k + 1));
        if (!isFilled(i, j - 1, k)) quad(corner(i, j, k), corner(i + 1, j, k), corner(i + 1, j, k + 1), corner(i, j, k + 1));
        if (!isFilled(i, j + 1, k)) quad(corner(i, j + 1, k), corner(i, j + 1, k + 1), corner(i + 1, j + 1, k + 1), corner(i + 1, j + 1, k));
        if (!isFilled(i, j, k - 1)) quad(corner(i, j, k), corner(i, j + 1, k), corner(i + 1, j + 1, k), corner(i + 1, j, k));
        if (!isFilled(i, j, k + 1)) quad(corner(i, j, k + 1), corner(i + 1, j, k + 1), corner(i + 1, j + 1, k + 1), corner(i, j + 1, k + 1));
      }
    }
  }
  const indexed = new THREE.BufferGeometry();
  indexed.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  indexed.setIndex(indices);
  return indexed;
}

export type SkadisGeometryOptions = Pick<
  WorkplaneShape,
  "width" | "height" | "depth" | "skadisClearance" | "skadisPart" | "skadisWall" | "skadisFloor" | "skadisCornerRadius" | "skadisBoard" | "skadisScrewHoles"
>;

/*
 * The parts beside the hook: a bin, a round cup and the pegboard itself, as SKÅPA and Skrädda make
 * them, but as shapes of the editor. The bin and the cup are the hook's plate grown into a holder: they stand as they
 * hang, their back against the board, and carry the same hooks and pegs on it, one column per 40 mm of their width and
 * one row of pegs per 40 mm of their height. Drawn bigger, they get more hooks, not stretched ones. Their depth is the
 * holder and the hooks behind it together, as the hook's is its plate and hooks.
 *
 * The board is the other side: a plate with the board's slots, 5 x 15 mm, in columns 20 mm apart with every second
 * column 20 mm higher, each column's slots 40 mm apart. Screw holes sit where a column has no slot, in its four corners,
 * with a boss behind each that keeps the board off the wall so the hooks' lips find room behind it; its depth is the
 * board and the bosses together.
 *
 * All three are cut and joined by Manifold. Until it has loaded they are drawn plain (the bin and the cup square, the
 * board without slots), and the viewport draws them again once it is there (manifoldRevision in the cache key).
 */

export type SkadisPart = "hook" | "bin" | "cup" | "board";
export const SKADIS_PARTS: readonly SkadisPart[] = ["hook", "bin", "cup", "board"];

export function normalizeSkadisPart(value?: string | null): SkadisPart {
  return SKADIS_PARTS.includes(value as SkadisPart) ? (value as SkadisPart) : "hook";
}

export const DEFAULT_SKADIS_WALL = 2;
export const MIN_SKADIS_WALL = 0.8;
export const MAX_SKADIS_WALL = 10;
export const DEFAULT_SKADIS_FLOOR = 2;
export const MAX_SKADIS_FLOOR = 20;
export const DEFAULT_SKADIS_CORNER_RADIUS = 5;
export const MAX_SKADIS_CORNER_RADIUS = 50;
/** The board's thickness: IKEA's is about 5 mm, and the hooks are made for that. */
export const DEFAULT_SKADIS_BOARD = 5;
export const MIN_SKADIS_BOARD = 3;
export const MAX_SKADIS_BOARD = 10;
/** How far the bosses behind the board hold it off the wall: room for a hook's lip, 3 mm thick, with play. */
export const DEFAULT_SKADIS_SPACER = 8;
export const MAX_SKADIS_SPACER = 50;
/** A screw hole for a 4 mm wood screw with a countersunk head, and the boss round it. */
export const SKADIS_SCREW_HOLE = 4.5;
export const SKADIS_SCREW_HEAD = 9;
export const SKADIS_BOSS_DIAMETER = 12;
/** The distance of the board's columns and of its staggered rows. */
export const SKADIS_BOARD_STEP = SKADIS_PITCH / 2;
/** The least room between a slot and the board's edge. */
const BOARD_EDGE = 7.5;

/** The size a part starts with from the library. */
export const SKADIS_PART_START: Record<Exclude<SkadisPart, "hook">, { width: number; height: number; holder: number }> = {
  bin: { width: 80, height: 50, holder: 50 },
  cup: { width: 60, height: 90, holder: 60 },
  board: { width: 200, height: 200, holder: DEFAULT_SKADIS_BOARD + DEFAULT_SKADIS_SPACER },
};

export function normalizeSkadisWall(value?: number) {
  return clamp(Number.isFinite(value) ? (value as number) : DEFAULT_SKADIS_WALL, MIN_SKADIS_WALL, MAX_SKADIS_WALL);
}

/** The floor's thickness; a cup may have none, and is then a ring open at the bottom (a spray can, a roll of tape). */
export function normalizeSkadisFloor(value: number | undefined, part: SkadisPart) {
  const floor = clamp(Number.isFinite(value) ? (value as number) : DEFAULT_SKADIS_FLOOR, 0, MAX_SKADIS_FLOOR);
  return part === "cup" ? floor : Math.max(MIN_SKADIS_WALL, floor);
}

export function normalizeSkadisCornerRadius(value?: number) {
  return clamp(Number.isFinite(value) ? (value as number) : DEFAULT_SKADIS_CORNER_RADIUS, 0, MAX_SKADIS_CORNER_RADIUS);
}

export function normalizeSkadisBoard(value?: number) {
  return clamp(Number.isFinite(value) ? (value as number) : DEFAULT_SKADIS_BOARD, MIN_SKADIS_BOARD, MAX_SKADIS_BOARD);
}

/** The holder's depth, front to back, of a bin or cup: the shape's depth less the hooks behind it. */
export function skadisHolderDepth(depth: number, clearance?: number) {
  return Math.max(MIN_SKADIS_WIDTH, depth - skadisHookDepth(clearance));
}

/** The shape's depth for a bin or cup this deep. */
export function skadisDepthForHolder(holder: number, clearance?: number) {
  return Math.max(MIN_SKADIS_WIDTH, holder) + skadisHookDepth(clearance);
}

/** How far the bosses hold the board off the wall: the depth less the board, nothing without screw holes. */
export function skadisSpacer(shape: Pick<WorkplaneShape, "depth" | "skadisBoard" | "skadisScrewHoles">) {
  if (shape.skadisScrewHoles === false) return 0;
  return clamp((shape.depth ?? 0) - normalizeSkadisBoard(shape.skadisBoard), 0, MAX_SKADIS_SPACER);
}

/** The smallest bin or cup: room for the walls round a 1 mm inside, and the hook's height. */
export function skadisMinimumSize(part: SkadisPart, wall?: number) {
  if (part === "hook") return { width: MIN_SKADIS_WIDTH, height: MIN_SKADIS_HEIGHT };
  if (part === "board") return { width: 30, height: 30 };
  const across = 2 * normalizeSkadisWall(wall) + 1;
  return { width: Math.max(MIN_SKADIS_WIDTH, across), height: MIN_SKADIS_HEIGHT };
}

export type SkadisBoardLayout = {
  /** The centres of the slots. */
  slots: Array<{ x: number; y: number }>;
  /** The centres of the screw holes, where a corner column has no slot. */
  screws: Array<{ x: number; y: number }>;
};

/**
 * The board's slots: columns 20 mm apart and places 20 mm apart up each column, centred on the board, with a slot on
 * every second place, the next column's shifted by one. That is the Skådis pattern: in each column the slots are 40 mm
 * apart, and the columns beside it have theirs halfway between. The free places in the four corner columns take the
 * screw holes, as far out as they go.
 */
export function skadisBoardLayout(width: number, height: number, clearance?: number, screws = true): SkadisBoardLayout {
  const gap = normalizeSkadisClearance(clearance);
  const slotWidth = SKADIS_SLOT_WIDTH + 2 * gap;
  const slotHeight = SKADIS_SLOT_HEIGHT + 2 * gap;
  const columns = Math.max(1, Math.floor((width - 2 * BOARD_EDGE - slotWidth) / SKADIS_BOARD_STEP + 1e-9) + 1);
  const places = Math.max(1, Math.floor((height - 2 * BOARD_EDGE - slotHeight) / SKADIS_BOARD_STEP + 1e-9) + 1);
  const xAt = (i: number) => (i - (columns - 1) / 2) * SKADIS_BOARD_STEP;
  const yAt = (k: number) => height / 2 + (k - (places - 1) / 2) * SKADIS_BOARD_STEP;
  const slots: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < columns; i += 1) {
    for (let k = 0; k < places; k += 1) if ((i + k) % 2 === 0) slots.push({ x: xAt(i), y: yAt(k) });
  }
  const found = new Map<string, { x: number; y: number }>();
  if (screws && places >= 2) {
    for (const i of [0, columns - 1]) {
      const low = (i + 1) % 2;
      const high = (places - 1) - ((i + places - 1) % 2 === 1 ? 0 : 1);
      for (const k of [low, high]) {
        if (k < 0 || k >= places) continue;
        found.set(`${i}:${k}`, { x: xAt(i), y: yAt(k) });
      }
    }
  }
  return { slots, screws: [...found.values()] };
}

type Ring = Array<[number, number]>;

/** A rectangle with rounded corners, counter-clockwise; `radii` for the corners at (x0,y0), (x1,y0), (x1,y1), (x0,y1). */
function roundedRectangle(x0: number, y0: number, x1: number, y1: number, radii: [number, number, number, number]): Ring {
  const most = Math.max(0, Math.min(x1 - x0, y1 - y0) / 2 - 1e-3);
  const [a, b, c, d] = radii.map((radius) => clamp(radius, 0, most));
  const ring: Ring = [];
  const arc = (cx: number, cy: number, radius: number, from: number) => {
    if (radius <= 1e-6) {
      ring.push([cx, cy]);
      return;
    }
    const steps = Math.max(4, Math.min(24, Math.ceil(radius * 1.5)));
    for (let step = 0; step <= steps; step += 1) {
      const angle = from + (step / steps) * (Math.PI / 2);
      ring.push([cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)]);
    }
  };
  arc(x0 + a, y0 + a, a, Math.PI);
  arc(x1 - b, y0 + b, b, -Math.PI / 2);
  arc(x1 - c, y1 - c, c, 0);
  arc(x0 + d, y1 - d, d, Math.PI / 2);
  return ring;
}

/** An ellipse round (cx, cy), counter-clockwise. */
function ellipse(cx: number, cy: number, rx: number, ry: number, steps = 96): Ring {
  return Array.from({ length: steps }, (_, step) => {
    const angle = (step / steps) * Math.PI * 2;
    return [cx + rx * Math.cos(angle), cy + ry * Math.sin(angle)] as [number, number];
  });
}

type Solid = ReturnType<ManifoldToplevel["Manifold"]["cube"]>;

/** The parts' fields, held inside their ranges, and where their back lies. */
function skadisPartPlan(options: SkadisGeometryOptions) {
  const part = normalizeSkadisPart(options.skadisPart);
  const wall = normalizeSkadisWall(options.skadisWall);
  const minimum = skadisMinimumSize(part, wall);
  const width = Math.max(minimum.width, options.width);
  const height = Math.max(minimum.height, options.height);
  const gap = normalizeSkadisClearance(options.skadisClearance);
  const floor = Math.min(normalizeSkadisFloor(options.skadisFloor, part), Math.max(0, height - 1));
  const corner = normalizeSkadisCornerRadius(options.skadisCornerRadius);
  const holder = skadisHolderDepth(options.depth ?? 0, gap);
  const depth = part === "board" ? Math.max(normalizeSkadisBoard(options.skadisBoard), options.depth ?? 0) : holder + skadisHookDepth(gap);
  const front = depth / 2;
  return { part, wall, width, height, gap, floor, corner, holder, depth, front, plateBack: front - holder };
}

/** The bin, cup or board drawn plain from boxes, while Manifold is not there yet. */
function skadisPlainBoxes(options: SkadisGeometryOptions): SkadisBox[] {
  const plan = skadisPartPlan(options);
  const { width, height, wall, front, plateBack } = plan;
  if (plan.part === "board") {
    const board = normalizeSkadisBoard(options.skadisBoard);
    return [{ x0: -width / 2, x1: width / 2, y0: 0, y1: height, z0: front - board, z1: front }];
  }
  const floor = Math.max(plan.floor, 0);
  const boxes: SkadisBox[] = [
    { x0: -width / 2, x1: width / 2, y0: 0, y1: height, z0: plateBack, z1: plateBack + wall },
    { x0: -width / 2, x1: width / 2, y0: 0, y1: height, z0: front - wall, z1: front },
    { x0: -width / 2, x1: -width / 2 + wall, y0: 0, y1: height, z0: plateBack, z1: front },
    { x0: width / 2 - wall, x1: width / 2, y0: 0, y1: height, z0: plateBack, z1: front },
  ];
  if (floor > 0) boxes.push({ x0: -width / 2, x1: width / 2, y0: 0, y1: floor, z0: plateBack, z1: front });
  return [...boxes, ...skadisHookBoxes(width, height, plateBack, plan.gap)];
}

/**
 * The bin, cup or board as one Manifold body. Footprints in the floor plane (x, z) are extruded upwards; the board's
 * outline in its own plane (x, y) is extruded through its thickness.
 */
function skadisPartSolid(runtime: ManifoldToplevel, options: SkadisGeometryOptions, keep: <T extends { delete: () => void }>(value: T) => T): Solid {
  const { Manifold, CrossSection } = runtime;
  const plan = skadisPartPlan(options);
  const { width, height, wall, front, plateBack, holder, corner, gap } = plan;
  // A ring in the floor plane, as (x, -z) so that it stands upright after the turn below, counter-clockwise.
  const standing = (ring: Ring, from: number, to: number) => {
    const flat: Ring = ring.map(([x, z]) => [x, -z]);
    const area = flat.reduce((sum, [x, y], index) => {
      const [nx, ny] = flat[(index + 1) % flat.length];
      return sum + x * ny - nx * y;
    }, 0);
    if (area < 0) flat.reverse();
    return keep(keep(keep(Manifold.extrude([flat], to - from)).rotate([-90, 0, 0])).translate([0, from, 0]));
  };
  const cube = (box: SkadisBox) => keep(keep(Manifold.cube([box.x1 - box.x0, box.y1 - box.y0, box.z1 - box.z0])).translate([box.x0, box.y0, box.z0]));
  const hooks = () => skadisHookBoxes(width, height, plateBack, gap, 0.01).map(cube);

  if (plan.part === "board") {
    const board = normalizeSkadisBoard(options.skadisBoard);
    const spacer = skadisSpacer({ depth: plan.depth, skadisBoard: board, skadisScrewHoles: options.skadisScrewHoles });
    const layout = skadisBoardLayout(width, height, gap, options.skadisScrewHoles !== false);
    const outline = roundedRectangle(-width / 2, 0, width / 2, height, [corner, corner, corner, corner]);
    let body = keep(keep(Manifold.extrude([outline], board)).translate([0, 0, front - board]));
    const slotWidth = SKADIS_SLOT_WIDTH + 2 * gap;
    const slotHeight = SKADIS_SLOT_HEIGHT + 2 * gap;
    if (layout.slots.length > 0) {
      const rings = layout.slots.map(({ x, y }) => roundedRectangle(x - slotWidth / 2, y - slotHeight / 2, x + slotWidth / 2, y + slotHeight / 2, [slotWidth / 2, slotWidth / 2, slotWidth / 2, slotWidth / 2]));
      const section = keep(new CrossSection(rings, "Positive"));
      body = keep(body.subtract(keep(keep(Manifold.extrude(section, board + 2)).translate([0, 0, front - board - 1]))));
    }
    if (layout.screws.length > 0) {
      const back = front - board - spacer;
      const bosses = spacer > 0 ? layout.screws.map(({ x, y }) => keep(keep(Manifold.cylinder(spacer + 0.01, SKADIS_BOSS_DIAMETER / 2, SKADIS_BOSS_DIAMETER / 2, 48)).translate([x, y, back]))) : [];
      if (bosses.length > 0) body = keep(Manifold.union([body, ...bosses]));
      const sink = (SKADIS_SCREW_HEAD - SKADIS_SCREW_HOLE) / 2;
      const holes = layout.screws.flatMap(({ x, y }) => [
        keep(keep(Manifold.cylinder(plan.depth + 2, SKADIS_SCREW_HOLE / 2, SKADIS_SCREW_HOLE / 2, 32)).translate([x, y, back - 1])),
        // The countersink at the front, 90°, for the screw's head to sit flush.
        keep(keep(Manifold.cylinder(sink + 0.01, SKADIS_SCREW_HOLE / 2, SKADIS_SCREW_HEAD / 2 + 0.01, 32)).translate([x, y, front - sink])),
      ]);
      body = keep(body.subtract(keep(Manifold.union(holes))));
    }
    return body;
  }

  if (plan.part === "bin") {
    // A box open at the top, its back flat against the board and its front corners rounded.
    const outer = roundedRectangle(-width / 2, plateBack, width / 2, front, [0, 0, corner, corner]);
    let body = standing(outer, 0, height);
    if (width - 2 * wall >= 0.5 && holder - 2 * wall >= 0.5) {
      const innerCorner = Math.max(0, corner - wall);
      const inner = roundedRectangle(-width / 2 + wall, plateBack + wall, width / 2 - wall, front - wall, [0, 0, innerCorner, innerCorner]);
      body = keep(body.subtract(standing(inner, plan.floor, height + 1)));
    }
    return keep(Manifold.union([body, ...hooks()]));
  }

  // A round cup in front of a back as wide as it is, the hooks on the back. Wider than deep, or deeper, it is an oval.
  const middle = plateBack + holder / 2;
  const back = Math.max(wall, 3);
  const plate = standing(roundedRectangle(-width / 2, plateBack, width / 2, plateBack + back, [0, 0, 0, 0]), 0, height);
  const cup = standing(ellipse(0, middle, width / 2, holder / 2), 0, height);
  let body = keep(Manifold.union([plate, cup]));
  if (width / 2 - wall >= 0.25 && holder / 2 - wall >= 0.25) {
    const hollow = keep(standing(ellipse(0, middle, width / 2 - wall, holder / 2 - wall), plan.floor > 0 ? plan.floor : -1, height + 1).subtract(plate));
    body = keep(body.subtract(hollow));
  }
  return keep(Manifold.union([body, ...hooks()]));
}

function geometryFromSolid(solid: Solid) {
  const mesh = solid.getMesh();
  const positions: number[] = [];
  for (let t = 0; t < mesh.triVerts.length; t += 1) {
    const i = mesh.triVerts[t] * mesh.numProp;
    positions.push(mesh.vertProperties[i], mesh.vertProperties[i + 1], mesh.vertProperties[i + 2]);
  }
  const raw = new THREE.BufferGeometry();
  raw.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  return raw;
}

/** The bin, cup or board; plain from boxes until Manifold has loaded, and when it cannot build the body. */
function createSkadisPartGeometry(options: SkadisGeometryOptions): THREE.BufferGeometry {
  const runtime = loadedManifoldRuntime();
  if (!runtime) requestManifoldRuntime();
  if (runtime) {
    const made: Array<{ delete: () => void }> = [];
    const keep = <T extends { delete: () => void }>(value: T) => {
      made.push(value);
      return value;
    };
    try {
      const solid = skadisPartSolid(runtime, options, keep);
      if (solid.status() === "NoError" && !solid.isEmpty()) {
        const raw = geometryFromSolid(solid);
        const geometry = toCreasedNormals(raw, THREE.MathUtils.degToRad(30));
        raw.dispose();
        geometry.computeBoundingBox();
        return geometry;
      }
    } catch {
      // Drawn plain below rather than not at all.
    } finally {
      new Set(made).forEach((value) => value.delete());
    }
  }
  const indexed = boxesToGeometry(skadisPlainBoxes(options));
  const geometry = toCreasedNormals(indexed, THREE.MathUtils.degToRad(30));
  indexed.dispose();
  geometry.computeBoundingBox();
  return geometry;
}

/** Whether the part is built by Manifold, so that it is drawn again once Manifold has loaded. */
export function skadisNeedsKernel(part?: string | null) {
  return normalizeSkadisPart(part) !== "hook";
}

/** A closed, watertight Skådis hook, bin, cup or board from y = 0 to y = height, centred in x and z. */
export function createSkadisGeometry(options: SkadisGeometryOptions): THREE.BufferGeometry {
  if (skadisNeedsKernel(options.skadisPart)) return createSkadisPartGeometry(options);
  const indexed = boxesToGeometry(skadisBoxes(options));
  const geometry = toCreasedNormals(indexed, THREE.MathUtils.degToRad(30));
  indexed.dispose();
  geometry.computeBoundingBox();
  return geometry;
}
