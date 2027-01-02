// @vitest-environment jsdom
import { act, createElement, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useBuildPlates } from "@/components/workplane/useBuildPlates";
import { MAX_BUILD_PLATES, plateCenterX, plateCenterZ, sharedPlateOfSelection } from "@/lib/buildPlates";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE, workplaneSettingsFingerprint } from "@/lib/workplaneSettings";
import type { WorkplaneShape, WorkplaneWorkspaceSettings } from "@/types/layerling";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const box = (id: string, x: number, z = 0, extra: Partial<WorkplaneShape> = {}): WorkplaneShape => ({
  id,
  name: id,
  kind: "box",
  color: "#ff0000",
  x,
  z,
  elevation: 0,
  size: 20,
  width: 20,
  depth: 20,
  height: 10,
  rotation: 0,
  ...extra,
});

const threePlates: WorkplaneWorkspaceSettings = { ...DEFAULT_WORKPLANE_WORKSPACE, plates: ["", "", ""] };

describe("sharedPlateOfSelection (#3372)", () => {
  it("returns null for empty selection or a single-plate workspace", () => {
    const a = box("a", 0);
    expect(sharedPlateOfSelection(threePlates, [a], [])).toBeNull();
    expect(sharedPlateOfSelection(DEFAULT_WORKPLANE_WORKSPACE, [a], ["a"])).toBeNull();
  });

  it("returns the plate index when all selected bodies stand on one plate", () => {
    const p2 = plateCenterX(threePlates, 1);
    const a = box("a", 0);
    const b = box("b", p2 - 15);
    const c = box("c", p2 + 25, 0, { locked: true, hidden: true });
    expect(sharedPlateOfSelection(threePlates, [a, b, c], ["b"])).toBe(1);
    expect(sharedPlateOfSelection(threePlates, [a, b, c], ["b", "c"])).toBe(1);
  });

  it("returns null when selected bodies span two plates", () => {
    const a = box("a", 0);
    const b = box("b", plateCenterX(threePlates, 1));
    expect(sharedPlateOfSelection(threePlates, [a, b], ["a", "b"])).toBeNull();
  });

  it("uses plateOfShape for a body between two plates", () => {
    const mid = (plateCenterX(threePlates, 0) + plateCenterX(threePlates, 1)) / 2;
    const closerToTwo = box("m", mid + 5);
    expect(sharedPlateOfSelection(threePlates, [closerToTwo], ["m"])).toBe(1);
  });
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
  delete (window as { layerlingFramePlates?: unknown }).layerlingFramePlates;
  vi.useRealTimers();
});

type Plates = ReturnType<typeof useBuildPlates>;

function mountHook(
  initialShapes: WorkplaneShape[],
  initialWorkspace: WorkplaneWorkspaceSettings = threePlates,
  options: { roundPlate?: boolean; refuseWorkspaceChange?: () => boolean } = {},
) {
  let workspace = initialWorkspace;
  let shapes = initialShapes;
  let selectedIds: string[] = [];
  let paused = false;
  const plateChangeRef = { current: false };
  const hook: { current: Plates | null } = { current: null };
  let rerender = () => {};

  function Harness() {
    const workspaceRef = useRef(workspace);
    workspaceRef.current = workspace;
    const snapGridRef = useRef(DEFAULT_SNAP_GRID);
    const shapesRef = useRef(shapes);
    shapesRef.current = shapes;
    const selectedIdsRef = useRef(selectedIds);
    selectedIdsRef.current = selectedIds;
    hook.current = useBuildPlates({
      workspace,
      workspaceRef,
      snapGridRef,
      shapes,
      shapesRef,
      selectedIds,
      selectedIdsRef,
      selectedCount: selectedIds.length,
      selectionFollowPaused: paused,
      overhangs: [],
      roundPlate: options.roundPlate ?? false,
      commitShapes: (next, nextSel) => {
        shapes = next;
        shapesRef.current = next;
        if (Array.isArray(nextSel)) {
          selectedIds = nextSel;
          selectedIdsRef.current = nextSel;
        }
        rerender();
        return true;
      },
      updateWorkspace: ({ workspace: next, snap }) => {
        if (options.refuseWorkspaceChange?.()) return;
        // Mirrors LayerlingEditor.updateProjectWorkspaceSettings: identical settings do not re-render.
        if (workplaneSettingsFingerprint(workspace, snap) === workplaneSettingsFingerprint(next, snap)) return;
        workspace = next;
        workspaceRef.current = next;
        rerender();
      },
      setNotice: () => {},
      plateChangeRef,
    });
    return null;
  }

  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  rerender = () => root!.render(createElement(Harness));
  act(() => rerender());

  return {
    hook,
    plateChangeRef,
    setSelection: (ids: string[]) => {
      selectedIds = ids;
      act(() => rerender());
    },
    setShapes: (next: WorkplaneShape[]) => {
      shapes = next;
      act(() => rerender());
    },
    setPaused: (next: boolean) => {
      paused = next;
      act(() => rerender());
    },
    setWorkspace: (next: WorkplaneWorkspaceSettings) => {
      workspace = next;
      act(() => rerender());
    },
  };
}

describe("useBuildPlates follows the selection's plate (#3372)", () => {
  it("switches active plate without moving the view or incrementing plateSwitch, and keeps active on multi-plate or empty selection", () => {
    vi.useFakeTimers();
    const framed: Array<[number, number]> = [];
    (window as { layerlingFramePlates?: (from: number, to: number) => boolean }).layerlingFramePlates = (from, to) => {
      framed.push([from, to]);
      return true;
    };

    const a = box("a", 0);
    const b = box("b", plateCenterX(threePlates, 1));
    const { hook, setSelection } = mountHook([a, b]);
    expect(hook.current!.active).toBe(0);
    expect(hook.current!.plateSwitch).toBe(0);

    // Selecting body on plate 2 activates plate 2 without framing or bumping plateSwitch.
    setSelection(["b"]);
    act(() => vi.runAllTimers());
    expect(hook.current!.active).toBe(1);
    expect(hook.current!.plateSwitch).toBe(0);
    expect(framed).toEqual([]);

    // Selecting across two plates keeps plate 2 active.
    setSelection(["a", "b"]);
    expect(hook.current!.active).toBe(1);

    // Clearing selection keeps plate 2 active.
    setSelection([]);
    expect(hook.current!.active).toBe(1);
  });

  it("lets a plate bar click win until the selection changes again", () => {
    const a = box("a", 0);
    const b = box("b", 25);
    const { hook, setSelection } = mountHook([a, b]);

    setSelection(["a"]);
    expect(hook.current!.active).toBe(0);

    // Clicking plate 3 in the bar switches active to 2 and bumps plateSwitch, even while "a" stays selected.
    act(() => hook.current!.select(2));
    expect(hook.current!.active).toBe(2);
    expect(hook.current!.plateSwitch).toBe(1);

    // Changing selection to another body on plate 1 makes plate 1 active again.
    setSelection(["b"]);
    expect(hook.current!.active).toBe(0);
  });

  it("follows when the same selected body moves onto another plate, after a drag finishes", () => {
    const a = box("a", 0);
    const { hook, setSelection, setShapes, setPaused } = mountHook([a]);
    setSelection(["a"]);
    expect(hook.current!.active).toBe(0);

    // During drag (paused): active stays on plate 1 even as body crosses onto plate 2.
    setPaused(true);
    setShapes([box("a", plateCenterX(threePlates, 1))]);
    expect(hook.current!.active).toBe(0);

    // Once the drag ends: plate 2 becomes active.
    setPaused(false);
    expect(hook.current!.active).toBe(1);
  });

  it("does not let an existing selection pull active away when plates are moved or removed", () => {
    const a = box("a", 0);
    const c = box("c", plateCenterX(threePlates, 2));
    const { hook, setSelection } = mountHook([a, c]);

    // Select body on plate 3, then click plate 1 in the bar.
    setSelection(["c"]);
    expect(hook.current!.active).toBe(2);
    act(() => hook.current!.select(0));
    expect(hook.current!.active).toBe(0);

    // Remove plate 2: body "c" shifts from index 2 to index 1, but active stays 0 (#2849).
    act(() => hook.current!.remove(1));
    expect(hook.current!.active).toBe(0);

    // Move plate 1 to index 1: active follows the moved plate to 1, body "c" shifts to index 0, selection must not pull active to 0.
    act(() => hook.current!.move(0, 1));
    expect(hook.current!.active).toBe(1);
  });

  it("does not swallow the next selection after a no-op or refused setPerRow, while real row changes keep active (Audit gp58-35)", () => {
    const a = box("a", 0);
    const b = box("b", plateCenterX(threePlates, 1));
    let refused = false;
    const { hook, setSelection } = mountHook([a, b], threePlates, { refuseWorkspaceChange: () => refused });
    expect(hook.current!.active).toBe(0);

    // No-op setPerRow(0) when platesPerRow is already undefined: updateWorkspace bails out without re-rendering.
    act(() => hook.current!.setPerRow(0));
    setSelection(["b"]);
    expect(hook.current!.active).toBe(1);

    // Refused setPerRow(1) (e.g. open group or History view): must not leak suppression to the next selection.
    refused = true;
    act(() => hook.current!.setPerRow(1));
    refused = false;
    setSelection(["a"]);
    expect(hook.current!.active).toBe(0);

    // Explicit bar click to plate 3, then a real row layout change: active stays on plate 3 despite body "a" staying selected.
    act(() => hook.current!.select(2));
    expect(hook.current!.active).toBe(2);
    act(() => hook.current!.setPerRow(2));
    expect(hook.current!.active).toBe(2);
  });

  it("follows selection across multi-row 12-plate and round-plate layouts", () => {
    const twelveRows: WorkplaneWorkspaceSettings = {
      ...DEFAULT_WORKPLANE_WORKSPACE,
      plates: Array.from({ length: MAX_BUILD_PLATES }, () => ""),
      platesPerRow: 4,
    };
    const last = MAX_BUILD_PLATES - 1;
    const shapes = Array.from({ length: MAX_BUILD_PLATES }, (_, i) => box(`p${i}`, plateCenterX(twelveRows, i), plateCenterZ(twelveRows, i)));
    const { hook, setSelection } = mountHook(shapes, twelveRows, { roundPlate: true });

    setSelection([`p${last}`]);
    expect(hook.current!.active).toBe(last);
    expect(hook.current!.plateSwitch).toBe(0);

    // Selecting across two rows keeps active unchanged.
    setSelection(["p0", `p${last}`]);
    expect(hook.current!.active).toBe(last);
  });
});
