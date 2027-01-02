import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { articulateShapes, normalizeFlexiOptions } from "@/lib/flexiJoints";
import { makeShapeFromAsset, toolbarShapeAssets } from "@/lib/shapeCatalog";
import type { WorkplaneShape } from "@/types/layerling";

(globalThis as unknown as { window: unknown }).window = { location: { href: pathToFileURL(resolve("apps/web/public") + "/").href } };

const BOX_ASSET = toolbarShapeAssets.find((a) => a.kind === "box")!;
const CYL_ASSET = toolbarShapeAssets.find((a) => a.kind === "cylinder")!;

function makeBox(id: string, w: number, d: number, h: number, x: number, z: number): WorkplaneShape {
  return {
    ...makeShapeFromAsset(BOX_ASSET),
    id,
    width: w,
    depth: d,
    height: h,
    size: Math.max(w, d),
    x,
    z,
    elevation: 0,
  } as WorkplaneShape;
}

describe("Audit gp58-25: Flexi drawn lines loose-piece error names the right line", () => {
  it("blames the line with the unhinged stretch even when another line's midpoint is closer to the loose piece", async () => {
    // C-shaped plate with a hole in its spine so 2D per-component check allows a single-hinge cut across two arms,
    // and the 3D BFS catches the unhinged cut on the second arm.
    const cArm1 = makeBox("c1", 100, 14, 5, 0, -18);
    const cArm2 = makeBox("c2", 100, 14, 5, 0, 18);
    const cBack = makeBox("cb", 20, 50, 5, -40, 0);
    const cHole: WorkplaneShape = {
      ...makeShapeFromAsset(CYL_ASSET),
      id: "ch",
      hole: true,
      width: 4,
      depth: 4,
      height: 10,
      size: 4,
      x: -40,
      z: 0,
      elevation: 0,
    } as WorkplaneShape;

    // Line 1 at x=30 has hinges on BOTH arms (midpoint at (30, 25)).
    // Line 2 at x=70 is extended to y=250 (midpoint at (70, 123), further from the loose piece at (85, 43) than Line 1's midpoint)
    // and omits the hinge on the top arm, creating a loose piece.
    const res = await articulateShapes(
      [cArm1, cArm2, cBack, cHole],
      normalizeFlexiOptions({
        bend: "fold",
        clearance: 0.4,
        swing: 45,
        lines: [
          { from: [30, -4], to: [30, 54], size: "thin", hinges: [11, 47] },
          { from: [70, -4], to: [70, 250], size: "thin", hinges: [11] },
        ],
      }),
    );
    expect(res.links).toBeNull();
    if (!res.links) {
      expect(res.errorJoint).toBe(2);
      expect(res.error).toContain("Line 2");
    }
  });
});
