// @vitest-environment jsdom
import path from "node:path";
import { pathToFileURL } from "node:url";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getManifoldRuntime, meshForShape, setManifoldAssetBase } from "@/lib/editorMeshCore";
import { partsUntouchedForSave } from "@/lib/openGroupSave";
import { loadTextFonts } from "@/lib/textFonts";
import { ungroupedParts } from "@/lib/ungroupAllLevels";
import { canonicalizeShape, shapeDepth, shapeWidth } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

/*
 * Audit gp58-30: opening a stretched group/bundle, leaving its parts untouched,
 * and clicking Done ("Fertig") must return the exact original group (matching
 * save-while-open), while edits inside the group and resize-keeping-parts (#526)
 * still rebuild from parts.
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

function meshVolume(mesh: { vertices: readonly [number, number, number][]; faces: readonly [number, number, number][] }) {
  let vol = 0;
  for (const [ia, ib, ic] of mesh.faces) {
    const a = mesh.vertices[ia], b = mesh.vertices[ib], c = mesh.vertices[ic];
    if (!a || !b || !c) continue;
    vol += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return Math.abs(vol);
}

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
    projectId: "p-gp58-30", projectName: "UntouchedDone", projectRevision: 1, initialShapes: initial,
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

describe("Audit gp58-30: Done on untouched open group preserves exact group", () => {
  it("keeps stretched cone+tube bundle identical after open_group -> close_group (seed 4002)", async () => {
    const editor = await openEditor();
    const tubeId = ((await editor.run("create_shape", { kind: "tube", x: 4, z: 8, elevation: 4, width: 20, depth: 20, height: 20 })).data!.object as { id: string }).id;
    const coneId = ((await editor.run("create_shape", { kind: "cone", x: 4, z: -4, elevation: 0, width: 22, depth: 20, height: 16 })).data!.object as { id: string }).id;
    const bundleRes = await editor.run("bundle_objects", { ids: [tubeId, coneId] });
    expect(bundleRes.ok).toBe(true);
    const groupId = (bundleRes.data!.object as { id: string }).id;

    // Resize the bundle unevenly (exact seed 4002 dimensions: 22x32x24 -> 20x30x22)
    expect((await editor.run("update_object", { id: groupId, width: 20, depth: 30, height: 22 })).ok).toBe(true);
    const before = (await editor.getScene()).rawShapes.find((s) => s.id === groupId)!;
    const volBefore = meshVolume(meshForShape(before));

    // Open and immediately click Done without changing anything
    expect((await editor.run("open_group", { id: groupId })).ok).toBe(true);
    expect((await editor.run("close_group", {})).ok).toBe(true);

    const after = (await editor.getScene()).rawShapes.find((s) => s.id === groupId)!;
    const volAfter = meshVolume(meshForShape(after));
    expect(Math.abs(volAfter - volBefore)).toBeLessThan(0.01);
    expect(after.groupedBaseWidth).toBe(before.groupedBaseWidth);
    expect(after.groupedBaseDepth).toBe(before.groupedBaseDepth);
    expect(after.groupedBaseHeight).toBe(before.groupedBaseHeight);
  });

  it("still rebuilds when a part is edited inside the open group, and still rebuilds keepParts (#526) on resize", async () => {
    const editor = await openEditor();
    // 1. Stretched group edited while open -> must rebuild
    const tubeId = ((await editor.run("create_shape", { kind: "tube", x: 0, z: 0, width: 20, depth: 20, height: 20 })).data!.object as { id: string }).id;
    const boxId = ((await editor.run("create_shape", { kind: "box", x: 30, z: 0, width: 16, depth: 16, height: 16 })).data!.object as { id: string }).id;
    const grpId = ((await editor.run("group_objects", { ids: [tubeId, boxId] })).data!.object as { id: string }).id;
    expect((await editor.run("update_object", { id: grpId, width: 70 })).ok).toBe(true);
    const beforeEdit = (await editor.getScene()).rawShapes.find((s) => s.id === grpId)!;

    expect((await editor.run("open_group", { id: grpId })).ok).toBe(true);
    const opened = await editor.getScene();
    const partId = opened.openGroups![0].partIds[1];
    const part = opened.rawShapes.find((s) => s.id === partId)!;
    expect((await editor.run("update_object", { id: partId, x: part.x + 12 })).ok).toBe(true);
    expect((await editor.run("close_group", {})).ok).toBe(true);
    const afterEdit = (await editor.getScene()).rawShapes.find((s) => s.id === grpId)!;
    expect(shapeWidth(afterEdit)).toBeGreaterThan(shapeWidth(beforeEdit) + 5);

    // 2. Group with groupResize="keepParts" (#526) resized -> rebuildGroupFromParts must still rebuild it
    const hostId = ((await editor.run("create_shape", { kind: "box", x: 0, z: 60, width: 40, depth: 30, height: 16 })).data!.object as { id: string }).id;
    const holeId = ((await editor.run("create_shape", { kind: "cylinder", x: 0, z: 60, width: 10, depth: 10, height: 20, hole: true })).data!.object as { id: string }).id;
    const kpId = ((await editor.run("group_objects", { ids: [hostId, holeId] })).data!.object as { id: string }).id;
    expect((await editor.run("update_object", { id: kpId, groupResize: "keepParts" })).ok).toBe(true);
    expect((await editor.run("update_object", { id: kpId, width: 70 })).ok).toBe(true);
    const kpAfter = (await editor.getScene()).rawShapes.find((s) => s.id === kpId)!;
    // After keepParts rebuild, groupedBaseWidth matches the new width (70) and the hole stays circular (10x10)
    expect(kpAfter.groupedBaseWidth).toBeCloseTo(70, 1);
    const rebuiltHole = kpAfter.groupedShapes?.find((c) => c.hole);
    expect(rebuiltHole).toBeTruthy();
    expect(shapeWidth(rebuiltHole!)).toBeCloseTo(10, 1);
    expect(shapeDepth(rebuiltHole!)).toBeCloseTo(10, 1);
  });

  it("recognizes untouched parts with cross-body links across separate ungroup UUIDs", () => {
    const baseBox = canonicalizeShape({
      id: "box-1", name: "Box", kind: "box", color: "#cc8844",
      x: 0, z: 0, elevation: 0, size: 20, width: 20, depth: 20, height: 20,
      rotation: 0, rotationX: 0, rotationZ: 0,
    });
    const linkedLid = canonicalizeShape({
      id: "lid-1", name: "Lid", kind: "box", color: "#3b82f6",
      x: 0, z: 0, elevation: 20, size: 20, width: 20, depth: 20, height: 4,
      rotation: 0, rotationX: 0, rotationZ: 0,
      lidFor: { body: "box-1", style: "flat", clearance: 0.2, wall: 2, lip: 2, parts: ["box-1"] },
      surfaceFillOf: "box-1",
    });
    const bundle = canonicalizeShape({
      id: "grp-linked", name: "Bundle", kind: "box", color: "#cc8844",
      groupOperation: "bundle",
      x: 0, z: 0, elevation: 0, size: 30, width: 30, depth: 20, height: 24,
      groupedBaseWidth: 20, groupedBaseDepth: 20, groupedBaseHeight: 24,
      rotation: 0, rotationX: 0, rotationZ: 0,
      groupedShapes: [baseBox, linkedLid],
    });
    // First open generates one set of `-ungroup-<uuid>` ids; partsUntouchedForSave generates a second set internally.
    const openedParts = ungroupedParts(bundle);
    expect(partsUntouchedForSave(bundle, openedParts)).toBe(true);
  });
});
