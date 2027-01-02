import path from "node:path";
import { pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import manifoldModule from "manifold-3d";
import { beforeAll, describe, expect, it } from "vitest";
import { meshExportFileInColors } from "@/components/workplane/groupColorsAsPaint";
import { buildGroupedShapeFromSelection, exportColorOrder, groupedShape, visibleExportShapes } from "@/lib/editorBooleans";
import { setManifoldAssetBase } from "@/lib/editorMeshCore";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import type { PaintStroke } from "@/lib/paint";
import { DEFAULT_SURFACE_TEXTURE } from "@/lib/surfaceTexture";
import { surfaceTextureInput, surfaceTextureResultShape, textureSurfacePositions } from "@/lib/surfaceTextureShape";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";
import { compareColours, objSurface, solidity, threeMfSurface, viewSurface } from "./helpers/fileColours";

const RED = "#d41721";
const BLUE = "#2563eb";
const GREEN = "#16a34a";
const GOLD = "#f2b705";
const PURPLE = "#9333ea";

let kernel: Awaited<ReturnType<typeof manifoldModule>>;

beforeAll(async () => {
  globalThis.DOMParser ??= new JSDOM("").window.DOMParser;
  setManifoldAssetBase(pathToFileURL(path.resolve("node_modules/manifold-3d") + path.sep).href);
  kernel = await manifoldModule();
  kernel.setup();
  rememberManifoldRuntime(kernel);
});

const box = (id: string, color: string, x: number, over: Partial<WorkplaneShape> = {}): WorkplaneShape => {
  const [width, depth] = [over.width ?? 20, over.depth ?? 20];
  return canonicalizeShape({
    id,
    name: id,
    kind: "box",
    color,
    x,
    z: 0,
    elevation: 0,
    height: 20,
    rotation: 0,
    ...over,
    width,
    depth,
    size: Math.max(width, depth),
  } as WorkplaneShape);
};

const bundleOf = (id: string, parts: WorkplaneShape[], over: Partial<WorkplaneShape> = {}): WorkplaneShape =>
  canonicalizeShape({ ...groupedShape(parts)!, id, name: id, groupOperation: "bundle", ...over } as WorkplaneShape);

const topCircleStroke = (color = BLUE): PaintStroke =>
  ({ mode: "circle", color, point: [0, 20, 0], normal: [0, 1, 0], diameter: 8, size: [20, 20, 20] }) as unknown as PaintStroke;

const sideBandStroke = (color = GOLD): PaintStroke =>
  ({ mode: "height", color, point: [0, 10, 0], normal: [0, 1, 0], band: 5, size: [20, 20, 20] }) as unknown as PaintStroke;

async function expectMatchesViewIn3mfAndObj(shapes: WorkplaneShape[], expectedColors: string[]) {
  const expectedUpper = expectedColors.map((c) => c.toUpperCase()).sort();
  expect(exportColorOrder(shapes).slice().sort()).toEqual(expectedUpper);

  const view = viewSurface(shapes);
  const { visible } = visibleExportShapes(shapes);
  for (const format of ["3mf", "obj"] as const) {
    const file = await meshExportFileInColors(visible, format, "test");
    expect(file.failed, `${format} export failed`).toBe(0);
    const surface = format === "3mf" ? threeMfSurface(file.bytes) : objSurface(file.bytes);
    const actualColors = [...new Set(surface.colours.map((c) => c.toUpperCase()))].sort();
    expect(actualColors, `${format} exported colours`).toEqual(expectedUpper);

    const compared = compareColours(surface, shapes, { view });
    expect(compared.wrong, `${format} colour mismatch vs view: ${JSON.stringify(compared.examples)}`).toBeLessThan(1.0);
    const { openEdges } = solidity(surface);
    expect(openEdges, `${format} open edges`).toBe(0);
  }
}

describe("Audit gp58-12: deformed bundle with painted and multicolour parts matches view in 3MF and OBJ", () => {
  it("preserves painted child colours in a tapered bundle", async () => {
    const paintedRed = box("painted-red", RED, -15, { paint: [topCircleStroke(BLUE)] });
    const green = box("green", GREEN, 15);
    const tapered = bundleOf("tapered", [paintedRed, green], { taperTopWidth: 35, taperTopDepth: 14 });
    await expectMatchesViewIn3mfAndObj([tapered], [RED, BLUE, GREEN]);
  });

  it("preserves painted child colours in a twisted bundle", async () => {
    const paintedRed = box("painted-red", RED, -15, { paint: [topCircleStroke(BLUE)] });
    const green = box("green", GREEN, 15);
    const twisted = bundleOf("twisted", [paintedRed, green], { extrudeTwist: 60 });
    await expectMatchesViewIn3mfAndObj([twisted], [RED, BLUE, GREEN]);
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

  it("preserves paint and part colours in nested bundles (bundle in bundle) when deformed", async () => {
    const innerPainted = box("inner-painted", RED, -12, { paint: [topCircleStroke(BLUE)] });
    const innerGreen = box("inner-green", GREEN, 12);
    const innerBundle = bundleOf("inner", [innerPainted, innerGreen], { extrudeTwist: 30 });
    const outerPurple = box("outer-purple", PURPLE, 36, { paint: [sideBandStroke(GOLD)] });

    const outerTwisted = bundleOf("outer-twisted", [innerBundle, outerPurple], { extrudeTwist: 45 });
    await expectMatchesViewIn3mfAndObj([outerTwisted], [RED, BLUE, GREEN, PURPLE, GOLD]);
  });

  it("preserves paint and nested bundle colours in a twisted bundle containing a hole", async () => {
    const paintedRed = box("painted-red", RED, -15, { paint: [topCircleStroke(BLUE)] });
    const innerBundle = bundleOf("inner-deformed", [box("i-green", GREEN, 15), box("i-gold", GOLD, 15, { elevation: 20, height: 10 })], { taperTopWidth: 14, taperTopDepth: 14 });
    const hole = box("bundle-hole", "#888888", 0, { hole: true, width: 6, depth: 6, height: 40 });
    const holedTwisted = bundleOf("holed-twisted", [paintedRed, innerBundle, hole], { extrudeTwist: 45 });

    await expectMatchesViewIn3mfAndObj([holedTwisted], [RED, BLUE, GREEN, GOLD]);
  });

  it("respects multicolor: false on a deformed bundle with painted children", async () => {
    const paintedRed = box("painted-red", RED, -15, { paint: [topCircleStroke(BLUE)] });
    const green = box("green", GREEN, 15);
    const singleColor = bundleOf("single-color", [paintedRed, green], { color: PURPLE, multicolor: false, extrudeTwist: 45 });

    await expectMatchesViewIn3mfAndObj([singleColor], [PURPLE]);
  });
});
