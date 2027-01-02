import { describe, expect, it } from "vitest";
import { normalizeSurfaceTexture } from "@/lib/surfaceTexture";
import { surfaceMeshReport } from "@/lib/surfaceTextureMesh";
import { tuftedHeight, tuftFrame } from "@/lib/surfaceTextureTufted";
import { BODIES, layoutOf, openBox, prism, square, type Settings } from "./helpers/tuftedHarness";

/** A leather box as it was reported: cushions in offset rows, shallow seams, edges not kept smooth. */
const LEATHER: Settings = { tuftStyle: "offset", spacing: 15, depth: 2, tuftSeam: "stitched", tuftSeamWidth: 0.4, tuftSeamDepth: 0.33, tuftSurface: "leather", tuftSurfaceSize: 0.8, tuftSurfaceDepth: 0.1, tuftButton: "flat", tuftButtonSize: 3.5, keepEdges: false };

/** A square with its corners rounded. */
const rounded = (a: number, r: number): [number, number][] => [[1, 1, 0], [-1, 1, 90], [-1, -1, 180], [1, -1, 270]].flatMap(([x, y, from]) => Array.from({ length: 9 }, (_, k): [number, number] => {
  const turn = ((from + (90 * k) / 8) * Math.PI) / 180;
  return [x * (a - r) + r * Math.cos(turn), y * (a - r) + r * Math.sin(turn)];
}));

/** A box `h` mm high reaching `a` mm to each side, its upper edges cut off by `c` mm. */
function cutOff(a: number, c: number, h: number) {
  const low = prism(square(a), h - c), lid = prism(square(a), c);
  const out: number[] = [];
  // Without the two faces the parts meet in; the upper part drawn in towards its top.
  for (const [part, from, left] of [[low, 0, h - c], [lid, h - c, 0]] as const) for (let t = 0; t < part.length; t += 9) {
    if (part[t + 1] === left && part[t + 4] === left && part[t + 7] === left) continue;
    for (let k = t; k < t + 9; k += 3) {
      const drawn = part === lid && part[k + 1] === c ? (a - c) / a : 1;
      out.push(part[k] * drawn, part[k + 1] + from, part[k + 2] * drawn);
    }
  }
  return out;
}

/** The longest edge of every triangle on the outer walls of a box reaching `a` mm to each side, sorted. */
function wallEdges({ vertices: v, indices: I }: { vertices: Float64Array; indices: Uint32Array }, a: number, h: number) {
  const out: number[] = [];
  for (let t = 0; t < I.length; t += 3) {
    const p = [0, 1, 2].map((k) => [0, 1, 2].map((c) => v[I[t + k] * 3 + c]));
    const [x, y, z] = [0, 1, 2].map((c) => (p[0][c] + p[1][c] + p[2][c]) / 3);
    if (Math.max(Math.abs(x), Math.abs(z)) < a - 0.5 || y < 1 || y > h - 1) continue;
    out.push(Math.max(...[0, 1, 2].map((k) => Math.hypot(...[0, 1, 2].map((c) => p[k][c] - p[(k + 1) % 3][c])))));
  }
  return out.sort((x, y) => x - y);
}

describe("tufting at a body's edges", () => {
  it("has its leather up to the edge and round the buttons, where the cushions lie lower than shallow seams", () => {
    const s = normalizeSurfaceTexture({ pattern: "tufted", ...LEATHER }), smooth = { ...s, tuftSurface: "smooth" as const };
    const frame = tuftFrame(s, [0, 45], [0, 45], [0, 0], null);
    let most = 0;
    // Along the cushions' end, over the height of a row: they are drawn down to nothing there.
    for (let u = 0.3; u < 1.2; u += 0.05) for (let v = 9; v < 13; v += 0.05) {
      const height = tuftedHeight(u, v, smooth, frame, 0);
      expect(height).toBeLessThan(0.6);
      if (height > 0.15) most = Math.max(most, height - tuftedHeight(u, v, s, frame, 0));
    }
    expect(most).toBeGreaterThan((0.5 * s.tuftSurfaceDepth) / s.depth);
  });

  it("lays one lattice on a side that looks along two axes alike, not two over one another", () => {
    const { vertices: v, indices } = layoutOf(BODIES.octagon, { projection: "allRound", tuftStyle: "square", tuftButton: "none", tuftSeam: "crease", tuftSeamDepth: 1, spacing: 6, depth: 1.5 }, 60_000);
    expect(surfaceMeshReport(indices)).toMatchObject({ openEdges: 0, nonManifoldEdges: 0 });
    // The four slanting sides, half way between two level seams: an upright seam goes down to the body there. Under a
    // second lattice's cushions it stayed half way up.
    const reach = 20 * Math.cos(Math.PI / 8);
    for (const [a, b] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      let lowest = Infinity;
      for (let i = 0; i < v.length; i += 3) {
        const out = (a * v[i] + b * v[i + 2]) * Math.SQRT1_2 - reach, along = (a * v[i] - b * v[i + 2]) * Math.SQRT1_2;
        const row = v[i + 1] / 6;
        if (Math.abs(along) < 5 && out > -0.5 && row > 1 && row < 5 && Math.abs(row - Math.round(row)) > 0.3) lowest = Math.min(lowest, out);
      }
      expect(lowest, `${a} ${b}`).toBeLessThan(0.1);
    }
  });

  it.each([
    ["a hollow box", openBox(square(15), square(12), 30, 3)],
    ["a hollow box with round corners", openBox(rounded(15, 3), rounded(12, 1), 30, 3)],
    ["a box with its upper edges cut off", cutOff(15, 3, 30)],
  ])("covers the walls of %s round the axis in an even grid, its seams cut", (_, body) => {
    const result = layoutOf(body, { ...LEATHER, projection: "cylinder", topFree: 0 }, 120_000);
    expect(surfaceMeshReport(result.indices)).toMatchObject({ openEdges: 0, nonManifoldEdges: 0 });
    // In needles from the narrow rim right down the walls the grid was twice as coarse, and the leather came out in threads.
    const edges = wallEdges(result, 15, 26);
    expect(edges[edges.length >> 1]).toBeLessThan(0.7);
    // The level seam between two rows: a line of points along it, or the grid had left no room for the cuts.
    const { vertices: v } = result;
    let seam = 0;
    for (let i = 0; i < v.length; i += 3) if (Math.max(Math.abs(v[i]), Math.abs(v[i + 2])) > 14.9 && Math.abs(v[i + 1] - 15) < 1e-4) seam += 1;
    expect(seam).toBeGreaterThan(100);
  }, 60_000);

  it("covers a top alone in an even grid round the axis, as it does along with the walls", () => {
    const { vertices: v, indices: I } = layoutOf(BODIES.box, { ...LEATHER, projection: "cylinder", topFree: 0, outside: false, inside: false }, 120_000);
    expect(surfaceMeshReport(I)).toMatchObject({ openEdges: 0, nonManifoldEdges: 0 });
    // Cut along one of its two axes at the ends only, it came out in strips, half as fine.
    const edges: number[] = [];
    for (let t = 0; t < I.length; t += 3) {
      const p = [0, 1, 2].map((k) => [0, 1, 2].map((c) => v[I[t + k] * 3 + c]));
      if (Math.min(p[0][1], p[1][1], p[2][1]) < 39.9) continue;
      edges.push(Math.max(...[0, 1, 2].map((k) => Math.hypot(...[0, 1, 2].map((c) => p[k][c] - p[(k + 1) % 3][c])))));
    }
    edges.sort((a, b) => a - b);
    expect(edges[edges.length >> 1]).toBeLessThan(0.4);
  }, 60_000);
});
