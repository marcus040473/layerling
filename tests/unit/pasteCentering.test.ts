import { describe, expect, it } from "vitest";
import { plateCenterX, plateCenterZ, shapeMovedBy, shapesOntoFirstPlate } from "@/lib/buildPlates";
import { meshAabb } from "@/lib/editorMeshCore";
import { PASTE_NUDGE, pasteAtShift, pasteCenteringShift, pasteNudged, pasteNudgeFor } from "@/lib/pasteCentering";
import { horizontalPlacementWorkplane } from "@/lib/placementWorkplane";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";

const box = (id: string, x: number, z: number, elevation: number, width = 20, depth = 10, height = 6): WorkplaneShape => ({
  id, name: id, kind: "box", color: "#ff0000", x, z, elevation, size: Math.max(width, depth), width, depth, height, rotation: 0,
});

// #876: a paste can set the parts in the middle of the workplane and drop them onto it.
describe("pasting in the middle and dropping (#876)", () => {
  const plate = horizontalPlacementWorkplane(0);

  it("is off by default", () => {
    expect(DEFAULT_WORKPLANE_WORKSPACE.pasteCentered).toBe(false);
  });

  it("moves parts far from the plate to its middle, together, onto the plane", () => {
    const parts = [box("a", 400, -300, 80), box("b", 440, -300, 90, 20, 10, 20)];
    const shift = pasteCenteringShift(parts, plate)!;
    const moved = parts.map((part) => ({ ...part, x: part.x + shift.x, z: part.z + shift.z, elevation: (part.elevation ?? 0) + shift.y }));
    const boxes = moved.map(meshAabb);
    expect((Math.min(...boxes.map((b) => b.minX)) + Math.max(...boxes.map((b) => b.maxX))) / 2).toBeCloseTo(0, 6);
    expect((Math.min(...boxes.map((b) => b.minZ)) + Math.max(...boxes.map((b) => b.maxZ))) / 2).toBeCloseTo(0, 6);
    expect(Math.min(...boxes.map((b) => b.minY))).toBeCloseTo(0, 6);
    // They keep their places to each other: b is 40 mm to the right of a and 10 mm higher.
    expect(moved[1].x - moved[0].x).toBeCloseTo(40, 6);
    expect((moved[1].elevation ?? 0) - (moved[0].elevation ?? 0)).toBeCloseTo(10, 6);
  });

  it("has nothing to move for parts with nothing to measure", () => {
    expect(pasteCenteringShift([], plate)).toBeNull();
  });
});

// #1304: a plain paste beyond the edge of the plate kept a cylinder in the corner of a box only on the plate.
describe("plain paste keeps the parts together (#1304)", () => {
  it("sets every copy the same step from its original, also far beyond the plate", () => {
    const parts = [box("box", 220, 180, 0, 20, 20, 20), box("pin", 225, 185, 20, 10, 10, 10)];
    const pasted = pasteNudged(parts, parts);
    // The two together are 20 mm across, so they move half of that.
    expect(pasted.map((part) => [part.x, part.z])).toEqual([[230, 190], [235, 195]]);
    expect(pasted[1].x - pasted[0].x).toBe(5);
    expect(pasted[1].z - pasted[0].z).toBe(5);
    expect(pasted[1].elevation).toBe(20);
  });
});

describe("a plain paste moves by the size of what was copied (Discussion #1764)", () => {
  it("sets a small part's copy right beside it, so it stays in view when zoomed in", () => {
    expect(pasteNudgeFor([box("tiny", 0, 0, 0, 4, 3, 2)])).toBe(2);
    const pasted = pasteNudged([box("tiny", 5, 5, 0, 4, 3, 2)], [box("tiny", 5, 5, 0, 4, 3, 2)]);
    expect([pasted[0].x, pasted[0].z]).toEqual([7, 7]);
  });

  it("moves a large part the full 12 mm as before, and a speck at least 1 mm", () => {
    expect(pasteNudgeFor([box("big", 0, 0, 0, 80, 40, 10)])).toBe(PASTE_NUDGE);
    expect(pasteNudgeFor([box("speck", 0, 0, 0, 0.4, 0.4, 0.4)])).toBe(1);
  });
});

describe("a plain paste moves by whole steps of the snap grid (Discussion #3034)", () => {
  it("sets the copy of a part on the grid on the grid too, whatever its size", () => {
    // Half of 15 mm is 7.5 mm, which lies between the lines of a 1 mm grid.
    expect(pasteNudgeFor([box("a", 0, 0, 0, 15, 15, 15)])).toBe(7.5);
    expect(pasteNudgeFor([box("a", 0, 0, 0, 15, 15, 15)], 1)).toBe(8);
    // The full 12 mm lies between those of a 5 mm grid.
    expect(pasteNudgeFor([box("a", 0, 0, 0, 80, 40, 10)], 5)).toBe(10);
    expect(pasteNudgeFor([box("a", 0, 0, 0, 15, 15, 15)], 0.5)).toBe(7.5);
    const [copy] = pasteNudged([box("a", 5, -10, 0, 15, 15, 15)], [box("a", 5, -10, 0, 15, 15, 15)], 1);
    expect([copy.x, copy.z]).toEqual([13, -2]);
  });

  it("moves at least one step, and takes steps in inches as they are", () => {
    expect(pasteNudgeFor([box("tiny", 0, 0, 0, 3, 3, 3)], 10)).toBe(10);
    expect(pasteNudgeFor([box("a", 0, 0, 0, 15, 15, 15)], 25.4 / 8)).toBeCloseTo(2 * 25.4 / 8, 6);
  });

  it("stays as it was with the grid off", () => {
    expect(pasteNudgeFor([box("a", 0, 0, 0, 15, 15, 15)], 0)).toBe(7.5);
  });

  it("brings the parts to the pointer by whole steps too, so their sides stay on the lines", () => {
    // The sides at 0 and 15 lie on the lines, the middle at 7.5 between them.
    const part = box("a", 7.5, 7.5, 4, 15, 15, 15);
    const at = { ...horizontalPlacementWorkplane(0), origin: { x: 41.3, y: 0, z: -20.2 }, onPlate: true };
    const shift = pasteAtShift([part], at, 1)!;
    expect([shift.x, shift.z]).toEqual([34, -28]);
    expect(shift.y).toBeCloseTo(-4, 6);
    expect(pasteAtShift([part], at)!.x).toBeCloseTo(33.8, 6);
    expect(pasteAtShift([], at, 1)).toBeNull();
  });

  it("counts the steps from the middle of the plate pasted on", () => {
    // The second plate's middle at 276 mm is no whole number of 5 mm steps from the first one's.
    const at = { ...horizontalPlacementWorkplane(0), origin: { x: 291.3, y: 0, z: 0.4 }, onPlate: true };
    const shift = pasteAtShift([box("a", 0, 0, 0)], at, 5, { x: 276, z: 0 })!;
    expect([shift.x, shift.z]).toEqual([291, 0]);
  });

  it("leaves a workplane of its own to the spot chosen there, at the plate's height too", () => {
    const part = box("a", 7.5, 7.5, 0, 15, 15, 15);
    const raised = { ...horizontalPlacementWorkplane(0), origin: { x: 41, y: 10, z: -20 } };
    expect(pasteAtShift([part], raised, 1)).toEqual(pasteCenteringShift([part], raised));
    const beside = { ...horizontalPlacementWorkplane(0), origin: { x: 31, y: 0, z: 11 }, onPlate: false };
    expect(pasteAtShift([part], beside, 5)).toEqual(pasteCenteringShift([part], beside));
  });
});

describe("a plain paste lands in place when nothing identical lies there (#3373)", () => {
  it("keeps the exact place when the spot is free (other design, or after cut/delete)", () => {
    const part = box("a", 32.5, -18.25, 4, 20, 10, 6);
    const [pasted] = pasteNudged([part], []);
    expect([pasted.x, pasted.z, pasted.elevation]).toEqual([32.5, -18.25, 4]);
  });

  it("nudges once when an identical body lies there, and steps further on each repeated paste", () => {
    const original = box("a", 10, -5, 0, 20, 20, 10);
    const scene: WorkplaneShape[] = [original];

    const first = pasteNudged([{ ...original, id: "p1" }], scene);
    expect([first[0].x, first[0].z]).toEqual([20, 5]);
    scene.push(...first);

    const second = pasteNudged([{ ...original, id: "p2" }], scene);
    expect([second[0].x, second[0].z]).toEqual([30, 15]);
    scene.push(...second);

    const third = pasteNudged([{ ...original, id: "p3" }], scene);
    expect([third[0].x, third[0].z]).toEqual([40, 25]);
  });

  it("steps on by whole grid steps when a snap grid is set", () => {
    const original = box("a", 5, -10, 0, 15, 15, 15);
    const first = pasteNudged([{ ...original, id: "p1" }], [original], 1);
    expect([first[0].x, first[0].z]).toEqual([13, -2]);
    const second = pasteNudged([{ ...original, id: "p2" }], [original, ...first], 1);
    expect([second[0].x, second[0].z]).toEqual([21, 6]);
  });

  it("moves several parts together when only one of them coincides, keeping their places to each other", () => {
    const partA = box("a", 0, 0, 0, 20, 20, 10);
    const partB = box("b", 40, -10, 5, 10, 10, 8);
    // Only partB already lies in the scene; partA's spot is empty.
    const pasted = pasteNudged([partA, partB], [partB]);
    const nudge = pasteNudgeFor([partA, partB]);
    expect(pasted.map((p) => [p.x, p.z, p.elevation])).toEqual([
      [nudge, nudge, 0],
      [40 + nudge, -10 + nudge, 5],
    ]);
    expect(pasted[1].x - pasted[0].x).toBe(40);
    expect(pasted[1].z - pasted[0].z).toBe(-10);
  });

  it("ignores different kind, size, elevation, or rotation at the same spot", () => {
    const base = box("base", 10, 20, 0, 20, 20, 10);
    const cylinder: WorkplaneShape = { ...base, id: "cyl", kind: "cylinder" };
    const smaller: WorkplaneShape = { ...base, id: "small", width: 10 };
    const higher: WorkplaneShape = { ...base, id: "high", elevation: 10 };
    const turned: WorkplaneShape = { ...base, id: "rot", rotation: 45 };
    const tilted: WorkplaneShape = { ...base, id: "tilt", rotationX: 15 };

    expect(pasteNudged([cylinder], [base])[0]).toMatchObject({ x: 10, z: 20 });
    expect(pasteNudged([smaller], [base])[0]).toMatchObject({ x: 10, z: 20 });
    expect(pasteNudged([higher], [base])[0]).toMatchObject({ x: 10, z: 20 });
    expect(pasteNudged([turned], [base])[0]).toMatchObject({ x: 10, z: 20 });
    expect(pasteNudged([tilted], [base])[0]).toMatchObject({ x: 10, z: 20 });
  });

  it("counts hidden bodies and matches within tolerance (including 0 / 360 degree wrap)", () => {
    const hidden: WorkplaneShape = { ...box("h", 10, 20, 0, 20, 20, 10), hidden: true, rotation: 360 };
    const copy: WorkplaneShape = { ...box("c", 10.0005, 19.9996, 0.0004, 20, 20, 10), rotation: 0 };
    const [pasted] = pasteNudged([copy], [hidden]);
    expect(pasted.x).toBeCloseTo(20.0005, 4);
    expect(pasted.z).toBeCloseTo(29.9996, 4);
  });

  it("compares in final plate coordinates so pasting onto another build plate lands in place", () => {
    const twoPlates = { ...DEFAULT_WORKPLANE_WORKSPACE, plates: ["", ""] };
    const onPlate1 = box("a", 15, -10, 0, 20, 20, 10);
    const clipboard = shapesOntoFirstPlate(twoPlates, [onPlate1]);
    const dx = plateCenterX(twoPlates, 1);
    const dz = plateCenterZ(twoPlates, 1);
    const ontoPlate2 = clipboard.map((shape) => shapeMovedBy(shape, dx, dz));

    // Plate 2 is empty even though plate 1 has the original: lands in place on plate 2.
    const [firstOnPlate2] = pasteNudged(ontoPlate2, [onPlate1]);
    expect([firstOnPlate2.x, firstOnPlate2.z]).toEqual([15 + dx, -10 + dz]);

    // A second paste on plate 2 sees the first one there and nudges.
    const [secondOnPlate2] = pasteNudged(ontoPlate2, [onPlate1, firstOnPlate2]);
    expect([secondOnPlate2.x, secondOnPlate2.z]).toEqual([25 + dx, dz]);
  });

  it("resolves quickly and stays bounded in scenes with thousands of bodies", () => {
    const existing: WorkplaneShape[] = [];
    for (let i = 0; i < 2000; i += 1) {
      existing.push(box(`b${i}`, (i % 50) * 10, Math.floor(i / 50) * 10, 0, 20, 20, 10));
    }
    const copy = box("c", 0, 0, 0, 20, 20, 10);
    const [pasted] = pasteNudged([copy], existing);
    // Diagonal (0,0), (10,10), ..., (390,390) is occupied (40 rows); (400,400) is the first free spot.
    expect([pasted.x, pasted.z]).toEqual([400, 400]);
  });
});
