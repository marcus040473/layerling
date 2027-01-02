import { describe, expect, it } from "vitest";
import { groupedShape, restoreGroupedChildren } from "@/lib/editorBooleans";
import { createLocalId } from "@/lib/localIds";
import { shapesAfterOpenGroupReturn } from "@/lib/openGroupParts";
import { canonicalizeShape, relinkCrossBodyLinks } from "@/lib/workplaneShapes";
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
    height: 20,
    rotation: 0,
    ...extra,
  });
}

describe("Audit gp58-04: cross-body links survive open group -> Cancel / Done / take part out", () => {
  it("relinks lidFor, insertFor, and surfaceFillOf back to the group on Cancel and Done", () => {
    const boxId = createLocalId("box");
    const box = makeBox(boxId);
    const hinge = makeBox(createLocalId("hinge"), { x: 18, width: 4, depth: 8, height: 6 });
    const lidGroup = canonicalizeShape({ ...groupedShape([box, hinge])!, id: boxId, name: "Box with hinge" });
    const lid = makeBox(createLocalId("lid"), { x: 45, lidFor: { body: lidGroup.id, options: { type: "cap" } } });
    const insert = makeBox(createLocalId("insert"), { x: 85, insertFor: { body: lidGroup.id } });
    const gold = makeBox(createLocalId("gold"), { surfaceFillOf: lidGroup.id });

    const initial = [lidGroup, lid, insert, gold];

    // Step 1: openGroupForEditing replaces the group with restored children and relinks followers to the -ungroup- id.
    const parts = restoreGroupedChildren(lidGroup);
    const opened = relinkCrossBodyLinks([
      ...initial.filter((shape) => shape.id !== lidGroup.id),
      ...parts,
    ]);
    const openedBoxId = parts[0].id;
    expect(opened.find((shape) => shape.id === lid.id)?.lidFor?.body).toBe(openedBoxId);
    expect(opened.find((shape) => shape.id === insert.id)?.insertFor?.body).toBe(openedBoxId);
    expect(opened.find((shape) => shape.id === gold.id)?.surfaceFillOf).toBe(openedBoxId);

    // Step 2a: Cancel puts session.original back under lidGroup.id; all followers must relink back to lidGroup.id.
    const partIds = new Set(parts.map((part) => part.id));
    const afterCancel = shapesAfterOpenGroupReturn(opened, partIds, lidGroup);
    expect(afterCancel.find((shape) => shape.id === lid.id)?.lidFor?.body).toBe(lidGroup.id);
    expect(afterCancel.find((shape) => shape.id === insert.id)?.insertFor?.body).toBe(lidGroup.id);
    expect(afterCancel.find((shape) => shape.id === gold.id)?.surfaceFillOf).toBe(lidGroup.id);

    // Step 2b: Done commits the rebuilt group under lidGroup.id; all followers must relink back to lidGroup.id.
    const rebuiltGroup = canonicalizeShape({ ...groupedShape(parts)!, id: lidGroup.id, name: lidGroup.name });
    const afterDone = shapesAfterOpenGroupReturn(opened, partIds, rebuiltGroup);
    expect(afterDone.find((shape) => shape.id === lid.id)?.lidFor?.body).toBe(lidGroup.id);
    expect(afterDone.find((shape) => shape.id === insert.id)?.insertFor?.body).toBe(lidGroup.id);
    expect(afterDone.find((shape) => shape.id === gold.id)?.surfaceFillOf).toBe(lidGroup.id);
  });

  it("relinks followers to the remaining part when taking a part out dissolves a two-part group", () => {
    const boxId = createLocalId("box");
    const box = makeBox(boxId);
    const hinge = makeBox(createLocalId("hinge"), { x: 18, width: 4, depth: 8, height: 6 });
    const lidGroup = canonicalizeShape({ ...groupedShape([box, hinge])!, id: boxId, name: "Box with hinge" });
    const insert = makeBox(createLocalId("insert"), { x: 85, insertFor: { body: lidGroup.id } });
    const gold = makeBox(createLocalId("gold"), { surfaceFillOf: lidGroup.id });

    // takePartOutOfGroup with 2 parts leaves [left, taken] with fresh -ungroup- ids.
    const [left, taken] = restoreGroupedChildren(lidGroup);
    const afterTakeOut = relinkCrossBodyLinks([left, insert, gold, taken]);
    expect(afterTakeOut.find((shape) => shape.id === insert.id)?.insertFor?.body).toBe(left.id);
    expect(afterTakeOut.find((shape) => shape.id === gold.id)?.surfaceFillOf).toBe(left.id);
  });
});
