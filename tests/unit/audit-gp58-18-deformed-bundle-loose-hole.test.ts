import path from "node:path";
import { pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import manifoldModule from "manifold-3d";
import { beforeAll, describe, expect, it } from "vitest";
import { meshExportFileInColors } from "@/components/workplane/groupColorsAsPaint";
import { groupedShape, visibleExportShapes } from "@/lib/editorBooleans";
import { setManifoldAssetBase } from "@/lib/editorMeshCore";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { meshExportFile } from "@/lib/meshExportFile";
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

beforeAll(async () => {
  globalThis.DOMParser ??= new JSDOM("").window.DOMParser;
  setManifoldAssetBase(pathToFileURL(path.resolve("node_modules/manifold-3d") + path.sep).href);
  const kernel = await manifoldModule();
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

const sideBandStroke = (color = BLUE): PaintStroke =>
  ({ mode: "height", color, point: [0, 10, 0], normal: [0, 1, 0], band: 5, size: [30, 20, 30] }) as unknown as PaintStroke;

const topCircleStroke = (color = BLUE): PaintStroke =>
  ({ mode: "circle", color, point: [0, 20, 0], normal: [0, 1, 0], diameter: 8, size: [20, 20, 20] }) as unknown as PaintStroke;

describe("Audit gp58-18: loose hole cuts preserve flush multi-part colours on deformed painted bundles", () => {
  it("keeps a flush coplanar inlay on a tapered painted bundle cut by a loose hole in 3MF and OBJ", async () => {
    const flushCyl = canonicalizeShape({
      id: "flush-cyl",
      name: "flush-cyl",
      kind: "cylinder",
      color: GREEN,
      x: 5,
      z: 0,
      elevation: 14,
      width: 10,
      depth: 10,
      size: 10,
      height: 6,
      rotation: 0,
    } as WorkplaneShape);
    const base = box("base-painted", RED, 0, { width: 30, depth: 30, height: 20, paint: [sideBandStroke(BLUE)] });
    const tapered = bundleOf("tapered-cyl-inlay", [flushCyl, base], { taperTopWidth: 24, taperTopDepth: 24 });
    const looseHole = box("side-hole", "#888888", -10, { hole: true, width: 6, depth: 36, height: 10, elevation: 0 });

    const shapes = [tapered, looseHole];
    const view = viewSurface(shapes);
    const { visible } = visibleExportShapes(shapes);
    const expected = [RED, BLUE, GREEN].map((c) => c.toUpperCase()).sort();

    for (const format of ["3mf", "obj"] as const) {
      const file = await meshExportFileInColors(visible, format, "inlay-cut");
      expect(file.failed, `${format} export failed`).toBe(0);
      const surface = format === "3mf" ? threeMfSurface(file.bytes) : objSurface(file.bytes);
      const actual = [...new Set(surface.colours.map((c) => c.toUpperCase()))].sort();
      expect(actual, `${format} exported colours`).toEqual(expected);
      expect(compareColours(surface, shapes, { view }).wrong, `${format} colour mismatch`).toBeLessThan(1.0);
      expect(solidity(surface).openEdges, `${format} open edges`).toBe(0);
    }

    const stl = await meshExportFile(visible, "stl", "inlay-cut");
    expect(stl.failed).toBe(0);
    expect(stl.triangles).toBeGreaterThan(0);
  });

  it("exports one design combining loose door-sill holes, paint, patternPart, flush inlay, and taper cleanly", async () => {
    const flushCyl = canonicalizeShape({
      id: "inlay",
      name: "inlay",
      kind: "cylinder",
      color: GREEN,
      x: -35,
      z: 0,
      elevation: 14,
      width: 10,
      depth: 10,
      size: 10,
      height: 6,
      rotation: 0,
    } as WorkplaneShape);
    const base = box("base-left", RED, -40, { width: 30, depth: 30, height: 20, paint: [sideBandStroke(BLUE)] });
    const taperedInlay = bundleOf("tapered-inlay", [flushCyl, base], { taperTopWidth: 24, taperTopDepth: 24 });
    const doorHoleLeft = box("door-left", "#888888", -50, { hole: true, width: 6, depth: 36, height: 10, elevation: 0 });

    const patBase = box("pat-base", PURPLE, 20, { width: 20, depth: 20, height: 20 });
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
    const outcome = textureSurfacePositions(surfaceTextureInput(patBase), settings);
    const patternBundle = surfaceTextureResultShape(patBase, patBase, outcome, settings, [], "pat-base – Pattern")!;
    const paintedPatBody: WorkplaneShape = { ...patternBundle.groupedShapes![0], paint: [topCircleStroke(BLUE)] };
    const taperedPattern = canonicalizeShape({
      ...patternBundle,
      groupedShapes: [paintedPatBody, patternBundle.groupedShapes![1]],
      taperTopWidth: 16,
      taperTopDepth: 16,
    });
    const holeThroughPat = box("hole-pat", "#888888", 20, { hole: true, width: 6, depth: 24, height: 10, elevation: 0 });

    const shapes = [taperedInlay, doorHoleLeft, taperedPattern, holeThroughPat];
    const view = viewSurface(shapes);
    const { visible } = visibleExportShapes(shapes);
    const expected = [RED, BLUE, GREEN, PURPLE, GOLD].map((c) => c.toUpperCase()).sort();

    for (const format of ["3mf", "obj"] as const) {
      const file = await meshExportFileInColors(visible, format, "combined");
      expect(file.failed).toBe(0);
      const surface = format === "3mf" ? threeMfSurface(file.bytes) : objSurface(file.bytes);
      expect([...new Set(surface.colours.map((c) => c.toUpperCase()))].sort()).toEqual(expected);
      expect(compareColours(surface, shapes, { view }).wrong).toBeLessThan(1.0);
      expect(solidity(surface).openEdges).toBe(0);
    }
  });
});
