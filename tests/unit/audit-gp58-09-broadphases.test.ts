import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import {
  boundsOverlap,
  meshBounds,
  overlappingBoundsPairs,
  overlappingCrossBoundsPairs,
  overlappingExportClusters,
  type ExportBounds,
} from "@/lib/exportUnion";
import { computeFlushHatch, type FlushHatchBodyInput } from "@/lib/flushHatch";
import { colorSeparatedExportMeshes, exportBodiesWithLooseHoles, type MeshData } from "@/lib/editorBooleans";
import { floatingPieceCandidatePairs } from "@/lib/printCheck";
import type { WorkplaneShape } from "@/types/layerling";

function makeBox(
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number,
): ExportBounds {
  return { minX, maxX, minY, maxY, minZ, maxZ };
}

function makeTrackedBounds(box: ExportBounds, counter: { reads: number }): ExportBounds {
  return {
    get minX() { counter.reads += 1; return box.minX; },
    get maxX() { counter.reads += 1; return box.maxX; },
    get minY() { counter.reads += 1; return box.minY; },
    get maxY() { counter.reads += 1; return box.maxY; },
    get minZ() { counter.reads += 1; return box.minZ; },
    get maxZ() { counter.reads += 1; return box.maxZ; },
  };
}

function bruteForcePairs(bounds: readonly (ExportBounds | null)[], tolerance: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < bounds.length; i += 1) {
    const a = bounds[i];
    if (!a) continue;
    for (let j = i + 1; j < bounds.length; j += 1) {
      const b = bounds[j];
      if (!b) continue;
      if (boundsOverlap(a, b, tolerance)) out.push([i, j]);
    }
  }
  return out;
}

function bruteForceClusters(bounds: readonly (ExportBounds | null)[], tolerance: number): number[][] {
  const visited = new Array<boolean>(bounds.length).fill(false);
  const clusters: number[][] = [];
  for (let start = 0; start < bounds.length; start += 1) {
    if (visited[start]) continue;
    visited[start] = true;
    const queue = [start];
    const cluster = [start];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      const curBox = bounds[cur];
      if (!curBox) continue;
      for (let other = 0; other < bounds.length; other += 1) {
        if (visited[other]) continue;
        const otherBox = bounds[other];
        if (!otherBox || !boundsOverlap(curBox, otherBox, tolerance)) continue;
        visited[other] = true;
        queue.push(other);
        cluster.push(other);
      }
    }
    cluster.sort((a, b) => a - b);
    clusters.push(cluster);
  }
  return clusters;
}

function seededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function boxShape(id: string, x: number, y: number, z: number, color = "#e05a47", size = 10, hole = false): WorkplaneShape {
  return {
    id,
    kind: "box",
    name: id,
    x,
    y,
    z,
    width: size,
    depth: size,
    height: size,
    rotation: 0,
    color,
    hole,
  };
}

function boxMeshData(x: number, y: number, z: number, size = 10, name = "box"): MeshData {
  const half = size / 2;
  const vertices: [number, number, number][] = [
    [x - half, y, z - half],
    [x + half, y, z - half],
    [x + half, y + size, z - half],
    [x - half, y + size, z - half],
    [x - half, y, z + half],
    [x + half, y, z + half],
    [x + half, y + size, z + half],
    [x - half, y + size, z + half],
  ];
  const faces: [number, number, number][] = [
    [0, 2, 1], [0, 3, 2],
    [4, 5, 6], [4, 6, 7],
    [0, 1, 5], [0, 5, 4],
    [2, 3, 7], [2, 7, 6],
    [0, 4, 7], [0, 7, 3],
    [1, 2, 6], [1, 6, 5],
  ];
  return { vertices, faces, name };
}

function flushBoxBody(id: string, pos: [number, number, number], size = 10): FlushHatchBodyInput {
  const geometry = new THREE.BoxGeometry(size, size, size);
  const matrixWorld = new THREE.Matrix4().makeTranslation(pos[0], pos[1], pos[2]);
  return { id, meshes: [{ geometry, matrixWorld }] };
}

describe("audit gp58-09: exportUnion sweep-and-prune broadphases", () => {
  it("matches brute-force pairs and clusters on random, stacked, null, and thin negative-tolerance boxes", () => {
    const rand = seededRandom(5809);
    const bounds: Array<ExportBounds | null> = [];
    for (let i = 0; i < 90; i += 1) {
      if (i % 17 === 0) {
        bounds.push(null);
        continue;
      }
      const x = Math.floor(rand() * 20) * 5;
      const y = Math.floor(rand() * 4) * 5;
      const z = Math.floor(rand() * 20) * 5;
      const w = 1 + rand() * 8;
      const h = 1 + rand() * 8;
      const d = 1 + rand() * 8;
      bounds.push(makeBox(x, x + w, y, y + h, z, z + d));
    }
    // Thin box (thickness 5e-5) inside a large box: tests negative tolerance (-1e-4) edge case.
    bounds.push(makeBox(-50, 50, -50, 50, -50, 50));
    bounds.push(makeBox(0, 5e-5, 0, 5e-5, 0, 5e-5));
    // Vertical stack along Y (X and Z identical).
    for (let k = 0; k < 8; k += 1) {
      bounds.push(makeBox(200, 210, k * 10, k * 10 + 10, 200, 210));
    }

    for (const tolerance of [-1e-4, 0, 1e-6, 0.5]) {
      const gotPairs = overlappingBoundsPairs(bounds, tolerance).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const expectedPairs = bruteForcePairs(bounds, tolerance);
      expect(gotPairs).toEqual(expectedPairs);

      const gotClusters = overlappingExportClusters(bounds, tolerance);
      const expectedClusters = bruteForceClusters(bounds, tolerance);
      expect(gotClusters).toEqual(expectedClusters);
    }
  });

  it("stays sub-quadratic on 1,000 disjoint boxes (property-read count)", () => {
    const counter = { reads: 0 };
    const bounds: ExportBounds[] = [];
    for (let i = 0; i < 1000; i += 1) {
      const x = i * 20;
      bounds.push(makeTrackedBounds(makeBox(x, x + 10, 0, 10, 0, 10), counter));
    }
    const clusters = overlappingExportClusters(bounds, 1e-6);
    expect(clusters).toHaveLength(1000);
    // O(N^2) requires > 500,000 box comparisons (> 1,000,000 property reads).
    // Sweep-and-prune does O(N log N) reads (~40,000-80,000 including sort comparator).
    expect(counter.reads).toBeLessThan(120_000);
  });

  it("overlappingCrossBoundsPairs matches brute force with mixed tolerances and stays sub-quadratic", () => {
    const rand = seededRandom(9085);
    const left: Array<ExportBounds | null> = [];
    const right: Array<{ bounds: ExportBounds | null; tolerance: number } | null> = [];
    for (let i = 0; i < 80; i += 1) {
      const x = rand() * 80;
      const y = rand() * 20;
      const z = rand() * 80;
      left.push(i % 13 === 0 ? null : makeBox(x, x + 6, y, y + 6, z, z + 6));
    }
    for (let j = 0; j < 70; j += 1) {
      const x = rand() * 80;
      const y = rand() * 20;
      const z = rand() * 80;
      const tol = j % 2 === 0 ? -1e-4 : 0.75;
      right.push(j % 11 === 0 ? null : { bounds: makeBox(x, x + 5, y, y + 5, z, z + 5), tolerance: tol });
    }
    // Thin cutter inside giant solid with negative tolerance.
    left.push(makeBox(-100, 100, -100, 100, -100, 100));
    right.push({ bounds: makeBox(0, 5e-5, 0, 5e-5, 0, 5e-5), tolerance: -1e-4 });

    const expected: Array<[number, number]> = [];
    for (let i = 0; i < left.length; i += 1) {
      const lb = left[i];
      if (!lb) continue;
      for (let j = 0; j < right.length; j += 1) {
        const re = right[j];
        if (!re?.bounds) continue;
        if (boundsOverlap(lb, re.bounds, re.tolerance)) expected.push([i, j]);
      }
    }
    const got = overlappingCrossBoundsPairs(left, right).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    expect(got).toEqual(expected);

    // Call-count check for 1,000 disjoint solids vs 1,000 disjoint cutters.
    const counter = { reads: 0 };
    const manyLeft = Array.from({ length: 1000 }, (_, i) =>
      makeTrackedBounds(makeBox(i * 30, i * 30 + 10, 0, 10, 0, 10), counter),
    );
    const manyRight = Array.from({ length: 1000 }, (_, i) => ({
      bounds: makeTrackedBounds(makeBox(i * 30 + 15, i * 30 + 25, 0, 10, 0, 10), counter),
      tolerance: i % 2 === 0 ? -1e-4 : 0.25,
    }));
    expect(overlappingCrossBoundsPairs(manyLeft, manyRight)).toEqual([]);
    // O(S * H) would perform 1,000,000 pair checks (> 2,000,000 reads).
    expect(counter.reads).toBeLessThan(180_000);
  });
});

describe("audit gp58-09: flushHatch broadphase", () => {
  it("finds flush pairs identically while checking selection membership O(N) instead of O(N^2)", () => {
    const bodies: FlushHatchBodyInput[] = [];
    const selectedIds: string[] = [];
    for (let i = 0; i < 400; i += 1) {
      const id = `b-${i}`;
      bodies.push(flushBoxBody(id, [i * 25, 5, 0]));
      selectedIds.push(id);
    }
    // Add one flush pair touching along X at the end.
    bodies.push(flushBoxBody("touch-a", [20_000, 5, 0]));
    bodies.push(flushBoxBody("touch-b", [20_010, 5, 0]));
    selectedIds.push("touch-a", "touch-b");

    const hasSpy = vi.spyOn(Set.prototype, "has");
    try {
      const result = computeFlushHatch(bodies, selectedIds, { mode: "selected" });
      expect(result.triangleCount).toBeGreaterThan(0);
      expect(result.testedBodyPairs).toBe(1);
      // Old O(N^2) loop called selectedSet.has() ~80,000+ times for 402 bodies.
      // Sweep-and-prune reads selectedSet.has() once per body plus minor internals (< 2,000).
      expect(hasSpy.mock.calls.length).toBeLessThan(2_000);
    } finally {
      hasSpy.mockRestore();
    }
  });
});

describe("audit gp58-09: colorSeparatedExportMeshes and loose holes", () => {
  it("keeps disjoint multicolor export sub-quadratic and preserves all bodies", async () => {
    const colors = ["#e05a47", "#3b82f6", "#22c55e", "#eab308"];
    const shapes: WorkplaneShape[] = [];
    const meshes: MeshData[] = [];
    for (let i = 0; i < 120; i += 1) {
      const x = i * 25;
      const color = colors[i % colors.length];
      shapes.push(boxShape(`s-${i}`, x, 0, 0, color));
      meshes.push(boxMeshData(x, 0, 0, 10, `s-${i}`));
    }
    const result = await colorSeparatedExportMeshes(shapes, meshes);
    expect(result.meshes).toHaveLength(120);
    expect(result.verschmolzen).toBe(0);
    expect(result.gescheitert).toBe(0);
    expect(result.meshes.map((m) => meshBounds(m.vertices)?.minX)).toEqual(
      result.quellen.map((index) => meshBounds(meshes[index].vertices)?.minX),
    );
    expect([...result.quellen].sort((a, b) => a - b)).toEqual(Array.from({ length: 120 }, (_, i) => i));
  });

  it("exportBodiesWithLooseHoles returns untouched solids when loose holes do not overlap", async () => {
    const shapes: WorkplaneShape[] = [];
    for (let i = 0; i < 80; i += 1) {
      shapes.push(boxShape(`solid-${i}`, i * 25, 0, 0, "#3b82f6", 10, false));
      shapes.push(boxShape(`hole-${i}`, i * 25, 0, 50, "#94a3b8", 8, true));
    }
    const result = await exportBodiesWithLooseHoles(shapes);
    expect(result.solids).toHaveLength(80);
    expect(result.meshes).toHaveLength(80);
    expect(result.holeCutsFailed).toBe(0);
  });
});

describe("audit gp58-09: printCheck floating-piece broadphase", () => {
  it("skips completely when every piece stands on the plate and stays sub-quadratic with floating pieces", () => {
    const allOnPlate = Array.from({ length: 1000 }, (_, i) => ({
      box: { min: [i * 25, 0, 0] as [number, number, number], max: [i * 25 + 10, 10, 10] as [number, number, number] },
      onPlate: true,
      belowPlate: false,
    }));
    expect(floatingPieceCandidatePairs(allOnPlate)).toEqual([]);

    let boxReads = 0;
    const pieces = Array.from({ length: 600 }, (_, i) => {
      const baseBox = {
        min: [i * 25, i === 599 ? 10 : 0, 0] as [number, number, number],
        max: [i * 25 + 10, i === 599 ? 20 : 10, 10] as [number, number, number],
      };
      // Put piece 599 directly on top of piece 0.
      if (i === 599) {
        baseBox.min = [0, 10, 0];
        baseBox.max = [10, 20, 10];
      }
      return {
        get box() {
          boxReads += 1;
          return baseBox;
        },
        onPlate: i !== 599,
        belowPlate: false,
      };
    });
    const pairs = floatingPieceCandidatePairs(pieces);
    expect(pairs.map((p) => [p.i, p.j])).toEqual([[0, 599]]);
    // O(N^2) would test 179,700 pairs (~360,000 box reads); sweep-and-prune stays linear (< 10,000).
    expect(boxReads).toBeLessThan(10_000);
  });
});
