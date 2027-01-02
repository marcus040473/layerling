import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { evaluateFlexiLines, type FlexiOutline } from "@/lib/flexiLines";
import { normalizeFlexiOptions } from "@/lib/flexiJoints";
import { runMcpAction } from "./helpers/mcpActionHarness";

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

describe("Audit gp58-25: Flexi drawn lines fixes", () => {
  it("reports the smallest feasible hinge span (thin, not thick) when auto-size fails on a narrow stretch", () => {
    const narrow = rectOutline(60, 8, 5);
    const { resolved, issues } = evaluateFlexiLines(narrow, [{ from: [30, -3], to: [30, 11] }], 0.4, 45);
    expect(issues).toHaveLength(1);
    expect(issues[0].code).toBe("tooNarrow");
    expect(resolved[0].size).toBe("thin");
    // Thin at c=0.4 needs 2 * (4/2 + 2 + 0.8) = 9.6 mm (not thick's 17.8 mm).
    expect(issues[0].need).toBeCloseTo(9.6, 2);

    // At clearance 0.6, thin is infeasible (widthMaxC ~ 0.497), so auto-size falls back to medium (~13.2 mm).
    const c06 = evaluateFlexiLines(narrow, [{ from: [30, -3], to: [30, 11] }], 0.6, 45);
    expect(c06.issues).toHaveLength(1);
    expect(c06.resolved[0].size).toBe("medium");
    expect(c06.issues[0].need).toBeCloseTo(13.2, 2);
  });

  it("refuses empty hinges array and fractional hinge counts in MCP flexi_joints lines", async () => {
    const shape = { id: "b1", name: "Box", kind: "box" };
    const calls: Record<string, unknown>[] = [];
    const scope = {
      mcpObjectIds: (v: unknown) => (Array.isArray(v) ? v : v ? [v] : []),
      currentShapes: () => [shape],
      normalizeFlexiOptions,
      mcpShapeSummary: (s: unknown) => s,
      makeFlexi: async (asked: Record<string, unknown>) => {
        calls.push(asked);
        return { ok: true, id: "b1", joints: 1, links: 2, swing: 45, axis: "x", bend: "fold" };
      },
    };
    const baseLine = { from: [30, -4], to: [30, 34] };
    await expect(runMcpAction("flexi_joints", { ids: ["b1"], bend: "fold", lines: [{ ...baseLine, hinges: [] }] }, scope))
      .rejects.toThrow("lines[0].hinges must not be empty");
    await expect(runMcpAction("flexi_joints", { ids: ["b1"], bend: "fold", lines: [{ ...baseLine, hinges: 1.5 }] }, scope))
      .rejects.toThrow("lines[0].hinges must be a count (1-12) or array of positive distances");
    expect(calls).toHaveLength(0);

    await runMcpAction("flexi_joints", { ids: ["b1"], bend: "fold", lines: [{ ...baseLine, hinges: 2 }] }, scope);
    await runMcpAction("flexi_joints", { ids: ["b1"], bend: "fold", lines: [{ ...baseLine, hinges: [19] }] }, scope);
    expect(calls).toHaveLength(2);
  });

  it("cancels active Flexi line drag on Escape, touch handover, and overlay close, and keeps active Draw button visible in dark mode", () => {
    const viewportSrc = readFileSync(resolve("apps/web/src/components/WorkplaneViewport.tsx"), "utf8");
    const dragBlock = viewportSrc.slice(
      viewportSrc.indexOf("const dragging = Boolean("),
      viewportSrc.indexOf("cancelActiveDragRef.current();", viewportSrc.indexOf("const dragging = Boolean(")) + 40,
    );
    expect(dragBlock).toContain("flexiLineDragRef.current");
    expect(dragBlock).toMatch(/event\.key === "Escape" && \([^)]*flexiLineDragRef\.current/);

    const foreignIdx = viewportSrc.indexOf("const foreignDragHeld =");
    const foreignSlice = viewportSrc.slice(foreignIdx, foreignIdx + 360);
    expect(foreignSlice).toContain("flexiLineDragRef.current");

    const ownerIdx = viewportSrc.indexOf("!pointerOwnsDrag(splitDragRef.current");
    const ownerLine = viewportSrc.slice(ownerIdx, ownerIdx + 180);
    expect(ownerLine).toContain("!pointerOwnsDrag(flexiLineDragRef.current");

    const readoutIdx = viewportSrc.indexOf('activeFlexiLineDrag.kind === "from" || activeFlexiLineDrag.kind === "to"');
    const readoutSlice = viewportSrc.slice(readoutIdx, readoutIdx + 700);
    expect(readoutSlice).toContain("snapFlexiLineAngle15(line.to, pt)");
    expect(readoutSlice).toContain("snapFlexiLineAngle15(line.from, pt)");

    const css = readFileSync(resolve("apps/web/src/app/globals.css"), "utf8");
    expect(css).toContain("html[data-theme=\"dark\"] .flexi-positions-actions.flexi-lines-actions button.active");
    expect(css).toContain(".flexi-positions-actions.flexi-lines-actions button.active:hover:not(:disabled)");
  });
});
