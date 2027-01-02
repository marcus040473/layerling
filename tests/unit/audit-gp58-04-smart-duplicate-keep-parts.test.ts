import { describe, expect, it } from "vitest";
import { chainOfDuplicates, nextDuplicateDeltas } from "@/lib/duplicateMove";
import { resizedCopy } from "@/lib/duplicateResize";
import { groupedShape } from "@/lib/editorBooleans";
import { groupsToKeepParts, keptPartsForResize, resizedDuplicateKeepPartsBaselines } from "@/lib/groupKeepParts";
import { canonicalizeShape, cloneWorkplaneShapesWithFreshIds, shapeDepth, shapeWidth } from "@/lib/workplaneShapes";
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
    size: 40,
    width: 40,
    depth: 30,
    height: 10,
    rotation: 0,
    ...extra,
  });
}

describe("Audit gp58-04: Smart Duplicate with resize rebuilds keepParts groups", () => {
  it("seeds keepParts baselines for resized Smart Duplicate copies while leaving plain duplicates untouched", () => {
    const plate = makeBox("plate", { width: 40, depth: 30, height: 10 });
    const hole = makeBox("hole", { kind: "cylinder", hole: true, x: -12, width: 6, depth: 6, size: 6, height: 14, elevation: -2 });
    const group = canonicalizeShape({
      ...groupedShape([plate, hole])!,
      id: "kp-group",
      groupResize: "keepParts",
    });

    // Step 1: Plain duplicate (no resize delta) -> must NOT seed a baseline.
    const [dup1] = cloneWorkplaneShapesWithFreshIds([group], "copy");
    expect(resizedDuplicateKeepPartsBaselines([dup1], [dup1])).toEqual([]);

    // Step 2: User moves and widens dup1 from 40 -> 60 mm (1.5x) and starts a Smart Duplicate chain.
    const chain = chainOfDuplicates([dup1], nextDuplicateDeltas(null, [group]));
    const dup1MovedResized = canonicalizeShape({ ...dup1, x: 70, width: 60, size: 60 });
    const [delta2] = nextDuplicateDeltas(chain, [dup1MovedResized]);

    // Step 3: User presses Ctrl+D again -> Smart Duplicate creates dup2 resized by 1.5x (60 -> 90 mm).
    const [clone2] = cloneWorkplaneShapesWithFreshIds([dup1MovedResized], "copy");
    const dup2 = canonicalizeShape({ ...resizedCopy(clone2, delta2.sizeFactors), x: clone2.x + delta2.dx });
    expect(shapeWidth(dup2)).toBeCloseTo(90, 3);

    // Without the seeded baseline, groupsToKeepParts ignores the brand-new dup2 id.
    const beforeScene = new Map<string, WorkplaneShape>([[group.id, group], [dup1MovedResized.id, dup1MovedResized]]);
    expect(groupsToKeepParts(beforeScene, [group, dup1MovedResized, dup2])).toEqual([]);

    // With resizedDuplicateKeepPartsBaselines (as duplicateSelected now seeds keptPartsBaselinesRef),
    // groupsToKeepParts picks up dup2 and keptPartsForResize keeps the hole 6x6 mm round.
    const baselines = resizedDuplicateKeepPartsBaselines([clone2], [dup2]);
    expect(baselines).toHaveLength(1);
    expect(baselines[0][0]).toBe(dup2.id);

    const beforeResize = new Map<string, WorkplaneShape>([...beforeScene, ...baselines]);
    const pending = groupsToKeepParts(beforeResize, [group, dup1MovedResized, dup2]);
    expect(pending.map((shape) => shape.id)).toEqual([dup2.id]);

    const { parts } = keptPartsForResize(pending[0]);
    const rebuiltHole = parts.find((part) => part.hole)!;
    expect(shapeWidth(rebuiltHole)).toBeCloseTo(6, 3);
    expect(shapeDepth(rebuiltHole)).toBeCloseTo(6, 3);
  });
});
