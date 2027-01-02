import { describe, expect, it } from "vitest";
import { groupedShape } from "@/lib/editorBooleans";
import { groupRoundHoles, opensForHoles, withHoleDiameters } from "@/lib/groupHoles";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

function makeBox(id: string, extra: Partial<WorkplaneShape> = {}): WorkplaneShape {
  return canonicalizeShape({
    id,
    name: id,
    kind: "box",
    color: "#3b82f6",
    x: 0,
    z: 0,
    elevation: 0,
    size: 30,
    width: 30,
    depth: 30,
    height: 10,
    rotation: 0,
    ...extra,
  });
}

function makeHole(id: string): WorkplaneShape {
  return makeBox(id, { kind: "cylinder", hole: true, width: 6, depth: 6, size: 6, height: 14, elevation: -2 });
}

describe("Audit gp58-04: groupRoundHoles excludes non-cutting special group operations", () => {
  it("ignores cylinder holes inside bundle, blend, intersection, loft, and plain hull groups", async () => {
    const base = groupedShape([makeBox("plate"), makeHole("hole")])!;
    for (const op of ["bundle", "blend", "intersection", "loft", "hull"] as const) {
      const group = canonicalizeShape({ ...base, groupOperation: op });
      expect(opensForHoles(group), op).toBe(false);
      expect(groupRoundHoles(group), op).toEqual([]);
      let called = false;
      const unchanged = await withHoleDiameters(group, { all: 8 }, async () => {
        called = true;
        return null;
      });
      expect(unchanged, op).toBe(group);
      expect(called, op).toBe(false);
    }
  });

  it("still exposes cylinder holes inside plain groups and hulls with hullKeepHoles enabled", () => {
    const base = groupedShape([makeBox("plate"), makeHole("hole")])!;
    const plainGroup = canonicalizeShape({ ...base, groupOperation: "group" });
    expect(opensForHoles(plainGroup)).toBe(true);
    expect(groupRoundHoles(plainGroup)).toHaveLength(1);

    const hullKeepingHoles = canonicalizeShape({ ...base, groupOperation: "hull", hullKeepHoles: true });
    expect(opensForHoles(hullKeepingHoles)).toBe(true);
    expect(groupRoundHoles(hullKeepingHoles)).toHaveLength(1);
  });
});
