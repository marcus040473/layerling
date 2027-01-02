import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d";
import {
  brickBodyHeight,
  brickCells,
  brickFrameOpening,
  brickGridX as gridX,
  brickGridZ as gridZ,
  brickHollowGroups,
  brickPinHoles,
  brickPinSpots,
  brickSlopeProfile,
  brickStudCentres,
  brickTubeSpots as tubeSpots,
  type BrickMeasures,
  type BrickSettings,
} from "@/lib/brick";

type Runtime = ManifoldToplevel;
type Keep = <T extends { delete(): void }>(value: T) => T;

const STUD_SEGMENTS = 28;
const FEW_STUD_SEGMENTS = 16;
const MANY_ROUND_PIECES = 400;
const EPS = 1e-6;
/** Threshold (in grid cells) above which the analytical/periodic fast builders run; smaller bricks keep bit-for-bit identical Manifold triangles. */
const FAST_CELL_THRESHOLD = 200;

/** Direct indexed mesh builder: emits shared vertices once so Manifold.ofMesh needs no O(N log N) vertex merge. */
class IndexedMeshBuilder {
  verts: number[] = [];
  tris: number[] = [];
  addVert(x: number, y: number, z: number): number {
    const id = this.verts.length / 3;
    this.verts.push(x, y, z);
    return id;
  }
  addTri(a: number, b: number, c: number) {
    this.tris.push(a, b, c);
  }
  addQuad(a: number, b: number, c: number, d: number) {
    this.tris.push(a, b, c, a, c, d);
  }
  toManifold(rt: Runtime, keep: Keep): Manifold | null {
    const mesh = new rt.Mesh({
      numProp: 3,
      vertProperties: new Float32Array(this.verts),
      triVerts: new Uint32Array(this.tris),
    });
    try {
      const solid = rt.Manifold.ofMesh(mesh);
      if (solid.status() !== "NoError" || solid.isEmpty()) {
        solid.delete();
        return null;
      }
      return keep(solid);
    } catch {
      return null;
    } finally {
      (mesh as unknown as { delete?: () => void }).delete?.();
    }
  }
}

/**
 * Connects 4 CCW cell corner vertex IDs [BL, BR, TR, TL] to a CCW circular ring of `seg` vertex IDs on the same plane.
 * `up = true`: +Z normal (top stud surface); `up = false`: -Z normal (underside tube ceiling).
 */
function connectCellToRing(mb: IndexedMeshBuilder, corners: [number, number, number, number], ring: number[], up: boolean) {
  const seg = ring.length;
  const cornerOf = new Int32Array(seg);
  for (let k = 0; k < seg; k += 1) {
    const a = (k * 2 * Math.PI) / seg;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    if (ca >= 0 && sa >= 0) cornerOf[k] = 2;
    else if (ca < 0 && sa >= 0) cornerOf[k] = 3;
    else if (ca < 0 && sa < 0) cornerOf[k] = 0;
    else cornerOf[k] = 1;
  }
  const emit = (a: number, b: number, c: number) => (up ? mb.addTri(a, b, c) : mb.addTri(a, c, b));
  for (let k = 0; k < seg; k += 1) {
    const kn = (k + 1) % seg;
    const cA = cornerOf[k];
    const cB = cornerOf[kn];
    if (cA === cB) {
      emit(corners[cA], ring[kn], ring[k]);
    } else {
      let c = cA;
      while (c !== cB) {
        const cn = (c + 1) % 4;
        emit(corners[c], corners[cn], ring[kn]);
        c = cn;
      }
      emit(corners[cA], ring[kn], ring[k]);
    }
  }
}

function addCircleVerts(mb: IndexedMeshBuilder, cx: number, cy: number, r: number, z: number, seg: number): number[] {
  const ids: number[] = new Array(seg);
  for (let k = 0; k < seg; k += 1) {
    const a = (k * 2 * Math.PI) / seg;
    ids[k] = mb.addVert(cx + r * Math.cos(a), cy + r * Math.sin(a), z);
  }
  return ids;
}

/**
 * Direct analytical indexed mesh for rectangular grid bricks (solid or single-cavity hollow with tubes).
 * Produces the exact same geometry, volume and segment count as the boolean path with zero 3D booleans.
 */
function buildIndexedRectBrick(rt: Runtime, keep: Keep, settings: BrickSettings, m: BrickMeasures, withHollow: boolean): Manifold | null {
  const L = settings.brickLength;
  const W = settings.brickWidth;
  const height = brickBodyHeight(settings);
  const top = height - m.top;
  const xMin = -(L * m.pitch) / 2 + m.gap;
  const xMax = (L * m.pitch) / 2 - m.gap;
  const yMin = -(W * m.pitch) / 2 + m.gap;
  const yMax = (W * m.pitch) / 2 - m.gap;

  const studs = brickStudCentres(settings);
  const studSeg = studs.length > MANY_ROUND_PIECES ? FEW_STUD_SEGMENTS : STUD_SEGMENTS;
  const studR = m.stud / 2;
  if (studs.length > 0 && studR >= m.pitch / 2 - m.gap - 1e-4) return null;

  // Verify every stud sits on a grid cell centre (skip jumper or custom-offset layouts).
  const studKey = (x: number, y: number) => `${Math.round(x * 1e4)},${Math.round(y * 1e4)}`;
  const studSet = new Set<string>();
  for (const { x, z } of studs) studSet.add(studKey(x, -z));
  let matchedStuds = 0;
  for (let j = 0; j < W; j += 1) {
    const cy = -gridZ(settings, m, W - 1 - j + 0.5);
    for (let i = 0; i < L; i += 1) {
      if (studSet.has(studKey(gridX(settings, m, i + 0.5), cy))) matchedStuds += 1;
    }
  }
  if (matchedStuds !== studs.length) return null;

  const xs = Array.from({ length: L + 1 }, (_, i) => (i === 0 ? xMin : i === L ? xMax : gridX(settings, m, i)));
  const ys = Array.from({ length: W + 1 }, (_, j) => (j === 0 ? yMin : j === W ? yMax : -gridZ(settings, m, W - j)));

  const mb = new IndexedMeshBuilder();
  const topV = new Int32Array((L + 1) * (W + 1));
  for (let j = 0; j <= W; j += 1) {
    for (let i = 0; i <= L; i += 1) topV[j * (L + 1) + i] = mb.addVert(xs[i], ys[j], height);
  }
  const tv = (i: number, j: number) => topV[j * (L + 1) + i];

  // Top surface + studs
  for (let j = 0; j < W; j += 1) {
    const cy = -gridZ(settings, m, W - 1 - j + 0.5);
    for (let i = 0; i < L; i += 1) {
      const cx = gridX(settings, m, i + 0.5);
      const corners: [number, number, number, number] = [tv(i, j), tv(i + 1, j), tv(i + 1, j + 1), tv(i, j + 1)];
      if (studs.length > 0 && studSet.has(studKey(cx, cy))) {
        const baseRing = addCircleVerts(mb, cx, cy, studR, height, studSeg);
        const capRing = addCircleVerts(mb, cx, cy, studR, height + m.studHeight, studSeg);
        connectCellToRing(mb, corners, baseRing, true);
        for (let k = 0; k < studSeg; k += 1) {
          const kn = (k + 1) % studSeg;
          mb.addQuad(baseRing[k], baseRing[kn], capRing[kn], capRing[k]);
        }
        for (let k = 1; k < studSeg - 1; k += 1) mb.addTri(capRing[0], capRing[k], capRing[k + 1]);
      } else {
        mb.addQuad(corners[0], corners[1], corners[2], corners[3]);
      }
    }
  }

  // Outer bottom perimeter
  const botFront = Array.from({ length: L + 1 }, (_, i) => mb.addVert(xs[i], yMin, 0));
  const botBack = Array.from({ length: L + 1 }, (_, i) => mb.addVert(xs[i], yMax, 0));
  const botLeft = Array.from({ length: W + 1 }, (_, j) => (j === 0 ? botFront[0] : j === W ? botBack[0] : mb.addVert(xMin, ys[j], 0)));
  const botRight = Array.from({ length: W + 1 }, (_, j) => (j === 0 ? botFront[L] : j === W ? botBack[L] : mb.addVert(xMax, ys[j], 0)));

  for (let i = 0; i < L; i += 1) {
    mb.addQuad(botFront[i], botFront[i + 1], tv(i + 1, 0), tv(i, 0));
    mb.addQuad(botBack[i + 1], botBack[i], tv(i, W), tv(i + 1, W));
  }
  for (let j = 0; j < W; j += 1) {
    mb.addQuad(botLeft[j + 1], botLeft[j], tv(0, j), tv(0, j + 1));
    mb.addQuad(botRight[j], botRight[j + 1], tv(L, j + 1), tv(L, j));
  }

  if (!withHollow) {
    const midBot = mb.addVert(0, 0, 0);
    for (let i = 0; i < L; i += 1) {
      mb.addTri(midBot, botFront[i + 1], botFront[i]);
      mb.addTri(midBot, botBack[i], botBack[i + 1]);
    }
    for (let j = 0; j < W; j += 1) {
      mb.addTri(midBot, botLeft[j], botLeft[j + 1]);
      mb.addTri(midBot, botRight[j + 1], botRight[j]);
    }
    return mb.toManifold(rt, keep);
  }

  const xIn0 = xMin + m.hollowWall;
  const xIn1 = xMax - m.hollowWall;
  const yIn0 = yMin + m.hollowWall;
  const yIn1 = yMax - m.hollowWall;
  if (!(xIn1 - xIn0 > EPS && yIn1 - yIn0 > EPS && top > EPS && L >= 2 && W >= 2)) return null;
  const rOut = m.tubeOuter / 2;
  const rIn = m.tubeInner / 2;
  if (!(rIn > EPS && rOut - rIn > EPS) || rOut >= m.pitch - m.gap - m.hollowWall - 1e-4 || rOut >= m.pitch / 2 - 1e-4) return null;
  const tubeSeg = (L - 1) * (W - 1) > MANY_ROUND_PIECES ? FEW_STUD_SEGMENTS : STUD_SEGMENTS;

  const tx = Array.from({ length: L }, (_, i) => (i === 0 ? xIn0 : i === L - 1 ? xIn1 : gridX(settings, m, i + 0.5)));
  const ty = Array.from({ length: W }, (_, j) => (j === 0 ? yIn0 : j === W - 1 ? yIn1 : -gridZ(settings, m, W - 1 - j + 0.5)));

  const ceilV = new Int32Array(L * W);
  for (let j = 0; j < W; j += 1) {
    for (let i = 0; i < L; i += 1) ceilV[j * L + i] = mb.addVert(tx[i], ty[j], top);
  }
  const cv = (i: number, j: number) => ceilV[j * L + i];

  for (let j = 0; j < W - 1; j += 1) {
    const cy = -gridZ(settings, m, W - 1 - j);
    for (let i = 0; i < L - 1; i += 1) {
      const cx = gridX(settings, m, i + 1);
      const corners: [number, number, number, number] = [cv(i, j), cv(i + 1, j), cv(i + 1, j + 1), cv(i, j + 1)];
      const outTop = addCircleVerts(mb, cx, cy, rOut, top, tubeSeg);
      const outBot = addCircleVerts(mb, cx, cy, rOut, 0, tubeSeg);
      const inBot = addCircleVerts(mb, cx, cy, rIn, 0, tubeSeg);
      const inTop = addCircleVerts(mb, cx, cy, rIn, top, tubeSeg);
      connectCellToRing(mb, corners, outTop, false);
      for (let k = 0; k < tubeSeg; k += 1) {
        const kn = (k + 1) % tubeSeg;
        mb.addQuad(outBot[k], outBot[kn], outTop[kn], outTop[k]);
        mb.addQuad(outBot[k], inBot[k], inBot[kn], outBot[kn]);
        mb.addQuad(inBot[k], inTop[k], inTop[kn], inBot[kn]);
      }
      for (let k = 1; k < tubeSeg - 1; k += 1) mb.addTri(inTop[0], inTop[k + 1], inTop[k]);
    }
  }

  const inFront = Array.from({ length: L }, (_, i) => mb.addVert(tx[i], yIn0, 0));
  const inBack = Array.from({ length: L }, (_, i) => mb.addVert(tx[i], yIn1, 0));
  const inLeft = Array.from({ length: W }, (_, j) => (j === 0 ? inFront[0] : j === W - 1 ? inBack[0] : mb.addVert(xIn0, ty[j], 0)));
  const inRight = Array.from({ length: W }, (_, j) => (j === 0 ? inFront[L - 1] : j === W - 1 ? inBack[L - 1] : mb.addVert(xIn1, ty[j], 0)));

  for (let i = 0; i < L - 1; i += 1) {
    mb.addQuad(inFront[i + 1], inFront[i], cv(i, 0), cv(i + 1, 0));
    mb.addQuad(inBack[i], inBack[i + 1], cv(i + 1, W - 1), cv(i, W - 1));
  }
  for (let j = 0; j < W - 1; j += 1) {
    mb.addQuad(inLeft[j], inLeft[j + 1], cv(0, j + 1), cv(0, j));
    mb.addQuad(inRight[j + 1], inRight[j], cv(L - 1, j), cv(L - 1, j + 1));
  }

  // Bottom rim connecting outer perimeter to inner hollow perimeter
  mb.addTri(botFront[0], inFront[0], botFront[1]);
  for (let i = 1; i < L - 1; i += 1) mb.addQuad(botFront[i], inFront[i - 1], inFront[i], botFront[i + 1]);
  mb.addTri(botFront[L - 1], inFront[L - 2], inFront[L - 1]);
  mb.addTri(botFront[L - 1], inFront[L - 1], botFront[L]);

  mb.addTri(botBack[0], botBack[1], inBack[0]);
  for (let i = 1; i < L - 1; i += 1) mb.addQuad(botBack[i], botBack[i + 1], inBack[i], inBack[i - 1]);
  mb.addTri(botBack[L - 1], inBack[L - 1], inBack[L - 2]);
  mb.addTri(botBack[L - 1], botBack[L], inBack[L - 1]);

  mb.addTri(botLeft[0], botLeft[1], inLeft[0]);
  for (let j = 1; j < W - 1; j += 1) mb.addQuad(botLeft[j], botLeft[j + 1], inLeft[j], inLeft[j - 1]);
  mb.addTri(botLeft[W - 1], inLeft[W - 1], inLeft[W - 2]);
  mb.addTri(botLeft[W - 1], botLeft[W], inLeft[W - 1]);

  mb.addTri(botRight[0], inRight[0], botRight[1]);
  for (let j = 1; j < W - 1; j += 1) mb.addQuad(botRight[j], inRight[j - 1], inRight[j], botRight[j + 1]);
  mb.addTri(botRight[W - 1], inRight[W - 2], inRight[W - 1]);
  mb.addTri(botRight[W - 1], inRight[W - 1], botRight[W]);

  return mb.toManifold(rt, keep);
}

/**
 * Stitches Left endcap + `midCount` translated copies of a 1-pitch interior slice + Right endcap along X
 * into a single indexed Manifold, welding only vertices on the cut planes.
 */
function stitchXPeriodicIndexed(rt: Runtime, keep: Keep, leftEnd: Manifold, midSlice: Manifold, rightEnd: Manifold, xMidLo: number, xMidHi: number, midCount: number): Manifold | null {
  const pitch = xMidHi - xMidLo;
  const eps = 1e-4;
  type Piece = { vp: Float32Array; numProp: number; tris: number[] };
  const extract = (m: Manifold, dropLo: number | null, dropHi: number | null): Piece => {
    const mesh = m.getMesh();
    const vp = Float32Array.from(mesh.vertProperties);
    const tv = mesh.triVerts;
    const s = mesh.numProp;
    const tris: number[] = [];
    for (let i = 0; i < tv.length; i += 3) {
      const a = tv[i], b = tv[i + 1], c = tv[i + 2];
      const xa = vp[a * s], xb = vp[b * s], xc = vp[c * s];
      if (dropLo !== null && Math.abs(xa - dropLo) < eps && Math.abs(xb - dropLo) < eps && Math.abs(xc - dropLo) < eps) continue;
      if (dropHi !== null && Math.abs(xa - dropHi) < eps && Math.abs(xb - dropHi) < eps && Math.abs(xc - dropHi) < eps) continue;
      tris.push(a, b, c);
    }
    (mesh as unknown as { delete?: () => void }).delete?.();
    return { vp, numProp: s, tris };
  };

  const left = extract(leftEnd, null, xMidLo);
  const mid = extract(midSlice, xMidLo, xMidHi);
  const right = extract(rightEnd, xMidHi, null);

  const outVerts: number[] = [];
  const outTris: number[] = [];
  const cutMap = new Map<string, number>();
  const shiftL = -((midCount - 1) * pitch) / 2;

  const addPiece = (piece: Piece, dx: number, loCutX: number | null, hiCutX: number | null) => {
    const numV = piece.vp.length / piece.numProp;
    const remap = new Int32Array(numV).fill(-1);
    const s = piece.numProp;
    for (let i = 0; i < piece.tris.length; i += 1) {
      const v = piece.tris[i];
      let id = remap[v];
      if (id === -1) {
        const rawX = piece.vp[v * s];
        const x = rawX + dx;
        const y = piece.vp[v * s + 1];
        const z = piece.vp[v * s + 2];
        const onCut = (loCutX !== null && Math.abs(rawX - loCutX) < eps) || (hiCutX !== null && Math.abs(rawX - hiCutX) < eps);
        if (onCut) {
          const key = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
          const existing = cutMap.get(key);
          if (existing !== undefined) {
            id = existing;
          } else {
            id = outVerts.length / 3;
            outVerts.push(x, y, z);
            cutMap.set(key, id);
          }
        } else {
          id = outVerts.length / 3;
          outVerts.push(x, y, z);
        }
        remap[v] = id;
      }
      outTris.push(id);
    }
  };

  addPiece(left, shiftL, null, xMidLo);
  for (let k = 0; k < midCount; k += 1) addPiece(mid, shiftL + k * pitch, xMidLo, xMidHi);
  addPiece(right, shiftL + (midCount - 1) * pitch, xMidHi, null);

  const mesh = new rt.Mesh({
    numProp: 3,
    vertProperties: new Float32Array(outVerts),
    triVerts: new Uint32Array(outTris),
  });
  try {
    const out = rt.Manifold.ofMesh(mesh);
    if (out.status() !== "NoError" || out.isEmpty()) {
      out.delete();
      return null;
    }
    return keep(out);
  } catch {
    return null;
  } finally {
    (mesh as unknown as { delete?: () => void }).delete?.();
  }
}

/** Fast hollow slope / invertedSlope / ridge via 1-pitch X-periodic tube slice. */
function buildFastSlope(rt: Runtime, keep: Keep, settings: BrickSettings, m: BrickMeasures): Manifold | null {
  const L = settings.brickLength;
  const W = settings.brickWidth;
  if (!settings.brickHollow || L < 4 || W < 2) return null;
  const h = brickBodyHeight(settings);
  const top = h - m.top;
  const p = m.pitch;
  if (!(top > EPS) || m.tubeOuter / 2 >= p / 2 - 0.01 || p / 2 - m.gap <= m.hollowWall + 1e-3) return null;

  const prof = keep(new rt.CrossSection([brickSlopeProfile(settings, m)]));
  const inner = keep(prof.offset(-m.hollowWall, "Miter"));
  if (!(inner.area() > EPS)) return null;
  const lowest = inner.toPolygons().flat().filter(([, z]) => z <= m.hollowWall + 1e-4);
  const ys = lowest.map(([y]) => y);
  if (ys.length < 2 || Math.max(...ys) - Math.min(...ys) <= EPS) return null;
  const opened = keep(rt.CrossSection.union([
    inner,
    keep(keep(rt.CrossSection.square([Math.max(...ys) - Math.min(...ys), m.hollowWall + 1 + 1e-3])).translate([Math.min(...ys), -1])),
  ]));
  const hollowSec = keep(prof.subtract(opened));
  const along = (sec: CrossSection, len: number, x0: number) =>
    keep(keep(keep(rt.Manifold.extrude(sec, len)).rotate([90, 0, 90])).translate([x0, 0, 0]));

  const seg = (L - 1) * (W - 1) > MANY_ROUND_PIECES ? FEW_STUD_SEGMENTS : STUD_SEGMENTS;
  const ring = keep(keep(rt.CrossSection.circle(m.tubeOuter / 2, seg)).subtract(keep(rt.CrossSection.circle(m.tubeInner / 2, seg))));
  const tplTube = keep(rt.Manifold.extrude(ring, top));
  const ySpots = Array.from({ length: W - 1 }, (_, j) => -gridZ(settings, m, j + 1));
  const colTubes = keep(rt.Manifold.compose(ySpots.map((y) => keep(tplTube.translate([0, y, 0])))));

  const midOuter = along(prof, p, -p / 2);
  const midShell = along(hollowSec, p, -p / 2);
  let midWithTubes = keep(midShell.add(keep(colTubes.intersect(midOuter))));
  if (settings.brickType === "invertedSlope") {
    const tplBore = keep(keep(rt.Manifold.cylinder(top + 1, m.tubeInner / 2, m.tubeInner / 2, seg)).translate([0, 0, -1]));
    const colBores = keep(rt.Manifold.compose(ySpots.map((y) => keep(tplBore.translate([0, y, 0])))));
    midWithTubes = keep(midWithTubes.subtract(colBores));
  }

  const capLen = p / 2 - m.gap;
  const wallLen = Math.min(capLen, m.hollowWall);
  const hollowLen = Math.max(0, capLen - wallLen);
  let leftEnd = hollowLen > EPS
    ? keep(along(prof, wallLen, -p / 2 - capLen).add(along(hollowSec, hollowLen, -p / 2 - hollowLen)))
    : along(prof, capLen, -p / 2 - capLen);
  let rightEnd = hollowLen > EPS
    ? keep(along(hollowSec, hollowLen, p / 2).add(along(prof, wallLen, p / 2 + hollowLen)))
    : along(prof, capLen, p / 2);

  const studs = brickStudCentres(settings);
  const fullGridStuds = studs.length === L * W;
  if (fullGridStuds && m.stud / 2 < p / 2 - m.gap - 1e-4) {
    // Inverted slopes carry a full L x W stud grid on top: slice half-studs right into the 1-pitch slices.
    const sSeg = studs.length > MANY_ROUND_PIECES ? FEW_STUD_SEGMENTS : STUD_SEGMENTS;
    const halfW = (W * p) / 2;
    const yMin = -halfW + m.gap;
    const yMax = halfW - m.gap;
    const studYs = Array.from({ length: W }, (_, j) => -gridZ(settings, m, j + 0.5));
    const studCyl = keep(rt.Manifold.cylinder(m.studHeight + 0.01, m.stud / 2, m.stud / 2, sSeg));
    const studCol = keep(rt.Manifold.compose(studYs.map((y) => keep(studCyl.translate([0, y, h - 0.01])))));
    const studBox = (x0: number, x1: number) => keep(keep(rt.Manifold.cube([x1 - x0, yMax - yMin + 2, m.studHeight + 1])).translate([x0, yMin - 1, h - 0.5]));
    const rHalf = keep(keep(studCol.translate([-p / 2, 0, 0])).intersect(studBox(-p / 2, 0)));
    const lHalf = keep(keep(studCol.translate([p / 2, 0, 0])).intersect(studBox(0, p / 2)));
    midWithTubes = keep(midWithTubes.add(keep(rt.Manifold.compose([rHalf, lHalf]))));
    leftEnd = keep(leftEnd.add(keep(keep(studCol.translate([-p / 2, 0, 0])).intersect(studBox(-p / 2 - capLen, -p / 2)))));
    rightEnd = keep(rightEnd.add(keep(keep(studCol.translate([p / 2, 0, 0])).intersect(studBox(p / 2, p / 2 + capLen)))));
    return stitchXPeriodicIndexed(rt, keep, leftEnd, midWithTubes, rightEnd, -p / 2, p / 2, L - 1);
  }

  let body = stitchXPeriodicIndexed(rt, keep, leftEnd, midWithTubes, rightEnd, -p / 2, p / 2, L - 1);
  if (!body) return null;
  if (studs.length) {
    const sSeg = studs.length > MANY_ROUND_PIECES ? FEW_STUD_SEGMENTS : STUD_SEGMENTS;
    const tplS = keep(rt.Manifold.cylinder(m.studHeight + 0.01, m.stud / 2, m.stud / 2, sSeg));
    const compS = keep(rt.Manifold.compose(studs.map(({ x, z }) => keep(tplS.translate([x, -z, h - 0.01])))));
    body = keep(body.add(compS));
  }
  return body;
}

/**
 * Fast hollow pinHole brick via 1-pitch X-periodic slice (walls + tubes + sleeve + bore + collar seats + half-studs).
 * Stops each tube's bore at `centre` where the horizontal sleeve completely seals the upper half, eliminating
 * the thousands of trapped closed-cavity shells that made `part.decompose()` take minutes on 48 x 48.
 */
function buildFastPinHole(rt: Runtime, keep: Keep, settings: BrickSettings, m: BrickMeasures): Manifold | null {
  const L = settings.brickLength;
  const W = settings.brickWidth;
  if (!settings.brickHollow || L < 4 || W < 2) return null;
  const h = brickBodyHeight(settings);
  const top = h - m.top;
  const p = m.pitch;
  const { centre, xs } = brickPinHoles(settings, m);
  if (xs.length !== L - 1) return null;
  const sleeveR = m.hole / 2 + m.wall;
  const rIn = m.tubeInner / 2;
  if (
    !(top > EPS)
    || sleeveR >= p / 2 - 0.01
    || m.tubeOuter / 2 >= p / 2 - 0.01
    || m.holeSeat / 2 >= p / 2 - 0.01
    || p / 2 - m.gap <= m.hollowWall + 1e-3
    || sleeveR <= rIn + 1e-3
    || centre - Math.sqrt(sleeveR * sleeveR - rIn * rIn) < 0
  ) return null;

  const studs = brickStudCentres(settings);
  if (studs.length !== 0 && studs.length !== L * W) return null;
  if (studs.length > 0 && m.stud / 2 >= p / 2 - m.gap - 1e-4) return null;

  const halfW = (W * p) / 2;
  const yMin = -halfW + m.gap;
  const yMax = halfW - m.gap;
  const prof = keep(keep(rt.CrossSection.square([yMax - yMin, h])).translate([yMin, 0]));
  const hole2d = keep(keep(rt.CrossSection.square([yMax - yMin - 2 * m.hollowWall, top + 1])).translate([yMin + m.hollowWall, -1]));
  const hollowSec = keep(prof.subtract(hole2d));
  const along = (sec: CrossSection, len: number, x0: number) =>
    keep(keep(keep(rt.Manifold.extrude(sec, len)).rotate([90, 0, 90])).translate([x0, 0, 0]));

  const seg = (L - 1) * (W - 1) > MANY_ROUND_PIECES ? FEW_STUD_SEGMENTS : STUD_SEGMENTS;
  const boreTop = Math.min(top, centre);
  const tplTube = keep(
    keep(rt.Manifold.cylinder(top, m.tubeOuter / 2, m.tubeOuter / 2, seg))
      .subtract(keep(keep(rt.Manifold.cylinder(boreTop + 1, rIn, rIn, seg)).translate([0, 0, -1]))),
  );
  const ySpots = Array.from({ length: W - 1 }, (_, j) => -gridZ(settings, m, j + 1));
  const colTubes = keep(rt.Manifold.compose(ySpots.map((y) => keep(tplTube.translate([0, y, 0])))));

  const across = (r: number, len: number, y: number) =>
    keep(keep(keep(rt.Manifold.cylinder(len, r, r, STUD_SEGMENTS, true)).rotate([90, 0, 0])).translate([0, y, centre]));
  const sleeve = across(sleeveR, 2 * halfW - 2 * m.gap, 0);
  const cutAll = keep(rt.Manifold.union([
    across(m.hole / 2, 2 * halfW + 2, 0),
    across(m.holeSeat / 2, 2 * m.holeSeatDepth, halfW - m.gap),
    across(m.holeSeat / 2, 2 * m.holeSeatDepth, -(halfW - m.gap)),
  ]));

  const midOuter = along(prof, p, -p / 2);
  const midShell = along(hollowSec, p, -p / 2);
  let midBody = keep(keep(keep(keep(midShell.add(colTubes)).add(sleeve)).intersect(midOuter)).subtract(cutAll));

  const capLen = p / 2 - m.gap;
  const wallLen = Math.min(capLen, m.hollowWall);
  const hollowLen = Math.max(0, capLen - wallLen);
  let leftEnd = hollowLen > EPS
    ? keep(along(prof, wallLen, -p / 2 - capLen).add(along(hollowSec, hollowLen, -p / 2 - hollowLen)))
    : along(prof, capLen, -p / 2 - capLen);
  let rightEnd = hollowLen > EPS
    ? keep(along(hollowSec, hollowLen, p / 2).add(along(prof, wallLen, p / 2 + hollowLen)))
    : along(prof, capLen, p / 2);

  if (studs.length > 0) {
    const sSeg = studs.length > MANY_ROUND_PIECES ? FEW_STUD_SEGMENTS : STUD_SEGMENTS;
    const studYs = Array.from({ length: W }, (_, j) => -gridZ(settings, m, j + 0.5));
    const studCyl = keep(rt.Manifold.cylinder(m.studHeight + 0.01, m.stud / 2, m.stud / 2, sSeg));
    const studCol = keep(rt.Manifold.compose(studYs.map((y) => keep(studCyl.translate([0, y, h - 0.01])))));
    const studBox = (x0: number, x1: number) => keep(keep(rt.Manifold.cube([x1 - x0, yMax - yMin + 2, m.studHeight + 1])).translate([x0, yMin - 1, h - 0.5]));
    const rightHalfStud = keep(keep(studCol.translate([-p / 2, 0, 0])).intersect(studBox(-p / 2, 0)));
    const leftHalfStud = keep(keep(studCol.translate([p / 2, 0, 0])).intersect(studBox(0, p / 2)));
    midBody = keep(midBody.add(keep(rt.Manifold.compose([rightHalfStud, leftHalfStud]))));
    leftEnd = keep(leftEnd.add(keep(keep(studCol.translate([-p / 2, 0, 0])).intersect(studBox(-p / 2 - capLen, -p / 2)))));
    rightEnd = keep(rightEnd.add(keep(keep(studCol.translate([p / 2, 0, 0])).intersect(studBox(p / 2, p / 2 + capLen)))));
  }

  return stitchXPeriodicIndexed(rt, keep, leftEnd, midBody, rightEnd, -p / 2, p / 2, L - 1);
}

/** Fast door / window frame brick: tiled solid stud-top slab + template/composed hollow legs & pins + opening cut. */
function buildFastFrameBrick(rt: Runtime, keep: Keep, settings: BrickSettings, m: BrickMeasures): Manifold | null {
  const frame = brickFrameOpening(settings, m);
  if (!frame) return null;
  let body = buildIndexedRectBrick(rt, keep, settings, m, false);
  if (!body) return null;
  const height = brickBodyHeight(settings);
  const cells = brickCells(settings);
  if (settings.brickHollow) {
    for (const { cells: group, top } of brickHollowGroups(settings, m, cells, height)) {
      if (!(top > EPS)) continue;
      const squares = group.map(([i, j]) =>
        keep(keep(rt.CrossSection.square([gridX(settings, m, i + 1) - gridX(settings, m, i), gridZ(settings, m, j + 1) - gridZ(settings, m, j)])).translate([gridX(settings, m, i), -gridZ(settings, m, j + 1)])),
      );
      const inner = keep(keep(rt.CrossSection.union(squares)).offset(-m.gap, "Miter").offset(-m.hollowWall, "Miter"));
      if (inner.area() > EPS) body = keep(body.subtract(keep(keep(rt.Manifold.extrude(inner, top + 1)).translate([0, 0, -1]))));
      const tubes = tubeSpots(settings, group);
      const pins = brickPinSpots(group);
      const seg = tubes.length + pins.length > MANY_ROUND_PIECES ? FEW_STUD_SEGMENTS : STUD_SEGMENTS;
      const grips: Manifold[] = [];
      if (tubes.length) {
        const ring = keep(keep(rt.CrossSection.circle(m.tubeOuter / 2, seg)).subtract(keep(rt.CrossSection.circle(m.tubeInner / 2, seg))));
        const tpl = keep(rt.Manifold.extrude(ring, top));
        for (const [gx, gz] of tubes) grips.push(keep(tpl.translate([gridX(settings, m, gx), -gridZ(settings, m, gz), 0])));
      }
      if (pins.length) {
        const tplPin = keep(rt.Manifold.cylinder(top, m.pin / 2, m.pin / 2, seg));
        for (const [gx, gz] of pins) grips.push(keep(tplPin.translate([gridX(settings, m, gx), -gridZ(settings, m, gz), 0])));
      }
      if (grips.length) body = keep(body.add(keep(rt.Manifold.compose(grips))));
    }
  }
  const half = (settings.brickWidth * m.pitch) / 2;
  return keep(body.subtract(keep(keep(rt.Manifold.cube([frame.x1 - frame.x0, 2 * half + 2, frame.y1 - frame.y0])).translate([frame.x0, -half - 1, frame.y0]))));
}

/**
 * Fast exact builder for large rectangular clamping bricks (>= 200 cells, e.g. 16x16 to 48x48).
 * Returns null for small bricks or unsupported variants so `brickPiece` runs its original path unchanged.
 */
export function fastBrickPiece(rt: Runtime, keep: Keep, settings: BrickSettings, m: BrickMeasures): Manifold | null {
  const L = settings.brickLength;
  const W = settings.brickWidth;
  const type = settings.brickType;
  // Keep 16x16 non-hollow baseplates (256 cells, saved in v1.213.0.lyl) on the original path for identical triangle counts;
  // hollow 16x16 bricks and >16x16 baseplates (up to 48x48) use the fast indexed builder.
  const minCells = type === "block" && !settings.brickHollow ? 257 : FAST_CELL_THRESHOLD;
  if (L < 4 || W < 4 || L * W < minCells) return null;
  if (type === "block") {
    return buildIndexedRectBrick(rt, keep, settings, m, settings.brickHollow);
  }
  if (type === "door" || type === "window") {
    return buildFastFrameBrick(rt, keep, settings, m);
  }
  if (type === "slope" || type === "invertedSlope" || type === "ridge") {
    return buildFastSlope(rt, keep, settings, m);
  }
  if (type === "pinHole") {
    return buildFastPinHole(rt, keep, settings, m);
  }
  return null;
}
