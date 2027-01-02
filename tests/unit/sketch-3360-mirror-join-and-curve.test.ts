import { describe, expect, it } from "vitest";
import { cadSketchRegions, orderedCadSketchPaths, orientedOpenPath, sketchFinishProblems } from "@/lib/sketchCadProfile";
import { curveThroughPoints } from "@/lib/sketchCurveThroughPoints";
import { mirrorSketchSelection, SKETCH_MIRROR_VERTICAL, sketchMirrorAxisThroughSegment } from "@/lib/sketchMirror";
import { joinOpenEnds, joinPlacedOpenEnds, openEndPoints } from "@/lib/sketchPointJoin";
import { rotateSketchPointsAbout } from "@/lib/sketchRotation";
import { bendSketchSegment, canBendSketchSegment, pickBendSegment } from "@/lib/sketchSegmentBend";
import { curveSketchSegment, isSegmentCurved } from "@/lib/sketchSegmentCurve";
import { remapSketchSelection, withMovedSketchPartsAndJoinedOpenEnds, type SketchSelection } from "@/lib/sketchSelection";
import { withSmoothSketchHandles } from "@/lib/sketchSmoothHandles";
import type { SketchPoint, SketchProfile } from "@/types/layerling";

function makeIdGen(tag = "id") {
  let n = 0;
  return (prefix: string) => `${tag}-${prefix}-${++n}`;
}

/** Exact profile from Discussion #3360 ("Can't extrude after mirror"). */
function profile3360(): SketchProfile {
  return {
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
}

function sampleSegment(profile: SketchProfile, segmentId: string, steps = 32): Array<{ x: number; z: number }> {
  const seg = profile.segments.find((entry) => entry.id === segmentId)!;
  const start = profile.points.find((point) => point.id === seg.startId)!;
  const end = profile.points.find((point) => point.id === seg.endId)!;
  const curved = (seg.kind ?? "line") !== "line" && start.handleOut && end.handleIn;
  const p1 = curved ? start.handleOut! : start;
  const p2 = curved ? end.handleIn! : end;
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const u = 1 - t;
    if (!curved) return { x: start.x + (end.x - start.x) * t, z: start.z + (end.z - start.z) * t };
    return {
      x: u ** 3 * start.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t ** 3 * end.x,
      z: u ** 3 * start.z + 3 * u * u * t * p1.z + 3 * u * t * t * p2.z + t ** 3 * end.z,
    };
  });
}

function maxCurveDrift(a: ReadonlyArray<{ x: number; z: number }>, b: ReadonlyArray<{ x: number; z: number }>): number {
  const forward = Math.max(...a.map((p, i) => Math.hypot(p.x - b[i].x, p.z - b[i].z)));
  const reversed = Math.max(...a.map((p, i) => Math.hypot(p.x - b[b.length - 1 - i].x, p.z - b[b.length - 1 - i].z)));
  return Math.min(forward, reversed);
}

describe("Discussion #3360: mirror joins open ends and curves between two curves", () => {
  it("closes the exact #3360 profile on vertical mirror and allows curving top and bottom", () => {
    const base = profile3360();
    const mirrored = mirrorSketchSelection(base, { kind: "segment", id: "right" }, SKETCH_MIRROR_VERTICAL, makeIdGen("m"))!;
    expect(mirrored).not.toBeNull();
    // Both copied ends merged into existing tl and bl; no open ends remain.
    expect(mirrored.profile.points).toHaveLength(4);
    expect(mirrored.profile.segments).toHaveLength(4);
    expect(mirrored.pointIds).toEqual([]);
    expect(mirrored.segmentIds).toHaveLength(1);
    expect(openEndPoints(mirrored.profile)).toEqual([]);
    const paths = orderedCadSketchPaths(mirrored.profile);
    expect(paths).toHaveLength(1);
    expect(paths[0].closed).toBe(true);
    expect(cadSketchRegions(mirrored.profile)).toHaveLength(1);
    expect(sketchFinishProblems(mirrored.profile)).toEqual({ ambiguous: [], leftOut: 0 });

    const leftId = mirrored.segmentIds[0];
    const rightBefore = sampleSegment(mirrored.profile, "right");
    const leftBefore = sampleSegment(mirrored.profile, leftId);

    // Top line lies between two curves whose handleOut slots were both occupied; curving reverses one chain.
    const curvedTop = curveSketchSegment(mirrored.profile, "top")!;
    expect(curvedTop).not.toBeNull();
    expect(isSegmentCurved(curvedTop, curvedTop.segments.find((s) => s.id === "top")!)).toBe(true);
    expect(maxCurveDrift(rightBefore, sampleSegment(curvedTop, "right"))).toBeLessThan(1e-9);
    expect(maxCurveDrift(leftBefore, sampleSegment(curvedTop, leftId))).toBeLessThan(1e-9);

    // Bottom line can also be curved immediately afterwards.
    const curvedBoth = curveSketchSegment(curvedTop, "bottom")!;
    expect(curvedBoth).not.toBeNull();
    expect(isSegmentCurved(curvedBoth, curvedBoth.segments.find((s) => s.id === "bottom")!)).toBe(true);
    expect(cadSketchRegions(curvedBoth)).toHaveLength(1);
  });

  it("supports bendSketchSegment, canBendSketchSegment, and pickBendSegment on the top line after mirror", () => {
    const mirrored = mirrorSketchSelection(profile3360(), { kind: "segment", id: "right" }, SKETCH_MIRROR_VERTICAL, makeIdGen("b"))!;
    expect(canBendSketchSegment(mirrored.profile, "top")).toBe(true);
    const picked = pickBendSegment(mirrored.profile, { x: 0, z: -40 }, 2, 0.5);
    expect(picked?.segmentId).toBe("top");

    const rightBefore = sampleSegment(mirrored.profile, "right");
    const bent = bendSketchSegment(mirrored.profile, "top", { x: 0, z: -48 }, 0.5)!;
    expect(bent).not.toBeNull();
    expect(isSegmentCurved(bent, bent.segments.find((s) => s.id === "top")!)).toBe(true);
    expect(maxCurveDrift(rightBefore, sampleSegment(bent, "right"))).toBeLessThan(1e-9);
  });

  it("supports curveThroughPoints across a straight stretch flanked by two outgoing curves", () => {
    const profile: SketchProfile = {
      points: [
        { id: "p0", x: -30, z: 20, handleIn: { x: -30, z: 5 } },
        { id: "p1", x: -20, z: 0, handleOut: { x: -25, z: 10 } },
        { id: "p2", x: 0, z: -5 },
        { id: "p3", x: 20, z: 0, handleOut: { x: 25, z: 10 } },
        { id: "p4", x: 30, z: 20, handleIn: { x: 30, z: 5 } },
      ],
      segments: [
        { id: "cLeft", startId: "p1", endId: "p0", kind: "bezier" },
        { id: "s1", startId: "p1", endId: "p2", kind: "line" },
        { id: "s2", startId: "p2", endId: "p3", kind: "line" },
        { id: "cRight", startId: "p3", endId: "p4", kind: "bezier" },
      ],
    };
    const leftBefore = sampleSegment(profile, "cLeft");
    const rightBefore = sampleSegment(profile, "cRight");
    const result = curveThroughPoints(profile, ["p1", "p2", "p3"])!;
    expect(result).not.toBeNull();
    expect(result.count).toBe(3);
    expect(isSegmentCurved(result.profile, result.profile.segments.find((s) => s.id === "s1")!)).toBe(true);
    expect(isSegmentCurved(result.profile, result.profile.segments.find((s) => s.id === "s2")!)).toBe(true);
    expect(maxCurveDrift(leftBefore, sampleSegment(result.profile, "cLeft"))).toBeLessThan(1e-9);
    expect(maxCurveDrift(rightBefore, sampleSegment(result.profile, "cRight"))).toBeLessThan(1e-9);
  });

  it("joins open ends when mirroring across a sketch line (including slanted axis)", () => {
    const profile: SketchProfile = {
      points: [
        { id: "a", x: 0, z: 0 },
        { id: "b", x: 20, z: 0 },
        { id: "c", x: 20, z: 20, handleOut: { x: 30, z: 15 } },
        { id: "d", x: 0, z: 20, handleIn: { x: 10, z: 25 } },
        // Mirror axis: y = x (from (0,0) to (20,20)), wait: reflecting (20,0)->(20,20) across y=x lands on (0,20)->(20,20)
        // Use axis through (0, 0) and (20, 20): reflecting b(20,0) gives (0,20) = d!
        { id: "m1", x: 0, z: 0 },
        { id: "m2", x: 20, z: 20 },
      ],
      segments: [
        { id: "ab", startId: "a", endId: "b", kind: "line" },
        { id: "bc", startId: "b", endId: "c", kind: "line" },
        { id: "cd", startId: "c", endId: "d", kind: "bezier" },
        { id: "axis", startId: "m1", endId: "m2", kind: "line", construction: true },
      ],
    };
    const axis = sketchMirrorAxisThroughSegment(profile, "axis")!;
    const mirrored = mirrorSketchSelection(profile, { kind: "segment", id: "ab" }, axis, makeIdGen("sl"))!;
    expect(mirrored).not.toBeNull();
    // Mirroring ab ((0,0)->(20,0)) across y=x produces (0,0)->(0,20), joining a (on axis) and d (existing open end)!
    expect(openEndPoints(mirrored.profile)).toEqual([]);
    expect(orderedCadSketchPaths(mirrored.profile)[0].closed).toBe(true);
  });

  it("joins open ends when mirroring then moving/translating multiple points, and keeps selection valid", () => {
    const base = profile3360();
    // Shift top/bottom left ends by 10mm so the vertical mirror lands 10mm away from tl and bl.
    base.points[0] = { id: "tl", x: -15, z: -40 };
    base.points[3] = { id: "bl", x: -30, z: 40 };
    const mirrored = mirrorSketchSelection(base, { kind: "segment", id: "right" }, SKETCH_MIRROR_VERTICAL, makeIdGen("mv"))!;
    // Not joined yet because mirrored copy is at x=-5 and x=-20.
    expect(mirrored.profile.points).toHaveLength(6);
    expect(mirrored.pointIds).toHaveLength(2);
    expect(openEndPoints(mirrored.profile)).toHaveLength(4);

    // Move the mirrored curve's two points left by 10mm (with 0.0004mm drift within 0.001mm tolerance).
    const movedPoints: SketchPoint[] = mirrored.pointIds.map((id) => {
      const pt = mirrored.profile.points.find((p) => p.id === id)!;
      return {
        ...pt,
        x: pt.x - 10 + 0.0004,
        handleIn: pt.handleIn ? { x: pt.handleIn.x - 10 + 0.0004, z: pt.handleIn.z } : undefined,
        handleOut: pt.handleOut ? { x: pt.handleOut.x - 10 + 0.0004, z: pt.handleOut.z } : undefined,
      };
    });
    const { profile: joined, merged } = withMovedSketchPartsAndJoinedOpenEnds(mirrored.profile, movedPoints);
    expect(merged.size).toBe(2);
    expect(joined.points).toHaveLength(4);
    expect(openEndPoints(joined)).toEqual([]);
    expect(orderedCadSketchPaths(joined)[0].closed).toBe(true);

    // Remapping the selection replaces merged ids with surviving ids so every pointId exists.
    const beforeSel: SketchSelection = { kind: "multiple", pointIds: mirrored.pointIds, segmentIds: mirrored.segmentIds };
    const afterSel = remapSketchSelection(beforeSel, merged, joined);
    expect(afterSel?.kind).toBe("multiple");
    if (afterSel?.kind === "multiple") {
      const liveIds = new Set(joined.points.map((p) => p.id));
      expect(afterSel.pointIds.every((id) => liveIds.has(id))).toBe(true);
      expect(afterSel.pointIds.sort()).toEqual(["bl", "tl"]);
    }
  });

  it("joins open ends after rotation within tolerance and does not join previously overlapping open ends", () => {
    // Two separate open L-shapes: one pre-existing pair (p1, q1) already overlaps at (0,0),
    // while rotating (r0, r1) by 90° lands r1 onto q2 at (20, 0).
    const profile: SketchProfile = {
      points: [
        { id: "p0", x: -20, z: 0 },
        { id: "p1", x: 0, z: 0 },
        { id: "q1", x: 0, z: 0 },
        { id: "q2", x: 20, z: 0 },
        { id: "r0", x: 20, z: 20 },
        { id: "r1", x: 40, z: 20 },
      ],
      segments: [
        { id: "p", startId: "p0", endId: "p1", kind: "line" },
        { id: "q", startId: "q1", endId: "q2", kind: "line" },
        { id: "r", startId: "r0", endId: "r1", kind: "line" },
      ],
    };
    // Rotate r1 around r0 by -90° so (40,20) lands on (20,0) = q2.
    const rotated = rotateSketchPointsAbout([profile.points[5]], { x: 20, z: 20 }, -90);
    const { profile: after, merged } = withMovedSketchPartsAndJoinedOpenEnds(profile, rotated);
    expect(merged.get("r1")).toBe("q2");
    expect(merged.size).toBe(1);
    // Pre-existing overlapping pair (p1, q1) stays separate.
    expect(after.points.some((p) => p.id === "p1")).toBe(true);
    expect(after.points.some((p) => p.id === "q1")).toBe(true);

    // Even if p1 is moved by 0.0002mm while already overlapping q1, it must not join because they already overlapped.
    const tinyShift = [{ ...profile.points[1], x: 0.0002 }];
    const unchanged = withMovedSketchPartsAndJoinedOpenEnds(profile, tinyShift);
    expect(unchanged.merged.size).toBe(0);
  });

  it("handles construction lines at top and bottom cleanly during mirror, join, and finish", () => {
    const profile = profile3360();
    // Add construction lines overlapping top and bottom corners and crossing the middle.
    profile.points.push(
      { id: "c1", x: -30, z: -40 },
      { id: "c2", x: 30, z: -40 },
      { id: "c3", x: -30, z: 40 },
      { id: "c4", x: 30, z: 40 },
    );
    profile.segments.push(
      { id: "ctop", startId: "c1", endId: "c2", kind: "line", construction: true },
      { id: "cbot", startId: "c3", endId: "c4", kind: "line", construction: true },
      { id: "cdiag", startId: "tl", endId: "br", kind: "line", construction: true },
    );
    const mirrored = mirrorSketchSelection(profile, { kind: "segment", id: "right" }, SKETCH_MIRROR_VERTICAL, makeIdGen("c"))!;
    expect(openEndPoints(mirrored.profile)).toEqual([]);
    expect(sketchFinishProblems(mirrored.profile)).toEqual({ ambiguous: [], leftOut: 0 });
    expect(cadSketchRegions(mirrored.profile)).toHaveLength(1);

    // A construction open end moved onto an outline open end does not merge with the outline.
    const movedC = [{ ...mirrored.profile.points.find((p) => p.id === "c1")!, x: -5, z: -40 }];
    expect(withMovedSketchPartsAndJoinedOpenEnds(mirrored.profile, movedC).merged.size).toBe(0);
  });

  it("reverses a multi-curve chain and refuses when locked or branching", () => {
    // Two-segment curve chain on the left (tl -> mid -> bl) and one curve on the right (tr -> br),
    // both starting at top's endpoints.
    const chainProfile: SketchProfile = {
      points: [
        { id: "tl", x: -10, z: -20, handleOut: { x: -15, z: -10 } },
        { id: "mid", x: -20, z: 0, handleIn: { x: -20, z: -8 }, handleOut: { x: -20, z: 8 }, mode: "smooth" },
        { id: "bl", x: -10, z: 20, handleIn: { x: -15, z: 10 } },
        { id: "tr", x: 10, z: -20, handleOut: { x: 15, z: -10 } },
        { id: "br", x: 10, z: 20, handleIn: { x: 15, z: 10 } },
      ],
      segments: [
        { id: "top", startId: "tl", endId: "tr", kind: "line" },
        { id: "l1", startId: "tl", endId: "mid", kind: "smooth" },
        { id: "l2", startId: "mid", endId: "bl", kind: "smooth" },
        { id: "right", startId: "tr", endId: "br", kind: "bezier" },
        { id: "bottom", startId: "bl", endId: "br", kind: "line" },
      ],
    };
    const l1Before = sampleSegment(chainProfile, "l1");
    const l2Before = sampleSegment(chainProfile, "l2");
    const curved = curveSketchSegment(chainProfile, "top")!;
    expect(curved).not.toBeNull();
    expect(isSegmentCurved(curved, curved.segments.find((s) => s.id === "top")!)).toBe(true);
    expect(maxCurveDrift(l1Before, sampleSegment(curved, "l1"))).toBeLessThan(1e-9);
    expect(maxCurveDrift(l2Before, sampleSegment(curved, "l2"))).toBeLessThan(1e-9);
    // Adjacent smooth segment at tl becomes plain bezier so later smoothing won't overwrite the split corner.
    expect(curved.segments.find((s) => s.id === "l1")?.kind).toBe("bezier");
    // Interior smooth point mid stays smooth.
    expect(curved.points.find((p) => p.id === "mid")?.mode).toBe("smooth");

    // If BOTH sides have a locked point, curving top is refused.
    const lockedBoth: SketchProfile = {
      ...chainProfile,
      points: chainProfile.points.map((p) => (p.id === "mid" || p.id === "br" ? { ...p, locked: true } : p)),
    };
    expect(curveSketchSegment(lockedBoth, "top")).toBeNull();
    expect(canBendSketchSegment(lockedBoth, "top")).toBe(false);

    // If only one side has a locked point (mid), the other side (right) is reversed instead.
    const lockedLeft: SketchProfile = {
      ...chainProfile,
      points: chainProfile.points.map((p) => (p.id === "mid" ? { ...p, locked: true } : p)),
    };
    expect(curveSketchSegment(lockedLeft, "top")).not.toBeNull();
  });

  it("preserves one-sided stroke direction (#3115) when reversing a curve chain on an open stroked path", () => {
    // Open path: left (index 0, anchor) -> top (index 1, line) -> right (index 2, bezier).
    // Both left and right start at top's endpoints.
    const openStroked: SketchProfile = {
      stroke: { width: 3, align: "center", join: "miter", cap: "flat", side: "left" },
      points: [
        { id: "bl", x: -20, z: 20, handleIn: { x: -20, z: 10 } },
        { id: "tl", x: -10, z: -20, handleOut: { x: -15, z: -5 } },
        { id: "tr", x: 10, z: -20, handleOut: { x: 15, z: -5 } },
        { id: "br", x: 20, z: 20, handleIn: { x: 20, z: 10 } },
      ],
      segments: [
        { id: "left", startId: "tl", endId: "bl", kind: "bezier" },
        { id: "top", startId: "tl", endId: "tr", kind: "line" },
        { id: "right", startId: "tr", endId: "br", kind: "bezier" },
      ],
    };
    const orientedBefore = orientedOpenPath(orderedCadSketchPaths(openStroked)[0], openStroked.segments).points.map((p) => p.id);
    const curved = curveSketchSegment(openStroked, "top")!;
    expect(curved).not.toBeNull();
    // Anchor `left` kept its stored direction, `right` was reversed instead, so the one-sided stroke keeps its side.
    expect(curved.segments.find((s) => s.id === "left")).toMatchObject({ startId: "tl", endId: "bl" });
    const orientedAfter = orientedOpenPath(orderedCadSketchPaths(curved)[0], curved.segments).points.map((p) => p.id);
    expect(orientedAfter).toEqual(orientedBefore);

    // If `right` is locked so only the anchor `left` could reverse, refuse instead of flipping the one-sided stroke.
    const lockedRight: SketchProfile = {
      ...openStroked,
      points: openStroked.points.map((p) => (p.id === "br" ? { ...p, locked: true } : p)),
    };
    expect(curveSketchSegment(lockedRight, "top")).toBeNull();

    // Joining two one-sided stroked open curves keeps the earlier-drawn curve's direction.
    const twoOpenCurves: SketchProfile = {
      stroke: { width: 3, align: "center", join: "miter", cap: "flat", side: "right" },
      points: [
        { id: "a", x: 0, z: 0, handleOut: { x: 5, z: -10 } },
        { id: "b", x: 40, z: 0, handleIn: { x: 30, z: 5 } },
        { id: "c", x: 0, z: 0, handleOut: { x: -5, z: 8 } },
        { id: "d", x: -40, z: 0, handleIn: { x: -30, z: 5 } },
      ],
      segments: [
        { id: "ab", startId: "a", endId: "b", kind: "bezier" },
        { id: "cd", startId: "c", endId: "d", kind: "bezier" },
      ],
    };
    const joined = joinOpenEnds(twoOpenCurves, "c")!;
    expect(joined).not.toBeNull();
    // `ab` was drawn first and keeps its direction a -> b.
    expect(joined.segments.find((s) => s.id === "ab")).toMatchObject({ startId: "a", endId: "b" });
    expect(joined.segments.find((s) => s.id === "cd")).toMatchObject({ startId: "d", endId: "a" });
  });

  it("keeps smooth curve handles stable after joinPlacedOpenEnds when another smooth curve is added", () => {
    const profile: SketchProfile = {
      points: [
        { id: "a", x: 0, z: 0 },
        { id: "b", x: 20, z: 10 },
        { id: "c", x: 40, z: 0 },
        { id: "d", x: 40, z: 0, handleOut: { x: 45, z: 15 } },
        { id: "e", x: 20, z: 30, handleIn: { x: 30, z: 30 } },
      ],
      segments: [
        { id: "ab", startId: "a", endId: "b", kind: "smooth" },
        { id: "bc", startId: "b", endId: "c", kind: "smooth" },
        { id: "de", startId: "d", endId: "e", kind: "bezier" },
      ],
    };
    const laid = withSmoothSketchHandles(profile);
    const joined = joinPlacedOpenEnds(laid, ["d"], ["a", "b", "c"])!;
    expect(joined).not.toBeNull();
    const c = joined.profile.points.find((p) => p.id === "c")!;
    expect(c.mode).toBe("split");
    expect(joined.profile.segments.find((s) => s.id === "bc")?.kind).toBe("bezier");
  });

  it("drops collapsed construction segment ids from selection when open ends merge", () => {
    const profile: SketchProfile = {
      points: [
        { id: "a0", x: -20, z: 0 },
        { id: "a1", x: 0, z: 0 },
        { id: "b0", x: 10, z: 0 },
        { id: "b1", x: 30, z: 0 },
      ],
      segments: [
        { id: "sA", startId: "a0", endId: "a1", kind: "line" },
        { id: "sB", startId: "b0", endId: "b1", kind: "line" },
        // Construction line bridging the two open ends a1 and b0; collapses when b0 moves onto a1.
        { id: "bridge", startId: "a1", endId: "b0", kind: "line", construction: true },
      ],
    };
    const moved: SketchPoint[] = [
      { id: "b0", x: 0, z: 0 },
      { id: "b1", x: 20, z: 0 },
    ];
    const { profile: joined, merged } = withMovedSketchPartsAndJoinedOpenEnds(profile, moved);
    expect(merged.get("b0")).toBe("a1");
    expect(joined.segments.some((s) => s.id === "bridge")).toBe(false);

    // Multi-selection containing the collapsed construction line filters it out.
    const multiSel: SketchSelection = { kind: "multiple", pointIds: ["b0", "b1"], segmentIds: ["sB", "bridge"] };
    const remappedMulti = remapSketchSelection(multiSel, merged, joined);
    expect(remappedMulti).toEqual({ kind: "multiple", pointIds: ["a1", "b1"], segmentIds: ["sB"], imageIds: [] });

    // Single selection of the collapsed construction line clears to null.
    const singleCollapsed: SketchSelection = { kind: "segment", id: "bridge" };
    expect(remapSketchSelection(singleCollapsed, merged, joined)).toBeNull();
  });

  it("handles large closed rings and many open lines without quadratic blowup", () => {
    // Case 1: Closed ring of 4000 points shifted by 1 mm + 1 unmoved isolated point.
    const ringCount = 4000;
    const ringPoints: SketchPoint[] = Array.from({ length: ringCount }, (_, i) => {
      const angle = (2 * Math.PI * i) / ringCount;
      return { id: `r${i}`, x: Math.cos(angle) * 100, z: Math.sin(angle) * 100 };
    });
    const ringSegments = Array.from({ length: ringCount }, (_, i) => ({
      id: `rs${i}`,
      startId: `r${i}`,
      endId: `r${(i + 1) % ringCount}`,
      kind: "line" as const,
    }));
    const ringProfile: SketchProfile = {
      points: [...ringPoints, { id: "solo", x: 0, z: 0 }],
      segments: ringSegments,
    };
    const shiftedRing = ringPoints.map((p) => ({ ...p, x: p.x + 1 }));
    const ringResult = withMovedSketchPartsAndJoinedOpenEnds(ringProfile, shiftedRing);
    expect(ringResult.merged.size).toBe(0);
    expect(ringResult.profile.points).toHaveLength(ringCount + 1);

    // Case 2: 2000 moved open lines and 2000 unmoved open lines (both disjoint and joining).
    const lineCount = 2000;
    const openPoints: SketchPoint[] = [];
    const openSegments: SketchProfile["segments"] = [];
    const movedDisjoint: SketchPoint[] = [];
    const movedOntoTarget: SketchPoint[] = [];
    for (let i = 0; i < lineCount; i += 1) {
      const z = i * 2;
      openPoints.push(
        { id: `u0_${i}`, x: 0, z },
        { id: `u1_${i}`, x: 10, z },
        { id: `m0_${i}`, x: 20, z },
        { id: `m1_${i}`, x: 30, z },
      );
      openSegments.push(
        { id: `us_${i}`, startId: `u0_${i}`, endId: `u1_${i}`, kind: "line" },
        { id: `ms_${i}`, startId: `m0_${i}`, endId: `m1_${i}`, kind: "line" },
      );
      movedDisjoint.push({ id: `m0_${i}`, x: 21, z }, { id: `m1_${i}`, x: 31, z });
      movedOntoTarget.push({ id: `m0_${i}`, x: 10, z }, { id: `m1_${i}`, x: 20, z });
    }
    const manyOpenProfile: SketchProfile = { points: openPoints, segments: openSegments };

    const disjointResult = withMovedSketchPartsAndJoinedOpenEnds(manyOpenProfile, movedDisjoint);
    expect(disjointResult.merged.size).toBe(0);
    expect(disjointResult.profile.points).toHaveLength(lineCount * 4);

    const joinedResult = withMovedSketchPartsAndJoinedOpenEnds(manyOpenProfile, movedOntoTarget);
    expect(joinedResult.merged.size).toBe(lineCount);
    expect(joinedResult.profile.points).toHaveLength(lineCount * 3);
    expect(joinedResult.profile.segments).toHaveLength(lineCount * 2);
    expect(joinedResult.merged.get("m0_0")).toBe("u1_0");
    expect(joinedResult.merged.get(`m0_${lineCount - 1}`)).toBe(`u1_${lineCount - 1}`);
  });
});
