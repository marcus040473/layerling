import { describe, it } from "vitest";
import type { WorkplaneShape } from "@/types/layerling";
import { makeShapeFromAsset, toolbarShapeAssets } from "@/lib/shapeCatalog";
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import { holder } from "./helpers/skadisHolderHarness";
import { checkSkadisAsDrawn, skadisShape } from "./helpers/skadisHolderStepHelper";

/*
 * Grouped and stretched Nordic Box in STEP files.
 * Split from skadisHolderStep.e2e.ts so CI runs it in parallel.
 */

describe("the Nordic Box in STEP files (grouped and stretched)", () => {
  it("writes the box in a group as the group is drawn, also stretched, turned and mirrored", async () => {
    const foot = canonicalizeShape({ ...makeShapeFromAsset(toolbarShapeAssets.find((asset) => asset.kind === "box")!), id: "foot", hole: false, x: 0, z: 0, elevation: 0, width: 50, depth: 40, height: 5 } as WorkplaneShape);
    const options = holder("bin", { skadisSnapLock: true, skadisNotchLeft: true, skadisCornerRadius: 8 });
    const { group } = await buildGroupedShapeFromSelection([foot, canonicalizeShape(skadisShape(options, { id: "holder", x: 0, z: 0, elevation: 0 }))], 1_000_000);
    for (const [x, y, z] of [[1, 1, 1], [1.5, 1.5, 1.5], [1.5, 0.7, 1.4]]) {
      const stretched = canonicalizeShape({ ...group!, width: group!.width * x, height: group!.height * y, depth: group!.depth * z, rotation: 25, mirrorX: true });
      await checkSkadisAsDrawn(stretched, 0.1);
    }
  }, 120_000);
});
