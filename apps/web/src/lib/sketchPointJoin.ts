import { isConstructionSegment } from "@/lib/sketchConstruction";
import { findReversibleCurveChain, oneSidedStrokeAnchorIds, reverseCurveChainInPlace, type CurveHandleSlot } from "@/lib/sketchCurveChain";
import { cloneSketchProfile, withoutSmoothSidesAt } from "@/lib/sketchSmoothHandles";
import type { SketchPoint, SketchProfile, SketchSegment } from "@/types/layerling";

/*
 * Closing a gap by dragging (#698). Delete a side of a hexagon and two open ends are left; drag one
 * onto the other and they become one point, so the outline is closed again. Before, the two stayed
 * separate points lying on top of each other, and the sketch never counted as closed.
 *
 * Only an open end (a point with one side) joins another open end. A side that is already between
 * the two would be left with no length, so those two are left alone.
 *
 * The outline and the construction lines are counted apart, as everywhere else in a sketch: the end of
 * an outline is open whether or not a construction line ends there too, and it joins the open end of an
 * outline only. A construction line whose end lies free joins the free end of another construction line.
 */

/** Distance in mm within which two open ends count as lying on the same spot (matches sketchMirror's ON_AXIS). */
export const OPEN_END_JOIN_TOLERANCE = 0.001;

function sidesOf(profile: SketchProfile, pointId: string, construction: boolean) {
  return profile.segments.filter((segment) =>
    (segment.startId === pointId || segment.endId === pointId) && isConstructionSegment(segment) === construction);
}

/** Whether the point is an end of construction lines only: it then joins by them, any other point by its outline. */
function joinsByConstruction(profile: SketchProfile, pointId: string) {
  return sidesOf(profile, pointId, false).length === 0 && sidesOf(profile, pointId, true).length > 0;
}

const isLine = (segment: SketchSegment) => (segment.kind ?? "line") === "line";
const otherEndOf = (segment: SketchSegment, pointId: string) => (segment.startId === pointId ? segment.endId : segment.startId);
const wouldDuplicateStraightSide = (draggedSide: SketchSegment, targetSide: SketchSegment, draggedId: string, targetId: string) =>
  isLine(draggedSide) && isLine(targetSide) && otherEndOf(draggedSide, draggedId) === otherEndOf(targetSide, targetId);

function mergeIncidentCurveHandles(
  dragged: SketchPoint,
  targetPoint: SketchPoint,
  draggedSide: SketchSegment,
  draggedStarts: boolean,
  draggedIncident: Iterable<SketchSegment>,
  targetIncident: Iterable<SketchSegment>,
): SketchPoint | null {
  let extraOut = false;
  let extraIn = false;
  let collapsedBridgeOut = false;
  let collapsedBridgeIn = false;
  for (const seg of draggedIncident) {
    if (seg.id === draggedSide.id) continue;
    const collapses = (seg.startId === dragged.id && seg.endId === targetPoint.id)
      || (seg.endId === dragged.id && seg.startId === targetPoint.id);
    if (collapses) {
      if (!isLine(seg)) {
        if (seg.startId === targetPoint.id) collapsedBridgeOut = true;
        if (seg.endId === targetPoint.id) collapsedBridgeIn = true;
      }
      continue;
    }
    if (!isLine(seg)) {
      if (seg.startId === dragged.id) extraOut = true;
      if (seg.endId === dragged.id) extraIn = true;
    }
  }
  let targetHoldsOut = !isLine(draggedSide) && draggedStarts;
  let targetHoldsIn = !isLine(draggedSide) && !draggedStarts;
  for (const seg of targetIncident) {
    const collapses = (seg.startId === dragged.id && seg.endId === targetPoint.id)
      || (seg.endId === dragged.id && seg.startId === targetPoint.id);
    if (collapses || isLine(seg)) continue;
    if (seg.startId === targetPoint.id) targetHoldsOut = true;
    if (seg.endId === targetPoint.id) targetHoldsIn = true;
  }
  if ((extraOut && targetHoldsOut) || (extraIn && targetHoldsIn)) return null;
  // Only a surviving curve bends by a handle; dangling handles from straight sides stay behind.
  const draggedHandle = isLine(draggedSide) ? undefined : draggedStarts ? dragged.handleOut : dragged.handleIn;
  const merged: SketchPoint = { ...targetPoint };
  if (collapsedBridgeOut && !targetHoldsOut && !extraOut) delete merged.handleOut;
  if (collapsedBridgeIn && !targetHoldsIn && !extraIn) delete merged.handleIn;
  if (draggedHandle) {
    if (draggedStarts) merged.handleOut = { ...draggedHandle };
    else merged.handleIn = { ...draggedHandle };
  }
  if (extraOut && dragged.handleOut) merged.handleOut = { ...dragged.handleOut };
  if (extraIn && dragged.handleIn) merged.handleIn = { ...dragged.handleIn };
  if (merged.handleIn && merged.handleOut) merged.mode = "split";
  return merged;
}

type OpenEndSearchOptions = {
  allowedTargetIds?: ReadonlySet<string>;
  excludeTarget?: (target: SketchPoint) => boolean;
  tolerance?: number;
};

/** All open ends that `pointId` lies on within `tolerance`, closest first. */
function openEndsUnder(profile: SketchProfile, pointId: string, options?: OpenEndSearchOptions): SketchPoint[] {
  const dragged = profile.points.find((point) => point.id === pointId);
  if (!dragged || dragged.locked) return [];
  const construction = joinsByConstruction(profile, pointId);
  const draggedSides = sidesOf(profile, pointId, construction);
  if (draggedSides.length !== 1) return [];
  const joining = draggedSides[0];
  const tolerance = options?.tolerance ?? OPEN_END_JOIN_TOLERANCE;
  const matches: Array<{ point: SketchPoint; distance: number }> = [];
  for (const point of profile.points) {
    if (point.id === pointId || point.locked) continue;
    if (options?.allowedTargetIds && !options.allowedTargetIds.has(point.id)) continue;
    if (options?.excludeTarget?.(point)) continue;
    const distance = Math.hypot(point.x - dragged.x, point.z - dragged.z);
    if (!(distance <= tolerance)) continue;
    if (joinsByConstruction(profile, point.id) !== construction) continue;
    const sides = sidesOf(profile, point.id, construction);
    if (sides.length !== 1) continue;
    // A side that runs between the two would shrink to nothing, and two straight sides to the same far point would double up.
    if (sides[0].id === joining.id || wouldDuplicateStraightSide(joining, sides[0], pointId, point.id)) continue;
    matches.push({ point, distance });
  }
  matches.sort((a, b) => a.distance - b.distance);
  return matches.map((entry) => entry.point);
}

/** The open end another open end was dragged onto, or null. */
export function openEndUnder(profile: SketchProfile, pointId: string, options?: OpenEndSearchOptions): SketchPoint | null {
  return openEndsUnder(profile, pointId, options)[0] ?? null;
}

/**
 * The other open ends of the sketch: where a dragged open end snaps to. They are the ends of the outline, or the
 * free ends of the construction lines when the dragged point is one of those.
 */
export function openEndPoints(profile: SketchProfile, exceptPointId?: string | null): { x: number; z: number }[] {
  const construction = Boolean(exceptPointId) && joinsByConstruction(profile, exceptPointId as string);
  const solidEnds = new Set<string>();
  const used = new Map<string, number>();
  profile.segments.forEach((segment) => {
    if (!isConstructionSegment(segment)) {
      solidEnds.add(segment.startId);
      solidEnds.add(segment.endId);
    }
    if (isConstructionSegment(segment) !== construction) return;
    used.set(segment.startId, (used.get(segment.startId) ?? 0) + 1);
    used.set(segment.endId, (used.get(segment.endId) ?? 0) + 1);
  });
  return profile.points
    .filter((point) => point.id !== exceptPointId && !point.locked && used.get(point.id) === 1 && !(construction && solidEnds.has(point.id)))
    .map((point) => ({ x: point.x, z: point.z }));
}

/** Whether `a` and `b` belong to the same connected component of solid segments (so joining them closes a loop). */
function inSameSolidComponent(profile: SketchProfile, a: string, b: string): boolean {
  const visited = new Set<string>([a]);
  const queue = [a];
  while (queue.length > 0) {
    const id = queue.pop()!;
    for (const segment of profile.segments) {
      if (isConstructionSegment(segment)) continue;
      const next = segment.startId === id ? segment.endId : segment.endId === id ? segment.startId : null;
      if (!next || visited.has(next)) continue;
      if (next === b) return true;
      visited.add(next);
      queue.push(next);
    }
  }
  return false;
}

/**
 * Segment ids that must keep their direction when reversing one of two meeting curves on a one-sided
 * stroked profile (#3115): when joining closes a loop, stroke.side no longer applies; when joining
 * two open paths into one open path, only the earlier-drawn path's anchor determines the stroke side.
 */
function protectedAnchorsForJoin(profile: SketchProfile, pointA: string, pointB: string, construction: boolean): ReadonlySet<string> {
  if (construction || !profile.stroke?.side) return new Set();
  if (inSameSolidComponent(profile, pointA, pointB)) return new Set();
  const anchors = oneSidedStrokeAnchorIds(profile);
  if (anchors.size === 0) return anchors;
  const segmentOrder = new Map<string, number>();
  profile.segments.forEach((segment, index) => segmentOrder.set(segment.id, index));
  const componentAnchor = (startId: string): { id: string; index: number } | null => {
    const visited = new Set<string>([startId]);
    const queue = [startId];
    let bestId: string | null = null;
    let bestIndex = Number.POSITIVE_INFINITY;
    while (queue.length > 0) {
      const id = queue.pop()!;
      for (const segment of profile.segments) {
        if (isConstructionSegment(segment)) continue;
        if (segment.startId !== id && segment.endId !== id) continue;
        if (anchors.has(segment.id)) {
          const idx = segmentOrder.get(segment.id) ?? Number.POSITIVE_INFINITY;
          if (idx < bestIndex) {
            bestIndex = idx;
            bestId = segment.id;
          }
        }
        const other = segment.startId === id ? segment.endId : segment.startId;
        if (!visited.has(other)) {
          visited.add(other);
          queue.push(other);
        }
      }
    }
    return bestId ? { id: bestId, index: bestIndex } : null;
  };
  const anchorA = componentAnchor(pointA);
  const anchorB = componentAnchor(pointB);
  const protectedIds = new Set<string>();
  if (anchorA && anchorB) {
    protectedIds.add(anchorA.index <= anchorB.index ? anchorA.id : anchorB.id);
  } else if (anchorA) {
    protectedIds.add(anchorA.id);
  } else if (anchorB) {
    protectedIds.add(anchorB.id);
  }
  return protectedIds;
}

/**
 * The dragged open end becomes the open end it lies on. Null when there is nothing to join, or the
 * two sides would have to bend from the same handle and neither curve chain can be reversed.
 */
export function joinOpenEnds(
  profile: SketchProfile,
  pointId: string,
  options?: { targetId?: string; tolerance?: number; merged?: Map<string, string> },
): SketchProfile | null {
  const target = options?.targetId
    ? openEndsUnder(profile, pointId, { allowedTargetIds: new Set([options.targetId]), tolerance: options.tolerance })[0] ?? null
    : openEndUnder(profile, pointId, { tolerance: options?.tolerance });
  if (!target) return null;

  let working = profile;
  const construction = joinsByConstruction(working, pointId);
  let dragged = working.points.find((point) => point.id === pointId)!;
  let targetPoint = working.points.find((point) => point.id === target.id)!;
  let draggedSide = sidesOf(working, pointId, construction)[0];
  let targetSide = sidesOf(working, target.id, construction)[0];
  let draggedStarts = draggedSide.startId === dragged.id;
  let targetStarts = targetSide.startId === targetPoint.id;

  const draggedIndex = working.segments.indexOf(draggedSide);
  const targetIndex = working.segments.indexOf(targetSide);

  if (draggedStarts === targetStarts && !isLine(draggedSide) && !isLine(targetSide)) {
    // Both curves start here, or both end here: reverse the connected curve chain on one side so the
    // two curves use opposite handle slots while keeping exact geometry (#3360). Prefer the later-drawn
    // side so an open stroked line's first-drawn direction stays put (#3115).
    const slot: CurveHandleSlot = draggedStarts ? "handleOut" : "handleIn";
    const protectedIds = protectedAnchorsForJoin(working, dragged.id, targetPoint.id, construction);
    const preferTarget = draggedIndex >= 0 && targetIndex >= 0 && draggedIndex < targetIndex;
    const attempts: Array<{ point: SketchPoint; otherPoint: SketchPoint; otherSide: SketchSegment }> = preferTarget
      ? [
        { point: targetPoint, otherPoint: dragged, otherSide: draggedSide },
        { point: dragged, otherPoint: targetPoint, otherSide: targetSide },
      ]
      : [
        { point: dragged, otherPoint: targetPoint, otherSide: targetSide },
        { point: targetPoint, otherPoint: dragged, otherSide: draggedSide },
      ];
    let reversed = false;
    for (const attempt of attempts) {
      const chain = findReversibleCurveChain(working, attempt.point.id, slot, {
        excludeSegmentIds: new Set([attempt.otherSide.id]),
        forbiddenPointIds: new Set([attempt.otherPoint.id]),
        protectedSegmentIds: protectedIds,
      });
      if (!chain) continue;
      working = cloneSketchProfile(working);
      reverseCurveChainInPlace(working, chain, { pointId: attempt.point.id, slot });
      reversed = true;
      break;
    }
    if (!reversed) return null;
    dragged = working.points.find((point) => point.id === pointId)!;
    targetPoint = working.points.find((point) => point.id === target.id)!;
    draggedSide = sidesOf(working, pointId, construction)[0];
    targetSide = sidesOf(working, target.id, construction)[0];
    draggedStarts = draggedSide.startId === dragged.id;
    targetStarts = targetSide.startId === targetPoint.id;
  } else if (draggedStarts === targetStarts && isLine(draggedSide) !== isLine(targetSide) && !construction && working.stroke?.side) {
    // On a one-sided stroked open path, turning a protected straight anchor would mirror the stroke (#3115);
    // reverse the meeting curve chain instead so the anchor keeps its drawn direction.
    const protectedIds = protectedAnchorsForJoin(working, dragged.id, targetPoint.id, construction);
    const straightSide = isLine(draggedSide) ? draggedSide : targetSide;
    if (protectedIds.has(straightSide.id)) {
      const curvePoint = isLine(draggedSide) ? targetPoint : dragged;
      const straightPoint = isLine(draggedSide) ? dragged : targetPoint;
      const slot: CurveHandleSlot = draggedStarts ? "handleOut" : "handleIn";
      const chain = findReversibleCurveChain(working, curvePoint.id, slot, {
        excludeSegmentIds: new Set([straightSide.id]),
        forbiddenPointIds: new Set([straightPoint.id]),
        protectedSegmentIds: protectedIds,
      });
      if (!chain) return null;
      working = cloneSketchProfile(working);
      reverseCurveChainInPlace(working, chain, { pointId: curvePoint.id, slot });
      dragged = working.points.find((point) => point.id === pointId)!;
      targetPoint = working.points.find((point) => point.id === target.id)!;
      draggedSide = sidesOf(working, pointId, construction)[0];
      targetSide = sidesOf(working, target.id, construction)[0];
      draggedStarts = draggedSide.startId === dragged.id;
      targetStarts = targetSide.startId === targetPoint.id;
    }
  }

  // Both start here, or both end here: the straight one is turned round, so the outline runs on in one direction
  // and the point keeps a free handle for each side. When both are straight, turn the later-drawn one so an open
  // line's first-drawn direction stays put (#3115).
  const turns = draggedStarts !== targetStarts
    ? null
    : isLine(draggedSide) && isLine(targetSide)
      ? (draggedIndex >= 0 && targetIndex >= 0 && draggedIndex < targetIndex ? targetSide : draggedSide)
      : isLine(draggedSide)
        ? draggedSide
        : targetSide;
  const draggedIncident = working.segments.filter((segment) => segment.startId === pointId || segment.endId === pointId);
  const targetIncident = working.segments.filter((segment) => segment.startId === targetPoint.id || segment.endId === targetPoint.id);
  const merged = mergeIncidentCurveHandles(dragged, targetPoint, draggedSide, draggedStarts, draggedIncident, targetIncident);
  if (!merged) return null;
  const result: SketchProfile = {
    ...working,
    points: working.points.filter((point) => point.id !== pointId).map((point) => (point.id === targetPoint.id ? merged : point)),
    segments: working.segments.flatMap((segment) => {
      const joined = {
        ...segment,
        startId: segment.startId === pointId ? targetPoint.id : segment.startId,
        endId: segment.endId === pointId ? targetPoint.id : segment.endId,
      };
      // A construction line that ran between the two open ends collapses to zero length once they merge.
      if (joined.startId === joined.endId) return [];
      return [segment.id === turns?.id ? { ...joined, startId: joined.endId, endId: joined.startId } : joined];
    }),
  };
  withoutSmoothSidesAt(result, new Set([targetPoint.id]));
  options?.merged?.set(pointId, targetPoint.id);
  return result;
}

export type JoinPlacedOpenEndsResult = {
  profile: SketchProfile;
  /** Maps each removed (placed) point id to the kept (target) point id it merged into. */
  merged: Map<string, string>;
};

type OpenEndEntry = {
  point: SketchPoint;
  construction: boolean;
  sideId: string;
  order: number;
};

/**
 * Joins open ends from `placedIds` that were just laid onto open ends in `targetIds` (after mirroring,
 * moving, nudging, rotating, or scaling multiple points/lines, #3360). Pairs that already lay on top of
 * each other in `options.before` are left alone. Returns null when nothing joined.
 */
export function joinPlacedOpenEnds(
  profile: SketchProfile,
  placedIds: Iterable<string>,
  targetIds: Iterable<string>,
  options?: { before?: SketchProfile; tolerance?: number },
): JoinPlacedOpenEndsResult | null {
  const placed = [...new Set(placedIds)];
  const placedSet = new Set(placed);
  const targetSet = new Set<string>();
  for (const id of targetIds) {
    if (!placedSet.has(id)) targetSet.add(id);
  }
  if (placed.length === 0 || targetSet.size === 0) return null;

  // Count outline and construction degrees once so closed rings and interior points exit in O(P + S).
  const solidCount = new Map<string, number>();
  const constructionCount = new Map<string, number>();
  const solidSide = new Map<string, SketchSegment>();
  const constructionSide = new Map<string, SketchSegment>();
  for (const segment of profile.segments) {
    const construction = isConstructionSegment(segment);
    const counts = construction ? constructionCount : solidCount;
    const sides = construction ? constructionSide : solidSide;
    counts.set(segment.startId, (counts.get(segment.startId) ?? 0) + 1);
    counts.set(segment.endId, (counts.get(segment.endId) ?? 0) + 1);
    sides.set(segment.startId, segment);
    sides.set(segment.endId, segment);
  }

  const placedOpenById = new Map<string, OpenEndEntry>();
  const targetSolid: OpenEndEntry[] = [];
  const targetConstruction: OpenEndEntry[] = [];
  let hasPlacedSolid = false;
  let hasPlacedConstruction = false;

  for (let order = 0; order < profile.points.length; order += 1) {
    const point = profile.points[order];
    if (point.locked) continue;
    const solid = solidCount.get(point.id) ?? 0;
    let construction: boolean;
    let sideId: string;
    if (solid === 1) {
      construction = false;
      sideId = solidSide.get(point.id)!.id;
    } else if (solid === 0 && constructionCount.get(point.id) === 1) {
      construction = true;
      sideId = constructionSide.get(point.id)!.id;
    } else {
      continue;
    }
    if (placedSet.has(point.id)) {
      placedOpenById.set(point.id, { point, construction, sideId, order });
      if (construction) hasPlacedConstruction = true;
      else hasPlacedSolid = true;
    } else if (targetSet.has(point.id)) {
      const entry: OpenEndEntry = { point, construction, sideId, order };
      if (construction) targetConstruction.push(entry);
      else targetSolid.push(entry);
    }
  }

  const canJoinSolid = hasPlacedSolid && targetSolid.length > 0;
  const canJoinConstruction = hasPlacedConstruction && targetConstruction.length > 0;
  if (!canJoinSolid && !canJoinConstruction) return null;

  const tolerance = options?.tolerance ?? OPEN_END_JOIN_TOLERANCE;
  const cellSize = Math.max(tolerance, 1e-6);
  const cellKey = (cx: number, cz: number) => `${cx},${cz}`;
  const buildGrid = (entries: readonly OpenEndEntry[]) => {
    const grid = new Map<string, OpenEndEntry[]>();
    for (const entry of entries) {
      const cx = Math.floor(entry.point.x / cellSize);
      const cz = Math.floor(entry.point.z / cellSize);
      const key = cellKey(cx, cz);
      const bucket = grid.get(key);
      if (bucket) bucket.push(entry);
      else grid.set(key, [entry]);
    }
    return grid;
  };
  const solidGrid = canJoinSolid ? buildGrid(targetSolid) : null;
  const constructionGrid = canJoinConstruction ? buildGrid(targetConstruction) : null;
  const beforeById = options?.before ? new Map(options.before.points.map((point) => [point.id, point])) : null;

  let current = profile;
  const merged = new Map<string, string>();
  const consumedTargets = new Set<string>();

  // Lazy indexed working state so large batches of joins stay O(K) instead of copying arrays per join.
  let workingPoints: Map<string, SketchPoint> | null = null;
  let workingSegments: Map<string, SketchSegment> | null = null;
  let segmentOrder: Map<string, number> | null = null;
  let incidentSegments: Map<string, Set<string>> | null = null;
  const splitPointIds = new Set<string>();
  let dirty = false;

  const initWorking = () => {
    if (workingPoints) return;
    workingPoints = new Map(current.points.map((point) => [point.id, point]));
    workingSegments = new Map(current.segments.map((segment) => [segment.id, segment]));
    segmentOrder = new Map(current.segments.map((segment, index) => [segment.id, index]));
    incidentSegments = new Map();
    for (const segment of current.segments) {
      let startSet = incidentSegments.get(segment.startId);
      if (!startSet) {
        startSet = new Set();
        incidentSegments.set(segment.startId, startSet);
      }
      startSet.add(segment.id);
      let endSet = incidentSegments.get(segment.endId);
      if (!endSet) {
        endSet = new Set();
        incidentSegments.set(segment.endId, endSet);
      }
      endSet.add(segment.id);
    }
  };

  const materialize = (): SketchProfile => {
    if (!dirty || !workingPoints || !workingSegments) return current;
    const nextProfile: SketchProfile = {
      ...current,
      points: current.points
        .filter((point) => workingPoints!.has(point.id))
        .map((point) => workingPoints!.get(point.id)!),
      segments: current.segments
        .filter((segment) => workingSegments!.has(segment.id))
        .map((segment) => workingSegments!.get(segment.id)!),
    };
    if (splitPointIds.size > 0) {
      withoutSmoothSidesAt(nextProfile, splitPointIds);
      splitPointIds.clear();
    }
    current = nextProfile;
    dirty = false;
    return current;
  };

  for (const pointId of placed) {
    const placedEntry = placedOpenById.get(pointId);
    if (!placedEntry) continue;
    const grid = placedEntry.construction ? constructionGrid : solidGrid;
    if (!grid) continue;

    const px = placedEntry.point.x;
    const pz = placedEntry.point.z;
    const cx = Math.floor(px / cellSize);
    const cz = Math.floor(pz / cellSize);
    const beforePlaced = beforeById?.get(pointId);
    const candidates: Array<{ entry: OpenEndEntry; distance: number }> = [];

    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const bucket = grid.get(cellKey(cx + dx, cz + dz));
        if (!bucket) continue;
        for (const entry of bucket) {
          if (consumedTargets.has(entry.point.id)) continue;
          if (entry.sideId === placedEntry.sideId) continue;
          const distance = Math.hypot(entry.point.x - px, entry.point.z - pz);
          if (!(distance <= tolerance)) continue;
          if (beforePlaced) {
            const beforeTarget = beforeById!.get(entry.point.id);
            if (beforeTarget && Math.hypot(beforePlaced.x - beforeTarget.x, beforePlaced.z - beforeTarget.z) <= tolerance) {
              continue;
            }
          }
          candidates.push({ entry, distance });
        }
      }
    }
    if (candidates.length === 0) continue;
    if (candidates.length > 1) {
      candidates.sort((a, b) => a.distance - b.distance || a.entry.order - b.entry.order);
    }

    for (const candidate of candidates) {
      const targetId = candidate.entry.point.id;
      initWorking();
      const dragged = workingPoints!.get(pointId);
      const targetPoint = workingPoints!.get(targetId);
      const draggedSide = workingSegments!.get(placedEntry.sideId);
      const targetSide = workingSegments!.get(candidate.entry.sideId);
      if (!dragged || !targetPoint || !draggedSide || !targetSide) continue;
      if (draggedSide.id === targetSide.id || wouldDuplicateStraightSide(draggedSide, targetSide, pointId, targetId)) continue;

      const draggedStarts = draggedSide.startId === dragged.id;
      const targetStarts = targetSide.startId === targetPoint.id;

      const needsCurveReversal = draggedStarts === targetStarts && (
        (!isLine(draggedSide) && !isLine(targetSide))
        || (isLine(draggedSide) !== isLine(targetSide) && !placedEntry.construction && Boolean(current.stroke?.side))
      );
      if (needsCurveReversal) {
        // Conflicting curves or protected one-sided stroked anchors need curve-chain reversal: flush and delegate.
        materialize();
        const joined = joinOpenEnds(current, pointId, { targetId, tolerance });
        if (!joined) continue;
        current = joined;
        workingPoints = null;
        workingSegments = null;
        segmentOrder = null;
        incidentSegments = null;
        consumedTargets.add(targetId);
        merged.set(pointId, targetId);
        break;
      }

      const draggedIndex = segmentOrder!.get(draggedSide.id) ?? -1;
      const targetIndex = segmentOrder!.get(targetSide.id) ?? -1;
      const turns = draggedStarts !== targetStarts
        ? null
        : isLine(draggedSide) && isLine(targetSide)
          ? (draggedIndex >= 0 && targetIndex >= 0 && draggedIndex < targetIndex ? targetSide : draggedSide)
          : isLine(draggedSide)
            ? draggedSide
            : targetSide;

      const draggedIncidentIds = incidentSegments!.get(pointId);
      const targetIncidentIds = incidentSegments!.get(targetPoint.id);
      const draggedIncidentList: SketchSegment[] = [];
      if (draggedIncidentIds) {
        for (const segId of draggedIncidentIds) {
          const seg = workingSegments!.get(segId);
          if (seg) draggedIncidentList.push(seg);
        }
      }
      const targetIncidentList: SketchSegment[] = [];
      if (targetIncidentIds) {
        for (const segId of targetIncidentIds) {
          const seg = workingSegments!.get(segId);
          if (seg) targetIncidentList.push(seg);
        }
      }
      const mergedPoint = mergeIncidentCurveHandles(dragged, targetPoint, draggedSide, draggedStarts, draggedIncidentList, targetIncidentList);
      if (!mergedPoint) continue;
      workingPoints!.set(targetPoint.id, mergedPoint);
      workingPoints!.delete(pointId);

      let targetIncident = incidentSegments!.get(targetPoint.id);
      if (!targetIncident) {
        targetIncident = new Set();
        incidentSegments!.set(targetPoint.id, targetIncident);
      }
      const draggedIncident = incidentSegments!.get(pointId);
      if (draggedIncident) {
        for (const segId of draggedIncident) {
          const segment = workingSegments!.get(segId);
          if (!segment) continue;
          const startId = segment.startId === pointId ? targetPoint.id : segment.startId;
          const endId = segment.endId === pointId ? targetPoint.id : segment.endId;
          if (startId === endId) {
            // A construction line that ran between the two open ends collapses to zero length once they merge.
            workingSegments!.delete(segId);
            targetIncident.delete(segId);
            continue;
          }
          const updated: SketchSegment = turns && segId === turns.id
            ? { ...segment, startId: endId, endId: startId }
            : { ...segment, startId, endId };
          workingSegments!.set(segId, updated);
          targetIncident.add(segId);
        }
        incidentSegments!.delete(pointId);
      }
      if (turns && turns.id === targetSide.id) {
        const currentTargetSide = workingSegments!.get(targetSide.id);
        if (currentTargetSide) {
          workingSegments!.set(targetSide.id, {
            ...currentTargetSide,
            startId: currentTargetSide.endId,
            endId: currentTargetSide.startId,
          });
        }
      }
      splitPointIds.add(targetPoint.id);
      dirty = true;
      consumedTargets.add(targetId);
      merged.set(pointId, targetId);
      break;
    }
  }

  return merged.size > 0 ? { profile: materialize(), merged } : null;
}
