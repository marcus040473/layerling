import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
import { getManifoldRuntime } from "@/lib/editorMeshCore";
import { LID_HINGE_SIDES, lidForShapes, normalizeLidOptions, type LidHingeSide } from "@/lib/lidTool";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { libraryShapeAssets, makeShapeFromAsset } from "@/lib/shapeCatalog";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

// Manifold loads its wasm relative to the page; in node that is the public folder.
(globalThis as unknown as { window: unknown }).window = {
  location: { href: pathToFileURL(resolve("apps/web/public") + "/").href },
};

let roundBox: WorkplaneShape;

beforeAll(async () => {
  const runtime = await getManifoldRuntime();
  rememberManifoldRuntime(runtime);
  const cylinder = libraryShapeAssets.find((asset) => asset.id === "cylinder")!;
  const outer = canonicalizeShape({
    ...makeShapeFromAsset(cylinder, { x: 0, z: 0 }),
    width: 60,
    depth: 60,
    height: 30,
  });
  const inner = canonicalizeShape({
    ...makeShapeFromAsset(cylinder, { x: 0, z: 0, elevation: 2 }),
    width: 56,
    depth: 56,
    height: 30,
    hole: true,
  });
  const { group } = await buildGroupedShapeFromSelection([outer, inner], Number.POSITIVE_INFINITY);
  if (!group) throw new Error("failed to build round test box");
  roundBox = group;
});

/** Expected centre direction of the single bump opposite the hinge in scene (x, z) coordinates (+x right, +z front). */
const OPPOSITE_SCENE_XZ: Record<LidHingeSide, readonly [number, number]> = {
  back: [0, 1],
  front: [0, -1],
  left: [1, 0],
  right: [-1, 0],
};

describe("Audit gp58-21: round hinged lid click bumps align opposite hingeSide", () => {
  it("places 1 click bump opposite the hinge on every hingeSide instead of failing with clickBumpsNoRoom on front", { timeout: 60_000 }, async () => {
    const cases: Array<readonly ["plug" | "cap", LidHingeSide]> = [
      ...LID_HINGE_SIDES.map((side) => ["plug", side] as const),
      ["cap", "front"],
      ["cap", "right"],
    ];
    for (const [type, hingeSide] of cases) {
      const result = await lidForShapes([roundBox], normalizeLidOptions({
        type,
        hinge: true,
        hingeSide,
        clickBumps: true,
        clickBumpCount: 1,
      }));
      expect(result.lid, `${type} ${hingeSide}`).not.toBeNull();
      if (!result.lid) continue;
      expect(result.clickBumps?.count, `${type} ${hingeSide}`).toBe(1);
      // The single dimple on the body must lie on the side opposite the hinge.
      const dimple = result.clickBumps!.dimples;
      const [ex, ez] = OPPOSITE_SCENE_XZ[hingeSide];
      expect(dimple.x * ex + dimple.z * ez, `${type} ${hingeSide} dimple at (${dimple.x}, ${dimple.z})`).toBeGreaterThan(20);
    }
  });

  it("places 3 click bumps symmetrically on every hingeSide for clickBumpCount=3 and keeps 3 for default clickBumpCount=0", { timeout: 60_000 }, async () => {
    for (const hingeSide of LID_HINGE_SIDES) {
      const three = await lidForShapes([roundBox], normalizeLidOptions({
        type: "plug",
        hinge: true,
        hingeSide,
        clickBumps: true,
        clickBumpCount: 3,
      }));
      expect(three.lid, `count=3 ${hingeSide}`).not.toBeNull();
      expect(three.clickBumps?.count, `count=3 ${hingeSide}`).toBe(3);

      const auto = await lidForShapes([roundBox], normalizeLidOptions({
        type: "plug",
        hinge: true,
        hingeSide,
        clickBumps: true,
        clickBumpCount: 0,
      }));
      expect(auto.lid, `count=0 ${hingeSide}`).not.toBeNull();
      expect(auto.clickBumps?.count, `count=0 ${hingeSide}`).toBe(3);
    }
  });
});
