import { describe, expect, it } from "vitest";
import { analyzeTriangleSoup } from "@/lib/svgImport";
import { buildVase, normalizeParams, taperedEnds, vaseChecks, vaseShape } from "@/lib/vase/vase-geometry.mjs";
import { vaseExactBlocker } from "@/lib/vaseExact";
import { vaseSettingsChanges, vaseSettingsInFrame } from "@/lib/vaseSettings";

/** A hollow cylinder, 160 mm across and 160 mm high: straight in the middle, whatever its ends do. */
const SHADE = { profile: "zylinder", effect: "keine", body: "hohl", diameter: 160, height: 160, wall: 1.2, quality: "entwurf" };
const ENDS = { taperTopHeight: 30, taperTopWidth: 75, taperBaseHeight: 50, taperBaseWidth: 60 };

/** The body's largest radius among its points at the height `z`. */
function outerAt(mesh: { vertices: Float64Array }, z: number) {
  let outer = -Infinity;
  for (let i = 0; i < mesh.vertices.length; i += 3) {
    if (Math.abs(mesh.vertices[i + 2] - z) < 1e-6) outer = Math.max(outer, Math.hypot(mesh.vertices[i], mesh.vertices[i + 1]));
  }
  return outer;
}

/** Whether the mesh is one closed body: every edge shared by two triangles, and something inside. */
function solid(mesh: { vertices: Float64Array; indices: ArrayLike<number> }) {
  const soup: number[] = [];
  for (let i = 0; i < mesh.indices.length; i += 1) for (let k = 0; k < 3; k += 1) soup.push(mesh.vertices[mesh.indices[i] * 3 + k]);
  const found = analyzeTriangleSoup(soup);
  return { closed: found.boundaryEdges === 0 && found.nonManifoldEdges === 0 && found.volume > 0 };
}

describe("a vase or lampshade narrowed at its ends, each from a height of its own (Discussion #3246)", () => {
  it("changes nothing while it is off, and knows its limits", () => {
    expect(normalizeParams({}).taper).toBe("keine");
    expect(normalizeParams({ taper: "krumm", taperTopWidth: 5, taperBaseHeight: -3, taperTopHeight: 999 })).toMatchObject({ taper: "keine", taperTopWidth: 20, taperBaseHeight: 0, taperTopHeight: 400 });
    expect(buildVase({ ...SHADE, ...ENDS }).vertices).toEqual(buildVase(SHADE).vertices);
    // On, but with nothing to take away at either end, it is the same body too, and still an exact one.
    for (const nothing of [{ taperTopWidth: 100, taperBaseWidth: 100 }, { taperTopHeight: 0, taperBaseHeight: 0 }, { taperTopHeight: 0, taperBaseWidth: 100 }]) {
      const settings = normalizeParams({ ...SHADE, taper: "rund", ...nothing });
      expect(taperedEnds(settings)).toBeNull();
      expect(vaseExactBlocker(settings)).toBeNull();
      expect(buildVase(settings).vertices).toEqual(buildVase(SHADE).vertices);
    }
  });

  it("stays straight in the middle and narrows in a slope from the two heights", () => {
    const mesh = buildVase({ ...SHADE, ...ENDS, taper: "gerade" });
    expect(outerAt(mesh, 0)).toBeCloseTo(48, 6);
    expect(outerAt(mesh, 50)).toBeCloseTo(80, 6);
    expect(outerAt(mesh, 130)).toBeCloseTo(80, 6);
    expect(outerAt(mesh, 160)).toBeCloseTo(60, 6);
    const { R } = vaseShape({ ...SHADE, ...ENDS, taper: "gerade" }, 2);
    expect(R(25)).toBeCloseTo(64, 6);
    expect(R(90)).toBeCloseTo(80, 6);
    expect(R(145)).toBeCloseTo(70, 6);
    expect(solid(mesh)).toMatchObject({ closed: true });
  });

  it("narrows round on a true circle that leaves the wall without a kink", () => {
    const settings = { ...SHADE, ...ENDS, taper: "rund" };
    const { R } = vaseShape(settings, 2);
    // 20 mm in over 30 mm: the circle that touches the wall at 130 mm and runs through the rim has 32.5 mm.
    const radius = (30 ** 2 + 20 ** 2) / (2 * 20);
    for (const z of [130, 135, 142, 150, 158, 160]) expect(Math.hypot(R(z) - (80 - radius), z - 130)).toBeCloseTo(radius, 6);
    expect(R(0)).toBeCloseTo(48, 6);
    expect((R(130.01) - R(130)) / 0.01).toBeCloseTo(0, 2);
    expect(solid(buildVase(settings))).toMatchObject({ closed: true });
  });

  it("takes a width as near to 100 % as a number can be", () => {
    for (const taperTopWidth of [99.9999995, 100 - 2e-14]) for (const taper of ["gerade", "rund"]) {
      const { R } = vaseShape({ ...SHADE, taper, taperTopWidth, taperBaseWidth: 85 }, 2);
      expect(R(80)).toBeCloseTo(80, 9);
      expect(R(160)).toBeCloseTo(80, 5);
      expect(R(0)).toBeCloseTo(68, 9);
    }
  });

  it("leaves an end with a height of 0 or its whole width as it is", () => {
    const top = vaseShape({ ...SHADE, ...ENDS, taper: "gerade", taperBaseHeight: 0 }, 2);
    expect([top.R(0), top.R(160)].map((r) => Math.round(r))).toEqual([80, 60]);
    const base = vaseShape({ ...SHADE, ...ENDS, taper: "gerade", taperTopWidth: 100 }, 2);
    expect([base.R(0), base.R(160)].map((r) => Math.round(r))).toEqual([48, 80]);
  });

  it("shares a body lower than both ends together in their proportion", () => {
    const ends = taperedEnds(normalizeParams({ ...SHADE, ...ENDS, taper: "gerade", height: 40 }))!;
    expect(ends.top).toBeCloseTo(15, 9);
    expect(ends.base).toBeCloseTo(25, 9);
    expect(vaseShape({ ...SHADE, ...ENDS, taper: "gerade", height: 40 }, 2).R(25)).toBeCloseTo(80, 6);
    // Exactly as tall as both: nothing to share.
    expect(taperedEnds(normalizeParams({ ...SHADE, ...ENDS, taper: "gerade", height: 80 }))).toMatchObject({ top: 30, base: 50 });
  });

  it("keeps the widest diameter where the form is widest at a narrowed end", () => {
    for (const profile of ["schirmKegel", "schirmGlocke", "schirmTrommel", "trichter", "flasche", "schirmLaterne"]) for (const taper of ["gerade", "rund"]) {
      const { R } = vaseShape({ ...SHADE, ...ENDS, profile, taper }, 2);
      let widest = 0;
      for (let z = 0; z <= 160; z += 0.05) widest = Math.max(widest, R(z));
      expect(Math.abs(widest - 80)).toBeLessThan(0.01);
      expect(widest).toBeLessThan(80 + 1e-3);
    }
  });

  it("stays closed at its limits, with patterns, a cut-out wall, a lid, feet and a socket", () => {
    const wide = { taper: "rund", taperTopHeight: 60, taperTopWidth: 70, taperBaseHeight: 40, taperBaseWidth: 70 };
    const cases: Record<string, unknown>[] = [
      { ...wide, taperTopHeight: 1, taperTopWidth: 20, taperBaseHeight: 1, taperBaseWidth: 20 },
      { ...wide, taper: "gerade", taperTopHeight: 400, taperTopWidth: 20, taperBaseHeight: 400, taperBaseWidth: 20 },
      { ...wide, effect: "rillen" }, { ...wide, effect: "wisp" }, { ...wide, effect: "lowpoly" }, { ...wide, effect: "streifen", twist: 60 },
      { ...wide, section: "vieleck", twist: 40 }, { ...wide, innerShape: "rund" }, { ...wide, cutout: "waben" },
      { ...wide, lidMode: "schraube" }, { ...wide, lidMode: "schnapp" }, { ...wide, lidMode: "kanne" },
      { ...wide, footHeight: 15 }, { ...wide, rimEdge: "rund", baseEdge: "fase" }, { ...wide, legMode: "stecken" },
      { ...wide, lamp: "haengend", lampSpokes: 3 }, { ...wide, lamp: "stehend" }, { ...wide, lamp: "puck" }, { ...wide, lamp: "wand" }, { ...wide, body: "voll" },
    ];
    for (const settings of cases) expect({ settings, closed: solid(buildVase({ ...SHADE, ...settings })).closed }).toEqual({ settings, closed: true });
  });

  it("says where a narrowed bottom overhangs, and not where it is steep enough", () => {
    const overhang = (settings: object) => vaseChecks({ ...SHADE, taper: "gerade", ...settings }).some((note) => note.startsWith("Überhang"));
    expect(overhang({ taperBaseHeight: 20, taperBaseWidth: 50 })).toBe(true);
    expect(overhang({ taperBaseHeight: 40, taperBaseWidth: 85 })).toBe(false);
    // A top that closes in too flat overhangs on its inside, also when it does so within the last millimetre.
    expect(overhang({ taperBaseHeight: 0, taperTopHeight: 20, taperTopWidth: 50 })).toBe(true);
    expect(overhang({ taperBaseHeight: 0, taperTopHeight: 1, taperTopWidth: 50 })).toBe(true);
    expect(overhang({ taperBaseHeight: 0, taperTopHeight: 0.3, taperTopWidth: 50 })).toBe(true);
    expect(overhang({ taperBaseHeight: 0, taperTopHeight: 40, taperTopWidth: 85 })).toBe(false);
    // Below a teapot lid the rest of a narrowed top still belongs to the body.
    expect(overhang({ taperBaseHeight: 0, taperTopHeight: 60, taperTopWidth: 20, lidMode: "kanne", lidHeight: 20 })).toBe(true);
  });

  it("is a setting like the others: kept in the frame, told apart from the defaults, no exact body", () => {
    const settings = normalizeParams({ ...SHADE, ...ENDS, taper: "rund" });
    expect(vaseSettingsChanges(settings)).toMatchObject({ taper: "rund", ...ENDS });
    expect(vaseSettingsInFrame(settings, 120, 120, 90)).toMatchObject({ diameter: 120, height: 90, taper: "rund", ...ENDS });
    expect(vaseExactBlocker(settings)).toBe("taper");
  });
});
