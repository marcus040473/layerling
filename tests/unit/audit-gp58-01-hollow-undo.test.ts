// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { horizontalPlacementWorkplane } from "@/lib/placementWorkplane";
import { sceneShape } from "@/lib/shapeCatalog";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import { prepareBrowser, type McpAnswer } from "./helpers/mcpRealEditor";

vi.mock("@/components/WorkplaneViewport", () => ({
  WorkplaneViewport: (props: { carryIds?: string[] | null }) =>
    createElement("div", {
      "data-testid": "viewport",
      "data-carry-ids": props.carryIds ? props.carryIds.join(",") : "",
    }),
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

let cleanup: (() => Promise<void>) | null = null;
afterEach(async () => {
  if (cleanup) {
    await cleanup();
    cleanup = null;
  }
  vi.unstubAllGlobals();
});

describe("Audit gp58-01: Hollow and Carry do not auto-apply or linger on Undo/Redo", () => {
  it("pressing Undo while Hollow is open closes Hollow without applying it or wiping Redo, and clears Carry mode", async () => {
    const { LayerlingEditor } = await import("@/components/LayerlingEditor");
    const shellRequests: Array<{ type: string; requestId: number }> = [];

    class FakeCadWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: ((event: Event) => void) | null = null;
      onmessageerror: (() => void) | null = null;
      postMessage(msg: { type?: string; kind?: string; requestId?: number }) {
        if (msg?.type === "warmKernel") {
          queueMicrotask(() => this.onmessage?.({ data: { type: "kernel", status: "ready" } } as MessageEvent));
          return;
        }
        if (msg?.type === "prepare" && typeof msg.requestId === "number") {
          const reqId = msg.requestId;
          queueMicrotask(() => {
            this.onmessage?.({ data: { type: "kernel", status: "ready" } } as MessageEvent);
            this.onmessage?.({
              data: { type: "ready", requestId: reqId, edges: [], selectableEdgeIds: [], sourceType: "primitive" },
            } as MessageEvent);
          });
          return;
        }
        if (msg?.type === "preview" && msg.kind === "shell" && typeof msg.requestId === "number") {
          shellRequests.push({ type: msg.kind, requestId: msg.requestId });
          const reqId = msg.requestId;
          queueMicrotask(() => {
            this.onmessage?.({
              data: {
                type: "preview",
                requestId: reqId,
                positions: new Float32Array([0, 0, 0, 20, 0, 0, 0, 20, 0]),
                normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
                indices: new Uint32Array([0, 1, 2]),
                triangleCount: 1,
                brep: "fake-hollow-brep",
                displayEdges: [],
                deflection: "normal",
              },
            } as MessageEvent);
          });
        }
      }
      terminate() {}
    }

    const queue: object[] = [];
    const answers = new Map<string, (answer: McpAnswer) => void>();
    let wake = () => {};
    vi.stubGlobal("Worker", FakeCadWorker as unknown as typeof Worker);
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

    const a = box("a", 0);
    const b = box("b", 40);
    const initialHistory = [
      editorHistoryEntry([a], [], [], horizontalPlacementWorkplane()),
      editorHistoryEntry([a, b], ["b"], [], horizontalPlacementWorkplane()),
    ];

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    cleanup = async () => {
      await act(async () => root.unmount());
      container.remove();
    };

    await act(async () => root.render(createElement(LayerlingEditor, {
      projectId: "gp58-hollow",
      projectName: "HollowUndo",
      projectRevision: 1,
      initialShapes: [a, b],
      initialHistory,
      initialHistoryIndex: 1,
      initialAttachments: [],
      initialAssets: [],
      onHome: () => {},
      onProjectShapesChange: () => {},
    } as never)));

    let cmdId = 0;
    const run = async (action: string, params: object = {}) => {
      let ans!: McpAnswer;
      await act(async () => {
        const id = `c${++cmdId}`;
        const p = new Promise<McpAnswer>((res) => answers.set(id, res));
        queue.push({ id, action, params });
        wake();
        ans = await p;
      });
      return ans;
    };

    const pressKey = async (key: string, opts: KeyboardEventInit = {}) => {
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...opts }));
        await new Promise((r) => setTimeout(r, 30));
      });
    };

    // 1. Select "a" while history tip is [a, b] (step 1), and open Hollow via the toolbar button.
    expect((await run("select_objects", { ids: ["a"] })).ok).toBe(true);
    const hollowBtn = container.querySelector('[data-layerling-tool="hollow"]') as HTMLButtonElement | null;
    expect(hollowBtn).not.toBeNull();
    await act(async () => {
      hollowBtn!.click();
      await new Promise((r) => setTimeout(r, 350));
    });

    const requestsBeforeUndo = shellRequests.length;
    expect(requestsBeforeUndo).toBeGreaterThanOrEqual(1);

    // 2. Press Ctrl+Z: must undo back to step 0 ([a]), close Hollow without applying, and keep step 1 ([a, b]) in Redo.
    await pressKey("z", { ctrlKey: true });

    const histAfterUndo = (await run("set_history_view", {})).data as { states: number; current: number };
    const sceneAfterUndo = (await run("get_scene", { includeRawShapes: true })).data as { rawShapes: Array<{ id: string; cadBrep?: string }> };
    expect(shellRequests.length).toBe(requestsBeforeUndo);
    expect(histAfterUndo.states).toBe(2);
    expect(histAfterUndo.current).toBe(0);
    expect(sceneAfterUndo.rawShapes.map((s) => s.id)).toEqual(["a"]);
    expect(sceneAfterUndo.rawShapes[0].cadBrep).toBeUndefined();

    // 3. Press Ctrl+Y: step 1 ([a, b]) must come back intact.
    await pressKey("y", { ctrlKey: true });
    const histAfterRedo = (await run("set_history_view", {})).data as { states: number; current: number };
    const sceneAfterRedo = (await run("get_scene", { includeRawShapes: true })).data as { rawShapes: Array<{ id: string }> };
    expect(histAfterRedo.states).toBe(2);
    expect(histAfterRedo.current).toBe(1);
    expect(sceneAfterRedo.rawShapes.map((s) => s.id)).toEqual(["a", "b"]);

    // 4. Carry mode (C) must also clear on Undo instead of staying attached to stale selection.
    await pressKey("c");
    const viewport = container.querySelector('[data-testid="viewport"]');
    expect(viewport?.getAttribute("data-carry-ids")).toBe("a");
    await pressKey("z", { ctrlKey: true });
    expect(viewport?.getAttribute("data-carry-ids")).toBe("");
  });
});
