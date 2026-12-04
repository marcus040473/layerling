import type { Manifold } from "manifold-3d";
import { cutAll, cylinderZ, roundTenth } from "@/generators/engine/primitives";
import type { BuildContext, MagnetFloor, Message, ParamDef, ParamValues, PartDefinition, Rule } from "@/generators/types";

/*
 * Magnet pockets: round pockets hidden inside a floor that lies flat on the bed. The print is paused at the top of
 * the pockets, the magnets are laid in, and the print closes them over with a thin layer. That is why only floors take
 * them: a pocket in an upright wall could not be filled during a pause. A floor stays closed underneath too, so the
 * magnets hold metal things lying in the bin without showing.
 */

/** Play around the magnet and above it, so it drops in without force (own). */
const MAGNET_PLAY_DIAMETER = 0.2;
const MAGNET_PLAY_HEIGHT = 0.1;
/** The layer printed over the pocket, and the least floor left under it (own: two layers of 0.2 mm). */
export const MAGNET_COVER = 0.4;
const MAGNET_BASE = 0.4;
/** The least material between two pockets and between a pocket and the floor's edge (own). */
const MAGNET_GAP = 2;

export const MAGNET_PARAMS: readonly ParamDef[] = [
  { kind: "bool", key: "magnets", label: "wallGen.param.magnets", help: "wallGen.help.magnets", default: false, group: "erweitert" },
  { kind: "number", key: "magnetDiameter", label: "wallGen.param.magnetDiameter", unit: "mm", default: 6, min: 2, max: 20, step: 0.5, group: "erweitert", showIf: (p) => p.magnets === true },
  { kind: "number", key: "magnetHeight", label: "wallGen.param.magnetHeight", unit: "mm", default: 3, min: 1, max: 10, step: 0.5, group: "erweitert", showIf: (p) => p.magnets === true },
  { kind: "number", key: "magnetCount", label: "wallGen.param.magnetCount", unit: "-", default: 2, min: 1, max: 12, step: 1, integer: true, group: "erweitert", showIf: (p) => p.magnets === true },
];

/** How thick a floor must be for these magnets: the pocket, the layer over it and the floor under it. */
export function magnetFloorNeeded(p: ParamValues): number {
  return Number(p.magnetHeight) + MAGNET_PLAY_HEIGHT + MAGNET_COVER + MAGNET_BASE;
}

/** Where the pockets' centres go: in rows across the floor, as few rows as fit, evenly spread; null if they do not fit. */
export function magnetLayout(floor: MagnetFloor, p: ParamValues): { x: number; y: number }[] | null {
  const pocket = Number(p.magnetDiameter) + MAGNET_PLAY_DIAMETER;
  const count = Math.max(1, Math.round(Number(p.magnetCount)));
  const lengthY = floor.y1 - floor.y0;
  const lengthX = floor.x1 - floor.x0;
  const perRow = Math.floor((lengthY - MAGNET_GAP) / (pocket + MAGNET_GAP));
  if (perRow < 1) return null;
  const rows = Math.ceil(count / perRow);
  if (rows * (pocket + MAGNET_GAP) + MAGNET_GAP > lengthX + 1e-9) return null;
  const points: { x: number; y: number }[] = [];
  for (let row = 0; row < rows; row += 1) {
    const inRow = Math.min(perRow, count - row * perRow);
    const x = floor.x0 + ((row + 0.5) * lengthX) / rows;
    for (let k = 0; k < inRow; k += 1) points.push({ x, y: floor.y0 + ((k + 0.5) * lengthY) / inRow });
  }
  return points;
}

/** Whether the magnets apply to this part with these values: only where it has a floor for them. */
export function magnetsApply(part: PartDefinition, p: ParamValues): boolean {
  return Boolean(part.magnetFloor?.(p));
}

/** The checks the magnets add: the floor must be thick enough, the pockets must fit, and no drain hole may cross them. */
export function magnetRules(part: PartDefinition): Rule[] {
  const floorOf = (p: ParamValues) => (p.magnets === true ? part.magnetFloor?.(p) ?? null : null);
  return [
    {
      test: (p) => {
        const floor = floorOf(p);
        return !floor || floor.z1 - floor.z0 >= magnetFloorNeeded(p) - 1e-9;
      },
      message: (p) => ({ key: "wallGen.rule.magnetFloorThin", values: { min: roundTenth(magnetFloorNeeded(p)) } }),
      severity: "fehler",
      fields: ["magnetHeight", "floor", "wall"],
    },
    {
      test: (p) => {
        const floor = floorOf(p);
        return !floor || magnetLayout(floor, p) !== null;
      },
      message: () => ({ key: "wallGen.rule.magnetsDontFit" }),
      severity: "fehler",
      fields: ["magnetCount", "magnetDiameter"],
    },
    {
      test: (p) => !floorOf(p) || p.drainHole !== true,
      message: () => ({ key: "wallGen.rule.magnetsAndDrain" }),
      severity: "fehler",
      fields: ["drainHole", "magnets"],
    },
  ];
}

/**
 * Switching the magnets on (or making them taller) makes a bin's floor as thick as they need, so the default magnets
 * work at once instead of ending in a red message about a field folded away under Advanced. Only the floor grows, never
 * a cup's wall, and only within the floor's own range; otherwise the values stay and the rule above says what to do.
 */
export function withRoomForMagnets(part: PartDefinition, p: ParamValues): ParamValues {
  if (p.magnets !== true) return p;
  const floor = part.magnetFloor?.(p);
  if (!floor || floor.field !== "floor") return p;
  const field = part.params.find((param) => param.key === "floor");
  if (!field || field.kind !== "number") return p;
  const needed = Math.ceil((magnetFloorNeeded(p) - 1e-9) * 10) / 10;
  if (!(needed > Number(p.floor)) || needed > field.max) return p;
  return { ...p, floor: needed };
}

/** The height to pause the print at, in mm above the bed, or null without magnets. */
export function magnetPauseHeight(part: PartDefinition, p: ParamValues): number | null {
  if (p.magnets !== true) return null;
  const floor = part.magnetFloor?.(p);
  return floor ? roundTenth(floor.z1 - MAGNET_COVER) : null;
}

/** The note for the print hints: where to pause. */
export function magnetNote(part: PartDefinition, p: ParamValues): Message | null {
  const height = magnetPauseHeight(part, p);
  return height === null ? null : { key: "wallGen.hint.magnetPause", values: { height } };
}

/** The part with its pockets cut in. */
export function addMagnets(ctx: BuildContext, part: PartDefinition, body: Manifold, p: ParamValues): Manifold {
  if (p.magnets !== true) return body;
  const floor = part.magnetFloor?.(p);
  if (!floor) return body;
  const points = magnetLayout(floor, p);
  if (!points) return body;
  const radius = (Number(p.magnetDiameter) + MAGNET_PLAY_DIAMETER) / 2;
  const top = floor.z1 - MAGNET_COVER;
  const bottom = top - Number(p.magnetHeight) - MAGNET_PLAY_HEIGHT;
  return cutAll(ctx, body, points.map((point) => cylinderZ(ctx, radius, point.x, point.y, bottom, top)));
}
