import { orderedCadSketchPaths } from "@/lib/sketchCadProfile";
import type { SketchProfile, SketchSegment } from "@/types/layerling";

export type CurveHandleSlot = "handleIn" | "handleOut";

export type ReverseCurveChainOptions = {
  /** Segments ignored when traversing curves (for example the straight segment being curved). */
  excludeSegmentIds?: ReadonlySet<string>;
  /** Points the reversed chain must not touch (for example the other end of a segment being curved). */
  forbiddenPointIds?: ReadonlySet<string>;
  /** Segments that must keep their stored direction (for example anchors of one-sided stroked open paths). */
  protectedSegmentIds?: ReadonlySet<string>;
};

export type ReversibleCurveChain = {
  segmentIds: string[];
  pointIds: string[];
};

const isCurve = (segment: SketchSegment) => (segment.kind ?? "line") !== "line";

/**
 * Segment ids that anchor the direction of one-sided stroked open paths (#3115):
 * the earliest-drawn segment of each open non-construction path when `profile.stroke.side` is set.
 * Reversing one of these would mirror the one-sided stroke to the other side of the line.
 */
export function oneSidedStrokeAnchorIds(profile: SketchProfile): ReadonlySet<string> {
  if (!profile.stroke?.side) return new Set();
  const order = new Map<string, number>();
  profile.segments.forEach((segment, index) => order.set(segment.id, index));
  const anchors = new Set<string>();
  for (const path of orderedCadSketchPaths(profile)) {
    if (path.closed || path.steps.length === 0) continue;
    let bestId = path.steps[0].segment.id;
    let bestIndex = order.get(bestId) ?? Number.POSITIVE_INFINITY;
    for (let i = 1; i < path.steps.length; i += 1) {
      const id = path.steps[i].segment.id;
      const idx = order.get(id) ?? Number.POSITIVE_INFINITY;
      if (idx < bestIndex) {
        bestIndex = idx;
        bestId = id;
      }
    }
    anchors.add(bestId);
  }
  return anchors;
}

/**
 * Finds the connected chain of curves holding `slot` at `pointId` if the whole chain can be reversed
 * without changing geometry: every segment in the chain swaps `startId`/`endId` and every point swaps
 * `handleIn`/`handleOut`. Refuses when the chain branches (more than one curve entering or leaving a
 * point), touches a locked or forbidden point, contains a self-loop, or contains a protected segment.
 */
export function findReversibleCurveChain(
  profile: SketchProfile,
  pointId: string,
  slot: CurveHandleSlot,
  options?: ReverseCurveChainOptions,
): ReversibleCurveChain | null {
  const excluded = options?.excludeSegmentIds;
  const forbidden = options?.forbiddenPointIds;
  const protectedIds = options?.protectedSegmentIds;
  const curves = profile.segments.filter((segment) => isCurve(segment) && !excluded?.has(segment.id));
  const seeds = curves.filter((segment) => (slot === "handleOut" ? segment.startId === pointId : segment.endId === pointId));
  if (seeds.length !== 1) return null;
  // The opposite handle slot at `pointId` must be free, otherwise reversing would collide with another curve there.
  const otherSlot: CurveHandleSlot = slot === "handleOut" ? "handleIn" : "handleOut";
  if (curves.some((segment) => (otherSlot === "handleOut" ? segment.startId === pointId : segment.endId === pointId))) {
    return null;
  }

  const pointById = new Map(profile.points.map((point) => [point.id, point]));
  const curvesAt = new Map<string, SketchSegment[]>();
  for (const segment of curves) {
    const startList = curvesAt.get(segment.startId);
    if (startList) startList.push(segment);
    else curvesAt.set(segment.startId, [segment]);
    if (segment.endId !== segment.startId) {
      const endList = curvesAt.get(segment.endId);
      if (endList) endList.push(segment);
      else curvesAt.set(segment.endId, [segment]);
    }
  }

  const visitedSegments = new Set<string>();
  const visitedPoints = new Set<string>();
  const queue: SketchSegment[] = [seeds[0]];

  while (queue.length > 0) {
    const segment = queue.pop()!;
    if (visitedSegments.has(segment.id)) continue;
    if (segment.startId === segment.endId) return null;
    if (protectedIds?.has(segment.id)) return null;
    visitedSegments.add(segment.id);

    for (const pid of [segment.startId, segment.endId]) {
      if (visitedPoints.has(pid)) continue;
      if (forbidden?.has(pid)) return null;
      const point = pointById.get(pid);
      if (!point || point.locked) return null;
      visitedPoints.add(pid);

      const incident = curvesAt.get(pid) ?? [];
      let inCount = 0;
      let outCount = 0;
      for (const adj of incident) {
        if (adj.startId === pid) outCount += 1;
        if (adj.endId === pid) inCount += 1;
      }
      if (inCount > 1 || outCount > 1) return null;
      for (const adj of incident) {
        if (!visitedSegments.has(adj.id)) queue.push(adj);
      }
    }
  }

  return { segmentIds: [...visitedSegments], pointIds: [...visitedPoints] };
}

/**
 * Reverses every segment in `chain` and swaps `handleIn`/`handleOut` on every point in `chain`,
 * mutating `profile` (a clone) in place. Exact cubic Bezier geometry is preserved.
 */
export function reverseCurveChainInPlace(
  profile: SketchProfile,
  chain: ReversibleCurveChain,
  freedEnd?: { pointId: string; slot: CurveHandleSlot },
): void {
  const segmentSet = new Set(chain.segmentIds);
  const pointSet = new Set(chain.pointIds);
  for (const point of profile.points) {
    if (!pointSet.has(point.id)) continue;
    const oldIn = point.handleIn;
    const oldOut = point.handleOut;
    if (oldOut) point.handleIn = { ...oldOut };
    else delete point.handleIn;
    if (oldIn) point.handleOut = { ...oldIn };
    else delete point.handleOut;
    if (freedEnd && point.id === freedEnd.pointId) {
      delete point[freedEnd.slot];
    }
  }
  for (const segment of profile.segments) {
    if (!segmentSet.has(segment.id)) continue;
    const startId = segment.startId;
    segment.startId = segment.endId;
    segment.endId = startId;
  }
}

/**
 * Finds a usable curve direction between `startId` and `endId` (ignoring `excludeSegmentIds`),
 * reversing a connected curve chain on one side if both directions are currently blocked.
 * When `mutate` is true (default), reverses the chain in place on `profile`.
 */
export function ensureFreeCurveDirection(
  profile: SketchProfile,
  startId: string,
  endId: string,
  excludeSegmentIds: ReadonlySet<string>,
  options?: {
    preferReverse?: boolean;
    allowForward?: boolean;
    allowReverse?: boolean;
    protectedSegmentIds?: ReadonlySet<string>;
    forbiddenPointIds?: ReadonlySet<string>;
    mutate?: boolean;
  },
): "forward" | "reverse" | null {
  const allowForward = options?.allowForward ?? true;
  const allowReverse = options?.allowReverse ?? true;
  const mutate = options?.mutate ?? true;
  const protectedIds = options?.protectedSegmentIds;
  const baseForbidden = options?.forbiddenPointIds;

  const slotHeld = (pointId: string, slot: CurveHandleSlot) => profile.segments.some((entry) =>
    !excludeSegmentIds.has(entry.id) && isCurve(entry) && (slot === "handleOut" ? entry.startId === pointId : entry.endId === pointId));

  const forwardFree = allowForward && !slotHeld(startId, "handleOut") && !slotHeld(endId, "handleIn");
  const reverseFree = allowReverse && !slotHeld(endId, "handleOut") && !slotHeld(startId, "handleIn");
  if (options?.preferReverse) {
    if (reverseFree) return "reverse";
    if (forwardFree) return "forward";
  } else {
    if (forwardFree) return "forward";
    if (reverseFree) return "reverse";
  }

  const withForbidden = (extraId: string) => {
    const set = new Set(baseForbidden ?? []);
    set.add(extraId);
    return set;
  };

  const tryDirection = (fromId: string, toId: string): boolean => {
    const fromHeld = slotHeld(fromId, "handleOut");
    const toHeld = slotHeld(toId, "handleIn");
    if (!fromHeld && !toHeld) return true;
    if (fromHeld && !toHeld) {
      const chain = findReversibleCurveChain(profile, fromId, "handleOut", {
        excludeSegmentIds,
        forbiddenPointIds: withForbidden(toId),
        protectedSegmentIds: protectedIds,
      });
      if (!chain) return false;
      if (mutate) reverseCurveChainInPlace(profile, chain, { pointId: fromId, slot: "handleOut" });
      return true;
    }
    if (!fromHeld && toHeld) {
      const chain = findReversibleCurveChain(profile, toId, "handleIn", {
        excludeSegmentIds,
        forbiddenPointIds: withForbidden(fromId),
        protectedSegmentIds: protectedIds,
      });
      if (!chain) return false;
      if (mutate) reverseCurveChainInPlace(profile, chain, { pointId: toId, slot: "handleIn" });
      return true;
    }
    const chainFrom = findReversibleCurveChain(profile, fromId, "handleOut", {
      excludeSegmentIds,
      forbiddenPointIds: withForbidden(toId),
      protectedSegmentIds: protectedIds,
    });
    const chainTo = findReversibleCurveChain(profile, toId, "handleIn", {
      excludeSegmentIds,
      forbiddenPointIds: withForbidden(fromId),
      protectedSegmentIds: protectedIds,
    });
    if (!chainFrom || !chainTo) return false;
    const fromPoints = new Set(chainFrom.pointIds);
    if (chainTo.pointIds.some((id) => fromPoints.has(id))) return false;
    if (mutate) {
      reverseCurveChainInPlace(profile, chainFrom, { pointId: fromId, slot: "handleOut" });
      reverseCurveChainInPlace(profile, chainTo, { pointId: toId, slot: "handleIn" });
    }
    return true;
  };

  const order: Array<"forward" | "reverse"> = options?.preferReverse ? ["reverse", "forward"] : ["forward", "reverse"];
  for (const dir of order) {
    if (dir === "forward" && allowForward && tryDirection(startId, endId)) return "forward";
    if (dir === "reverse" && allowReverse && tryDirection(endId, startId)) return "reverse";
  }
  return null;
}
