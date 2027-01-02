import { beforeAll, describe, expect, it } from "vitest";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { OcctKernel } from "occt-wasm";
import { buildExtrudedSketchSolid } from "@/lib/cadSketchExtrude";
import { buildSketchLoftSolid, type SketchLoftPlace } from "@/lib/cadSketchLoft";
import { buildStrokedSketchSolid, chamferTopEdges } from "@/lib/cadSketchStroke";
import { buildSweptSketchSolid } from "@/lib/cadSketchSweep";
import { tessellateCappingFlatGaps } from "@/lib/cadRuledStrips";
import { splitShapeFromWorldPositions } from "@/lib/modelSplit";
import { cadSketchRegions } from "@/lib/sketchCadProfile";
import { sketchSmoothCadDeflection } from "@/lib/sketchCadDeflection";
import { shapeFromCadMesh } from "@/lib/editorSketchCad";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { SketchPoint, SketchProfile, SketchSegment, SketchSmoothness, SketchStroke, WorkplaneShape } from "@/types/layerling";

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
function hasOpenOrNonManifoldEdges(mesh: { positions: ArrayLike<number>; indices: ArrayLike<number> }): boolean {
  const { positions, indices } = mesh;
  const vertexIds = new Map<string, number>();
  const vertOf = new Int32Array(Math.floor(positions.length / 3));
  let nextId = 0;
  for (let v = 0; v < vertOf.length; v += 1) {
    const key = `${Math.round(positions[v * 3] * 1e4)},${Math.round(positions[v * 3 + 1] * 1e4)},${Math.round(positions[v * 3 + 2] * 1e4)}`;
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

describe("sketchSmoothness with real OCCT (Discussion #3380)", () => {
  let cad: OcctKernel;

  beforeAll(async () => {
    const wasm = join(dirname(fileURLToPath(import.meta.resolve("occt-wasm"))), "occt-wasm.wasm");
    cad = await OcctKernel.init({ wasm });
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

  it("lofts a 100 mm x 600 mm airfoil twisted 3 degrees in all 3 levels, watertight, and keeps fineness after split", () => {
    const foil = airfoilProfile(100, 15);
    const lower: SketchLoftPlace = { centerX: 0, centerZ: 0, x: 0, z: 0, y: 0, rotation: 0 };
    const upper: SketchLoftPlace = { centerX: 0, centerZ: 0, x: 0, z: 0, y: 600, rotation: 3 };
    const metrics: Array<{ level: string; triangles: number; buildMs: number; tessMs: number }> = [];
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
      metrics.push({
        level: level ?? "standard",
        triangles: mesh.triangleCount,
        buildMs: Math.round((t1 - t0) * 10) / 10,
        tessMs: Math.round((t2 - t1) * 10) / 10,
      });
      if (level === undefined) standardTriangles = mesh.triangleCount;
      if (level === "extraFine") {
        const stand = canonicalizeShape({ id: "wing", name: "Wing", kind: "mesh", color: "#3d8fb5", x: 0, z: 0, elevation: 0, size: 1, width: 1, depth: 1, height: 1, rotation: 0 });
        extraFineShape = shapeFromCadMesh(stand, new Float32Array(mesh.positions), new Float32Array(mesh.normals), new Uint32Array(mesh.indices), "", d, { x: false, y: false, z: false });
      }
    }
    console.log("AIRFOIL_LOFT_METRICS", JSON.stringify(metrics));
    expect(metrics[1].triangles).toBeGreaterThan(metrics[0].triangles);
    expect(metrics[2].triangles).toBeGreaterThan(metrics[1].triangles);

    // Splitting the extraFine airfoil mesh preserves its fine triangulation in the halves.
    expect(extraFineShape?.importedMesh).toBeTruthy();
    const pos = extraFineShape!.importedMesh!.positions;
    const half1: number[] = [];
    const half2: number[] = [];
    for (let i = 0; i < pos.length; i += 9) {
      const cy = (pos[i + 1] + pos[i + 4] + pos[i + 7]) / 3;
      const target = cy < 300 ? half1 : half2;
      for (let k = 0; k < 9; k += 1) target.push(pos[i + k]);
    }
    const pieceA = splitShapeFromWorldPositions(extraFineShape!, half1, "Wing A");
    const pieceB = splitShapeFromWorldPositions(extraFineShape!, half2, "Wing B");
    expect(pieceA && pieceB).toBeTruthy();
    expect((pieceA!.importedMesh?.triangleCount ?? 0) + (pieceB!.importedMesh?.triangleCount ?? 0)).toBeGreaterThan(standardTriangles);
  });
});
