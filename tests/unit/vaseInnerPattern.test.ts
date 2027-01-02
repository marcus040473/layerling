import { beforeAll, describe, expect, it } from "vitest";
import { Triangle, Vector3 } from "three";
import { EFFECTS, buildVase, floorLayout, meshVolume, normalizeParams, patternFitsInside, vaseChecks, vaseShape } from "@/lib/vase/vase-geometry.mjs";
import { offsetInwards } from "@/lib/vase/vase-inside.mjs";
import { vaseNote } from "@/lib/vaseNotes";
import { ensureVasePatternMaps } from "@/lib/vasePatternMaps";

/**
 * The inner wall that follows the pattern (Discussion #3246): a printed lampshade held back too much light, because its
 * grooves were on the outside only and the ribs between them made the wall more than twice as thick.
 */
beforeAll(() => ensureVasePatternMaps());

const shade = (over: Record<string, unknown> = {}) => ({
  purpose: "lampe", profile: "schirmEnden", body: "hohl", wall: 0.8, lamp: "haengend", lampSpokes: 3, height: 80, diameter: 100, ribCount: 32, ribDepth: 1,
  effect: "rillen", innerShape: "muster", quality: "entwurf", vaseV2: true, ...over,
});
const pot = (over: Record<string, unknown> = {}) => shade({ purpose: "vase", profile: "zylinder", lamp: "keine", wall: 2, ...over });
type Mesh = ReturnType<typeof buildVase>;

/** Edges that are not walked exactly once each way: none in a closed, oriented body. */
function openEdges(mesh: Mesh) {
  const ids = new Map<string, number>();
  const id = Array.from({ length: mesh.vertices.length / 3 }, (_, i) => {
    const key = [0, 1, 2].map((k) => Math.round(mesh.vertices[i * 3 + k] * 1e4)).join();
    if (!ids.has(key)) ids.set(key, ids.size);
    return ids.get(key)!;
  });
  const edges = new Map<number, number>();
  const name = (a: number, b: number) => a * ids.size + b;
  for (let t = 0; t < mesh.indices.length; t += 3) for (let k = 0; k < 3; k += 1) {
    const edge = name(id[mesh.indices[t + k]], id[mesh.indices[t + ((k + 1) % 3)]]);
    edges.set(edge, (edges.get(edge) ?? 0) + 1);
  }
  let bad = 0;
  for (const [edge, count] of edges) if (count !== 1 || edges.get(name(edge % ids.size, Math.floor(edge / ids.size))) !== 1) bad += 1;
  return bad;
}

/** How thick the wall really is between two heights: from points of the inner wall straight to the nearest outer face. */
function thickness(mesh: Mesh, from: number, to: number) {
  const outer = new Map<string, Triangle[]>();
  const inner: Vector3[] = [];
  const cell = (v: number) => Math.floor(v / 4);
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => new Vector3().fromArray(mesh.vertices, mesh.indices[t + k] * 3));
    const triangle = new Triangle(a, b, c);
    const middle = triangle.getMidpoint(new Vector3());
    if (middle.z < from - 4 || middle.z > to + 4) continue;
    const normal = triangle.getNormal(new Vector3());
    if (normal.x * middle.x + normal.y * middle.y > 0) {
      const key = [middle.x, middle.y, middle.z].map(cell).join();
      outer.set(key, [...(outer.get(key) ?? []), triangle]);
    } else if (middle.z >= from && middle.z <= to) inner.push(middle);
  }
  const step = Math.max(1, Math.floor(inner.length / 500));
  const found: number[] = [];
  const near = new Vector3();
  for (let i = 0; i < inner.length; i += step) {
    const p = inner[i];
    let least = Infinity;
    for (let x = -1; x <= 1; x += 1) for (let y = -1; y <= 1; y += 1) for (let z = -1; z <= 1; z += 1) {
      for (const triangle of outer.get([cell(p.x) + x, cell(p.y) + y, cell(p.z) + z].join()) ?? []) least = Math.min(least, triangle.closestPointToPoint(p, near).distanceTo(p));
    }
    found.push(least);
  }
  return { least: Math.min(...found), most: Math.max(...found) };
}

describe("an inner wall that follows the pattern", () => {
  it("is about equally thick on the ribs and in the grooves, where a smooth one is not", () => {
    const even = thickness(buildVase(shade({ quality: "standard" })), 32, 48);
    expect(even.least).toBeGreaterThan(0.7);
    expect(even.most).toBeLessThan(0.9);
    expect(thickness(buildVase(shade({ quality: "standard", innerShape: "folgt" })), 32, 48).most).toBeGreaterThan(1.7);
  });

  it("holds the thickness on twisted, pointed, flat and relief patterns, and in the thinnest wall", () => {
    for (const over of [{ twist: 90 }, { ribShape: "v" }, { ribShape: "flach" }, { effect: "waben" }, { effect: "schuppen" }, { effect: "voronoi" }, { section: "vieleck" }, { wall: 0.4 }]) {
      const wall = (over as { wall?: number }).wall ?? 0.8;
      const { least, most } = thickness(buildVase(shade({ quality: "standard", ...over })), 34, 44);
      expect(least, JSON.stringify(over)).toBeGreaterThan(0.7 * wall);
      expect(most, JSON.stringify(over)).toBeLessThan(1.45 * wall);
    }
  });

  it("leaves the outside as it was and takes less material, closed with every pattern", () => {
    for (const effect of Object.keys(EFFECTS).filter((key) => !["keine", "lowpoly", "bild"].includes(key))) {
      const even = buildVase(shade({ effect })), smooth = buildVase(shade({ effect, innerShape: "folgt" }));
      expect(openEdges(even), effect).toBe(0);
      expect(meshVolume(even.positions), effect).toBeGreaterThan(0);
      expect(meshVolume(even.positions), effect).toBeLessThan(0.95 * meshVolume(smooth.positions));
      if (effect === "voronoi") continue; // Its grid is finer for the inner wall.
      const wallPoints = even.grid.segments * 20 * 3;
      for (let i = 0; i < wallPoints; i += 97) expect(even.vertices[i]).toBeCloseTo(smooth.vertices[i], 9);
    }
  }, 60_000);

  it("stays closed together with what else is built into the body", () => {
    const cases = [
      shade({ lamp: "puck" }), shade({ lamp: "sockel", effect: "waben" }), shade({ lamp: "wand" }), shade({ lamp: "wand", effect: "waben" }), shade({ cutout: "waben" }),
      shade({ rimEdge: "rund", baseEdge: "fase" }), shade({ section: "welle", section2: "vieleck" }), shade({ zoneFrom: 20, zoneTo: 60 }),
      pot({ footHeight: 12, drainHoles: 3, effect: "waben" }), pot({ bottom: 0 }), pot({ wallMount: "schiene" }), pot({ wall: 10 }),
      ...["stuelp", "schnapp", "schraube", "kanne"].map((lidMode) => pot({ lidMode })),
    ];
    for (const settings of cases) expect(openEdges(buildVase(settings)), JSON.stringify(settings)).toBe(0);
  }, 60_000);

  it("keeps the rim's rounding within the thin wall", () => {
    const { edges } = buildVase(shade({ rimEdge: "rund", rimEdgeSize: 3 }));
    expect(edges.rim).toBeGreaterThan(0.2);
    expect(edges.rim).toBeLessThanOrEqual(0.4);
  });

  it("stays smooth in the neck that holds a lid or an insert, and in a hollow foot", () => {
    const innerRadii = (settings: Record<string, unknown>, from: number, to: number) => {
      const { vertices } = buildVase(settings);
      const radii: number[] = [];
      for (let i = 0; i < vertices.length; i += 3) {
        const r = Math.hypot(vertices[i], vertices[i + 1]);
        if (vertices[i + 2] >= from && vertices[i + 2] <= to && r > 40 && r < 47.9) radii.push(r);
      }
      return Math.max(...radii) - Math.min(...radii);
    };
    // Inner radius 47 smooth (50 less 1 mm of groove and 2 mm of wall), up to 48 where it follows a rib.
    expect(innerRadii(pot(), 70, 79)).toBeGreaterThan(0.5);
    expect(innerRadii(pot({ lidMode: "stuelp" }), 69, 79)).toBeLessThan(1e-6);
    expect(innerRadii(pot({ insertMode: "stecker" }), 72, 79)).toBeLessThan(1e-6);
    expect(innerRadii(pot({ footHeight: 14 }), 0.5, 13.5)).toBeLessThan(1e-6);
  });

  it("never reaches further in than the smooth wall the parts are made for", () => {
    const settings = pot({ insertMode: "pflanze", lidMode: "stuelp", effect: "waben" });
    const shape = vaseShape(settings);
    const { vertices } = buildVase(settings);
    const layout = floorLayout(settings);
    for (let i = 0; i < vertices.length; i += 3) {
      const z = vertices[i + 2], r = Math.hypot(vertices[i], vertices[i + 1]);
      if (z <= layout.foot + layout.floor || r < 1) continue;
      expect(r).toBeGreaterThan(shape.innerAt(Math.atan2(vertices[i + 1], vertices[i]), z) - 1e-3);
    }
  });

  it("is a smooth wall without a pattern, with facets and in vase mode", () => {
    for (const over of [{ effect: "keine" }, { effect: "lowpoly" }, { ribDepth: 0 }, { ribCount: 0 }, { zoneFrom: 50, zoneTo: 50 }, { body: "voll", lamp: "sockel" }]) {
      expect(patternFitsInside(shade(over)), JSON.stringify(over)).toBe(false);
      expect(buildVase(shade(over)).positions).toEqual(buildVase(shade({ ...over, innerShape: "folgt" })).positions);
    }
    expect(patternFitsInside(shade())).toBe(true);
    expect(normalizeParams({ innerShape: "unknown" }).innerShape).toBe("folgt");
  });

  it("keeps its wall on strongly twisted or swaying patterns and steep flat ribs", () => {
    const cases: Array<[Record<string, unknown>, number]> = [
      [{ diameter: 80, wall: 0.8, ribCount: 32, ribDepth: 3, twist: 360 }, 0.8],
      [{ diameter: 80, wall: 0.8, ribCount: 32, ribDepth: 2.5, swayAngle: 45, swayCount: 3 }, 0.8],
      [{ diameter: 80, wall: 0.8, effect: "voronoi", voronoiDepth: 2, twist: 360 }, 0.8],
      [{ diameter: 80, wall: 0.4, ribShape: "flach", ribCount: 24, ribDepth: 4 }, 0.4],
    ];
    for (const [over, wall] of cases) {
      const { least } = thickness(buildVase(pot({ quality: "standard", ...over })), 34, 46);
      expect(least, JSON.stringify(over)).toBeGreaterThan(0.7 * wall);
    }
  });

  it("is checked for what overhangs on the inside too", () => {
    const relief = (over: Record<string, unknown>) => vaseChecks(shade({ effect: "ziegel", reliefDepth: 2, ...over })).filter((note) => note.startsWith("Relief:"));
    expect(relief({ printFriendly: "ja", innerShape: "folgt" })).toHaveLength(0);
    const insideOnly = relief({ printFriendly: "ja", innerShape: "muster" });
    expect(insideOnly).toHaveLength(1);
    expect(insideOnly[0]).not.toContain("Druckfreundlich");
    expect(vaseNote(insideOnly[0], undefined, "en")).not.toContain("Print-friendly");
    expect(vaseNote(insideOnly[0], undefined, "en")).toContain("make the relief flatter");
    const outside = relief({ printFriendly: "nein", innerShape: "folgt" });
    expect(outside).toHaveLength(1);
    expect(outside[0]).toContain("Druckfreundlich");
    expect(vaseNote(outside[0], undefined, "en")).toContain("Print-friendly");
  });

  it("closes a groove that is too narrow for the wall instead of thinning it", () => {
    const groove = (theta: number) => (Math.abs(theta * 50) < 0.3 ? 48 : 50);
    const { at } = offsetInwards({ radiusAt: groove, zs: [0, 1, 2, 3, 4], columns: 3600, turnAt: () => 0, wall: 1 });
    expect(at(0, 2)).toBeCloseTo(47, 2);
    expect(at(1, 2)).toBeCloseTo(49, 6);
    // Beside the groove the wall is measured to its corner.
    expect(at(0.8 / 50, 2)).toBeLessThan(47.3);
  });
});
