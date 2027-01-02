import { forEachShapeWorldPoint, importedMeshWorldAabb } from "@/lib/editorMeshCore";
import type { PlacementWorkplane } from "@/lib/placementWorkplaneFrame";
import type { WorkplaneShape } from "@/types/layerling";

/**
 * The move that sets pasted parts in the middle of the workplane and drops them onto it (#876): together, as one
 * body, so the parts keep their places to each other. The middle is measured along the workplane's own x and z
 * from its origin (the middle of the plate, or the point picked on a face), and the lowest point goes onto the plane.
 * Null for parts with nothing to measure, so they are pasted where they were.
 */
export function pasteCenteringShift(shapes: WorkplaneShape[], workplane: PlacementWorkplane): { x: number; y: number; z: number } | null {
  const unit = (v: { x: number; y: number; z: number }) => {
    const length = Math.hypot(v.x, v.y, v.z) || 1;
    return { x: v.x / length, y: v.y / length, z: v.z / length };
  };
  const xAxis = unit(workplane.xAxis);
  const yAxis = unit(workplane.normal);
  const zAxis = unit(workplane.zAxis);
  const origin = workplane.origin;
  const axisAlignedBase =
    xAxis.x === 1 && xAxis.y === 0 && xAxis.z === 0
    && yAxis.x === 0 && yAxis.y === 1 && yAxis.z === 0
    && zAxis.x === 0 && zAxis.y === 0 && zAxis.z === 1;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  const ox = origin.x;
  const oy = origin.y;
  const oz = origin.z;
  const xx = xAxis.x, xy = xAxis.y, xz = xAxis.z;
  const yx = yAxis.x, yy = yAxis.y, yz = yAxis.z;
  const zx = zAxis.x, zy = zAxis.y, zz = zAxis.z;
  const visit = (x: number, y: number, z: number) => {
    const dx = x - ox;
    const dy = y - oy;
    const dz = z - oz;
    const px = dx * xx + dy * xy + dz * xz;
    const py = dx * yx + dy * yy + dz * yz;
    const pz = dx * zx + dy * zy + dz * zz;
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (pz < minZ) minZ = pz;
    if (pz > maxZ) maxZ = pz;
  };
  for (let i = 0; i < shapes.length; i += 1) {
    const shape = shapes[i];
    if (axisAlignedBase) {
      const box = importedMeshWorldAabb(shape);
      if (box) {
        const bx0 = box.minX - ox;
        const bx1 = box.maxX - ox;
        const by0 = box.minY - oy;
        const bz0 = box.minZ - oz;
        const bz1 = box.maxZ - oz;
        if (bx0 < minX) minX = bx0;
        if (bx1 > maxX) maxX = bx1;
        if (by0 < minY) minY = by0;
        if (bz0 < minZ) minZ = bz0;
        if (bz1 > maxZ) maxZ = bz1;
        continue;
      }
    }
    forEachShapeWorldPoint(shape, visit);
  }
  if (![minX, maxX, minY, minZ, maxZ].every(Number.isFinite)) return null;
  const [moveX, moveY, moveZ] = [-(minX + maxX) / 2, -minY, -(minZ + maxZ) / 2];
  return {
    x: xAxis.x * moveX + yAxis.x * moveY + zAxis.x * moveZ,
    y: xAxis.y * moveX + yAxis.y * moveY + zAxis.y * moveZ,
    z: xAxis.z * moveX + yAxis.z * moveY + zAxis.z * moveZ,
  };
}

/** The spot "Paste here" and Ctrl+Shift+V set the parts at: a workplane with its origin there; `onPlate` when it is the plate itself. */
export type PasteSpot = PlacementWorkplane & { onPlate?: boolean };

/**
 * The move of "Paste here" and Ctrl+Shift+V (Discussion #2203): as `pasteCenteringShift`, to the spot under the pointer.
 * On the plate with a snap grid set (`gridStep` in millimetres, 0 for off) the parts move by whole steps of it, so the
 * copy of a part that lies on the grid lies on it too, whatever its size (Discussion #3034): with its middle on the
 * grid instead, the sides of a 15 mm part would lie between the lines. The copy is kept as if on the first plate and each
 * plate's grid counts from its own middle, so the steps count from the middle of the plate pasted on (`plateMiddle`).
 * On any other workplane the spot itself has been set on the grid already (`pasteWorkplaneAt`).
 */
export function pasteAtShift(shapes: WorkplaneShape[], at: PasteSpot, gridStep = 0, plateMiddle = { x: 0, z: 0 }) {
  const shift = pasteCenteringShift(shapes, at);
  if (!shift || !(gridStep > 0) || !at.onPlate) return shift;
  const wholeSteps = (move: number, from: number) => Number((from + Math.round((move - from) / gridStep) * gridStep).toFixed(6));
  return { ...shift, x: wholeSteps(shift.x, plateMiddle.x), z: wholeSteps(shift.z, plateMiddle.z) };
}

/** How far a plain paste sets the copies aside along x and z when the spot is taken, at most. */
export const PASTE_NUDGE = 12;
/** The least a plain paste moves the copies when the spot is taken, so a copy never lies unseen on an identical body. */
export const PASTE_NUDGE_MIN = 1;
/** Tolerance (mm / degrees) for deciding whether a scene body already occupies the same spot as a pasted copy (#3373). */
export const PASTE_SAME_TOLERANCE = 1e-3;

/**
 * How far a plain paste moves the copies when their spot is taken (Discussion #1764): half the larger side of what was
 * copied, seen from above, between 1 and 12 mm. A fixed 12 mm set the copy of a 3 mm part far out of view while zoomed
 * in on it; large parts still move the full 12 mm.
 *
 * With a snap grid set (`gridStep` in millimetres, 0 for off) the move is the nearest whole number of its steps, at
 * least one, so the copy of a part that lies on the grid lies on it too (Discussion #3034).
 */
export function pasteNudgeFor(parts: { x: number; z: number; width?: number; depth?: number }[], gridStep = 0) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  parts.forEach((part) => {
    const halfWidth = Math.max(0, part.width ?? 0) / 2;
    const halfDepth = Math.max(0, part.depth ?? 0) / 2;
    minX = Math.min(minX, part.x - halfWidth);
    maxX = Math.max(maxX, part.x + halfWidth);
    minZ = Math.min(minZ, part.z - halfDepth);
    maxZ = Math.max(maxZ, part.z + halfDepth);
  });
  const side = Math.max(maxX - minX, maxZ - minZ);
  const nudge = !Number.isFinite(side) || side <= 0
    ? PASTE_NUDGE
    : Math.round(Math.min(PASTE_NUDGE, Math.max(PASTE_NUDGE_MIN, side / 2)) * 10) / 10;
  if (!(gridStep > 0)) return nudge;
  return Number((Math.max(1, Math.round(nudge / gridStep)) * gridStep).toFixed(6));
}

export type PasteOccupancyBody = {
  kind?: string;
  x: number;
  z: number;
  elevation?: number;
  width?: number;
  depth?: number;
  height?: number;
  rotation?: number;
  rotationX?: number;
  rotationZ?: number;
};

const pasteAngleDiff = (a: number, b: number) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);
const cleanPasteCoord = (value: number) => (Math.abs(value) < 1e-9 ? 0 : Number(value.toFixed(6)));

function sameBodyProfile(a: PasteOccupancyBody, b: PasteOccupancyBody, tol: number): boolean {
  return (a.kind ?? "") === (b.kind ?? "")
    && Math.abs((a.elevation ?? 0) - (b.elevation ?? 0)) <= tol
    && Math.abs((a.width ?? 0) - (b.width ?? 0)) <= tol
    && Math.abs((a.depth ?? 0) - (b.depth ?? 0)) <= tol
    && Math.abs((a.height ?? 0) - (b.height ?? 0)) <= tol
    && pasteAngleDiff(a.rotation ?? 0, b.rotation ?? 0) <= tol
    && pasteAngleDiff(a.rotationX ?? 0, b.rotationX ?? 0) <= tol
    && pasteAngleDiff(a.rotationZ ?? 0, b.rotationZ ?? 0) <= tol;
}

/**
 * Places a plain paste in its final scene coordinates (#3373): exact spot when no identical body of `existing` already
 * lies there, otherwise moved together by whole multiples of `pasteNudgeFor(copies, gridStep)` along +x/+z until free.
 *
 * Uses diagonal bucketing (`x - z`, invariant under equal +x/+z nudges) grouped by `kind` so even scenes with
 * thousands of bodies resolve in one pass without scanning the scene per step.
 */
export function pasteNudged<T extends PasteOccupancyBody>(copies: T[], existing: readonly PasteOccupancyBody[] = [], gridStep = 0): T[] {
  if (copies.length === 0 || existing.length === 0) return copies;
  const nudge = pasteNudgeFor(copies, gridStep);
  if (!(nudge > 0)) return copies;
  const tol = PASTE_SAME_TOLERANCE;
  // Diagonal bucket width must exceed 2 * tol so neighbouring buckets (-1, 0, +1) capture every possible match.
  const bucketWidth = 1;
  const byKindAndDiag = new Map<string, Map<number, PasteOccupancyBody[]>>();
  for (const body of existing) {
    const kind = body.kind ?? "";
    let diagMap = byKindAndDiag.get(kind);
    if (!diagMap) {
      diagMap = new Map();
      byKindAndDiag.set(kind, diagMap);
    }
    const bucket = Math.floor((body.x - body.z) / bucketWidth);
    let list = diagMap.get(bucket);
    if (!list) {
      list = [];
      diagMap.set(bucket, list);
    }
    list.push(body);
  }

  const maxSteps = existing.length * copies.length + 1;
  const blockedSteps = new Set<number>();
  for (const copy of copies) {
    const diagMap = byKindAndDiag.get(copy.kind ?? "");
    if (!diagMap) continue;
    const baseBucket = Math.floor((copy.x - copy.z) / bucketWidth);
    for (let b = baseBucket - 1; b <= baseBucket + 1; b += 1) {
      const candidates = diagMap.get(b);
      if (!candidates) continue;
      for (const body of candidates) {
        const dx = body.x - copy.x;
        const dz = body.z - copy.z;
        if (Math.abs(dx - dz) > 2 * tol) continue;
        if (!sameBodyProfile(copy, body, tol)) continue;
        const lo = Math.max(0, Math.floor((Math.max(dx, dz) - tol) / nudge));
        const hi = Math.min(maxSteps, Math.ceil((Math.min(dx, dz) + tol) / nudge));
        for (let s = lo; s <= hi; s += 1) {
          if (Math.abs(copy.x + s * nudge - body.x) <= tol && Math.abs(copy.z + s * nudge - body.z) <= tol) {
            blockedSteps.add(s);
          }
        }
      }
    }
  }

  let step = 0;
  while (step < maxSteps && blockedSteps.has(step)) step += 1;
  if (step === 0) return copies;
  const shift = step * nudge;
  return copies.map((copy) => ({
    ...copy,
    x: cleanPasteCoord(copy.x + shift),
    z: cleanPasteCoord(copy.z + shift),
  }));
}
