import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * A surface texture that runs out of time used to leave its worker at work: every later texture waited behind it and
 * ran out of time as well, until the page was loaded again. The worker is ended now and the next texture gets a new one.
 */

type Posted = { requestId: number };

class FakeWorker {
  static made: FakeWorker[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  posted: Posted[] = [];
  terminated = false;
  constructor() {
    FakeWorker.made.push(this);
  }
  postMessage(message: Posted) {
    this.posted.push(message);
  }
  terminate() {
    this.terminated = true;
  }
}

describe("a surface texture that takes too long", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    FakeWorker.made = [];
    vi.stubGlobal("Worker", FakeWorker);
    vi.stubGlobal("window", { setTimeout: (run: () => void, ms: number) => setTimeout(run, ms), clearTimeout: (timer: number) => clearTimeout(timer) });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("ends its worker, moves what waited behind it onto a new worker, and keeps later textures working", async () => {
    const { textureSurfaceOffThread } = await import("@/lib/surfaceTextureShape");
    const { normalizeSurfaceTexture } = await import("@/lib/surfaceTexture");
    const settings = normalizeSurfaceTexture({});
    const soup = () => new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);

    const stuck = textureSurfaceOffThread(soup(), settings);
    const stuckFailed = expect(stuck).rejects.toThrow("The surface texture took too long");
    // A second one a minute later stays queued on the host until the first finishes or stops, so its buffer is not lost.
    await vi.advanceTimersByTimeAsync(60_000);
    const waiting = textureSurfaceOffThread(soup(), settings);
    expect(FakeWorker.made).toHaveLength(1);
    expect(FakeWorker.made[0].posted).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(60_000);
    await stuckFailed;
    expect(FakeWorker.made[0].terminated).toBe(true);

    // The waiting texture moves immediately onto a fresh worker and resolves cleanly.
    expect(FakeWorker.made).toHaveLength(2);
    expect(FakeWorker.made[1].terminated).toBe(false);
    expect(FakeWorker.made[1].posted).toHaveLength(1);
    const waitingReq = FakeWorker.made[1].posted[0];
    const waitingPos = new Float64Array(9);
    FakeWorker.made[1].onmessage?.({ data: { requestId: waitingReq.requestId, positions: waitingPos, stats: { nothing: false } } });
    await expect(waiting).resolves.toMatchObject({ positions: waitingPos });

    // A later texture reuses the healthy new worker and comes back.
    const next = textureSurfaceOffThread(soup(), settings);
    expect(FakeWorker.made).toHaveLength(2);
    const request = FakeWorker.made[1].posted[1];
    const positions = new Float64Array(9);
    FakeWorker.made[1].onmessage?.({ data: { requestId: request.requestId, positions, stats: { nothing: false } } });
    await expect(next).resolves.toMatchObject({ positions });
    // No stale timer fires later on the healthy worker.
    await vi.advanceTimersByTimeAsync(200_000);
    expect(FakeWorker.made[1].terminated).toBe(false);
  });
});
