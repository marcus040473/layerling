import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { BUILD_ID } from "@/lib/buildStamp";
import { DEFAULT_LID_OPTIONS } from "@/lib/lidTool";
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
    height: 30,
    rotation: 0,
  } as WorkplaneShape);

describe("Audit gp58-18: aborting a lid build terminates the geometry worker and design switch aborts makeLid", () => {
  it("terminates the worker immediately when lidForShapesOffThread is aborted even with another task pending, so the new design runs on a fresh worker", async () => {
    vi.resetModules();
    const workers: Array<{
      messages: Array<{ requestId: number; task: string }>;
      terminated: boolean;
      onmessage: ((e: MessageEvent) => void) | null;
      onerror: ((e: Event) => void) | null;
      onmessageerror: (() => void) | null;
      postMessage: (msg: { requestId: number; task: string }) => void;
      terminate: () => void;
    }> = [];

    class FakeWorker {
      messages: Array<{ requestId: number; task: string }> = [];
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
      postMessage(msg: { requestId: number; task: string }) {
        this.messages.push(msg);
      }
      terminate() {
        this.terminated = true;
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

    try {
      const gw = await import("@/lib/geometryWorker");
      const abortA = new AbortController();
      const abortB = new AbortController();

      // Design A starts a lid build while warmGeometryWorker (no signal) is also pending behind it.
      const lidA = gw.lidForShapesOffThread([makeBox("boxA")], DEFAULT_LID_OPTIONS, abortA.signal);
      gw.warmGeometryWorker();
      await new Promise((r) => setTimeout(r, 20));
      expect(workers).toHaveLength(1);
      expect(workers[0].messages.map((m) => m.task)).toEqual(["lid", "warm"]);

      // User switches designs: Design A's lid signal aborts.
      abortA.abort();
      await new Promise((r) => setTimeout(r, 20));

      // Old worker MUST be terminated immediately instead of letting Design A's lid block Design B.
      expect(workers[0].terminated).toBe(true);
      expect(workers.length).toBeGreaterThanOrEqual(2);

      // Design B immediately requests a lid on the fresh worker and succeeds on the first try.
      const lidBPromise = gw.lidForShapesOffThread([makeBox("boxB")], DEFAULT_LID_OPTIONS, abortB.signal);
      await new Promise((r) => setTimeout(r, 20));
      const fresh = workers[workers.length - 1];
      const bMsg = fresh.messages.find((m) => m.task === "lid");
      expect(bMsg).toBeDefined();
      const expectedLid = makeBox("lidB");
      fresh.onmessage?.({ data: { requestId: bMsg!.requestId, ok: true, payload: { lid: expectedLid }, buffers: [] } } as MessageEvent);
      const lidB = await lidBPromise;
      expect(lidB.lid?.id).toBe("lidB");

      void lidA;
    } finally {
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).Worker = prevWorker;
    }
  });

  it("makeLid propagates geometryAbortRef aborts to lidForShapesOffThread even when called without a panel signal", async () => {
    const src = readFileSync(path.resolve("apps/web/src/components/LayerlingEditor.tsx"), "utf8");
    const start = src.indexOf("const makeLid = useCallback(");
    const end = src.indexOf("const withLidsRemade = useCallback(", start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const body = src.slice(start, end);

    const code = ts.transpileModule(`${body}\nreturn makeLid;`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText;

    const geometryAbortRef = { current: new AbortController() };
    let capturedSignal: AbortSignal | undefined;
    const { combineAbortSignals } = await import("@/lib/hollowCallOff");
    const scope: Record<string, unknown> = {
      useCallback: (cb: unknown) => cb,
      selectedShapes: [],
      isNonSolidShape: () => false,
      bodyLocked: () => false,
      bodyLockRefusalMessage: () => "locked",
      normalizeLidOptions: (o: unknown) => ({ ...DEFAULT_LID_OPTIONS, ...(o as object) }),
      lidDefaults: () => DEFAULT_LID_OPTIONS,
      getPrinterPlay: () => 0.2,
      shapesRef: { current: [makeBox("boxA")] },
      projectShapesFingerprint: () => "fp",
      projectInfoRef: { current: { projectId: "p1" } },
      historyJumpRef: { current: 0 },
      geometryAbortRef,
      workspaceSettingsRef: { current: { accuracy: 1, units: "Metric (Default)", scale: "1:1 (millimeters)", booleanTriangleLimit: 250_000 } },
      setNotice: () => {},
      t: (k: string) => k,
      rebuildStretchedGroupRef: { current: null },
      lidTargetsWithoutCorners: async (targets: unknown) => ({ targets }),
      lidGeometryTargets: async (targets: unknown) => targets,
      combineAbortSignals,
      lidForShapesOffThread: (_targets: unknown, _options: unknown, sig?: AbortSignal) => {
        capturedSignal = sig;
        return new Promise(() => {});
      },
    };
    const proxy = new Proxy(scope, {
      has: (_t, key) => typeof key === "string" && !(key in globalThis),
      get: (target, key) => (key === Symbol.unscopables ? undefined : key in target ? target[key as string] : () => undefined),
    });
    const makeLid = new Function("scope", `with (scope) { ${code} }`)(proxy) as (
      given: unknown,
      targets: WorkplaneShape[],
    ) => Promise<{ ok: boolean; message: string }>;

    // Invoked without an explicit panel signal (as withPartsRemade and MCP make_lid do).
    const running = makeLid({}, [makeBox("boxA")]);
    await new Promise((r) => setTimeout(r, 20));

    // Switching designs aborts geometryAbortRef: makeLid must forward that abort and settle immediately!
    geometryAbortRef.current.abort();
    const outcome = await Promise.race([
      running.then((r) => ({ done: true, result: r })),
      new Promise<{ done: false }>((r) => setTimeout(() => r({ done: false }), 120)),
    ]);

    expect(capturedSignal?.aborted).toBe(true);
    expect(outcome.done).toBe(true);
    if (outcome.done) expect(outcome.result.ok).toBe(false);
  });
});
