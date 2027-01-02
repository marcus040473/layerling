import { describe, expect, it } from "vitest";
import { changesLockedOutline, withoutDanglingSegments } from "@/lib/sketchLock";
import { mirrorSketchSelection, SKETCH_MIRROR_HORIZONTAL, SKETCH_MIRROR_VERTICAL, sketchMirrorAxisThroughSegment } from "@/lib/sketchMirror";
import { sketchNumbersUsable } from "@/lib/sketchNumbers";
import { joinOpenEnds } from "@/lib/sketchPointJoin";
import { addLineIntersectionPoints, onlyMovesPoints } from "@/lib/sketchPointRefinement";
import { collapseSketchSelection, remapSketchSelection, withMovedSketchPartsAndJoinedOpenEnds, type SketchImagePlace, type SketchSelection } from "@/lib/sketchSelection";
import { cloneSketchProfile } from "@/lib/sketchSmoothHandles";
import type { SketchPoint, SketchProfile } from "@/types/layerling";
import { editorPiece, editorSource } from "./editorPiece";

function buildEditorTransformHarness(initialProfile: SketchProfile, initialSelection: SketchSelection = null) {
  let idCounter = 0;
  const createLocalId = (prefix: string) => `${prefix}-${++idCounter}`;
  const state = {
    profile: cloneSketchProfile(initialProfile),
    history: [cloneSketchProfile(initialProfile)],
    historyIndex: 0,
    activePointId: null as string | null,
    selection: initialSelection,
    notices: [] as string[],
  };
  const sketchHistoryRef = { current: state.history };
  const sketchHistoryIndexRef = { current: state.historyIndex };

  const commitSource = editorSource("const sketchKeyRunRef = useRef", "/** Where the edited body's middle is in the sketch");
  const mirrorSource = editorSource("const mirrorSketchSelectionAction = useCallback", "// Parallel and square");
  const moveSource = editorSource("const moveSketchPoint = useCallback", "const rotateSelectedClosedSketch45 = useCallback");

  const render = editorPiece<{
    mirrorSketchSelectionAction: (across: "vertical" | "horizontal" | { segmentId: string }) => void;
    moveSketchPoint: (id: string, position: { x: number; z: number }) => void;
    transformSketchPoints: (points: SketchPoint[], message?: string, keyRunKey?: string, images?: SketchImagePlace[]) => void;
  }>(
    `${commitSource}\n${mirrorSource}\n${moveSource}`,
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
      mirrorSketchSelection,
      SKETCH_MIRROR_VERTICAL,
      SKETCH_MIRROR_HORIZONTAL,
      sketchMirrorAxisThroughSegment,
      joinOpenEnds,
      withMovedSketchPartsAndJoinedOpenEnds,
      remapSketchSelection,
      collapseSketchSelection,
    }),
    "{ mirrorSketchSelectionAction, moveSketchPoint, transformSketchPoints }",
  );

  return { state, render };
}

describe("Audit gp58-13: editor transform/mirror open-end join paths", () => {
  it("does not weld unrelated overlapping outlines or reject against a locked overlap when moving joins open ends", () => {
    const profile: SketchProfile = {
      points: [
        { id: "a0", x: 0, z: 0 },
        { id: "a1", x: 10, z: 0 },
        { id: "b0", x: 15, z: 0 },
        { id: "b1", x: 25, z: 0 },
        // Unrelated locked square overlapping an unrelated unlocked square elsewhere in the sketch
        { id: "l0", x: 50, z: 0, locked: true },
        { id: "l1", x: 70, z: 0, locked: true },
        { id: "l2", x: 70, z: 20, locked: true },
        { id: "l3", x: 50, z: 20, locked: true },
        { id: "u0", x: 60, z: 10 },
        { id: "u1", x: 80, z: 10 },
        { id: "u2", x: 80, z: 30 },
        { id: "u3", x: 60, z: 30 },
      ],
      segments: [
        { id: "sa", startId: "a0", endId: "a1", kind: "line" },
        { id: "sb", startId: "b0", endId: "b1", kind: "line" },
        { id: "sl0", startId: "l0", endId: "l1", kind: "line" },
        { id: "sl1", startId: "l1", endId: "l2", kind: "line" },
        { id: "sl2", startId: "l2", endId: "l3", kind: "line" },
        { id: "sl3", startId: "l3", endId: "l0", kind: "line" },
        { id: "su0", startId: "u0", endId: "u1", kind: "line" },
        { id: "su1", startId: "u1", endId: "u2", kind: "line" },
        { id: "su2", startId: "u2", endId: "u3", kind: "line" },
        { id: "su3", startId: "u3", endId: "u0", kind: "line" },
      ],
    };

    // Moving b0-b1 onto a1 via transformSketchPoints must succeed (1 undo step), join b0->a1,
    // and leave the unrelated overlapping locked/unlocked squares untouched (no crossing points added).
    const h = buildEditorTransformHarness(profile, { kind: "multiple", pointIds: ["b0", "b1"], segmentIds: ["sb"] });
    h.render().transformSketchPoints([{ id: "b0", x: 10, z: 0 }, { id: "b1", x: 20, z: 0 }]);
    expect(h.state.notices).not.toContain("status.sketchOutlineLocked");
    expect(h.state.profile.points).toHaveLength(11);
    expect(h.state.profile.segments).toHaveLength(10);
    expect(h.state.history).toHaveLength(2);
    expect(h.state.selection).toEqual({ kind: "multiple", pointIds: ["a1", "b1"], segmentIds: ["sb"], imageIds: [] });

    // Single-point drag via moveSketchPoint must also not weld unrelated overlapping squares.
    const unlocked: SketchProfile = { ...profile, points: profile.points.map(({ locked: _l, ...p }) => p) };
    const h2 = buildEditorTransformHarness(unlocked, { kind: "point", id: "b0" });
    h2.render().moveSketchPoint("b0", { x: 10, z: 0 });
    expect(h2.state.profile.points).toHaveLength(11);
    expect(h2.state.profile.segments).toHaveLength(10);
  });

  it("collapses selection to kind:'segment' when mirroring a single curve joins both ends into existing points (#3360)", () => {
    const profile: SketchProfile = {
      points: [
        { id: "tl", x: -5, z: -40 },
        { id: "tr", x: 5, z: -40, handleOut: { x: 12, z: -14 } },
        { id: "br", x: 20, z: 40, handleIn: { x: 20, z: 10 } },
        { id: "bl", x: -20, z: 40 },
      ],
      segments: [
        { id: "top", startId: "tl", endId: "tr", kind: "line" },
        { id: "right", startId: "tr", endId: "br", kind: "bezier" },
        { id: "bottom", startId: "br", endId: "bl", kind: "line" },
      ],
    };
    const h = buildEditorTransformHarness(profile, { kind: "segment", id: "right" });
    h.render().mirrorSketchSelectionAction("vertical");
    expect(h.state.profile.points).toHaveLength(4);
    expect(h.state.profile.segments).toHaveLength(4);
    expect(h.state.history).toHaveLength(2);
    expect(h.state.selection).toEqual({ kind: "segment", id: h.state.profile.segments[3].id });
  });
});
