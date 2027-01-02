import type { Mesh, OcctKernel, ShapeHandle, Vec3 } from "occt-wasm";
import { cadTriangleFaces } from "@/lib/cadFacePick";
import { cadMeshHasOpenEdges } from "@/lib/cadMeshAccuracy";
import { isKernelMemoryFault } from "@/lib/kernelFault";
import { closeFlatMeshGaps, everyEdgeTwice } from "@/lib/meshHoleFill";

/**
 * Straight strips on the side of an extruded body (#1696).
 *
 * OCCT meshes the side of an extruded curve (a surface of linear extrusion) like any free-form surface: it sets
 * points at many heights inside the face, spread unevenly, and joins them across. A Bezier dip 5 mm wide and 1 mm deep,
 * extruded 20 mm, got points at 32 heights, and its triangles leaned up to 9.5 degrees off the straight lines the
 * surface is made of. The mesh stays within the chord limit, but every slicer and the view show the leaning triangles
 * as a crumpled surface. Such a side is ruled: straight lines from the bottom curve to the top curve. Meshed as strips
 * along those lines, with exactly the points the kernel set on the face's border, it is as close to the surface as
 * before (the border carries the chord limit) and every triangle stands straight.
 *
 * Only a face that is plainly such a patch is changed: an extrusion surface with four edges, two of them parallel
 * straight lines of the same length. Anything else keeps the kernel's triangles, so the mesh only gets better.
 */

const HASH_UPPER_BOUND = 2_147_483_647;

type Point = readonly [number, number, number];

function pointAt(positions: ArrayLike<number>, vertex: number): Point {
  return [positions[vertex * 3], positions[vertex * 3 + 1], positions[vertex * 3 + 2]];
}

function distance(a: Point, b: Point) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function areaVector(triangles: ArrayLike<number>, point: (vertex: number) => Point): Point {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let corner = 0; corner + 2 < triangles.length; corner += 3) {
    const a = point(triangles[corner]);
    const b = point(triangles[corner + 1]);
    const c = point(triangles[corner + 2]);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    x += u[1] * v[2] - u[2] * v[1];
    y += u[2] * v[0] - u[0] * v[2];
    z += u[0] * v[1] - u[1] * v[0];
  }
  return [x / 2, y / 2, z / 2];
}

/** The border of one face's triangles as a single closed loop of vertices, in the face's own turning, or null. */
function borderLoop(triangles: ArrayLike<number>): number[] | null {
  const uses = new Map<string, number>();
  const key = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
  for (let corner = 0; corner + 2 < triangles.length; corner += 3) {
    for (let side = 0; side < 3; side += 1) {
      const k = key(triangles[corner + side], triangles[corner + ((side + 1) % 3)]);
      uses.set(k, (uses.get(k) ?? 0) + 1);
    }
  }
  const next = new Map<number, number>();
  for (let corner = 0; corner + 2 < triangles.length; corner += 3) {
    for (let side = 0; side < 3; side += 1) {
      const a = triangles[corner + side];
      const b = triangles[corner + ((side + 1) % 3)];
      if (uses.get(key(a, b)) !== 1) continue;
      if (next.has(a)) return null;
      next.set(a, b);
    }
  }
  if (next.size < 4) return null;
  const start = next.keys().next().value as number;
  const loop = [start];
  for (let vertex = next.get(start); vertex !== start; vertex = next.get(vertex as number)) {
    if (vertex === undefined || loop.length > next.size) return null;
    loop.push(vertex);
  }
  return loop.length === next.size ? loop : null;
}

/** Each point's share of the way along the chain, by length. */
function shares(positions: ArrayLike<number>, chain: number[], along?: readonly number[]) {
  const lengths = [0];
  for (let index = 1; index < chain.length; index += 1) {
    const a = pointAt(positions, chain[index - 1]);
    const b = pointAt(positions, chain[index]);
    let step = distance(a, b);
    if (along) {
      // Without the part that runs along the sides.
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const dot = d[0] * along[0] + d[1] * along[1] + d[2] * along[2];
      step = Math.hypot(d[0] - dot * along[0], d[1] - dot * along[1], d[2] - dot * along[2]);
    }
    lengths.push(lengths[index - 1] + step);
  }
  const total = lengths[lengths.length - 1];
  return total > 0 ? lengths.map((length) => length / total) : null;
}

function offLine(point: Point, from: Point, to: Point) {
  const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const length = Math.hypot(d[0], d[1], d[2]);
  if (!(length > 0)) return Infinity;
  const p = [point[0] - from[0], point[1] - from[1], point[2] - from[2]];
  const cross = [p[1] * d[2] - p[2] * d[1], p[2] * d[0] - p[0] * d[2], p[0] * d[1] - p[1] * d[0]];
  return Math.hypot(cross[0], cross[1], cross[2]) / length;
}

/**
 * New triangles for one face whose border runs: a curve, a straight side, the same curve moved along the side, the
 * other straight side - `sides` are the two straight edges by their end points. Every border point of the old
 * triangles is kept, so the face still meets its neighbours point for point; points inside the face are left out.
 * Null when the border is not such a patch or the new triangles would not cover the face the same way round.
 */
export function ruledStripTriangles(
  positions: ArrayLike<number>,
  triangles: ArrayLike<number>,
  sides: readonly [readonly [Point, Point], readonly [Point, Point]],
  tolerance = 1e-3,
): number[] | null {
  const loop = borderLoop(triangles);
  if (!loop) return null;
  // Each side's two ends on the loop.
  const ends = sides.map((side) => side.map((end) => {
    const found = loop.flatMap((vertex, index) => (distance(pointAt(positions, vertex), end) <= tolerance ? [index] : []));
    return found.length === 1 ? found[0] : -1;
  }));
  if (ends.some((pair) => pair.some((index) => index < 0))) return null;
  const corners = ends.flat().sort((a, b) => a - b);
  if (new Set(corners).size !== 4) return null;
  const sameSide = (a: number, b: number) => ends.some((pair) => pair.includes(a) && pair.includes(b));
  // Which runs between neighbouring corners are the sides: either the first and third or the second and fourth.
  const sideFirst = sameSide(corners[0], corners[1]) && sameSide(corners[2], corners[3]);
  const sideSecond = sameSide(corners[1], corners[2]) && sameSide(corners[3], corners[0]);
  if (sideFirst === sideSecond) return null;
  // Rotate so the loop reads: curve p..q, side q..r, curve r..s, side s..p.
  const [p, q, r, s] = sideFirst ? [corners[1], corners[2], corners[3], corners[0]] : [corners[0], corners[1], corners[2], corners[3]];
  const run = (from: number, to: number) => {
    const out: number[] = [];
    for (let index = from; ; index = (index + 1) % loop.length) {
      out.push(loop[index]);
      if (index === to) return out;
    }
  };
  const bottom = run(p, q);
  const rightSide = run(q, r);
  const top = run(r, s).reverse();
  const leftSide = run(s, p);
  // The sides must be straight: every point on them lies on the line between their ends.
  for (const side of [rightSide, leftSide]) {
    const from = pointAt(positions, side[0]);
    const to = pointAt(positions, side[side.length - 1]);
    if (side.some((vertex) => offLine(pointAt(positions, vertex), from, to) > tolerance)) return null;
  }
  if (bottom.length < 2 || top.length < 2 || bottom.length + top.length < 5) return null;
  // Along the curve as seen along the sides: the top is the bottom moved along them, so the same share is the same
  // point of the curve. Measured in space, a face cut slantwise (its sides of one length, its top a stretched copy of
  // its bottom) paired the wrong points and the strips cut through the surface (Antigravity round 1, #2584).
  const along = (() => {
    const from = sides[0][0];
    const to = sides[0][1];
    const length = distance(from, to);
    return length > 0 ? [(to[0] - from[0]) / length, (to[1] - from[1]) / length, (to[2] - from[2]) / length] : null;
  })();
  if (!along) return null;
  const bottomShares = shares(positions, bottom, along);
  const topShares = shares(positions, top, along);
  if (!bottomShares || !topShares) return null;

  // Zip the two curves together by their share of the way: matching points give straight strips.
  const result: number[] = [];
  let i = 0;
  let j = 0;
  const n = bottom.length - 1;
  const m = top.length - 1;
  while (i < n || j < m) {
    const stepBottom = j === m || (i < n && bottomShares[i + 1] <= topShares[j + 1] + 1e-9);
    if (stepBottom) {
      result.push(bottom[i], bottom[i + 1], top[j]);
      i += 1;
    } else {
      result.push(bottom[i], top[j + 1], top[j]);
      j += 1;
    }
  }
  // Points on a side between its ends: the triangle on that side becomes a fan over them.
  const fanOut = (triangleIndex: number, from: number, to: number, chain: number[]) => {
    if (chain.length <= 2) return;
    const corner = triangleIndex * 3;
    const triangle = [result[corner], result[corner + 1], result[corner + 2]];
    const at = [0, 1, 2].find((k) => triangle[k] === from && triangle[(k + 1) % 3] === to);
    if (at === undefined) throw new Error("ruled strip side not found");
    const apex = triangle[(at + 2) % 3];
    const fan: number[] = [];
    for (let k = 0; k + 1 < chain.length; k += 1) fan.push(chain[k], chain[k + 1], apex);
    result.splice(corner, 3, ...fan);
  };
  try {
    // The last triangle holds the right side (q -> r), the first the left one (s -> p); the last first, so the first stays in place.
    fanOut(result.length / 3 - 1, bottom[n], top[m], rightSide);
    fanOut(0, top[0], bottom[0], leftSide);
  } catch {
    return null;
  }
  // The same face, the same way round: the area vectors agree.
  const before = areaVector(triangles, (vertex) => pointAt(positions, vertex));
  const after = areaVector(result, (vertex) => pointAt(positions, vertex));
  const size = Math.hypot(before[0], before[1], before[2]);
  const gap = Math.hypot(before[0] - after[0], before[1] - after[1], before[2] - after[2]);
  if (!(size > 0) || gap > size * 0.05) return null;
  return result;
}

/**
 * Zips two chains of points into triangles by their share of the way along, like the strips above: `lower` and `upper`
 * run the same way, the triangles turn as the face does when `lower` is its side nearer the start. Triangles with a
 * point twice (where both chains start or end at the same point) are left out.
 */
function zipChains(lower: number[], upper: number[], lowerShares: number[], upperShares: number[], out: number[]) {
  let i = 0;
  let j = 0;
  const n = lower.length - 1;
  const m = upper.length - 1;
  const push = (a: number, b: number, c: number) => {
    if (a !== b && b !== c && a !== c) out.push(a, b, c);
  };
  while (i < n || j < m) {
    const stepLower = j === m || (i < n && lowerShares[i + 1] <= upperShares[j + 1] + 1e-9);
    if (stepLower) {
      push(lower[i], lower[i + 1], upper[j]);
      i += 1;
    } else {
      push(lower[i], upper[j + 1], upper[j]);
      j += 1;
    }
  }
}

/** Points made for a face's grid: their positions and normals, numbered from `base` on. */
export type GridPoints = { base: number; positions: number[]; normals: number[] };

/**
 * A swept face in an even grid (#1696, the sweep).
 *
 * A sketch swept along a path gives free-form (B-spline) faces, one for each piece of the cross-section along each
 * piece of the path. OCCT meshes them with points spread unevenly inside, and on a narrow, tightly curved face most of
 * its triangles become slivers that lean off the surface: the reporter's sweep, 1 mm across and 17 mm long, had 57 of
 * 102 triangles on one face with an angle under 5 degrees, and triangles tilted up to 11 degrees. The view hides that
 * under smooth normals; a slicer shows every facet, as grain.
 *
 * Such a face is a plain patch of its surface: four edges, each lying on one side of the surface's parameter
 * rectangle. It is meshed here in rows across it, one at each point the kernel set on the two long sides, each row
 * with the points of the denser short side, all taken on the surface itself; neighbouring rows are zipped together as
 * in the straight strips. Every point the kernel set on the border stays, so the face meets its neighbours point for
 * point. Null for anything that is not such a patch, or when the rows would not cover the face the same way round.
 */
export function isoGridTriangles(
  cad: OcctKernel,
  face: ShapeHandle,
  positions: ArrayLike<number>,
  triangles: ArrayLike<number>,
  corners: Point[],
  points: GridPoints,
  tolerance = 1e-3,
  maxSag = Infinity,
): number[] | null {
  const loop = borderLoop(triangles);
  if (!loop || corners.length !== 4) return null;
  const at = corners.map((corner) => {
    const found = loop.flatMap((vertex, index) => (distance(pointAt(positions, vertex), corner) <= tolerance ? [index] : []));
    return found.length === 1 ? found[0] : -1;
  });
  if (at.some((index) => index < 0)) return null;
  const sorted = [...at].sort((a, b) => a - b);
  if (new Set(sorted).size !== 4) return null;
  const run = (from: number, to: number) => {
    const out: number[] = [];
    for (let index = from; ; index = (index + 1) % loop.length) {
      out.push(loop[index]);
      if (index === to) return out;
    }
  };
  const runs = [run(sorted[0], sorted[1]), run(sorted[1], sorted[2]), run(sorted[2], sorted[3]), run(sorted[3], sorted[0])];

  // Each run must lie on one side of the parameter rectangle: u or v the same all along, at its least or most.
  const bounds = cad.uvBounds(face);
  const uSpan = bounds.uMax - bounds.uMin;
  const vSpan = bounds.vMax - bounds.vMin;
  if (!(uSpan > 0) || !(vSpan > 0)) return null;
  const uv = new Map<number, { u: number; v: number }>();
  for (const vertex of loop) {
    const point = pointAt(positions, vertex);
    uv.set(vertex, cad.uvFromPoint(face, { x: point[0], y: point[1], z: point[2] }));
  }
  const onSide = (chain: number[]) => {
    const near = (value: number, target: number, span: number) => Math.abs(value - target) <= span * 1e-4;
    for (const [key, target, span] of [["u", bounds.uMin, uSpan], ["u", bounds.uMax, uSpan], ["v", bounds.vMin, vSpan], ["v", bounds.vMax, vSpan]] as const) {
      if (chain.every((vertex) => near(uv.get(vertex)![key], target, span))) return `${key}${target}`;
    }
    return null;
  };
  const sides = runs.map(onSide);
  if (sides.some((side) => side === null) || new Set(sides).size !== 4) return null;
  if (sides[0]![0] !== sides[2]![0] || sides[1]![0] !== sides[3]![0] || sides[0]![0] === sides[1]![0]) return null;

  // The long sides carry the rows: put them second and fourth, so the first run is the near short side.
  const length = (chain: number[]) => chain.reduce((sum, vertex, index) => (index === 0 ? 0 : sum + distance(pointAt(positions, chain[index - 1]), pointAt(positions, vertex))), 0);
  const turn = length(runs[0]) + length(runs[2]) > length(runs[1]) + length(runs[3]) ? 1 : 0;
  const [r0, r1, r2, r3] = [0, 1, 2, 3].map((k) => runs[(k + turn) % 4]);
  // The near short side and the far one, both from the left long side to the right one.
  const near = r0;
  const far = [...r2].reverse();
  const left = [...r3].reverse();
  const right = r1;
  const across: "u" | "v" = sides[(turn) % 4]![0] === "u" ? "v" : "u";

  // Where the points lie across, as a share from left to right, taken from the denser short side.
  const dense = near.length >= far.length ? near : far;
  const from = uv.get(dense[0])![across];
  const to = uv.get(dense[dense.length - 1])![across];
  if (Math.abs(to - from) <= 1e-12) return null;
  const fractions = dense.slice(1, -1).map((vertex) => (uv.get(vertex)![across] - from) / (to - from));
  for (let index = 0; index < fractions.length; index += 1) {
    const previous = index === 0 ? 0 : fractions[index - 1];
    if (!(fractions[index] > previous) || !(fractions[index] < 1)) return null;
  }

  // Rows at the points of the two long sides, paired by their share of the way.
  const leftShares = shares(positions, left);
  const rightShares = shares(positions, right);
  if (!leftShares || !rightShares) return null;
  const pairs: Array<[number, number]> = [[0, 0]];
  {
    let i = 0;
    let j = 0;
    const n = left.length - 1;
    const m = right.length - 1;
    while (i < n || j < m) {
      if (i === n) j += 1;
      else if (j === m) i += 1;
      else {
        const nextLeft = leftShares[i + 1];
        const nextRight = rightShares[j + 1];
        const step = Math.min(nextLeft - leftShares[i], nextRight - rightShares[j]);
        if (Math.abs(nextLeft - nextRight) <= step / 2) {
          i += 1;
          j += 1;
        } else if (nextLeft < nextRight) i += 1;
        else j += 1;
      }
      pairs.push([i, j]);
    }
  }

  const newPositions: number[] = [];
  const newNormals: number[] = [];
  const newUv: Array<{ u: number; v: number }> = [];
  const start = points.base + points.positions.length / 3;
  // Rows only use the kernel's border points and this face's new points.
  const point = (vertex: number): Point => (vertex < start ? pointAt(positions, vertex) : pointAt(newPositions, vertex - start));
  const rows: number[][] = pairs.map(([i, j], index) => {
    if (index === 0) return near;
    if (index === pairs.length - 1) return far;
    const a = uv.get(left[i])!;
    const b = uv.get(right[j])!;
    const row = [left[i]];
    for (const fraction of fractions) {
      const u = a.u + (b.u - a.u) * fraction;
      const v = a.v + (b.v - a.v) * fraction;
      const p = cad.pointOnSurface(face, u, v);
      const n = cad.surfaceNormal(face, u, v);
      row.push(start + newPositions.length / 3);
      newPositions.push(p.x, p.y, p.z);
      newNormals.push(n.x, n.y, n.z);
      newUv.push({ u, v });
    }
    row.push(right[j]);
    return row;
  });
  const rowShares = (row: number[]) => {
    const lengths = [0];
    for (let index = 1; index < row.length; index += 1) lengths.push(lengths[index - 1] + distance(point(row[index - 1]), point(row[index])));
    const total = lengths[lengths.length - 1];
    return total > 0 ? lengths.map((value) => value / total) : null;
  };
  const result: number[] = [];
  // Where each band of triangles between two rows starts, for the check on the surface below.
  const bandStarts: number[] = [];
  let lowerShares = rowShares(rows[0]);
  for (let index = 0; index + 1 < rows.length; index += 1) {
    const upperShares = rowShares(rows[index + 1]);
    if (!lowerShares || !upperShares) return null;
    bandStarts.push(result.length / 3);
    zipChains(rows[index], rows[index + 1], lowerShares, upperShares, result);
    lowerShares = upperShares;
  }

  // The same face, the same way round: the area vectors agree.
  const before = areaVector(triangles, (vertex) => pointAt(positions, vertex));
  const after = areaVector(result, point);
  const size = Math.hypot(before[0], before[1], before[2]);
  const gap = Math.hypot(before[0] - after[0], before[1] - after[1], before[2] - after[2]);
  if (!(size > 0) || gap > size * 0.05) return null;
  // The rows are paired by length along the two long sides and joined straight across. On a twisted patch (a transition
  // from a long flat side to a circle) that pairing is not the surface's own, and the triangles cut through it: the
  // hollowed transition of Issue #2584 had a wall of 0.009 mm in the print where the body's is 2 mm, its mesh up to
  // 12.8 mm off the surface. The middle of some of the triangles, taken to the surface, must lie close by, else the
  // kernel's triangles stay.
  if (Number.isFinite(maxSag)) {
    const uvOf = (vertex: number) => (vertex < start ? uv.get(vertex)! : newUv[vertex - start]);
    const count = result.length / 3;
    // Spread over the whole face: a grid of eight bands by eight places across, the first and the last of each
    // included (an even step through all the triangles lands on one column when the rows are a whole number of
    // times 64, and a golden-ratio step on a few of them when they are a Fibonacci number: Antigravity rounds 1 and 2).
    const samples = new Set<number>([0, count - 1]);
    const bands = bandStarts.length;
    for (let i = 0; i < Math.min(8, bands); i += 1) {
      const band = Math.min(bands - 1, Math.round((i * (bands - 1)) / Math.max(1, Math.min(8, bands) - 1)));
      const from = bandStarts[band];
      const to = (band + 1 < bands ? bandStarts[band + 1] : count) - 1;
      for (let j = 0; j < 8; j += 1) samples.add(from + Math.round(((to - from) * j) / 7));
    }
    for (const triangle of samples) {
      const corner = [result[triangle * 3], result[triangle * 3 + 1], result[triangle * 3 + 2]];
      const [pa, pb, pc] = corner.map(point);
      const middle = { x: (pa[0] + pb[0] + pc[0]) / 3, y: (pa[1] + pb[1] + pc[1]) / 3, z: (pa[2] + pb[2] + pc[2]) / 3 };
      const [ua, ub, uc] = corner.map(uvOf);
      // The surface at the middle of the three (u, v) is a point of it, so near the triangle's middle the triangle lies
      // on the surface; only a triangle that fails that is looked for on the surface the slow way (uvFromPoint).
      const near = cad.pointOnSurface(face, (ua.u + ub.u + uc.u) / 3, (ua.v + ub.v + uc.v) / 3);
      if (Math.hypot(near.x - middle.x, near.y - middle.y, near.z - middle.z) <= maxSag) continue;
      const at = cad.uvFromPoint(face, middle);
      const on = cad.pointOnSurface(face, at.u, at.v);
      if (!(Math.hypot(on.x - middle.x, on.y - middle.y, on.z - middle.z) <= maxSag)) return null;
    }
  }
  // Loops, not spreads: a large face overflows the call stack.
  for (const value of newPositions) points.positions.push(value);
  for (const value of newNormals) points.normals.push(value);
  return result;
}

function releaseAll(cad: OcctKernel, handles: ShapeHandle[]) {
  for (const handle of handles) {
    try {
      cad.release(handle);
    } catch (error) {
      if (isKernelMemoryFault(error)) throw error;
    }
  }
}

function toPoint(vector: Vec3): Point {
  return [vector.x, vector.y, vector.z];
}

/** The two straight edges of a face that is a ruled patch of an extrusion: four edges, two of them parallel lines of one length. */
function extrusionSides(cad: OcctKernel, face: ShapeHandle): [[Point, Point], [Point, Point]] | null {
  if (cad.surfaceType(face) !== "extrusion") return null;
  const edges = cad.getSubShapes(face, "edge");
  try {
    if (edges.length !== 4) return null;
    const lines = edges.filter((edge) => cad.curveType(edge) === "line");
    if (lines.length !== 2) return null;
    const sides = lines.map((line) => {
      const vertices = cad.getSubShapes(line, "vertex");
      try {
        return vertices.length === 2 ? [toPoint(cad.vertexPosition(vertices[0])), toPoint(cad.vertexPosition(vertices[1]))] as [Point, Point] : null;
      } finally {
        releaseAll(cad, vertices);
      }
    });
    if (!sides[0] || !sides[1]) return null;
    const vector = (side: [Point, Point]) => [side[1][0] - side[0][0], side[1][1] - side[0][1], side[1][2] - side[0][2]];
    const a = vector(sides[0]);
    const b = vector(sides[1]);
    const la = Math.hypot(a[0], a[1], a[2]);
    const lb = Math.hypot(b[0], b[1], b[2]);
    if (!(la > 0) || Math.abs(la - lb) > Math.max(1e-4, la * 1e-6)) return null;
    // Parallel either way round.
    const cross = Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);
    if (cross > la * lb * 1e-6) return null;
    return [sides[0], sides[1]];
  } finally {
    releaseAll(cad, edges);
  }
}

/** The four corners of a free-form face with four edges, the kind a sweep gives (isoGridTriangles), or null. */
function gridCorners(cad: OcctKernel, face: ShapeHandle): Point[] | null {
  const kind = cad.surfaceType(face);
  if (kind !== "bspline" && kind !== "bezier") return null;
  const edges = cad.getSubShapes(face, "edge");
  let vertices: ShapeHandle[] = [];
  try {
    if (edges.length !== 4) return null;
    vertices = cad.getSubShapes(face, "vertex");
    if (vertices.length !== 4) return null;
    return vertices.map((vertex) => toPoint(cad.vertexPosition(vertex)));
  } finally {
    releaseAll(cad, [...edges, ...vertices]);
  }
}

type Candidate = { sides: [[Point, Point], [Point, Point]] } | { corners: Point[] };

/** Deflections at or below this (fine = 0.02, extraFine = 0.01) use direct ruled-strip meshing on ruled B-spline faces; standard (0.05, dense 0.04) stays point-for-point unchanged. */
const FINE_RULED_LINEAR_THRESHOLD = 0.025;
const MAX_RULED_BANDS = 64;

type RuledAxis = "u" | "v";

type RuledFaceSpec = {
  faceId: number;
  face: ShapeHandle;
  bounds: { uMin: number; uMax: number; vMin: number; vMax: number };
  rulingAxis: RuledAxis;
  curveAxis: RuledAxis;
  bottomEdge: ShapeHandle;
  topEdge: ShapeHandle;
  leftEdge: ShapeHandle;
  rightEdge: ShapeHandle;
  p00: Point;
  p10: Point;
  p01: Point;
  p11: Point;
};

function pointKey(p: Point): string {
  return `${Math.round(p[0] * 1e3)},${Math.round(p[1] * 1e3)},${Math.round(p[2] * 1e3)}`;
}

function segmentKey(a: Point, b: Point): string {
  const ka = pointKey(a);
  const kb = pointKey(b);
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
}

function evalSurface(cad: OcctKernel, face: ShapeHandle, curveAxis: RuledAxis, cVal: number, rVal: number): Point {
  const p = curveAxis === "u" ? cad.pointOnSurface(face, cVal, rVal) : cad.pointOnSurface(face, rVal, cVal);
  return [p.x, p.y, p.z];
}

function evalNormal(cad: OcctKernel, face: ShapeHandle, curveAxis: RuledAxis, cVal: number, rVal: number): Point {
  const n = curveAxis === "u" ? cad.surfaceNormal(face, cVal, rVal) : cad.surfaceNormal(face, rVal, cVal);
  const len = Math.hypot(n.x, n.y, n.z);
  return len > 0 ? [n.x / len, n.y / len, n.z / len] : [0, 1, 0];
}

/**
 * Checks whether a B-spline/Bezier face is a ruled quad patch (two opposite straight line edges and straight interior
 * rulings between the two opposite curved edges). Returns its spec (keeping edge handles alive until caller releases
 * them) or null.
 */
function inspectRuledBsplineFace(
  cad: OcctKernel,
  faceId: number,
  face: ShapeHandle,
  linearDeflection: number,
): { spec: RuledFaceSpec; edgesToRelease: ShapeHandle[] } | null {
  const kind = cad.surfaceType(face);
  if (kind !== "bspline" && kind !== "bezier") return null;
  const edges = cad.getSubShapes(face, "edge");
  if (edges.length !== 4) {
    releaseAll(cad, edges);
    return null;
  }
  const vertices = cad.getSubShapes(face, "vertex");
  const vertexCount = vertices.length;
  releaseAll(cad, vertices);
  if (vertexCount !== 4) {
    releaseAll(cad, edges);
    return null;
  }
  const bounds = cad.uvBounds(face);
  const uSpan = bounds.uMax - bounds.uMin;
  const vSpan = bounds.vMax - bounds.vMin;
  if (!(uSpan > 0) || !(vSpan > 0)) {
    releaseAll(cad, edges);
    return null;
  }
  type SideName = "uMin" | "uMax" | "vMin" | "vMax";
  const bySide = new Map<SideName, { edge: ShapeHandle; isLine: boolean }>();
  for (const edge of edges) {
    const ev = cad.getSubShapes(edge, "vertex");
    if (ev.length !== 2) {
      releaseAll(cad, ev);
      releaseAll(cad, edges);
      return null;
    }
    const p0 = cad.vertexPosition(ev[0]);
    const p1 = cad.vertexPosition(ev[1]);
    releaseAll(cad, ev);
    const params = cad.curveParameters(edge);
    const pMid = cad.curvePointAtParam(edge, (params.first + params.last) / 2);
    const uvs = [p0, pMid, p1].map((pt) => cad.uvFromPoint(face, pt));
    const near = (value: number, target: number, span: number) => Math.abs(value - target) <= span * 1e-3;
    let side: SideName | null = null;
    if (uvs.every((uv) => near(uv.u, bounds.uMin, uSpan))) side = "uMin";
    else if (uvs.every((uv) => near(uv.u, bounds.uMax, uSpan))) side = "uMax";
    else if (uvs.every((uv) => near(uv.v, bounds.vMin, vSpan))) side = "vMin";
    else if (uvs.every((uv) => near(uv.v, bounds.vMax, vSpan))) side = "vMax";
    if (!side || bySide.has(side)) {
      releaseAll(cad, edges);
      return null;
    }
    bySide.set(side, { edge, isLine: cad.curveType(edge) === "line" });
  }
  const uSidesStraight = Boolean(bySide.get("uMin")?.isLine && bySide.get("uMax")?.isLine);
  const vSidesStraight = Boolean(bySide.get("vMin")?.isLine && bySide.get("vMax")?.isLine);
  if (!uSidesStraight && !vSidesStraight) {
    releaseAll(cad, edges);
    return null;
  }
  // When both opposite pairs are straight (a 4-line twisted quad), pick the axis whose interior is straight; usually only one pair is lines.
  const axesToTry: RuledAxis[] = uSidesStraight && !vSidesStraight
    ? ["v"]
    : vSidesStraight && !uSidesStraight
      ? ["u"]
      : ["v", "u"];
  const lineTol = Math.min(linearDeflection * 0.25, 1e-3);
  for (const rulingAxis of axesToTry) {
    const curveAxis: RuledAxis = rulingAxis === "v" ? "u" : "v";
    const cMin = curveAxis === "u" ? bounds.uMin : bounds.vMin;
    const cSpan = (curveAxis === "u" ? bounds.uMax : bounds.vMax) - cMin;
    const rMin = rulingAxis === "u" ? bounds.uMin : bounds.vMin;
    const rSpan = (rulingAxis === "u" ? bounds.uMax : bounds.vMax) - rMin;
    let linear = true;
    for (const tc of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const cVal = cMin + tc * cSpan;
      const p0 = evalSurface(cad, face, curveAxis, cVal, rMin);
      const p1 = evalSurface(cad, face, curveAxis, cVal, rMin + rSpan);
      for (const tr of [0.25, 0.5, 0.75]) {
        const pm = evalSurface(cad, face, curveAxis, cVal, rMin + tr * rSpan);
        const lx = p0[0] + (p1[0] - p0[0]) * tr;
        const ly = p0[1] + (p1[1] - p0[1]) * tr;
        const lz = p0[2] + (p1[2] - p0[2]) * tr;
        if (Math.hypot(pm[0] - lx, pm[1] - ly, pm[2] - lz) > lineTol) {
          linear = false;
          break;
        }
      }
      if (!linear) break;
    }
    if (!linear) continue;
    const bottomEdge = (rulingAxis === "v" ? bySide.get("vMin") : bySide.get("uMin"))!.edge;
    const topEdge = (rulingAxis === "v" ? bySide.get("vMax") : bySide.get("uMax"))!.edge;
    const leftEdge = (rulingAxis === "v" ? bySide.get("uMin") : bySide.get("vMin"))!.edge;
    const rightEdge = (rulingAxis === "v" ? bySide.get("uMax") : bySide.get("vMax"))!.edge;
    return {
      spec: {
        faceId,
        face,
        bounds,
        rulingAxis,
        curveAxis,
        bottomEdge,
        topEdge,
        leftEdge,
        rightEdge,
        p00: evalSurface(cad, face, curveAxis, cMin, rMin),
        p10: evalSurface(cad, face, curveAxis, cMin + cSpan, rMin),
        p01: evalSurface(cad, face, curveAxis, cMin, rMin + rSpan),
        p11: evalSurface(cad, face, curveAxis, cMin + cSpan, rMin + rSpan),
      },
      edgesToRelease: edges,
    };
  }
  releaseAll(cad, edges);
  return null;
}

/** Adaptive discretization of an OCCT curve edge into interior points (excluding start/end) within linear & angular tolerances. */
function sampleCurveEdgeInterior(
  cad: OcctKernel,
  edge: ShapeHandle,
  startPos: Point,
  endPos: Point,
  linearTol: number,
  angularTol: number,
): Point[] {
  const { first, last } = cad.curveParameters(edge);
  const pFirst = cad.curvePointAtParam(edge, first);
  const pLast = cad.curvePointAtParam(edge, last);
  const forward = distance([pFirst.x, pFirst.y, pFirst.z], startPos) <= distance([pLast.x, pLast.y, pLast.z], startPos);
  const tStart = forward ? first : last;
  const tEnd = forward ? last : first;
  const pts: Point[] = [];
  const subdivide = (ta: number, pa: Point, tb: number, pb: Point, depth: number) => {
    if (depth >= 10) return;
    const tm = (ta + tb) / 2;
    const m = cad.curvePointAtParam(edge, tm);
    const pm: Point = [m.x, m.y, m.z];
    const sag = offLine(pm, pa, pb);
    let ang = 0;
    if (sag <= linearTol) {
      const da = [pm[0] - pa[0], pm[1] - pa[1], pm[2] - pa[2]];
      const db = [pb[0] - pm[0], pb[1] - pm[1], pb[2] - pm[2]];
      const la = Math.hypot(da[0], da[1], da[2]);
      const lb = Math.hypot(db[0], db[1], db[2]);
      if (la > 1e-9 && lb > 1e-9) {
        const cos = Math.max(-1, Math.min(1, (da[0] * db[0] + da[1] * db[1] + da[2] * db[2]) / (la * lb)));
        ang = Math.acos(cos);
      }
    }
    if (sag > linearTol || ang > angularTol) {
      subdivide(ta, pa, tm, pm, depth + 1);
      pts.push(pm);
      subdivide(tm, pm, tb, pb, depth + 1);
    }
  };
  subdivide(tStart, startPos, tEnd, endPos, 0);
  return pts;
}

/** Verifies every welded edge (by 1e-4 mm quantized positions) is shared by exactly 2 triangles with opposite winding. */
function isClosedOrientedManifold(positions: ArrayLike<number>, indices: ArrayLike<number>): boolean {
  const vertCount = Math.floor(positions.length / 3);
  const idByKey = new Map<string, number>();
  const vertId = new Int32Array(vertCount);
  let nextId = 0;
  for (let v = 0; v < vertCount; v += 1) {
    const key = `${Math.round(positions[v * 3] * 1e3)},${Math.round(positions[v * 3 + 1] * 1e3)},${Math.round(positions[v * 3 + 2] * 1e3)}`;
    let id = idByKey.get(key);
    if (id === undefined) {
      id = nextId++;
      idByKey.set(key, id);
    }
    vertId[v] = id;
  }
  const directed = new Map<string, { fwd: number; rev: number }>();
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const t = [vertId[indices[i]], vertId[indices[i + 1]], vertId[indices[i + 2]]];
    if (t[0] === t[1] || t[1] === t[2] || t[2] === t[0]) return false;
    for (let e = 0; e < 3; e += 1) {
      const a = t[e];
      const b = t[(e + 1) % 3];
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      let entry = directed.get(key);
      if (!entry) {
        entry = { fwd: 0, rev: 0 };
        directed.set(key, entry);
      }
      if (a < b) entry.fwd += 1;
      else entry.rev += 1;
    }
  }
  if (directed.size === 0) return false;
  for (const { fwd, rev } of directed.values()) {
    if (fwd !== 1 || rev !== 1) return false;
  }
  return true;
}

/**
 * Fast, low-triangle mesher for fine/extraFine shapes containing ruled B-spline faces (such as 2-sketch lofts).
 * Meshes only the non-ruled faces (e.g. planar caps) through OCCT, then spans the ruled B-spline walls with strips
 * along their straight rulings using only as many intermediate bands as the twist deviation requires.
 * Returns null whenever any face or boundary does not cleanly fit, so the caller falls back to OCCT's full mesh.
 */
function tryRuledBsplineMesh(
  cad: OcctKernel,
  faces: ShapeHandle[],
  options: { linearDeflection: number; angularDeflection: number },
): Mesh | null {
  const ruledSpecs: RuledFaceSpec[] = [];
  const otherFaces: ShapeHandle[] = [];
  const edgesToRelease: ShapeHandle[] = [];
  try {
    for (let id = 0; id < faces.length; id += 1) {
      const inspected = inspectRuledBsplineFace(cad, id, faces[id], options.linearDeflection);
      if (inspected) {
        ruledSpecs.push(inspected.spec);
        edgesToRelease.push(...inspected.edgesToRelease);
      } else {
        otherFaces.push(faces[id]);
      }
    }
    if (ruledSpecs.length === 0 || otherFaces.length === 0) return null;

    // Mesh only the non-ruled faces (e.g. planar end caps): avoids OCCT subdividing huge ruled B-spline walls.
    const compound = cad.makeCompound(otherFaces);
    let otherMesh: Mesh;
    try {
      otherMesh = cad.meshShape(compound, options);
    } finally {
      releaseAll(cad, [compound]);
    }
    if (otherMesh.triangleCount === 0) return null;

    // Build open-boundary directed graph of otherMesh (edges appearing once).
    const otherVertCount = otherMesh.positions.length / 3;
    const edgeCounts = new Map<string, number>();
    const undirKey = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
    for (let i = 0; i + 2 < otherMesh.indices.length; i += 3) {
      for (let s = 0; s < 3; s += 1) {
        const a = otherMesh.indices[i + s];
        const b = otherMesh.indices[i + ((s + 1) % 3)];
        const k = undirKey(a, b);
        edgeCounts.set(k, (edgeCounts.get(k) ?? 0) + 1);
      }
    }
    const adjOut = new Map<number, number[]>();
    const adjIn = new Map<number, number[]>();
    const boundaryVerts: number[] = [];
    const boundaryVertSet = new Set<number>();
    const registerBoundaryVert = (v: number) => {
      if (!boundaryVertSet.has(v)) {
        boundaryVertSet.add(v);
        boundaryVerts.push(v);
      }
    };
    const findBoundaryVertsNear = (target: Point): number[] => {
      const found: number[] = [];
      for (const v of boundaryVerts) {
        if (distance(pointAt(otherMesh.positions, v), target) <= 1e-3) found.push(v);
      }
      return found;
    };
    for (let i = 0; i + 2 < otherMesh.indices.length; i += 3) {
      for (let s = 0; s < 3; s += 1) {
        const a = otherMesh.indices[i + s];
        const b = otherMesh.indices[i + ((s + 1) % 3)];
        if (edgeCounts.get(undirKey(a, b)) !== 1) continue;
        const out = adjOut.get(a) ?? [];
        out.push(b);
        adjOut.set(a, out);
        const inp = adjIn.get(b) ?? [];
        inp.push(a);
        adjIn.set(b, inp);
        registerBoundaryVert(a);
        registerBoundaryVert(b);
      }
    }

    const posBuffer: number[] = Array.from(otherMesh.positions);
    const normBuffer: number[] = Array.from(otherMesh.normals);
    const addVertex = (p: Point, n: Point): number => {
      const id = posBuffer.length / 3;
      posBuffer.push(p[0], p[1], p[2]);
      normBuffer.push(n[0], n[1], n[2]);
      return id;
    };
    const posOf = (v: number): Point => [posBuffer[v * 3], posBuffer[v * 3 + 1], posBuffer[v * 3 + 2]];

    const edgeTol = Math.max(1e-2, options.linearDeflection * 2);
    const onEdge = (edge: ShapeHandle, p: Point) => {
      try {
        const proj = cad.projectPointOnEdge(edge, { x: p[0], y: p[1], z: p[2] });
        return Math.hypot(proj.point.x - p[0], proj.point.y - p[1], proj.point.z - p[2]) <= edgeTol;
      } catch (error) {
        if (isKernelMemoryFault(error)) throw error;
        return false;
      }
    };

    /** Traces an open boundary chain in otherMesh from startPos to endPos along `edge`, returning vertex indices and direction (+1 = same as otherMesh, -1 = opposite). */
    const traceFromOtherMesh = (edge: ShapeHandle, startPos: Point, endPos: Point): { chain: number[]; otherDir: 1 | -1 } | null => {
      const starts = findBoundaryVertsNear(startPos);
      const ends = findBoundaryVertsNear(endPos);
      if (!starts?.length || !ends?.length) return null;
      const endSet = new Set(ends);
      const tryWalk = (start: number, adj: Map<number, number[]>, dir: 1 | -1): { chain: number[]; otherDir: 1 | -1 } | null => {
        const neighbors = adj.get(start);
        if (!neighbors?.length) return null;
        for (const firstNext of neighbors) {
          if (endSet.has(firstNext)) {
            const mid: Point = [
              (startPos[0] + endPos[0]) / 2,
              (startPos[1] + endPos[1]) / 2,
              (startPos[2] + endPos[2]) / 2,
            ];
            if (onEdge(edge, mid)) return { chain: [start, firstNext], otherDir: dir };
            continue;
          }
          if (!onEdge(edge, posOf(firstNext))) continue;
          const chain = [start, firstNext];
          const seen = new Set<number>(chain);
          let cur = firstNext;
          let steps = 0;
          while (!endSet.has(cur) && steps < otherVertCount) {
            steps += 1;
            const nexts = (adj.get(cur) ?? []).filter((n) => !seen.has(n));
            if (nexts.length === 0) break;
            const chosen = nexts.length === 1 ? nexts[0] : nexts.find((n) => endSet.has(n) || onEdge(edge, posOf(n)));
            if (chosen === undefined) break;
            chain.push(chosen);
            seen.add(chosen);
            cur = chosen;
          }
          if (endSet.has(cur)) return { chain, otherDir: dir };
        }
        return null;
      };
      for (const s of starts) {
        const fwd = tryWalk(s, adjOut, 1);
        if (fwd) return fwd;
        const rev = tryWalk(s, adjIn, -1);
        if (rev) return rev;
      }
      return null;
    };

    // Cache for curved edges shared between two ruled faces (not present in otherMesh).
    const sharedCurveCache = new Map<string, { startKey: string; chain: number[] }>();
    const sharedCornerVerts = new Map<string, number>();
    const cornerVertex = (p: Point, n: Point) => {
      const near = findBoundaryVertsNear(p)[0];
      if (near !== undefined) return near;
      const k = pointKey(p);
      const existing = sharedCornerVerts.get(k);
      if (existing !== undefined) return existing;
      const v = addVertex(p, n);
      sharedCornerVerts.set(k, v);
      return v;
    };

    type PreparedFace = {
      spec: RuledFaceSpec;
      bottom: number[];
      top: number[];
      bottomFracs: number[];
      topFracs: number[];
      fractions: number[];
      /** If known from otherMesh, whether bottom[i]->bottom[i+1] should be reversed (false) or forward (true) in the ruled face. */
      bottomForward?: boolean;
      kNeeded: number;
      leftKey: string;
      rightKey: string;
    };

    const prepared: PreparedFace[] = [];
    for (const spec of ruledSpecs) {
      const { face, bounds, curveAxis, rulingAxis } = spec;
      const cMin = curveAxis === "u" ? bounds.uMin : bounds.vMin;
      const cSpan = (curveAxis === "u" ? bounds.uMax : bounds.vMax) - cMin;
      const rMin = rulingAxis === "u" ? bounds.uMin : bounds.vMin;
      const rSpan = (rulingAxis === "u" ? bounds.uMax : bounds.vMax) - rMin;

      const resolveCurveChain = (edge: ShapeHandle, pStart: Point, pEnd: Point, rVal: number): { chain: number[]; otherDir?: 1 | -1 } | null => {
        const traced = traceFromOtherMesh(edge, pStart, pEnd);
        if (traced) return traced;
        const params = cad.curveParameters(edge);
        const midPt = cad.curvePointAtParam(edge, (params.first + params.last) / 2);
        const cKey = `${segmentKey(pStart, pEnd)}@${pointKey([midPt.x, midPt.y, midPt.z])}`;
        const cached = sharedCurveCache.get(cKey);
        if (cached) {
          return { chain: cached.startKey === pointKey(pStart) ? cached.chain : [...cached.chain].reverse() };
        }
        const nStart = evalNormal(cad, face, curveAxis, cMin, rVal);
        const nEnd = evalNormal(cad, face, curveAxis, cMin + cSpan, rVal);
        const vStart = cornerVertex(pStart, nStart);
        const vEnd = cornerVertex(pEnd, nEnd);
        const interior = sampleCurveEdgeInterior(cad, edge, pStart, pEnd, options.linearDeflection * 0.8, options.angularDeflection * 0.8);
        const chain = [vStart];
        for (const pt of interior) {
          const uv = cad.uvFromPoint(face, { x: pt[0], y: pt[1], z: pt[2] });
          const n = cad.surfaceNormal(face, uv.u, uv.v);
          const len = Math.hypot(n.x, n.y, n.z);
          chain.push(addVertex(pt, len > 0 ? [n.x / len, n.y / len, n.z / len] : [0, 1, 0]));
        }
        chain.push(vEnd);
        sharedCurveCache.set(cKey, { startKey: pointKey(pStart), chain });
        return { chain };
      };

      const botRes = resolveCurveChain(spec.bottomEdge, spec.p00, spec.p10, rMin);
      const topRes = resolveCurveChain(spec.topEdge, spec.p01, spec.p11, rMin + rSpan);
      if (!botRes || !topRes || botRes.chain.length < 2 || topRes.chain.length < 2) return null;

      const chainFractions = (chain: number[], expectedR: number): number[] | null => {
        const out: number[] = [];
        for (let i = 0; i < chain.length; i += 1) {
          const p = posOf(chain[i]);
          const uv = cad.uvFromPoint(face, { x: p[0], y: p[1], z: p[2] });
          const rVal = rulingAxis === "u" ? uv.u : uv.v;
          if (Math.abs(rVal - expectedR) > rSpan * 2e-3) return null;
          const cVal = curveAxis === "u" ? uv.u : uv.v;
          const f = i === 0 ? 0 : i === chain.length - 1 ? 1 : (cVal - cMin) / cSpan;
          if (i > 0 && !(f > out[i - 1] - 1e-6)) return null;
          out.push(Math.max(0, Math.min(1, f)));
        }
        return out;
      };
      const bottomFracs = chainFractions(botRes.chain, rMin);
      const topFracs = chainFractions(topRes.chain, rMin + rSpan);
      if (!bottomFracs || !topFracs) return null;

      const denseFracs = bottomFracs.length >= topFracs.length ? bottomFracs : topFracs;
      const fractions = denseFracs.slice(1, -1);

      // Estimate required ruling bands k so combined curve + twist saddle sag stays within linearDeflection.
      let kNeeded = 1;
      for (let i = 0; i + 1 < denseFracs.length; i += 1) {
        const c0 = cMin + denseFracs[i] * cSpan;
        const c1 = cMin + denseFracs[i + 1] * cSpan;
        const cMid = (c0 + c1) / 2;
        const p00 = evalSurface(cad, face, curveAxis, c0, rMin);
        const p10 = evalSurface(cad, face, curveAxis, c1, rMin);
        const p01 = evalSurface(cad, face, curveAxis, c0, rMin + rSpan);
        const p11 = evalSurface(cad, face, curveAxis, c1, rMin + rSpan);
        const pm0 = evalSurface(cad, face, curveAxis, cMid, rMin);
        const pm1 = evalSurface(cad, face, curveAxis, cMid, rMin + rSpan);
        const curveSag0 = offLine(pm0, p00, p10);
        const curveSag1 = offLine(pm1, p01, p11);
        const twistBudget = Math.max(options.linearDeflection * 0.5, options.linearDeflection * 0.95 - Math.max(curveSag0, curveSag1));
        const tw = [(p11[0] - p01[0]) - (p10[0] - p00[0]), (p11[1] - p01[1]) - (p10[1] - p00[1]), (p11[2] - p01[2]) - (p10[2] - p00[2])];
        const n = evalNormal(cad, face, curveAxis, cMid, rMin + rSpan / 2);
        const normalTwist = Math.abs(tw[0] * n[0] + tw[1] * n[1] + tw[2] * n[2]);
        const sag1 = normalTwist / 4;
        if (sag1 > twistBudget) {
          kNeeded = Math.max(kNeeded, Math.ceil(sag1 / twistBudget));
        }
      }
      if (kNeeded > MAX_RULED_BANDS) return null;

      // Determine expected winding from otherMesh boundary edge if available:
      // if otherMesh traverses bottom[i] -> bottom[i+1] (otherDir === 1), our ruled face must traverse bottom[i+1] -> bottom[i] (bottomForward = false).
      let bottomForward: boolean | undefined;
      if (botRes.otherDir !== undefined) bottomForward = botRes.otherDir === -1;
      else if (topRes.otherDir !== undefined) bottomForward = topRes.otherDir === 1;

      prepared.push({
        spec,
        bottom: botRes.chain,
        top: topRes.chain,
        bottomFracs,
        topFracs,
        fractions,
        bottomForward,
        kNeeded,
        leftKey: segmentKey(spec.p00, spec.p01),
        rightKey: segmentKey(spec.p10, spec.p11),
      });
    }

    // Propagate max(k) across ruled faces that share straight edges so every seam matches vertex-for-vertex.
    const edgeToFaces = new Map<string, number[]>();
    prepared.forEach((pf, idx) => {
      for (const k of [pf.leftKey, pf.rightKey]) {
        const list = edgeToFaces.get(k) ?? [];
        list.push(idx);
        edgeToFaces.set(k, list);
      }
    });
    const bandCount = new Int32Array(prepared.length);
    for (let i = 0; i < prepared.length; i += 1) {
      if (bandCount[i] > 0) continue;
      const comp: number[] = [];
      const queue = [i];
      const seen = new Set<number>([i]);
      let maxK = 1;
      while (queue.length > 0) {
        const cur = queue.pop()!;
        comp.push(cur);
        maxK = Math.max(maxK, prepared[cur].kNeeded);
        for (const ek of [prepared[cur].leftKey, prepared[cur].rightKey]) {
          for (const nb of edgeToFaces.get(ek) ?? []) {
            if (!seen.has(nb)) {
              seen.add(nb);
              queue.push(nb);
            }
          }
        }
      }
      if (maxK > MAX_RULED_BANDS) return null;
      for (const idx of comp) bandCount[idx] = maxK;
    }

    // Create shared interior vertices along each unique straight line edge once.
    const straightEdgeVerts = new Map<string, { startKey: string; interior: number[] }>();
    const getStraightInterior = (pStart: Point, pEnd: Point, k: number, edgeKey: string, normalHint: Point): number[] => {
      if (k <= 1) return [];
      const cached = straightEdgeVerts.get(edgeKey);
      if (cached) {
        return cached.startKey === pointKey(pStart) ? cached.interior : [...cached.interior].reverse();
      }
      const interior: number[] = [];
      for (let r = 1; r < k; r += 1) {
        const t = r / k;
        const pt: Point = [
          pStart[0] + (pEnd[0] - pStart[0]) * t,
          pStart[1] + (pEnd[1] - pStart[1]) * t,
          pStart[2] + (pEnd[2] - pStart[2]) * t,
        ];
        interior.push(addVertex(pt, normalHint));
      }
      straightEdgeVerts.set(edgeKey, { startKey: pointKey(pStart), interior });
      return interior;
    };

    const allIndices: number[] = Array.from(otherMesh.indices);
    for (let idx = 0; idx < prepared.length; idx += 1) {
      const pf = prepared[idx];
      const { spec, bottom, top, bottomFracs, topFracs, fractions } = pf;
      const { face, bounds, curveAxis, rulingAxis } = spec;
      const k = bandCount[idx];
      const cMin = curveAxis === "u" ? bounds.uMin : bounds.vMin;
      const cSpan = (curveAxis === "u" ? bounds.uMax : bounds.vMax) - cMin;
      const rMin = rulingAxis === "u" ? bounds.uMin : bounds.vMin;
      const rSpan = (rulingAxis === "u" ? bounds.uMax : bounds.vMax) - rMin;

      const leftMidN = evalNormal(cad, face, curveAxis, cMin, rMin + rSpan / 2);
      const rightMidN = evalNormal(cad, face, curveAxis, cMin + cSpan, rMin + rSpan / 2);
      const leftInterior = getStraightInterior(spec.p00, spec.p01, k, pf.leftKey, leftMidN);
      const rightInterior = getStraightInterior(spec.p10, spec.p11, k, pf.rightKey, rightMidN);

      const rows: number[][] = [bottom];
      const rowFracs: number[][] = [bottomFracs];
      const rowR: number[] = [rMin];
      const midFracs = [0, ...fractions, 1];
      for (let r = 1; r < k; r += 1) {
        const rVal = rMin + (r / k) * rSpan;
        const row = [leftInterior[r - 1]];
        for (const f of fractions) {
          const cVal = cMin + f * cSpan;
          row.push(addVertex(evalSurface(cad, face, curveAxis, cVal, rVal), evalNormal(cad, face, curveAxis, cVal, rVal)));
        }
        row.push(rightInterior[r - 1]);
        rows.push(row);
        rowFracs.push(midFracs);
        rowR.push(rVal);
      }
      rows.push(top);
      rowFracs.push(topFracs);
      rowR.push(rMin + rSpan);

      const vertCR = new Map<number, readonly [number, number]>();
      for (let r = 0; r < rows.length; r += 1) {
        for (let i = 0; i < rows[r].length; i += 1) {
          vertCR.set(rows[r][i], [cMin + rowFracs[r][i] * cSpan, rowR[r]]);
        }
      }

      const faceTris: number[] = [];
      for (let r = 0; r < k; r += 1) {
        zipChains(rows[r], rows[r + 1], rowFracs[r], rowFracs[r + 1], faceTris);
      }
      if (faceTris.length === 0) return null;

      // Determine winding: prefer otherMesh boundary direction, fallback to surfaceNormal.
      let flip = false;
      if (pf.bottomForward !== undefined) {
        flip = !pf.bottomForward;
      } else {
        const pa = posOf(faceTris[0]);
        const pb = posOf(faceTris[1]);
        const pc = posOf(faceTris[2]);
        const ux = pb[0] - pa[0], uy = pb[1] - pa[1], uz = pb[2] - pa[2];
        const vx = pc[0] - pa[0], vy = pc[1] - pa[1], vz = pc[2] - pa[2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const cra = vertCR.get(faceTris[0])!, crb = vertCR.get(faceTris[1])!, crc = vertCR.get(faceTris[2])!;
        const sn = evalNormal(cad, face, curveAxis, (cra[0] + crb[0] + crc[0]) / 3, (cra[1] + crb[1] + crc[1]) / 3);
        if (nx * sn[0] + ny * sn[1] + nz * sn[2] < 0) flip = true;
      }
      if (flip) {
        for (let t = 0; t + 2 < faceTris.length; t += 3) {
          const tmp = faceTris[t + 1];
          faceTris[t + 1] = faceTris[t + 2];
          faceTris[t + 2] = tmp;
        }
      }

      // Verify no flipped triangles and sample interior surface deviation <= linearDeflection.
      const triCount = faceTris.length / 3;
      const sampleStep = Math.max(1, Math.floor(triCount / 48));
      const withinDeflection = (pt: Point, cAvg: number, rAvg: number): boolean => {
        const near = evalSurface(cad, face, curveAxis, cAvg, rAvg);
        if (distance(near, pt) <= options.linearDeflection) return true;
        const proj = cad.projectPointOnFace(face, { x: pt[0], y: pt[1], z: pt[2] });
        return Math.hypot(proj.x - pt[0], proj.y - pt[1], proj.z - pt[2]) <= options.linearDeflection;
      };
      for (let t = 0; t < triCount; t += 1) {
        const a = faceTris[t * 3];
        const b = faceTris[t * 3 + 1];
        const c = faceTris[t * 3 + 2];
        const pa = posOf(a);
        const pb = posOf(b);
        const pc = posOf(c);
        const ux = pb[0] - pa[0], uy = pb[1] - pa[1], uz = pb[2] - pa[2];
        const vx = pc[0] - pa[0], vy = pc[1] - pa[1], vz = pc[2] - pa[2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const area2 = Math.hypot(nx, ny, nz);
        if (!(area2 > 1e-12)) return null;
        if (t % sampleStep === 0 || t === triCount - 1) {
          const cra = vertCR.get(a)!, crb = vertCR.get(b)!, crc = vertCR.get(c)!;
          const mid: Point = [(pa[0] + pb[0] + pc[0]) / 3, (pa[1] + pb[1] + pc[1]) / 3, (pa[2] + pb[2] + pc[2]) / 3];
          const cMid = (cra[0] + crb[0] + crc[0]) / 3;
          const rMid = (cra[1] + crb[1] + crc[1]) / 3;
          if (!withinDeflection(mid, cMid, rMid)) return null;
          // Also check the longest edge midpoint (the quad diagonal).
          const dAB = distance(pa, pb), dBC = distance(pb, pc), dCA = distance(pc, pa);
          if (dAB >= dBC && dAB >= dCA) {
            if (!withinDeflection([(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2], (cra[0] + crb[0]) / 2, (cra[1] + crb[1]) / 2)) return null;
          } else if (dBC >= dCA) {
            if (!withinDeflection([(pb[0] + pc[0]) / 2, (pb[1] + pc[1]) / 2, (pb[2] + pc[2]) / 2], (crb[0] + crc[0]) / 2, (crb[1] + crc[1]) / 2)) return null;
          } else {
            if (!withinDeflection([(pc[0] + pa[0]) / 2, (pc[1] + pa[1]) / 2, (pc[2] + pa[2]) / 2], (crc[0] + cra[0]) / 2, (crc[1] + cra[1]) / 2)) return null;
          }
          const sn = evalNormal(cad, face, curveAxis, cMid, rMid);
          if (nx * sn[0] + ny * sn[1] + nz * sn[2] <= 0) return null;
        }
      }
      for (const v of faceTris) allIndices.push(v);
    }

    const positions = new Float32Array(posBuffer);
    const normals = new Float32Array(normBuffer);
    const indices = new Uint32Array(allIndices);
    if (!isClosedOrientedManifold(positions, indices)) return null;
    return {
      positions,
      normals,
      indices,
      vertexCount: positions.length / 3,
      triangleCount: indices.length / 3,
    };
  } catch (error) {
    if (isKernelMemoryFault(error)) throw error;
    return null;
  } finally {
    releaseAll(cad, edgesToRelease);
  }
}

/**
 * The shape meshed as `cad.tessellate` would, but with the side of every extruded curve in straight strips
 * (ruledStripTriangles) and every face of a sweep in an even grid (isoGridTriangles). Faces that are not such a patch
 * keep the kernel's triangles; points no triangle uses any more are dropped. When no face changes, or the new mesh
 * would have a gap the kernel's did not, the kernel's mesh is returned as it came.
 */
export function tessellateWithRuledStrips(cad: OcctKernel, shape: ShapeHandle, options: { linearDeflection: number; angularDeflection: number }): Mesh {
  const faces = cad.getSubShapes(shape, "face");
  try {
    if (options.linearDeflection <= FINE_RULED_LINEAR_THRESHOLD) {
      const fast = tryRuledBsplineMesh(cad, faces, options);
      if (fast) return fast;
    }
    const mesh = cad.meshShape(shape, options);
    const candidates = new Map<number, Candidate>();
    faces.forEach((face, id) => {
      const sides = extrusionSides(cad, face);
      if (sides) {
        candidates.set(id, { sides });
        return;
      }
      const corners = gridCorners(cad, face);
      if (corners) candidates.set(id, { corners });
    });
    if (candidates.size === 0) return mesh;
    const triangleFaces = cadTriangleFaces(mesh.faceGroups ?? [], faces.map((face) => cad.hashCode(face, HASH_UPPER_BOUND)), mesh.triangleCount);
    const byFace = new Map<number, number[]>();
    for (let triangle = 0; triangle < mesh.triangleCount; triangle += 1) {
      const face = triangleFaces[triangle];
      if (!candidates.has(face)) continue;
      const list = byFace.get(face) ?? [];
      list.push(mesh.indices[triangle * 3], mesh.indices[triangle * 3 + 1], mesh.indices[triangle * 3 + 2]);
      byFace.set(face, list);
    }
    const vertexCount = mesh.positions.length / 3;
    const added: GridPoints = { base: vertexCount, positions: [], normals: [] };
    const replaced = new Map<number, number[]>();
    for (const [face, triangles] of byFace) {
      const candidate = candidates.get(face)!;
      let triangulated: number[] | null = null;
      try {
        triangulated = "sides" in candidate
          ? ruledStripTriangles(mesh.positions, triangles, candidate.sides)
          : isoGridTriangles(cad, faces[face], mesh.positions, triangles, candidate.corners, added, 1e-3, Math.max(0.02, options.linearDeflection * 2));
      } catch (error) {
        // A kernel whose memory broke reaches the worker, which starts a fresh one (Antigravity).
        if (isKernelMemoryFault(error)) throw error;
        triangulated = null;
      }
      if (triangulated) replaced.set(face, triangulated);
    }
    if (replaced.size === 0) return mesh;
    const indices: number[] = [];
    for (let triangle = 0; triangle < mesh.triangleCount; triangle += 1) {
      if (replaced.has(triangleFaces[triangle])) continue;
      indices.push(mesh.indices[triangle * 3], mesh.indices[triangle * 3 + 1], mesh.indices[triangle * 3 + 2]);
    }
    for (const triangles of replaced.values()) for (const vertex of triangles) indices.push(vertex);
    // Drop the points inside the changed faces; the grids' new points come after the kernel's.
    const remap = new Int32Array(vertexCount + added.positions.length / 3).fill(-1);
    let kept = 0;
    for (const vertex of indices) if (remap[vertex] < 0) remap[vertex] = kept++;
    const positions = new Float32Array(kept * 3);
    const normals = new Float32Array(kept * 3);
    for (let vertex = 0; vertex < remap.length; vertex += 1) {
      const to = remap[vertex];
      if (to < 0) continue;
      if (vertex < vertexCount) {
        positions.set(mesh.positions.subarray(vertex * 3, vertex * 3 + 3), to * 3);
        normals.set(mesh.normals.subarray(vertex * 3, vertex * 3 + 3), to * 3);
      } else {
        const from = (vertex - vertexCount) * 3;
        positions.set(added.positions.slice(from, from + 3), to * 3);
        normals.set(added.normals.slice(from, from + 3), to * 3);
      }
    }
    const remapped = new Uint32Array(indices.length);
    indices.forEach((vertex, index) => {
      remapped[index] = remap[vertex];
    });
    const result = { positions, normals, indices: remapped, vertexCount: kept, triangleCount: remapped.length / 3 };
    // Never trade a closed mesh for one with a gap.
    if (cadMeshHasOpenEdges(result) && !cadMeshHasOpenEdges(mesh)) return mesh;
    return result;
  } finally {
    releaseAll(cad, faces);
  }
}

/**
 * The body meshed with ruled strips, its flat gaps capped (#1711), unless a curved face of it came out without
 * triangles: the gap of an empty cone at a hole's mouth is two flat rims, and capping them closed the hole (Discussion
 * #2618). Then the gap stays open, the hole with it.
 */
export function tessellateCappingFlatGaps(cad: OcctKernel, shape: ShapeHandle, options: { linearDeflection: number; angularDeflection: number }) {
  const mesh = tessellateWithRuledStrips(cad, shape, options);
  // A closed mesh (nearly every one) has nothing to cap: the faces are only looked at when there is a gap.
  // The same test closeFlatMeshGaps starts with.
  if (mesh.triangleCount === 0 || everyEdgeTwice(mesh)) return mesh;
  return emptyCurvedFace(cad, shape, options) ? mesh : closeFlatMeshGaps(mesh);
}

/** The summed area of the triangles. */
function areaOf(positions: ArrayLike<number>, triangles: ArrayLike<number>) {
  let sum = 0;
  for (let corner = 0; corner + 2 < triangles.length; corner += 3) {
    sum += Math.hypot(...areaVector([triangles[corner], triangles[corner + 1], triangles[corner + 2]], (vertex) => pointAt(positions, vertex)));
  }
  return sum;
}

/**
 * Whether a curved face of the shape, larger than a sliver, has no triangles in the kernel's mesh of it, or only a few:
 * less than half its area. A merged cone came out with 11 of its 146 triangles, and capping the rims round that gap
 * closed the countersunk hole (Discussion #2794). Chords lie inside their arc, so a whole mesh is never that small.
 */
function emptyCurvedFace(cad: OcctKernel, shape: ShapeHandle, options: { linearDeflection: number; angularDeflection: number }) {
  // Meshed already by the strips with these settings: the kernel gives back the triangulation it keeps.
  const mesh = cad.meshShape(shape, options);
  const indexed = mesh.faceGroupsIndexed;
  if (!indexed) return false;
  const meshedArea = new Map<number, number>();
  for (let g = 0; g < indexed.length; g += 1) {
    const start = mesh.faceGroups?.[g * 3] ?? 0;
    const count = mesh.faceGroups?.[g * 3 + 1] ?? 0;
    const area = areaOf(mesh.positions, mesh.indices.subarray(start, start + count));
    meshedArea.set(indexed[g], (meshedArea.get(indexed[g]) ?? 0) + area);
  }
  const faces = cad.getSubShapes(shape, "face");
  try {
    return faces.some((face, i) => {
      if (cad.surfaceType(face) === "plane") return false;
      const area = cad.getSurfaceArea(face);
      return area > 0.05 && (meshedArea.get(i) ?? 0) < area / 2;
    });
  } finally {
    releaseAll(cad, faces);
  }
}
