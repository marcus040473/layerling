// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkplaneShape } from "@/types/layerling";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const seen = vi.hoisted(() => ({
  view: null as unknown,
  tools: null as unknown,
  waiting: [] as Array<{ what: string; signal?: AbortSignal; finish: (value: unknown) => void }>,
  flexiOutcome: null as unknown,
}));
const hang = (what: string, signal?: AbortSignal) => new Promise((finish) => {
  seen.waiting.push({ what, signal, finish });
});

vi.mock("@/components/workplane/SecondaryToolbar", async (original) => ({
  ...(await original<object>()),
  SecondaryToolbar: (props: unknown) => { seen.tools = props; return null; },
}));
vi.mock("@/components/WorkplaneViewport", async (original) => ({
  ...(await original<object>()),
  WorkplaneViewport: (props: unknown) => { seen.view = props; return null; },
}));
vi.mock("@/lib/geometryWorker", async (original) => ({
  ...(await original<object>()),
  warmGeometryWorker: () => {},
  lidPreviewOffThread: () => new Promise(() => {}),
  lidForShapesOffThread: (_targets: unknown, _options: unknown, signal?: AbortSignal) => hang("lid", signal),
  articulateShapesOffThread: (_targets: unknown, _options: unknown, signal?: AbortSignal) =>
    seen.flexiOutcome ? Promise.resolve(seen.flexiOutcome) : hang("flexi", signal),
  moldForShapesOffThread: (_targets: unknown, _options: unknown, signal?: AbortSignal) => hang("mold", signal),
  analyseMoldOffThread: async () => ({ analysis: null, error: "" }),
}));

class IdleWorker {
  onmessage: unknown = null;
  onerror: unknown = null;
  onmessageerror: unknown = null;
  postMessage() {}
  terminate() {}
  addEventListener() {}
  removeEventListener() {}
}

const view = () => seen.view as { shapes: WorkplaneShape[]; onSelectShape: (id: string | string[]) => void };
const tools = () => seen.tools as Record<string, () => void>;
let root: Root | null = null;
let container: HTMLDivElement | null = null;

vi.setConfig({ testTimeout: 60000 });
beforeAll(async () => { await import("@/components/LayerlingEditor"); }, 600000);

beforeEach(() => {
  Element.prototype.scrollTo ??= () => {};
  window.matchMedia ??= ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  seen.waiting = [];
  seen.flexiOutcome = null;
  vi.stubGlobal("Worker", IdleWorker);
  vi.stubGlobal("fetch", () => new Promise(() => {}));
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  container = null;
  root = null;
  vi.unstubAllGlobals();
});

const settle = (ms = 40) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
async function until(check: () => void, limitMs = 10000) {
  for (const end = Date.now() + limitMs; ;) {
    await settle(25);
    try { return check(); } catch (error) { if (Date.now() > end) throw error; }
  }
}

async function openEditorWithTwoStates() {
  const { LayerlingEditor } = await import("@/components/LayerlingEditor");
  const { canonicalizeShape } = await import("@/lib/workplaneShapes");
  const { editorHistoryEntry } = await import("@/lib/editorHistory");
  const { horizontalPlacementWorkplane } = await import("@/lib/placementWorkplane");
  const boxBefore = canonicalizeShape({
    id: "box-1", kind: "box", name: "Box 1", x: 0, z: 0, elevation: 0,
    width: 60, depth: 20, height: 20, rotation: 0, color: "#cc8844",
  } as unknown as WorkplaneShape);
  const boxAfter = canonicalizeShape({
    ...boxBefore, width: 25, size: 25,
  } as unknown as WorkplaneShape);
  const history = [
    editorHistoryEntry([boxBefore], ["box-1"], [], horizontalPlacementWorkplane()),
    editorHistoryEntry([boxAfter], ["box-1"], [], horizontalPlacementWorkplane()),
  ];
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(createElement(LayerlingEditor, {
    projectId: "p1",
    projectName: "Part",
    projectRevision: 1,
    initialShapes: [boxAfter],
    initialHistory: history,
    initialHistoryIndex: 1,
    initialAttachments: [],
    initialAssets: [],
    onHome: () => {},
    onProjectShapesChange: () => {},
  } as never)));
}

const primaryBtn = () => container!.querySelector<HTMLButtonElement>(".edge-modifier-footer .primary");
const statusText = () => container!.querySelector(".editor-status-bar, .editor-notice, [role='status']")?.textContent ?? "";
const pressUndo = async () => {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", code: "KeyZ", ctrlKey: true, bubbles: true, cancelable: true }));
  });
  await settle();
};

describe("Audit gp58-18: Undo with open Flexi, Lid, and Mold windows cancels busy runs and clears stale errors", () => {
  for (const [toolAction, workKind, latePayload] of [
    ["onFlexi", "flexi", (s: WorkplaneShape) => ({ links: [{ ...s, id: "late-link" }], joints: 1, swing: 20, axis: "x", bend: "side" })],
    ["onLid", "lid", (s: WorkplaneShape) => ({ lid: { ...s, id: "late-lid" } })],
    ["onMold", "mold", (s: WorkplaneShape) => ({ parts: [{ ...s, id: "late-mold" }] })],
  ] as const) {
    it(`aborts an in-flight ${workKind} run on Ctrl+Z, clears busy state, and prevents late overwrite of Undo`, async () => {
      await openEditorWithTwoStates();
      await act(async () => { view().onSelectShape(["box-1"]); });
      await settle();
      await act(async () => { tools()[toolAction](); });
      await until(() => expect(primaryBtn()).toBeTruthy());

      // Start the async worker build (panel becomes busy).
      await act(async () => { primaryBtn()!.click(); });
      await until(() => expect(seen.waiting.some((w) => w.what === workKind)).toBe(true));
      const inFlight = seen.waiting.find((w) => w.what === workKind)!;
      expect(primaryBtn()?.disabled).toBe(true);

      // Press Ctrl+Z while the worker is still computing.
      await pressUndo();

      // 1. Worker signal must be aborted immediately.
      expect(inFlight.signal?.aborted).toBe(true);
      // 2. Panel must no longer be stuck busy.
      expect(primaryBtn()?.disabled).toBe(false);
      // 3. Body reverted to width=60.
      expect(view().shapes[0].width).toBe(60);

      // 4. Late worker completion must not land or overwrite Undo with a stale error.
      const noticeAfterUndo = statusText();
      await act(async () => { inFlight.finish(latePayload(view().shapes[0])); });
      await settle();
      expect(view().shapes.some((s) => s.id.startsWith("late-"))).toBe(false);
      expect(container!.querySelector(".edge-modifier-error")?.textContent ?? "").toBe("");
      expect(statusText()).toBe(noticeAfterUndo);
    });
  }

  it("clears a stale Flexi panel error when Undo reverts the target body", async () => {
    await openEditorWithTwoStates();
    seen.flexiOutcome = { links: null, error: "Joint 1 has no room", errorJoint: 1 };
    await act(async () => { view().onSelectShape(["box-1"]); });
    await settle();
    await act(async () => { tools().onFlexi(); });
    await until(() => expect(primaryBtn()).toBeTruthy());

    await act(async () => { primaryBtn()!.click(); });
    await until(() => expect(container!.querySelector(".edge-modifier-error")?.textContent).toContain("Joint 1 has no room"));

    // Undo restores the wider 60 mm body: the stale error banner must clear.
    await pressUndo();
    expect(view().shapes[0].width).toBe(60);
    expect(container!.querySelector(".edge-modifier-error")).toBeNull();
  });
});
