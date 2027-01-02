import { beforeAll, describe, expect, it } from "vitest";
import manifoldModule from "manifold-3d";
import { brickNaturalSize, brickSettings } from "@/lib/brick";
import { brickManifold, clearBrickGeometryCache } from "@/lib/brickGeometry";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { libraryShapeAssets, makeShapeFromAsset } from "@/lib/shapeCatalog";

let rt: Awaited<ReturnType<typeof manifoldModule>>;

beforeAll(async () => {
  rt = await manifoldModule();
  rt.setup();
  rememberManifoldRuntime(rt);
});

function makeBrick(assetId: string, length: number, width: number) {
  const asset = libraryShapeAssets.find((entry) => entry.id === assetId)!;
  return brickSettings({ ...makeShapeFromAsset(asset), brickLength: length, brickWidth: width });
}

function checkBrick(assetId: string, length: number, width: number, maxMs: number) {
  clearBrickGeometryCache();
  const settings = makeBrick(assetId, length, width);
  const natural = brickNaturalSize(settings);
  const t0 = performance.now();
  const solid = brickManifold(rt, settings);
  const status = solid.status();
  const vol = solid.volume();
  const box = solid.boundingBox();
  const comps = solid.decompose();
  const elapsed = performance.now() - t0;
  comps.forEach((c) => c.delete());
  solid.delete();

  expect(status).toBe("NoError");
  expect(comps.length).toBe(1);
  expect(vol).toBeGreaterThan(0);
  // Kernel frame is z up, y = -z; box extents match brickNaturalSize.
  expect(box.max[0] - box.min[0]).toBeCloseTo(natural.width, 3);
  expect(box.max[1] - box.min[1]).toBeCloseTo(natural.depth, 3);
  expect(box.max[2] - box.min[2]).toBeCloseTo(natural.height, 3);
  expect(elapsed, `${assetId} ${length}x${width} took ${elapsed.toFixed(0)} ms`).toBeLessThan(maxMs);
}

describe("Audit gp58-20: large clamping bricks (>= 16x16 up to 48x48) build quickly and cleanly", () => {
  it("builds 16x16 pinHole and 32x32 brick/slopeFlat quickly", () => {
    checkBrick("brick-pinHole", 16, 16, 1500);
    checkBrick("brick", 32, 32, 2000);
    checkBrick("brick-slopeFlat", 32, 32, 2000);
  }, 30_000);

  it.each<[string, number, number]>([
    ["brick-baseplate", 48, 48],
    ["brick", 48, 48],
    ["brick-door", 48, 48],
    ["brick-slopeFlat", 48, 48],
    ["brick-pinHole", 48, 48],
  ])("builds %s %dx%d watertight within budget", (assetId, length, width) => {
    checkBrick(assetId, length, width, 5000);
  }, 30_000);
});
