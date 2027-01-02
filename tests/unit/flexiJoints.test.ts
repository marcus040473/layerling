import { describe, expect, it } from "vitest";
import {
  automaticAnyJoints,
  automaticFlexiJoints,
  buildFlexiPreview,
  DEFAULT_FLEXI_ANY_SWING,
  flexiAddJointPosition,
  flexiAnyMinimumSpacing,
  flexiAnyProfile,
  flexiAnyScaleForDiameter,
  flexiAnyScaleForHeight,
  flexiAnySizeRange,
  flexiDragJointPosition,
  flexiErrorMessage,
  flexiExtentFromBounds,
  flexiFitCustomPositions,
  flexiJointPositions,
  flexiKnuckleForHalfWidth,
  flexiKnuckleProfile,
  flexiNeck,
  flexiRingRadius,
  flexiSetJointPosition,
  flexiSpreadPositions,
  MAX_ANY_SCALE,
  MAX_FLEXI_ANY_SWING,
  MAX_FLEXI_JOINTS,
  MIN_ANY_SCALE,
  MIN_FLEXI_ANY_SWING,
  normalizeFlexiOptions,
} from "@/lib/flexiJoints";
import { splitPlanePreview, splitPlanePreviewForBounds } from "@/lib/modelSplit";

describe("flexi joint options", () => {
  it("keeps the defaults and clamps what is out of range", () => {
    expect(normalizeFlexiOptions({})).toEqual({ clearance: 0.4, swing: 30 });
    expect(normalizeFlexiOptions({ clearance: 5, swing: 90, joints: 200 })).toMatchObject({ clearance: 1, swing: 60, joints: 30 });
    expect(normalizeFlexiOptions({ clearance: 0, swing: 1, joints: 0 })).toEqual({ clearance: 0.1, swing: 5 });
    expect(normalizeFlexiOptions({ joints: "3", size: "abc", start: -2 })).toEqual({ clearance: 0.4, swing: 30, joints: 3 });
  });

  it("takes the axes as the panel and the AI name them", () => {
    expect(normalizeFlexiOptions({ axis: "X" }).axis).toBe("x");
    expect(normalizeFlexiOptions({ axis: "Y" }).axis).toBe("z");
    expect(normalizeFlexiOptions({ axis: "z" }).axis).toBe("z");
    expect(normalizeFlexiOptions({ axis: "up" }).axis).toBeUndefined();
  });

  it("normalizes custom positions: numbers only, sorted without dropping duplicates, capped, and omits empty", () => {
    expect(normalizeFlexiOptions({ positions: [100, 25, 45, 25, 45.0] }).positions).toEqual([25, 25, 45, 45, 100]);
    expect(normalizeFlexiOptions({ positions: ["25", NaN, Infinity, -Infinity, null, undefined, true, {}, 60, 20] as unknown[] }).positions).toEqual([20, 60]);
    expect(normalizeFlexiOptions({ positions: [] }).positions).toBeUndefined();
    expect(normalizeFlexiOptions({ positions: ["bad", NaN] as unknown[] }).positions).toBeUndefined();
    expect(normalizeFlexiOptions({ positions: "25,45" as unknown }).positions).toBeUndefined();
    const many = Array.from({ length: 45 }, (_, index) => (index + 1) * 5);
    const capped = normalizeFlexiOptions({ positions: many }).positions;
    expect(capped).toHaveLength(MAX_FLEXI_JOINTS);
    expect(capped?.[0]).toBe(5);
    expect(capped?.[MAX_FLEXI_JOINTS - 1]).toBe(MAX_FLEXI_JOINTS * 5);
    // Keeping positions alongside joints/start/end preserves positions for precedence in articulateSolid.
    expect(normalizeFlexiOptions({ joints: 2, start: 10, end: 10, positions: [45, 25, 100] })).toMatchObject({
      positions: [25, 45, 100],
    });
  });
});

describe("interactive custom joint placement helpers", () => {
  it("adds a joint in the middle of the longest link and respects the cap", () => {
    expect(flexiAddJointPosition([25, 45, 100], 120)).toEqual([25, 45, 72.5, 100]);
    expect(flexiAddJointPosition([80], 100)).toEqual([40, 80]);
    const full = Array.from({ length: MAX_FLEXI_JOINTS }, (_, i) => i + 2);
    expect(flexiAddJointPosition(full, 100)).toBeNull();
  });

  it("keeps custom positions that stay inside and re-spreads evenly if any fall outside", () => {
    expect(flexiFitCustomPositions([25, 45, 100], 120)).toEqual([25, 45, 100]);
    expect(flexiFitCustomPositions([25, 45, 100], 105)).toEqual([25, 45, 100]);
    expect(flexiFitCustomPositions([25, 45, 100], 80)).toEqual(flexiSpreadPositions(80, 3));
    expect(flexiFitCustomPositions([0.5, 45], 120)).toEqual(flexiSpreadPositions(120, 2));
  });

  it("drags a joint with snap grid and never crosses a neighbour or leaves the body", () => {
    expect(flexiDragJointPosition([25, 45, 100], 1, 61.3, 120, 1)).toEqual([25, 61, 100]);
    expect(flexiDragJointPosition([25, 45, 100], 1, 61.3, 120, 5)).toEqual([25, 60, 100]);
    // Free / Alt drag (step 0) rounds to tenths of a millimetre.
    expect(flexiDragJointPosition([25, 45, 100], 1, 61.34, 120, 0)).toEqual([25, 61.3, 100]);
    // Never crosses neighbour on the left or right.
    const pushedLeft = flexiDragJointPosition([25, 45, 100], 1, 10, 120, 1);
    expect(pushedLeft[1]).toBeGreaterThan(25);
    expect(pushedLeft[1]).toBeLessThan(100);
    const pushedRight = flexiDragJointPosition([25, 45, 100], 1, 115, 120, 1);
    expect(pushedRight[1]).toBeGreaterThan(25);
    expect(pushedRight[1]).toBeLessThan(100);
    // Never leaves the body at either end.
    const pushedStart = flexiDragJointPosition([25, 45, 100], 0, -20, 120, 1);
    expect(pushedStart[0]).toBeGreaterThan(1);
    const pushedEnd = flexiDragJointPosition([25, 45, 100], 2, 150, 120, 1);
    expect(pushedEnd[2]).toBeLessThan(119);
  });

  it("keeps typed panel joint positions off their neighbours so two joints never share a spot", () => {
    // Typing 45 into joint 2 (currently 80) when joint 1 is 45 stops at 45.5 instead of colliding at 45.
    expect(flexiSetJointPosition([45, 80], 1, 45, 120)).toEqual([45, 45.5]);
    // Typing 45 into joint 1 (currently 20) when joint 2 is 45 stops at 44.5.
    expect(flexiSetJointPosition([20, 45, 80], 0, 45, 120)).toEqual([44.5, 45, 80]);
    // Typing a clear spot moves directly there and re-sorts.
    expect(flexiSetJointPosition([20, 45, 80], 0, 60, 120)).toEqual([45, 60, 80]);
  });

  it("builds parallel preview planes from pre-measured bounds identical to splitPlanePreview", () => {
    const pts: Array<[number, number, number]> = [[20, 0, -10], [120, 8, 10], [60, 4, 5]];
    const bounds = { minX: 20, maxX: 120, minY: 0, maxY: 8, minZ: -10, maxZ: 10 };
    const extent = flexiExtentFromBounds(bounds);
    for (const axis of ["x", "z"] as const) {
      const normal: [number, number, number] = axis === "x" ? [1, 0, 0] : [0, 0, 1];
      const worldPos = axis === "x" ? 65 : 2;
      const origin: [number, number, number] = axis === "x" ? [worldPos, 4, 0] : [70, 4, worldPos];
      const fromBounds = splitPlanePreviewForBounds(bounds, axis, worldPos);
      const fromPoints = splitPlanePreview(pts, normal, origin);
      expect(fromBounds.center).toEqual(fromPoints.center);
      expect(fromBounds.u).toEqual(fromPoints.u);
      expect(fromBounds.v).toEqual(fromPoints.v);
      expect(fromBounds.width).toBeCloseTo(fromPoints.width, 9);
      expect(fromBounds.height).toBeCloseTo(fromPoints.height, 9);
    }
    const built = buildFlexiPreview(extent, { axis: "x", placement: "custom", joints: 2, start: 20, end: 20, positions: [45, 80], errorJoint: 2 });
    expect(built).not.toBeNull();
    expect(built!.startCoord).toBe(20);
    expect(built!.length).toBe(100);
    expect(built!.jointMarks.map((m) => m.position)).toEqual([65, 100]);
    expect(built!.jointMarks.map((m) => m.error)).toEqual([false, true]);
  });
});

describe("where the joints go", () => {
  it("makes links of equal length by default", () => {
    expect(flexiJointPositions(0, 100, 4)).toEqual([20, 40, 60, 80]);
    expect(flexiJointPositions(-50, 50, 1)).toEqual([0]);
  });

  it("puts the first and last joint where asked and the others evenly between", () => {
    expect(flexiJointPositions(0, 100, 3, 30, 10)).toEqual([30, 60, 90]);
    expect(flexiJointPositions(0, 100, 1, 25)).toEqual([25]);
    expect(flexiJointPositions(0, 100, 1, undefined, 25)).toEqual([75]);
  });

  it("suggests as many joints as leave room between them, more for a narrow body", () => {
    expect(automaticFlexiJoints(100, 20)).toBe(3);
    expect(automaticFlexiJoints(90, 18)).toBe(2);
    expect(automaticFlexiJoints(30, 20)).toBe(1);
    expect(automaticFlexiJoints(200, 12)).toBeGreaterThan(automaticFlexiJoints(200, 20));
    expect(automaticFlexiJoints(400, 10)).toBe(15);
  });
});

describe("the joint's measures", () => {
  it("fits the socket's ring into the body's half width", () => {
    for (const half of [8, 10, 15]) {
      const knuckle = flexiKnuckleForHalfWidth(half, 0.4);
      expect(flexiRingRadius(knuckle, 0.4)).toBeLessThanOrEqual(half - 0.3 + 1e-9);
    }
  });

  it("keeps the cones at 45 degrees and inside the body's height", () => {
    const { bulge, foot } = flexiKnuckleProfile(6, 8);
    expect(bulge + foot).toBeCloseTo(6, 9);
    expect(2 * bulge).toBeLessThanOrEqual(8 - 0.8 + 1e-9);
    expect(flexiKnuckleProfile(6, 30).bulge).toBeCloseTo(2.7, 9);
  });

  it("opens the socket no wider than still holds the knuckle, and the turned neck clears it", () => {
    const knuckle = 6;
    const { foot } = flexiKnuckleProfile(knuckle, 8);
    const neck = flexiNeck(knuckle, foot, 0.4, 25);
    expect(neck).not.toBeNull();
    const { opening, swing, neck: half } = neck!;
    const socket = knuckle + 0.4 * Math.SQRT2;
    // Where the knuckle is widest, the opening is narrower than the knuckle.
    expect(socket * Math.sin(opening)).toBeLessThan(knuckle);
    // Turned by the swing, the neck still keeps the clearance from the opening's edge where the socket is narrowest.
    const narrowest = foot + 0.4 * Math.SQRT2;
    expect(swing + Math.asin((half + 0.4) / narrowest)).toBeLessThanOrEqual(opening + 1e-9);
    expect(swing).toBeCloseTo(25 * Math.PI / 180, 9);
  });

  it("swings less than asked when the joint is too small for it, and refuses one with no room for a neck", () => {
    const { foot } = flexiKnuckleProfile(2.5, 6);
    const small = flexiNeck(2.5, foot, 0.4, 60);
    expect(small).not.toBeNull();
    expect(small!.swing).toBeLessThan(60 * Math.PI / 180);
    expect(flexiNeck(1, 0.5, 1, 30)).toBeNull();
  });
});

describe("all-direction flexi joints (bend: any)", () => {
  it("normalizes bend any defaults and clamps swing (10..35) and ball diameter", () => {
    expect(normalizeFlexiOptions({ bend: "any" })).toEqual({ bend: "any", clearance: 0.4, swing: DEFAULT_FLEXI_ANY_SWING });
    expect(normalizeFlexiOptions({ bend: "any", swing: 5 }).swing).toBe(MIN_FLEXI_ANY_SWING);
    expect(normalizeFlexiOptions({ bend: "any", swing: 60 }).swing).toBe(MAX_FLEXI_ANY_SWING);
    const range = flexiAnySizeRange(0.4, 25);
    expect(range.min).toBeCloseTo(7.48, 2);
    expect(range.auto).toBeCloseTo(9.54, 2);
    expect(range.max).toBeCloseTo(16.12, 2);
    expect(normalizeFlexiOptions({ bend: "any", size: 2 }).size).toBeCloseTo(range.min, 5);
    expect(normalizeFlexiOptions({ bend: "any", size: 30 }).size).toBeCloseTo(range.max, 5);
    expect(normalizeFlexiOptions({ bend: "any", size: 11 }).size).toBeCloseTo(11, 5);
  });

  it("matches the verified probe geometry numbers at k=1 and k=0.75", () => {
    const p1 = flexiAnyProfile(1, 0.4, 25);
    expect(p1.minHeight).toBeCloseTo(7.43, 2);
    expect(p1.minWidth).toBeCloseTo(9.54, 2);
    expect(flexiAnyScaleForDiameter(p1.minWidth, 0.4, 25)).toBeCloseTo(1, 6);
    expect(flexiAnyScaleForHeight(p1.minHeight, 0.4)).toBeCloseTo(1, 6);

    const pMin = flexiAnyProfile(MIN_ANY_SCALE, 0.4, 25);
    expect(pMin.minHeight).toBeCloseTo(5.87, 2);
    expect(pMin.minWidth).toBeCloseTo(7.48, 2);

    const pMax = flexiAnyProfile(MAX_ANY_SCALE, 0.4, 25);
    expect(pMax.scale).toBe(MAX_ANY_SCALE);
    expect(pMax.minWidth).toBeCloseTo(16.12, 2);
  });

  it("computes minimum spacing for narrow and wide bodies and suggests automatic joint counts", () => {
    const p = flexiAnyProfile(1, 0.4, 25);
    const narrow = { v: 0, bottom: 0, top: 9, halfWidth: 7, ...p };
    const narrowGap = flexiAnyMinimumSpacing(narrow, narrow, 0.4);
    expect(narrowGap).toBeCloseTo(p.Rb + p.Rc + p.rt + 0.8 + 1.2, 5);

    const wide = { v: 0, bottom: 0, top: 10, halfWidth: 25, ...flexiAnyProfile(1, 0.4, 35) };
    const wideGap = flexiAnyMinimumSpacing(wide, wide, 0.4);
    expect(wideGap).toBeGreaterThan(wide.Rb + wide.Rc + wide.rt + 0.8 + 1.2);

    expect(automaticAnyJoints(100, 14, 9)).toBeGreaterThanOrEqual(5);
    expect(automaticAnyJoints(25, 14, 9)).toBe(1);
    expect(flexiErrorMessage({ code: "anyTooFlat", joint: 2, value: 4.5, need: 5.87 })).toContain("2");
  });
});
