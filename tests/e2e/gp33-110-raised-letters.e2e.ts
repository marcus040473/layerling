import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { initRaisedLettersEnv, type RaisedLettersEnv } from "./helpers/raisedLettersFixture";

/**
 * A plate with raised letters and a threaded bolt, both read from an STL (cross-check of the import ways, findings 2
 * and 4). The mesh-repair and STEP-export describe blocks live in gp33-110-raised-letters-repair.e2e.ts,
 * gp33-110-raised-letters-step-sign.e2e.ts and gp33-110-raised-letters-step-freeform.e2e.ts so CI runs them in parallel.
 */

let env: RaisedLettersEnv;

beforeAll(async () => {
  env = await initRaisedLettersEnv();
}, 60_000);

describe("the edge tool's look for round faces ends where nothing can come of it", () => {
  it("raised letters whose strips do not close are not sewn again from their triangles", () => {
    const { result, shells } = env.rebuilt(env.raisedLetters(), { requireCurved: true });
    expect(result).toBeNull();
    expect(shells).toBe(1);
  }, 120_000);

  it("a body that is free-form at two tolerances is not cut at a third", () => {
    const { result, tolerances } = env.rebuilt(env.imported(env.man.Manifold.sphere(10, 64).scale([1.5, 1, 0.8])), { requireCurved: true });
    expect(result).toBeNull();
    expect(tolerances).toBe(2);
  }, 120_000);

  it("a letter whose strips do close keeps its round faces", () => {
    const { result } = env.rebuilt(env.imported(env.plate().add(env.solidOf(env.letters("O"), 4.5))), { requireCurved: true });
    expect(result!.report.cylinder).toBeGreaterThan(20);
    expect(result!.report.facets).toBe(0);
  }, 120_000);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
