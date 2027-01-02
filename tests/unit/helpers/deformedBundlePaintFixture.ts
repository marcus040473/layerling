import path from "node:path";
import { pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import manifoldModule from "manifold-3d";
import { expect } from "vitest";
import { meshExportFileInColors } from "@/components/workplane/groupColorsAsPaint";
import { exportColorOrder, groupedShape, visibleExportShapes } from "@/lib/editorBooleans";
import { setManifoldAssetBase } from "@/lib/editorMeshCore";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import type { PaintStroke } from "@/lib/paint";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";
import { compareColours, objSurface, solidity, threeMfSurface, viewSurface } from "./fileColours";

export const RED = "#d41721";
export const BLUE = "#2563eb";
export const GREEN = "#16a34a";
export const GOLD = "#f2b705";
export const PURPLE = "#9333ea";

export async function initDeformedBundleManifold() {
  globalThis.DOMParser ??= new JSDOM("").window.DOMParser;
  setManifoldAssetBase(pathToFileURL(path.resolve("node_modules/manifold-3d") + path.sep).href);
  const kernel = await manifoldModule();
  kernel.setup();
  rememberManifoldRuntime(kernel);
  return kernel;
}

export const box = (id: string, color: string, x: number, over: Partial<WorkplaneShape> = {}): WorkplaneShape => {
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

export const bundleOf = (id: string, parts: WorkplaneShape[], over: Partial<WorkplaneShape> = {}): WorkplaneShape =>
  canonicalizeShape({ ...groupedShape(parts)!, id, name: id, groupOperation: "bundle", ...over } as WorkplaneShape);

export const topCircleStroke = (color = BLUE): PaintStroke =>
  ({ mode: "circle", color, point: [0, 20, 0], normal: [0, 1, 0], diameter: 8, size: [20, 20, 20] }) as unknown as PaintStroke;

export const sideBandStroke = (color = GOLD): PaintStroke =>
  ({ mode: "height", color, point: [0, 10, 0], normal: [0, 1, 0], band: 5, size: [20, 20, 20] }) as unknown as PaintStroke;

export async function expectMatchesViewIn3mfAndObj(shapes: WorkplaneShape[], expectedColors: string[]) {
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
