import { describe, expect, it, vi } from "vitest";
import type { WorkplaneShape } from "@/types/layerling";
import { cad, stepBody, stepSourceForShape } from "./exactBodyChecks";
import { makeShapeFromAsset, toolbarShapeAssets } from "@/lib/shapeCatalog";
import { cadModifierEnclosureForShape, hasExactSinceMeshNumberedPart } from "@/lib/cadProfileExtrusion";
import { holder } from "./helpers/skadisHolderHarness";
import { skadisMeshVolume, skadisShape } from "./helpers/skadisHolderStepHelper";

/*
 * Nordic Box and Nordic Cup in STEP files (core export, loose insert, cup hole, error fallback, edge-tool route).
 * Placement and grouped-stretch checks live in skadisHolderStepPlacement.e2e.ts,
 * skadisHolderStepPlacementSmall.e2e.ts, skadisHolderStepGroupsBin.e2e.ts and skadisHolderStepGroupsCup.e2e.ts
 * so CI runs them in parallel.
 */

/** Set, the builder of the exact bodies fails, as the kernel does on a body it cannot build. */
const builder = vi.hoisted(() => ({ fails: false }));
vi.mock("@/lib/skadisSolid", async (original) => {
  const real = await original<typeof import("@/lib/skadisSolid")>();
  return { ...real, skadisPartSolid: (...args: Parameters<typeof real.skadisPartSolid>) => {
    if (builder.fails) throw new Error("The box came out as 2 solids or is not valid");
    return real.skadisPartSolid(...args);
  } };
});

describe("the Nordic Box and the Nordic Cup in STEP files", () => {
  const box = holder("bin", { skadisDividersX: 1, skadisSnapLock: true });
  const cup = holder("cup", { skadisNotchFront: true });

  it.each([["box", box], ["cup", cup]] as const)("writes the %s, turned and mirrored too", async (_, options) => {
    for (const changes of [{}, { rotation: 30, rotationX: 20, mirrorX: true, elevation: 4 }]) {
      const part = skadisShape(options, changes);
      expect(stepSourceForShape(part)).toBe("enclosure");
      const solid = await stepBody([part]);
      expect(cad.isValid(solid)).toBe(true);
      expect(Math.abs(cad.getVolume(solid) / skadisMeshVolume(options) - 1)).toBeLessThan(0.003);
    }
  }, 60_000);

  it("writes a box with its loose insert, and a cup as a hole, on the plate and in a group", async () => {
    const loose = holder("bin", { skadisDividersX: 2, skadisDividersZ: 1, skadisDividerInsert: true });
    expect(Math.abs(cad.getVolume(await stepBody([skadisShape(loose)])) / skadisMeshVolume(loose) - 1)).toBeLessThan(0.003);
    // The block stands round the whole cup, so it loses exactly the cup.
    const block = { ...makeShapeFromAsset(toolbarShapeAssets.find((asset) => asset.kind === "box")!), hole: false, x: 0, z: 0, elevation: 0, width: 100, depth: 100, height: 60 } as WorkplaneShape;
    const hole = skadisShape(cup, { x: 0, z: 0, elevation: 5, hole: true });
    const group = { ...block, id: "group", kind: "mesh", name: "Group", groupedShapes: [block, hole] } as WorkplaneShape;
    for (const design of [[block, hole], [group]]) expect(Math.abs(600_000 - cad.getVolume(await stepBody(design)) - skadisMeshVolume(cup))).toBeLessThan(skadisMeshVolume(cup) * 0.003);
  }, 60_000);

  it("leaves out only the holder when its body cannot be built", async () => {
    const plate = { ...makeShapeFromAsset(toolbarShapeAssets.find((asset) => asset.kind === "box")!), hole: false, x: 200 } as WorkplaneShape;
    const { exportShapesToStep } = await import("@/lib/stepExport");
    builder.fails = true;
    try {
      const { exportedCount, skipped } = await exportShapesToStep([plate, skadisShape(box)]);
      expect(exportedCount).toBe(1);
      expect(skipped.map((entry) => entry.name)).toEqual([skadisShape(box).name]);
    } finally {
      builder.fails = false;
    }
  }, 60_000);

  it("leaves the edge tools the mesh, whose edges saved treatments have numbered", () => {
    for (const options of [box, cup]) {
      expect(cadModifierEnclosureForShape(skadisShape(options))).toBeNull();
      expect(hasExactSinceMeshNumberedPart(skadisShape(options))).toBe(false);
      expect(cadModifierEnclosureForShape(skadisShape(options), { forStep: true })?.kind).toBe("skadis");
    }
  });
});
