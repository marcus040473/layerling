import { beforeAll, describe, expect, it } from "vitest";
import { buildGroupedShapeFromSelection, groupedShape } from "@/lib/editorBooleans";
import { DEFAULT_SURFACE_TEXTURE } from "@/lib/surfaceTexture";
import { surfaceTextureInput, surfaceTextureResultShape, textureSurfacePositions } from "@/lib/surfaceTextureShape";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";
import {
  BLUE,
  GOLD,
  GREEN,
  RED,
  box,
  bundleOf,
  expectMatchesViewIn3mfAndObj,
  initDeformedBundleManifold,
  topCircleStroke,
} from "./helpers/deformedBundlePaintFixture";

beforeAll(async () => {
  await initDeformedBundleManifold();
});

describe("Audit gp58-12: deformed bundle with painted and multicolour parts matches view in 3MF and OBJ", () => {
  it("preserves painted child colours in a tapered bundle", async () => {
    const paintedRed = box("painted-red", RED, -15, { paint: [topCircleStroke(BLUE)] });
    const green = box("green", GREEN, 15);
    const tapered = bundleOf("tapered", [paintedRed, green], { taperTopWidth: 35, taperTopDepth: 14 });
    await expectMatchesViewIn3mfAndObj([tapered], [RED, BLUE, GREEN]);
  });

  it("preserves painted child colours in a leaned bundle", async () => {
    const paintedRed = box("painted-red", RED, -15, { paint: [topCircleStroke(BLUE)] });
    const green = box("green", GREEN, 15);
    const leaned = bundleOf("leaned", [paintedRed, green], { extrudeTopOffsetX: 8, extrudeTopOffsetZ: -4 });
    await expectMatchesViewIn3mfAndObj([leaned], [RED, BLUE, GREEN]);
  });

  it("preserves paint when a deformed bundle is mirrored or contains a mirrored painted child", async () => {
    const paintedMirrored = box("painted-mirrored", RED, -15, { paint: [topCircleStroke(BLUE)], mirrorX: true });
    const green = box("green", GREEN, 15);

    const mirroredTapered = bundleOf("mirrored-tapered", [paintedMirrored, green], {
      taperTopWidth: 36,
      taperTopDepth: 14,
      mirrorX: true,
    });
    await expectMatchesViewIn3mfAndObj([mirroredTapered], [RED, BLUE, GREEN]);

    const mirroredTwisted = bundleOf("mirrored-twisted", [paintedMirrored, green], {
      extrudeTwist: 45,
      mirrorZ: true,
    });
    await expectMatchesViewIn3mfAndObj([mirroredTwisted], [RED, BLUE, GREEN]);
  });

  it("preserves multicolour cut and uncut group children inside deformed bundles", async () => {
    const cutHole = box("cut-hole", "#888888", 0, { hole: true, width: 6, depth: 6, height: 30, elevation: -5 });
    const { group: cutGroup } = await buildGroupedShapeFromSelection([
      box("part-a", RED, -5, { width: 10 }),
      box("part-b", BLUE, 5, { width: 10 }),
      cutHole,
    ], 250_000);
    expect(cutGroup?.importedMesh).toBeTruthy();
    const multiCut = canonicalizeShape({ ...cutGroup!, multicolor: true, x: -16 });
    const multiUncut = canonicalizeShape({
      ...groupedShape([box("u-a", GREEN, 12, { width: 10 }), box("u-b", GOLD, 22, { width: 10 })])!,
      multicolor: true,
    });

    const tapered = bundleOf("multi-tapered", [multiCut, multiUncut], { taperTopWidth: 38, taperTopDepth: 15 });
    await expectMatchesViewIn3mfAndObj([tapered], [RED, BLUE, GREEN, GOLD]);
  });

  it("preserves painted surface-pattern bundles (pattern in its own colour) when deformed", async () => {
    const base = box("base", RED, 0, { width: 20, depth: 20, height: 20 });
    const settings = {
      ...DEFAULT_SURFACE_TEXTURE,
      pattern: "stripes" as const,
      direction: "outward" as const,
      depth: 0.8,
      spacing: 5,
      detail: "coarse" as const,
      faces: ["front" as const],
      patternPart: true,
      patternColor: GOLD,
    };
    const outcome = textureSurfacePositions(surfaceTextureInput(base), settings);
    const patternBundle = surfaceTextureResultShape(base, base, outcome, settings, [], "base – Pattern")!;
    expect(patternBundle.groupOperation).toBe("bundle");
    expect(patternBundle.groupedShapes).toHaveLength(2);
    // Paint the underlying body inside the pattern bundle (e.g. painted before or while open), then deform the bundle.
    const paintedBody: WorkplaneShape = { ...patternBundle.groupedShapes![0], paint: [topCircleStroke(BLUE)] };
    const deformedPattern = canonicalizeShape({
      ...patternBundle,
      groupedShapes: [paintedBody, patternBundle.groupedShapes![1]],
      taperTopWidth: 16,
      taperTopDepth: 16,
    });
    await expectMatchesViewIn3mfAndObj([deformedPattern], [RED, BLUE, GOLD]);
  });
});
