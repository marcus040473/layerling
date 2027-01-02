import type { ManifoldSolid, MeshData } from "@/lib/editorMeshCore";

/**
 * Detects folded coplanar skins introduced when a wall-widened cutter self-intersects (#2758).
 *
 * A closed Manifold mesh with a folded skin has overlapping coplanar triangles with opposite outward normals on the
 * same plane (at arbitrary 3D orientation). Clean planar faces — even with tens of thousands of triangles — have only
 * one facing per plane and are skipped in O(1) after a single flat-array pass. Only planes that carry both positive
 * and negative area (including adjacent quantized bins across rounding boundaries) run a 2D sweep-and-prune overlap
 * check, so clean coplanar opposite-facing features in different 2D locations (such as wall tops and window headers at
 * the same elevation) report zero overlap.
 */

const NORMAL_QUANT = 100;
const DIST_QUANT = 500;
const MIN_AREA2 = 1e-12;
const MIN_BUCKET_AREA = 1e-5;
const COPLANAR_DOT_MIN = 0.999;
const COPLANAR_DIST_MAX = 0.0015;
const NORMAL_BOUNDARY_MARGIN = 0.47;
const AABB_EPS = 1e-6;
const MAX_OVERLAP_PAIRS = 200_000;

/** Minimum folded overlap area (mm²) before a cut is treated as folded. */
export function foldedFaceAreaThreshold(surfaceArea: number): number {
  return Math.max(0.1, surfaceArea * 1e-5);
}

/**
 * Whether an unwidened fallback cut keeps a plausible volume compared with the source solid and the widened cut:
 * positive, not larger than the source solid, and within 2% of source volume and 15% of removed volume (floor 0.5 mm³).
 */
export function unwidenedCutVolumeMatches(solidVolume: number, wideVolume: number, plainVolume: number): boolean {
  if (!Number.isFinite(solidVolume) || !Number.isFinite(wideVolume) || !Number.isFinite(plainVolume)) return false;
  if (!(plainVolume > 0)) return false;
  const absSolid = Math.abs(solidVolume);
  const absWide = Math.abs(wideVolume);
  const absPlain = Math.abs(plainVolume);
  if (absPlain > absSolid + Math.max(0.05, absSolid * 1e-4)) return false;
  const removedWide = Math.abs(absSolid - absWide);
  const allowed = Math.max(0.5, Math.min(absSolid * 0.02, Math.max(0.5, removedWide * 0.15)));
  return Math.abs(absPlain - absWide) <= allowed;
}

// Reusable scratch buffers for 2D triangle-triangle clipping (at most 7 vertices when clipping a triangle by 3 edges).
const clipInX = new Float64Array(8);
const clipInY = new Float64Array(8);
const clipOutX = new Float64Array(8);
const clipOutY = new Float64Array(8);
const clipEdgeX = new Float64Array(3);
const clipEdgeY = new Float64Array(3);

function triangleOverlapArea2D(
  ax0: number, ay0: number, ax1: number, ay1: number, ax2: number, ay2: number,
  bx0: number, by0: number, bx1: number, by1: number, bx2: number, by2: number,
): number {
  // Orient clipping triangle A counter-clockwise.
  clipEdgeX[0] = ax0;
  clipEdgeY[0] = ay0;
  if ((ax1 - ax0) * (ay2 - ay0) - (ay1 - ay0) * (ax2 - ax0) < 0) {
    clipEdgeX[1] = ax2; clipEdgeY[1] = ay2;
    clipEdgeX[2] = ax1; clipEdgeY[2] = ay1;
  } else {
    clipEdgeX[1] = ax1; clipEdgeY[1] = ay1;
    clipEdgeX[2] = ax2; clipEdgeY[2] = ay2;
  }

  // Orient subject triangle B counter-clockwise into the ping-pong polygon buffers.
  clipInX[0] = bx0;
  clipInY[0] = by0;
  if ((bx1 - bx0) * (by2 - by0) - (by1 - by0) * (bx2 - bx0) < 0) {
    clipInX[1] = bx2; clipInY[1] = by2;
    clipInX[2] = bx1; clipInY[2] = by1;
  } else {
    clipInX[1] = bx1; clipInY[1] = by1;
    clipInX[2] = bx2; clipInY[2] = by2;
  }

  let srcX = clipInX;
  let srcY = clipInY;
  let dstX = clipOutX;
  let dstY = clipOutY;
  let len = 3;

  for (let e = 0; e < 3; e += 1) {
    if (len < 3) return 0;
    const p1x = clipEdgeX[e];
    const p1y = clipEdgeY[e];
    const nextE = e === 2 ? 0 : e + 1;
    const ex = clipEdgeX[nextE] - p1x;
    const ey = clipEdgeY[nextE] - p1y;
    let outLen = 0;
    let prevX = srcX[len - 1];
    let prevY = srcY[len - 1];
    let prevIn = ex * (prevY - p1y) - ey * (prevX - p1x) >= 0;

    for (let k = 0; k < len; k += 1) {
      const currX = srcX[k];
      const currY = srcY[k];
      const currIn = ex * (currY - p1y) - ey * (currX - p1x) >= 0;
      if (currIn !== prevIn) {
        const dx = currX - prevX;
        const dy = currY - prevY;
        const denom = ex * dy - ey * dx;
        if (Math.abs(denom) > 1e-18) {
          const t = (ex * (p1y - prevY) - ey * (p1x - prevX)) / denom;
          dstX[outLen] = prevX + t * dx;
          dstY[outLen] = prevY + t * dy;
          outLen += 1;
        }
      }
      if (currIn) {
        dstX[outLen] = currX;
        dstY[outLen] = currY;
        outLen += 1;
      }
      prevX = currX;
      prevY = currY;
      prevIn = currIn;
    }

    len = outLen;
    const tmpX = srcX; srcX = dstX; dstX = tmpX;
    const tmpY = srcY; srcY = dstY; dstY = tmpY;
  }

  if (len < 3) return 0;
  let area2 = 0;
  const x0 = srcX[0];
  const y0 = srcY[0];
  for (let i = 1; i + 1 < len; i += 1) {
    area2 += (srcX[i] - x0) * (srcY[i + 1] - y0) - (srcY[i] - y0) * (srcX[i + 1] - x0);
  }
  return Math.abs(area2) * 0.5;
}

/**
 * Total 2D overlap area (mm²) between coplanar opposite-facing triangles in an indexed triangle mesh.
 * Works for arbitrary 3D orientation and runs in O(N) on meshes without opposite-facing coplanar planes.
 */
export function foldedFaceOverlapAreaFromIndexed(
  vertProperties: ArrayLike<number>,
  triVerts: ArrayLike<number>,
  stride: number,
): number {
  const triCount = (triVerts.length / 3) | 0;
  if (triCount < 2 || stride < 3 || vertProperties.length < stride * 3) return 0;

  // Center plane offsets around the mesh AABB midpoint so distant coordinates keep full precision.
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (let i = 0; i + 2 < vertProperties.length; i += stride) {
    const x = vertProperties[i];
    const y = vertProperties[i + 1];
    const z = vertProperties[i + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX)) return 0;
  const ox = (minX + maxX) * 0.5;
  const oy = (minY + maxY) * 0.5;
  const oz = (minZ + maxZ) * 0.5;

  let cap = 64;
  const targetCap = triCount * 2;
  while (cap < targetCap && cap < (1 << 28)) cap <<= 1;
  const mask = cap - 1;
  const table = new Int32Array(cap);
  table.fill(-1);

  let bCap = Math.min(triCount, 16384);
  let bNorm = new Int32Array(bCap);
  let bQd = new Int32Array(bCap);
  let bPosArea = new Float64Array(bCap);
  let bNegArea = new Float64Array(bCap);
  let bMaxArea = new Float64Array(bCap);
  let bNx = new Float64Array(bCap);
  let bNy = new Float64Array(bCap);
  let bNz = new Float64Array(bCap);
  let bD = new Float64Array(bCap);
  let bCount = 0;

  const ensureBucketCap = (needed: number) => {
    if (needed <= bCap) return;
    const next = Math.min(triCount, bCap * 2);
    const growI = (arr: Int32Array) => { const out = new Int32Array(next); out.set(arr); return out; };
    const growF = (arr: Float64Array) => { const out = new Float64Array(next); out.set(arr); return out; };
    bNorm = growI(bNorm);
    bQd = growI(bQd);
    bPosArea = growF(bPosArea);
    bNegArea = growF(bNegArea);
    bMaxArea = growF(bMaxArea);
    bNx = growF(bNx);
    bNy = growF(bNy);
    bNz = growF(bNz);
    bD = growF(bD);
    bCap = next;
  };

  const triBucket = new Int32Array(triCount);
  const triSign = new Int8Array(triCount);

  for (let f = 0; f < triCount; f += 1) {
    const i0 = triVerts[f * 3] * stride;
    const i1 = triVerts[f * 3 + 1] * stride;
    const i2 = triVerts[f * 3 + 2] * stride;
    const p0x = vertProperties[i0];
    const p0y = vertProperties[i0 + 1];
    const p0z = vertProperties[i0 + 2];
    const ux = vertProperties[i1] - p0x;
    const uy = vertProperties[i1 + 1] - p0y;
    const uz = vertProperties[i1 + 2] - p0z;
    const vx = vertProperties[i2] - p0x;
    const vy = vertProperties[i2 + 1] - p0y;
    const vz = vertProperties[i2 + 2] - p0z;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const area2 = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (!(area2 >= MIN_AREA2)) {
      triBucket[f] = -1;
      continue;
    }
    const invL = 1 / area2;
    let uxn = nx * invL;
    let uyn = ny * invL;
    let uzn = nz * invL;
    let qx = Math.round(uxn * NORMAL_QUANT) + 0;
    let qy = Math.round(uyn * NORMAL_QUANT) + 0;
    let qz = Math.round(uzn * NORMAL_QUANT) + 0;
    let sign = 1;
    if (qx !== 0 ? qx < 0 : qy !== 0 ? qy < 0 : qz < 0) {
      qx = -qx;
      qy = -qy;
      qz = -qz;
      uxn = -uxn;
      uyn = -uyn;
      uzn = -uzn;
      sign = -1;
    }
    const d = uxn * (p0x - ox) + uyn * (p0y - oy) + uzn * (p0z - oz);
    const qd = Math.round(d * DIST_QUANT) + 0;
    if (!Number.isFinite(qd)) {
      triBucket[f] = -1;
      continue;
    }
    const normPacked = (qx + 128) | ((qy + 128) << 8) | ((qz + 128) << 16);
    let h = (Math.imul(normPacked, 73856093) ^ Math.imul(qd, 19349663)) & mask;
    let b = -1;
    for (;;) {
      const existing = table[h];
      if (existing === -1) {
        b = bCount;
        bCount += 1;
        ensureBucketCap(bCount);
        bNorm[b] = normPacked;
        bQd[b] = qd;
        bMaxArea[b] = area2;
        bNx[b] = uxn;
        bNy[b] = uyn;
        bNz[b] = uzn;
        bD[b] = d;
        table[h] = b;
        break;
      }
      if (bNorm[existing] === normPacked && bQd[existing] === qd) {
        b = existing;
        if (area2 > bMaxArea[b]) {
          bMaxArea[b] = area2;
          bNx[b] = uxn;
          bNy[b] = uyn;
          bNz[b] = uzn;
          bD[b] = d;
        }
        break;
      }
      h = (h + 1) & mask;
    }
    const area = area2 * 0.5;
    if (sign > 0) bPosArea[b] += area;
    else bNegArea[b] += area;
    triBucket[f] = b;
    triSign[f] = sign;
  }

  const lookupBucket = (qx: number, qy: number, qz: number, qd: number): number => {
    let cqx = qx;
    let cqy = qy;
    let cqz = qz;
    let cqd = qd;
    if (cqx !== 0 ? cqx < 0 : cqy !== 0 ? cqy < 0 : cqz < 0) {
      cqx = -cqx;
      cqy = -cqy;
      cqz = -cqz;
      cqd = -cqd;
    }
    const normPacked = (cqx + 128) | ((cqy + 128) << 8) | ((cqz + 128) << 16);
    let h = (Math.imul(normPacked, 73856093) ^ Math.imul(cqd, 19349663)) & mask;
    for (;;) {
      const existing = table[h];
      if (existing === -1) return -1;
      if (bNorm[existing] === normPacked && bQd[existing] === cqd) return existing;
      h = (h + 1) & mask;
    }
  };

  const bucketActive = new Uint8Array(bCount);
  const pairA: number[] = [];
  const pairB: number[] = [];

  for (let b = 0; b < bCount; b += 1) {
    const posA = bPosArea[b];
    const negA = bNegArea[b];
    if (posA > MIN_BUCKET_AREA && negA > MIN_BUCKET_AREA) {
      bucketActive[b] = 1;
      pairA.push(b);
      pairB.push(b);
    }
    if (posA <= MIN_BUCKET_AREA && negA <= MIN_BUCKET_AREA) continue;

    const np = bNorm[b];
    const qx = (np & 255) - 128;
    const qy = ((np >> 8) & 255) - 128;
    const qz = ((np >> 16) & 255) - 128;
    const qd = bQd[b];

    const checkNeighbor = (nb: number, requireHigherIndex: boolean) => {
      if (requireHigherIndex ? nb <= b : nb === b) return;
      const dot = bNx[b] * bNx[nb] + bNy[b] * bNy[nb] + bNz[b] * bNz[nb];
      if (Math.abs(dot) < COPLANAR_DOT_MIN) return;
      const nbSign = dot >= 0 ? 1 : -1;
      if (Math.abs(bD[b] - nbSign * bD[nb]) > COPLANAR_DIST_MAX) return;
      const hasOpposite = nbSign > 0
        ? (posA > MIN_BUCKET_AREA && bNegArea[nb] > MIN_BUCKET_AREA)
          || (negA > MIN_BUCKET_AREA && bPosArea[nb] > MIN_BUCKET_AREA)
        : (posA > MIN_BUCKET_AREA && bPosArea[nb] > MIN_BUCKET_AREA)
          || (negA > MIN_BUCKET_AREA && bNegArea[nb] > MIN_BUCKET_AREA);
      if (hasOpposite) {
        bucketActive[b] = 1;
        bucketActive[nb] = 1;
        pairA.push(b);
        pairB.push(nb);
      }
    };

    // Every adjacent distance pair (qd, qd + 1) has a unique lower qd, so one lookup per bucket covers all of them.
    const nbPlus = lookupBucket(qx, qy, qz, qd + 1);
    if (nbPlus >= 0) checkNeighbor(nbPlus, false);

    // Inspect adjacent normal bins only when the representative normal sits near a quantization boundary.
    const dxN = bNx[b] * NORMAL_QUANT - qx;
    const dyN = bNy[b] * NORMAL_QUANT - qy;
    const dzN = bNz[b] * NORMAL_QUANT - qz;
    const xStep = Math.abs(dxN) > NORMAL_BOUNDARY_MARGIN ? (dxN > 0 ? 1 : -1) : 0;
    const yStep = Math.abs(dyN) > NORMAL_BOUNDARY_MARGIN ? (dyN > 0 ? 1 : -1) : 0;
    const zStep = Math.abs(dzN) > NORMAL_BOUNDARY_MARGIN ? (dzN > 0 ? 1 : -1) : 0;
    if (xStep || yStep || zStep) {
      for (let ix = 0; ix <= (xStep ? 1 : 0); ix += 1) {
        const sx = ix === 0 ? 0 : xStep;
        for (let iy = 0; iy <= (yStep ? 1 : 0); iy += 1) {
          const sy = iy === 0 ? 0 : yStep;
          for (let iz = 0; iz <= (zStep ? 1 : 0); iz += 1) {
            const sz = iz === 0 ? 0 : zStep;
            if (sx === 0 && sy === 0 && sz === 0) continue;
            for (let sd = -1; sd <= 1; sd += 1) {
              const nb = lookupBucket(qx + sx, qy + sy, qz + sz, qd + sd);
              if (nb >= 0) checkNeighbor(nb, true);
            }
          }
        }
      }
    }
  }

  if (pairA.length === 0) return 0;

  const posTris = new Map<number, number[]>();
  const negTris = new Map<number, number[]>();
  for (let f = 0; f < triCount; f += 1) {
    const b = triBucket[f];
    if (b < 0 || !bucketActive[b]) continue;
    const map = triSign[f] > 0 ? posTris : negTris;
    let list = map.get(b);
    if (!list) {
      list = [];
      map.set(b, list);
    }
    list.push(f);
  }

  const overlapLists = (
    listA: number[] | undefined,
    listB: number[] | undefined,
    nx: number,
    ny: number,
    nz: number,
  ): number => {
    if (!listA || !listB || listA.length === 0 || listB.length === 0) return 0;

    // Orthonormal 2D basis (u, v) on the plane.
    let b1x: number;
    let b1y: number;
    let b1z: number;
    if (Math.abs(nx) < 0.9) {
      b1x = 0; b1y = nz; b1z = -ny;
    } else {
      b1x = -nz; b1y = 0; b1z = nx;
    }
    const b1l = Math.hypot(b1x, b1y, b1z);
    if (b1l < 1e-12) return 0;
    b1x /= b1l; b1y /= b1l; b1z /= b1l;
    const b2x = ny * b1z - nz * b1y;
    const b2y = nz * b1x - nx * b1z;
    const b2z = nx * b1y - ny * b1x;

    const project = (list: number[]) => {
      const n = list.length;
      const arr = new Float64Array(n * 10);
      let gMinU = Number.POSITIVE_INFINITY;
      let gMaxU = Number.NEGATIVE_INFINITY;
      let gMinV = Number.POSITIVE_INFINITY;
      let gMaxV = Number.NEGATIVE_INFINITY;
      let sumSpanU = 0;
      let sumSpanV = 0;
      for (let k = 0; k < n; k += 1) {
        const f = list[k];
        const i0 = triVerts[f * 3] * stride;
        const i1 = triVerts[f * 3 + 1] * stride;
        const i2 = triVerts[f * 3 + 2] * stride;
        const x0 = vertProperties[i0] - ox, y0 = vertProperties[i0 + 1] - oy, z0 = vertProperties[i0 + 2] - oz;
        const x1 = vertProperties[i1] - ox, y1 = vertProperties[i1 + 1] - oy, z1 = vertProperties[i1 + 2] - oz;
        const x2 = vertProperties[i2] - ox, y2 = vertProperties[i2 + 1] - oy, z2 = vertProperties[i2 + 2] - oz;
        const u0 = x0 * b1x + y0 * b1y + z0 * b1z, v0 = x0 * b2x + y0 * b2y + z0 * b2z;
        const u1 = x1 * b1x + y1 * b1y + z1 * b1z, v1 = x1 * b2x + y1 * b2y + z1 * b2z;
        const u2 = x2 * b1x + y2 * b1y + z2 * b1z, v2 = x2 * b2x + y2 * b2y + z2 * b2z;
        const tMinU = Math.min(u0, u1, u2);
        const tMaxU = Math.max(u0, u1, u2);
        const tMinV = Math.min(v0, v1, v2);
        const tMaxV = Math.max(v0, v1, v2);
        const off = k * 10;
        arr[off] = u0; arr[off + 1] = v0;
        arr[off + 2] = u1; arr[off + 3] = v1;
        arr[off + 4] = u2; arr[off + 5] = v2;
        arr[off + 6] = tMinU; arr[off + 7] = tMaxU;
        arr[off + 8] = tMinV; arr[off + 9] = tMaxV;
        if (tMinU < gMinU) gMinU = tMinU;
        if (tMaxU > gMaxU) gMaxU = tMaxU;
        if (tMinV < gMinV) gMinV = tMinV;
        if (tMaxV > gMaxV) gMaxV = tMaxV;
        sumSpanU += tMaxU - tMinU;
        sumSpanV += tMaxV - tMinV;
      }
      return { arr, n, gMinU, gMaxU, gMinV, gMaxV, sumSpanU, sumSpanV };
    };

    const pA = project(listA);
    const pB = project(listB);
    if (
      pA.gMaxU <= pB.gMinU + AABB_EPS
      || pB.gMaxU <= pA.gMinU + AABB_EPS
      || pA.gMaxV <= pB.gMinV + AABB_EPS
      || pB.gMaxV <= pA.gMinV + AABB_EPS
    ) {
      return 0;
    }

    // Sweep along whichever axis gives tighter relative intervals so thin strips stay O(N log N).
    const totalU = Math.max(1e-6, Math.max(pA.gMaxU, pB.gMaxU) - Math.min(pA.gMinU, pB.gMinU));
    const totalV = Math.max(1e-6, Math.max(pA.gMaxV, pB.gMaxV) - Math.min(pA.gMinV, pB.gMinV));
    const sweepV = (pA.sumSpanV + pB.sumSpanV) / totalV < (pA.sumSpanU + pB.sumSpanU) / totalU;
    const minPrimary = sweepV ? 8 : 6;
    const maxPrimary = sweepV ? 9 : 7;
    const minOther = sweepV ? 6 : 8;
    const maxOther = sweepV ? 7 : 9;

    const aOrd = new Int32Array(pA.n);
    for (let i = 0; i < pA.n; i += 1) aOrd[i] = i;
    aOrd.sort((i, j) => pA.arr[i * 10 + minPrimary] - pA.arr[j * 10 + minPrimary]);

    const bOrd = new Int32Array(pB.n);
    for (let i = 0; i < pB.n; i += 1) bOrd[i] = i;
    bOrd.sort((i, j) => pB.arr[i * 10 + minPrimary] - pB.arr[j * 10 + minPrimary]);

    const aArr = pA.arr;
    const bArr = pB.arr;
    let bCursor = 0;
    const activeB: number[] = [];
    let total = 0;
    let tested = 0;

    for (let ia = 0; ia < pA.n; ia += 1) {
      const ao = aOrd[ia] * 10;
      const aMinP = aArr[ao + minPrimary];
      const aMaxP = aArr[ao + maxPrimary];
      const aMinO = aArr[ao + minOther];
      const aMaxO = aArr[ao + maxOther];

      while (bCursor < pB.n && bArr[bOrd[bCursor] * 10 + minPrimary] < aMaxP - AABB_EPS) {
        activeB.push(bOrd[bCursor] * 10);
        bCursor += 1;
      }

      let write = 0;
      for (let k = 0; k < activeB.length; k += 1) {
        const bo = activeB[k];
        if (bArr[bo + maxPrimary] <= aMinP + AABB_EPS) continue;
        activeB[write] = bo;
        write += 1;
        if (bArr[bo + maxOther] <= aMinO + AABB_EPS || aMaxO <= bArr[bo + minOther] + AABB_EPS) continue;
        tested += 1;
        total += triangleOverlapArea2D(
          aArr[ao], aArr[ao + 1], aArr[ao + 2], aArr[ao + 3], aArr[ao + 4], aArr[ao + 5],
          bArr[bo], bArr[bo + 1], bArr[bo + 2], bArr[bo + 3], bArr[bo + 4], bArr[bo + 5],
        );
        if (tested >= MAX_OVERLAP_PAIRS) break;
      }
      activeB.length = write;
      if (tested >= MAX_OVERLAP_PAIRS) break;
    }

    return total;
  };

  let totalOverlap = 0;
  for (let p = 0; p < pairA.length; p += 1) {
    const a = pairA[p];
    const b = pairB[p];
    if (a === b) {
      totalOverlap += overlapLists(posTris.get(a), negTris.get(a), bNx[a], bNy[a], bNz[a]);
    } else {
      const dot = bNx[a] * bNx[b] + bNy[a] * bNy[b] + bNz[a] * bNz[b];
      if (dot >= 0) {
        totalOverlap += overlapLists(posTris.get(a), negTris.get(b), bNx[a], bNy[a], bNz[a]);
        totalOverlap += overlapLists(negTris.get(a), posTris.get(b), bNx[a], bNy[a], bNz[a]);
      } else {
        totalOverlap += overlapLists(posTris.get(a), posTris.get(b), bNx[a], bNy[a], bNz[a]);
        totalOverlap += overlapLists(negTris.get(a), negTris.get(b), bNx[a], bNy[a], bNz[a]);
      }
    }
  }
  return totalOverlap;
}

/** Total coplanar opposite-facing overlap area (mm²) of a Manifold solid. */
export function foldedFaceOverlapAreaFromManifold(solid: ManifoldSolid): number {
  const mesh = solid.getMesh();
  try {
    return foldedFaceOverlapAreaFromIndexed(mesh.vertProperties, mesh.triVerts, mesh.numProp);
  } finally {
    (mesh as { delete?: () => void }).delete?.();
  }
}

/** Total coplanar opposite-facing overlap area (mm²) of a flat non-indexed position array (9 floats per triangle). */
export function foldedFaceOverlapAreaFromPositions(positions: ArrayLike<number>): number {
  const vertexCount = Math.floor(positions.length / 3);
  const triCount = Math.floor(vertexCount / 3);
  if (triCount < 2) return 0;
  const triVerts = new Uint32Array(triCount * 3);
  for (let i = 0; i < triVerts.length; i += 1) triVerts[i] = i;
  return foldedFaceOverlapAreaFromIndexed(positions, triVerts, 3);
}

/** Total coplanar opposite-facing overlap area (mm²) of a MeshData object. */
export function foldedFaceOverlapAreaFromMeshData(mesh: MeshData): number {
  const vertCount = mesh.vertices.length;
  const faceCount = mesh.faces.length;
  if (faceCount < 2 || vertCount < 3) return 0;
  const vp = new Float64Array(vertCount * 3);
  for (let i = 0; i < vertCount; i += 1) {
    const v = mesh.vertices[i];
    vp[i * 3] = v[0];
    vp[i * 3 + 1] = v[1];
    vp[i * 3 + 2] = v[2];
  }
  const tv = new Uint32Array(faceCount * 3);
  for (let f = 0; f < faceCount; f += 1) {
    const face = mesh.faces[f];
    tv[f * 3] = face[0];
    tv[f * 3 + 1] = face[1];
    tv[f * 3 + 2] = face[2];
  }
  return foldedFaceOverlapAreaFromIndexed(vp, tv, 3);
}
