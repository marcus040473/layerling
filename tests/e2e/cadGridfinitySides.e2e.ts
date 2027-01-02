import { describe, expect, it, vi } from "vitest";
import { type ShapeHandle } from "occt-wasm";
import { gridfinityPartSolid } from "@/lib/gridfinitySolid";
import { cad, bin, plate, cachedSolid, overlap, material, expectBuilt, floorRounded } from "./helpers/gridfinityHarness";
import { ALL_OPEN_SIDES } from "./helpers/gridfinitySidesCases";

/*
 * Gridfinity bins with closed/open sides (baseline and core open-side behavior).
 * Open-side matrices, open-side features, padded baseplates, and bin corner radii live in
 * cadGridfinitySidesOpenMatrix.e2e.ts, cadGridfinitySidesOpenFeatures.e2e.ts,
 * cadGridfinitySidesPadding.e2e.ts and cadGridfinitySidesBinCorners.e2e.ts so CI runs them in parallel.
 */

describe("exact Gridfinity bins with every side closed, unchanged by open sides", () => {
  it("builds the same solids as before open sides came in, also with every side switched off", () => {
    // Taken before open sides came in (#682): volume, faces and edges of the one solid. The bins with a scoop were
    // measured again with occt-wasm 5.11, which measures curved faces exactly (0.03 and 0.06 mm³ less than before). Those
    // without a scoop or compartments have their floor's edges rounded since Discussion #2766: the rounding added, as
    // calculated by hand, and its 8 faces and 16 edges.
    const closed = { gridfinityOpenBack: false, gridfinityOpenFront: false, gridfinityOpenLeft: false, gridfinityOpenRight: false };
    const rounded = floorRounded(40.8, 19.8, 2.8);
    for (const [part, volume, faces, edges] of [
      [bin(), 23248.7382 + rounded, 108, 226],
      [bin({ gridfinityScoopFront: true }), 24249.8041, 108, 228],
      [bin({ gridfinityLabelBack: true, gridfinityLabelLeft: true, gridfinityLabelRight: true }), 35470.5361 + rounded, 135, 301],
      [bin({ gridfinityCompartmentsX: 3, gridfinityCompartmentsZ: 2, gridfinityScoopFront: true, gridfinityCompartmentLabels: [{ column: 1, row: 1, side: "back" }] }), 29877.5811, 203, 481],
      [bin({ gridfinityLip: false, height: 21 }), 21312.6174 + rounded, 77, 170],
    ] as const) {
      for (const each of [part, { ...part, ...closed }]) {
        const context = JSON.stringify(each);
        const solid = gridfinityPartSolid(cad, each);
        expect(Math.abs(Math.abs(cad.getVolume(solid)) - volume), context).toBeLessThan(1e-4);
        expect(cad.isSolid(solid) ? 1 : cad.getSubShapes(solid, "solid").length, context).toBe(1);
        expect(cad.getSubShapes(solid, "face"), context).toHaveLength(faces);
        expect(cad.getSubShapes(solid, "edge"), context).toHaveLength(edges);
      }
    }
  });
});

describe("exact Gridfinity bins with open sides", () => {
  it("takes the wall and the lip off an open side, as calculated by hand", () => {
    // As for the mesh, with true arcs (k = 1 - pi / 4): open at the front, 124.6367 for the square outer corners less
    // 1815.2595 of wall and 57.9846 of the inner corners' rounding. All four open: the feet, 13729.1472, and the floor on them.
    // The floor's edges along the walls left are rounded (Discussion #2766): r² (1 - pi / 4) in section along them, out to
    // the outline beside an open side, and pi r³ / 12 at each rounded corner.
    const section = 2.8 ** 2 * (1 - Math.PI / 4);
    const corner = (Math.PI * 2.8 ** 3) / 12;
    for (const [fields, volume, along, corners] of [
      [{}, 23248.7382, 220, 4],
      [{ gridfinityOpenFront: true }, 21500.1308, 76 + 2 * 37.75, 2],
      [{ gridfinityOpenLeft: true }, 22443.3983, 34 + 2 * 79.75, 2],
      [{ gridfinityOpenFront: true, gridfinityOpenBack: true }, 19751.5235, 2 * 41.5, 0],
      [{ gridfinityOpenFront: true, gridfinityOpenLeft: true }, 20631.4418, 79.75 + 37.75, 1],
      [ALL_OPEN_SIDES, 13729.1472 + 83.5 * 41.5 * 1.2, 0, 0],
    ] as const) {
      expect(Math.abs(cad.getVolume(cachedSolid(bin(fields)))), JSON.stringify(fields)).toBeCloseTo(volume + along * section + corners * corner, 1);
    }
  });

  it("runs the walls beside an open side out to the outline, where they end square, and leaves only the floor between them", () => {
    const solid = cachedSolid(bin({ gridfinityOpenFront: true }));
    // A column in the left wall 0.2 mm in from the outline at the front is full from the floor up to under the lip's top.
    expect(material(solid, -41.75 + 0.45, 20.75 - 0.2, 6, 24.5)).toBeCloseTo(0.09 * 18.5, 3);
    // Between the walls the same column holds only the floor, 1.2 mm on the feet.
    expect(material(solid, 0, 20.75 - 0.2, 4.75, 25.4)).toBeCloseTo(0.09 * 1.2, 3);
  });

  it("stands two open bins side by side 0.5 mm apart, as two closed bins stand", () => {
    for (const [a, b, along] of [[{ gridfinityOpenRight: true }, { gridfinityOpenLeft: true }, "x"], [{ gridfinityOpenFront: true }, { gridfinityOpenBack: true }, "z"]] as const) {
      const first = cachedSolid(bin({ width: 41.5, ...a }));
      const second = cachedSolid(bin({ width: 41.5, ...b }));
      const at = (d: number) => (along === "x" ? cad.translate(second, d, 0, 0) : cad.translate(second, 0, 0, d));
      expect(overlap(first, at(42)), along).toBeLessThan(0.01);
      expect(overlap(first, at(41)), along).toBeGreaterThan(1);
      // The walls' ends either side of the gap: the first bin's ends at 20.75, the second's start at 21.25.
      const column = (solid: ShapeHandle, d: number) => (along === "x" ? material(solid, d, -20.3, 6, 24) : material(solid, -20.3, d, 6, 24));
      expect(column(first, 20.6), along).toBeGreaterThan(0.5);
      expect(column(at(42), 21.4), along).toBeGreaterThan(0.5);
      expect(column(first, 21) + column(at(42), 21), along).toBe(0);
    }
  });

  it("seats an open bin in the baseplate 0.25 mm up, its square corners on the plate's top", () => {
    for (const [binSize, plateSize] of [[41.5, 42], [83.5, 84]]) {
      const b = cachedSolid(bin({ width: binSize, depth: binSize, gridfinityOpenFront: true }));
      const p = cachedSolid(plate({ width: plateSize, depth: plateSize }));
      expect(overlap(cad.translate(b, 0, 0.25, 0), p)).toBeLessThan(0.01);
    }
  });

  it("keeps the floor flat out to an open side beside a scoop, which runs out with its wall", () => {
    const solid = expectBuilt(bin({ gridfinityScoopLeft: true, gridfinityOpenFront: true }));
    expect(material(solid, 0, 20.6, 4.75, 25.4)).toBeCloseTo(0.09 * 1.2, 3);
    // 1.35 to 1.65 mm out from the left wall the scoop is full to 8.20 and empty above 8.57, past the front wall's place too.
    expect(material(solid, -40.8 + 1.5, 20.6, 6, 8.1)).toBeCloseTo(0.09 * 2.1, 3);
    expect(material(solid, -40.8 + 1.5, 20.6, 8.7, 12)).toBe(0);
  });

  it("runs shelves and dividers out to an open side", () => {
    // The left shelf's 1.2 mm strip under its top at 20.15, at the front edge.
    const shelf = expectBuilt(bin({ gridfinityLabelLeft: true, gridfinityOpenFront: true }));
    expect(material(shelf, -40.8 + 4, 20.6, 19.05, 20.05)).toBeCloseTo(0.09, 3);
    // The dividers at x = -13.8 and z = 0 stand to their top at 20.15 at the front edge; the front row's floors are flat there.
    const divided = expectBuilt(bin({ gridfinityCompartmentsX: 3, gridfinityCompartmentsZ: 2, gridfinityOpenFront: true }));
    expect(material(divided, -13.8, 20.6, 6, 20)).toBeCloseTo(0.09 * 14, 3);
    expect(material(divided, -27.6, 20.6, 4.75, 25.4)).toBeCloseTo(0.09 * 1.2, 3);
  });

  it("takes a fillet and a chamfer on the sharp top of an open bin's lip", () => {
    const solid = cachedSolid(bin({ gridfinityOpenFront: true }));
    const top = cad.getBoundingBox(solid).ymax;
    const edges = cad.getSubShapes(solid, "edge").filter((edge) => cad.getBoundingBox(edge).ymin > top - 1e-6);
    expect(edges.length).toBeGreaterThan(0);
    const filleted = cad.fillet(solid, edges, 0.5);
    expect(cad.isValid(filleted)).toBe(true);
    expect(Math.abs(cad.getVolume(filleted))).toBeLessThan(Math.abs(cad.getVolume(solid)));
    expect(cad.isValid(cad.chamfer(solid, edges, 0.5))).toBe(true);
  });

  it("refuses an open bin whose dividers the kernel lost instead of building it without them", () => {
    // A cutter that comes back as the whole inside cuts the dividers away with it. The inside runs out past the open side,
    // so only the bin cut to it is a sound measure of what is left without dividers.
    const common = vi.spyOn(cad, "common").mockImplementationOnce((_, inside) => inside);
    try {
      expect(() => gridfinityPartSolid(cad, bin({ gridfinityCompartmentsX: 3, gridfinityCompartmentsZ: 2, gridfinityOpenFront: true }))).toThrow("The Gridfinity bin's dividers could not be cut");
    } finally {
      common.mockRestore();
    }
  });
});
