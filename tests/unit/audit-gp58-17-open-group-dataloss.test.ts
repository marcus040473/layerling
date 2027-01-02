// @vitest-environment jsdom
import path from "node:path";
import { pathToFileURL } from "node:url";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildGroupedShapeFromSelection,
  groupedShape,
  restoreGroupedChildren,
} from "@/lib/editorBooleans";
import {
  editorHistoryEntry,
  hydrateEditorHistoryState,
  projectShapesFingerprint,
} from "@/lib/editorHistory";
import { getManifoldRuntime, setManifoldAssetBase } from "@/lib/editorMeshCore";
import { importLylProject } from "@/lib/lylProject";
import type { OpenGroupLevel } from "@/lib/openGroupParts";
import {
  closeOpenGroupsSync,
  closeOpenGroupsWithFallbackSync,
  openGroupPartsTriangleCount,
  openGroupWorkKey,
  partsUntouchedForSave,
  shapeTriangleCount,
} from "@/lib/openGroupSave";
import { horizontalPlacementWorkplane } from "@/lib/placementWorkplane";
import { designPartsOf, serverDesignParts, type HeldDesignState } from "@/lib/serverDesignParts";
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
let echoTimers: number[] = [];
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
  (window as unknown as { layerlingCaptureCanvasAsync?: () => Promise<string> }).layerlingCaptureCanvasAsync = async () =>
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=";
});

afterEach(async () => {
  echoTimers.forEach((timer) => window.clearTimeout(timer));
  echoTimers = [];
  const toUnmount = root;
  root = null;
  await act(async () => toUnmount?.unmount());
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const box = (id: string, more: Partial<WorkplaneShape> = {}): WorkplaneShape =>
  canonicalizeShape({
    id, kind: "box", name: id, x: 0, z: 0, elevation: 0, width: 20, depth: 20, height: 16, size: 20, rotation: 0, color: "#cc8844",
    ...more,
  });

const cylHole = (id: string, more: Partial<WorkplaneShape> = {}): WorkplaneShape =>
  canonicalizeShape({
    id, kind: "cylinder", name: id, x: 0, z: 0, elevation: -2, width: 8, depth: 8, height: 20, size: 8, sides: 24, rotation: 0, color: "#b8c2cc", hole: true,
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
    onKeepOwnVersion?: (own: HeldDesignState) => void;
    onHome?: () => void;
    projectId?: string;
    initServerOpened?: boolean;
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

  const projectId = options.projectId ?? "p-gp58-17";
  const initial = bodies.map(canonicalizeShape);
  let revision = 1;
  let currentShapes = initial;
  let currentHistory = [editorHistoryEntry(initial, [], [], horizontalPlacementWorkplane())];
  let currentHistoryIndex = 0;
  const snapshots: SavedSnapshot[] = [];
  const serverParts = options.serverFileName ? serverDesignParts(projectId, null) : null;
  if (serverParts && options.initServerOpened) {
    serverParts.opened(
      designPartsOf({ history: currentHistory, historyIndex: 0, attachments: [] }),
      { revision: "rev-1", bodies: projectShapesFingerprint(initial), storedAt: 1, copyBodies: projectShapesFingerprint(initial) },
    );
  }
  const leaveRef: { current: ((afterBlur?: boolean, stayOnly?: boolean) => string) | null } = { current: null };

  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);

  const renderProps = () => ({
    projectId,
    projectName: "GP58_17_Test",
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
    onKeepOwnVersion: options.onKeepOwnVersion,
    onSaveSharedProject: options.onSaveSharedProject,
    onProjectShapesChange: (snapshot: SavedSnapshot) => {
      revision += 1;
      snapshots.push(snapshot);
      if (options.echoToEditor) {
        currentShapes = snapshot.shapes;
        currentHistory = snapshot.history;
        currentHistoryIndex = snapshot.historyIndex;
        const timer = window.setTimeout(() => {
          if (!root) return;
          root.render(createElement(LayerlingEditor, renderProps() as never));
        }, 0);
        echoTimers.push(timer);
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
  const renderServerArrival = async (shapes: WorkplaneShape[], notes: WorkplaneNote[], rev: string) => {
    const hist = [editorHistoryEntry(shapes, [], notes, horizontalPlacementWorkplane())];
    serverParts?.came(
      { shapes, history: hist, historyIndex: 0, attachments: [], assets: [] },
      { revision: rev, bodies: projectShapesFingerprint(shapes), storedAt: revision + 1, copyBodies: projectShapesFingerprint(shapes), shownHistory: hist },
    );
    revision += 1;
    currentShapes = shapes;
    currentHistory = hist;
    currentHistoryIndex = 0;
    await act(async () => root!.render(createElement(LayerlingEditor, renderProps() as never)));
  };
  return { run, snapshots, leaveRef, serverParts, renderServerArrival };
}

describe("Audit gp58-17: open-group save data-loss, equivalence, performance, and sync regressions", () => {
  it("preserves outside edits, new shapes, notes, and last valid closed group across autosave, pagehide, server save, backup snapshot, conflict rescue, and leaveEditor even while the open group is invalid", async () => {
    const serverUploads: Uint8Array[] = [];
    let leftHome = false;
    const snapshotTicks: Array<() => void> = [];
    const origSetInterval = window.setInterval.bind(window);
    vi.spyOn(window, "setInterval").mockImplementation(((fn: TimerHandler, delay?: number, ...args: unknown[]) => {
      if (delay === 30_000 && typeof fn === "function") snapshotTicks.push(fn as () => void);
      return origSetInterval(fn, delay, ...args);
    }) as typeof window.setInterval);

    const editor = await openEditor(
      [box("host", { x: 0 }), cylHole("hole", { x: 0 }), box("outside", { x: 60, width: 15 })],
      {
        echoToEditor: true,
        serverFileName: "InvalidOutside.lyl",
        onSaveSharedProject: async ({ bytes }) => {
          serverUploads.push(bytes.slice());
          return "Saved";
        },
        onHome: () => { leftHome = true; },
      },
    );

    const grp = await editor.run("group_objects", { ids: ["host", "hole"] });
    expect(grp.ok).toBe(true);
    const gid = (grp.data!.object as { id: string }).id;
    await until(() => editor.snapshots.find((s) => s.shapes.some((sh) => sh.id === gid)), "grouped autosave");

    const opened = await editor.run("open_group", { id: gid });
    const holeId = (opened.data!.partIds as string[]).find((id) => id.includes("hole")) ?? (opened.data!.partIds as string[])[1]!;

    // First make a VALID inside edit (hole -> x=4) so lastValidOpenGroupRef captures hole at x=4.
    expect((await editor.run("update_object", { id: holeId, x: 4 })).ok).toBe(true);
    await until(
      () => editor.snapshots.find((s) => {
        const g = s.shapes.find((sh) => sh.id === gid);
        return Boolean(g?.importedMesh?.triangleCount && Math.abs((restoreGroupedChildren(g).find((p) => p.hole)?.x ?? 0) - 4) < 1e-2);
      }),
      "valid x=4 autosave",
    );

    // Now make the hole huge so the open cut group becomes temporarily INVALID (consumes 100% of host).
    expect((await editor.run("update_object", { id: holeId, width: 60, depth: 60, height: 40 })).ok).toBe(true);
    await pause(250);

    // Do extensive work OUTSIDE the open group while it stays invalid.
    const snapBeforeOutside = editor.snapshots.length;
    expect((await editor.run("update_object", { id: "outside", x: 111, width: 55 })).ok).toBe(true);
    expect((await editor.run("create_shape", { kind: "box", name: "NewOutsidePart", x: -70, width: 33 })).ok).toBe(true);
    expect((await editor.run("add_note", { text: "Keep this outside note", at: { x: 10, z: 10, elevation: 0 } })).ok).toBe(true);

    // 1. Autosave MUST persist the last valid closed group (hole at x=4!) + all outside edits & notes, never loose parts.
    const outsideSaved = await until(
      () => editor.snapshots.slice(snapBeforeOutside).find((s) =>
        s.shapes.some((sh) => sh.id === gid)
        && !s.shapes.some((sh) => sh.id === holeId)
        && s.shapes.some((sh) => sh.id === "outside" && Math.abs((sh.width ?? 0) - 55) < 1e-3)
        && s.shapes.some((sh) => sh.name === "NewOutsidePart")
        && (s.history[s.historyIndex]?.notes ?? []).some((n) => n.text.includes("Keep this outside note")),
      ),
      "autosave of outside edits while open group is invalid",
    );
    const savedGroup = outsideSaved.shapes.find((sh) => sh.id === gid)!;
    expect(savedGroup.importedMesh?.triangleCount).toBeGreaterThan(0);
    expect(restoreGroupedChildren(savedGroup).find((p) => p.hole)?.x).toBeCloseTo(4, 2);
    const hydrated = hydrateEditorHistoryState(
      outsideSaved.shapes,
      outsideSaved.history,
      outsideSaved.historyIndex,
      "unlimited",
      outsideSaved.history[outsideSaved.historyIndex]?.notes ?? [],
    );
    expect(hydrated.entries[hydrated.index]!.shapes.every((sh) => sh.id !== holeId)).toBe(true);

    // 2. Conflict rescue (`serverParts.holds()`) MUST expose closed lastValid group + outside edits, never loose parts.
    const held = editor.serverParts?.holds?.();
    expect(held?.shapes.some((sh) => sh.id === gid)).toBe(true);
    expect(held?.shapes.some((sh) => sh.id === holeId)).toBe(false);
    expect(held?.shapes.some((sh) => sh.name === "NewOutsidePart")).toBe(true);

    // 3. Explicit MCP save_project STILL refuses while the open cut group is invalid.
    const explicitSave = await editor.run("save_project");
    expect(explicitSave.ok).toBe(false);

    // 4. Automatic backup snapshot MUST still write lastValid + outside edits.
    const baseNow = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => baseNow + 15 * 60_000);
    await act(async () => { snapshotTicks.at(-1)?.(); });
    const backup = await until(() => backupCaptures.added.at(-1), "backup snapshot while invalid");
    const backupDesign = await importLylProject(backup.bytes.slice());
    expect(backupDesign.shapes.some((sh) => sh.id === gid)).toBe(true);
    expect(backupDesign.shapes.some((sh) => sh.name === "NewOutsidePart")).toBe(true);
    expect(backupDesign.notes.some((n) => n.text.includes("Keep this outside note"))).toBe(true);

    // 5. Server save via save-now MUST upload lastValid + outside edits.
    const serverBefore = serverUploads.length;
    await act(async () => { window.dispatchEvent(new Event("layerling:save-now")); });
    const uploaded = await until(() => serverUploads.slice(serverBefore).at(-1), "server save while invalid");
    const serverDesign = await importLylProject(uploaded.slice());
    expect(serverDesign.shapes.some((sh) => sh.id === gid)).toBe(true);
    expect(serverDesign.shapes.some((sh) => sh.name === "NewOutsidePart")).toBe(true);

    // 6. Edit another outside box and immediately leave via Home (`leaveEditor`): MUST flush synchronously!
    expect((await editor.run("update_object", { id: "outside", x: 145 })).ok).toBe(true);
    const snapBeforeLeave = editor.snapshots.length;
    await act(async () => { editor.leaveRef.current?.(); });
    await until(() => leftHome, "leaveEditor completes");
    expect(editor.snapshots.slice(snapBeforeLeave).some((s) =>
      s.shapes.some((sh) => sh.id === gid) && s.shapes.some((sh) => sh.id === "outside" && Math.abs(sh.x - 145) < 1e-3),
    )).toBe(true);
  });

  it("synchronously flushes unbuilt valid async edits on pagehide before dispatchEvent returns", async () => {
    const editor = await openEditor(
      [box("host", { x: 0 }), cylHole("hole", { x: 0 }), box("outside", { x: 60 })],
      { echoToEditor: true },
    );
    const grp = await editor.run("group_objects", { ids: ["host", "hole"] });
    const gid = (grp.data!.object as { id: string }).id;
    await until(() => editor.snapshots.find((s) => s.shapes.some((sh) => sh.id === gid)), "initial group save");

    const opened = await editor.run("open_group", { id: gid });
    const holeId = (opened.data!.partIds as string[]).find((id) => id.includes("hole")) ?? (opened.data!.partIds as string[])[1]!;

    // Edit hole AND outside box, then synchronously fire pagehide BEFORE the 120ms debounce or async Manifold runs.
    expect((await editor.run("update_object", { id: holeId, x: 5 })).ok).toBe(true);
    expect((await editor.run("update_object", { id: "outside", x: 99 })).ok).toBe(true);

    const beforeSyncDispatch = editor.snapshots.length;
    // Measure synchronously right after dispatchEvent returns (before any microtask/timer finishes, as on real tab teardown).
    window.dispatchEvent(new Event("pagehide"));
    const afterSyncDispatch = editor.snapshots.length;

    expect(afterSyncDispatch).toBeGreaterThan(beforeSyncDispatch);
    const pagehideSnap = editor.snapshots[afterSyncDispatch - 1]!;
    expect(pagehideSnap.immediate).toBe(true);
    expect(pagehideSnap.shapes.some((sh) => sh.id === "outside" && Math.abs(sh.x - 99) < 1e-3)).toBe(true);
    expect(pagehideSnap.shapes.some((sh) => sh.id === holeId && Math.abs(sh.x - 5) < 1e-3)).toBe(true);
  });

  it("does not trigger a spurious server upload when a colleague adds a note on the server while a group is open untouched", async () => {
    const cutGroup = canonicalizeShape({
      ...(await buildGroupedShapeFromSelection([box("host"), cylHole("hole")], 400_000)).group!,
      id: "cut-grp",
      name: "CutGroup",
    });
    const initial = [cutGroup, box("other", { x: 60 })];
    const serverUploads: Uint8Array[] = [];
    const editor = await openEditor(initial, {
      echoToEditor: true,
      serverFileName: "NoSpurious.lyl",
      initServerOpened: true,
      onSaveSharedProject: async ({ bytes }) => {
        serverUploads.push(bytes.slice());
        return "Saved";
      },
    });

    expect((await editor.run("open_group", { id: "cut-grp" })).ok).toBe(true);
    await pause(200);

    // Server delivers a note-only update with identical closed bodies.
    const colleagueNote: WorkplaneNote = { id: "srv-n1", text: "From colleague", x: 5, y: 0, z: 5 };
    await editor.renderServerArrival(initial, [colleagueNote], "rev-2");
    await pause(200);

    // Open group stays open, and save-now triggers ZERO spurious uploads!
    const scene = (await editor.run("get_scene")).data as { openGroup: { groupId: string } | null };
    expect(scene.openGroup?.groupId).toBe("cut-grp");

    const uploadsBefore = serverUploads.length;
    await act(async () => { window.dispatchEvent(new Event("layerling:save-now")); });
    await pause(200);
    expect(serverUploads.length - uploadsBefore).toBe(0);
  });

  it("honours part reordering in single-color open groups, keeps openGroupWorkKey invariant to outside edits, and supports fallback folding & triangle counting", () => {
    const plain = canonicalizeShape({
      ...groupedShape([box("a", { x: 0, color: "#cc8844" }), box("b", { x: 25, color: "#2288dd" })])!,
      id: "g-order",
      name: "OrderGroup",
    });
    const parts = restoreGroupedChildren(plain);
    const level: OpenGroupLevel = {
      original: plain,
      childIds: parts.map((p) => p.id),
      openedIds: parts.map((p) => p.id),
      notes: [],
    };
    // Reordering parts in a single-color group must NOT be treated as untouched.
    const reordered = [parts[1]!, parts[0]!];
    expect(partsUntouchedForSave(plain, parts)).toBe(true);
    expect(partsUntouchedForSave(plain, reordered)).toBe(false);
    const closedReordered = closeOpenGroupsSync(reordered, [], [level]);
    expect(closedReordered).not.toBeNull();
    expect(closedReordered!.shapes[0]!.color).toBe("#2288dd");
    expect(closedReordered!.shapes[0]!.groupedShapes![0]!.name).toBe("b");

    // openGroupWorkKey must depend ONLY on open-group parts, never on outside bodies.
    const outside1 = box("out", { x: 80 });
    const outside2 = box("out", { x: 150, width: 40 });
    expect(openGroupWorkKey([level], [...parts, outside1])).toBe(openGroupWorkKey([level], [...parts, outside2]));

    // closeOpenGroupsWithFallbackSync substitutes lastValid while keeping outside shapes.
    const unbuildableCut = canonicalizeShape({
      ...groupedShape([box("h1"), cylHole("c1")])!,
      id: "g-cut",
      importedMesh: { positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], triangleCount: 1, baseWidth: 20, baseDepth: 20, baseHeight: 16 },
    });
    const cutParts = restoreGroupedChildren(unbuildableCut);
    const movedCutParts = cutParts.map((p) => (p.hole ? canonicalizeShape({ ...p, x: 4 }) : p));
    const cutLevel: OpenGroupLevel = { original: unbuildableCut, childIds: cutParts.map((p) => p.id), openedIds: cutParts.map((p) => p.id), notes: [] };
    const lastValid = canonicalizeShape({ ...unbuildableCut, name: "LastValidCut" });
    const fb = closeOpenGroupsWithFallbackSync(
      [...movedCutParts, outside2],
      [],
      [cutLevel],
      undefined,
      (id) => (id === unbuildableCut.id ? lastValid : undefined),
    );
    expect(fb.usedFallback).toBe(true);
    expect(fb.shapes).toHaveLength(2);
    expect(fb.shapes.find((s) => s.id === "g-cut")?.name).toBe("LastValidCut");
    expect(fb.shapes.find((s) => s.id === "out")?.width).toBe(40);
    expect(shapeTriangleCount(unbuildableCut)).toBe(1);
    expect(openGroupPartsTriangleCount([cutLevel], [...movedCutParts, outside2])).toBe(0);
  });
});
