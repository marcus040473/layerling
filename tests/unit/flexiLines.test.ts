import { describe, expect, it } from "vitest";
import { normalizeFlexiOptions } from "@/lib/flexiJoints";
import {
  addDefaultFlexiLine,
  areLinesCollinear,
  defaultHingeCountForStretch,
  dragFlexiLineHinge,
  evaluateFlexiLines,
  flexiLineAngleDeg,
  flexiLineCenter,
  flexiLineHingeSize,
  flexiLineSizeFeasibility,
  flexiLineWithCenterAndAngle,
  MAX_FLEXI_LINE_HINGES,
  MAX_FLEXI_LINES,
  mirrorFlexiLine,
  normalizeFlexiLines,
  snapFlexiLineAngle15,
  type FlexiOutline,
  type FlexiPoint2,
} from "@/lib/flexiLines";

function rectOutline(width: number, depth: number, height: number): FlexiOutline {
  return {
    polygons: [[[0, 0], [width, 0], [width, depth], [0, depth]]],
    width,
    depth,
    height,
    minX: -width / 2,
    maxX: width / 2,
    minY: 0,
    maxY: height,
    minZ: -depth / 2,
    maxZ: depth / 2,
  };
}

function circleOutline(radius: number, height: number, points: number): FlexiOutline {
  const ring: FlexiPoint2[] = [];
  for (let i = 0; i < points; i += 1) {
    const a = (2 * Math.PI * i) / points;
    ring.push([radius + radius * Math.cos(a), radius + radius * Math.sin(a)]);
  }
  return {
    polygons: [ring],
    width: 2 * radius,
    depth: 2 * radius,
    height,
    minX: -radius,
    maxX: radius,
    minY: 0,
    maxY: height,
    minZ: -radius,
    maxZ: radius,
  };
}

describe("flexiLines normalization", () => {
  it("keeps lines only for bend: fold, caps at 30 lines and 12 hinges, and strips malformed values", () => {
    const side = normalizeFlexiOptions({ bend: "side", lines: [{ from: [10, -2], to: [10, 22] }] });
    expect(side.lines).toBeUndefined();

    const many = Array.from({ length: 40 }, (_, i) => ({
      from: [i * 2, -2] as [number, number],
      to: [i * 2, 22] as [number, number],
      size: i % 2 === 0 ? "THICK" : "bogus",
      hinges: Array.from({ length: 20 }, (__, j) => 20 - j),
    }));
    const fold = normalizeFlexiOptions({
      bend: "fold",
      lines: [
        null,
        { from: [NaN, 0], to: [10, 10] },
        { from: [10], to: [10, 20] },
        ...many,
      ] as unknown as never,
    });
    expect(fold.lines).toHaveLength(MAX_FLEXI_LINES);
    expect(fold.lines?.[0].size).toBe("thick");
    expect(fold.lines?.[1].size).toBeUndefined();
    expect(Array.isArray(fold.lines?.[0].hinges)).toBe(true);
    expect((fold.lines?.[0].hinges as number[]).length).toBe(MAX_FLEXI_LINE_HINGES);
    expect((fold.lines?.[0].hinges as number[])[0]).toBe(1);

    const counted = normalizeFlexiLines([{ from: [5, -2], to: [5, 22], hinges: 99 }]);
    expect(counted?.[0].hinges).toBe(MAX_FLEXI_LINE_HINGES);
  });
});

describe("flexiLines pure checks and sizing", () => {
  it("matches kernel probe size() and rejects reach < clearance with height or smaller clearance", () => {
    const s = flexiLineHingeSize(5, 0.4, "medium");
    expect(s.W).toBe(6);
    expect(s.E).toBeCloseTo(2.4, 6);
    expect(s.R).toBeCloseTo(2.75, 6);
    expect(s.reach).toBeGreaterThanOrEqual(0.4);

    // Thin at clearance 1.0 cannot reach >= 1.0 regardless of height.
    const badThin = flexiLineSizeFeasibility(8, 1.0, "thin");
    expect(badThin.ok).toBe(false);
    if (!badThin.ok) {
      expect(badThin.code).toBe("reachTooSmall");
      expect(badThin.maxClearance).toBeDefined();
      expect(badThin.maxClearance!).toBeLessThan(0.5);
    }

    // Too low body reports tooLow with needed height.
    const tooFlat = flexiLineSizeFeasibility(2.5, 0.4, "medium");
    expect(tooFlat.ok).toBe(false);
    if (!tooFlat.ok) {
      expect(tooFlat.code).toBe("tooLow");
      expect(tooFlat.needHeight).toBeGreaterThanOrEqual(3.5);
    }
  });

  it("picks auto size and default hinge count per stretch (1 up to 30 mm, +1 per 25 mm)", () => {
    expect(defaultHingeCountForStretch(25)).toBe(1);
    expect(defaultHingeCountForStretch(30)).toBe(1);
    expect(defaultHingeCountForStretch(50)).toBe(2);
    expect(defaultHingeCountForStretch(75)).toBe(3);

    const outline = rectOutline(60, 55, 5);
    const { resolved, issues } = evaluateFlexiLines(outline, [{ from: [30, -3], to: [30, 58] }], 0.4, 45);
    expect(issues).toHaveLength(0);
    expect(resolved[0].size).toBe("thick");
    expect(resolved[0].hinges).toHaveLength(2);
  });

  it("reports live checks 1, 2, 3, 4, 5 and 6 with line number and spot", () => {
    const outline = rectOutline(60, 30, 5);
    // 1. End inside
    expect(evaluateFlexiLines(outline, [{ from: [30, 10], to: [30, 35] }], 0.4, 45).issues[0]).toMatchObject({ line: 1, code: "endInside" });
    // 2. Misses body
    expect(evaluateFlexiLines(outline, [{ from: [70, -5], to: [70, 35] }], 0.4, 45).issues[0]).toMatchObject({ line: 1, code: "missesBody" });
    // 3. Hinge outside body (placed right near edge)
    expect(evaluateFlexiLines(outline, [{ from: [30, -5], to: [30, 35], size: "medium", hinges: [6] }], 0.4, 45).issues[0]).toMatchObject({ line: 1, code: "hingeOutside" });
    // 5. Two lines crossing
    const cross = evaluateFlexiLines(
      outline,
      [
        { from: [20, -4], to: [40, 34], size: "thin", hinges: [22] },
        { from: [40, -4], to: [20, 34], size: "thin", hinges: [22] },
      ],
      0.4,
      45,
    );
    expect(cross.issues.some((i) => i.code === "linesCross")).toBe(true);
    // 6. Too low
    const low = evaluateFlexiLines(rectOutline(60, 30, 2.5), [{ from: [30, -4], to: [30, 34] }], 0.4, 45);
    expect(low.issues[0]).toMatchObject({ line: 1, code: "tooLow" });
    // 6. Too narrow for thick
    const narrow = evaluateFlexiLines(rectOutline(60, 12, 5), [{ from: [30, -4], to: [30, 16], size: "thick" }], 0.4, 45);
    expect(narrow.issues[0]).toMatchObject({ line: 1, code: "tooNarrow" });
  });

  it("supports mirror, addDefault, center/angle edit, 15-deg snap, collinear check, and hinge drag", () => {
    const line = { from: [10, 0] as FlexiPoint2, to: [20, 30] as FlexiPoint2 };
    const mirrored = mirrorFlexiLine(line, 100);
    expect(mirrored.from).toEqual([90, 0]);
    expect(mirrored.to).toEqual([80, 30]);

    const added = addDefaultFlexiLine({ width: 80, depth: 30 }, []);
    expect(flexiLineCenter(added)).toEqual([40, 15]);

    const turned = flexiLineWithCenterAndAngle(added, 50, 15, 0);
    expect(flexiLineAngleDeg(turned)).toBe(0);
    expect(flexiLineCenter(turned)).toEqual([50, 15]);

    const snapped = snapFlexiLineAngle15([0, 0], [10, 3]);
    expect(Math.round(flexiLineAngleDeg({ from: [0, 0], to: snapped }))).toBe(15);

    expect(areLinesCollinear({ from: [0, 10], to: [20, 10] }, { from: [40, 10], to: [60, 10] })).toBe(true);
    expect(areLinesCollinear({ from: [0, 10], to: [20, 10] }, { from: [0, 15], to: [20, 25] })).toBe(false);

    const outline = rectOutline(60, 40, 5);
    const { resolved } = evaluateFlexiLines(outline, [{ from: [30, -4], to: [30, 44], size: "thin", hinges: 2 }], 0.4, 45);
    const dragged = dragFlexiLineHinge(resolved[0], 0, 14, 0.4);
    expect(dragged[0]).toBeCloseTo(14, 1);
  });

  it("evaluates a pointer move under 4 ms on a 2,000-point outline", () => {
    const outline = circleOutline(60, 5, 2000);
    const lines = [
      { from: [30, -5] as FlexiPoint2, to: [30, 125] as FlexiPoint2 },
      { from: [60, -5] as FlexiPoint2, to: [60, 125] as FlexiPoint2 },
      { from: [90, -5] as FlexiPoint2, to: [90, 125] as FlexiPoint2 },
    ];
    // Warm up JIT + ring box cache
    evaluateFlexiLines(outline, lines, 0.4, 45);
    const iterations = 20;
    const t0 = performance.now();
    for (let i = 0; i < iterations; i += 1) {
      const shifted = lines.map((l, idx) => (idx === 0 ? { ...l, from: [30 + i * 0.1, -5] as FlexiPoint2 } : l));
      evaluateFlexiLines(outline, shifted, 0.4, 45);
    }
    const avgMs = (performance.now() - t0) / iterations;
    expect(avgMs).toBeLessThan(4);
  });
});
