/**
 * Zwei Koerper, die sich durchdringen, ergeben in einer STL zwei ineinander
 * steckende Huellen. Ein Schneider raeumt das meist still auf, CGAL und
 * OpenSCAD nicht - dort bricht die Vereinigung ab und es bleibt gar nichts
 * uebrig. Fuer die Ausfuhr muessen solche Koerper also vorher verschmolzen
 * werden.
 *
 * Dasselbe gilt fuer buendiges Aneinanderstossen: zwei Quader, die sich eine
 * Flaeche teilen, benutzen deren vier Kanten doppelt - fuer eine Pruefung auf
 * Dichtheit ist das genauso kaputt wie eine Durchdringung, und mit Rastfang ist
 * diese Lage eher die Regel als die Ausnahme. Was sich beruehrt, wird also
 * mitverschmolzen; nur wirklich getrennte Koerper bleiben getrennte Huellen.
 */

export type ExportBounds = {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
};

export const EXPORT_OVERLAP_TOLERANCE = 1e-6;

export function meshBounds(vertices: readonly (readonly [number, number, number])[]): ExportBounds | null {
  if (vertices.length === 0) return null;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (const [x, y, z] of vertices) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
    maxZ = Math.max(maxZ, z);
  }
  if (![minX, minY, minZ, maxX, maxY, maxZ].every(Number.isFinite)) return null;
  return { minX, minY, minZ, maxX, maxY, maxZ };
}

/** Beruehren sich die beiden Kaesten oder durchdringen sie sich? */
export function boundsOverlap(a: ExportBounds, b: ExportBounds, tolerance = EXPORT_OVERLAP_TOLERANCE) {
  return (
    a.minX <= b.maxX + tolerance && b.minX <= a.maxX + tolerance &&
    a.minY <= b.maxY + tolerance && b.minY <= a.maxY + tolerance &&
    a.minZ <= b.maxZ + tolerance && b.minZ <= a.maxZ + tolerance
  );
}

/**
 * Teilt die Formen nach Farbe auf, in der Reihenfolge ihres ersten Auftretens.
 * Fuer eine 3MF darf nur Gleichfarbiges verschmolzen werden - sonst geht ein
 * eingelegtes Logo in der Platte auf und hat deren Farbe (Discussion #79).
 */
export function exportColorGroups(colors: readonly (string | undefined)[]): number[][] {
  const gruppen = new Map<string, number[]>();
  colors.forEach((color, index) => {
    const key = (color ?? "").trim().toLowerCase();
    const gruppe = gruppen.get(key);
    if (gruppe) gruppe.push(index);
    else gruppen.set(key, [index]);
  });
  return [...gruppen.values()];
}

/** Picks the axis with the lowest interval crowding so 1D rows, columns, and stacks sweep in O(N log N). */
function bestBoundsSweepAxis(bounds: readonly (ExportBounds | null)[], indices: readonly number[]): 0 | 1 | 2 {
  let bestAxis: 0 | 1 | 2 = 0;
  let bestCrowding = Number.POSITIVE_INFINITY;
  for (const axis of [0, 1, 2] as const) {
    let from = Number.POSITIVE_INFINITY;
    let to = Number.NEGATIVE_INFINITY;
    let filled = 0;
    for (let i = 0; i < indices.length; i += 1) {
      const box = bounds[indices[i]]!;
      const lo = axis === 0 ? box.minX : axis === 1 ? box.minY : box.minZ;
      const hi = axis === 0 ? box.maxX : axis === 1 ? box.maxY : box.maxZ;
      if (lo < from) from = lo;
      if (hi > to) to = hi;
      filled += Math.max(0, hi - lo);
    }
    const crowding = filled / Math.max(1e-3, to - from);
    if (crowding < bestCrowding) {
      bestCrowding = crowding;
      bestAxis = axis;
    }
  }
  return bestAxis;
}

/**
 * Finds every unordered pair `[i, j]` (`i < j`) whose boxes overlap within `tolerance`, via sweep-and-prune
 * along the least crowded axis. Exact for positive, zero, and negative finite tolerances.
 */
export function overlappingBoundsPairs(
  bounds: readonly (ExportBounds | null)[],
  tolerance = EXPORT_OVERLAP_TOLERANCE,
): Array<[number, number]> {
  const valid: number[] = [];
  for (let i = 0; i < bounds.length; i += 1) {
    const b = bounds[i];
    if (b && Number.isFinite(b.minX) && Number.isFinite(b.maxX) && Number.isFinite(b.minY) && Number.isFinite(b.maxY) && Number.isFinite(b.minZ) && Number.isFinite(b.maxZ)) {
      valid.push(i);
    }
  }
  if (valid.length < 2) return [];
  const axis = bestBoundsSweepAxis(bounds, valid);
  const minAt = (b: ExportBounds) => (axis === 0 ? b.minX : axis === 1 ? b.minY : b.minZ);
  const maxAt = (b: ExportBounds) => (axis === 0 ? b.maxX : axis === 1 ? b.maxY : b.maxZ);
  valid.sort((a, b) => minAt(bounds[a]!) - minAt(bounds[b]!));

  const pairs: Array<[number, number]> = [];
  for (let i = 0; i < valid.length; i += 1) {
    const idxA = valid[i];
    const boxA = bounds[idxA]!;
    const limit = maxAt(boxA) + tolerance;
    for (let j = i + 1; j < valid.length; j += 1) {
      const idxB = valid[j];
      const boxB = bounds[idxB]!;
      if (minAt(boxB) > limit) break;
      if (boundsOverlap(boxA, boxB, tolerance)) {
        pairs.push(idxA < idxB ? [idxA, idxB] : [idxB, idxA]);
      }
    }
  }
  return pairs;
}

/**
 * Finds every `(leftIndex, rightIndex)` pair where `left[leftIndex]` overlaps `right[rightIndex].bounds`
 * within `right[rightIndex].tolerance`, via two-list sweep-and-prune on the least crowded axis.
 * Exact for positive, zero, and negative finite tolerances (uses non-negative padding on the sweep
 * interval so thin boxes with negative tolerance cannot invert their interval).
 */
export function overlappingCrossBoundsPairs(
  left: readonly (ExportBounds | null)[],
  right: readonly ({ bounds: ExportBounds | null; tolerance: number } | null)[],
): Array<[number, number]> {
  const validLeft: number[] = [];
  for (let i = 0; i < left.length; i += 1) {
    const b = left[i];
    if (b && Number.isFinite(b.minX) && Number.isFinite(b.maxX) && Number.isFinite(b.minY) && Number.isFinite(b.maxY) && Number.isFinite(b.minZ) && Number.isFinite(b.maxZ)) {
      validLeft.push(i);
    }
  }
  const validRight: number[] = [];
  for (let i = 0; i < right.length; i += 1) {
    const entry = right[i];
    const b = entry?.bounds;
    if (entry && b && Number.isFinite(b.minX) && Number.isFinite(b.maxX) && Number.isFinite(b.minY) && Number.isFinite(b.maxY) && Number.isFinite(b.minZ) && Number.isFinite(b.maxZ)) {
      validRight.push(i);
    }
  }
  if (validLeft.length === 0 || validRight.length === 0) return [];

  const combined: ExportBounds[] = [];
  for (let i = 0; i < validLeft.length; i += 1) combined.push(left[validLeft[i]]!);
  for (let i = 0; i < validRight.length; i += 1) combined.push(right[validRight[i]]!.bounds!);
  const allIndices = Array.from({ length: combined.length }, (_, idx) => idx);
  const axis = bestBoundsSweepAxis(combined, allIndices);

  const minAt = (b: ExportBounds) => (axis === 0 ? b.minX : axis === 1 ? b.minY : b.minZ);
  const maxAt = (b: ExportBounds) => (axis === 0 ? b.maxX : axis === 1 ? b.maxY : b.maxZ);

  const leftItems = validLeft
    .map((idx) => {
      const box = left[idx]!;
      return { idx, box, lo: minAt(box), hi: maxAt(box) };
    })
    .sort((a, b) => a.lo - b.lo);
  const rightItems = validRight
    .map((idx) => {
      const entry = right[idx]!;
      const box = entry.bounds!;
      const pad = Math.max(0, entry.tolerance);
      return { idx, box, tol: entry.tolerance, lo: minAt(box) - pad, hi: maxAt(box) + pad };
    })
    .sort((a, b) => a.lo - b.lo);

  const activeLeft: typeof leftItems = [];
  const activeRight: typeof rightItems = [];
  const pairs: Array<[number, number]> = [];
  let li = 0;
  let ri = 0;
  while (li < leftItems.length || ri < rightItems.length) {
    const takeLeft = ri >= rightItems.length || (li < leftItems.length && leftItems[li].lo <= rightItems[ri].lo);
    if (takeLeft) {
      const item = leftItems[li++];
      let keep = 0;
      for (let k = 0; k < activeRight.length; k += 1) {
        const other = activeRight[k];
        if (other.hi >= item.lo) {
          activeRight[keep++] = other;
          if (boundsOverlap(item.box, other.box, other.tol)) pairs.push([item.idx, other.idx]);
        }
      }
      activeRight.length = keep;
      activeLeft.push(item);
    } else {
      const item = rightItems[ri++];
      let keep = 0;
      for (let k = 0; k < activeLeft.length; k += 1) {
        const other = activeLeft[k];
        if (other.hi >= item.lo) {
          activeLeft[keep++] = other;
          if (boundsOverlap(other.box, item.box, item.tol)) pairs.push([other.idx, item.idx]);
        }
      }
      activeLeft.length = keep;
      activeRight.push(item);
    }
  }
  return pairs;
}

/**
 * Gruppiert die Formen nach Ueberlappung, und zwar durchgereicht: beruehrt A
 * das B und B das C, gehoeren alle drei zusammen, auch wenn A und C weit
 * auseinander liegen. Die Reihenfolge bleibt die der Eingabe, damit die Datei
 * bei gleicher Szene gleich aussieht.
 */
export function overlappingExportClusters(
  bounds: readonly (ExportBounds | null)[],
  tolerance = EXPORT_OVERLAP_TOLERANCE,
): number[][] {
  const n = bounds.length;
  if (n === 0) return [];
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i += 1) parent[i] = i;
  const find = (x: number): number => {
    let root = x;
    while (parent[root] !== root) root = parent[root];
    let curr = x;
    while (parent[curr] !== root) {
      const next = parent[curr];
      parent[curr] = root;
      curr = next;
    }
    return root;
  };

  for (const [a, b] of overlappingBoundsPairs(bounds, tolerance)) {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) {
      if (ra < rb) parent[rb] = ra;
      else parent[ra] = rb;
    }
  }

  const byRoot = new Map<number, number[]>();
  const gruppen: number[][] = [];
  for (let i = 0; i < n; i += 1) {
    const root = find(i);
    let gruppe = byRoot.get(root);
    if (!gruppe) {
      gruppe = [];
      byRoot.set(root, gruppe);
      gruppen.push(gruppe);
    }
    gruppe.push(i);
  }
  return gruppen;
}
