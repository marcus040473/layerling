// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getManifoldRuntime, setManifoldAssetBase } from "@/lib/editorMeshCore";
import { partsUntouched } from "@/lib/groupMarks";
import { importLylProject } from "@/lib/lylProject";
import { partsUntouchedForSave } from "@/lib/openGroupSave";
import { loadTextFonts } from "@/lib/textFonts";
import { ungroupedParts } from "@/lib/ungroupAllLevels";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

/*
 * Audit gp58-37: turning OFF a boolean property whose default is true (e.g. skadisScrewHoles,
 * wormThroated, hingeScrewCountersink, archPartOpenPanes, archPartBevel, threadQualityAuto,
 * nested group multicolor, or nested settings booleans) while a group is open must NOT be
 * treated as untouched and silently discarded on Done ("Fertig").
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

vi.mock("@/components/WorkplaneViewport", async (original) => ({
  ...(await original<object>()),
  WorkplaneViewport: () => null,
}));

type Answer = { ok: boolean; error?: string; data?: Record<string, unknown> };
let root: Root | null = null;
let container: HTMLDivElement | null = null;
vi.setConfig({ testTimeout: 60000 });

beforeAll(async () => {
  setManifoldAssetBase(pathToFileURL(path.resolve("node_modules/manifold-3d") + path.sep).href);
  await loadTextFonts();
  await getManifoldRuntime();
  await import("@/components/LayerlingEditor");
}, 240_000);

beforeEach(() => {
  Element.prototype.scrollTo ??= () => {};
  window.matchMedia ??= ((media: string) => ({
    matches: false, media, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  })) as never;
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

async function openEditor(bodies: WorkplaneShape[] = []) {
  const { LayerlingEditor } = await import("@/components/LayerlingEditor");
  const { editorHistoryEntry } = await import("@/lib/editorHistory");
  const { horizontalPlacementWorkplane } = await import("@/lib/placementWorkplane");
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
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(createElement(LayerlingEditor, {
    projectId: "p-gp58-37", projectName: "UntouchedFalseSettings", projectRevision: 1, initialShapes: initial,
    initialHistory: [editorHistoryEntry(initial, [], [], horizontalPlacementWorkplane())], initialHistoryIndex: 0,
    initialAttachments: [], initialAssets: [], onHome: () => {}, onProjectShapesChange: () => {},
  } as never)));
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
  const getScene = async () => ((await run("get_scene", { includeRawShapes: true })).data as {
    rawShapes: WorkplaneShape[];
    openGroups?: { groupId: string; partIds: string[] }[];
  });
  return { run, getScene };
}

function makeBox(id: string, x = 0, extra: Partial<WorkplaneShape> = {}): WorkplaneShape {
  return canonicalizeShape({
    id, name: `Box ${id}`, kind: "box", color: "#cc8844",
    x, z: 0, elevation: 0, size: 20, width: 20, depth: 20, height: 20,
    rotation: 0, rotationX: 0, rotationZ: 0,
    ...extra,
  });
}

function makeGroup(children: WorkplaneShape[], extra: Partial<WorkplaneShape> = {}): WorkplaneShape {
  return canonicalizeShape({
    id: "grp-1", name: "Group", kind: "box", color: "#cc8844",
    x: 0, z: 0, elevation: 0, size: 40, width: 40, depth: 20, height: 20,
    groupedBaseWidth: 40, groupedBaseDepth: 20, groupedBaseHeight: 20,
    rotation: 0, rotationX: 0, rotationZ: 0,
    groupedShapes: children,
    ...extra,
  });
}

describe("Audit gp58-37: explicit false settings inside open groups are never lost as untouched", () => {
  it("preserves skadisScrewHoles: false through open_group -> update_object -> close_group in LayerlingEditor", async () => {
    const editor = await openEditor();
    const skRes = await editor.run("create_shape", { kind: "skadis", skadisPart: "board", x: 0, z: 0, width: 80, depth: 5, height: 80 });
    expect(skRes.ok).toBe(true);
    const skId = (skRes.data!.object as { id: string }).id;
    const boxId = ((await editor.run("create_shape", { kind: "box", x: 60, z: 0, width: 16, depth: 16, height: 16 })).data!.object as { id: string }).id;
    const bundleId = ((await editor.run("bundle_objects", { ids: [skId, boxId] })).data!.object as { id: string }).id;

    expect((await editor.run("open_group", { id: bundleId })).ok).toBe(true);
    const opened = await editor.getScene();
    const skPart = opened.rawShapes.find((s) => s.kind === "skadis")!;
    expect(skPart.skadisScrewHoles).toBeUndefined();

    expect((await editor.run("update_object", { id: skPart.id, skadisScrewHoles: false })).ok).toBe(true);
    expect((await editor.run("close_group", {})).ok).toBe(true);

    const closed = (await editor.getScene()).rawShapes.find((s) => s.id === bundleId)!;
    const skAfter = closed.groupedShapes?.find((c) => c.kind === "skadis");
    expect(skAfter?.skadisScrewHoles).toBe(false);
  });

  it("detects every true-default boolean flipped from undefined to false in both openGroupSave and groupMarks", () => {
    const cases: Array<{ label: string; child: WorkplaneShape; mutate: (p: WorkplaneShape) => WorkplaneShape }> = [
      {
        label: "skadisScrewHoles",
        child: canonicalizeShape({ ...makeBox("s", -10), kind: "skadis", skadisPart: "board", width: 80, depth: 5, height: 80 }),
        mutate: (p) => ({ ...p, skadisScrewHoles: false }),
      },
      {
        label: "wormThroated",
        child: canonicalizeShape({ ...makeBox("w", -10), kind: "gear", gearType: "wormWheel" }),
        mutate: (p) => ({ ...p, wormThroated: false }),
      },
      {
        label: "hingeScrewCountersink",
        child: canonicalizeShape({ ...makeBox("h", -10), kind: "hinge", hingeScrewHoles: 2 }),
        mutate: (p) => ({ ...p, hingeScrewCountersink: false }),
      },
      {
        label: "archPartOpenPanes",
        child: canonicalizeShape({ ...makeBox("ap", -10), kind: "archPart", archPartModel: "window-classic" }),
        mutate: (p) => ({ ...p, archPartOpenPanes: false }),
      },
      {
        label: "archPartBevel",
        child: canonicalizeShape({ ...makeBox("ap2", -10), kind: "archPart", archPartModel: "window-classic" }),
        mutate: (p) => ({ ...p, archPartBevel: false }),
      },
      {
        label: "threadQualityAuto",
        child: canonicalizeShape({ ...makeBox("th", -10), kind: "thread" }),
        mutate: (p) => ({ ...p, threadQualityAuto: false }),
      },
      {
        label: "nested group multicolor",
        child: makeGroup([makeBox("n1", -5), makeBox("n2", 5, { color: "#2244cc" })], { id: "inner-grp" }),
        mutate: (p) => ({ ...p, multicolor: false }),
      },
      {
        label: "nested object boolean undefined -> false",
        child: makeBox("ld", -10, { lidFor: { body: "b1", options: { lip: undefined } } }),
        mutate: (p) => ({ ...p, lidFor: { body: "b1", options: { lip: false } } }),
      },
    ];

    for (const c of cases) {
      const grp = makeGroup([c.child, makeBox("b", 20)]);
      const opened = ungroupedParts(grp);
      expect(partsUntouchedForSave(grp, opened), `${c.label} untouched`).toBe(true);
      expect(partsUntouched(grp, opened), `${c.label} untouched (groupMarks)`).toBe(true);
      const edited = [c.mutate(opened[0]!), opened[1]!];
      expect(partsUntouchedForSave(grp, edited), `${c.label} edited (openGroupSave)`).toBe(false);
      expect(partsUntouched(grp, edited), `${c.label} edited (groupMarks)`).toBe(false);
    }
  });

  it("still treats false-default display flags toggled back to false (hidden/hole/transparent/shapeLocked) as untouched", () => {
    const grp = makeGroup([makeBox("a", -10), makeBox("b", 10)]);
    const opened = ungroupedParts(grp);
    const toggledBack = [
      { ...opened[0]!, hidden: false, hole: false, transparent: false, shapeLocked: false },
      opened[1]!,
    ];
    expect(partsUntouchedForSave(grp, toggledBack)).toBe(true);
    expect(partsUntouched(grp, toggledBack)).toBe(true);
  });

  it("recognizes untouched groups from legacy .lyl / .skf fixtures", async () => {
    for (const rel of ["tests/fixtures/released-designs/v1.213.0.lyl", "tests/fixtures/version-1-project.skf"]) {
      const bytes = new Uint8Array(fs.readFileSync(path.resolve(rel)));
      const parsed = await importLylProject(bytes);
      const groups = parsed.shapes.filter((s) => s.groupedShapes?.length);
      for (const g of groups) {
        const opened = ungroupedParts({ ...g, hidden: false });
        expect(partsUntouchedForSave(g, opened), `${rel} group ${g.name}`).toBe(true);
      }
    }
  });
});
