import { beforeAll, expect } from "vitest";
import type { ManifoldToplevel } from "manifold-3d";
import type { WorkplaneShape } from "@/types/layerling";
import { cad, stepBody } from "../exactBodyChecks";
import { makeShapeFromAsset, toolbarShapeAssets } from "@/lib/shapeCatalog";
import { createSkadisGeometry, type SkadisGeometryOptions } from "@/lib/skadisGeometry";
import { meshForShape } from "@/lib/editorMeshCore";
import { bodyFromPositions, initSkadisManifold, thickestDifference } from "./skadisHolderHarness";

let m: ManifoldToplevel;
beforeAll(async () => {
  m = await initSkadisManifold();
});

export const skadisBody = (positions: ArrayLike<number>, indices?: Uint32Array) => bodyFromPositions(m, positions, indices);

export const skadisShape = (options: SkadisGeometryOptions, changes: Partial<WorkplaneShape> = {}): WorkplaneShape =>
  ({ ...makeShapeFromAsset(toolbarShapeAssets.find((asset) => asset.id === "skadis")!), hole: false, ...options, ...changes }) as WorkplaneShape;

const meshVolumeCache = new Map<string, number>();

export const skadisMeshVolume = (options: SkadisGeometryOptions) => {
  const key = JSON.stringify(options);
  let volume = meshVolumeCache.get(key);
  if (volume === undefined) {
    const geometry = createSkadisGeometry(options);
    volume = skadisBody(geometry.getAttribute("position").array).volume();
    geometry.dispose();
    meshVolumeCache.set(key, volume);
  }
  return volume;
};

/** The STEP file of this design against the same design as it is drawn: place, turn, mirroring and form. */
export const checkSkadisAsDrawn = async (part: WorkplaneShape, tolerance = 0.05) => {
  const what = JSON.stringify({ ...part, importedMesh: undefined, groupedShapes: part.groupedShapes?.length });
  const mesh = meshForShape(part);
  const drawn = skadisBody(mesh.vertices.flat(), Uint32Array.from(mesh.faces.flat()));
  const solid = await stepBody([part]);
  expect(cad.isValid(solid), what).toBe(true);
  const { positions, indices } = cad.tessellate(solid, { linearDeflection: 0.01, angularDeflection: 0.2 });
  // A STEP file has z up: back into the editor's axes.
  const turned = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) turned.set([positions[i], positions[i + 2], -positions[i + 1]], i);
  const file = skadisBody(turned, indices);
  expect(file.volume(), what).toBeGreaterThan(0);
  expect(thickestDifference(drawn, file), what).toBeLessThan(tolerance);
};
