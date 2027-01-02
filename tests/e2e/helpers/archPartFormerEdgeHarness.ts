import { beforeAll, expect, vi } from "vitest";
import { archPartNaturalSize } from "@/lib/archPartShape";
import { selectableCadModifierEdge } from "@/lib/cadModifierRuntime";
import type { CadModifierEdge, CadModifierMeshPart, CadModifierWorkerRequest, CadModifierWorkerResponse } from "@/lib/cadModifierTypes";
import { type MeshData } from "@/lib/editorMeshCore";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { makeShapeFromAsset, toolbarShapeAssets } from "@/lib/shapeCatalog";
import type { WorkplaneShape } from "@/types/layerling";

vi.mock("@/lib/cadModifierRuntime", async (importOriginal) => {
  const { dirname } = await import("node:path");
  const { fileURLToPath, pathToFileURL } = await import("node:url");
  return {
    ...(await importOriginal<typeof import("@/lib/cadModifierRuntime")>()),
    CAD_MODIFIER_RUNTIME_BASE: pathToFileURL(dirname(fileURLToPath(import.meta.resolve("occt-wasm")))).href,
  };
});
vi.mock("occt-wasm", async (importOriginal) => {
  const { dirname, join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const occtDir = dirname(fileURLToPath(import.meta.resolve("occt-wasm")));
  const original = await importOriginal<typeof import("occt-wasm")>();
  const init = original.OcctKernel.init.bind(original.OcctKernel);
  original.OcctKernel.init = ((options: object) => init({ ...options, wasm: join(occtDir, "occt-wasm.wasm") })) as typeof original.OcctKernel.init;
  return original;
});

type Self = { postMessage: (message: unknown) => void; onmessage: ((event: { data: CadModifierWorkerRequest }) => Promise<void>) | null };
const replies: CadModifierWorkerResponse[] = [];
const self: Self = { postMessage: (message) => replies.push(message as CadModifierWorkerResponse), onmessage: null };
(globalThis as unknown as { self: Self }).self = self;

beforeAll(async () => {
  vi.stubGlobal("WebAssembly", WebAssembly);
  const { default: Module } = await import("manifold-3d");
  const manifold = await Module();
  manifold.setup();
  rememberManifoldRuntime(manifold);
  await import("@/workers/cadModifier.worker");
});

let requestId = 0;
export async function edgesOf(mesh: MeshData): Promise<CadModifierEdge[]> {
  requestId += 1;
  replies.length = 0;
  const part = { positions: new Float32Array(mesh.vertices.flat()), indices: new Uint32Array(mesh.faces.flat()) } as CadModifierMeshPart;
  await self.onmessage!({ data: { type: "prepare", parts: [part], sharpAngle: 25, requestId } as CadModifierWorkerRequest });
  return (replies.find((entry) => entry.type === "ready") as unknown as { edges: CadModifierEdge[] }).edges;
}

/** A part as version 1.207.0 stored it. */
export const archPart = (archPartModel: string, archPartRoofAngle?: number, more: Partial<WorkplaneShape> = {}) => {
  const fields = { archPartModel, ...(archPartRoofAngle ? { archPartRoofAngle } : {}) };
  return { ...makeShapeFromAsset(toolbarShapeAssets.find((asset) => asset.kind === "archPart")!), ...archPartNaturalSize(fields), ...fields, hole: false, ...more } as WorkplaneShape;
};

/** How far the ends and middle of an edge lie from the other edge's points and middle, at most. */
const apart = (a: CadModifierEdge, b: CadModifierEdge) => {
  const middle = (edge: CadModifierEdge) => [0, 1, 2].map((axis) => (edge.points[axis] + edge.points[edge.points.length - 3 + axis]) / 2);
  const [p, q] = [middle(a), middle(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};

/** Next to no number names the edge it did: following them would pick wrong edges. */
export const expectOtherEdges = (former: CadModifierEdge[], today: CadModifierEdge[]) => {
  const pickable = former.filter((edge) => selectableCadModifierEdge(edge, 25));
  const kept = pickable.filter((edge) => { const now = today.find((other) => other.id === edge.id); return now && apart(edge, now) <= 0.05; });
  expect(pickable.length).toBeGreaterThan(0);
  expect(kept.length / pickable.length).toBeLessThan(0.1);
};

export const historyEntry = (before: WorkplaneShape, more: { exactNumbered?: true; createdAt?: number } = {}) => ({
  feature: more.exactNumbered ? { exactNumbered: true as const } : {},
  before,
  createdAt: more.createdAt,
});

export const PLAIN_DAY = Date.UTC(2026, 11, 21);
export const OVERLAPPED_DAY = Date.UTC(2026, 11, 23);
export const TODAY = Date.UTC(2026, 11, 24);
