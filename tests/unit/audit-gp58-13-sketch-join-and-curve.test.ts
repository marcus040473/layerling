import { describe, expect, it } from "vitest";
import { sketchProfileWithArc } from "@/lib/sketchArc";
import { orientedOpenPath, orderedCadSketchPaths } from "@/lib/sketchCadProfile";
import { changesLockedOutline, withoutDanglingSegments } from "@/lib/sketchLock";
import { mirrorSketchSelection, SKETCH_MIRROR_HORIZONTAL, SKETCH_MIRROR_VERTICAL, sketchMirrorAxisThroughSegment } from "@/lib/sketchMirror";
import { sketchNumbersUsable } from "@/lib/sketchNumbers";
import { joinOpenEnds } from "@/lib/sketchPointJoin";
import { addLineIntersectionPoints, onlyMovesPoints } from "@/lib/sketchPointRefinement";
import { sketchProfileWithoutPoint } from "@/lib/sketchPointRemoval";
import { bendSketchSegment, canBendSketchSegment, pickBendSegment } from "@/lib/sketchSegmentBend";
import { isSegmentCurved } from "@/lib/sketchSegmentCurve";
import { collapseSketchSelection, remapSketchSelection, withMovedSketchPartsAndJoinedOpenEnds, type SketchImagePlace, type SketchSelection } from "@/lib/sketchSelection";
import { cloneSketchProfile, withSmoothSketchHandles } from "@/lib/sketchSmoothHandles";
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

  it("preserves construction curve handles on joined outline open ends and refuses colliding handle slots", () => {
    // 1) Outline straight end carrying a construction curve -> joins straight end and keeps curve handle
    const profile: SketchProfile = {
      points: [
        { id: "a0", x: -20, z: 0 },
        { id: "a1", x: 0, z: 0 },
        { id: "b0", x: 10, z: 0, handleOut: { x: 15, z: 15 } },
        { id: "b1", x: 30, z: 0 },
        { id: "c1", x: 10, z: 30, handleIn: { x: 20, z: 25 } },
      ],
      segments: [
        { id: "sa", startId: "a0", endId: "a1", kind: "line" },
        { id: "sb", startId: "b0", endId: "b1", kind: "line" },
        { id: "cc", startId: "b0", endId: "c1", kind: "bezier", construction: true },
      ],
    };
    const h = buildEditorTransformHarness(profile, { kind: "multiple", pointIds: ["b0", "b1"], segmentIds: ["sb"] });
    h.render().transformSketchPoints([
      { id: "b0", x: 0, z: 0, handleOut: { x: 5, z: 15 } },
      { id: "b1", x: 20, z: 0 },
    ]);
    expect(h.state.profile.points.some((p) => p.id === "b0")).toBe(false);
    const cc = h.state.profile.segments.find((s) => s.id === "cc")!;
    expect(cc.startId).toBe("a1");
    expect(isSegmentCurved(h.state.profile, cc)).toBe(true);
    expect(h.state.profile.points.find((p) => p.id === "a1")?.handleOut).toEqual({ x: 5, z: 15 });

    // 2) Target a1 already holds handleOut with an outline curve -> refuse merge instead of hijacking construction curve handle
    const colliding: SketchProfile = {
      ...profile,
      points: profile.points.map((p) =>
        p.id === "a0" ? { ...p, handleIn: { x: -10, z: -10 } }
          : p.id === "a1" ? { ...p, handleOut: { x: -5, z: -15 } }
            : p),
      segments: profile.segments.map((s) => (s.id === "sa" ? { id: "sa", startId: "a1", endId: "a0", kind: "bezier" as const } : s)),
    };
    const h2 = buildEditorTransformHarness(colliding, { kind: "multiple", pointIds: ["b0", "b1"], segmentIds: ["sb"] });
    h2.render().transformSketchPoints([
      { id: "b0", x: 0, z: 0, handleOut: { x: 5, z: 15 } },
      { id: "b1", x: 20, z: 0 },
    ]);
    expect(h2.state.profile.points.some((p) => p.id === "b0")).toBe(true);
    expect(h2.state.profile.points.find((p) => p.id === "b0")?.handleOut).toEqual({ x: 5, z: 15 });
    expect(h2.state.profile.points.find((p) => p.id === "a1")?.handleOut).toEqual({ x: -5, z: -15 });
  });

  it("does not weld two straight lines between the same endpoints into duplicate straight segments", () => {
    // Moving a straight line onto another identical straight line
    const twoLines: SketchProfile = {
      points: [
        { id: "t0", x: 0, z: 0 },
        { id: "t1", x: 20, z: 0 },
        { id: "p0", x: 0, z: 10 },
        { id: "p1", x: 20, z: 10 },
      ],
      segments: [
        { id: "st", startId: "t0", endId: "t1", kind: "line" },
        { id: "sp", startId: "p0", endId: "p1", kind: "line" },
      ],
    };
    const h = buildEditorTransformHarness(twoLines, { kind: "segment", id: "sp" });
    h.render().transformSketchPoints([{ id: "p0", x: 0, z: 0 }, { id: "p1", x: 20, z: 0 }]);
    const sameEndpoints = h.state.profile.segments.filter((s) =>
      (s.startId === "t0" && s.endId === "t1") || (s.startId === "t1" && s.endId === "t0"));
    expect(sameEndpoints).toHaveLength(1);

    // Mirroring a horizontal line symmetric across x = 0 must not create two duplicate straight segments between a and b
    const symLine: SketchProfile = {
      points: [{ id: "a", x: -10, z: 0 }, { id: "b", x: 10, z: 0 }],
      segments: [{ id: "ab", startId: "a", endId: "b", kind: "line" }],
    };
    const hm = buildEditorTransformHarness(symLine, { kind: "segment", id: "ab" });
    hm.render().mirrorSketchSelectionAction("vertical");
    const dupAB = hm.state.profile.segments.filter((s) =>
      (s.startId === "a" && s.endId === "b") || (s.startId === "b" && s.endId === "a"));
    expect(dupAB).toHaveLength(1);
  });

  it("keeps one-sided stroked straight anchor direction when joining a later-drawn curve", () => {
    const stroked: SketchProfile = {
      stroke: { width: 3, align: "center", join: "miter", cap: "flat", side: "left" },
      points: [
        { id: "a", x: 0, z: 0 },
        { id: "b", x: -30, z: 0 },
        { id: "c", x: 10, z: 0, handleOut: { x: 20, z: -15 } },
        { id: "d", x: 40, z: 0, handleIn: { x: 30, z: -15 } },
      ],
      segments: [
        { id: "ab", startId: "a", endId: "b", kind: "line" },
        { id: "cd", startId: "c", endId: "d", kind: "bezier" },
      ],
    };
    const h = buildEditorTransformHarness(stroked, { kind: "segment", id: "cd" });
    h.render().transformSketchPoints([
      { id: "c", x: 0, z: 0, handleOut: { x: 10, z: -15 } },
      { id: "d", x: 30, z: 0, handleIn: { x: 20, z: -15 } },
    ]);
    // Anchor ab keeps its drawn direction a -> b; curve cd reverses to d -> a instead.
    expect(h.state.profile.segments.find((s) => s.id === "ab")).toMatchObject({ startId: "a", endId: "b" });
    expect(h.state.profile.segments.find((s) => s.id === "cd")).toMatchObject({ startId: "d", endId: "a" });
    const oriented = orientedOpenPath(orderedCadSketchPaths(h.state.profile)[0], h.state.profile.segments);
    expect(oriented.points.map((p) => p.id)).toEqual(["d", "a", "b"]);
  });

  it("freezes smooth curve segments at a joined open end even when meeting a straight line", () => {
    const smoothAndLine: SketchProfile = withSmoothSketchHandles({
      points: [
        { id: "s0", x: 0, z: 0 },
        { id: "s1", x: 15, z: 10 },
        { id: "s2", x: 30, z: 0 },
        { id: "l0", x: 40, z: 0 },
        { id: "l1", x: 40, z: -30 },
      ],
      segments: [
        { id: "ss0", startId: "s0", endId: "s1", kind: "smooth" },
        { id: "ss1", startId: "s1", endId: "s2", kind: "smooth" },
        { id: "ll0", startId: "l0", endId: "l1", kind: "line" },
      ],
    });
    const moved = smoothAndLine.points.slice(0, 3).map((pt) => ({
      ...pt,
      x: pt.x + 10,
      handleIn: pt.handleIn ? { x: pt.handleIn.x + 10, z: pt.handleIn.z } : undefined,
      handleOut: pt.handleOut ? { x: pt.handleOut.x + 10, z: pt.handleOut.z } : undefined,
    }));
    const h = buildEditorTransformHarness(smoothAndLine, { kind: "multiple", pointIds: ["s0", "s1", "s2"], segmentIds: ["ss0", "ss1"] });
    h.render().transformSketchPoints(moved);
    expect(h.state.profile.segments.find((s) => s.id === "ss1")?.kind).toBe("bezier");
    const l0Before = h.state.profile.points.find((p) => p.id === "l0")!.handleIn!;
    const afterResmooth = withSmoothSketchHandles(h.state.profile);
    expect(afterResmooth.points.find((p) => p.id === "l0")!.handleIn).toEqual(l0Before);
  });

  it("refuses to pick an unbendable one-sided stroked anchor in pickBendSegment, matching canBendSketchSegment", () => {
    const strokedBend: SketchProfile = {
      stroke: { width: 3, align: "center", join: "miter", cap: "flat", side: "left" },
      points: [
        { id: "p0", x: -20, z: 20, handleIn: { x: -20, z: 10 }, locked: true },
        { id: "p1", x: 0, z: 0, handleOut: { x: -10, z: 10 } },
        { id: "p2", x: 30, z: 0 },
      ],
      segments: [
        { id: "anchor", startId: "p1", endId: "p2", kind: "line" },
        { id: "c1", startId: "p1", endId: "p0", kind: "bezier" },
      ],
    };
    expect(canBendSketchSegment(strokedBend, "anchor")).toBe(false);
    expect(bendSketchSegment(strokedBend, "anchor", { x: 15, z: -10 }, 0.5)).toBeNull();
    expect(pickBendSegment(strokedBend, { x: 15, z: 0 }, 2, 0.5)).toBeNull();
  });

  it("reverses blocking curve chain instead of creating duplicate handle slots when deleting a corner on a mirrored-arc outline", () => {
    const base: SketchProfile = {
      points: [
        { id: "p0", x: -15, z: -15, mode: "corner" },
        { id: "p1", x: 15, z: -15, mode: "corner" },
        { id: "p2", x: 15, z: 15, mode: "corner" },
        { id: "p3", x: -15, z: 15, mode: "corner" },
      ],
      segments: [
        { id: "top", startId: "p0", endId: "p1", kind: "line" },
        { id: "bottom", startId: "p2", endId: "p3", kind: "line" },
      ],
    };
    const withArc = sketchProfileWithArc(base, { x: 15, z: -15, pointId: "p1" }, { x: 24, z: 0 }, { x: 15, z: 15, pointId: "p2" })!;
    const arcIds = withArc.profile.segments.filter((s) => (s.kind ?? "line") !== "line").map((s) => s.id);
    const h = buildEditorTransformHarness(withArc.profile, { kind: "multiple", pointIds: [], segmentIds: arcIds });
    h.render().mirrorSketchSelectionAction("vertical");
    expect(orderedCadSketchPaths(h.state.profile)[0].closed).toBe(true);

    // Delete corner p3 (between straight bottom and left mirrored arc): must not leave two curves sharing handleIn/handleOut.
    const afterDelete = sketchProfileWithoutPoint(h.state.profile, "p3");
    const outUsed = new Set<string>();
    const inUsed = new Set<string>();
    for (const seg of afterDelete.segments) {
      if ((seg.kind ?? "line") === "line") continue;
      expect(outUsed.has(seg.startId), `duplicate handleOut at ${seg.startId}`).toBe(false);
      expect(inUsed.has(seg.endId), `duplicate handleIn at ${seg.endId}`).toBe(false);
      outUsed.add(seg.startId);
      inUsed.add(seg.endId);
    }
    expect(orderedCadSketchPaths(afterDelete)[0].closed).toBe(true);
  });
});
