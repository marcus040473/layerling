import { beforeAll, expect } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import manifoldModule, { type ManifoldToplevel } from "manifold-3d";
import { OcctKernel, type ShapeHandle } from "occt-wasm";
import type { CadModifierGridfinityPart } from "@/lib/cadModifierTypes";
import { GRIDFINITY_LIP_HEIGHT, gridfinityLabelledTriangles } from "@/lib/gridfinityGeometry";
import { gridfinityPartSolid } from "@/lib/gridfinitySolid";

/*
 * What the Gridfinity e2e files share: the CAD kernel and Manifold, set up once per file, a standard bin and baseplate, and
 * the checks that hold a body to the mesh the editor draws. The tests were one file of 270 s, which alone set how long the
 * whole e2e run took; split in four they run side by side.
 */

export let cad: OcctKernel;
export let runtime: ManifoldToplevel;

beforeAll(async () => {
  const wasm = join(dirname(fileURLToPath(import.meta.resolve("occt-wasm"))), "occt-wasm.wasm");
  cad = await OcctKernel.init({ wasm });
  runtime = await manifoldModule();
  runtime.setup();
});

export function bin(extra: Partial<CadModifierGridfinityPart> = {}): CadModifierGridfinityPart {
  return { width: 83.5, depth: 41.5, height: 21 + GRIDFINITY_LIP_HEIGHT, gridfinityType: "bin", gridfinityLip: true, gridfinityMagnets: false, ...extra };
}

export function plate(extra: Partial<CadModifierGridfinityPart> = {}): CadModifierGridfinityPart {
  return { width: 84, depth: 42, height: 5, gridfinityType: "baseplate", gridfinityLip: false, gridfinityMagnets: false, ...extra };
}

const meshMetricsCache = new Map<string, { volume: number; min: number[]; max: number[] }>();
const solidCache = new Map<string, ShapeHandle>();

function meshMetrics(part: CadModifierGridfinityPart) {
  const key = JSON.stringify(part);
  let metrics = meshMetricsCache.get(key);
  if (!metrics) {
    const triangles = gridfinityLabelledTriangles(runtime, part);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (const tri of triangles) {
      for (const v of tri) {
        if (v[0] < min[0]) min[0] = v[0];
        if (v[1] < min[1]) min[1] = v[1];
        if (v[2] < min[2]) min[2] = v[2];
        if (v[0] > max[0]) max[0] = v[0];
        if (v[1] > max[1]) max[1] = v[1];
        if (v[2] > max[2]) max[2] = v[2];
      }
    }
    metrics = { volume: trianglesVolume(triangles), min, max };
    meshMetricsCache.set(key, metrics);
  }
  return metrics;
}

/** Share repeated Gridfinity solids within a file (OCCT operations do not mutate the input solid). */
export function cachedSolid(part: CadModifierGridfinityPart): ShapeHandle {
  const key = JSON.stringify(part);
  let solid = solidCache.get(key);
  if (!solid) {
    solid = gridfinityPartSolid(cad, part);
    solidCache.set(key, solid);
  }
  return solid;
}

export function meshVolume(part: CadModifierGridfinityPart) {
  return meshMetrics(part).volume;
}

export function trianglesVolume(triangles: number[][][]) {
  return triangles.reduce((sum, [a, b, c]) => sum + (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6, 0);
}

export function meshBounds(part: CadModifierGridfinityPart) {
  const { min, max } = meshMetrics(part);
  return { min: [...min], max: [...max] };
}

export function overlap(a: ShapeHandle, b: ShapeHandle) {
  return Math.abs(cad.getVolume(cad.common(a, b)));
}

/**
 * What rounding the floor's edges by r adds to an inside of half sizes hx and hz with corners of radius r (Discussion
 * #2766): its section, r² (1 - pi / 4), along the straight edges, and pi r³ / 3 at the four corners.
 */
export function floorRounded(hx: number, hz: number, r: number) {
  return r * r * (1 - Math.PI / 4) * (4 * (hx + hz) - 8 * r) + (Math.PI * r ** 3) / 3;
}

/** The solid's volume in a 0.3 mm column at (x, z) from y0 to y1. */
export function material(solid: ShapeHandle, x: number, z: number, y0: number, y1: number) {
  return overlap(solid, cad.translate(cad.makeBox(0.3, y1 - y0, 0.3), x - 0.15, y0, z - 0.15));
}


/** One valid solid with the mesh's volume and box, and no edge shorter than the kernel keeps. */
export function expectBuilt(part: CadModifierGridfinityPart, tolerance = 0.002) {
  const context = JSON.stringify(part);
  const solid = cachedSolid(part);
  expect(cad.isValid(solid), context).toBe(true);
  expect(cad.isSolid(solid) ? 1 : cad.getSubShapes(solid, "solid").length, context).toBe(1);
  const exact = Math.abs(cad.getVolume(solid));
  expect(Math.abs(exact - meshVolume(part)) / exact, context).toBeLessThan(tolerance);
  const box = cad.getBoundingBox(solid);
  const { min, max } = meshBounds(part);
  [box.xmin - min[0], box.ymin - min[1], box.zmin - min[2], box.xmax - max[0], box.ymax - max[1], box.zmax - max[2]].forEach((d) => expect(Math.abs(d), context).toBeLessThan(0.01));
  expect(cad.getSubShapes(solid, "edge").filter((edge) => cad.getLength(edge) > 1e-9 && cad.getLength(edge) < 0.01), context).toHaveLength(0);
  return solid;
}

