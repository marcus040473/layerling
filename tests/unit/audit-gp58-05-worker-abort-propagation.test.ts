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
      if (!this.terminated) {
        this.onmessage?.({ data: buildMessage() } as MessageEvent);
        this.onmessage?.({ data: { type: "kernel", status: "ready" } } as MessageEvent);
      }
    });
  }
  postMessage() {
    // Never answers so we can verify abort terminates the worker immediately.
  }
  terminate() {
    this.terminated = true;
  }
}

describe("Audit gp58-05: design switch and cancel abort STEP/STL/OBJ import, loft, loose bricks, cookie cutter, and light letters", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    HangingWorker.instances = [];
  });

  it("aborts in-flight STEP, STL, OBJ, height-band, and loose-brick geometry worker jobs immediately on signal", async () => {
    vi.resetModules();
    vi.stubGlobal("window", {
      location: { href: "http://localhost:3000/" },
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      dispatchEvent: () => true,
    });
    vi.stubGlobal("Worker", HangingWorker);

    const gw = await import("@/lib/geometryWorker");
    const box = { id: "b1", name: "Box", kind: "box" as const, color: "#fff", x: 0, z: 0, size: 10, width: 10, depth: 10, height: 10, rotation: 0 };

    // 1. STEP import
    const stepAc = new AbortController();
    const stepP = (gw.importedShapesFromStepOffThread as (name: string, buf: ArrayBuffer, signal?: AbortSignal) => Promise<unknown>)("part.step", new ArrayBuffer(8), stepAc.signal);
    await new Promise((r) => setTimeout(r, 10));
    stepAc.abort();
    await expect(stepP).rejects.toMatchObject({ name: "AbortError" });
    expect(HangingWorker.instances.every((w) => w.terminated)).toBe(true);

    // 2. STL import
    const stlAc = new AbortController();
    const stlP = (gw.importedShapeFromStlOffThread as (name: string, buf: ArrayBuffer, opts?: object, signal?: AbortSignal) => Promise<unknown>)("part.stl", new ArrayBuffer(8), {}, stlAc.signal);
    await new Promise((r) => setTimeout(r, 10));
    stlAc.abort();
    await expect(stlP).rejects.toMatchObject({ name: "AbortError" });
    expect(HangingWorker.instances.every((w) => w.terminated)).toBe(true);

    // 3. OBJ import
    const objAc = new AbortController();
    const objP = (gw.importedShapesFromObjOffThread as (name: string, text: string, mtl: string[], p?: object, signal?: AbortSignal) => Promise<unknown>)("part.obj", "v 0 0 0", [], {}, objAc.signal);
    await new Promise((r) => setTimeout(r, 10));
    objAc.abort();
    await expect(objP).rejects.toMatchObject({ name: "AbortError" });
    expect(HangingWorker.instances.every((w) => w.terminated)).toBe(true);

    // 4. Loose bricks
    const bricksAc = new AbortController();
    const bricksP = (gw.looseBricksOffThread as (pos: Float64Array, settings: object, signal?: AbortSignal) => Promise<unknown>)(
      new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      { pattern: "bricks", depth: 1, scale: 10, faces: ["front"], masks: [] },
      bricksAc.signal,
    );
    await new Promise((r) => setTimeout(r, 10));
    bricksAc.abort();
    await expect(bricksP).rejects.toMatchObject({ name: "AbortError" });
    expect(HangingWorker.instances.every((w) => w.terminated)).toBe(true);

    // 5. Height bands
    const bandsAc = new AbortController();
    const bandsP = (gw.splitShapeIntoHeightBandsOffThread as (s: typeof box, plan: object, signal?: AbortSignal) => Promise<unknown>)(box, { cuts: [] }, bandsAc.signal);
    await new Promise((r) => setTimeout(r, 10));
    bandsAc.abort();
    await expect(bandsP).rejects.toMatchObject({ name: "AbortError" });
    expect(HangingWorker.instances.every((w) => w.terminated)).toBe(true);
  });

  it("aborts in-flight sketchCad loft and prism builds immediately on signal", async () => {
    vi.resetModules();
    vi.stubGlobal("window", {
      location: { href: "http://localhost:3000/" },
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      dispatchEvent: () => true,
    });
    vi.stubGlobal("Worker", HangingWorker);

    const sketchCad = await import("@/lib/editorSketchCad");
    const profile = {
      points: [{ id: "p1", x: 0, z: 0 }, { id: "p2", x: 10, z: 0 }, { id: "p3", x: 0, z: 10 }],
      segments: [
        { id: "s1", startId: "p1", endId: "p2", kind: "line" as const },
        { id: "s2", startId: "p2", endId: "p3", kind: "line" as const },
        { id: "s3", startId: "p3", endId: "p1", kind: "line" as const },
      ],
      images: [],
    };
    const place = { centerX: 0, centerZ: 0, x: 0, z: 0, y: 0, rotation: 0 };

    const loftAc = new AbortController();
    const loftP = (sketchCad.cadShapeFromSketchLoft as (sections: unknown[], smooth?: boolean, signal?: AbortSignal) => Promise<unknown>)(
      [{ profile, place, filled: profile }, { profile, place: { ...place, y: 10 }, filled: profile }],
      false,
      loftAc.signal,
    );
    await new Promise((r) => setTimeout(r, 10));
    loftAc.abort();
    await expect(loftP).rejects.toMatchObject({ name: "AbortError" });
    expect(HangingWorker.instances.every((w) => w.terminated)).toBe(true);

    const prismAc = new AbortController();
    const prismP = (sketchCad.cadShapeFromPrisms as (prisms: unknown[], vol: number, defl: object, signal?: AbortSignal) => Promise<unknown>)(
      [{ op: "add", profile, from: 0, to: 5 }],
      250,
      { linear: 0.1, angular: 0.2 },
      prismAc.signal,
    );
    await new Promise((r) => setTimeout(r, 10));
    prismAc.abort();
    await expect(prismP).rejects.toMatchObject({ name: "AbortError" });
    expect(HangingWorker.instances.every((w) => w.terminated)).toBe(true);
  });

  it("wires abort signals in LayerlingEditor for importModelFiles, loftSketches, makeCookieCutter, loose bricks, and light letters", () => {
    const editor = readFileSync("apps/web/src/components/LayerlingEditor.tsx", "utf8");
    const lightLetters = readFileSync("apps/web/src/lib/editorLightLetters.ts", "utf8");
    const looseBricks = readFileSync("apps/web/src/lib/editorLooseBricks.ts", "utf8");
    const brickRuin = readFileSync("apps/web/src/lib/editorBrickRuin.ts", "utf8");

    // Cookie cutter extrude helper forwards abortSignal
    const cookieStart = editor.indexOf("const makeCookieCutter = useCallback(");
    const cookieSlice = editor.slice(cookieStart, editor.indexOf("const storedCookieCutterSettings = ", cookieStart));
    expect(cookieSlice).toContain("cadShapeFromSketchProfile(profile, height, null, abortSignal)");

    // Loft passes geometryAbortRef.current?.signal
    const loftStart = editor.indexOf("const loftSketches = useCallback(");
    const loftSlice = editor.slice(loftStart, editor.indexOf("const fitGridfinityOutline = ", loftStart));
    expect(loftSlice).toContain("geometryAbortRef.current?.signal");

    // Import passes signal: geometryAbortRef.current?.signal
    const importStart = editor.indexOf("const result = await importModelFiles(selected, {");
    const importSlice = editor.slice(importStart, importStart + 1200);
    expect(importSlice).toContain("signal: geometryAbortRef.current?.signal");

    // Loose bricks in makeSurfaceTexture passes combined abort signal
    const surfaceStart = editor.indexOf("if (laysLooseBricks(settings, layers) && !source.hole) {");
    const surfaceSlice = editor.slice(surfaceStart, surfaceStart + 700);
    expect(surfaceSlice).toContain("combineAbortSignals(surfaceTextureAbortRef.current?.signal, runAbort.signal)");

    // Light letters & loose bricks & brick ruin forward signal into sketchCad / geometryWorker
    expect(lightLetters).toContain("cadShapeFromPrisms(prisms, mesh.volume, DEFLECTION, signal)");
    expect(looseBricks).toContain("looseBricksOffThread(positions, withArchPartRegions(settings, previous, shapes, positions), signal)");
    expect(brickRuin).toContain("pieceShape(cut, signal)");
  });
});
