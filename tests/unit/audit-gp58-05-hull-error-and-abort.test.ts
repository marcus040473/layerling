import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("Audit gp58-05: hullSelected and rebuildGroupFromParts handle kernel errors and design-switch aborts", () => {
  it("wraps hullSelected's wholeOnThePage in try/catch with localizedThrownError and passes geometryAbortRef signal", () => {
    const editor = readFileSync("apps/web/src/components/LayerlingEditor.tsx", "utf8");
    const start = editor.indexOf("const hullSelected = useCallback(async () => {");
    const end = editor.indexOf("const blendShapes = useCallback(", start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const body = editor.slice(start, end);

    expect(body).toContain("wholeOnThePage(() => buildHullShapeFromSelection(groupable, workspaceSettingsRef.current.booleanTriangleLimit), geometryAbortRef.current?.signal)");
    expect(body).toContain("localizedThrownError(error");
  });

  it("passes geometryAbortRef signal to wholeOnThePage in rebuildGroupFromParts for intersection and hull", () => {
    const editor = readFileSync("apps/web/src/components/LayerlingEditor.tsx", "utf8");
    const start = editor.indexOf("const rebuildGroupFromParts = useCallback(");
    const end = editor.indexOf("rebuildStretchedGroupRef.current =", start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const body = editor.slice(start, end);

    // A save in the background brings its own signal; everything else follows the editor's.
    expect(body).toContain('const signal = options && "signal" in options ? options.signal : geometryAbortRef.current?.signal;');
    expect(body).toContain("buildIntersectionShapeFromSelection(buildParts, workspaceSettingsRef.current.booleanTriangleLimit), signal, quiet), signal)");
    expect(body).toContain("buildHullShapeFromSelection(buildParts, workspaceSettingsRef.current.booleanTriangleLimit, { keepHoles: Boolean(original.hullKeepHoles) }), signal, quiet), signal)");
  });
});
