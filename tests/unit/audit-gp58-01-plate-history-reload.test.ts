// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { editorHistoryEntry, type EditorHistoryEntry } from "@/lib/editorHistory";
import { horizontalPlacementWorkplane, type PlacementWorkplane } from "@/lib/placementWorkplane";
import { sceneShape } from "@/lib/shapeCatalog";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import { DEFAULT_WORKPLANE_WORKSPACE, type WorkplaneWorkspaceSettings } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";
import { prepareBrowser, type McpAnswer } from "./helpers/mcpRealEditor";

vi.mock("@/components/WorkplaneViewport", () => ({
  WorkplaneViewport: () => createElement("div", { "data-testid": "viewport" }),
}));
vi.mock("@/lib/cadMeshRepairWorker", () => ({
  repairMeshOffThread: async () => null,
  disposeCadMeshRepairWorker: () => {},
}));
vi.mock("@/lib/customShapesServer", () => ({
  listServerCustomShapes: async () => null,
  readServerCustomShape: async () => new Uint8Array(),
  saveServerCustomShape: async () => {},
  deleteServerCustomShape: async () => {},
  renameServerCustomShape: async () => {},
  moveServerCustomShape: async () => {},
  createServerCustomShapeFolder: async () => {},
  renameServerCustomShapeFolder: async () => {},
  deleteServerCustomShapeFolder: async () => {},
  serverCustomShapeId: (p: string) => `server:${p}`,
}));
vi.mock("@/lib/myShapes", () => ({
  listMyShapes: async () => [],
  listMyShapeFolders: async () => [],
  readMyShapePackage: async () => new Uint8Array(),
  saveMyShape: async () => {},
  deleteMyShape: async () => {},
  renameMyShape: async () => {},
  moveMyShape: async () => {},
  createMyShapeFolder: async () => {},
  renameMyShapeFolder: async () => {},
  deleteMyShapeFolder: async () => {},
  onMyShapesChanged: () => () => {},
  customShapesBackupEntries: async () => [],
  restoreCustomShapesFromBackup: async () => ({ restored: 0, skipped: 0 }),
  myShapeNameFromFile: (n: string) => n,
  myShapesBackupFileName: () => "backup.zip",
}));
vi.mock("@/lib/projectSync", () => ({
  broadcastProjectChange: () => {},
  onProjectChange: () => () => {},
  onSharedClipboardChange: () => () => {},
  readSharedClipboard: () => null,
  writeSharedClipboard: () => {},
  isSharedProjectId: () => false,
}));

prepareBrowser();

const box = (id: string, x: number) =>
  canonicalizeShape(sceneShape({ id, name: id, kind: "box", color: "#5f6b76", x, z: 0, elevation: 0, width: 20, depth: 20, height: 20 }));

type SavedState = {
  shapes: WorkplaneShape[];
  history: EditorHistoryEntry[];
  historyIndex: number;
  placementWorkplane?: PlacementWorkplane;
};

let activeCleanup: (() => Promise<void>) | null = null;
afterEach(async () => {
  if (activeCleanup) {
    await activeCleanup();
    activeCleanup = null;
  }
  vi.unstubAllGlobals();
});

async function mountEditor(initial: {
  shapes: WorkplaneShape[];
  history?: EditorHistoryEntry[];
  historyIndex?: number;
  workspace?: WorkplaneWorkspaceSettings;
}) {
  const { LayerlingEditor } = await import("@/components/LayerlingEditor");
  const queue: object[] = [];
  const answers = new Map<string, (answer: McpAnswer) => void>();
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

  const startHistory = initial.history ?? [editorHistoryEntry(initial.shapes, [], [], horizontalPlacementWorkplane())];
  let saved: SavedState = { shapes: initial.shapes, history: startHistory, historyIndex: initial.historyIndex ?? 0 };
  let saveCalls = 0;
  let workspace = initial.workspace ?? { ...DEFAULT_WORKPLANE_WORKSPACE };

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root: Root = createRoot(container);

  await act(async () => root.render(createElement(LayerlingEditor, {
    projectId: "gp58-plates",
    projectName: "PlatesReload",
    projectRevision: 1,
    initialShapes: initial.shapes,
    initialHistory: startHistory,
    initialHistoryIndex: initial.historyIndex ?? 0,
    initialAttachments: [],
    initialAssets: [],
    initialWorkspace: workspace,
    onHome: () => {},
    onProjectShapesChange: (snap: {
      shapes: WorkplaneShape[];
      history?: EditorHistoryEntry[];
      historyIndex?: number;
      placementWorkplane?: PlacementWorkplane;
    }) => {
      saveCalls += 1;
      saved = {
        shapes: snap.shapes,
        history: snap.history ?? saved.history,
        historyIndex: snap.historyIndex ?? saved.historyIndex,
        placementWorkplane: snap.placementWorkplane,
      };
    },
    onProjectWorkspaceChange: (settings: { workspace: WorkplaneWorkspaceSettings }) => {
      workspace = settings.workspace;
    },
  } as never)));

  let cmdId = 0;
  const close = async () => {
    await act(async () => root.unmount());
    container.remove();
  };
  activeCleanup = close;

  return {
    run: async (action: string, params: object = {}) => {
      let ans!: McpAnswer;
      await act(async () => {
        const id = `c${++cmdId}`;
        const p = new Promise<McpAnswer>((res) => answers.set(id, res));
        queue.push({ id, action, params });
        wake();
        ans = await p;
      });
      return ans;
    },
    pressKey: async (key: string, opts: KeyboardEventInit = {}) => {
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...opts }));
        await new Promise((r) => setTimeout(r, 20));
      });
    },
    waitSave: async () => {
      await act(async () => { await new Promise((r) => setTimeout(r, 450)); });
    },
    getSaved: () => saved,
    getSaveCalls: () => saveCalls,
    getWorkspace: () => workspace,
    close: async () => {
      await close();
      activeCleanup = null;
    },
  };
}

describe("Audit gp58-01: plate rename/add/layout written outside history is persisted for reload + Undo/Redo", () => {
  it("persists amended history after plate rename and add so Undo -> Redo after reload preserves plate names and added plates", async () => {
    const ed1 = await mountEditor({ shapes: [box("b1", 0), box("b2", 40)] });

    expect((await ed1.run("build_plates", { action: "move_objects", ids: ["b1"], plate: "new" })).ok).toBe(true);
    await ed1.waitSave();
    const savesBefore = ed1.getSaveCalls();

    expect((await ed1.run("build_plates", { action: "rename", plate: 2, name: "Deckel" })).ok).toBe(true);
    expect((await ed1.run("build_plates", { action: "add", name: "Boden" })).ok).toBe(true);
    await ed1.waitSave();

    // Amending the last plateChange entry outside history must persist the updated history immediately.
    expect(ed1.getSaveCalls()).toBeGreaterThan(savesBefore);

    const snapshot = ed1.getSaved();
    const savedWorkspace = ed1.getWorkspace();
    await ed1.close();

    // Reload a fresh editor from the saved history + workspace, then Undo -> Redo.
    const ed2 = await mountEditor({
      shapes: snapshot.shapes,
      history: snapshot.history,
      historyIndex: snapshot.historyIndex,
      workspace: savedWorkspace,
    });
    await ed2.pressKey("z", { ctrlKey: true });
    await ed2.pressKey("y", { ctrlKey: true });

    const platesAfter = ((await ed2.run("build_plates", { action: "list" })).data as { plates: Array<{ name: string }> }).plates;
    expect(platesAfter.map((p) => p.name)).toEqual(["", "Deckel", "Boden"]);
    await ed2.close();
  });
});
