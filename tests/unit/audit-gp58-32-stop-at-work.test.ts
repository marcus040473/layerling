import { describe, expect, it, vi } from "vitest";
import { BUILD_ID } from "@/lib/buildStamp";
import { normalizeFlexiOptions } from "@/lib/flexiJoints";
import { JIGSAW_DEFAULTS } from "@/lib/jigsawPuzzle";
import { MOLD_DEFAULTS } from "@/lib/moldTool";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

const makeBox = (id: string): WorkplaneShape =>
  canonicalizeShape({
    id,
    name: id,
    kind: "box",
    color: "#3b82f6",
    x: 0,
    z: 0,
    elevation: 0,
    size: 40,
    width: 40,
    depth: 40,
    height: 20,
    rotation: 0,
  } as WorkplaneShape);

const makeCutPair = (id: string): WorkplaneShape[] => [
  makeBox(id),
  canonicalizeShape({
    ...makeBox(`${id}-hole`),
    hole: true,
    width: 10,
    depth: 10,
    size: 10,
  } as WorkplaneShape),
];

type FakeMsg = { requestId: number; task: string; payload?: Record<string, unknown> };

async function withFakeWorkers(run: (ctx: {
  workers: Array<{
    messages: FakeMsg[];
    terminated: boolean;
    onmessage: ((e: MessageEvent) => void) | null;
    terminate: () => void;
    answerOk: (requestId: number, payload: unknown) => void;
  }>;
  gw: typeof import("@/lib/geometryWorker");
  flush: () => Promise<void>;
}) => Promise<void>) {
  vi.resetModules();
  const workers: Array<{
    messages: FakeMsg[];
    terminated: boolean;
    onmessage: ((e: MessageEvent) => void) | null;
    onerror: ((e: Event) => void) | null;
    onmessageerror: (() => void) | null;
    postMessage: (msg: FakeMsg) => void;
    terminate: () => void;
    answerOk: (requestId: number, payload: unknown) => void;
  }> = [];

  class FakeWorker {
    messages: FakeMsg[] = [];
    terminated = false;
    onmessage: ((e: MessageEvent) => void) | null = null;
    onerror: ((e: Event) => void) | null = null;
    onmessageerror: (() => void) | null = null;
    constructor() {
      workers.push(this);
      queueMicrotask(() => {
        if (!this.terminated) {
          this.onmessage?.({ data: { type: "build", build: BUILD_ID } } as MessageEvent);
        }
      });
    }
    postMessage(msg: FakeMsg) {
      this.messages.push(msg);
    }
    terminate() {
      this.terminated = true;
    }
    answerOk(requestId: number, payload: unknown) {
      this.onmessage?.({ data: { requestId, ok: true, payload, buffers: [] } } as MessageEvent);
    }
  }

  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevWorker = (globalThis as Record<string, unknown>).Worker;
  (globalThis as Record<string, unknown>).window = {
    location: { href: "http://localhost:3000/" },
    setTimeout,
    clearTimeout,
    dispatchEvent: () => true,
  };
  (globalThis as Record<string, unknown>).Worker = FakeWorker;

  const flush = () => new Promise<void>((r) => setTimeout(r, 20));
  try {
    const gw = await import("@/lib/geometryWorker");
    await run({ workers, gw, flush });
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).Worker = prevWorker;
  }
}

describe("Audit gp58-32: stopAtWork for split, flexi, jigsaw, mold, and stepExport", () => {
  const cases: Array<{
    name: string;
    task: string;
    start: (gw: typeof import("@/lib/geometryWorker"), signal: AbortSignal) => Promise<unknown>;
  }> = [
    {
      name: "split (splitShapesByPlaneOffThread)",
      task: "split",
      start: (gw, signal) =>
        gw.splitShapesByPlaneOffThread([makeBox("sA")], { axis: "x", normal: [1, 0, 0], position: 0 }, () => true, signal),
    },
    {
      name: "flexi (articulateShapesOffThread)",
      task: "flexi",
      start: (gw, signal) =>
        gw.articulateShapesOffThread([makeBox("fA")], normalizeFlexiOptions({ bend: "fold" }), signal),
    },
    {
      name: "jigsaw (jigsawShapesOffThread)",
      task: "jigsaw",
      start: (gw, signal) =>
        gw.jigsawShapesOffThread([makeBox("jA")], { ...JIGSAW_DEFAULTS }, null, signal),
    },
    {
      name: "mold (moldForShapesOffThread)",
      task: "mold",
      start: (gw, signal) =>
        gw.moldForShapesOffThread([makeBox("mA")], { ...MOLD_DEFAULTS }, signal),
    },
    {
      name: "stepExport (exportShapesToStepOffThread)",
      task: "stepExport",
      start: (gw, signal) =>
        gw.exportShapesToStepOffThread([makeBox("stepA")], signal),
    },
  ];

  for (const tc of cases) {
    it(`terminates worker immediately on abort for ${tc.name} even while another task is pending, and runs the next task cleanly`, async () => {
      await withFakeWorkers(async ({ workers, gw, flush }) => {
        const abortA = new AbortController();
        const runA = tc.start(gw, abortA.signal);
        const nextTask = gw.buildGroupedShapeOffThread(makeCutPair("next"), 100_000);
        await flush();

        expect(workers).toHaveLength(1);
        expect(workers[0].messages.map((m) => m.task)).toEqual([tc.task, "group"]);

        // Aborting the running task must terminate worker 0 immediately instead of waiting for it to finish.
        abortA.abort();
        await flush();

        expect(workers[0].terminated).toBe(true);
        expect(workers.length).toBeGreaterThanOrEqual(2);

        const fresh = workers[workers.length - 1];
        const groupMsg = fresh.messages.find((m) => m.task === "group");
        expect(groupMsg).toBeDefined();
        fresh.answerOk(groupMsg!.requestId, {
          group: makeBox("next-done"),
          booleanSelection: [],
          hasSolid: true,
          hasHole: true,
          hasImportedMesh: false,
          consumed: true,
        });

        const res = await nextTask;
        expect(res.group?.id).toBe("next-done");
        void runA;
      });
    });
  }

  it("keeps the worker when only the quiet stretch preview is called off, as every step of a drag does", async () => {
    await withFakeWorkers(async ({ workers, gw, flush }) => {
      const drag = new AbortController();
      void gw.previewStretchOffThread([makeBox("pA")], { axis: "x", normal: [1, 0, 0], position: 0 }, 10, drag.signal);
      void gw.buildGroupedShapeOffThread(makeCutPair("next"), 100_000);
      await flush();
      expect(workers[0].messages.map((m) => m.task)).toEqual(["split", "group"]);
      drag.abort();
      await flush();
      expect(workers).toHaveLength(1);
      expect(workers[0].terminated).toBe(false);
    });
  });

  it("recovers analyseMoldOffThread cleanly after an aborted mold build, while preserving warm moldMasterInWorker on normal completion", async () => {
    await withFakeWorkers(async ({ workers, gw, flush }) => {
      const targets = [makeBox("moldMaster")];

      // 1. Prime warm mold master cache via analyseMoldOffThread.
      const check1 = gw.analyseMoldOffThread(targets, { ...MOLD_DEFAULTS, wall: 4 });
      await flush();
      expect(workers).toHaveLength(1);
      const firstCheckMsg = workers[0].messages[0];
      expect(firstCheckMsg.task).toBe("moldCheck");
      expect(firstCheckMsg.payload?.targets).toBeDefined();
      workers[0].answerOk(firstCheckMsg.requestId, { analysis: { ok: true }, notes: [] });
      await check1;

      // 2. Normal (non-aborted) mold build completes on the same worker -> warm cache stays intact!
      const moldOk = gw.moldForShapesOffThread(targets, { ...MOLD_DEFAULTS, wall: 4 });
      await flush();
      const moldMsg1 = workers[0].messages[1];
      expect(moldMsg1.task).toBe("mold");
      workers[0].answerOk(moldMsg1.requestId, { parts: [makeBox("moldPart1")], notes: [] });
      await moldOk;
      expect(workers[0].terminated).toBe(false);
      expect(workers).toHaveLength(1);

      // Subsequent analyseMoldOffThread hits the warm cache without re-sending targets.
      const check2 = gw.analyseMoldOffThread(targets, { ...MOLD_DEFAULTS, wall: 5 });
      await flush();
      const warmCheckMsg = workers[0].messages[2];
      expect(warmCheckMsg.task).toBe("moldCheck");
      expect(warmCheckMsg.payload?.targets).toBeUndefined();
      workers[0].answerOk(warmCheckMsg.requestId, { analysis: { ok: true }, notes: [] });
      await check2;

      // 3. Now start a mold build AND queue a warm analyseMoldOffThread behind it, then abort the mold build.
      const abortMold = new AbortController();
      const moldAborted = gw.moldForShapesOffThread(targets, { ...MOLD_DEFAULTS, wall: 5 }, abortMold.signal);
      const check3 = gw.analyseMoldOffThread(targets, { ...MOLD_DEFAULTS, wall: 6 });
      await flush();
      expect(workers[0].messages.slice(3).map((m) => m.task)).toEqual(["mold", "moldCheck"]);

      abortMold.abort();
      await flush();
      expect(workers[0].terminated).toBe(true);
      expect(workers).toHaveLength(2);

      // Fresh worker receives the cached moldCheck without targets, answers { missing: true }, and analyseMoldOffThread retries with targets.
      const w1 = workers[1];
      expect(w1.messages[0]?.task).toBe("moldCheck");
      expect(w1.messages[0]?.payload?.targets).toBeUndefined();
      w1.answerOk(w1.messages[0].requestId, { missing: true });
      await flush();

      expect(w1.messages[1]?.task).toBe("moldCheck");
      expect(w1.messages[1]?.payload?.targets).toBeDefined();
      w1.answerOk(w1.messages[1].requestId, { analysis: { ok: true, recovered: true }, notes: [] });
      const recovered = await check3;
      expect(recovered.analysis).toMatchObject({ ok: true, recovered: true });
      void moldAborted;
    });
  });
});
