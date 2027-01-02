import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { rejectOnAbort, wholeOnThePage } from "@/lib/geometryWorker";
import { combineAbortSignals } from "@/lib/hollowCallOff";

const editorSource = () => readFileSync(path.resolve("apps/web/src/components/LayerlingEditor.tsx"), "utf8");

function sliceBetween(source: string, startAnchor: string, endAnchor: string) {
  const start = source.indexOf(startAnchor);
  const end = source.indexOf(endAnchor, start + startAnchor.length);
  expect(start, `missing anchor: ${startAnchor}`).toBeGreaterThan(-1);
  expect(end, `missing end anchor: ${endAnchor}`).toBeGreaterThan(start);
  return source.slice(start, end);
}

function transpile(snippet: string) {
  return ts.transpileModule(snippet, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
}

describe("Audit gp58-18: wholeOnThePage aborts reject cleanly in surfaceTexturedAgain and textured hollow resize rebuilds", () => {
  it("surfaceTexturedAgain rejects with AbortError instead of hanging when signal aborts during wholeOnThePage", async () => {
    const src = editorSource();
    const start = src.indexOf("async function surfaceTexturedAgain(");
    expect(start).toBeGreaterThan(-1);
    const fnCode = transpile(`${src.slice(start)}\nreturn surfaceTexturedAgain;`);

    const abort = new AbortController();
    const surfaceTexturedAgain = new Function(
      "surfaceTextureAsMade",
      "looseBricksChanged",
      "laysLooseBricks",
      "bodyWithLooseBricks",
      "wholeOnThePage",
      "rejectOnAbort",
      "surfaceTextureInputAsync",
      "surfaceTextureLayersToMake",
      "textureSurfaceOffThread",
      "withArchPartRegions",
      "mergedSurfaceTextureOutcome",
      "surfaceTextureResultShape",
      "displayShapeName",
      "t",
      fnCode,
    )(
      (s: unknown) => s,
      () => false,
      () => false,
      async () => ({ made: null }),
      wholeOnThePage,
      rejectOnAbort,
      () => new Promise<Float64Array>((resolve) => {
        setTimeout(() => resolve(new Float64Array(9)), 40);
      }),
      (s: unknown) => [s],
      async () => ({ positions: new Float64Array(9), stats: { triangles: 1 } }),
      (l: unknown) => l,
      (o: unknown[]) => o[0],
      (rebuilt: unknown) => rebuilt,
      () => "Box",
      (k: string) => k,
    ) as (rebuilt: unknown, stale: unknown, shapes: unknown[], signal?: AbortSignal) => Promise<unknown>;

    const run = surfaceTexturedAgain(
      { id: "b1", hole: false },
      { id: "b1", surfaceTexture: { pattern: "knurl" } },
      [],
      abort.signal,
    );
    abort.abort();

    const outcome = await Promise.race([
      run.then(() => "resolved", (err: unknown) => (err instanceof Error ? err.name : "rejected")),
      new Promise<string>((resolve) => setTimeout(() => resolve("HUNG"), 150)),
    ]);
    expect(outcome).toBe("AbortError");
  });

  it("textured hollow box resize rebuild clears textureRebuildBusyRef without leaving body failed or undoing drawer on dashboard abort", async () => {
    const src = editorSource();
    const effectBody = sliceBetween(
      src,
      "/**\n   * A textured hollow body that has been resized:",
      "/**\n   * \"Fit the body to the neck\"",
    );
    const code = transpile(`let runEffect;\nconst useEffect = (fn) => { runEffect = fn; };\n${effectBody}\nreturn () => runEffect();`);

    const staleShape = { id: "box-1", surfaceTexture: { pattern: "knurl" }, stale: true };
    const shapesRef = { current: [staleShape] };
    const textureRebuildBusyRef = { current: false };
    const surfaceTextureAbortRef = { current: new AbortController() };
    const notices: string[] = [];
    let leftCalls = 0;
    let refusedDrawerCalls = 0;
    let round = 0;
    const timers: Array<() => void> = [];

    const run = new Function(
      "window", "historyViewState", "projectInteractionActive", "edgeModifier", "shellTool", "deleteFaceTool", "lidTool", "openGroups",
      "shellRebuildBusyRef", "textureRebuildBusyRef", "textureRebuildAbortRef", "geometryAbortRef", "combineAbortSignals",
      "shapes", "shapesRef", "bodyLocked", "madeToKeepOrNull", "texturedResizePlan", "bodyIsLeft", "rebuildLeftRef",
      "projectInfoRef", "historyJumpRef", "projectShapesFingerprint",
      "rehollowedShape", "surfaceTexturedAgain", "updatedSurfaceFillForRebuild", "displayShapeName", "canonicalizeShape",
      "hollowBoxHasFollowingParts", "partsOverlayKeepingBody", "withPartsRemade", "editorClosedRef",
      "drawerRefusal", "settleRefusedDrawer", "drawerRebuildEditorRef", "replaceRebuiltShape",
      "setNotice", "partsRemadeNote", "changedMeanwhile", "workerStopped", "t", "tPlural", "localizedError", "leaveBody",
      "setTextureRebuildRound", "shellRebuildRound", "textureRebuildRound", "surfaceTextureAbortRef", "isProgramLoadError", "localizedThrownError",
      code,
    )(
      { setTimeout: (fn: () => void) => { timers.push(fn); return timers.length; }, clearTimeout: () => undefined },
      null, false, null, null, null, null, [],
      { current: false }, textureRebuildBusyRef, { current: null }, { current: null }, combineAbortSignals,
      shapesRef.current, shapesRef, () => false, (_s: unknown, fn: () => unknown) => fn(),
      (s: typeof staleShape) => (s.stale ? { kind: "hollow", under: s, mustFit: true } : null), () => false, { current: new Map() },
      { current: { projectId: "p1" } }, { current: 0 }, (s: unknown) => JSON.stringify(s),
      async (under: typeof staleShape) => ({ ...under, stale: false }),
      async (_rebuilt: unknown, _stale: unknown, _shapes: unknown, signal?: AbortSignal) => {
        // Simulate going to Dashboard (editor stays mounted so editorClosedRef stays false, while surfaceTextureAbortRef aborts)
        surfaceTextureAbortRef.current.abort();
        if (signal?.aborted) throw Object.assign(new Error("The surface texture was cancelled"), { name: "AbortError" });
        return null;
      },
      () => ({ mode: "absent" }),
      () => "Box",
      (s: unknown) => s,
      () => false,
      () => undefined,
      async () => ({ shapes: shapesRef.current, remade: 0, failed: null, insert: null, insertFailed: null }),
      { current: false }, // editorClosedRef stays false on Dashboard bounce!
      () => null,
      () => { refusedDrawerCalls += 1; },
      { current: { rebuiltNote: () => "rebuilt" } },
      () => true,
      (msg: string) => { notices.push(msg); },
      (s: string) => s,
      (err: unknown) => /changed while/.test(err instanceof Error ? err.message : String(err)),
      () => false,
      (k: string) => k,
      (_n: number, k: string) => k,
      (m: string) => m,
      () => { leftCalls += 1; },
      (updater: (r: number) => number) => { round = updater(round); },
      0, round, surfaceTextureAbortRef, () => false, (e: unknown) => String(e),
    ) as () => void;

    run();
    expect(timers).toHaveLength(1);
    timers[0]();
    await new Promise((r) => setTimeout(r, 30));

    expect(textureRebuildBusyRef.current).toBe(false);
    expect(leftCalls).toBe(0);
    expect(refusedDrawerCalls).toBe(0);
    expect(notices).toEqual([]);
  });

  it("wraps wholeOnThePage with rejectOnAbort in makeSurfaceTexture, MCP texture_surface, hullSelected, and rebuildGroupFromParts", () => {
    const src = editorSource();

    const makeTexture = sliceBetween(src, "const makeSurfaceTexture = useCallback(", "const textureSelectedSurface = useCallback(");
    expect(makeTexture).toContain("rejectOnAbort(wholeOnThePage(");

    const mcpTexture = sliceBetween(src, 'if (command.action === "texture_surface")', 'if (command.action ===');
    expect(mcpTexture).toContain("rejectOnAbort(wholeOnThePage(");

    const hull = sliceBetween(src, "const hullSelected = useCallback(async () => {", "const blendShapes = useCallback(");
    expect(hull).toContain("rejectOnAbort(wholeOnThePage(");

    const rebuildGroup = sliceBetween(src, "const rebuildGroupFromParts = useCallback(", "rebuildStretchedGroupRef.current =");
    expect(rebuildGroup).toContain("rejectOnAbort(wholeOnThePage(() => buildIntersectionShapeFromSelection");
    expect(rebuildGroup).toContain("rejectOnAbort(wholeOnThePage(() => buildHullShapeFromSelection");
  });
});
