import { beforeAll, describe, expect, it } from "vitest";
import manifoldModule from "manifold-3d";
import { ARCH_PART_MODELS, archPartNaturalSize, clearArchPartCaches } from "@/lib/archPartShape";
import { closedMeshVolume } from "@/lib/cadProfileExtrusion";
import { meshForShape } from "@/lib/editorMeshCore";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { libraryShapeAssets, makeShapeFromAsset } from "@/lib/shapeCatalog";
import type { WorkplaneShape } from "@/types/layerling";

let rt: Awaited<ReturnType<typeof manifoldModule>>;

beforeAll(async () => {
  rt = await manifoldModule();
  rt.setup();
  rememberManifoldRuntime(rt);
  clearArchPartCaches();
});

function checkWatertight(shape: WorkplaneShape) {
  const mesh = meshForShape(shape)!;
  const nTris = mesh.faces.length;
  const flat = new Float32Array(nTris * 9);
  const undir = new Map<string, number>();
  const keyOf = (p: [number, number, number]) => `${Math.round(p[0] * 1e5)},${Math.round(p[1] * 1e5)},${Math.round(p[2] * 1e5)}`;
  for (let i = 0; i < nTris; i += 1) {
    const [a, b, c] = mesh.faces[i];
    const pa = mesh.vertices[a];
    const pb = mesh.vertices[b];
    const pc = mesh.vertices[c];
    flat.set(pa, i * 9);
    flat.set(pb, i * 9 + 3);
    flat.set(pc, i * 9 + 6);
    const ka = keyOf(pa);
    const kb = keyOf(pb);
    const kc = keyOf(pc);
    if (ka === kb || kb === kc || kc === ka) continue;
    for (const [u, v] of [[ka, kb], [kb, kc], [kc, ka]] as const) {
      const uk = u < v ? `${u}|${v}` : `${v}|${u}`;
      undir.set(uk, (undir.get(uk) ?? 0) + 1);
    }
  }
  let boundary = 0;
  let nonManifold = 0;
  for (const count of undir.values()) {
    if (count === 1) boundary += 1;
    else if (count > 2) nonManifold += 1;
  }
  const signedVol = closedMeshVolume(mesh.vertices, mesh.faces);
  const m = new rt.Mesh({ numProp: 3, vertProperties: flat, triVerts: Uint32Array.from({ length: nTris * 3 }, (_, i) => i) });
  m.merge();
  const solid = rt.Manifold.ofMesh(m);
  try {
    return {
      boundary,
      nonManifold,
      signedVol,
      status: solid.status(),
      manifoldVol: solid.volume(),
    };
  } finally {
    solid.delete();
  }
}

describe("Audit gp58-20: archPart-signs and all archParts build watertight meshes", () => {
  it("builds default archPart-signs with zero non-manifold edges and matching volume", () => {
    const asset = libraryShapeAssets.find((entry) => entry.id === "archPart-signs")!;
    const shape = makeShapeFromAsset(asset);
    const res = checkWatertight(shape);
    expect(res.boundary).toBe(0);
    expect(res.nonManifold).toBe(0);
    expect(res.status).toBe("NoError");
    expect(res.manifoldVol).toBeGreaterThan(0);
    expect(Math.abs(res.manifoldVol - res.signedVol)).toBeLessThan(0.01);
  });

  it("builds all 62 default archPart models watertight with matching signed and Manifold volumes", () => {
    const base = makeShapeFromAsset(libraryShapeAssets.find((entry) => entry.id === "archPart")!);
    const failures: string[] = [];
    for (const model of ARCH_PART_MODELS) {
      const candidate = { ...base, archPartModel: model.id };
      const natural = archPartNaturalSize(candidate);
      const res = checkWatertight({ ...candidate, ...natural, size: Math.max(natural.width, natural.depth) });
      const diff = Math.abs(res.manifoldVol - res.signedVol);
      if (res.boundary > 0 || res.status !== "NoError" || !(res.manifoldVol > 0) || diff > 0.05) {
        failures.push(`${model.id}: boundary=${res.boundary} nonManifold=${res.nonManifold} status=${res.status} diff=${diff.toFixed(4)}`);
      }
    }
    expect(failures).toEqual([]);
  }, 60_000);
});
