import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { flatMeshSolid, hasFlatSolid } from "@/lib/cadPlanarMesh";
import { exportShapesToStep } from "@/lib/stepExport";
import type { WorkplaneShape } from "@/types/layerling";
import { initRaisedLettersEnv, type RaisedLettersEnv } from "./helpers/raisedLettersFixture";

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

describe("STEP export of a mesh that does not come out exact (raised-letters sign)", () => {
  it("writes the plate with its letters, closed and of the mesh's size", async () => {
    const body = env.raisedLetters();
    const { blob, exportedCount, skipped } = await exportShapesToStep([body]);
    expect(skipped).toEqual([]);
    expect(exportedCount).toBe(1);
    const read = env.cad.importStep(await blob.text());
    const solids = env.cad.getSubShapes(read, "solid");
    expect(solids).toHaveLength(1);
    expect(env.cad.isValid(solids[0])).toBe(true);
    const { positions, indices } = env.arrays(body);
    let volume = 0;
    for (let k = 0; k < indices.length; k += 3) {
      const [a, b, c] = [0, 1, 2].map((at) => Array.from(positions.subarray(indices[k + at] * 3, indices[k + at] * 3 + 3)));
      volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    }
    expect(Math.abs(env.cad.getVolume(solids[0]) - volume)).toBeLessThan(volume * 1e-3);
  }, 180_000);

  it("asks for the flat solid only where it has fewer faces than the mesh, and takes a closed one", () => {
    const worth = (body: WorkplaneShape) => { const { positions, indices } = env.arrays(body); return hasFlatSolid(positions, indices); };
    expect(worth(env.raisedLetters())).toBe(true);
    expect(worth(env.imported(env.man.Manifold.sphere(10, 32).scale([1.5, 1, 0.8])))).toBe(false);
    // A plate cut into more than 6,000 triangles, all of them on its six sides.
    expect(worth(env.imported(env.plate().refine(24)))).toBe(false);
    const box = env.arrays(env.imported(env.plate()));
    expect(flatMeshSolid(env.cad, box.positions, box.indices.slice(0, 33))).toBeNull();
    const whole = flatMeshSolid(env.cad, box.positions, box.indices)!;
    expect(env.cad.getVolume(whole)).toBeCloseTo(60 * 5 * 24, 3);
    expect(env.cad.subShapeCount(whole, "face")).toBe(6);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
