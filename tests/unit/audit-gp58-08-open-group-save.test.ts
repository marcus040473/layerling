// @vitest-environment jsdom
import path from "node:path";
import { pathToFileURL } from "node:url";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildGroupedShapeFromSelection,
  buildIntersectionShapeFromSelection,
  groupedShape,
  restoreGroupedChildren,
} from "@/lib/editorBooleans";
import {
  editorHistoryEntry,
  hydrateEditorHistoryState,
  projectShapesFingerprint,
} from "@/lib/editorHistory";
import { getManifoldRuntime, setManifoldAssetBase } from "@/lib/editorMeshCore";
import { exportLylProject, importLylProject } from "@/lib/lylProject";
import { notesAfterShapeChange, notesPinnedTo } from "@/lib/noteAnchoring";
import type { OpenGroupLevel } from "@/lib/openGroupParts";
import {
  closeOpenGroupsAsync,
  closeOpenGroupsSync,
  closedShapeCount,
  finalizeRebuiltGroup,
  historyForClosedOpenGroups,
  partsUntouchedForSave,
  tryRebuildGroupSync,
} from "@/lib/openGroupSave";
import { horizontalPlacementWorkplane } from "@/lib/placementWorkplane";
import { serverDesignParts } from "@/lib/serverDesignParts";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { EditorHistoryEntry, WorkplaneNote, WorkplaneShape } from "@/types/layerling";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

vi.mock("@/components/WorkplaneViewport", async (original) => ({
  ...(await original<object>()),
  WorkplaneViewport: () => null,
}));

const backupCaptures = vi.hoisted(() => ({
  added: [] as { kind: string; bytes: Uint8Array; projectId: string | null; projectName: string }[],
}));

vi.mock("@/lib/fileBackups", async (original) => ({
  ...(await original<object>()),
  addFileBackup: async (entry: { kind: string; bytes: Uint8Array; projectId: string | null; projectName: string }) => {
    backupCaptures.added.push(entry);
    return { kept: true, folder: "none" as const };
  },
}));

type Answer = { ok: boolean; error?: string; data?: Record<string, unknown> };
let root: Root | null = null;
let container: HTMLDivElement | null = null;
vi.setConfig({ testTimeout: 30_000 });

beforeAll(async () => {
  setManifoldAssetBase(pathToFileURL(path.resolve("node_modules/manifold-3d") + path.sep).href);
  await getManifoldRuntime();
  await import("@/components/LayerlingEditor");
}, 240_000);

beforeEach(() => {
  backupCaptures.added.length = 0;
  Element.prototype.scrollTo ??= () => {};
  window.matchMedia ??= ((media: string) => ({
    matches: false, media, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  })) as never;
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
});

afterEach(async () => {
  // Cleared before the unmount: a render still waiting must not reach a root that is going away.
  const mounted = root;
  root = null;
  await act(async () => mounted?.unmount());
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const box = (id: string, more: Partial<WorkplaneShape> = {}): WorkplaneShape =>
  canonicalizeShape({
    id,
    kind: "box",
    name: id,
    x: 0,
    z: 0,
    elevation: 0,
    width: 20,
    depth: 20,
    height: 16,
    size: 20,
    rotation: 0,
    color: "#cc8844",
    ...more,
  });

const cylinderHole = (id: string, more: Partial<WorkplaneShape> = {}): WorkplaneShape =>
  canonicalizeShape({
    id,
    kind: "cylinder",
    name: id,
    x: 0,
    z: 0,
    elevation: -2,
    width: 8,
    depth: 8,
    height: 20,
    size: 8,
    sides: 24,
    rotation: 0,
    color: "#b8c2cc",
    hole: true,
    ...more,
  });

const pause = (ms = 40) => act(async () => new Promise((done) => setTimeout(done, ms)));
async function until<T>(ready: () => T | Promise<T>, what: string): Promise<NonNullable<T>> {
  for (let turn = 0; turn < 250; turn += 1) {
    const value = await ready();
    if (value) return value as NonNullable<T>;
    await pause(30);
  }
  throw new Error(`${what} never became ready`);
}

function decodeBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

type SavedSnapshot = {
  projectId: string;
  shapes: WorkplaneShape[];
  history: EditorHistoryEntry[];
  historyIndex: number;
  immediate?: boolean;
};

async function openEditor(
  bodies: WorkplaneShape[],
  options: {
    echoToEditor?: boolean;
    serverFileName?: string | null;
    onSaveSharedProject?: (payload: { exportName: string; bytes: Uint8Array; thumbnailDataUrl: string }) => Promise<string>;
    onCreateProjectFromState?: (payload: { shapes: WorkplaneShape[]; history: EditorHistoryEntry[]; historyIndex: number }) => Promise<string>;
    onHome?: () => void;
    projectId?: string;
  } = {},
) {
  const { LayerlingEditor } = await import("@/components/LayerlingEditor");
  const queue: object[] = [];
  const answers = new Map<string, (answer: Answer) => void>();
  let wake = () => {};
  vi.stubGlobal("fetch", async (_url: string, init?: { body?: string; signal?: AbortSignal }) => {
    const asked = init?.body ? JSON.parse(init.body) : {};
    while (asked.type === "poll" && !queue.length) {
      await new Promise<void>((resolve, reject) => {
        wake = resolve;
        init?.signal?.addEventListener("abort", () => reject(new DOMException("closed", "AbortError")));
      });
    }
    if (asked.type === "result") answers.get(asked.result.commandId)?.(asked.result);
    return { ok: true, json: async () => (asked.type === "poll" ? { command: queue.shift() } : { ok: true }) };
  });

  const projectId = options.projectId ?? "p-gp58-08";
  const initial = bodies.map(canonicalizeShape);
  let revision = 1;
  let currentShapes = initial;
  let currentHistory = [editorHistoryEntry(initial, [], [], horizontalPlacementWorkplane())];
  let currentHistoryIndex = 0;
  const snapshots: SavedSnapshot[] = [];
  const serverParts = options.serverFileName ? serverDesignParts(projectId, null) : null;
  const leaveRef: { current: ((afterBlur?: boolean, stayOnly?: boolean) => string) | null } = { current: null };

  container = document.body.appendChild(document.createElement("div"));
  const ownRoot = createRoot(container);
  root = ownRoot;

  const renderProps = () => ({
    projectId,
    projectName: "OpenGroupSaveTest",
    projectRevision: revision,
    initialShapes: currentShapes,
    initialHistory: currentHistory,
    initialHistoryIndex: currentHistoryIndex,
    initialAttachments: [],
    initialAssets: [],
    serverFileName: options.serverFileName ?? null,
    serverParts,
    leaveRef,
    onHome: options.onHome ?? (() => {}),
    onSaveSharedProject: options.onSaveSharedProject,
    onCreateProjectFromState: options.onCreateProjectFromState,
    onProjectShapesChange: (snapshot: SavedSnapshot) => {
      revision += 1;
      snapshots.push(snapshot);
      if (options.echoToEditor) {
        currentShapes = snapshot.shapes;
        currentHistory = snapshot.history;
        currentHistoryIndex = snapshot.historyIndex;
        // Simulate page.tsx re-rendering LayerlingEditor on the next macrotask after the save callback.
        window.setTimeout(() => {
          if (root !== ownRoot) return;
          ownRoot.render(createElement(LayerlingEditor, renderProps() as never));
        }, 0);
      }
      return revision;
    },
  });

  await act(async () => root!.render(createElement(LayerlingEditor, renderProps() as never)));

  let count = 0;
  const run = async (action: string, params: object = {}) => {
    let answer!: Answer;
    await act(async () => {
      const id = `c${count += 1}`;
      const answered = new Promise<Answer>((resolve) => answers.set(id, resolve));
      queue.push({ id, action, params });
      wake();
      answer = await answered;
    });
    return answer;
  };
  const key = async (k: string, opts: { ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean } = {}) => {
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...opts }));
    });
  };
  return { run, key, snapshots, leaveRef, serverParts };
}

describe("GP58-08: openGroupSave core logic", () => {
  it("folds plain solid groups and bundles synchronously while keeping group identity and edits", () => {
    const plain = canonicalizeShape({
      ...groupedShape([box("a", { x: 0 }), box("b", { x: 30 })])!,
      id: "grp-plain",
      name: "My Frame",
      formulas: { width: "40 + 10" },
      listFolder: "Parts",
    });
    const parts = restoreGroupedChildren(plain);
    const level: OpenGroupLevel = {
      original: plain,
      childIds: parts.map((p) => p.id),
      openedIds: parts.map((p) => p.id),
      notes: [],
    };
    const editedParts = [canonicalizeShape({ ...parts[0]!, width: 35 }), parts[1]!];
    const closed = closeOpenGroupsSync(editedParts, [], [level]);
    expect(closed).not.toBeNull();
    expect(closed!.shapes).toHaveLength(1);
    const rebuilt = closed!.shapes[0]!;
    expect(rebuilt.id).toBe("grp-plain");
    expect(rebuilt.name).toBe("My Frame");
    expect(rebuilt.formulas).toEqual({ width: "40 + 10" });
    expect(rebuilt.listFolder).toBe("Parts");
    expect(rebuilt.groupedShapes).toHaveLength(2);
    expect(rebuilt.groupedShapes!.some((child) => Math.abs(child.width! - 35) < 1e-3)).toBe(true);

    // Bundle stays a bundle with edits.
    const bundle = canonicalizeShape({
      ...groupedShape([box("c", { x: 0, color: "#ff0000" }), box("d", { x: 25, color: "#00aa00" })])!,
      id: "bnd-1",
      name: "My Bundle",
      groupOperation: "bundle",
    });
    const bParts = restoreGroupedChildren(bundle);
    const bLevel: OpenGroupLevel = { original: bundle, childIds: bParts.map((p) => p.id), openedIds: bParts.map((p) => p.id), notes: [] };
    const bEdited = [canonicalizeShape({ ...bParts[0]!, height: 42 }), bParts[1]!];
    const bClosed = closeOpenGroupsSync(bEdited, [], [bLevel]);
    expect(bClosed!.shapes).toHaveLength(1);
    expect(bClosed!.shapes[0]!.id).toBe("bnd-1");
    expect(bClosed!.shapes[0]!.groupOperation).toBe("bundle");
    expect(bClosed!.shapes[0]!.groupedShapes!.some((child) => Math.abs(child.height - 42) < 1e-3)).toBe(true);
  });

  it("keeps untouched groups (including cut groups with edge treatments) verbatim synchronously", async () => {
    const cut = (await buildGroupedShapeFromSelection([box("host"), cylinderHole("hole")], 400_000)).group!;
    const withEdges = canonicalizeShape({
      ...cut,
      id: "cut-filleted",
      edgeTreatments: [{ id: "et-1", kind: "fillet", amount: 1.5, edgeIds: [1] }] as never,
    });
    const parts = restoreGroupedChildren(withEdges);
    expect(partsUntouchedForSave(withEdges, parts)).toBe(true);
    const synced = tryRebuildGroupSync(withEdges, parts, []);
    expect(synced).toBe(withEdges);
    expect(synced?.edgeTreatments).toHaveLength(1);
  });

  it("rebuilds edited cylinder-cut groups asynchronously, caches per level, and fails cleanly on invalid intersections", async () => {
    const cut = (await buildGroupedShapeFromSelection([box("host"), cylinderHole("hole", { x: 0 })], 400_000)).group!;
    const parts = restoreGroupedChildren(cut);
    const level: OpenGroupLevel = { original: cut, childIds: parts.map((p) => p.id), openedIds: parts.map((p) => p.id), notes: [] };
    const movedParts = parts.map((p) => (p.hole ? canonicalizeShape({ ...p, x: 5 }) : p));

    // Sync fast-path returns null because cylinder hole needs Manifold.
    const cache = new Map<string, WorkplaneShape>();
    expect(closeOpenGroupsSync(movedParts, [], [level], (k) => cache.get(k))).toBeNull();

    // Async rebuild succeeds with updated cut mesh & populates cache.
    const rebuildAsync = async (original: WorkplaneShape, p: WorkplaneShape[]) => {
      const built = await buildGroupedShapeFromSelection(p, 400_000);
      if (!built.group) return { group: null as null, failure: built.failureNotice ?? "failed" };
      return { group: finalizeRebuiltGroup(original, built.group, "group", p, false, []), mergeWarning: "" };
    };
    const asyncClosed = await closeOpenGroupsAsync(movedParts, [], [level], rebuildAsync, (k) => cache.get(k), (k, g) => cache.set(k, g));
    expect(asyncClosed.ok).toBe(true);
    if (!asyncClosed.ok) return;
    expect(asyncClosed.shapes).toHaveLength(1);
    const closedCut = asyncClosed.shapes[0]!;
    expect(closedCut.id).toBe(cut.id);
    expect(closedCut.importedMesh?.triangleCount).toBeGreaterThan(0);
    const restoredAfter = restoreGroupedChildren(closedCut);
    expect(restoredAfter.find((p) => p.hole)?.x).toBeCloseTo(5, 3);

    // Cache is now hot, so sync close hits it immediately!
    const syncAfterCache = closeOpenGroupsSync(movedParts, [], [level], (k) => cache.get(k));
    expect(syncAfterCache?.shapes[0]?.id).toBe(cut.id);

    // Invalid intersection (pulled apart so solids do not overlap) returns ok: false instead of loose parts.
    const inter = canonicalizeShape({
      ...(await buildIntersectionShapeFromSelection([box("i1", { x: 0 }), box("i2", { x: 10 })], 400_000)).group!,
      groupOperation: "intersection",
    });
    const iParts = restoreGroupedChildren(inter);
    const iLevel: OpenGroupLevel = { original: inter, childIds: iParts.map((p) => p.id), openedIds: iParts.map((p) => p.id), notes: [] };
    const apart = [iParts[0]!, canonicalizeShape({ ...iParts[1]!, x: 200 })];
    const interRebuild = async (original: WorkplaneShape, p: WorkplaneShape[]) => {
      const built = await buildIntersectionShapeFromSelection(p, 400_000);
      if (!built.group) return { group: null as null, failure: built.failureNotice ?? "no overlap" };
      return { group: finalizeRebuiltGroup(original, built.group, "intersection", p, false, []), mergeWarning: "" };
    };
    const failed = await closeOpenGroupsAsync(apart, [], [iLevel], interRebuild);
    expect(failed.ok).toBe(false);
  });

  it("folds nested open groups, re-anchors notes, collapses 1-part groups, and produces clean reloadable history", async () => {
    const inner = canonicalizeShape({ ...groupedShape([box("a", { x: 0 }), box("b", { x: 25 })])!, id: "inner-grp", name: "Inner" });
    const outer = canonicalizeShape({ ...groupedShape([inner, box("c", { x: 60 })])!, id: "outer-grp", name: "Outer" });
    const initialNote: WorkplaneNote = {
      id: "note-1",
      text: "On outer",
      x: 0,
      y: 16,
      z: 0,
      anchor: { shapeId: outer.id, normalized: { x: 0, y: 1, z: 0 } },
    };

    const outerParts = restoreGroupedChildren(outer);
    const outerLevel: OpenGroupLevel = {
      original: outer,
      childIds: outerParts.map((p) => p.id),
      openedIds: outerParts.map((p) => p.id),
      notes: notesPinnedTo([initialNote], outer),
    };
    const notesAfterOuter = notesAfterShapeChange([initialNote], [outer], outerParts, new Set([outer.id]), true);
    const innerLive = outerParts.find((p) => p.groupedShapes?.length)!;
    const innerParts = restoreGroupedChildren(innerLive);
    const innerLevel: OpenGroupLevel = {
      original: innerLive,
      childIds: innerParts.map((p) => p.id),
      openedIds: innerParts.map((p) => p.id),
      notes: notesPinnedTo(notesAfterOuter, innerLive),
    };
    const liveShapes = [...outerParts.filter((p) => p.id !== innerLive.id), ...innerParts];
    const liveNotes = notesAfterShapeChange(notesAfterOuter, outerParts, liveShapes, new Set([outer.id, innerLive.id]), true);
    const editedLive = liveShapes.map((p) => (p.id === innerParts[0]!.id ? canonicalizeShape({ ...p, width: 33 }) : p));

    expect(closedShapeCount(editedLive, [outerLevel, innerLevel])).toBe(1);

    const closed = closeOpenGroupsSync(editedLive, liveNotes, [outerLevel, innerLevel]);
    expect(closed).not.toBeNull();
    expect(closed!.shapes).toHaveLength(1);
    expect(closed!.shapes[0]!.id).toBe("outer-grp");
    const closedInner = closed!.shapes[0]!.groupedShapes!.find((p) => p.groupedShapes?.length);
    expect(closedInner).toBeTruthy();
    expect(closedInner!.groupedShapes!.some((p) => Math.abs(p.width! - 33) < 1e-3)).toBe(true);
    expect(closed!.notes[0]?.anchor?.shapeId).toBe("outer-grp");

    // History folding + .lyl export/import roundtrip keeps undo clean with zero loose-part entries.
    const wp = horizontalPlacementWorkplane();
    const step0 = editorHistoryEntry([outer], [], [initialNote], wp);
    const step1 = editorHistoryEntry(outerParts, [], notesAfterOuter, wp);
    const step2 = editorHistoryEntry(liveShapes, [], liveNotes, wp);
    const step3 = editorHistoryEntry(editedLive, [], liveNotes, wp);
    const openCounts = new Map<string, number>([
      [step1.fingerprint, 1],
      [step2.fingerprint, 2],
      [step3.fingerprint, 2],
    ]);
    const folded = historyForClosedOpenGroups(
      [step0, step1, step2, step3],
      3,
      (entry) => openCounts.get(entry.fingerprint) ?? 0,
      closed!.shapes,
      closed!.notes,
      [outer.id],
      wp,
      "unlimited",
      12345,
    );
    expect(folded.entries).toHaveLength(2);
    expect(folded.index).toBe(1);
    expect(folded.entries[0]!.shapes).toHaveLength(1);
    expect(folded.entries[1]!.shapes).toHaveLength(1);

    const bytes = await exportLylProject({
      projectId: "nested-hist",
      projectName: "Nested",
      createdAt: 1000,
      modifiedAt: 2000,
      shapes: closed!.shapes,
      notes: closed!.notes,
      history: folded.entries,
      historyIndex: folded.index,
      assets: [],
      compressionLevel: 1,
    });
    const reopened = await importLylProject(bytes);
    const hydrated = hydrateEditorHistoryState(reopened.shapes, reopened.history, reopened.historyIndex, "unlimited", reopened.notes);
    expect(reopened.shapes).toHaveLength(1);
    expect(reopened.shapes[0]!.id).toBe("outer-grp");
    expect(hydrated.entries).toHaveLength(2);
    expect(hydrated.index).toBe(1);

    // Deleting 1 of 2 parts inside inner collapses inner cleanly and rebuilds outer with 2 parts.
    const oneLeft = liveShapes.filter((p) => p.id !== innerParts[1]!.id);
    expect(closedShapeCount(oneLeft, [outerLevel, innerLevel])).toBe(1);
    const collapsed = closeOpenGroupsSync(oneLeft, liveNotes, [outerLevel, innerLevel]);
    expect(collapsed!.shapes).toHaveLength(1);
    expect(collapsed!.shapes[0]!.id).toBe("outer-grp");
    expect(collapsed!.shapes[0]!.groupedShapes).toHaveLength(2);
  });
});

describe("GP58-08: LayerlingEditor save channels while group(s) are open", () => {
  it("autosaves closed group with edits, survives page echo without closing the live open group, and keeps history intact", async () => {
    const editor = await openEditor([box("b1", { x: 0 }), box("b2", { x: 30 })], { echoToEditor: true });
    const grp = await editor.run("group_objects", { ids: ["b1", "b2"] });
    expect(grp.ok).toBe(true);
    const gid = (grp.data!.object as { id: string }).id;

    const opened = await editor.run("open_group", { id: gid });
    expect(opened.ok).toBe(true);
    const [p1] = opened.data!.partIds as string[];

    const snapBeforeEdit = editor.snapshots.length;
    const resized = await editor.run("update_object", { id: p1, width: 44 });
    expect(resized.ok).toBe(true);

    // Wait for debounced autosave (120 ms) + echo back into editor.
    const saved = await until(
      () => editor.snapshots.slice(snapBeforeEdit).find((s) => s.shapes.length === 1 && s.shapes[0]?.id === gid && s.shapes[0]?.groupedShapes?.some((c) => Math.abs((c.width ?? 0) - 44) < 1e-3)),
      "autosaved closed group with edit",
    );
    expect(saved.shapes).toHaveLength(1);
    expect(saved.shapes[0]!.id).toBe(gid);
    expect(saved.history[saved.historyIndex]!.shapes).toHaveLength(1);
    expect(saved.history[saved.historyIndex]!.shapes[0]!.id).toBe(gid);

    // Give echo timeout/effect time to run, then verify the live open group on screen is STILL open and undisturbed!
    await pause(80);
    const liveScene = (await editor.run("get_scene", { includeRawShapes: true })).data as {
      shapes: { id: string }[];
      rawShapes: WorkplaneShape[];
      openGroup: { groupId: string; partIds: string[] } | null;
    };
    expect(liveScene.openGroup?.groupId).toBe(gid);
    expect(liveScene.shapes).toHaveLength(2);
    expect(liveScene.rawShapes.find((s) => s.id === p1)?.width).toBeCloseTo(44, 3);
  });

  it("saves nested open groups via MCP save_project and Ctrl+S download without closing the live session", async () => {
    const editor = await openEditor([box("b1", { x: 0 }), box("b2", { x: 25 }), box("b3", { x: 60 })], { echoToEditor: true });
    const innerId = ((await editor.run("group_objects", { ids: ["b1", "b2"] })).data!.object as { id: string }).id;
    const outerId = ((await editor.run("group_objects", { ids: [innerId, "b3"] })).data!.object as { id: string }).id;

    const openOuter = await editor.run("open_group", { id: outerId });
    expect(openOuter.ok).toBe(true);
    const outerPartIds = openOuter.data!.partIds as string[];
    const sceneAfterOuter = (await editor.run("get_scene")).data as { shapes: { id: string; groupedCount: number }[] };
    const liveInnerId = sceneAfterOuter.shapes.find((s) => outerPartIds.includes(s.id) && s.groupedCount > 0)!.id;

    const openInner = await editor.run("open_group", { id: liveInnerId });
    expect(openInner.ok).toBe(true);
    const [p1] = openInner.data!.partIds as string[];
    expect((await editor.run("update_object", { id: p1, height: 39 })).ok).toBe(true);

    // 1. MCP bridge save_project
    const mcpSaved = await editor.run("save_project");
    expect(mcpSaved.ok).toBe(true);
    expect(mcpSaved.data!.objects).toBe(1);
    const mcpDesign = await importLylProject(decodeBase64(mcpSaved.data!.base64 as string));
    expect(mcpDesign.shapes).toHaveLength(1);
    expect(mcpDesign.shapes[0]!.id).toBe(outerId);
    const nestedInFile = mcpDesign.shapes[0]!.groupedShapes!.find((c) => c.groupedShapes?.length);
    expect(nestedInFile).toBeTruthy();
    expect(nestedInFile!.groupedShapes!.some((c) => Math.abs(c.height - 39) < 1e-3)).toBe(true);

    // 2. Ctrl+S (file download fallback in jsdom)
    const downloadedBlobs: Blob[] = [];
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = ((blob: Blob) => {
      downloadedBlobs.push(blob);
      return "blob:gp58-08";
    }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL;
    try {
      await editor.key("s", { ctrlKey: true });
      const blob = await until(() => downloadedBlobs.at(-1), "Ctrl+S download blob");
      const ctrlSDesign = await importLylProject(new Uint8Array(await blob.arrayBuffer()));
      expect(ctrlSDesign.shapes).toHaveLength(1);
      expect(ctrlSDesign.shapes[0]!.id).toBe(outerId);
      const ctrlSNested = ctrlSDesign.shapes[0]!.groupedShapes!.find((c) => c.groupedShapes?.length);
      expect(ctrlSNested!.groupedShapes!.some((c) => Math.abs(c.height - 39) < 1e-3)).toBe(true);
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }

    // Both open group levels are STILL active on screen!
    const sceneAfter = (await editor.run("get_scene")).data as { openGroups: { groupId: string }[] };
    expect(sceneAfter.openGroups.map((g) => g.groupId)).toEqual([outerId, liveInnerId]);
  });

  it("rebuilds and persists an edited cylinder-hole cut group across autosave, server save, leaveEditor, and history view", async () => {
    const serverUploads: Uint8Array[] = [];
    (window as unknown as { layerlingCaptureCanvasAsync?: () => Promise<string> }).layerlingCaptureCanvasAsync = async () =>
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=";
    let leftHome = false;
    const editor = await openEditor([box("host", { x: 0 }), cylinderHole("hole", { x: 0 })], {
      echoToEditor: true,
      serverFileName: "CutPart.lyl",
      onSaveSharedProject: async ({ bytes }) => {
        serverUploads.push(bytes);
        return "Saved to server";
      },
      onHome: () => {
        leftHome = true;
      },
    });
    const grp = await editor.run("group_objects", { ids: ["host", "hole"] });
    expect(grp.ok).toBe(true);
    const gid = (grp.data!.object as { id: string }).id;

    const opened = await editor.run("open_group", { id: gid });
    expect(opened.ok).toBe(true);
    const holePartId = (opened.data!.partIds as string[]).find((id) => id.includes("hole")) ?? (opened.data!.partIds as string[])[1]!;

    const snapBefore = editor.snapshots.length;
    expect((await editor.run("update_object", { id: holePartId, x: 4 })).ok).toBe(true);

    // Autosave must NEVER emit loose unpacked parts; it emits the rebuilt cut group once Manifold finishes.
    const cutSaved = await until(
      () => editor.snapshots.slice(snapBefore).find((s) => s.shapes.length === 1 && s.shapes[0]?.id === gid && s.shapes[0]?.importedMesh?.triangleCount),
      "async cut group autosaved",
    );
    expect(editor.snapshots.slice(snapBefore).every((s) => s.shapes.length === 1 && s.shapes[0]?.id === gid)).toBe(true);
    expect(restoreGroupedChildren(cutSaved.shapes[0]!).find((p) => p.hole)?.x).toBeCloseTo(4, 3);

    // History view at step 0 saves original 2 raw pre-group shapes, NOT mangled by live openGroups;
    // History view at the live open-group edit step saves the closed cut group!
    expect((await editor.run("set_history_view", { open: true, index: 0 })).ok).toBe(true);
    const hv0 = await editor.run("save_project");
    expect(hv0.ok).toBe(true);
    const hv0Design = await importLylProject(decodeBase64(hv0.data!.base64 as string));
    expect(hv0Design.shapes).toHaveLength(2);
    // Clamping to a high index selects the newest step (the open-group edit step) in History view.
    const hvTip = await editor.run("set_history_view", { open: true, index: 999 });
    expect(hvTip.ok).toBe(true);
    expect((hvTip.data!.index as number)).toBeGreaterThan(0);
    const hvOpen = await editor.run("save_project");
    expect(hvOpen.ok).toBe(true);
    const hvOpenDesign = await importLylProject(decodeBase64(hvOpen.data!.base64 as string));
    expect(hvOpenDesign.shapes).toHaveLength(1);
    expect(hvOpenDesign.shapes[0]!.id).toBe(gid);
    expect(restoreGroupedChildren(hvOpenDesign.shapes[0]!).find((p) => p.hole)?.x).toBeCloseTo(4, 3);
    expect((await editor.run("set_history_view", { open: false })).ok).toBe(true);

    // Trigger pagehide / save-now -> flushes server save with the closed cut group.
    await act(async () => {
      window.dispatchEvent(new Event("layerling:save-now"));
    });
    const uploaded = await until(() => serverUploads.at(-1), "server save upload");
    const serverDesign = await importLylProject(uploaded.slice());
    expect(serverDesign.shapes).toHaveLength(1);
    expect(serverDesign.shapes[0]!.id).toBe(gid);
    expect(serverDesign.shapes[0]!.importedMesh?.triangleCount).toBeGreaterThan(0);
    expect(restoreGroupedChildren(serverDesign.shapes[0]!).find((p) => p.hole)?.x).toBeCloseTo(4, 3);

    // Live open group is still open! Now trigger leaveEditor (Home / Back).
    const sceneStillOpen = (await editor.run("get_scene")).data as { openGroup: { groupId: string } | null };
    expect(sceneStillOpen.openGroup?.groupId).toBe(gid);
    await act(async () => {
      editor.leaveRef.current?.();
    });
    await until(() => leftHome, "leaveEditor completes");
    expect(editor.snapshots.at(-1)!.shapes).toHaveLength(1);
    expect(editor.snapshots.at(-1)!.shapes[0]!.id).toBe(gid);
  });

  it("refuses explicit save_project and avoids persisting loose parts when an open cut group temporarily consumes the whole solid", async () => {
    const editor = await openEditor([box("host", { x: 0, width: 20, depth: 20, height: 16 }), cylinderHole("hole", { x: 0, width: 6, depth: 6 })], {
      echoToEditor: true,
    });
    const grp = await editor.run("group_objects", { ids: ["host", "hole"] });
    const gid = (grp.data!.object as { id: string }).id;
    const opened = await editor.run("open_group", { id: gid });
    const holePartId = (opened.data!.partIds as string[]).find((id) => id.includes("hole")) ?? (opened.data!.partIds as string[])[1]!;

    // Make hole huge so it consumes 100% of host.
    const beforeInvalid = editor.snapshots.length;
    expect((await editor.run("update_object", { id: holePartId, width: 60, depth: 60, height: 40 })).ok).toBe(true);
    await pause(250);
    // Autosave must NOT have emitted unpacked loose parts!
    expect(editor.snapshots.slice(beforeInvalid).every((s) => s.shapes.length === 1 && s.shapes[0]?.id === gid)).toBe(true);

    // Explicit MCP save_project must refuse instead of writing broken/unpacked shapes.
    const failedSave = await editor.run("save_project");
    expect(failedSave.ok).toBe(false);

    // Shrink hole back to valid size -> save succeeds with closed cut group!
    expect((await editor.run("update_object", { id: holePartId, width: 10, depth: 10, height: 20 })).ok).toBe(true);
    const recovered = await editor.run("save_project");
    expect(recovered.ok).toBe(true);
    const recoveredDesign = await importLylProject(decodeBase64(recovered.data!.base64 as string));
    expect(recoveredDesign.shapes).toHaveLength(1);
    expect(recoveredDesign.shapes[0]!.id).toBe(gid);
    expect(recoveredDesign.shapes[0]!.importedMesh?.triangleCount).toBeGreaterThan(0);
    expect(projectShapesFingerprint(recoveredDesign.shapes)).not.toBe("");
  });

  it("delivers the closed edited group to a second tab via saved .lyl while keeping Tab A's open group alive, and adds no duplicate step for an untouched open group", async () => {
    const editor = await openEditor([box("b1", { x: 0 }), box("b2", { x: 30 })], { echoToEditor: true });
    const grp = await editor.run("group_objects", { ids: ["b1", "b2"] });
    const gid = (grp.data!.object as { id: string }).id;
    const savedGrouped = await until(
      () => editor.snapshots.find((s) => s.shapes.length === 1 && s.shapes[0]?.id === gid),
      "initial grouped autosave",
    );
    const preOpenHistoryLen = savedGrouped.history.length;

    // Open group WITHOUT editing anything: saved snapshot keeps exact pre-open group & history length (no extra step).
    const beforeOpenCount = editor.snapshots.length;
    const opened = await editor.run("open_group", { id: gid });
    const [p1] = opened.data!.partIds as string[];
    const savedUntouched = await until(
      () => editor.snapshots.slice(beforeOpenCount).at(-1),
      "untouched open-group autosave",
    );
    expect(savedUntouched.shapes).toHaveLength(1);
    expect(savedUntouched.shapes[0]!.id).toBe(gid);
    expect(savedUntouched.history).toHaveLength(preOpenHistoryLen);

    // Now edit inside Tab A's open group and export as IndexedDB/second-tab .lyl package.
    const beforeEditCount = editor.snapshots.length;
    expect((await editor.run("update_object", { id: p1, depth: 37 })).ok).toBe(true);
    const tabASaved = await until(
      () => editor.snapshots.slice(beforeEditCount).find((s) => s.shapes[0]?.groupedShapes?.some((c) => Math.abs((c.depth ?? 0) - 37) < 1e-3)),
      "Tab A edited open-group autosave",
    );

    // Pack & unpack as IndexedDB stores it for Tab B (backup / second tab / reload).
    const lylBytes = await exportLylProject({
      projectId: "p-gp58-08",
      projectName: "OpenGroupSaveTest",
      createdAt: 1000,
      modifiedAt: 2000,
      shapes: tabASaved.shapes,
      notes: [],
      history: tabASaved.history,
      historyIndex: tabASaved.historyIndex,
      assets: [],
      compressionLevel: 1,
    });
    const tabBLoaded = await importLylProject(lylBytes);
    expect(tabBLoaded.shapes).toHaveLength(1);
    expect(tabBLoaded.shapes[0]!.id).toBe(gid);
    expect(tabBLoaded.shapes[0]!.groupedShapes!.some((c) => Math.abs((c.depth ?? 0) - 37) < 1e-3)).toBe(true);
    const tabBHistory = hydrateEditorHistoryState(tabBLoaded.shapes, tabBLoaded.history, tabBLoaded.historyIndex);
    // Step 0 = initial 2 boxes, step 1 = grouped before edit, step 2 = grouped with depth=37 (zero loose-part steps!).
    expect(tabBHistory.entries).toHaveLength(preOpenHistoryLen + 1);
    expect(tabBHistory.entries[tabBHistory.index - 1]!.shapes).toHaveLength(1);
    expect(tabBHistory.entries[tabBHistory.index]!.shapes).toHaveLength(1);

    // Tab A still has its live open group open and undisturbed!
    await pause(60);
    const tabAScene = (await editor.run("get_scene")).data as { openGroup: { groupId: string } | null };
    expect(tabAScene.openGroup?.groupId).toBe(gid);
  });

  it("writes closed edited groups into automatic backup snapshots, conflict rescue (serverParts.holds), and History View copies", async () => {
    const snapshotTicks: Array<() => void> = [];
    const origSetInterval = window.setInterval.bind(window);
    vi.spyOn(window, "setInterval").mockImplementation(((fn: TimerHandler, delay?: number, ...args: unknown[]) => {
      if (delay === 30_000 && typeof fn === "function") {
        snapshotTicks.push(fn as () => void);
      }
      return origSetInterval(fn, delay, ...args);
    }) as typeof window.setInterval);
    (window as unknown as { layerlingCaptureCanvasAsync?: () => Promise<string> }).layerlingCaptureCanvasAsync = async () =>
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=";

    const createdCopies: Array<{ shapes: WorkplaneShape[]; history: EditorHistoryEntry[]; historyIndex: number }> = [];
    const editor = await openEditor([box("b1", { x: 0 }), box("b2", { x: 30 })], {
      echoToEditor: true,
      serverFileName: "BackupTest.lyl",
      onCreateProjectFromState: async (payload) => {
        createdCopies.push(payload);
        return "Copied";
      },
    });
    const grp = await editor.run("group_objects", { ids: ["b1", "b2"] });
    const gid = (grp.data!.object as { id: string }).id;
    const opened = await editor.run("open_group", { id: gid });
    const [p1] = opened.data!.partIds as string[];
    expect((await editor.run("update_object", { id: p1, width: 47 })).ok).toBe(true);

    // 1. Conflict rescue (`serverParts.holds` / `heldDesignState`) exposes the closed group with edits.
    const held = editor.serverParts?.holds?.();
    expect(held?.shapes).toHaveLength(1);
    expect(held?.shapes[0]?.id).toBe(gid);
    expect(held?.shapes[0]?.groupedShapes?.some((c) => Math.abs((c.width ?? 0) - 47) < 1e-3)).toBe(true);

    // 2. Automatic backup snapshot (`takeSnapshotRef` -> `addFileBackup`) stores a closed-group .lyl with clean history.
    const baseNow = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => baseNow + 15 * 60_000);
    expect(snapshotTicks.length).toBeGreaterThan(0);
    await act(async () => {
      snapshotTicks.at(-1)!();
    });
    const backup = await until(() => backupCaptures.added.at(-1), "automatic backup snapshot");
    expect(backup.kind).toBe("snapshot");
    const backupDesign = await importLylProject(backup.bytes.slice());
    expect(backupDesign.shapes).toHaveLength(1);
    expect(backupDesign.shapes[0]!.id).toBe(gid);
    expect(backupDesign.shapes[0]!.groupedShapes!.some((c) => Math.abs((c.width ?? 0) - 47) < 1e-3)).toBe(true);
    expect(backupDesign.history[backupDesign.historyIndex]!.shapes).toHaveLength(1);

    // 3. History View "Create design from this state" at the open-group step creates a closed-group copy.
    expect((await editor.run("set_history_view", { open: true, index: 999 })).ok).toBe(true);
    const copyButton = await until(
      () => [...document.querySelectorAll<HTMLButtonElement>("button.primary")].find((b) => !b.disabled && b.closest("aside")),
      "History View create design button",
    );
    await act(async () => {
      copyButton.click();
    });
    const copied = await until(() => createdCopies.at(-1), "History View copied project");
    expect(copied.shapes).toHaveLength(1);
    expect(copied.shapes[0]!.id).toBe(gid);
    expect(copied.shapes[0]!.groupedShapes!.some((c) => Math.abs((c.width ?? 0) - 47) < 1e-3)).toBe(true);
    expect(copied.history[copied.historyIndex]!.shapes).toHaveLength(1);
  });
});
