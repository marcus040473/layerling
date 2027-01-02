// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildGroupedShapeFromSelection, restoreGroupedChildren } from "@/lib/editorBooleans";
import { editorHistoryEntry, projectShapesFingerprint } from "@/lib/editorHistory";
import { carriagePutOn, linearCarriageShape, linearRailShape } from "@/lib/editorLinearRail";
import { getManifoldRuntime, setManifoldAssetBase } from "@/lib/editorMeshCore";
import { DEFAULT_LINEAR_CARRIAGE, DEFAULT_LINEAR_RAIL, normalizeLinearCarriageSettings, normalizeLinearRailSettings } from "@/lib/linearRails";
import { importLylProject } from "@/lib/lylProject";
import type { OpenGroupLevel } from "@/lib/openGroupParts";
import { closeOpenGroupsSync } from "@/lib/openGroupSave";
import { horizontalPlacementWorkplane } from "@/lib/placementWorkplane";
import type { EditorRescueHold } from "@/lib/unsavedRescue";
import { canonicalizeShape, relinkCrossBodyLinks } from "@/lib/workplaneShapes";
import type { EditorHistoryEntry, WorkplaneShape } from "@/types/layerling";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

vi.mock("@/components/WorkplaneViewport", async (original) => ({
  ...(await original<object>()),
  WorkplaneViewport: () => null,
}));

const workerDelay = vi.hoisted(() => ({
  gate: null as null | Promise<void>,
}));

vi.mock("@/lib/geometryWorker", async (original) => {
  const actual = await original<typeof import("@/lib/geometryWorker")>();
  return {
    ...actual,
    buildGroupedShapeOffThread: async (...args: Parameters<typeof actual.buildGroupedShapeOffThread>) => {
      if (workerDelay.gate) await workerDelay.gate;
      return actual.buildGroupedShapeOffThread(...args);
    },
  };
});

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
  workerDelay.gate = null;
  Element.prototype.scrollTo ??= () => {};
  window.matchMedia ??= ((media: string) => ({
    matches: false, media, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  })) as never;
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  (window as unknown as { layerlingCaptureCanvasAsync?: () => Promise<string> }).layerlingCaptureCanvasAsync = async () =>
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=";
});

afterEach(async () => {
  workerDelay.gate = null;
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
    id, kind: "cylinder", name: id, x: 0, z: 0, elevation: -2, width: 8, depth: 8, height: 22, size: 8, sides: 24, rotation: 0, color: "#b8c2cc", hole: true,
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
  onlyOverRevision?: number;
  revision: number;
};

async function mountEditor(bodies: WorkplaneShape[], projectId = "p-gp58-28") {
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

  const initial = bodies.map(canonicalizeShape);
  const snapshots: SavedSnapshot[] = [];
  let revision = 1;
  const unsavedSyncGuardRef: { current: (() => EditorRescueHold) | null } = { current: null };

  const renderWith = (props: { projectId: string; shapes: WorkplaneShape[]; history: EditorHistoryEntry[]; revision: number }) =>
    createElement(LayerlingEditor, {
      // Mirrors <SafeModeErrorBoundary key={activeProjectId ?? "none"}> in page.tsx so switching projectId unmounts the outgoing editor.
      key: props.projectId,
      projectId: props.projectId,
      projectName: `Design ${props.projectId}`,
      projectCreatedAt: 1,
      projectRevision: props.revision,
      initialShapes: props.shapes,
      initialHistory: props.history,
      initialHistoryIndex: props.history.length - 1,
      editorOpen: true,
      unsavedSyncGuardRef,
      onProjectShapesChange: (snap) => {
        revision += 1;
        snapshots.push({
          projectId: snap.projectId,
          shapes: snap.shapes,
          history: snap.history,
          historyIndex: snap.historyIndex,
          immediate: snap.immediate,
          onlyOverRevision: snap.onlyOverRevision,
          revision,
        });
        return revision;
      },
    });

  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const initialHistory = [editorHistoryEntry(initial, [], [], horizontalPlacementWorkplane())];
  await act(async () => {
    root!.render(renderWith({ projectId, shapes: initial, history: initialHistory, revision }));
  });

  const send = async (action: string, params: Record<string, unknown> = {}): Promise<Answer> => {
    let answer!: Answer;
    await act(async () => {
      const id = `cmd-${Math.random().toString(36).slice(2)}`;
      const reply = new Promise<Answer>((resolve) => answers.set(id, resolve));
      queue.push({ id, action, params });
      wake();
      answer = await reply;
    });
    return answer;
  };
  await until(async () => (await send("get_scene")).ok, "editor MCP ready");

  const switchToProject = async (nextId: string, nextBodies: WorkplaneShape[] = []) => {
    const nextShapes = nextBodies.map(canonicalizeShape);
    const nextHist = [editorHistoryEntry(nextShapes, [], [], horizontalPlacementWorkplane())];
    revision += 1;
    await act(async () => {
      root!.render(renderWith({ projectId: nextId, shapes: nextShapes, history: nextHist, revision }));
    });
  };

  return { send, snapshots, unsavedSyncGuardRef, switchToProject };
}

describe("Audit gp58-28: browser-discovered open-group save bugs", () => {
  it("does not emit redundant fallback writes on save-now/beforeunload while idle with an invalid open group", async () => {
    const cut = await buildGroupedShapeFromSelection([box("solid"), cylHole("hole")], 50_000);
    expect(cut.group).toBeTruthy();
    const { send, snapshots, unsavedSyncGuardRef } = await mountEditor([cut.group!, box("outside", { x: 55 })]);

    const opened = await send("open_group", { id: cut.group!.id });
    expect(opened.ok).toBe(true);
    const scene = await send("get_scene", { includeRawShapes: true });
    const raw = (scene.data?.rawShapes ?? []) as WorkplaneShape[];
    const holePart = raw.find((s) => s.hole)!;

    // Make hole consume entire solid -> invalid intermediate state
    await send("update_object", { id: holePart.id, width: 60, depth: 60 });
    await send("update_object", { id: "outside", x: 75 });
    await until(() => snapshots.some((s) => s.shapes.some((sh) => sh.id === "outside" && Math.abs(sh.x - 75) < 0.1)), "fallback saved");
    await pause(200);
    const countAfterSettle = snapshots.length;

    // Firing SAVE_NOW_EVENT (as beforeunload does) while idle MUST NOT emit another duplicate save!
    await act(async () => {
      window.dispatchEvent(new CustomEvent("layerling:save-now", { detail: { reason: "beforeunload" } }));
    });
    await pause(80);
    expect(snapshots.length).toBe(countAfterSettle);
    expect(unsavedSyncGuardRef.current?.().openGroupSavePending).toBe(false);
  });

  it("flushes unbuilt valid edits on beforeunload without a stale fallback blocking pagehide, then saves closed group if user stays", async () => {
    const cut = await buildGroupedShapeFromSelection([box("solid"), cylHole("hole")], 50_000);
    expect(cut.group).toBeTruthy();
    const { send, snapshots } = await mountEditor([cut.group!, box("outside", { x: 55 })]);

    const opened = await send("open_group", { id: cut.group!.id });
    expect(opened.ok).toBe(true);
    const scene = await send("get_scene", { includeRawShapes: true });
    const raw = (scene.data?.rawShapes ?? []) as WorkplaneShape[];
    const holePart = raw.find((s) => s.hole)!;

    // Gate the worker rebuild so it is mid-flight when beforeunload + pagehide fire
    let releaseWorker!: () => void;
    workerDelay.gate = new Promise<void>((resolve) => { releaseWorker = resolve; });

    await send("update_object", { id: holePart.id, x: 4.5 });
    await send("update_object", { id: "outside", x: 68 });
    await pause(180); // 120ms autosave debounce fires and starts in-flight rebuild
    const countBeforeUnload = snapshots.length;

    // Simulate real browser reload sequence: beforeunload fires SAVE_NOW_EVENT(beforeunload), then pagehide fires
    await act(async () => {
      window.dispatchEvent(new CustomEvent("layerling:save-now", { detail: { reason: "beforeunload" } }));
    });
    const afterBeforeUnload = snapshots.slice(countBeforeUnload);
    expect(afterBeforeUnload.length).toBe(1);
    const buSnap = afterBeforeUnload[0]!;
    expect(buSnap.immediate).toBe(true);
    // Must contain the live moved hole (x=4.5) AND outside edit (x=68), NOT stale fallback hole x=0!
    const buHole = buSnap.shapes.find((s) => s.hole);
    const buOutside = buSnap.shapes.find((s) => s.id === "outside");
    expect(buHole?.x).toBeCloseTo(4.5, 2);
    expect(buOutside?.x).toBeCloseTo(68, 2);

    // Subsequent pagehide MUST NOT emit a duplicate identical snapshot that would supersede the beforeunload write!
    await act(async () => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(snapshots.length).toBe(countBeforeUnload + 1);

    // If user stays on page and worker completes, closed rebuilt group overwrites emergency parachute cleanly
    releaseWorker();
    await until(
      () => snapshots.slice(countBeforeUnload + 1).find((s) => s.shapes.length === 2 && s.shapes.some((sh) => sh.id === cut.group!.id)),
      "closed group after stay",
    );
    const finalClosed = snapshots.at(-1)!;
    const closedGrp = finalClosed.shapes.find((s) => s.id === cut.group!.id)!;
    const closedHole = closedGrp.groupedShapes?.find((c) => c.hole);
    expect(closedGrp.x + (closedHole?.x ?? 0)).toBeCloseTo(4.5, 2);
  });

  it("preserves unbuilt async open-group edits as a closed group when switching directly to another design (SAVE_NOW switch)", async () => {
    const cut = await buildGroupedShapeFromSelection([box("solid"), cylHole("hole")], 50_000);
    expect(cut.group).toBeTruthy();
    const { send, snapshots, switchToProject } = await mountEditor([cut.group!, box("outside", { x: 55 })], "design-A");

    const opened = await send("open_group", { id: cut.group!.id });
    expect(opened.ok).toBe(true);
    const scene = await send("get_scene", { includeRawShapes: true });
    const raw = (scene.data?.rawShapes ?? []) as WorkplaneShape[];
    const holePart = raw.find((s) => s.hole)!;

    let releaseWorker!: () => void;
    workerDelay.gate = new Promise<void>((resolve) => { releaseWorker = resolve; });

    await send("update_object", { id: holePart.id, x: 4 });
    // Immediately switch directly to design-B (as page.tsx openEditor does: SAVE_NOW_EVENT(switch) then setActiveProjectId)
    await act(async () => {
      window.dispatchEvent(new CustomEvent("layerling:save-now", { detail: { reason: "switch" } }));
    });
    await switchToProject("design-B", [box("other-box")]);
    // What is stored at once holds the move already: whoever comes back before the group is built finds it.
    const atOnce = snapshots.filter((s) => s.projectId === "design-A").at(-1)!;
    expect(atOnce.shapes.find((s) => s.id === holePart.id)?.x).toBeCloseTo(4, 5);
    expect(atOnce.onlyOverRevision).toBeUndefined();

    // Worker completes after projectId has already switched to design-B
    releaseWorker();
    const rebuiltForA = await until(
      () => snapshots.find((s) =>
        s.projectId === "design-A"
        && s.shapes.length === 2
        && s.shapes.some((sh) => {
          if (sh.id !== cut.group!.id) return false;
          const h = sh.groupedShapes?.find((c) => c.hole);
          return Boolean(h && Math.abs(sh.x + h.x - 4) < 0.2);
        }),
      ),
      "detached closed group rebuild for design-A",
    );
    expect(rebuiltForA.projectId).toBe("design-A");
    // And the late one may only take the place of that state, never of anything newer.
    expect(rebuiltForA.onlyOverRevision).toBe(atOnce.revision);
  });

  it("detaches linear carriage rail link when an open linear rail is edited and saved, matching Done, while keeping untouched rail identical", async () => {
    const rail = canonicalizeShape(linearRailShape(normalizeLinearRailSettings({ ...DEFAULT_LINEAR_RAIL, length: 60 })!));
    const rawCarriage = canonicalizeShape(linearCarriageShape(normalizeLinearCarriageSettings({ ...DEFAULT_LINEAR_CARRIAGE })!));
    const seatedCarriage = carriagePutOn(rawCarriage, rail, [rail], 7.1)!;
    expect(seatedCarriage.linearCarriage?.rail?.of).toBe(rail.id);

    const { send, snapshots } = await mountEditor([rail, seatedCarriage]);
    const initialInMemoryFp = projectShapesFingerprint([rail, seatedCarriage]);
    const savedBeforeOpen = await send("save_project", {});
    expect(savedBeforeOpen.ok).toBe(true);
    const importedBeforeOpen = await importLylProject(Uint8Array.from(atob(String(savedBeforeOpen.data?.base64)), (c) => c.charCodeAt(0)));
    const preOpenFp = projectShapesFingerprint(importedBeforeOpen.shapes);

    // 1. Untouched open rail must preserve carriage rail link and exact scene fingerprint (in-memory & .lyl)
    const opened = await send("open_group", { id: rail.id });
    expect(opened.ok).toBe(true);
    const untouchedSnap = await until(() => snapshots.at(-1), "untouched rail autosave snapshot");
    expect(projectShapesFingerprint(untouchedSnap.shapes)).toBe(initialInMemoryFp);
    const savedUntouched = await send("save_project", {});
    expect(savedUntouched.ok).toBe(true);
    const importedUntouched = await importLylProject(Uint8Array.from(atob(String(savedUntouched.data?.base64)), (c) => c.charCodeAt(0)));
    expect(importedUntouched.shapes.map((s) => s.id)).toEqual([rail.id, seatedCarriage.id]);
    expect(projectShapesFingerprint(importedUntouched.shapes)).toBe(preOpenFp);

    // 2. Edit a part inside the linear rail -> rail becomes an ordinary group -> carriage must detach just like Done!
    const partIds = (opened.data?.partIds ?? []) as string[];
    await send("update_object", { id: partIds[0], color: "#22c55e" });
    const savedEdited = await send("save_project", {});
    expect(savedEdited.ok).toBe(true);
    const importedEdited = await importLylProject(Uint8Array.from(atob(String(savedEdited.data?.base64)), (c) => c.charCodeAt(0)));
    const savedCarriage = importedEdited.shapes.find((s) => s.linearCarriage);
    expect(savedCarriage?.linearCarriage?.rail).toBeUndefined();

    // Verify Done produces the exact same detached carriage
    const closedDone = await send("close_group", { cancel: false });
    expect(closedDone.ok).toBe(true);
    const afterDone = await send("get_scene", { includeRawShapes: true });
    const doneCarriage = ((afterDone.data?.rawShapes ?? []) as WorkplaneShape[]).find((s) => s.linearCarriage);
    expect(doneCarriage?.linearCarriage?.rail).toBeUndefined();
    expect(snapshots.length).toBeGreaterThan(0);
  });

  it("relinks cross-body links in closeOpenGroupsSync when openGroupForEditing pointed them at loose -ungroup- part ids", () => {
    const ownerBase = "box-11111111-2222-3333-4444-555555555555";
    const childAId = `${ownerBase}-group-child-aaaa-bbbb-cccc`;
    const childBId = "box-99999999-8888-7777-6666-555555555555-group-child-dddd-eeee-ffff";
    const a = box(ownerBase);
    const b = box("box-other", { x: 25 });
    const grp = canonicalizeShape({
      id: ownerBase, name: "Group", kind: "mesh", color: "#cc8844", x: 12.5, z: 0, elevation: 0,
      width: 45, depth: 20, height: 16, size: 45, rotation: 0, groupOperation: "group",
      groupedBaseWidth: 45, groupedBaseDepth: 20, groupedBaseHeight: 16,
      groupedShapes: [
        canonicalizeShape({ ...a, id: childAId, x: -12.5 }),
        canonicalizeShape({ ...b, id: childBId, x: 12.5 }),
      ],
    });
    const fill = box("fill-1", { x: 0, z: 12, surfaceFillOf: ownerBase });
    // Opening the group unpacks children and calls relinkCrossBodyLinks, pointing fill.surfaceFillOf at the loose -ungroup- child
    const parts = restoreGroupedChildren(grp);
    const openedShapes = relinkCrossBodyLinks([fill, ...parts]);
    const fillWhileOpen = openedShapes.find((s) => s.id === "fill-1")!;
    expect(fillWhileOpen.surfaceFillOf).toContain("-ungroup-");

    const level: OpenGroupLevel = {
      original: grp,
      originalIndex: 0,
      childIds: parts.map((p) => p.id),
      openedIds: parts.map((p) => p.id),
      notes: [],
    };
    // Closing the group must relink fill.surfaceFillOf back to grp.id (ownerBase), NOT leave it dangling on the -ungroup- id!
    const editedParts = openedShapes.map((s) => (s.id === parts[0]!.id ? { ...s, color: "#10b981" } : s));
    const closed = closeOpenGroupsSync(editedParts, [], [level]);
    expect(closed).toBeTruthy();
    const fillClosed = closed!.shapes.find((s) => s.id === "fill-1")!;
    expect(fillClosed.surfaceFillOf).toBe(ownerBase);
  });

  it("passes the caller abort signal to rebuildSketchLoft in rebuildGroupFromParts", () => {
    const editorSource = readFileSync(path.resolve("apps/web/src/components/LayerlingEditor.tsx"), "utf8");
    expect(editorSource).toContain("rebuildSketchLoft(original, original.hole ? buildParts.map((part) => withHoleMode(part, false)) : buildParts, signal)");
  });
});
