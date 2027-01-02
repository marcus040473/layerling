import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { exportShapesToStep, StepExportEmptyError } from "@/lib/stepExport";
import { packValue, unpackValue } from "@/lib/geometryTransfer";
import { stepNothingMessage } from "@/lib/stepSkipNote";
import { initRaisedLettersEnv, slowClock, type RaisedLettersEnv } from "./helpers/raisedLettersFixture";

const manifold = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/editorMeshCore")>()),
  getManifoldRuntime: () => manifold.runtime,
}));

vi.mock("@/lib/brepKernel", async () => {
  const brep = await import("brepjs");
  const { OcctKernel } = await import("occt-wasm");
  const wasm = join(dirname(fileURLToPath(import.meta.resolve("occt-wasm"))), "occt-wasm.wasm");
  let ready: Promise<typeof brep> | null = null;
  let raw: Awaited<ReturnType<typeof OcctKernel.init>> | null = null;
  return {
    occtKernel: () => raw,
    dropOcctKernel: () => undefined,
    loadBrepWithOcct: () =>
      (ready ??= (async () => {
        const kernel = await OcctKernel.init({ wasm });
        raw = kernel;
        brep.registerKernel("occt-wasm", brep.OcctWasmAdapter.fromKernel(kernel));
        return brep;
      })()),
  };
});

let env: RaisedLettersEnv;

beforeAll(async () => {
  env = await initRaisedLettersEnv();
  manifold.runtime = Promise.resolve(env.man);
}, 60_000);

describe("STEP export of a mesh that does not come out exact (free-form skips)", () => {
  it("says of the bolt that it is mostly free-form, not only that there is nothing to write", async () => {
    const body = env.bolt();
    slowClock();
    const error = await exportShapesToStep([body]).then(() => null, (thrown: unknown) => thrown).finally(() => vi.restoreAllMocks());
    expect(error).toBeInstanceOf(StepExportEmptyError);
    expect((error as StepExportEmptyError).skipped.map(({ name, code }) => ({ name, code }))).toEqual([{ name: "Bolt", code: "freeform" }]);
    const message = stepNothingMessage(error, [body])!;
    expect(message).toContain("Bolt");
    expect(message).toContain("free-form");
  }, 180_000);

  it("the worker answers with what was left out, as an error would arrive without it", async () => {
    const replies: Array<{ requestId?: number; ok?: boolean; payload?: unknown; buffers?: ArrayBufferLike[] }> = [];
    const self = { postMessage: (message: (typeof replies)[number]) => replies.push(message), onmessage: null as ((event: unknown) => void) | null };
    vi.stubGlobal("self", self);
    await import("@/workers/geometry.worker");
    slowClock();
    const packed = packValue({ shapes: [env.imported(env.man.Manifold.sphere(10, 48).scale([1.5, 1, 0.8]), "Pebble")] });
    self.onmessage!({ data: { requestId: 7, task: "stepExport", language: "en", assetBase: "", payload: packed.value, buffers: packed.buffers } });
    const reply = await vi.waitFor(() => replies.find((entry) => entry.requestId === 7) ?? Promise.reject(new Error("no answer yet")), { timeout: 60_000, interval: 50 });
    expect(reply).toMatchObject({ ok: true });
    expect(unpackValue(reply.payload as never, reply.buffers as never)).toMatchObject({ text: "", exportedCount: 0, skipped: [{ name: "Pebble", code: "freeform" }] });
  }, 120_000);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
