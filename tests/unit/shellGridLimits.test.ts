import { describe, expect, it } from "vitest";
import { MAX_SHELL_DIVIDERS, MAX_SHELL_GRID_CELLS, normalizeShellDividers, shellDividerCount, normalizeShellGrid, SHELL_GRID_FLOOR, shellGridEstimate, shellGridFloor, shellSettingsForOpenings, shellTrayKnobOffered } from "@/lib/shellGridLimits";
import { clampShellStackHeight } from "@/lib/shellStackLimits";

describe("what the Gridfinity floor, the dividers and the stacking of a hollow box offer", () => {
  it("keeps the floor to whole cells, or none", () => {
    expect(normalizeShellGrid({ cells: 3.4, fit: true })).toEqual({ cells: 3, fit: true });
    expect(normalizeShellGrid({ cells: 0 })).toBeNull();
    expect(normalizeShellGrid({ cells: "x" })).toBeNull();
    expect(normalizeShellGrid(null)).toBeNull();
    expect(normalizeShellGrid({ cells: 1e6, fit: "yes" })).toEqual({ cells: MAX_SHELL_GRID_CELLS, fit: false });
    // Magnet and screw holes are kept only when switched on, and either makes the floor 2.4 mm thicker, once.
    expect(normalizeShellGrid({ cells: 2, magnets: true, screws: true })).toEqual({ cells: 2, fit: false, magnets: true, screws: true });
    expect(normalizeShellGrid({ cells: 2, screws: "yes" })).toEqual({ cells: 2, fit: false });
    expect(shellGridFloor({ screws: true })).toBeCloseTo(SHELL_GRID_FLOOR + 2.4, 6);
    expect(shellGridFloor({ magnets: true, screws: true })).toBeCloseTo(SHELL_GRID_FLOOR + 2.4, 6);
    expect(shellGridFloor(null)).toBeCloseTo(SHELL_GRID_FLOOR, 6);
  });

  it("keeps the dividers to whole numbers up to the most", () => {
    expect(normalizeShellDividers({ x: 2, z: 0 })).toEqual({ x: 2, z: 0 });
    expect(normalizeShellDividers({ x: 0, z: 0 })).toBeNull();
    // Height and thickness as the Gridfinity compartments keep them: 0 or less is the full height, the thickness 0.8 to 3,
    // and the default 1.2 is not stored.
    expect(normalizeShellDividers({ x: 1, z: 0, height: 15, thickness: 2.4 })).toEqual({ x: 1, z: 0, height: 15, thickness: 2.4 });
    expect(normalizeShellDividers({ x: 1, z: 0, height: 0, thickness: 1.2 })).toEqual({ x: 1, z: 0 });
    expect(normalizeShellDividers({ x: 1, z: 0, height: -3, thickness: 9 })).toEqual({ x: 1, z: 0, thickness: 3 });
    expect(normalizeShellDividers({ x: 1, z: 0, thickness: 0.2 })).toEqual({ x: 1, z: 0, thickness: 0.8 });
    expect(normalizeShellDividers({ x: 99, z: -3 })).toEqual({ x: MAX_SHELL_DIVIDERS, z: 0 });
    expect(normalizeShellDividers(undefined)).toBeNull();
  });

  it("estimates the cells an inside holds from the box's size and wall", () => {
    // 100 x 80 with a 2 mm wall: 96 x 76 inside, 0.5 mm play: two cells along, one across.
    expect(shellGridEstimate(100, 80, 2)).toEqual({ columns: 2, rows: 1, max: 2 });
    expect(shellGridEstimate(30, 30, 2)).toEqual({ columns: 0, rows: 0, max: 0 });
    // 8 cells and a hair along an axis, wall included.
    expect(shellGridEstimate(2 * 1.5 + 4 * 42 + 0.5, 2 * 1.5 + 2 * 42 + 0.5, 1.5)).toEqual({ columns: 4, rows: 2, max: 8 });
  });

  it("keeps the collar's height to what is offered", () => {
    expect(clampShellStackHeight(0)).toBe(1);
    expect(clampShellStackHeight(99)).toBe(10);
    expect(clampShellStackHeight(3.04)).toBe(3);
    expect(clampShellStackHeight(Number.NaN)).toBe(3);
  });

  it("keeps the dividers as a loose insert, with a play of 0.05 to 1 mm, and without dividers a loose tray", () => {
    expect(normalizeShellDividers({ x: 1, z: 0, insert: true })).toEqual({ x: 1, z: 0, insert: true });
    expect(normalizeShellDividers({ x: 1, z: 0, insert: true, insertPlay: 0.4 })).toEqual({ x: 1, z: 0, insert: true, insertPlay: 0.4 });
    // The play it starts with is not stored, and what is asked for is held to what is offered.
    expect(normalizeShellDividers({ x: 1, z: 0, insert: true, insertPlay: 0.25 })).toEqual({ x: 1, z: 0, insert: true });
    expect(normalizeShellDividers({ x: 1, z: 0, insert: true, insertPlay: 9 })?.insertPlay).toBe(1);
    expect(normalizeShellDividers({ x: 1, z: 0, insert: true, insertPlay: 0 })?.insertPlay).toBe(0.05);
    expect(normalizeShellDividers({ x: 0, z: 2, insert: "yes", insertPlay: 0.4 })).toEqual({ x: 0, z: 2 });
    // Walls set by hand count as dividers.
    expect(normalizeShellDividers({ x: 0, z: 0, manual: true, walls: [{ dir: "x", at: 20, from: 0, to: 60 }], insert: true })?.insert).toBe(true);
    // Without any dividers the insert is a plain tray (Discussion #2193): kept, with its play and its height.
    expect(normalizeShellDividers({ x: 0, z: 0, insert: true })).toEqual({ x: 0, z: 0, insert: true });
    expect(normalizeShellDividers({ insert: true, insertPlay: 0.4, height: 12 })).toEqual({ x: 0, z: 0, insert: true, insertPlay: 0.4, height: 12 });
    expect(normalizeShellDividers({ x: 0, z: 0, scoops: [{ x: 10, z: 10, side: "front" }], insert: true })?.insert).toBe(true);
    // A tray's knob or grip bar (Discussion #2221): kept with the insert, its size where it is not the usual 16 mm, within 8 to 40.
    expect(normalizeShellDividers({ insert: true, insertKnob: "knob" })).toEqual({ x: 0, z: 0, insert: true, insertKnob: "knob" });
    expect(normalizeShellDividers({ insert: true, insertKnob: "bar", insertKnobSize: 12.26 })).toEqual({ x: 0, z: 0, insert: true, insertKnob: "bar", insertKnobSize: 12.3 });
    expect(normalizeShellDividers({ insert: true, insertKnob: "knob", insertKnobSize: 16 })).toEqual({ x: 0, z: 0, insert: true, insertKnob: "knob" });
    expect(normalizeShellDividers({ insert: true, insertKnob: "knob", insertKnobSize: 500 })?.insertKnobSize).toBe(40);
    expect(normalizeShellDividers({ insert: true, insertKnob: "knob", insertKnobSize: 1 })?.insertKnobSize).toBe(8);
    expect(normalizeShellDividers({ insert: true, insertKnob: "ring", insertKnobSize: 12 })).toEqual({ x: 0, z: 0, insert: true });
    expect(normalizeShellDividers({ x: 1, z: 0, insertKnob: "knob" })).toEqual({ x: 1, z: 0 });
    // Nothing at all is still nothing.
    expect(normalizeShellDividers({ x: 0, z: 0 })).toBeNull();
    expect(normalizeShellDividers({ x: 0, z: 0, insertPlay: 0.4 })).toBeNull();
    expect(shellDividerCount(null)).toBe(0);
    expect(shellDividerCount({ x: 0, z: 0 })).toBe(0);
    expect(shellDividerCount({ x: 2, z: 1 })).toBe(3);
    expect(shellDividerCount({ x: 2, z: 1, manual: true })).toBe(0);
    expect(shellDividerCount({ x: 0, z: 0, manual: true, walls: [{ dir: "x", at: 20, from: 0, to: 60 }] })).toBe(1);
    // Scoops and pockets stay stored beside it, for when the dividers are fixed again.
    expect(normalizeShellDividers({ x: 1, z: 1, insert: true, scoops: [{ x: 10, z: 10, side: "front" }] })).toMatchObject({ insert: true, scoops: [{ x: 10, z: 10, side: "front" }] });
  });

  it("lets go of what the panel no longer offers when the open sides change: the shelf ledge, and a tray's knob", () => {
    // The knob's switches are shown for a box open at the top and at an upright side, and nowhere else.
    expect(shellTrayKnobOffered(["top", "front"])).toBe(true);
    expect(shellTrayKnobOffered(["top", "left", "right"])).toBe(true);
    expect(shellTrayKnobOffered(["top"])).toBe(false);
    expect(shellTrayKnobOffered(["top", "bottom"])).toBe(false);
    expect(shellTrayKnobOffered(["front"])).toBe(false);
    const drawer = { openings: ["top", "front"] as ("top" | "front")[], thickness: 2, dividers: { x: 0, z: 0, insert: true, insertPlay: 0.4, insertKnob: "bar" as const, insertKnobSize: 12 }, shelf: 0 };
    // Front shut again: the tray stays, its knob goes (it would stand in the box's wall), its size is kept for the next time.
    const closed = shellSettingsForOpenings(drawer, "top");
    expect(closed.dividers).toEqual({ x: 0, z: 0, insert: true, insertPlay: 0.4, insertKnobSize: 12 });
    expect(closed.thickness).toBe(2);
    // Another upright side instead: still a drawer, with its knob.
    expect(shellSettingsForOpenings(drawer, ["top", "left"]).dividers).toEqual(drawer.dividers);
    // Open at the bottom as well: no tray at all, as before.
    expect(shellSettingsForOpenings(drawer, ["top", "bottom", "front"]).dividers).toBeNull();
    // A shelf ledge goes where its plates have no way in: open at the top and a side, or at the top and the bottom. It
    // stays where they come in from the top alone, or from a side or two opposite sides alone (#2188).
    const shelved = { openings: "top" as const, thickness: 2, stack: 4, gridCells: 0, dividers: { x: 1, z: 0 }, shelf: 3 };
    expect(shellSettingsForOpenings(shelved, ["top", "front"])).toMatchObject({ shelf: 0, stack: 0, dividers: null });
    expect(shellSettingsForOpenings(shelved, "top-bottom").shelf).toBe(0);
    expect(shellSettingsForOpenings(shelved, "top")).toEqual(shelved);
    expect(shellSettingsForOpenings(shelved, ["front"]).shelf).toBe(3);
    expect(shellSettingsForOpenings(shelved, ["left", "right"]).shelf).toBe(3);
    // Stacking, the Gridfinity floor and the dividers are for the top alone, as they were.
    expect(shellSettingsForOpenings({ ...shelved, gridCells: 4, gridFit: true }, ["front"])).toMatchObject({ stack: 0, gridCells: 0, gridFit: false, dividers: null, shelf: 3 });
  });
});
