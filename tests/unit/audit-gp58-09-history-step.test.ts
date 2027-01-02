import { describe, expect, it } from "vitest";
import { describeHistoryStep } from "@/lib/historyStepDescription";
import type { EditorHistoryEntry } from "@/lib/editorHistory";
import type { WorkplaneShape } from "@/types/layerling";

function makeBox(id: string, overrides: Partial<WorkplaneShape> = {}): WorkplaneShape {
  return {
    id,
    kind: "box",
    name: "",
    x: 0,
    z: 0,
    width: 10,
    depth: 10,
    height: 10,
    rotation: 0,
    color: "#e05a47",
    ...overrides,
  };
}

function historyEntry(shapes: WorkplaneShape[]): EditorHistoryEntry {
  return { shapes, selectedIds: [] } as unknown as EditorHistoryEntry;
}

describe("audit gp58-09: historyStepDescription indexed copySources & heldIds", () => {
  it("describes duplicating 1,000 unnamed same-size shapes in O(N) field comparisons instead of O(N^2)", () => {
    let extraReads = 0;
    const before: WorkplaneShape[] = [];
    const added: WorkplaneShape[] = [];
    for (let i = 0; i < 1000; i += 1) {
      const color = `#${(0x100000 + i * 73).toString(16).slice(0, 6)}`;
      const rotation = (i * 7) % 360;
      const base = makeBox(`s-${i}`, { x: i * 15, color, rotation });
      // Attach a tracked non-placement field read only inside sameContent().
      Object.defineProperty(base, "opacity", {
        enumerable: true,
        get() {
          extraReads += 1;
          return 1;
        },
      });
      before.push(base);

      const copy = makeBox(`copy-${i}`, { x: i * 15 + 5, color, rotation });
      Object.defineProperty(copy, "opacity", {
        enumerable: true,
        get() {
          extraReads += 1;
          return 1;
        },
      });
      added.push(copy);
    }

    const desc = describeHistoryStep(historyEntry(before), historyEntry([...before, ...added]));
    expect(desc).toEqual({ key: "historyStep.duplicatedMany", values: { count: 1000 } });
    // Old O(N^2) copySources called sameContent() ~500,000 times (~1,000,000+ reads of opacity).
    // Indexed lookup hits bucket size 1 per copy (~2,000 reads total).
    expect(extraReads).toBeLessThan(10_000);
  });

  it("preserves exact descriptions for copiesOf, non-copies, and undefined vs zero fields", () => {
    const first = makeBox("a", { name: "Part", rotationX: undefined });
    const second = makeBox("b", { name: "Part", rotationX: 0 });
    const copyOfFirst1 = makeBox("c1", { x: 20, name: "Part", rotationX: undefined });
    const copyOfFirst2 = makeBox("c2", { x: 40, name: "Part", rotationX: undefined });
    const copyOfFirst3 = makeBox("c3", { x: 60, name: "Part", rotationX: undefined });

    const copiesOf = describeHistoryStep(
      historyEntry([first, second]),
      historyEntry([first, second, copyOfFirst1, copyOfFirst2, copyOfFirst3]),
    );
    expect(copiesOf).toEqual({ key: "historyStep.copiesOf", values: { count: 3, name: "Part" } });

    // Adding shapes where rotationX differs (undefined vs 0) must NOT falsely match as copies.
    const notCopy = describeHistoryStep(
      historyEntry([first]),
      historyEntry([first, makeBox("n1", { name: "Part", rotationX: 0 }), makeBox("n2", { name: "Part", rotationX: 0 }), makeBox("n3", { name: "Part", rotationX: 0 })]),
    );
    expect(notCopy).toEqual({ key: "historyStep.addedMany", values: { count: 3 } });
  });

  it("computes heldIds once per added group instead of once per removed shape", () => {
    const removed = Array.from({ length: 200 }, (_, i) => makeBox(`part-${i}`, { x: i * 12 }));
    let groupReads = 0;
    const parts = removed.map((s) => ({ ...s, id: s.id }));
    const holder = makeBox("group-1", { name: "Box Group" });
    Object.defineProperty(holder, "groupedShapes", {
      enumerable: true,
      get() {
        groupReads += 1;
        return parts;
      },
    });
    const extra = makeBox("lid-1", { name: "Lid" });

    const desc = describeHistoryStep(historyEntry(removed), historyEntry([holder, extra]));
    expect(desc).toEqual({ key: "historyStep.addedOne", values: { name: "Lid" } });
    // Old code walked groupedShapes for every removed shape (> 200 reads).
    expect(groupReads).toBeLessThan(15);
  });
});
