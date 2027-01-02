import { beforeAll, describe, expect, it } from "vitest";
import { createSurfaceTextureSession, insideToScreenPositions, makeSurfaceTextureLayout, normalizeSurfaceTexture, surfaceTextureValueAt } from "@/lib/surfaceTexture";
import { prepareSurfaceBase, surfaceMeshReport } from "@/lib/surfaceTextureMesh";
import { tuftRimCuts } from "@/lib/surfaceTextureTufted";
import { BODIES, lathe, layoutOf, prism, ring, square, type Settings, type Vec3 } from "./helpers/tuftedHarness";

/** Which share of a body's surface hangs over further than 60 degrees. */
function hangingShare({ vertices: v, indices: I }: { vertices: Float64Array; indices: Uint32Array }) {
  let hanging = 0, all = 0;
  for (let t = 0; t < I.length; t += 3) {
    const [a, b, c] = [I[t] * 3, I[t + 1] * 3, I[t + 2] * 3];
    const p = [0, 1, 2].map((k) => v[b + k] - v[a + k]), q = [0, 1, 2].map((k) => v[c + k] - v[a + k]);
    const n = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    const area = Math.hypot(...n) / 2;
    all += area;
    // What lies on the bed does not hang.
    if (v[a + 1] + v[b + 1] + v[c + 1] > 0.3 && n[1] / (2 * area || 1) < -Math.sin(Math.PI / 3)) hanging += area;
  }
  return hanging / all;
}

describe("the roll along tufting's edges", () => {
  const made = new Map<string, ReturnType<typeof layoutOf>>();
  beforeAll(() => {
    for (const name of ["box", "cylinder", "cup", "pyramid"]) made.set(name, layoutOf(BODIES[name], { tuftRim: "stitched", tuftRimWidth: 4, topFree: 0 }));
  }, 120_000);

  it("leaves the bodies closed, goes no further out than the depth, and prints without supports", () => {
    for (const [name, result] of made) expect(surfaceMeshReport(result.indices), name).toMatchObject({ openEdges: 0, nonManifoldEdges: 0 });
    for (const name of ["box", "cylinder"]) {
      const { vertices: v, indices: I } = made.get(name)!;
      for (const i of new Set(I)) {
        const [x, z] = [Math.abs(v[i * 3]), Math.abs(v[i * 3 + 2])];
        expect(name === "box" ? Math.max(x, z) : Math.hypot(x, z)).toBeLessThan((name === "box" ? 20 : 18) + 2 + 1e-3);
      }
      expect(hangingShare(made.get(name)!), name).toBeLessThan(0.02);
    }
  });

  it("rises round beside the edge and comes down to the body again on both sides, a seam of stitches beside it", () => {
    const at = (settings: Settings) => {
      const s = normalizeSurfaceTexture({ pattern: "tufted", tuftRimWidth: 4, ...settings });
      const layout = makeSurfaceTextureLayout(prepareSurfaceBase(insideToScreenPositions(BODIES.box)), s);
      return (x: number, y: number) => surfaceTextureValueAt(x, -20, y, 0, -1, 0, s, layout);
    };
    const middle = (value: ReturnType<typeof at>, from: number, to: number) => Math.max(...Array.from({ length: 41 }, (_, k) => value(0, from + ((to - from) * k) / 40)));
    const plain = at({}), piping = at({ tuftRim: "piping" }), stitched = at({ tuftRim: "stitched" });
    // From the front's bottom edge: 1 mm of frame, as without a roll, then the roll's 4 mm, then the cushions.
    for (const value of [plain, piping, stitched]) expect(middle(value, 0, 0.99)).toBe(0);
    expect(middle(piping, 2, 4)).toBeGreaterThan(0.8);
    expect(piping(0, 5)).toBeLessThan(0.05);
    expect(middle(piping, 7, 9)).toBeGreaterThan(0.5);
    // A seam takes a share of that width, and along it the stitches go up and down.
    expect(middle(stitched, 2, 3.5)).toBeGreaterThan(0.5);
    expect(stitched(0, 5)).toBeLessThan(0.05);
    const along = Array.from({ length: 200 }, (_, k) => stitched(-8 + k * 0.08, 4.5));
    expect(Math.max(...along) - Math.min(...along)).toBeGreaterThan(0.1);
  });

  it("is straight between the places it is cut at on a round body: no pimples along its rings", () => {
    const { vertices: v, indices: I } = made.get("cylinder")!;
    // The roll at the foot of the wall: every place at one height lies equally far out.
    const rings = new Map<number, number[]>();
    for (const i of new Set(I)) {
      const [out, y] = [Math.hypot(v[i * 3], v[i * 3 + 2]), v[i * 3 + 1]];
      if (y > 0.5 && y < 2.5 && out > 18) rings.set(Math.round(y * 50), [...(rings.get(Math.round(y * 50)) ?? []), out]);
    }
    expect(rings.size).toBeGreaterThan(2);
    for (const [height, outs] of rings) expect(Math.max(...outs) - Math.min(...outs), String(height)).toBeLessThan(0.15);
  });

  it("starts at the edge itself where edges are not kept smooth and nothing beside them is, whatever margin is set", () => {
    for (const name of ["box", "cylinder"]) {
      const at = (margin: number) => {
        const s = normalizeSurfaceTexture({ pattern: "tufted", tuftRim: "piping", tuftRimWidth: 4, direction: "outward", keepEdges: false, bottomFree: 0, projection: name === "box" ? "allRound" : "cylinder", margin });
        const layout = makeSurfaceTextureLayout(prepareSurfaceBase(insideToScreenPositions(BODIES[name])), s);
        return Array.from({ length: 40 }, (_, k) => surfaceTextureValueAt(0, name === "box" ? -20 : -18, k / 10, 0, -1, 0, s, layout));
      };
      expect(at(5), name).toEqual(at(0));
      expect(Math.max(...at(5)), name).toBeGreaterThan(0.8);
    }
  });

  it("lies beyond the frame beside what stays smooth, and at the edge everywhere else", () => {
    // How far a side stands out between two heights, and its flat top between two ways in from the edge.
    const made = (name: string, settings: Settings) => layoutOf(BODIES[name], { tuftRim: "piping", tuftRimWidth: 4, direction: "outward", tuftButton: "none", keepEdges: false, margin: 5, ...settings });
    /** Cut through its middle: [how far out, how high] wherever an edge crosses it. Flat stretches have no points of their own. */
    const section = ({ vertices: v, indices: I }: ReturnType<typeof layoutOf>) => {
      const out: [number, number][] = [];
      for (let k = 0; k < I.length; k += 1) {
        const p = I[k] * 3, q = I[k - (k % 3) + ((k + 1) % 3)] * 3;
        if (v[p] < 0 === v[q] < 0) continue;
        const share = v[p] / (v[p] - v[q]);
        out.push([Math.abs(v[p + 2] + share * (v[q + 2] - v[p + 2])), v[p + 1] + share * (v[q + 1] - v[p + 1])]);
      }
      return out;
    };
    const most = (result: ReturnType<typeof layoutOf>, size: number, from: number, to: number) => Math.max(...section(result).filter(([, y]) => y > from && y < to).map(([out]) => out - size));
    for (const [name, size] of [["box", 20], ["cylinder", 18]] as const) {
      const result = made(name, { topFree: 30, bottomFree: 0 });
      // The top stays smooth: 5 mm of frame, then the roll. Nothing does at the bottom: the roll right away.
      expect(most(result, size, 35.2, 39.5), `${name} top`).toBeLessThan(0.05);
      expect(most(result, size, 32, 34), `${name} top`).toBeGreaterThan(1);
      expect(most(result, size, 1, 3), `${name} bottom`).toBeGreaterThan(1);
    }
    // A flat top with the pattern where the wall stays smooth has its frame; a wall beside it has the roll at the edge.
    const cap = (settings: Settings, from: number, to: number) => {
      return Math.max(...section(made("cylinder", { topFree: 0, ...settings })).filter(([out, y]) => y > 39.5 && 18 - out > from && 18 - out < to).map(([, y]) => y - 40));
    };
    expect(cap({}, 1, 3)).toBeGreaterThan(1);
    expect(cap({ outside: false }, 0.2, 4.5)).toBeLessThan(0.05);
    expect(cap({ outside: false }, 6, 8)).toBeGreaterThan(1);
  }, 120_000);

  describe("fills a face with room for no cushions with two rolls, a clean line between them", () => {
    /** An open box: `outer` and `inner` its walls' outlines, as many points each. */
    const open = (outer: [number, number][], inner: [number, number][], h: number, floor: number): number[] => {
      const out: number[] = [], n = outer.length;
      const at = (ring: [number, number][], k: number, y: number): Vec3 => [ring[k % n][0], y, -ring[k % n][1]];
      const quad = (a: Vec3, b: Vec3, c: Vec3, d: Vec3) => out.push(...a, ...b, ...c, ...a, ...c, ...d);
      for (let k = 0; k < n; k += 1) {
        quad(at(outer, k, 0), at(outer, k + 1, 0), at(outer, k + 1, h), at(outer, k, h));
        quad(at(inner, k + 1, floor), at(inner, k, floor), at(inner, k, h), at(inner, k + 1, h));
        quad(at(outer, k, h), at(outer, k + 1, h), at(inner, k + 1, h), at(inner, k, h));
        if (k > 0 && k < n - 1) {
          out.push(...at(outer, 0, 0), ...at(outer, k + 1, 0), ...at(outer, k, 0));
          out.push(...at(inner, 0, floor), ...at(inner, k, floor), ...at(inner, k + 1, floor));
        }
      }
      return out;
    };
    const rounded = (a: number, r: number, n = 8): [number, number][] => [0, 1, 2, 3].flatMap((corner) => Array.from({ length: n + 1 }, (_, k): [number, number] => {
      const turn = (Math.PI / 2) * (corner + k / n), side = (Math.PI / 2) * (corner + 0.5);
      return [(a - r) * Math.SQRT2 * Math.cos(side) + r * Math.cos(turn), (a - r) * Math.SQRT2 * Math.sin(side) + r * Math.sin(turn)];
    }));
    /** Three quarters of a tube, open towards +x. */
    const bow = (outer: number, inner: number, h: number, n = 36): number[] => {
      const out: number[] = [];
      const at = (r: number, k: number, y: number): Vec3 => [r * Math.cos(Math.PI * (0.25 + (1.5 * k) / n)), y, -r * Math.sin(Math.PI * (0.25 + (1.5 * k) / n))];
      const quad = (a: Vec3, b: Vec3, c: Vec3, d: Vec3) => out.push(...a, ...b, ...c, ...a, ...c, ...d);
      for (let k = 0; k < n; k += 1) {
        quad(at(outer, k, 0), at(outer, k + 1, 0), at(outer, k + 1, h), at(outer, k, h));
        quad(at(inner, k + 1, 0), at(inner, k, 0), at(inner, k, h), at(inner, k + 1, h));
        quad(at(outer, k, h), at(outer, k + 1, h), at(inner, k + 1, h), at(inner, k, h));
        quad(at(inner, k, 0), at(inner, k + 1, 0), at(outer, k + 1, 0), at(outer, k, 0));
      }
      quad(at(inner, 0, 0), at(outer, 0, 0), at(outer, 0, h), at(inner, 0, h));
      quad(at(outer, n, 0), at(inner, n, 0), at(inner, n, h), at(outer, n, h));
      return out;
    };
    /** How high it stands over the face at `place`, cut through across it beside its middle: `up` along y, or outward along z. */
    const standing = ({ vertices: v, indices: I }: ReturnType<typeof layoutOf>, up: boolean, face: number, place: number) => {
      const [along, high] = up ? [2, 1] : [1, 2];
      let most = -Infinity;
      for (let t = 0; t < I.length; t += 3) {
        const cut: [number, number][] = [];
        for (let k = 0; k < 3; k += 1) {
          const p = I[t + k] * 3, q = I[t + ((k + 1) % 3)] * 3;
          const a = v[p] - 0.37, b = v[q] - 0.37;
          if (a < 0 !== b < 0) cut.push([along, high].map((c) => v[p + c] + (a / (a - b)) * (v[q + c] - v[p + c])) as [number, number]);
        }
        if (cut.length < 2 || Math.min(cut[0][0], cut[1][0]) > place || Math.max(cut[0][0], cut[1][0]) < place || cut[0][0] === cut[1][0]) continue;
        const height = cut[0][1] + ((place - cut[0][0]) / (cut[1][0] - cut[0][0])) * (cut[1][1] - cut[0][1]) - face;
        if (height > -0.5) most = Math.max(most, height);
      }
      return most;
    };
    const cases: [string, () => number[], Settings, boolean, number, number, number, number?][] = [
      ["a low band of a cylinder", () => BODIES.cylinder, { spacing: 24, detail: "coarse", zoneFrom: 42, zoneTo: 58 }, false, 18, 20, 3.2],
      ["the side of a thin plate", () => prism([[20, 2.5], [-20, 2.5], [-20, -2.5], [20, -2.5]], 40), { spacing: 24, detail: "coarse" }, true, 40, 0, 2.5],
      ["a cup's rim", () => BODIES.cup, { spacing: 24, detail: "coarse" }, true, 36, 16.5, 1.5],
      ["an open box's rim", () => open(square(20), square(17), 40, 3), { spacing: 14, detail: "coarse" }, true, 40, 18.5, 1.5],
      ["a slim oval top", () => prism(ring(48, 1).map(([x, z]) => [30 * x, 3 * z]), 40), { spacing: 24, detail: "coarse", projection: "cylinder" }, true, 40, 0, 3],
      ["an open box's rim, smaller than one cushion", () => open(square(10), square(8.5), 20, 3), { spacing: 12, detail: "coarse" }, true, 20, 9.25, 0.75],
      ["an open box's rim with a strip between its rolls too narrow for cushions", () => open(square(20), square(13.5), 40, 3), { spacing: 14, detail: "coarse", tuftRimWidth: 2 }, true, 40, 16.75, 3.25],
      ["a cup's rim picked beside a wide top as high", () => [...BODIES.cup, ...prism(ring(48, 15).map(([x, z]) => [x + 50, z]), 36)], { spacing: 24, detail: "coarse", projection: "cylinder", faces: [{ at: [34.5 / 83, 1, 0.5], normal: [0, 1, 0] }] }, true, 36, 16.5, 1.5],
      ["a rim three quarters round", () => bow(20, 17, 30), { spacing: 24, detail: "coarse" }, true, 30, 18.5, 1.5],
      ["an open box with round corners, stitches taking much of the budget", () => open(rounded(24, 9), rounded(21, 6), 30, 3), { spacing: 12, detail: "coarse", tuftRim: "stitched" }, true, 30, 22.5, 1.5, 160_000],
    ];
    it.each(cases)("%s", (_, body, settings, up, face, middle, half, maxTriangles) => {
      const result = layoutOf(body(), { tuftRim: "piping", tuftRimWidth: 4, direction: "outward", topFree: 0, ...settings }, maxTriangles);
      expect(surfaceMeshReport(result.indices)).toMatchObject({ openEdges: 0, nonManifoldEdges: 0 });
      expect(standing(result, up, face, middle)).toBeLessThan(0.1 * half);
      for (const side of [-1, 1]) expect(standing(result, up, face, middle + 0.5 * side * half)).toBeGreaterThan(0.35 * half);
    }, 120_000);
  });

  describe("leaves an edge between two sides seen in different planes as straight as it was", () => {
    /** Four sides to a turn, an eighth of one on: a box 40 mm wide and high, its top edges cut off by 3 mm. */
    const cutOff = () => {
      const [wide, top] = [20, 17].map((a) => a * Math.SQRT2), turn = Math.SQRT1_2;
      return lathe([[0, 0], [wide, 0], [wide, 37], [top, 40], [0, 40]], 4).map((_, k, p) => (k % 3 === 0 ? turn * (p[k] - p[k + 2]) : k % 3 === 1 ? p[k] : turn * (p[k - 2] + p[k])));
    };
    const angle = () => prism([[-20, -20], [20, -20], [20, 0], [0, 0], [0, 20], [-20, 20]], 40);
    // Each edge: the way it runs, and where it lies along the two others; and how far apart the grid lays points on it.
    const bodies: [string, () => number[], Settings, [number, number, number][], number][] = [
      ["a box's cut off top edges", cutOff, { tuftRimWidth: 1.5, spacing: 6, depth: 1 }, [[0, 37, 20], [0, 40, 17], [0, 37, -20], [0, 40, -17]], 0.9],
      ["an angle's ends", angle, { tuftRimWidth: 3, spacing: 14 }, [[1, 20, 0], [1, 0, -20]], 1.9],
    ];
    it.each(bodies.flatMap(([name, body, settings, edges, apart]) => (["plain", "piping"] as const).map((tuftRim) => [`${name}, ${tuftRim}`, body, { ...settings, tuftRim }, edges, apart] as const)))("%s", (_, body, settings, edges, apart) => {
      const { vertices: v, indices } = layoutOf(body(), { detail: "coarse", topFree: 0, projection: "allRound", ...settings });
      expect(surfaceMeshReport(indices)).toMatchObject({ openEdges: 0, nonManifoldEdges: 0 });
      for (const [way, a, b] of edges) {
        const [from, to] = way === 1 ? [5, 35] : [-14, 14], [i, j] = way === 1 ? [0, 2] : [1, 2];
        // The points still on it, from its one end to the other.
        const on = [from, to];
        for (let p = 0; p < v.length; p += 3) if (Math.hypot(v[p + i] - a, v[p + j] - b) < 0.02 && v[p + way] > from && v[p + way] < to) on.push(v[p + way]);
        on.sort((p, q) => p - q);
        expect(Math.max(...on.slice(1).map((p, k) => p - on[k]))).toBeLessThan(apart);
      }
    }, 120_000);
  });

  it("is cut alike on both slopes of a roof up to its ridge, which both are seen from above", () => {
    const top = 10 + 20 * Math.tan((35 * Math.PI) / 180);
    // A prism laid on its side: its ridge along z, from 0 to 50.
    const gable = prism([[-20, 0], [20, 0], [20, 10], [0, top], [-20, 10]], 50).map((_, k, p) => (k % 3 === 0 ? p[k] : k % 3 === 1 ? -p[k + 1] : p[k - 1]));
    const { vertices: v, indices } = layoutOf(gable, { spacing: 12, depth: 1.5, tuftRim: "piping", tuftRimWidth: 5, detail: "coarse", topFree: 0, projection: "allRound" });
    expect(surfaceMeshReport(indices)).toMatchObject({ openEdges: 0, nonManifoldEdges: 0 });
    for (const end of [0, 50]) {
      const near: number[][] = [];
      for (let p = 0; p < v.length; p += 3) if (Math.hypot(v[p], v[p + 1] - top) < 1.2 && Math.abs(v[p + 2] - 25) < 24.8 && Math.abs(v[p + 2] - end) < 3) near.push([v[p], v[p + 1], v[p + 2]]);
      expect(near.length).toBeGreaterThan(6);
      for (const [x, y, z] of near) expect(Math.min(...near.map((q) => Math.hypot(q[0] + x, q[1] - y, q[2] - z))), `${x} ${y} ${z}`).toBeLessThan(0.05);
    }
  }, 60_000);

  it("is cut as round on a face too narrow for its seam as on the others", () => {
    const frame = { rim: { u: 4, v: 4, edge: 4, seamU: 1, seamV: 1, seamEdge: 1, steps: 8 }, rangeU: null, rangeV: null, ball: null, wall: 0.3 } as unknown as Parameters<typeof tuftRimCuts>[0];
    const feet = Array.from({ length: 8 }, (_, k) => (1 - Math.cos((Math.PI * k) / 8)) / 2);
    const cuts = tuftRimCuts(frame, true, false, true);
    for (const foot of feet) expect(Math.min(...cuts.map((cut) => Math.abs(cut - foot)))).toBeLessThan(2e-3);
  });

  it("gives a cut stone no thorns at its corners where the buttons are a part of their own", () => {
    const { part } = layoutOf(BODIES.box, { spacing: 20, patternPart: true, tuftButtonPart: true, tuftButton: "faceted", tuftButtonSize: 6, tuftSurface: "smooth" });
    expect(surfaceMeshReport(part!.indices)).toMatchObject({ openEdges: 0, nonManifoldEdges: 0 });
    // Button by button, over the triangles that hang together: none reaches further from its middle than the corners
    // of an octagon 6 mm from side to side.
    const { vertices: v, indices: I } = part!;
    const parent = Array.from({ length: v.length / 3 }, (_, i) => i);
    const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])));
    for (let t = 0; t < I.length; t += 3) for (const k of [1, 2]) parent[root(I[t + k])] = root(I[t]);
    const buttons = new Map<number, number[]>();
    for (const i of new Set(I)) buttons.set(root(i), [...(buttons.get(root(i)) ?? []), i]);
    expect(buttons.size).toBeGreaterThan(3);
    for (const places of buttons.values()) {
      const spans = [0, 1, 2].map((axis) => places.map((i) => v[i * 3 + axis])).map((given) => [Math.min(...given), Math.max(...given)]);
      const middles = spans.map(([low, high]) => (low + high) / 2);
      // The thin way through a button is the way out of its face.
      const out = spans.map(([low, high]) => high - low).reduce((least, size, axis, all) => (size < all[least] ? axis : least), 0);
      for (const i of places) expect(Math.hypot(...[0, 1, 2].filter((axis) => axis !== out).map((axis) => v[i * 3 + axis] - middles[axis]))).toBeLessThan(3 / Math.cos(Math.PI / 8) + 0.03);
    }
  });

  it("sizes the coarser tufted grid from the measured cut growth instead of retrying many passes", () => {
    let passes = 0;
    const made = createSurfaceTextureSession(prism(square(30), 60)).apply(
      { pattern: "tufted", detail: "fine", spacing: 10, tuftSeam: "stitched", tuftSurface: "leather", tuftButton: "round", tuftRim: "piping" },
      { maxTriangles: 150_000, onTuftPass: () => { passes += 1; } },
    );
    expect(passes).toBeGreaterThan(0);
    expect(passes).toBeLessThanOrEqual(5);
    expect(made.stats.limited).toBe(true);
    expect(made.stats.triangles).toBeGreaterThan(100_000);
    expect(made.stats.triangles).toBeLessThanOrEqual(150_000);
    expect(surfaceMeshReport(made.indices)).toMatchObject({ openEdges: 0, nonManifoldEdges: 0 });
  }, 60_000);
});
