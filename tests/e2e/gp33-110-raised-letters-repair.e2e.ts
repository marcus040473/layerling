import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { meshForShape } from "@/lib/editorMeshCore";
import { isSoundMesh } from "@/lib/soundMesh";
import type { WorkplaneShape } from "@/types/layerling";
import { initRaisedLettersEnv, type RaisedLettersEnv } from "./helpers/raisedLettersFixture";

let env: RaisedLettersEnv;

beforeAll(async () => {
  env = await initRaisedLettersEnv();
}, 60_000);

describe("a mesh with nothing to mend is sewn and fixed once (plainMeshSolid in cadModifier.worker.ts)", () => {
  /** The mesh as single faces, each triangle written once. */
  function facesOf(body: WorkplaneShape) {
    const mesh = meshForShape(body);
    const lines = ["solid x"];
    for (const face of mesh.faces) lines.push("facet normal 0 0 0", "outer loop", ...face.map((i) => `vertex ${mesh.vertices[i].map((v) => Math.fround(v)).join(" ")}`), "endloop", "endfacet");
    const soup = env.cad.importStl([...lines, "endsolid x"].join("\n"));
    return { soup, faces: () => env.cad.getSubShapes(soup, "face") };
  }

  it.each([
    ["raised letters", () => env.raisedLetters()],
    ["a stretched ball", () => env.imported(env.man.Manifold.sphere(10, 40).scale([1.5, 1, 0.8]))],
    ["a plate with a hole", () => env.imported(env.plate().subtract(env.man.Manifold.cylinder(20, 4, 4, 48, true).rotate([90, 0, 0])))],
  ])("%s come out the same, to the last bit, as after every repair", (_name, make) => {
    const body = make();
    const { positions, indices } = env.arrays(body);
    expect(isSoundMesh(positions, indices)).toBe(true);
    const once = env.cad.toBREP(env.cad.unifySameDomain(env.cad.fixShape(env.cad.sewAndSolidify(facesOf(body).faces(), 1e-5))));
    const long = facesOf(body);
    env.cad.fixShape(long.soup);
    let solid = env.cad.fixShape(env.cad.sewAndSolidify(long.faces(), 1e-5));
    solid = env.cad.healSolid(solid, 1e-5);
    solid = env.cad.fixFaceOrientations(solid);
    solid = env.cad.removeDegenerateEdges(solid);
    expect(env.cad.toBREP(env.cad.unifySameDomain(solid)) === once).toBe(true);
  }, 120_000);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
