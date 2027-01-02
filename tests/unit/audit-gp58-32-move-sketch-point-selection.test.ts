import { describe, expect, it } from "vitest";
import { changesLockedOutline, withoutDanglingSegments } from "@/lib/sketchLock";
import { sketchNumbersUsable } from "@/lib/sketchNumbers";
import { joinOpenEnds } from "@/lib/sketchPointJoin";
import { addLineIntersectionPoints, onlyMovesPoints } from "@/lib/sketchPointRefinement";
import { collapseSketchSelection, remapSketchSelection, withMovedSketchPartsAndJoinedOpenEnds, type SketchImagePlace, type SketchSelection } from "@/lib/sketchSelection";
import { cloneSketchProfile } from "@/lib/sketchSmoothHandles";
import type { SketchPoint, SketchProfile } from "@/types/layerling";
import { editorPiece, editorSource } from "./editorPiece";

function buildMoveHarness(initialProfile: SketchProfile, initialSelection: SketchSelection, initialActivePointId: string | null = null) {
  let idCounter = 0;
  const createLocalId = (prefix: string) => `${prefix}-${++idCounter}`;
  const state = {
    profile: cloneSketchProfile(initialProfile),
    history: [cloneSketchProfile(initialProfile)],
    historyIndex: 0,
    activePointId: initialActivePointId,
    selection: initialSelection,
    notices: [] as string[],
  };
  const sketchHistoryRef = { current: state.history };
  const sketchHistoryIndexRef = { current: state.historyIndex };

  const commitSource = editorSource("const sketchKeyRunRef = useRef", "/** Where the edited body's middle is in the sketch");
  const moveSource = editorSource("const moveSketchPoint = useCallback", "const rotateSelectedClosedSketch45 = useCallback");

  const render = editorPiece<{
    moveSketchPoint: (id: string, position: { x: number; z: number }) => void;
    transformSketchPoints: (points: SketchPoint[], message?: string, keyRunKey?: string, images?: SketchImagePlace[]) => void;
  }>(
    `${commitSource}\n${moveSource}`,
    () => ({
      sketchProfile: state.profile,
      setSketchProfile: (next: SketchProfile) => { state.profile = next; },
      setSketchHistory: (next: SketchProfile[]) => { state.history = next; },
      setSketchHistoryIndex: (next: number) => { state.historyIndex = next; },
      sketchHistoryRef,
      sketchHistoryIndexRef,
      setSketchActivePointId: (next: string | null | ((current: string | null) => string | null)) => {
        state.activePointId = typeof next === "function" ? next(state.activePointId) : next;
      },
      sketchSelection: state.selection,
      setSketchSelection: (next: SketchSelection | ((current: SketchSelection) => SketchSelection)) => {
        state.selection = typeof next === "function" ? next(state.selection) : next;
      },
      setNotice: (message: string) => { state.notices.push(message); },
      t: (key: string) => key,
      withoutDanglingSegments,
      cloneSketchProfile,
      onlyMovesPoints,
      addLineIntersectionPoints,
      createLocalId,
      changesLockedOutline,
      sketchNumbersUsable,
      continuesKeyRun: () => false,
      MAX_SKETCH_HISTORY_ENTRIES: 50,
      joinOpenEnds,
      withMovedSketchPartsAndJoinedOpenEnds,
      remapSketchSelection,
      collapseSketchSelection,
    }),
    "{ moveSketchPoint, transformSketchPoints }",
  );

  return { state, render };
}

describe("Audit gp58-32: moveSketchPoint remaps selection and active point on open-end merge", () => {
  it("remaps single-point selection and sketchActivePointId to the kept target point", () => {
    const profile: SketchProfile = {
      points: [
        { id: "a0", x: 0, z: 0 },
        { id: "a1", x: 10, z: 0 },
        { id: "b0", x: 15, z: 0 },
        { id: "b1", x: 25, z: 0 },
      ],
      segments: [
        { id: "sa", startId: "a0", endId: "a1", kind: "line" },
        { id: "sb", startId: "b0", endId: "b1", kind: "line" },
      ],
    };

    const h = buildMoveHarness(profile, { kind: "point", id: "b0" }, "b0");
    h.render().moveSketchPoint("b0", { x: 10, z: 0 });

    expect(h.state.profile.points.map((p) => p.id)).toEqual(["a0", "a1", "b1"]);
    expect(h.state.selection).toEqual({ kind: "point", id: "a1" });
    expect(h.state.activePointId).toBe("a1");
  });

  it("remaps multi-selection and drops a collapsed construction segment between the merged open ends", () => {
    const profile: SketchProfile = {
      points: [
        { id: "a0", x: 0, z: 0 },
        { id: "a1", x: 10, z: 0 },
        { id: "b0", x: 15, z: 0 },
        { id: "b1", x: 25, z: 0 },
      ],
      segments: [
        { id: "sa", startId: "a0", endId: "a1", kind: "line" },
        { id: "sb", startId: "b0", endId: "b1", kind: "line" },
        { id: "sc", startId: "a1", endId: "b0", kind: "line", construction: true },
      ],
    };

    const h = buildMoveHarness(profile, { kind: "multiple", pointIds: ["b0", "b1"], segmentIds: ["sc", "sb"] });
    h.render().moveSketchPoint("b0", { x: 10, z: 0 });

    expect(h.state.profile.segments.map((s) => s.id)).toEqual(["sa", "sb"]);
    expect(h.state.selection).toEqual({ kind: "multiple", pointIds: ["a1", "b1"], segmentIds: ["sb"], imageIds: [] });
  });

  it("leaves selection unchanged when moveSketchPoint does not merge open ends", () => {
    const profile: SketchProfile = {
      points: [
        { id: "a0", x: 0, z: 0 },
        { id: "a1", x: 10, z: 0 },
        { id: "b0", x: 15, z: 0 },
        { id: "b1", x: 25, z: 0 },
      ],
      segments: [
        { id: "sa", startId: "a0", endId: "a1", kind: "line" },
        { id: "sb", startId: "b0", endId: "b1", kind: "line" },
      ],
    };

    const h = buildMoveHarness(profile, { kind: "point", id: "b0" }, "b0");
    h.render().moveSketchPoint("b0", { x: 12, z: 0 });

    expect(h.state.profile.points).toHaveLength(4);
    expect(h.state.selection).toEqual({ kind: "point", id: "b0" });
    expect(h.state.activePointId).toBe("b0");
  });
});
