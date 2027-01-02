import { describe, expect, it } from "vitest";
import { DEFAULT_GRIDFINITY_SWALLOWTAIL_CLEARANCE, GRIDFINITY_SWALLOWTAIL_KEY_THICKNESS, GRIDFINITY_SWALLOWTAIL_LIP_HEIGHT, MAX_GRIDFINITY_SWALLOWTAIL_CLEARANCE, gridfinityClipOutline, gridfinitySwallowtailKeyOutline } from "@/lib/gridfinityGeometry";
import { cad, plate, cachedSolid, overlap, expectBuilt } from "./helpers/gridfinityHarness";

/*
 * Gridfinity baseplate details: Swallowtail corner pockets, padding strips, clip notches, and Swallowtail key.
 * Puzzle, half-cell plates, and bin feature checks live in cadGridfinityPlatesPuzzle.e2e.ts,
 * cadGridfinityPlatesHalfCells.e2e.ts and cadGridfinityBinsFeatures.e2e.ts so CI runs them in parallel.
 */

describe("exact Gridfinity bodies (plates details)", () => {
  it("builds Swallowtail plates with Corner pockets only as one valid solid, the pockets left only at the corners", () => {
    const corners = { gridfinitySwallowtail: true, gridfinitySwallowtailCorners: true };
    expectBuilt(plate({ width: 229.5, depth: 229.5, gridfinityPaddingLeft: 19.5, gridfinityPaddingFront: 19.5, ...corners }));
    // With half cells in 25 mm of padding at the back (Discussion #2078): 6 pockets at the corners of the other sides.
    expectBuilt(plate({ width: 168, depth: 151, gridfinityPaddingBack: 25, gridfinityHalfCells: true, ...corners }));
    // A pocket half is 56 x 1.4 + 55.1 x 0.6 = 111.46 mm3. 3 x 2 units keep 8 of their 10 pockets, 5 x 5 units 8 of their 20.
    const volume = (part: Parameters<typeof expectBuilt>[0]) => Math.abs(cad.getVolume(expectBuilt(part)));
    for (const [fields, fewer] of [[{ width: 126, depth: 84 }, 2], [{ width: 210, depth: 210 }, 12]] as const) {
      expect(volume(plate({ ...fields, ...corners })) - volume(plate({ ...fields, gridfinitySwallowtail: true })), JSON.stringify(fields)).toBeCloseTo(fewer * 111.46, 4);
    }
  });

  it("builds padding strips as one valid solid with the mesh's volume and box, square where they meet the next part (Discussion #2236)", () => {
    const cells = [-105, -63, -21, 21, 63, 105];
    for (const fields of [
      { gridfinityStrip: { back: cells } },
      { gridfinityStrip: { back: cells, left: [0], right: [0] }, gridfinitySwallowtail: true },
      { gridfinityStrip: { back: cells, left: [0], right: [0] }, gridfinityClipNotches: true, gridfinityClipCount: 7 },
      { gridfinityStrip: { back: cells, right: [0] }, gridfinitySwallowtail: true, gridfinityMagnets: true },
      { gridfinityStrip: { back: cells }, gridfinityClipNotches: true, gridfinitySwallowtail: true, gridfinityCornerRadius: 1 },
    ]) {
      expectBuilt(plate({ width: 252, depth: 20, ...fields }));
    }
    // A side strip, 20 mm wide and 230 deep, joined to its plates along its right and to the next strip across its end.
    expectBuilt(plate({ width: 20, depth: 230, gridfinitySwallowtail: true, gridfinityStrip: { back: [0], right: [-94, -52, -10, 32, 74, 105] } }));
  });

  it("builds plates with clip notches as one valid solid with the mesh's volume and box, and leaves the clip's wall and room", () => {
    for (const part of [plate({ gridfinityClipNotches: true }), plate({ width: 42, gridfinityClipNotches: true }), plate({ width: 136, depth: 84, gridfinityPaddingRight: 10, gridfinityClipNotches: true }), plate({ gridfinityClipNotches: true, gridfinitySwallowtail: true })]) expectBuilt(part);
    // One cell, its right side at x = 21: the wall kept at the side is whole, 1 x 1.5 x 10.2 mm from the clip's seat at
    // 1 mm, and nothing is left where the clip goes, behind the wall and over it.
    const solid = cachedSolid(plate({ width: 42, gridfinityClipNotches: true }));
    const box = (x0: number, x1: number, y0: number, y1: number) => cad.translate(cad.makeBox(x1 - x0, y1 - y0, 10.2), x0, y0, -5.1);
    expect(overlap(box(20, 21, 1, 2.5), solid)).toBeCloseTo(15.3, 3);
    expect(overlap(box(15.9, 20, 1, 5), solid)).toBeLessThan(1e-6);
    expect(overlap(box(20, 21, 2.5, 5), solid)).toBeLessThan(1e-6);
    // Under the seat the rim is as it was.
    expect(overlap(box(18.2, 21, 0, 0.3), solid)).toBeGreaterThan(8);
    // Two plates side by side take Gridfinity Extended's clip across the seam at x = 21: a block of 10 x 10 mm from where
    // the socket's wall turns upright, 3.2 mm tall, with a slot of 2.1 x 1.7 mm for the two kept walls. All of it is free.
    const next = cad.translate(solid, 42, 0, 0);
    const clip = cad.cut(cad.translate(cad.makeBox(10, 3.2, 10), 16, 1.05, -5), cad.translate(cad.makeBox(2.1, 1.7, 10), 19.95, 1.05, -5));
    expect(overlap(clip, solid) + overlap(clip, next)).toBeLessThan(1e-6);
    // The clip laid out for the plate, its section standing across the seam on its seat, 10 mm long: free as well, and
    // 0.1 mm clear of each end of the notch.
    const section = gridfinityClipOutline().map((p) => ({ x: 21 + p.x, y: 1.05 + p.z, z: -5 }));
    const made = cad.extrude(cad.makeFace(cad.makeWire(section.map((p, i) => cad.makeLineEdge(p, section[(i + 1) % section.length])))), 0, 0, 10);
    expect(Math.abs(cad.getVolume(made))).toBeGreaterThan(60);
    expect(overlap(made, solid) + overlap(made, next)).toBeLessThan(1e-6);
    expect(overlap(made, clip)).toBeCloseTo(Math.abs(cad.getVolume(made)), 4);
    // The kept walls fill the slot but for the tolerance: 2 x 1.45 of its 2.1 x 1.7 mm2 over the clip's 10 mm.
    const slot = cad.translate(cad.makeBox(2.1, 1.7, 10), 19.95, 1.05, -5);
    expect(overlap(slot, solid) + overlap(slot, next)).toBeCloseTo(2 * 1.45 * 10, 3);
  });

  it("holds a key across the seam of two Swallowtail plates: clear above the lip, caught by it below up to the most clearance", () => {
    const left = cachedSolid(plate({ gridfinitySwallowtail: true }));
    const right = cad.translate(left, 84, 0, 0);
    // The key's outline lying flat at the seam (x = 42, z = 0), 1.4 mm thick from y0 up, in the plates' own frame (y up).
    const key = (y0: number, clearance = DEFAULT_GRIDFINITY_SWALLOWTAIL_CLEARANCE) => {
      const points = gridfinitySwallowtailKeyOutline(clearance).map((p) => ({ x: 42 + p.x, y: y0, z: p.z }));
      const face = cad.makeFace(cad.makeWire(points.map((p, i) => cad.makeLineEdge(p, points[(i + 1) % points.length]))));
      return cad.extrude(face, 0, GRIDFINITY_SWALLOWTAIL_KEY_THICKNESS, 0);
    };
    const pressedIn = key(GRIDFINITY_SWALLOWTAIL_LIP_HEIGHT);
    expect(overlap(pressedIn, left) + overlap(pressedIn, right)).toBeLessThan(1e-6);
    // Below, only the slotted ends meet the lip, which grows to 0.2 mm at the pocket's end: the most clearance, 0.15 mm,
    // still leaves a little of it to catch. The key's sides close in on the pocket's towards its ends (5/7 of the clearance
    // there), so only at about 0.26 mm would nothing be caught.
    const caught = (clearance: number) => { const atTheLip = key(0, clearance); return overlap(atTheLip, left) + overlap(atTheLip, right); };
    // The key's middle, up to its slots 2.45 mm either side of the seam, meets nothing on the way in: the seam is open.
    const middle = cad.intersect(key(0), cad.translate(cad.makeBox(4.9, 3, 12), 42 - 2.45, -1, -6));
    expect(overlap(middle, left) + overlap(middle, right)).toBeLessThan(1e-6);
    expect(caught(DEFAULT_GRIDFINITY_SWALLOWTAIL_CLEARANCE)).toBeGreaterThan(0.5);
    expect(caught(MAX_GRIDFINITY_SWALLOWTAIL_CLEARANCE)).toBeGreaterThan(0.02);
    expect(caught(0.3)).toBeLessThan(1e-6);
  });
});
