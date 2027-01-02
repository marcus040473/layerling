import { beforeAll, describe, expect, it, vi } from "vitest";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import manifoldModule, { type ManifoldToplevel } from "manifold-3d";
import { OcctKernel, type Mesh, type ShapeHandle } from "occt-wasm";
import { buildExtrudedSketchSolid } from "@/lib/cadSketchExtrude";
import { buildSketchLoftSolid, type SketchLoftPlace } from "@/lib/cadSketchLoft";
import { buildStrokedSketchSolid, chamferTopEdges } from "@/lib/cadSketchStroke";
import { buildSweptSketchSolid } from "@/lib/cadSketchSweep";
import { tessellateCappingFlatGaps } from "@/lib/cadRuledStrips";
import { splitShapeByPlane } from "@/lib/editorBooleans";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { cadSketchRegions } from "@/lib/sketchCadProfile";
import { sketchSmoothCadDeflection } from "@/lib/sketchCadDeflection";
import { shapeFromCadMesh } from "@/lib/editorSketchCad";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { SketchPoint, SketchProfile, SketchSegment, SketchSmoothness, SketchStroke, WorkplaneShape } from "@/types/layerling";

const manifoldKernel = vi.hoisted(() => ({ runtime: null as Promise<ManifoldToplevel> | null }));
vi.mock("@/lib/editorMeshCore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/editorMeshCore")>()),
  getManifoldRuntime: () => manifoldKernel.runtime,
}));

const K = 0.5522847498;

/** A circle of four Bezier quarters, as the sketch draws one. */
function circle(radius: number, cx = 0, cz = 0, ring = "c"): SketchProfile {
  const at = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const points: SketchPoint[] = at.map(([x, z], index) => ({
    id: `${ring}${index}`,
    x: cx + x * radius,
    z: cz + z * radius,
    mode: "smooth",
    handleIn: { x: cx + x * radius + z * radius * K, z: cz + z * radius - x * radius * K },
    handleOut: { x: cx + x * radius - z * radius * K, z: cz + z * radius + x * radius * K },
  }));
  const segments: SketchSegment[] = at.map((_, index) => ({ id: `${ring}s${index}`, kind: "bezier", startId: `${ring}${index}`, endId: `${ring}${(index + 1) % 4}` }));
  return { points, segments };
}

/** A smooth airfoil-like cross-section ~100 mm chord, ~15 mm thick, built from 4 Bezier curves. */
function airfoilProfile(chord = 100, thickness = 15): SketchProfile {
  const half = chord / 2;
  const maxX = -half + chord * 0.3;
  const points: SketchPoint[] = [
    // Leading edge
    { id: "a0", x: -half, z: 0, mode: "smooth", handleIn: { x: -half, z: -thickness * 0.45 }, handleOut: { x: -half, z: thickness * 0.45 } },
    // Upper crest
    { id: "a1", x: maxX, z: thickness * 0.6, mode: "smooth", handleIn: { x: maxX - chord * 0.16, z: thickness * 0.6 }, handleOut: { x: maxX + chord * 0.25, z: thickness * 0.6 } },
    // Trailing edge
    { id: "a2", x: half, z: 0, mode: "corner", handleIn: { x: half - chord * 0.18, z: thickness * 0.15 }, handleOut: { x: half - chord * 0.18, z: -thickness * 0.08 } },
    // Lower curve
    { id: "a3", x: maxX, z: -thickness * 0.35, mode: "smooth", handleIn: { x: maxX + chord * 0.25, z: -thickness * 0.35 }, handleOut: { x: maxX - chord * 0.16, z: -thickness * 0.35 } },
  ];
  const segments: SketchSegment[] = [0, 1, 2, 3].map((i) => ({ id: `as${i}`, kind: "bezier", startId: `a${i}`, endId: `a${(i + 1) % 4}` }));
  return { points, segments };
}

/** A curved sweep: a 10 mm circle cross-section swept along a 90-degree Bezier arc path. */
function curvedSweepProfile(): SketchProfile {
  const sec = circle(5, 0, 0, "sec");
  const r = 40;
  const pathPoints: SketchPoint[] = [
    { id: "p0", x: 0, z: 0, mode: "smooth", handleOut: { x: r * K, z: 0 } },
    { id: "p1", x: r, z: r, mode: "smooth", handleIn: { x: r, z: r - r * K } },
  ];
  const pathSegs: SketchSegment[] = [{ id: "ps0", kind: "bezier", startId: "p0", endId: "p1", construction: true }];
  return { points: [...sec.points, ...pathPoints], segments: [...sec.segments, ...pathSegs] };
}

const LEVELS: Array<SketchSmoothness | undefined> = [undefined, "fine", "extraFine"];

/** Verifies every edge of a welded mesh is shared by exactly 2 triangles (0 open or non-manifold edges). */
function hasOpenOrNonManifoldEdges(mesh: { positions: ArrayLike<number>; indices?: ArrayLike<number> }): boolean {
  const { positions } = mesh;
  const indices = mesh.indices ?? Array.from({ length: Math.floor(positions.length / 3) }, (_, i) => i);
  const vertexIds = new Map<string, number>();
  const vertOf = new Int32Array(Math.floor(positions.length / 3));
  let nextId = 0;
  for (let v = 0; v < vertOf.length; v += 1) {
    const key = `${Math.round(positions[v * 3] * 1e3)},${Math.round(positions[v * 3 + 1] * 1e3)},${Math.round(positions[v * 3 + 2] * 1e3)}`;
    let id = vertexIds.get(key);
    if (id === undefined) {
      id = nextId++;
      vertexIds.set(key, id);
    }
    vertOf[v] = id;
  }
  const edgeCounts = new Map<string, number>();
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const tri = [vertOf[indices[i]], vertOf[indices[i + 1]], vertOf[indices[i + 2]]];
    if (tri[0] === tri[1] || tri[1] === tri[2] || tri[2] === tri[0]) continue;
    for (let e = 0; e < 3; e += 1) {
      const a = tri[e];
      const b = tri[(e + 1) % 3];
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1);
    }
  }
  if (edgeCounts.size === 0) return true;
  for (const count of edgeCounts.values()) {
    if (count !== 2) return true;
  }
  return false;
}

/** Measures max interior surface deviation (centroids + edge midpoints) and flipped triangle count against the exact OCCT solid. */
function measureSurfaceDeviation(cad: OcctKernel, solid: ShapeHandle, mesh: Mesh, maxSamples = 60): { maxDev: number; flipped: number } {
  const faces = cad.getSubShapes(solid, "face");
  try {
    let maxDev = 0;
    let flipped = 0;
    const step = Math.max(1, Math.floor(mesh.triangleCount / maxSamples));
    const pAt = (v: number): [number, number, number] => [mesh.positions[v * 3], mesh.positions[v * 3 + 1], mesh.positions[v * 3 + 2]];
    for (let t = 0; t < mesh.triangleCount; t += step) {
      const a = pAt(mesh.indices[t * 3]);
      const b = pAt(mesh.indices[t * 3 + 1]);
      const c = pAt(mesh.indices[t * 3 + 2]);
      const pts = [
        { x: (a[0] + b[0] + c[0]) / 3, y: (a[1] + b[1] + c[1]) / 3, z: (a[2] + b[2] + c[2]) / 3 },
        { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, z: (a[2] + b[2]) / 2 },
        { x: (b[0] + c[0]) / 2, y: (b[1] + c[1]) / 2, z: (b[2] + c[2]) / 2 },
        { x: (c[0] + a[0]) / 2, y: (c[1] + a[1]) / 2, z: (c[2] + a[2]) / 2 },
      ];
      for (let pi = 0; pi < pts.length; pi += 1) {
        const pt = pts[pi];
        let bestDist = Infinity;
        let bestFace = faces[0];
        for (const f of faces) {
          const proj = cad.projectPointOnFace(f, pt);
          const dist = Math.hypot(proj.x - pt.x, proj.y - pt.y, proj.z - pt.z);
          if (dist < bestDist) {
            bestDist = dist;
            bestFace = f;
          }
        }
        if (bestDist > maxDev) maxDev = bestDist;
        if (pi === 0) {
          const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
          const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
          const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
          const uv = cad.uvFromPoint(bestFace, cad.projectPointOnFace(bestFace, pt));
          const sn = cad.surfaceNormal(bestFace, uv.u, uv.v);
          if (nx * sn.x + ny * sn.y + nz * sn.z <= 0) flipped += 1;
        }
      }
    }
    return { maxDev, flipped };
  } finally {
    faces.forEach((f) => cad.release(f));
  }
}

describe("sketchSmoothness with real OCCT (Discussion #3380)", () => {
  let cad: OcctKernel;

  beforeAll(async () => {
    const wasm = join(dirname(fileURLToPath(import.meta.resolve("occt-wasm"))), "occt-wasm.wasm");
    cad = await OcctKernel.init({ wasm });
    manifoldKernel.runtime = manifoldModule().then((loaded) => {
      loaded.setup();
      rememberManifoldRuntime(loaded);
      return loaded;
    });
    await manifoldKernel.runtime;
  });

  it("cuts an extruded curved sketch finer at each level and stays watertight", () => {
    const profile = circle(40);
    const counts: number[] = [];
    for (const level of LEVELS) {
      cad.releaseAll();
      const solid = buildExtrudedSketchSolid(cad, cadSketchRegions(profile), 20);
      const d = sketchSmoothCadDeflection(profile, level);
      const mesh = tessellateCappingFlatGaps(cad, solid, { linearDeflection: d.linear, angularDeflection: d.angular });
      expect(hasOpenOrNonManifoldEdges(mesh)).toBe(false);
      counts.push(mesh.triangleCount);
    }
    expect(counts[1]).toBeGreaterThan(counts[0]);
    expect(counts[2]).toBeGreaterThan(counts[1]);
  });

  it("cuts a stroked extruded sketch with topChamfer finer at each level and stays watertight", () => {
    const profile = circle(35);
    const stroke: SketchStroke = { width: 3, align: "outside", join: "round", cap: "flat" };
    const counts: number[] = [];
    for (const level of LEVELS) {
      cad.releaseAll();
      const stroked = buildStrokedSketchSolid(cad, profile, stroke, 15);
      expect(stroked).not.toBeNull();
      const chamfered = chamferTopEdges(cad, stroked!, 15, 0.8);
      expect(chamfered).not.toBeNull();
      const d = sketchSmoothCadDeflection(profile, level);
      const mesh = tessellateCappingFlatGaps(cad, chamfered!, { linearDeflection: d.linear, angularDeflection: d.angular });
      expect(hasOpenOrNonManifoldEdges(mesh)).toBe(false);
      counts.push(mesh.triangleCount);
    }
    expect(counts[1]).toBeGreaterThan(counts[0]);
    expect(counts[2]).toBeGreaterThan(counts[1]);
  });

  it("cuts a swept sketch finer at each level and stays watertight", () => {
    const profile = curvedSweepProfile();
    const counts: number[] = [];
    for (const level of LEVELS) {
      cad.releaseAll();
      const solid = buildSweptSketchSolid(cad, profile);
      const d = sketchSmoothCadDeflection(profile, level);
      const mesh = tessellateCappingFlatGaps(cad, solid, { linearDeflection: d.linear, angularDeflection: d.angular });
      expect(hasOpenOrNonManifoldEdges(mesh)).toBe(false);
      counts.push(mesh.triangleCount);
    }
    expect(counts[1]).toBeGreaterThan(counts[0]);
    expect(counts[2]).toBeGreaterThan(counts[1]);
  });

  it("lofts a 100 mm x 600 mm airfoil twisted 3 degrees in all 3 levels, stays accurate & light, and splits cleanly with Manifold", async () => {
    const foil = airfoilProfile(100, 15);
    const lower: SketchLoftPlace = { centerX: 0, centerZ: 0, x: 0, z: 0, y: 0, rotation: 0 };
    const upper: SketchLoftPlace = { centerX: 0, centerZ: 0, x: 0, z: 0, y: 600, rotation: 3 };
    const metrics: Array<{ level: string; triangles: number; buildMs: number; tessMs: number; maxDev: number }> = [];
    let extraFineShape: WorkplaneShape | null = null;
    let standardTriangles = 0;

    for (const level of LEVELS) {
      cad.releaseAll();
      const t0 = performance.now();
      const solid = buildSketchLoftSolid(cad, [{ profile: foil, place: lower }, { profile: foil, place: upper }], false);
      const t1 = performance.now();
      expect(cad.isValid(solid)).toBe(true);
      const d = sketchSmoothCadDeflection(foil, level);
      const mesh = tessellateCappingFlatGaps(cad, solid, { linearDeflection: d.linear, angularDeflection: d.angular });
      const t2 = performance.now();
      expect(hasOpenOrNonManifoldEdges(mesh)).toBe(false);
      const { maxDev, flipped } = measureSurfaceDeviation(cad, solid, mesh, 60);
      expect(flipped).toBe(0);
      if (level === "fine") expect(maxDev).toBeLessThanOrEqual(0.02);
      if (level === "extraFine") expect(maxDev).toBeLessThanOrEqual(0.01);
      metrics.push({
        level: level ?? "standard",
        triangles: mesh.triangleCount,
        buildMs: Math.round((t1 - t0) * 10) / 10,
        tessMs: Math.round((t2 - t1) * 10) / 10,
        maxDev: Math.round(maxDev * 1e6) / 1e6,
      });
      if (level === undefined) standardTriangles = mesh.triangleCount;
      if (level === "extraFine") {
        const stand = canonicalizeShape({ id: "wing", name: "Wing", kind: "mesh", color: "#3d8fb5", x: 0, z: 0, elevation: 0, size: 1, width: 1, depth: 1, height: 1, rotation: 0 });
        extraFineShape = shapeFromCadMesh(stand, new Float32Array(mesh.positions), new Float32Array(mesh.normals), new Uint32Array(mesh.indices), "", d, { x: false, y: false, z: false });
      }
    }
    console.log("AIRFOIL_LOFT_METRICS", JSON.stringify(metrics));
    expect(metrics[0].triangles).toBe(1224);
    expect(metrics[1].triangles).toBeGreaterThan(metrics[0].triangles);
    expect(metrics[2].triangles).toBeGreaterThan(metrics[1].triangles);
    expect(metrics[2].triangles).toBeLessThan(20_000);

    // Real Manifold split through the middle (y = 300 mm): both halves stay watertight and keep the narrow strips.
    expect(extraFineShape?.importedMesh).toBeTruthy();
    const split = await splitShapeByPlane(extraFineShape!, { axis: "y", normal: [0, 1, 0], position: 300 });
    expect(split.error).toBeUndefined();
    expect(split.parts).toHaveLength(2);
    const [halfA, halfB] = split.parts!;
    expect(hasOpenOrNonManifoldEdges({ positions: halfA.importedMesh!.positions })).toBe(false);
    expect(hasOpenOrNonManifoldEdges({ positions: halfB.importedMesh!.positions })).toBe(false);
    expect(halfA.importedMesh!.triangleCount).toBeGreaterThan(standardTriangles);
    expect(halfB.importedMesh!.triangleCount).toBeGreaterThan(standardTriangles);
    // Measure average horizontal edge width on the side walls of each half to confirm narrow strips are preserved.
    const meanSideEdgeWidth = (positions: readonly number[]) => {
      let sum = 0;
      let count = 0;
      for (let i = 0; i + 8 < positions.length; i += 9) {
        const y0 = positions[i + 1], y1 = positions[i + 4], y2 = positions[i + 7];
        if (Math.max(y0, y1, y2) - Math.min(y0, y1, y2) < 1) continue; // skip flat caps
        const verts = [
          [positions[i], positions[i + 1], positions[i + 2]],
          [positions[i + 3], positions[i + 4], positions[i + 5]],
          [positions[i + 6], positions[i + 7], positions[i + 8]],
        ];
        for (let e = 0; e < 3; e += 1) {
          const a = verts[e], b = verts[(e + 1) % 3];
          if (Math.abs(a[1] - b[1]) < 1) {
            sum += Math.hypot(a[0] - b[0], a[2] - b[2]);
            count += 1;
          }
        }
      }
      return count > 0 ? sum / count : Infinity;
    };
    expect(meanSideEdgeWidth(halfA.importedMesh!.positions)).toBeLessThan(2.5);
    expect(meanSideEdgeWidth(halfB.importedMesh!.positions)).toBeLessThan(2.5);
  });

  it("lofts a 3-sketch smooth airfoil in all 3 levels and stays watertight", () => {
    const foil = airfoilProfile(100, 15);
    const midFoil = airfoilProfile(120, 20);
    const p0: SketchLoftPlace = { centerX: 0, centerZ: 0, x: 0, z: 0, y: 0, rotation: 0 };
    const p1: SketchLoftPlace = { centerX: 0, centerZ: 0, x: 0, z: 0, y: 300, rotation: 1.5 };
    const p2: SketchLoftPlace = { centerX: 0, centerZ: 0, x: 0, z: 0, y: 600, rotation: 3 };
    const metrics: Array<{ level: string; triangles: number; tessMs: number }> = [];
    for (const level of LEVELS) {
      cad.releaseAll();
      const solid = buildSketchLoftSolid(cad, [{ profile: foil, place: p0 }, { profile: midFoil, place: p1 }, { profile: foil, place: p2 }], true);
      expect(cad.isValid(solid)).toBe(true);
      const d = sketchSmoothCadDeflection(foil, level);
      const t0 = performance.now();
      const mesh = tessellateCappingFlatGaps(cad, solid, { linearDeflection: d.linear, angularDeflection: d.angular });
      const t1 = performance.now();
      expect(hasOpenOrNonManifoldEdges(mesh)).toBe(false);
      metrics.push({ level: level ?? "standard", triangles: mesh.triangleCount, tessMs: Math.round((t1 - t0) * 10) / 10 });
    }
    console.log("SMOOTH_3SKETCH_LOFT_METRICS", JSON.stringify(metrics));
    expect(metrics[1].triangles).toBeGreaterThan(metrics[0].triangles);
    expect(metrics[2].triangles).toBeGreaterThan(metrics[1].triangles);
  });
});
