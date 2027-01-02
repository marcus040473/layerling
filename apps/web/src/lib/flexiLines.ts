import { MIN_FLEXI_CLEARANCE, MIN_FOLD_HEIGHT } from "@/lib/flexiJoints";

/**
 * Freehand / custom hinge lines for folding flexi joints (Discussion #3362):
 * Pure 2D geometry, sizing, normalization, live outline validation, and line-editing helpers.
 * Coordinates are in mm from the body's left (X) and front (Y) edges, matching the editor's X/Y axes:
 *   worldX = outline.minX + x
 *   worldZ = outline.maxZ - y
 */

export type FlexiPoint2 = [number, number];

export type FlexiLineSize = "thin" | "medium" | "thick";

export type FlexiLine = {
  from: FlexiPoint2;
  to: FlexiPoint2;
  size?: FlexiLineSize;
  hinges?: number | number[];
};

export type FlexiLineDraft = FlexiLine & {
  id: string;
};

/** Body footprint sliced halfway up (polygons with holes), plus world bounding box. */
export type FlexiOutline = {
  /** Polygons in mm from body left (X) and front (Y) edge. Outer loops CCW, hole loops CW. */
  polygons: FlexiPoint2[][];
  width: number;
  depth: number;
  height: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
};

export type FlexiLineHingeMetrics = {
  W: number;
  E: number;
  R: number;
  pin: number;
  tip: number;
  reach: number;
  g: number;
};

export type FlexiLineIssueCode =
  | "endInside"
  | "missesBody"
  | "hingeOutside"
  | "stretchNoHinge"
  | "notSeparated"
  | "linesCross"
  | "tooLow"
  | "tooNarrow"
  | "reachTooSmall"
  | "locksLinks";

export type FlexiLineIssue = {
  /** 1-based line number. */
  line: number;
  code: FlexiLineIssueCode;
  /** Spot in mm from left/front edge to mark in the 3D view. */
  spot: FlexiPoint2;
  /** 1-based other line number for crossing / locking issues. */
  otherLine?: number;
  /** Current measured height or width, in mm. */
  value?: number;
  /** Minimum needed height or width, in mm. */
  need?: number;
  /** Largest clearance (mm) that would work at the current height and size. */
  maxClearance?: number;
};

export type ResolvedFlexiLine = {
  index: number;
  number: number;
  from: FlexiPoint2;
  to: FlexiPoint2;
  length: number;
  dir: FlexiPoint2;
  /** Angle in degrees in [-180, 180), 0° along +X, 90° along +Y. */
  angleDeg: number;
  size: FlexiLineSize;
  autoSize: boolean;
  metrics: FlexiLineHingeMetrics;
  stretches: [number, number][];
  hinges: number[];
  issue: FlexiLineIssue | null;
};

export const MAX_FLEXI_LINES = 30;
export const MAX_FLEXI_LINE_HINGES = 12;
export const FLEXI_LINE_SIZES: readonly FlexiLineSize[] = ["thin", "medium", "thick"];
export const FLEXI_LINE_PRESET: Record<FlexiLineSize, number> = { thin: 4, medium: 6, thick: 9 };

type RingChunk = { minX: number; maxX: number; minY: number; maxY: number; start: number; end: number };
type RingMeta = { minX: number; maxX: number; minY: number; maxY: number; signedArea: number; chunks: RingChunk[] };

const RING_CHUNK_SIZE = 32;
const RING_BOX_CACHE = new WeakMap<readonly FlexiPoint2[][], RingMeta[]>();

function cleanMm(value: number) {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function finiteNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parsePoint2(value: unknown): FlexiPoint2 | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const x = finiteNumber(value[0]);
  const y = finiteNumber(value[1]);
  if (x === null || y === null) return null;
  return [Object.is(x, -0) ? 0 : x, Object.is(y, -0) ? 0 : y];
}

export function normalizeFlexiLineSize(value: unknown): FlexiLineSize | undefined {
  if (typeof value !== "string") return undefined;
  const lower = value.trim().toLowerCase();
  if (lower === "thin" || lower === "medium" || lower === "thick") return lower;
  return undefined;
}

/** Normalizes `lines` option: drops malformed entries, caps at 30 lines and 12 hinges per line. */
export function normalizeFlexiLines(value: unknown): FlexiLine[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: FlexiLine[] = [];
  for (const entry of value) {
    if (out.length >= MAX_FLEXI_LINES) break;
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const from = parsePoint2(record.from);
    const to = parsePoint2(record.to);
    if (!from || !to) continue;
    const line: FlexiLine = { from, to };
    const size = normalizeFlexiLineSize(record.size);
    if (size) line.size = size;
    if (Array.isArray(record.hinges)) {
      const sorted = record.hinges
        .map((item) => finiteNumber(item))
        .filter((item): item is number => item !== null && item > 0)
        .map((item) => (Object.is(item, -0) ? 0 : item))
        .sort((a, b) => a - b)
        .slice(0, MAX_FLEXI_LINE_HINGES);
      if (sorted.length > 0) line.hinges = sorted;
    } else {
      const count = finiteNumber(record.hinges);
      if (count !== null && count >= 1) {
        line.hinges = clamp(Math.round(count), 1, MAX_FLEXI_LINE_HINGES);
      }
    }
    out.push(line);
  }
  return out.length > 0 ? out : undefined;
}

/** Hinge geometry dimensions for a line (exact port of kernel probe `linien.mjs:size`). */
export function flexiLineHingeSize(height: number, clearance: number, name: FlexiLineSize): FlexiLineHingeMetrics {
  const W = FLEXI_LINE_PRESET[name];
  const R = 0.55 * height;
  const g = clearance * Math.SQRT2;
  let pin = Math.min(0.6 * R, height / 2 - 0.5 - g, 2.5);
  const room = (W - 1.6) / 2 - g;
  if (pin - Math.max(0.2, 0.3 * pin) > room) {
    pin = room >= 0.7 * (0.2 / 0.3) ? room / 0.7 : room + 0.2;
  }
  const tip = Math.max(0.2, 0.3 * pin);
  const E = Math.max(2, 0.4 * W);
  return { W, E, R, pin, tip, reach: pin - tip, g };
}

/** Total knuckle span along the line including the two inner clearances (`linien.mjs:total`). */
export function flexiLineHingeLength(metrics: FlexiLineHingeMetrics, clearance: number) {
  return metrics.W + 2 * metrics.E + 2 * clearance;
}

/** Half-length of a hinge's full clearance footprint along the line (`e0 - c` to `e1 + c`). */
export function flexiLineHingeFootprintHalfLength(metrics: FlexiLineHingeMetrics, clearance: number) {
  return metrics.W / 2 + metrics.E + 2 * clearance;
}

/** Half-width of a hinge's footprint across the line (`D = R + c + 0.6`). */
export function flexiLineHingeFootprintHalfWidth(metrics: FlexiLineHingeMetrics, clearance: number) {
  return metrics.R + clearance + 0.6;
}

/** Half-width of the V-groove strip across the line (with 1 mm z-margin, used for inter-line clearance). */
export function flexiLineGrooveHalfWidth(height: number, clearance: number, swingDeg: number) {
  const a = (swingDeg * Math.PI) / 360;
  const sh = clearance / 2 / Math.cos(a);
  const top = height / 2 + 1;
  return sh + top * Math.tan(a);
}

/** Half-width of the V-groove at the body's top and bottom faces (`w ± height/2`), used for end clearance. */
export function flexiLineGrooveBodyHalfWidth(height: number, clearance: number, swingDeg: number) {
  const a = (swingDeg * Math.PI) / 360;
  const sh = clearance / 2 / Math.cos(a);
  return sh + (height / 2) * Math.tan(a);
}

function pinForReach(reach: number) {
  return reach >= 0.7 * (0.2 / 0.3) ? reach / 0.7 : reach + 0.2;
}

/**
 * Checks whether `height`, `clearance` and `name` produce a captive hinge (`height >= MIN_FOLD_HEIGHT`, `pin > 0`, `reach >= clearance`).
 * When not, returns the minimum height (if increasing height alone can fix it) and/or the largest clearance that would work.
 */
export function flexiLineSizeFeasibility(
  height: number,
  clearance: number,
  name: FlexiLineSize,
): { ok: true; metrics: FlexiLineHingeMetrics } | { ok: false; metrics: FlexiLineHingeMetrics; code: "tooLow" | "reachTooSmall"; needHeight?: number; maxClearance?: number } {
  const metrics = flexiLineHingeSize(height, clearance, name);
  if (height >= MIN_FOLD_HEIGHT - 1e-6 && metrics.pin > 0 && metrics.reach >= clearance - 1e-6) {
    return { ok: true, metrics };
  }
  const W = FLEXI_LINE_PRESET[name];
  // Width limit on clearance: (W - 1.6)/2 - c*sqrt(2) >= c  =>  c <= (W - 1.6) / (2 * (1 + sqrt(2)))
  const widthMaxC = (W - 1.6) / (2 * (1 + Math.SQRT2));
  const needPin = pinForReach(clearance);
  const heightLimited = clearance <= widthMaxC + 1e-6;
  const needHeight = heightLimited
    ? Math.ceil(Math.max(MIN_FOLD_HEIGHT, 2 * (needPin + 0.5 + clearance * Math.SQRT2), needPin / (0.6 * 0.55)) * 10) / 10
    : undefined;

  // Binary search the largest clearance in [MIN_FLEXI_CLEARANCE, clearance] that works at the current height and size.
  let maxClearance: number | undefined;
  if (height >= MIN_FOLD_HEIGHT - 1e-6) {
    const checkMin = flexiLineHingeSize(height, MIN_FLEXI_CLEARANCE, name);
    if (checkMin.pin > 0 && checkMin.reach >= MIN_FLEXI_CLEARANCE - 1e-6) {
      let lo = MIN_FLEXI_CLEARANCE;
      let hi = clearance;
      for (let step = 0; step < 24; step += 1) {
        const mid = (lo + hi) / 2;
        const m = flexiLineHingeSize(height, mid, name);
        if (m.pin > 0 && m.reach >= mid - 1e-6) lo = mid;
        else hi = mid;
      }
      maxClearance = Math.floor(lo * 20) / 20;
      if (maxClearance < MIN_FLEXI_CLEARANCE) maxClearance = Math.floor(lo * 100) / 100;
    }
  }
  const code = height < MIN_FOLD_HEIGHT - 1e-6 || heightLimited ? "tooLow" : "reachTooSmall";
  return { ok: false, metrics, code, needHeight, maxClearance };
}

function getRingBoxes(polygons: readonly FlexiPoint2[][]): RingMeta[] {
  let cached = RING_BOX_CACHE.get(polygons);
  if (cached) return cached;
  cached = polygons.map((ring) => {
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    let area2 = 0;
    const n = ring.length;
    const chunks: RingChunk[] = [];
    for (let start = 0; start < n; start += RING_CHUNK_SIZE) {
      const end = Math.min(n, start + RING_CHUNK_SIZE);
      let cMinX = Number.POSITIVE_INFINITY;
      let cMaxX = Number.NEGATIVE_INFINITY;
      let cMinY = Number.POSITIVE_INFINITY;
      let cMaxY = Number.NEGATIVE_INFINITY;
      for (let i = start; i < end; i += 1) {
        const [x, y] = ring[i];
        const [nx, ny] = ring[(i + 1) % n];
        if (x < cMinX) cMinX = x;
        if (x > cMaxX) cMaxX = x;
        if (nx < cMinX) cMinX = nx;
        if (nx > cMaxX) cMaxX = nx;
        if (y < cMinY) cMinY = y;
        if (y > cMaxY) cMaxY = y;
        if (ny < cMinY) cMinY = ny;
        if (ny > cMaxY) cMaxY = ny;
        area2 += x * ny - nx * y;
      }
      if (cMinX < minX) minX = cMinX;
      if (cMaxX > maxX) maxX = cMaxX;
      if (cMinY < minY) minY = cMinY;
      if (cMaxY > maxY) maxY = cMaxY;
      chunks.push({ minX: cMinX, maxX: cMaxX, minY: cMinY, maxY: cMaxY, start, end });
    }
    return { minX, maxX, minY, maxY, signedArea: area2 / 2, chunks };
  });
  RING_BOX_CACHE.set(polygons, cached);
  return cached;
}

/** Even-odd point-in-polygon test across all outer and hole rings. */
export function pointInOutline(polygons: readonly FlexiPoint2[][], x: number, y: number): boolean {
  const boxes = getRingBoxes(polygons);
  let inside = false;
  for (let r = 0; r < polygons.length; r += 1) {
    const box = boxes[r];
    if (y < box.minY || y > box.maxY || x > box.maxX) continue;
    const ring = polygons[r];
    const n = ring.length;
    if (n < 3) continue;
    for (let c = 0; c < box.chunks.length; c += 1) {
      const ch = box.chunks[c];
      if (y < ch.minY || y > ch.maxY || x > ch.maxX) continue;
      for (let i = ch.start; i < ch.end; i += 1) {
        const a = ring[i];
        const b = ring[(i + 1) % n];
        const yi = a[1];
        const yj = b[1];
        if ((yi > y) !== (yj > y)) {
          const intersectX = a[0] + ((y - yi) * (b[0] - a[0])) / (yj - yi);
          if (x < intersectX) inside = !inside;
        }
      }
    }
  }
  return inside;
}

function pointInRing(ring: readonly FlexiPoint2[], box: RingMeta, x: number, y: number): boolean {
  if (y < box.minY || y > box.maxY || x > box.maxX) return false;
  const n = ring.length;
  if (n < 3) return false;
  let inside = false;
  for (let c = 0; c < box.chunks.length; c += 1) {
    const ch = box.chunks[c];
    if (y < ch.minY || y > ch.maxY || x > ch.maxX) continue;
    for (let i = ch.start; i < ch.end; i += 1) {
      const a = ring[i];
      const b = ring[(i + 1) % n];
      const yi = a[1];
      const yj = b[1];
      if ((yi > y) !== (yj > y)) {
        const intersectX = a[0] + ((y - yi) * (b[0] - a[0])) / (yj - yi);
        if (x < intersectX) inside = !inside;
      }
    }
  }
  return inside;
}

/** True when the segment `p0 -> p1` lies inside or touches/crosses any edge of `polygons`. */
export function segmentTouchesOutline(polygons: readonly FlexiPoint2[][], p0: FlexiPoint2, p1: FlexiPoint2): boolean {
  const mx = (p0[0] + p1[0]) / 2;
  const my = (p0[1] + p1[1]) / 2;
  if (
    pointInOutline(polygons, p0[0], p0[1])
    || pointInOutline(polygons, p1[0], p1[1])
    || pointInOutline(polygons, mx, my)
  ) {
    return true;
  }
  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  const len = Math.hypot(dx, dy);
  if (!(len > 1e-9)) return false;
  const segMinX = Math.min(p0[0], p1[0]) - 1e-5;
  const segMaxX = Math.max(p0[0], p1[0]) + 1e-5;
  const segMinY = Math.min(p0[1], p1[1]) - 1e-5;
  const segMaxY = Math.max(p0[1], p1[1]) + 1e-5;
  const boxes = getRingBoxes(polygons);
  for (let r = 0; r < polygons.length; r += 1) {
    const box = boxes[r];
    if (box.maxX < segMinX || box.minX > segMaxX || box.maxY < segMinY || box.minY > segMaxY) continue;
    const ring = polygons[r];
    const n = ring.length;
    if (n < 3) continue;
    for (let c = 0; c < box.chunks.length; c += 1) {
      const ch = box.chunks[c];
      if (ch.maxX < segMinX || ch.minX > segMaxX || ch.maxY < segMinY || ch.minY > segMaxY) continue;
      for (let i = ch.start; i < ch.end; i += 1) {
        const a = ring[i];
        const b = ring[(i + 1) % n];
        const ex = b[0] - a[0];
        const ey = b[1] - a[1];
        const denom = dx * ey - dy * ex;
        const rx = a[0] - p0[0];
        const ry = a[1] - p0[1];
        if (Math.abs(denom) <= 1e-12) {
          // Collinear overlap check
          const perpDist = Math.abs(rx * dy - ry * dx) / len;
          if (perpDist <= 1e-5) {
            const projA = (rx * dx + ry * dy) / (len * len);
            const projB = ((b[0] - p0[0]) * dx + (b[1] - p0[1]) * dy) / (len * len);
            if (Math.max(projA, projB) >= -1e-6 && Math.min(projA, projB) <= 1 + 1e-6) return true;
          }
          continue;
        }
        const t = (rx * ey - ry * ex) / denom;
        const u = (rx * dy - ry * dx) / denom;
        if (t >= -1e-6 && t <= 1 + 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) {
          return true;
        }
      }
    }
  }
  return false;
}

type OutlineComponents = {
  outerIndices: number[];
  outerHasHoles: boolean[];
};

const COMPONENT_CACHE = new WeakMap<readonly FlexiPoint2[][], OutlineComponents>();

function getOutlineComponents(polygons: readonly FlexiPoint2[][], boxes: RingMeta[]): OutlineComponents {
  const cached = COMPONENT_CACHE.get(polygons);
  if (cached) return cached;
  const outerIndices: number[] = [];
  const holeIndices: number[] = [];
  for (let i = 0; i < boxes.length; i += 1) {
    if (boxes[i].signedArea >= 0) outerIndices.push(i);
    else holeIndices.push(i);
  }
  const outerHasHoles = outerIndices.map(() => false);
  for (const hIdx of holeIndices) {
    const pt = polygons[hIdx][0];
    if (!pt) continue;
    for (let o = 0; o < outerIndices.length; o += 1) {
      const oIdx = outerIndices[o];
      if (pointInRing(polygons[oIdx], boxes[oIdx], pt[0], pt[1])) {
        outerHasHoles[o] = true;
        break;
      }
    }
  }
  const result = { outerIndices, outerHasHoles };
  COMPONENT_CACHE.set(polygons, result);
  return result;
}

function componentOfPoint(polygons: readonly FlexiPoint2[][], boxes: RingMeta[], comps: OutlineComponents, x: number, y: number): number {
  for (let o = 0; o < comps.outerIndices.length; o += 1) {
    const oIdx = comps.outerIndices[o];
    if (pointInRing(polygons[oIdx], boxes[oIdx], x, y)) return o;
  }
  return 0;
}

/**
 * Finds all sub-intervals `[f0, f1]` along one body stretch `[a, b]` where a hinge footprint
 * (`halfLen` along, `halfWidth` across) lies wholly inside `polygons` (sample, then refine).
 */
function findStretchFeasibleIntervals(
  polygons: readonly FlexiPoint2[][],
  from: FlexiPoint2,
  dir: FlexiPoint2,
  lineLength: number,
  stretch: [number, number],
  halfLen: number,
  halfWidth: number,
): [number, number][] {
  const lo = Math.max(stretch[0] + halfLen, halfLen);
  const hi = Math.min(stretch[1] - halfLen, lineLength - halfLen);
  if (lo > hi + 1e-6) return [];
  const fits = (v: number) => rectInOutline(polygons, from, dir, v - halfLen, v + halfLen, halfWidth);
  if (hi - lo <= 1e-4) {
    const mid = (lo + hi) / 2;
    return fits(mid) ? [[mid, mid]] : [];
  }
  const span = hi - lo;
  const samples = Math.min(20, Math.max(8, Math.ceil(span / 2)));
  const vs: number[] = [];
  const ok: boolean[] = [];
  for (let i = 0; i <= samples; i += 1) {
    const v = lo + (span * i) / samples;
    vs.push(v);
    ok.push(fits(v));
  }
  const refineEdge = (bad: number, good: number) => {
    let a = bad;
    let b = good;
    for (let step = 0; step < 6; step += 1) {
      const m = (a + b) / 2;
      if (fits(m)) b = m;
      else a = m;
    }
    return b;
  };
  const intervals: [number, number][] = [];
  let inRun = false;
  let runStart = lo;
  for (let i = 0; i <= samples; i += 1) {
    if (ok[i] && !inRun) {
      runStart = i === 0 ? vs[0] : refineEdge(vs[i - 1], vs[i]);
      inRun = true;
    } else if (!ok[i] && inRun) {
      const runEnd = refineEdge(vs[i], vs[i - 1]);
      intervals.push([runStart, runEnd]);
      inRun = false;
    }
  }
  if (inRun) {
    intervals.push([runStart, vs[samples]]);
  }
  return intervals;
}

function intervalCapacity(interval: [number, number], minGap: number): number {
  const span = interval[1] - interval[0];
  if (span < -1e-6) return 0;
  return 1 + Math.floor(Math.max(0, span + 1e-6) / minGap);
}

function spreadInSingleInterval(f0: number, f1: number, count: number, minGap: number): number[] | null {
  if (count <= 0) return [];
  if (count === 1) return [cleanMm((f0 + f1) / 2)];
  const span = f1 - f0;
  if (span < (count - 1) * minGap - 1e-6) return null;
  // Add a tiny 0.02 mm rounding cushion when room allows so 0.01 mm cleanMm rounding never dips below minGap.
  const targetGap = span >= (count - 1) * (minGap + 0.02) ? minGap + 0.02 : minGap;
  const margin = Math.min(span / (2 * count), Math.max(0, (span - (count - 1) * targetGap) / 2));
  const start = f0 + margin;
  const end = f1 - margin;
  const out: number[] = [];
  for (let j = 0; j < count; j += 1) {
    out.push(cleanMm(start + ((end - start) * j) / (count - 1)));
  }
  return out;
}

function placeHingesInFeasibleIntervals(intervals: readonly [number, number][], count: number, minGap: number): number[] | null {
  if (count <= 0) return [];
  if (intervals.length === 0) return null;
  if (intervals.length === 1) return spreadInSingleInterval(intervals[0][0], intervals[0][1], count, minGap);
  const caps = intervals.map((iv) => intervalCapacity(iv, minGap));
  const totalCap = caps.reduce((acc, c) => acc + c, 0);
  if (totalCap < count) return null;
  if (count === 1) {
    let bestIdx = 0;
    let bestSpan = -1;
    for (let i = 0; i < intervals.length; i += 1) {
      const sp = intervals[i][1] - intervals[i][0];
      if (sp > bestSpan) {
        bestSpan = sp;
        bestIdx = i;
      }
    }
    return spreadInSingleInterval(intervals[bestIdx][0], intervals[bestIdx][1], 1, minGap);
  }
  const counts = intervals.map(() => 0);
  let left = count;
  while (left > 0) {
    let best = -1;
    let bestScore = -1;
    for (let i = 0; i < intervals.length; i += 1) {
      if (counts[i] >= caps[i]) continue;
      const score = (intervals[i][1] - intervals[i][0] + minGap) / (counts[i] + 1);
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (best < 0) return null;
    counts[best] += 1;
    left -= 1;
  }
  const out: number[] = [];
  for (let i = 0; i < intervals.length; i += 1) {
    if (counts[i] === 0) continue;
    const placed = spreadInSingleInterval(intervals[i][0], intervals[i][1], counts[i], minGap);
    if (!placed) return null;
    out.push(...placed);
  }
  out.sort((a, b) => a - b);
  for (let i = 1; i < out.length; i += 1) {
    if (out[i] - out[i - 1] < minGap - 1e-4) return null;
  }
  return out;
}

/** Returns all intervals `[v0, v1]` along segment `from -> to` that lie inside the body outline. */
export function lineBodyStretches(polygons: readonly FlexiPoint2[][], from: FlexiPoint2, to: FlexiPoint2): [number, number][] {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const L = Math.hypot(dx, dy);
  if (!(L > 1e-6)) return [];
  const segMinX = Math.min(from[0], to[0]) - 1e-6;
  const segMaxX = Math.max(from[0], to[0]) + 1e-6;
  const segMinY = Math.min(from[1], to[1]) - 1e-6;
  const segMaxY = Math.max(from[1], to[1]) + 1e-6;
  const boxes = getRingBoxes(polygons);
  const hits: number[] = [0, L];
  for (let r = 0; r < polygons.length; r += 1) {
    const box = boxes[r];
    if (box.maxX < segMinX || box.minX > segMaxX || box.maxY < segMinY || box.minY > segMaxY) continue;
    const ring = polygons[r];
    const n = ring.length;
    if (n < 3) continue;
    for (let c = 0; c < box.chunks.length; c += 1) {
      const ch = box.chunks[c];
      if (ch.maxX < segMinX || ch.minX > segMaxX || ch.maxY < segMinY || ch.minY > segMaxY) continue;
      for (let i = ch.start; i < ch.end; i += 1) {
        const a = ring[i];
        const b = ring[(i + 1) % n];
        const ex = b[0] - a[0];
        const ey = b[1] - a[1];
        const denom = dx * ey - dy * ex;
        if (Math.abs(denom) <= 1e-12) continue;
        const rx = a[0] - from[0];
        const ry = a[1] - from[1];
        const t = (rx * ey - ry * ex) / denom;
        const u = (rx * dy - ry * dx) / denom;
        if (t > 1e-9 && t < 1 - 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) {
          hits.push(t * L);
        }
      }
    }
  }
  hits.sort((a, b) => a - b);
  const stretches: [number, number][] = [];
  const ux = dx / L;
  const uy = dy / L;
  for (let i = 0; i + 1 < hits.length; i += 1) {
    const a = hits[i];
    const b = hits[i + 1];
    if (b - a <= 1e-5) continue;
    const mid = (a + b) / 2;
    if (pointInOutline(polygons, from[0] + ux * mid, from[1] + uy * mid)) {
      const prev = stretches[stretches.length - 1];
      if (prev && Math.abs(prev[1] - a) <= 1e-4) prev[1] = b;
      else stretches.push([a, b]);
    }
  }
  return stretches;
}

/**
 * Checks whether an oriented rectangle in line frame (`v in [v0, v1]`, `u in [-halfAcross, +halfAcross]`)
 * lies wholly inside the outline (no corner outside, no polygon vertex inside, no polygon edge crossing).
 */
export function rectInOutline(
  polygons: readonly FlexiPoint2[][],
  origin: FlexiPoint2,
  dir: FlexiPoint2,
  v0: number,
  v1: number,
  halfAcross: number,
): boolean {
  // Across unit vector u = (dir[1], -dir[0]) (right-handed with v = dir).
  const vx = dir[0];
  const vy = dir[1];
  const ux = vy;
  const uy = -vx;
  const c0x = origin[0] + vx * v0 - ux * halfAcross;
  const c0y = origin[1] + vy * v0 - uy * halfAcross;
  const c1x = origin[0] + vx * v1 - ux * halfAcross;
  const c1y = origin[1] + vy * v1 - uy * halfAcross;
  const c2x = origin[0] + vx * v1 + ux * halfAcross;
  const c2y = origin[1] + vy * v1 + uy * halfAcross;
  const c3x = origin[0] + vx * v0 + ux * halfAcross;
  const c3y = origin[1] + vy * v0 + uy * halfAcross;

  // 1. All 4 corners and centre must be inside the outline.
  if (
    !pointInOutline(polygons, c0x, c0y)
    || !pointInOutline(polygons, c1x, c1y)
    || !pointInOutline(polygons, c2x, c2y)
    || !pointInOutline(polygons, c3x, c3y)
  ) {
    return false;
  }
  const midV = (v0 + v1) / 2;
  if (!pointInOutline(polygons, origin[0] + vx * midV, origin[1] + vy * midV)) return false;

  // 2. Quick AABB of the oriented rectangle in world XY.
  const rectMinX = Math.min(c0x, c1x, c2x, c3x) - 1e-6;
  const rectMaxX = Math.max(c0x, c1x, c2x, c3x) + 1e-6;
  const rectMinY = Math.min(c0y, c1y, c2y, c3y) - 1e-6;
  const rectMaxY = Math.max(c0y, c1y, c2y, c3y) + 1e-6;

  // 3. Transform polygon edges into line frame (u, v) and test against axis-aligned box [-halfAcross, halfAcross] x [v0, v1].
  // Liang-Barsky clipping of each edge to the open/closed box is O(1) and catches both edge crossings and interior holes.
  const boxes = getRingBoxes(polygons);
  const eps = 1e-5;
  const uMin = -halfAcross + eps;
  const uMax = halfAcross - eps;
  const vMin = v0 + eps;
  const vMax = v1 - eps;

  for (let r = 0; r < polygons.length; r += 1) {
    const box = boxes[r];
    if (box.maxX < rectMinX || box.minX > rectMaxX || box.maxY < rectMinY || box.minY > rectMaxY) continue;
    const ring = polygons[r];
    const n = ring.length;
    if (n < 3) continue;
    for (let c = 0; c < box.chunks.length; c += 1) {
      const ch = box.chunks[c];
      if (ch.maxX < rectMinX || ch.minX > rectMaxX || ch.maxY < rectMinY || ch.minY > rectMaxY) continue;
      for (let i = ch.start; i < ch.end; i += 1) {
        const a = ring[i];
        const b = ring[(i + 1) % n];
        const px = a[0] - origin[0];
        const py = a[1] - origin[1];
        const pu = px * ux + py * uy;
        const pv = px * vx + py * vy;
        const qx = b[0] - origin[0];
        const qy = b[1] - origin[1];
        const qu = qx * ux + qy * uy;
        const qv = qx * vx + qy * vy;
        if (!(Math.max(pu, qu) < uMin || Math.min(pu, qu) > uMax || Math.max(pv, qv) < vMin || Math.min(pv, qv) > vMax)) {
          const du = qu - pu;
          const dv = qv - pv;
          let t0 = 0;
          let t1 = 1;
          const clip = (p: number, q: number) => {
            if (Math.abs(p) <= 1e-12) return q >= 0;
            const rVal = q / p;
            if (p < 0) {
              if (rVal > t1) return false;
              if (rVal > t0) t0 = rVal;
            } else {
              if (rVal < t0) return false;
              if (rVal < t1) t1 = rVal;
            }
            return true;
          };
          if (
            clip(-du, pu - uMin)
            && clip(du, uMax - pu)
            && clip(-dv, pv - vMin)
            && clip(dv, vMax - pv)
            && t1 >= t0
          ) {
            return false;
          }
        }
      }
    }
  }
  return true;
}

/** Closest distance and midpoint between two 2D segments `a1-a2` and `b1-b2`. */
function segmentSegmentClosest(a1: FlexiPoint2, a2: FlexiPoint2, b1: FlexiPoint2, b2: FlexiPoint2): { dist: number; spot: FlexiPoint2 } {
  const dax = a2[0] - a1[0];
  const day = a2[1] - a1[1];
  const dbx = b2[0] - b1[0];
  const dby = b2[1] - b1[1];
  const denom = dax * dby - day * dbx;
  if (Math.abs(denom) > 1e-12) {
    const rx = b1[0] - a1[0];
    const ry = b1[1] - a1[1];
    const t = (rx * dby - ry * dbx) / denom;
    const u = (rx * day - ry * dax) / denom;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
      return { dist: 0, spot: [a1[0] + t * dax, a1[1] + t * day] };
    }
  }
  const pointToSeg = (p: FlexiPoint2, s1: FlexiPoint2, s2: FlexiPoint2) => {
    const sx = s2[0] - s1[0];
    const sy = s2[1] - s1[1];
    const len2 = sx * sx + sy * sy;
    const t = len2 > 1e-12 ? clamp(((p[0] - s1[0]) * sx + (p[1] - s1[1]) * sy) / len2, 0, 1) : 0;
    const cx = s1[0] + t * sx;
    const cy = s1[1] + t * sy;
    return { dist: Math.hypot(p[0] - cx, p[1] - cy), spot: [(p[0] + cx) / 2, (p[1] + cy) / 2] as FlexiPoint2 };
  };
  const candidates = [
    pointToSeg(a1, b1, b2),
    pointToSeg(a2, b1, b2),
    pointToSeg(b1, a1, a2),
    pointToSeg(b2, a1, a2),
  ];
  return candidates.reduce((best, item) => (item.dist < best.dist ? item : best));
}

/** True when two lines share the same straight infinite axis (within 1° and 0.5 mm). */
export function areLinesCollinear(a: Pick<FlexiLine, "from" | "to">, b: Pick<FlexiLine, "from" | "to">): boolean {
  const adx = a.to[0] - a.from[0];
  const ady = a.to[1] - a.from[1];
  const aLen = Math.hypot(adx, ady);
  const bdx = b.to[0] - b.from[0];
  const bdy = b.to[1] - b.from[1];
  const bLen = Math.hypot(bdx, bdy);
  if (!(aLen > 1e-6) || !(bLen > 1e-6)) return false;
  const cross = Math.abs((adx * bdy - ady * bdx) / (aLen * bLen));
  if (cross > Math.sin((1 * Math.PI) / 180)) return false;
  const dist1 = Math.abs((b.from[0] - a.from[0]) * ady - (b.from[1] - a.from[1]) * adx) / aLen;
  const dist2 = Math.abs((b.to[0] - a.from[0]) * ady - (b.to[1] - a.from[1]) * adx) / aLen;
  return dist1 <= 0.5 && dist2 <= 0.5;
}

/** Default hinge count for one body stretch: 1 up to ~30 mm, then +1 per 25 mm. */
export function defaultHingeCountForStretch(spanMm: number): number {
  if (!(spanMm > 0)) return 1;
  if (spanMm <= 30) return 1;
  return Math.min(MAX_FLEXI_LINE_HINGES, 1 + Math.ceil((spanMm - 30) / 25));
}

/** Spreads hinges evenly across body stretches, either using automatic counts or a requested total count. */
export function spreadHingesInStretches(stretches: readonly [number, number][], requestedCount?: number): number[] {
  if (!stretches.length) return [];
  const spans = stretches.map(([a, b]) => Math.max(0, b - a));
  let counts: number[];
  if (requestedCount !== undefined && requestedCount >= 1) {
    const total = clamp(Math.round(requestedCount), 1, MAX_FLEXI_LINE_HINGES);
    if (stretches.length === 1) {
      counts = [total];
    } else if (total <= stretches.length) {
      // Put 1 hinge in each of the longest stretches.
      counts = stretches.map(() => 0);
      const order = spans.map((span, i) => ({ span, i })).sort((a, b) => b.span - a.span);
      for (let k = 0; k < total; k += 1) counts[order[k].i] = 1;
    } else {
      counts = stretches.map(() => 1);
      let left = total - stretches.length;
      while (left > 0) {
        let best = 0;
        let bestDensity = -1;
        for (let i = 0; i < stretches.length; i += 1) {
          const density = spans[i] / (counts[i] + 1);
          if (density > bestDensity) {
            bestDensity = density;
            best = i;
          }
        }
        counts[best] += 1;
        left -= 1;
      }
    }
  } else {
    counts = spans.map(defaultHingeCountForStretch);
    let sum = counts.reduce((acc, c) => acc + c, 0);
    while (sum > MAX_FLEXI_LINE_HINGES) {
      let maxIdx = 0;
      for (let i = 1; i < counts.length; i += 1) {
        if (counts[i] > counts[maxIdx]) maxIdx = i;
      }
      if (counts[maxIdx] <= 1) break;
      counts[maxIdx] -= 1;
      sum -= 1;
    }
  }
  const result: number[] = [];
  for (let i = 0; i < stretches.length; i += 1) {
    const [a, b] = stretches[i];
    const k = counts[i];
    for (let j = 0; j < k; j += 1) {
      result.push(cleanMm(a + ((b - a) * (j + 0.5)) / k));
    }
  }
  return result.slice(0, MAX_FLEXI_LINE_HINGES);
}

/**
 * Resolves sizes and hinge positions and runs live 2D checks (1-6, plus simple 4) on `outline`.
 * Pure, synchronous, and designed to stay well under 4 ms on a 2,000-point outline.
 */
export function evaluateFlexiLines(
  outline: FlexiOutline,
  lines: readonly FlexiLine[],
  clearance: number,
  swingDeg: number,
): { resolved: ResolvedFlexiLine[]; issues: FlexiLineIssue[] } {
  const resolved: ResolvedFlexiLine[] = [];
  const issues: FlexiLineIssue[] = [];
  const ringBoxes = getRingBoxes(outline.polygons);
  const comps = getOutlineComponents(outline.polygons, ringBoxes);
  const grooveBodyHalf = flexiLineGrooveBodyHalfWidth(outline.height, clearance, swingDeg);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const number = index + 1;
    const dx = line.to[0] - line.from[0];
    const dy = line.to[1] - line.from[1];
    const length = Math.hypot(dx, dy);
    const dir: FlexiPoint2 = length > 1e-6 ? [dx / length, dy / length] : [1, 0];
    const angleDeg = cleanMm((Math.atan2(dy, dx) * 180) / Math.PI);
    const mid: FlexiPoint2 = [(line.from[0] + line.to[0]) / 2, (line.from[1] + line.to[1]) / 2];
    const stretches = length > 1e-6 ? lineBodyStretches(outline.polygons, line.from, line.to) : [];
    const stretchComps = stretches.map(([a, b]) => {
      const m = (a + b) / 2;
      return componentOfPoint(outline.polygons, ringBoxes, comps, line.from[0] + dir[0] * m, line.from[1] + dir[1] * m);
    });

    const stretchesSatisfied = (hinges: readonly number[]) => {
      if (stretches.length === 0) return false;
      const compHasHinge = new Map<number, boolean>();
      for (let i = 0; i < stretches.length; i += 1) {
        const [a, b] = stretches[i];
        const compId = stretchComps[i];
        const has = hinges.some((v) => v > a && v < b);
        if (has) compHasHinge.set(compId, true);
        else if (!comps.outerHasHoles[compId]) return false;
        else if (!compHasHinge.has(compId)) compHasHinge.set(compId, false);
      }
      for (const has of compHasHinge.values()) {
        if (!has) return false;
      }
      return true;
    };

    // Resolve size and hinge positions.
    const explicitHinges = Array.isArray(line.hinges) ? line.hinges : undefined;
    const requestedCount = typeof line.hinges === "number" ? line.hinges : undefined;
    const autoSize = !line.size;

    const trySize = (candidate: FlexiLineSize) => {
      const feas = flexiLineSizeFeasibility(outline.height, clearance, candidate);
      const halfLen = flexiLineHingeFootprintHalfLength(feas.metrics, clearance);
      const halfWidth = flexiLineHingeFootprintHalfWidth(feas.metrics, clearance);
      const minGap = 2 * halfLen + 0.2;

      if (explicitHinges) {
        const hinges = explicitHinges;
        let allFit = feas.ok && hinges.length > 0 && stretchesSatisfied(hinges);
        if (allFit) {
          for (let h = 0; h < hinges.length; h += 1) {
            const v = hinges[h];
            if (v - halfLen < 0 || v + halfLen > length) {
              allFit = false;
              break;
            }
            if (h > 0 && v - hinges[h - 1] < minGap) {
              allFit = false;
              break;
            }
            if (!rectInOutline(outline.polygons, line.from, dir, v - halfLen, v + halfLen, halfWidth)) {
              allFit = false;
              break;
            }
          }
        }
        return { candidate, feas, hinges, allFit };
      }

      if (!stretches.length || !feas.ok) {
        const hinges = spreadHingesInStretches(stretches, requestedCount);
        return { candidate, feas, hinges, allFit: false };
      }

      // Per stretch, find where a hinge footprint lies wholly in the outline (sample, then refine).
      const stretchIntervals = stretches.map((st) =>
        findStretchFeasibleIntervals(outline.polygons, line.from, dir, length, st, halfLen, halfWidth),
      );
      const stretchCaps = stretchIntervals.map((ivs) => ivs.reduce((acc, iv) => acc + intervalCapacity(iv, minGap), 0));
      const stretchFeasibleSpans = stretchIntervals.map((ivs) => ivs.reduce((acc, iv) => acc + (iv[1] - iv[0]), 0));

      let counts: number[];
      if (requestedCount !== undefined) {
        const total = clamp(Math.round(requestedCount), 1, MAX_FLEXI_LINE_HINGES);
        const totalCap = stretchCaps.reduce((acc, c) => acc + c, 0);
        if (totalCap < total) {
          const fallback = spreadHingesInStretches(stretches, requestedCount);
          return { candidate, feas, hinges: fallback, allFit: false };
        }
        counts = stretches.map(() => 0);
        let left = total;
        // First put 1 hinge in each stretch that has room (longest stretches first if total < stretches.length).
        const order = stretches.map((st, i) => ({ span: st[1] - st[0], i })).sort((a, b) => b.span - a.span);
        for (const item of order) {
          if (left <= 0) break;
          if (stretchCaps[item.i] >= 1) {
            counts[item.i] = 1;
            left -= 1;
          }
        }
        while (left > 0) {
          let best = -1;
          let bestScore = -1;
          for (let i = 0; i < stretches.length; i += 1) {
            if (counts[i] >= stretchCaps[i]) continue;
            const score = (stretchFeasibleSpans[i] + minGap) / (counts[i] + 1);
            if (score > bestScore) {
              bestScore = score;
              best = i;
            }
          }
          if (best < 0) break;
          counts[best] += 1;
          left -= 1;
        }
      } else {
        counts = stretches.map((st, i) => Math.min(defaultHingeCountForStretch(st[1] - st[0]), stretchCaps[i]));
        let sum = counts.reduce((acc, c) => acc + c, 0);
        while (sum > MAX_FLEXI_LINE_HINGES) {
          let maxIdx = 0;
          for (let i = 1; i < counts.length; i += 1) {
            if (counts[i] > counts[maxIdx]) maxIdx = i;
          }
          if (counts[maxIdx] <= 1) break;
          counts[maxIdx] -= 1;
          sum -= 1;
        }
      }

      const hinges: number[] = [];
      let placedOk = true;
      for (let i = 0; i < stretches.length; i += 1) {
        if (counts[i] === 0) continue;
        let k = counts[i];
        let placed = placeHingesInFeasibleIntervals(stretchIntervals[i], k, minGap);
        // For automatic count, step down one hinge at a time if disjoint intervals couldn't pack k hinges.
        while (!placed && requestedCount === undefined && k > 1) {
          k -= 1;
          placed = placeHingesInFeasibleIntervals(stretchIntervals[i], k, minGap);
        }
        if (!placed) {
          placedOk = false;
          break;
        }
        hinges.push(...placed);
      }
      hinges.sort((a, b) => a - b);
      if (placedOk) {
        for (let h = 1; h < hinges.length; h += 1) {
          if (hinges[h] - hinges[h - 1] < minGap - 1e-4) {
            placedOk = false;
            break;
          }
        }
      }
      if (!placedOk || hinges.length === 0) {
        const fallback = spreadHingesInStretches(stretches, requestedCount);
        return { candidate, feas, hinges: fallback, allFit: false };
      }
      const exactCountOk = requestedCount === undefined || hinges.length === clamp(Math.round(requestedCount), 1, MAX_FLEXI_LINE_HINGES);
      const allFit = exactCountOk && stretchesSatisfied(hinges);
      return { candidate, feas, hinges, allFit };
    };

    let chosenSize: FlexiLineSize = line.size ?? "medium";
    let chosenHinges: number[] = [];
    let chosenFeas = flexiLineSizeFeasibility(outline.height, clearance, chosenSize);

    if (autoSize) {
      let picked: ReturnType<typeof trySize> | null = null;
      const attempts: ReturnType<typeof trySize>[] = [];
      for (const candidate of ["thick", "medium", "thin"] as const) {
        const attempt = trySize(candidate);
        attempts.push(attempt);
        if (attempt.allFit) {
          picked = attempt;
          break;
        }
        // When no size fits horizontally, keep the smallest height/clearance-feasible size so `tooNarrow` reports the true minimum span.
        if (attempt.feas.ok) picked = attempt;
      }
      if (!picked) {
        // No size is feasible at this height/clearance: pick the size with the largest maxClearance (thick > medium > thin).
        picked = attempts.reduce((best, cur) => {
          const bestC = best.feas.ok ? Number.POSITIVE_INFINITY : (best.feas.maxClearance ?? -1);
          const curC = cur.feas.ok ? Number.POSITIVE_INFINITY : (cur.feas.maxClearance ?? -1);
          return curC > bestC ? cur : best;
        });
      }
      chosenSize = picked.candidate;
      chosenHinges = picked.hinges;
      chosenFeas = picked.feas;
    } else {
      const attempt = trySize(chosenSize);
      chosenHinges = attempt.hinges;
      chosenFeas = attempt.feas;
    }

    let issue: FlexiLineIssue | null = null;

    // Check 1: An end (or its full groove width on a slanted edge) touches or lies inside the body.
    const ux = dir[1];
    const uy = -dir[0];
    const fromIn = pointInOutline(outline.polygons, line.from[0], line.from[1])
      || (length > 1e-6 && stretches.length > 0 && segmentTouchesOutline(
        outline.polygons,
        [line.from[0] - ux * grooveBodyHalf, line.from[1] - uy * grooveBodyHalf],
        [line.from[0] + ux * grooveBodyHalf, line.from[1] + uy * grooveBodyHalf],
      ));
    const toIn = !fromIn && (
      pointInOutline(outline.polygons, line.to[0], line.to[1])
      || (length > 1e-6 && stretches.length > 0 && segmentTouchesOutline(
        outline.polygons,
        [line.to[0] - ux * grooveBodyHalf, line.to[1] - uy * grooveBodyHalf],
        [line.to[0] + ux * grooveBodyHalf, line.to[1] + uy * grooveBodyHalf],
      ))
    );
    if (fromIn) {
      issue = { line: number, code: "endInside", spot: line.from };
    } else if (toIn) {
      issue = { line: number, code: "endInside", spot: line.to };
    }
    // Check 2: Line misses the body.
    else if (stretches.length === 0) {
      issue = { line: number, code: "missesBody", spot: mid };
    }
    // Check 6a: Too low or clearance too large for the chosen size (`reach < clearance`).
    else if (!chosenFeas.ok) {
      const firstV = chosenHinges[0] ?? (stretches[0][0] + stretches[0][1]) / 2;
      issue = {
        line: number,
        code: chosenFeas.code,
        spot: [line.from[0] + dir[0] * firstV, line.from[1] + dir[1] * firstV],
        value: outline.height,
        need: chosenFeas.needHeight,
        maxClearance: chosenFeas.maxClearance,
      };
    } else {
      const metrics = chosenFeas.metrics;
      const halfLen = flexiLineHingeFootprintHalfLength(metrics, clearance);
      const halfWidth = flexiLineHingeFootprintHalfWidth(metrics, clearance);
      const minSpan = 2 * halfLen;

      // Check 4 (2D per original component): A stretch of body that the line cuts has no hinge.
      // For a component with a hole, two stretches separated only by a hole may still join the same two halves;
      // the 3D build checks exact link connectivity per original piece.
      if (chosenHinges.length === 0) {
        const midV = (stretches[0][0] + stretches[0][1]) / 2;
        issue = { line: number, code: "stretchNoHinge", spot: [line.from[0] + dir[0] * midV, line.from[1] + dir[1] * midV] };
      } else {
        const compStretches = new Map<number, number[]>();
        for (let i = 0; i < stretches.length; i += 1) {
          const cId = stretchComps[i];
          const list = compStretches.get(cId) ?? [];
          list.push(i);
          compStretches.set(cId, list);
        }
        for (const [cId, sIndices] of compStretches) {
          if (!comps.outerHasHoles[cId]) {
            for (const si of sIndices) {
              const [a, b] = stretches[si];
              if (!chosenHinges.some((v) => v > a && v < b)) {
                const midV = (a + b) / 2;
                issue = { line: number, code: "stretchNoHinge", spot: [line.from[0] + dir[0] * midV, line.from[1] + dir[1] * midV] };
                break;
              }
            }
          } else {
            const anyInComp = sIndices.some((si) => {
              const [a, b] = stretches[si];
              return chosenHinges.some((v) => v > a && v < b);
            });
            if (!anyInComp) {
              const [a, b] = stretches[sIndices[0]];
              const midV = (a + b) / 2;
              issue = { line: number, code: "stretchNoHinge", spot: [line.from[0] + dir[0] * midV, line.from[1] + dir[1] * midV] };
            }
          }
          if (issue) break;
        }
      }

      // Check 6b & 3: Hinge footprint inside the body and no overlap with neighbouring hinge on same line.
      if (!issue) {
        for (let h = 0; h < chosenHinges.length; h += 1) {
          const v = chosenHinges[h];
          const spot: FlexiPoint2 = [line.from[0] + dir[0] * v, line.from[1] + dir[1] * v];
          if (h > 0 && v - chosenHinges[h - 1] < 2 * halfLen + 0.2 - 1e-4) {
            issue = { line: number, code: "tooNarrow", spot, value: v - chosenHinges[h - 1], need: 2 * halfLen + 0.2 };
            break;
          }
          if (v - halfLen < 0 || v + halfLen > length || !rectInOutline(outline.polygons, line.from, dir, v - halfLen, v + halfLen, halfWidth)) {
            const stretch = stretches.find(([a, b]) => v >= a && v <= b);
            if (stretch && stretch[1] - stretch[0] < minSpan) {
              issue = { line: number, code: "tooNarrow", spot, value: stretch[1] - stretch[0], need: minSpan };
            } else {
              issue = { line: number, code: "hingeOutside", spot };
            }
            break;
          }
        }
      }
    }

    if (issue) issues.push(issue);
    resolved.push({
      index,
      number,
      from: line.from,
      to: line.to,
      length,
      dir,
      angleDeg,
      size: chosenSize,
      autoSize,
      metrics: chosenFeas.metrics,
      stretches,
      hinges: chosenHinges,
      issue,
    });
  }

  // Check 5: Two lines cross in the body or their strips touch.
  const grooveHalf = flexiLineGrooveHalfWidth(outline.height, clearance, swingDeg);
  for (let i = 0; i < resolved.length; i += 1) {
    const a = resolved[i];
    if (!a.stretches.length) continue;
    const stripA = Math.max(grooveHalf, flexiLineHingeFootprintHalfWidth(a.metrics, clearance));
    for (let j = i + 1; j < resolved.length; j += 1) {
      const b = resolved[j];
      if (!b.stretches.length) continue;
      const stripB = Math.max(grooveHalf, flexiLineHingeFootprintHalfWidth(b.metrics, clearance));
      const minStripDist = stripA + stripB + 0.2;
      let hitSpot: FlexiPoint2 | null = null;
      for (const [sa0, sa1] of a.stretches) {
        const pa0: FlexiPoint2 = [a.from[0] + a.dir[0] * sa0, a.from[1] + a.dir[1] * sa0];
        const pa1: FlexiPoint2 = [a.from[0] + a.dir[0] * sa1, a.from[1] + a.dir[1] * sa1];
        for (const [sb0, sb1] of b.stretches) {
          const pb0: FlexiPoint2 = [b.from[0] + b.dir[0] * sb0, b.from[1] + b.dir[1] * sb0];
          const pb1: FlexiPoint2 = [b.from[0] + b.dir[0] * sb1, b.from[1] + b.dir[1] * sb1];
          const { dist, spot } = segmentSegmentClosest(pa0, pa1, pb0, pb1);
          if (dist < minStripDist) {
            hitSpot = spot;
            break;
          }
        }
        if (hitSpot) break;
      }
      if (hitSpot) {
        const issueB: FlexiLineIssue = { line: b.number, otherLine: a.number, code: "linesCross", spot: hitSpot };
        if (!b.issue) {
          b.issue = issueB;
          issues.push(issueB);
        }
        if (!a.issue) {
          const issueA: FlexiLineIssue = { line: a.number, otherLine: b.number, code: "linesCross", spot: hitSpot };
          a.issue = issueA;
          issues.push(issueA);
        }
      }
    }
  }

  return { resolved, issues };
}

/** Converts `[x, y]` (mm from left & front edge) to Three.js world `[worldX, y, worldZ]`. */
export function flexiLineToWorld(point: FlexiPoint2, outline: Pick<FlexiOutline, "minX" | "maxZ">, y: number): [number, number, number] {
  return [outline.minX + point[0], y, outline.maxZ - point[1]];
}

/** Converts Three.js world `(worldX, worldZ)` to `[x, y]` (mm from left & front edge). */
export function worldToFlexiLine(worldX: number, worldZ: number, outline: Pick<FlexiOutline, "minX" | "maxZ">): FlexiPoint2 {
  return [cleanMm(worldX - outline.minX), cleanMm(outline.maxZ - worldZ)];
}

export function flexiLineCenter(line: Pick<FlexiLine, "from" | "to">): FlexiPoint2 {
  return [cleanMm((line.from[0] + line.to[0]) / 2), cleanMm((line.from[1] + line.to[1]) / 2)];
}

export function flexiLineAngleDeg(line: Pick<FlexiLine, "from" | "to">): number {
  return cleanMm((Math.atan2(line.to[1] - line.from[1], line.to[0] - line.from[0]) * 180) / Math.PI);
}

/** Returns a copy of `line` with the given midpoint `(cx, cy)` and angle (degrees), keeping its length and hand-placed hinge shares inside the line. */
export function flexiLineWithCenterAndAngle<T extends FlexiLine>(line: T, cx: number, cy: number, angleDeg: number): T {
  const oldLen = Math.hypot(line.to[0] - line.from[0], line.to[1] - line.from[1]);
  const half = Math.max(1, oldLen / 2);
  const newLen = half * 2;
  const rad = (angleDeg * Math.PI) / 180;
  const dx = Math.cos(rad) * half;
  const dy = Math.sin(rad) * half;
  let nextHinges = line.hinges;
  if (Array.isArray(line.hinges) && line.hinges.length > 0 && oldLen > 1e-6) {
    const margin = Math.min(1, newLen / 4);
    nextHinges = line.hinges
      .map((v) => cleanMm(clamp((v / oldLen) * newLen, margin, newLen - margin)))
      .sort((a, b) => a - b);
  }
  return {
    ...line,
    from: [cleanMm(cx - dx), cleanMm(cy - dy)],
    to: [cleanMm(cx + dx), cleanMm(cy + dy)],
    hinges: nextHinges,
  };
}

/**
 * Moves one endpoint (`from` or `to`) of `line` to `newPoint` while keeping hand-placed hinges
 * at their projected place on the body (clamped inside the line / body stretches so they never fall outside).
 */
export function moveFlexiLineEndpoint<T extends FlexiLine>(
  line: T,
  kind: "from" | "to",
  newPoint: FlexiPoint2,
  outline?: FlexiOutline | null,
): T {
  const nextFrom: FlexiPoint2 = kind === "from" ? [cleanMm(newPoint[0]), cleanMm(newPoint[1])] : line.from;
  const nextTo: FlexiPoint2 = kind === "to" ? [cleanMm(newPoint[0]), cleanMm(newPoint[1])] : line.to;
  if (!Array.isArray(line.hinges) || line.hinges.length === 0) {
    return { ...line, from: nextFrom, to: nextTo };
  }
  const oldDx = line.to[0] - line.from[0];
  const oldDy = line.to[1] - line.from[1];
  const oldLen = Math.hypot(oldDx, oldDy);
  const newDx = nextTo[0] - nextFrom[0];
  const newDy = nextTo[1] - nextFrom[1];
  const newLen = Math.hypot(newDx, newDy);
  if (!(oldLen > 1e-6) || !(newLen > 1e-6)) {
    return { ...line, from: nextFrom, to: nextTo };
  }
  const oldDir: FlexiPoint2 = [oldDx / oldLen, oldDy / oldLen];
  const newDir: FlexiPoint2 = [newDx / newLen, newDy / newLen];
  const stretches = outline ? lineBodyStretches(outline.polygons, nextFrom, nextTo) : [];
  const margin = Math.min(1, newLen / 4);
  const nextHinges = line.hinges.map((v) => {
    const px = line.from[0] + oldDir[0] * v;
    const py = line.from[1] + oldDir[1] * v;
    let proj = (px - nextFrom[0]) * newDir[0] + (py - nextFrom[1]) * newDir[1];
    if (stretches.length > 0) {
      // Clamp into the nearest body stretch if projection fell outside.
      const inside = stretches.some(([a, b]) => proj >= a + 0.5 && proj <= b - 0.5);
      if (!inside) {
        let best = clamp(proj, margin, newLen - margin);
        let bestDist = Number.POSITIVE_INFINITY;
        for (const [a, b] of stretches) {
          const lo = Math.min((a + b) / 2, a + 0.5);
          const hi = Math.max((a + b) / 2, b - 0.5);
          const clamped = clamp(proj, lo, hi);
          const d = Math.abs(clamped - proj);
          if (d < bestDist) {
            bestDist = d;
            best = clamped;
          }
        }
        proj = best;
      }
    }
    return cleanMm(clamp(proj, margin, newLen - margin));
  }).sort((a, b) => a - b);
  return { ...line, from: nextFrom, to: nextTo, hinges: nextHinges };
}

/**
 * Duplicates `line` shifted perpendicular to the line, to the side with room,
 * by at least the distance two lines need so the copy is valid whenever room exists.
 */
export function duplicateFlexiLine<T extends FlexiLine>(
  line: T,
  outline: FlexiOutline | null,
  existingLines: readonly FlexiLine[],
  clearance: number,
  swingDeg: number,
): T {
  const dx = line.to[0] - line.from[0];
  const dy = line.to[1] - line.from[1];
  const len = Math.hypot(dx, dy);
  const dir: FlexiPoint2 = len > 1e-6 ? [dx / len, dy / len] : [0, 1];
  // Unit vector perpendicular to the line.
  const perp: FlexiPoint2 = [dir[1], -dir[0]];
  const height = outline?.height ?? 5;
  const metrics = flexiLineHingeSize(height, clearance, line.size ?? "thick");
  const grooveHalf = flexiLineGrooveHalfWidth(height, clearance, swingDeg);
  const strip = Math.max(grooveHalf, flexiLineHingeFootprintHalfWidth(metrics, clearance));
  const step = Math.max(6, Math.ceil((2 * strip + 0.5) * 2) / 2);

  const shiftBy = (offset: number): T => ({
    ...line,
    from: [cleanMm(line.from[0] + perp[0] * offset), cleanMm(line.from[1] + perp[1] * offset)],
    to: [cleanMm(line.to[0] + perp[0] * offset), cleanMm(line.to[1] + perp[1] * offset)],
    hinges: Array.isArray(line.hinges) ? [...line.hinges] : line.hinges,
  });

  if (!outline) return shiftBy(step);

  // Prefer the side whose shifted centre lies closer to the body's middle.
  const c = flexiLineCenter(line);
  const midX = outline.width / 2;
  const midY = outline.depth / 2;
  const distPlus = Math.hypot(c[0] + perp[0] * step - midX, c[1] + perp[1] * step - midY);
  const distMinus = Math.hypot(c[0] - perp[0] * step - midX, c[1] - perp[1] * step - midY);
  const firstSign = distPlus <= distMinus ? 1 : -1;

  for (let mult = 1; mult <= 4; mult += 1) {
    for (const sign of [firstSign, -firstSign] as const) {
      const candidate = shiftBy(sign * mult * step);
      const { resolved } = evaluateFlexiLines(outline, [...existingLines, candidate], clearance, swingDeg);
      if (!resolved[resolved.length - 1]?.issue) {
        return candidate;
      }
    }
  }
  return shiftBy(firstSign * step);
}

/** Mirrors a line left-right across the body's middle (`x' = bodyWidth - x`). */
export function mirrorFlexiLine<T extends FlexiLine>(line: T, bodyWidth: number): T {
  return {
    ...line,
    from: [cleanMm(bodyWidth - line.from[0]), line.from[1]],
    to: [cleanMm(bodyWidth - line.to[0]), line.to[1]],
  };
}

/** Snaps `to` around `from` to the nearest 15° angle increment, keeping distance. */
export function snapFlexiLineAngle15(from: FlexiPoint2, to: FlexiPoint2): FlexiPoint2 {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const len = Math.hypot(dx, dy);
  if (!(len > 1e-6)) return to;
  const deg = Math.round(((Math.atan2(dy, dx) * 180) / Math.PI) / 15) * 15;
  const rad = (deg * Math.PI) / 180;
  return [cleanMm(from[0] + Math.cos(rad) * len), cleanMm(from[1] + Math.sin(rad) * len)];
}

/** Creates a new line across the middle of the longest link along the body's longer side. */
export function addDefaultFlexiLine(outline: Pick<FlexiOutline, "width" | "depth">, existing: readonly FlexiLine[]): FlexiLine {
  const alongX = outline.width >= outline.depth;
  const length = alongX ? outline.width : outline.depth;
  const cross = alongX ? outline.depth : outline.width;
  const margin = 4;
  // Project existing line centres onto the longer axis to find the longest link span.
  const stops = [0, length];
  for (const line of existing) {
    const c = flexiLineCenter(line);
    const coord = alongX ? c[0] : c[1];
    if (coord > 0.5 && coord < length - 0.5) stops.push(coord);
  }
  stops.sort((a, b) => a - b);
  let bestStart = 0;
  let bestSpan = -1;
  for (let i = 0; i + 1 < stops.length; i += 1) {
    const span = stops[i + 1] - stops[i];
    if (span > bestSpan) {
      bestSpan = span;
      bestStart = stops[i];
    }
  }
  const pos = cleanMm(bestStart + bestSpan / 2);
  if (alongX) {
    return { from: [pos, -margin], to: [pos, cleanMm(cross + margin)] };
  }
  return { from: [-margin, pos], to: [cleanMm(cross + margin), pos] };
}

/** Moves one hinge along a line, clamping inside the line and keeping it clear of neighbours. */
export function dragFlexiLineHinge(
  resolved: ResolvedFlexiLine,
  hingeIndex: number,
  targetV: number,
  clearance: number,
): number[] {
  const hinges = [...resolved.hinges];
  if (hingeIndex < 0 || hingeIndex >= hinges.length) return hinges;
  const halfLen = flexiLineHingeFootprintHalfLength(resolved.metrics, clearance);
  const gap = 2 * halfLen + 0.3;
  const low = hingeIndex > 0 ? hinges[hingeIndex - 1] + gap : halfLen;
  const high = hingeIndex + 1 < hinges.length ? hinges[hingeIndex + 1] - gap : resolved.length - halfLen;
  if (!(high >= low)) return hinges;
  hinges[hingeIndex] = cleanMm(clamp(targetV, low, high));
  return hinges;
}
