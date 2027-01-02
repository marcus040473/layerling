import type { OcctKernel, ShapeHandle } from "occt-wasm";
import type { CadModifierProfileLoop, CadModifierProfileSegment } from "@/lib/cadModifierTypes";
import { applyCadTransform } from "@/lib/cadModifierRuntime";
import { profileArcPoint, profileExtrusionSolid, type ProfileSolidOptions } from "@/lib/cadProfileSolid";
import { withSolidHandles, type OwnShape } from "@/lib/cadSolidHandles";
import { isKernelMemoryFault } from "@/lib/kernelFault";
import type { PanelScaleArc, Point2D } from "@/lib/panelScale";

/*
 * Exact OCCT B-Rep solid for the panel scale (panelScale.ts, Discussion #2731).
 *
 * Pure serializable input (no Three.js or font dependency, safe inside the CAD worker):
 * - Ticks are exact extruded planar prisms (6 planar faces each).
 * - Optional connecting arc is an exact circular annular sector or ring (true cylindrical faces),
 *   joined with the ticks into one clean solid. For STEP export (`options.forStep`), the arc and
 *   non-overlapping radial ticks are built directly as one 2D outline of lines and circular arcs
 *   extruded once (avoiding 3D fuseAll + unifySameDomain while keeping identical volume and face types);
 *   the edge tool keeps the fuseAll path so saved edge numbers do not move.
 * - Numbers arrive as the font's exact Bezier/line profile loops and are extruded via profileExtrusionSolid
 *   so every curved digit keeps true B-spline/Bezier side faces and planar caps. Identical translated glyphs
 *   are extruded once and moved into place via cad.translate, which preserves edge order identically.
 */

export type PanelScaleSolidFields = {
  height: number;
  ticks: Array<{ corners: Point2D[] }>;
  arc?: PanelScaleArc;
  glyphs: CadModifierProfileLoop[][];
  stretch?: [number, number, number];
};

const TINY = 1e-9;

function circleLoop(cx: number, cz: number, r: number): CadModifierProfileLoop {
  const start = { x: cx + r, z: cz };
  return {
    ...start,
    segments: [{ kind: "arc", ...start, cx, cz, rx: r, rz: r, start: 0, end: Math.PI * 2 }],
  };
}

/** Splits an arc segment into pieces <= 1.85*PI so every OCCT three-point arc is unambiguous while keeping <= 270 deg arcs as a single cylinder face. */
function arcSegments(
  cx: number,
  cz: number,
  r: number,
  start: number,
  end: number,
  maxPieceSweep = Math.PI * 0.9,
): CadModifierProfileSegment[] {
  const sweep = end - start;
  if (Math.abs(sweep) < 1e-9) return [];
  const pieces = Math.max(1, Math.ceil(Math.abs(sweep) / maxPieceSweep));
  const out: CadModifierProfileSegment[] = [];
  for (let i = 0; i < pieces; i += 1) {
    const a0 = start + (sweep * i) / pieces;
    const a1 = start + (sweep * (i + 1)) / pieces;
    const pt = profileArcPoint({ cx, cz, rx: r, rz: r }, a1);
    out.push({ kind: "arc", ...pt, cx, cz, rx: r, rz: r, start: a0, end: a1 });
  }
  return out;
}

function arcProfileLoops(arc: PanelScaleArc): CadModifierProfileLoop[] {
  if (arc.fullCircle) {
    return [circleLoop(arc.cx, arc.cz, arc.outerRadius), circleLoop(arc.cx, arc.cz, arc.innerRadius)];
  }
  const startOuter = profileArcPoint({ cx: arc.cx, cz: arc.cz, rx: arc.outerRadius, rz: arc.outerRadius }, arc.startAngle);
  const endInner = profileArcPoint({ cx: arc.cx, cz: arc.cz, rx: arc.innerRadius, rz: arc.innerRadius }, arc.endAngle);
  const segments: CadModifierProfileSegment[] = [
    ...arcSegments(arc.cx, arc.cz, arc.outerRadius, arc.startAngle, arc.endAngle),
    { kind: "line", ...endInner },
    ...arcSegments(arc.cx, arc.cz, arc.innerRadius, arc.endAngle, arc.startAngle),
    { kind: "line", ...startOuter },
  ];
  return [{ ...startOuter, segments }];
}

/** Twice the signed area of a 2D polygon in (x, z). */
function signedPolygonArea2(points: readonly Point2D[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.z - b.x * a.z;
  }
  return sum;
}

/**
 * Extrudes a simple planar tick polygon directly into a solid without the per-solid
 * profileExtrusionSolid validation round-trip (preserving exact edge order).
 */
function tickPrism(cad: OcctKernel, own: OwnShape, corners: readonly Point2D[], height: number): ShapeHandle {
  if (corners.length < 3 || !corners.every((p) => Number.isFinite(p.x) && Number.isFinite(p.z))) {
    throw new Error("A panel scale tick has an invalid outline");
  }
  if (Math.abs(signedPolygonArea2(corners)) <= 1e-12) {
    throw new Error("A panel scale tick has zero area");
  }
  const edges: ShapeHandle[] = [];
  for (let i = 0; i < corners.length; i += 1) {
    const a = corners[i];
    const b = corners[(i + 1) % corners.length];
    if (Math.hypot(a.x - b.x, a.z - b.z) <= TINY) throw new Error("A panel scale tick has a zero-length edge");
    edges.push(own(cad.makeLineEdge({ x: a.x, y: 0, z: a.z }, { x: b.x, y: 0, z: b.z })));
  }
  const face = own(cad.makeFace(own(cad.makeWire(edges))));
  const extruded = own(cad.extrude(face, 0, height, 0));
  const solids = cad.isSolid(extruded) ? [extruded] : cad.getSubShapes(extruded, "solid").map(own);
  if (solids.length !== 1) throw new Error("A panel scale tick did not become one solid");
  return solids[0];
}

/** Intersection of segment a -> b with the circle of radius R around (cx, cz), returning the hit on (0, 1) or null. */
function segmentCircleHit(a: Point2D, b: Point2D, cx: number, cz: number, r: number): Point2D | null {
  const ax = a.x - cx;
  const az = a.z - cz;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const A = dx * dx + dz * dz;
  if (A <= 1e-18) return null;
  const B = 2 * (ax * dx + az * dz);
  const C = ax * ax + az * az - r * r;
  const disc = B * B - 4 * A * C;
  if (disc < 0) return null;
  const u = (-B + Math.sqrt(disc)) / (2 * A);
  if (!(u > 1e-9 && u < 1 - 1e-9)) return null;
  return { x: a.x + dx * u, z: a.z + dz * u };
}

/** Intersection of two 2D segments a -> b and c -> d, returning the point when strictly inside both, else null. */
function segmentLineHit(a: Point2D, b: Point2D, c: Point2D, d: Point2D): Point2D | null {
  const rX = b.x - a.x;
  const rZ = b.z - a.z;
  const sX = d.x - c.x;
  const sZ = d.z - c.z;
  const denom = rX * sZ - rZ * sX;
  if (Math.abs(denom) <= 1e-12) return null;
  const qpx = c.x - a.x;
  const qpz = c.z - a.z;
  const t = (qpx * sZ - qpz * sX) / denom;
  const u = (qpx * rZ - qpz * rX) / denom;
  if (!(t > 1e-7 && t < 1 - 1e-7 && u > 1e-7 && u < 1 - 1e-7)) return null;
  return { x: a.x + t * rX, z: a.z + t * rZ };
}

/**
 * Exact 2D union profile of a dial arc and its non-overlapping radial ticks (lines + circular arcs),
 * returning the loops for one single extrusion or null when any tick does not meet the arc cleanly.
 */
function dialArcWithTicksLoops(arc: PanelScaleArc, ticks: ReadonlyArray<{ corners: Point2D[] }>): CadModifierProfileLoop[] | null {
  if (ticks.length === 0) return null;
  const R = arc.outerRadius;
  const rIn = arc.innerRadius;
  const baseAngle = arc.startAngle;
  const norm = (angle: number) => {
    let a = angle;
    while (a < baseAngle - 0.5) a += Math.PI * 2;
    while (a >= baseAngle + Math.PI * 2 - 0.5) a -= Math.PI * 2;
    return a;
  };
  type Hit = {
    a0: number;
    a1: number;
    pIn0: Point2D;
    pIn1: Point2D;
    pInt0: Point2D;
    pOut0: Point2D;
    pOut1: Point2D;
    pInt1: Point2D;
  };
  const hits: Hit[] = [];
  for (const tick of ticks) {
    if (tick.corners.length !== 4) return null;
    const [c0, c1, c2, c3] = tick.corners;
    const r0 = Math.hypot(c0.x - arc.cx, c0.z - arc.cz);
    const r3 = Math.hypot(c3.x - arc.cx, c3.z - arc.cz);
    const r1 = Math.hypot(c1.x - arc.cx, c1.z - arc.cz);
    const r2 = Math.hypot(c2.x - arc.cx, c2.z - arc.cz);
    if (!(r0 > rIn + 1e-5 && r3 > rIn + 1e-5 && r0 < R - 1e-5 && r3 < R - 1e-5 && r1 > R + 1e-5 && r2 > R + 1e-5)) {
      return null;
    }
    const i0 = segmentCircleHit(c0, c1, arc.cx, arc.cz, R);
    const i1 = segmentCircleHit(c3, c2, arc.cx, arc.cz, R);
    if (!i0 || !i1) return null;
    const a0 = norm(Math.atan2(i0.z - arc.cz, i0.x - arc.cx));
    const a1 = norm(Math.atan2(i1.z - arc.cz, i1.x - arc.cx));
    let d = a1 - a0;
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    if (Math.abs(d) < 1e-6) return null;
    if (d > 0) {
      hits.push({ a0, a1: a0 + d, pIn0: c0, pIn1: c3, pInt0: i0, pOut0: c1, pOut1: c2, pInt1: i1 });
    } else {
      hits.push({ a0: a1, a1: a1 - d, pIn0: c3, pIn1: c0, pInt0: i1, pOut0: c2, pOut1: c1, pInt1: i0 });
    }
  }
  hits.sort((a, b) => a.a0 - b.a0);
  for (let i = 0; i + 1 < hits.length; i += 1) {
    if (hits[i].a1 >= hits[i + 1].a0 - 1e-5) return null;
  }
  if (arc.fullCircle) {
    const wrapGap = hits[0].a0 + Math.PI * 2 - hits[hits.length - 1].a1;
    if (wrapGap <= 1e-5) return null;
    const segs: CadModifierProfileSegment[] = [];
    for (let i = 0; i < hits.length; i += 1) {
      const h = hits[i];
      const next = hits[(i + 1) % hits.length];
      segs.push({ kind: "line", ...h.pOut0 }, { kind: "line", ...h.pOut1 }, { kind: "line", ...h.pInt1 });
      const nextA = i + 1 < hits.length ? next.a0 : next.a0 + Math.PI * 2;
      segs.push(...arcSegments(arc.cx, arc.cz, R, h.a1, nextA));
    }
    return [{ ...hits[0].pInt0, segments: segs }, circleLoop(arc.cx, arc.cz, rIn)];
  }
  // Partial arc: every tick's outer-arc hit must sit inside [startAngle, endAngle].
  const first = hits[0];
  const last = hits[hits.length - 1];
  if (first.a0 < arc.startAngle - 1e-6 || last.a1 > arc.endAngle + 1e-6) return null;

  const startOuter = profileArcPoint({ cx: arc.cx, cz: arc.cz, rx: R, rz: R }, arc.startAngle);
  const startInner = profileArcPoint({ cx: arc.cx, cz: arc.cz, rx: rIn, rz: rIn }, arc.startAngle);
  const endOuter = profileArcPoint({ cx: arc.cx, cz: arc.cz, rx: R, rz: R }, arc.endAngle);
  const endInner = profileArcPoint({ cx: arc.cx, cz: arc.cz, rx: rIn, rz: rIn }, arc.endAngle);

  const segs: CadModifierProfileSegment[] = [];
  let curA = arc.startAngle;
  for (const h of hits) {
    if (h.a0 > curA + 1e-6) segs.push(...arcSegments(arc.cx, arc.cz, R, curA, h.a0));
    segs.push({ kind: "line", ...h.pOut0 }, { kind: "line", ...h.pOut1 }, { kind: "line", ...h.pInt1 });
    curA = h.a1;
  }
  if (arc.endAngle > curA + 1e-6) segs.push(...arcSegments(arc.cx, arc.cz, R, curA, arc.endAngle));

  // If the end tick's inner corner pokes slightly past the arc's radial end cap (panelScale.ts halfEnd),
  // follow its exact corner so volume and face count match fuseAll identically.
  const endSideHit = segmentLineHit(last.pIn1, last.pOut1, endInner, endOuter);
  const endInHit = endSideHit ? segmentLineHit(last.pIn0, last.pIn1, endInner, endOuter) : null;
  if (endSideHit && endInHit) {
    segs.push({ kind: "line", ...endSideHit }, { kind: "line", ...last.pIn1 }, { kind: "line", ...endInHit }, { kind: "line", ...endInner });
  } else {
    segs.push({ kind: "line", ...endInner });
  }

  segs.push(...arcSegments(arc.cx, arc.cz, rIn, arc.endAngle, arc.startAngle, Math.PI * 1.85));

  const startSideHit = segmentLineHit(first.pIn0, first.pOut0, startInner, startOuter);
  const startInHit = startSideHit ? segmentLineHit(first.pIn0, first.pIn1, startInner, startOuter) : null;
  if (startSideHit && startInHit) {
    segs.push({ kind: "line", ...startInHit }, { kind: "line", ...first.pIn0 }, { kind: "line", ...startSideHit }, { kind: "line", ...startOuter });
  } else {
    segs.push({ kind: "line", ...startOuter });
  }
  return [{ ...startOuter, segments: segs }];
}

/** Translation-invariant key for caching identical glyph outlines extruded to the same height. */
function glyphCacheKey(loops: readonly CadModifierProfileLoop[]): { key: string; ox: number; oz: number } {
  const ox = loops[0].x;
  const oz = loops[0].z;
  const q = (v: number) => Math.round(v * 1e5);
  const parts: string[] = [];
  for (const loop of loops) {
    parts.push(`${q(loop.x - ox)},${q(loop.z - oz)}`);
    for (const seg of loop.segments) {
      if (seg.kind === "line") {
        parts.push(`L${q(seg.x - ox)},${q(seg.z - oz)}`);
      } else if (seg.kind === "bezier") {
        parts.push(`B${q(seg.x - ox)},${q(seg.z - oz)}:${seg.controls.map((c) => `${q(c.x - ox)},${q(c.z - oz)}`).join(";")}`);
      } else {
        parts.push(`A${q(seg.x - ox)},${q(seg.z - oz)},${q(seg.cx - ox)},${q(seg.cz - oz)},${q(seg.rx)},${q(seg.rz)},${q(seg.start)},${q(seg.end)}`);
      }
    }
  }
  return { key: parts.join("|"), ox, oz };
}

function buildPanelScaleSolid(
  cad: OcctKernel,
  own: OwnShape,
  fields: PanelScaleSolidFields,
  options: ProfileSolidOptions,
): ShapeHandle {
  const { height, ticks, arc, glyphs } = fields;
  if (!Number.isFinite(height) || height <= 0) throw new Error("The panel scale has no height");

  const solids: ShapeHandle[] = [];
  if (arc) {
    let builtAnalytic = false;
    if (options.forStep && ticks.length > 0) {
      const unionLoops = dialArcWithTicksLoops(arc, ticks);
      if (unionLoops) {
        try {
          solids.push(own(profileExtrusionSolid(cad, { kind: "extrusion", loops: unionLoops, height })));
          builtAnalytic = true;
        } catch (error) {
          if (isKernelMemoryFault(error)) throw error;
          // Fall back to fuseAll below if any tight corner fails profile validation.
        }
      }
    }
    if (!builtAnalytic) {
      const tickSolids: ShapeHandle[] = ticks.map((tick) => tickPrism(cad, own, tick.corners, height));
      const arcBody = own(profileExtrusionSolid(cad, { kind: "extrusion", loops: arcProfileLoops(arc), height }));
      const fused = tickSolids.length > 0 ? own(cad.fuseAll([arcBody, ...tickSolids])) : arcBody;
      const unified = own(cad.unifySameDomain(fused));
      const markSolids = cad.isSolid(unified) ? [unified] : cad.getSubShapes(unified, "solid").map(own);
      if (markSolids.length === 0) throw new Error("The panel scale arc could not be joined");
      if (!cad.isValid(unified) || !(cad.getVolume(unified) > 0)) throw new Error("The panel scale arc solid is not valid");
      solids.push(...markSolids);
    }
  } else if (ticks.length > 0) {
    const tickSolids = ticks.map((tick) => tickPrism(cad, own, tick.corners, height));
    const tickCheck = tickSolids.length === 1 ? tickSolids[0] : own(cad.makeCompound(tickSolids));
    if (!cad.isValid(tickCheck) || !(cad.getVolume(tickCheck) > 0)) throw new Error("The panel scale ticks are not valid");
    solids.push(...tickSolids);
  }

  // Extrude each distinct glyph once (validated by profileExtrusionSolid) and translate copies for repeated characters.
  const glyphCache = new Map<string, { solid: ShapeHandle; ox: number; oz: number }>();
  for (const loops of glyphs) {
    if (loops.length === 0) continue;
    const { key, ox, oz } = glyphCacheKey(loops);
    const cached = glyphCache.get(key);
    if (cached) {
      solids.push(own(cad.translate(cached.solid, ox - cached.ox, 0, oz - cached.oz)));
    } else {
      const extruded = own(profileExtrusionSolid(cad, { kind: "extrusion", loops, height }));
      glyphCache.set(key, { solid: extruded, ox, oz });
      solids.push(extruded);
    }
  }

  if (solids.length === 0) throw new Error("The panel scale has no solids");
  const body = solids.length === 1 ? solids[0] : own(cad.makeCompound(solids));
  if (!fields.stretch) return body;
  const [sx, sy, sz] = fields.stretch;
  const stretched = applyCadTransform(cad, body, [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, sz, 0]);
  return stretched === body ? body : own(stretched);
}

/** Exact B-Rep solid (or compound of solids) for a panel scale in its centered Y-up frame. */
export function panelScaleSolid(cad: OcctKernel, fields: PanelScaleSolidFields, options: ProfileSolidOptions = {}): ShapeHandle {
  return withSolidHandles(cad, (own) => buildPanelScaleSolid(cad, own, fields, options));
}
