import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildMessage } from "@/lib/buildStamp";

class HangingWorker {
  static instances: HangingWorker[] = [];
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  onmessageerror: ((e: MessageEvent) => void) | null = null;
  terminated = false;
  constructor() {
    HangingWorker.instances.push(this);
    queueMicrotask(() => {
      if (!this.terminated) this.onmessage?.({ data: buildMessage() } as MessageEvent);
    });
  }
  postMessage() {
    // Deliberately never replies so the request stays in flight until aborted.
  }
  terminate() {
    this.terminated = true;
  }
}

describe("Audit gp58-05: Match Threads settles and clears busy state when cancelled", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    HangingWorker.instances = [];
  });

  it("races buildGroupedShapeOffThread against combined.signal so Cancel runs catch/finally and clears matchThreadsBusy", () => {
    const editor = readFileSync("apps/web/src/components/LayerlingEditor.tsx", "utf8");
    const start = editor.indexOf("const matchThreadsByIds = ");
    const end = editor.indexOf("const matchSelectedThreads = ", start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const body = editor.slice(start, end);

    // Without racing against combined.signal, buildGroupedShapeOffThread never settles on abort,
    // leaving matchThreadsBusyRef / matchThreadsBusy permanently true after clicking Cancel.
    expect(body).toContain("rejectOnAbort(");
    expect(body).toContain("buildGroupedShapeOffThread(parts, workspaceSettingsRef.current.booleanTriangleLimit, combined.signal)");
  });

  it("rejectOnAbort + buildGroupedShapeOffThread rejects immediately on Cancel, drops the hanging worker, and lets the next calculation run", async () => {
    vi.resetModules();
    vi.stubGlobal("window", {
      location: { href: "http://localhost:3000/" },
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      dispatchEvent: () => true,
    });
    vi.stubGlobal("Worker", HangingWorker);

    const gw = await import("@/lib/geometryWorker");
    const busyLog: boolean[] = [];
    const unsub = gw.subscribeGeometryBusy((b) => busyLog.push(b));

    const host = { id: "a", name: "A", kind: "box" as const, color: "#fff", x: 0, z: 0, size: 10, width: 10, depth: 10, height: 10, rotation: 0 };
    const hole = { id: "b", name: "B", kind: "box" as const, color: "#fff", x: 0, z: 0, size: 5, width: 5, depth: 5, height: 10, rotation: 0, hole: true };

    const ac = new AbortController();
    const pending = gw.rejectOnAbort(
      gw.buildGroupedShapeOffThread([host, hole], 500_000, ac.signal),
      ac.signal,
    );

    // Wait a tick for worker startup + postMessage
    await new Promise((r) => setTimeout(r, 10));
    expect(busyLog.at(-1)).toBe(true);

    ac.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(busyLog.at(-1)).toBe(false);
    expect(HangingWorker.instances.every((w) => w.terminated)).toBe(true);

    // Next calculation works on a fresh worker
    const nextAc = new AbortController();
    const nextPending = gw.rejectOnAbort(
      gw.buildGroupedShapeOffThread([host, hole], 500_000, nextAc.signal),
      nextAc.signal,
    );
    await new Promise((r) => setTimeout(r, 10));
    const fresh = HangingWorker.instances.at(-1)!;
    expect(fresh.terminated).toBe(false);
    expect(HangingWorker.instances.length).toBeGreaterThanOrEqual(2);
    nextAc.abort();
    await expect(nextPending).rejects.toMatchObject({ name: "AbortError" });

    unsub();
  });
});
