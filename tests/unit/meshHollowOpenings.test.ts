import type { ManifoldToplevel } from "manifold-3d";
import * as THREE from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { meshForShape } from "@/lib/editorMeshCore";
import { flatFaces, meshHollowPositions } from "@/lib/meshHollow";
import { asMesh, catalog, hollowed, initMeshHollowRuntime, meshBody, meshOf, volumeOf } from "./helpers/meshHollowFixtures";

let runtime: ManifoldToplevel;
beforeAll(async () => {
  runtime = await initMeshHollowRuntime();
});

describe("hollowing openings", { timeout: 60_000 }, () => {
  it("opens a small mouth with a sharp border, and no facet of a ball", async () => {
    const box = (width: number, depth: number, height: number) => {
      const mesh = meshForShape(catalog("box", { width, depth, height, size: width }));
      return mesh.faces.flatMap((face) => face.flatMap((v) => mesh.vertices[v]));
    };
    // The mouth is 1 % of the footprint.
    const chimney = meshBody([...box(100, 100, 20), ...box(10, 10, 40)]);
    const open = volumeOf(runtime, meshOf(await hollowed(runtime, chimney, 2, ["top"])));
    expect(open).toBeLessThan(volumeOf(runtime, meshOf(await hollowed(runtime, chimney, 2, []))) - 50);
    // One corner of the mouth a hair higher: two faces in the mesh, one mouth all the same.
    const uneven = box(10, 10, 40).map((value, i, all) => (i % 3 === 1 && value > 39 && all[i - 1] > 0 && all[i + 1] > 0 ? value + 0.005 : value));
    const body = meshBody([...box(100, 100, 20), ...uneven]);
    const mouth = flatFaces(meshForShape(body)).filter(({ normal, offset }) => normal.y > 0.999 && offset > 30);
    expect(mouth).toHaveLength(2);
    expect(Math.abs(volumeOf(runtime, meshOf(await hollowed(runtime, body, 2, ["top"]))) - open)).toBeLessThan(50);
    expect(await meshHollowPositions(asMesh(catalog("sphere", { width: 40, depth: 40, height: 40, size: 40 })), 1, ["top"], {}, runtime)).toEqual({ noFlatSide: "top" });
    // So fine that the facets at the pole have only each other for neighbours.
    const fine = new THREE.SphereGeometry(20, 256, 400).toNonIndexed().getAttribute("position").array;
    expect(await meshHollowPositions(meshBody(Array.from(fine)), 1, ["top"], {}, runtime)).toEqual({ noFlatSide: "top" });
  });
});
