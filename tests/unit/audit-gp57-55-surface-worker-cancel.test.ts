import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeSurfaceTexture } from "@/lib/surfaceTexture";
import { releaseIdleSurfaceTextureWorker, textureSurfaceOffThread, type SurfaceTextureWorkerRequest, type SurfaceTextureWorkerResponse } from "@/lib/surfaceTextureShape";

const editorSource = readFileSync(resolve("apps/web/src/components/LayerlingEditor.tsx"), "utf8");

class FakeSurfaceWorker {
  static instances: FakeSurfaceWorker[] = [];
  onmessage: ((event: MessageEvent<SurfaceTextureWorkerResponse>) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onmessageerror: ((event: Event) => void) | null = null;
  posted: SurfaceTextureWorkerRequest[] = [];
  terminated = false;

  constructor() {
    FakeSurfaceWorker.instances.push(this);
  }

  postMessage(data: SurfaceTextureWorkerRequest, transfer?: Transferable[]) {
    this.posted.push(data);
    // Simulate real structured-clone transfer neutering the caller's Float64Array buffer.
    if (transfer?.length) {
      const cloned = new Float64Array(data.positions);
      data.positions.fill(0);
      this.posted[this.posted.length - 1] = { ...data, positions: cloned };
    }
  }

  respond(requestId: number, positions: Float64Array) {
    if (this.terminated) return;
    this.onmessage?.({
      data: {
        requestId,
        positions,
        stats: {
          triangles: positions.length / 9,
          around: 0,
          spacing: 1,
          limited: false,
          tooDeep: false,
          nothing: false,
        },
        fill: null,
        part: null,
        under: null,
      },
    } as MessageEvent<SurfaceTextureWorkerResponse>);
  }

  terminate() {
    this.terminated = true;
  }
}

const originalWorker = globalThis.Worker;
const originalWindow = globalThis.window;

afterEach(() => {
  releaseIdleSurfaceTextureWorker();
  FakeSurfaceWorker.instances = [];
  globalThis.Worker = originalWorker;
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    globalThis.window = originalWindow;
  }
});

function installFakeWorkerEnv() {
  FakeSurfaceWorker.instances = [];
  (globalThis as { Worker: unknown }).Worker = FakeSurfaceWorker;
  (globalThis as { window: unknown }).window = {
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    dispatchEvent: vi.fn(),
  };
}

describe("audit gp57-55: surface texture worker cancels unneeded jobs without dropping needed ones", () => {
  it("terminates the active worker when its signal aborts and still runs a queued needed job with intact positions", async () => {
    installFakeWorkerEnv();
    const settings = normalizeSurfaceTexture({ pattern: "knurl" });

    const abortA = new AbortController();
    const abortB = new AbortController();
    const posA = new Float64Array([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const posB = new Float64Array([10, 20, 30, 40, 50, 60, 70, 80, 90]);

    const jobA = textureSurfaceOffThread(posA, settings, undefined, abortA.signal);
    const jobB = textureSurfaceOffThread(posB, settings, undefined, abortB.signal);

    expect(FakeSurfaceWorker.instances).toHaveLength(1);
    const firstWorker = FakeSurfaceWorker.instances[0];
    // Only the active job A is sent to the worker; B waits with its buffer intact until A finishes or aborts.
    expect(firstWorker.posted).toHaveLength(1);
    expect(firstWorker.terminated).toBe(false);

    // Design switch aborts job A while job B is still needed.
    abortA.abort();
    expect(firstWorker.terminated).toBe(true);
    await expect(jobA).rejects.toThrow();

    // A fresh worker starts immediately for job B with its intact positions.
    expect(FakeSurfaceWorker.instances).toHaveLength(2);
    const secondWorker = FakeSurfaceWorker.instances[1];
    expect(secondWorker.posted).toHaveLength(1);
    expect(Array.from(secondWorker.posted[0].positions)).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90]);

    const outB = new Float64Array([11, 21, 31, 41, 51, 61, 71, 81, 91]);
    secondWorker.respond(secondWorker.posted[0].requestId, outB);
    const resultB = await jobB;
    expect(Array.from(resultB.positions)).toEqual([11, 21, 31, 41, 51, 61, 71, 81, 91]);
  });

  it("drops an aborted queued job without disturbing the active worker", async () => {
    installFakeWorkerEnv();
    const settings = normalizeSurfaceTexture({ pattern: "knurl" });

    const abortA = new AbortController();
    const abortB = new AbortController();
    const jobA = textureSurfaceOffThread(new Float64Array([1, 2, 3, 4, 5, 6, 7, 8, 9]), settings, undefined, abortA.signal);
    const jobB = textureSurfaceOffThread(new Float64Array([9, 8, 7, 6, 5, 4, 3, 2, 1]), settings, undefined, abortB.signal);

    const firstWorker = FakeSurfaceWorker.instances[0];
    expect(firstWorker.posted).toHaveLength(1);
    abortB.abort();
    await expect(jobB).rejects.toThrow();
    expect(firstWorker.terminated).toBe(false);
    expect(FakeSurfaceWorker.instances).toHaveLength(1);

    const outA = new Float64Array([2, 3, 4, 5, 6, 7, 8, 9, 10]);
    firstWorker.respond(firstWorker.posted[0].requestId, outA);
    const resultA = await jobA;
    expect(Array.from(resultA.positions)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("wires design-switch cancellation into LayerlingEditor surface texture calls", () => {
    expect(editorSource).toContain("surfaceTextureAbortRef");
    // Every textureSurfaceOffThread call in LayerlingEditor passes an AbortSignal.
    const calls = [...editorSource.matchAll(/textureSurfaceOffThread\([^\n]+/g)];
    expect(calls.length).toBeGreaterThanOrEqual(3);
    for (const match of calls) {
      expect(match[0]).toMatch(/signal|Abort/i);
    }
  });
});
