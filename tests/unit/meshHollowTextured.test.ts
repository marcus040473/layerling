import type { ManifoldToplevel } from "manifold-3d";
import { beforeAll, describe, expect, it } from "vitest";
import { meshForShape, type MeshData } from "@/lib/editorMeshCore";
import { flatFaces } from "@/lib/meshHollow";
import type { ShellSide, WorkplaneShape } from "@/types/layerling";
import { grooved, hollowed, initMeshHollowRuntime, meshOf, volumeOf, wallRange } from "./helpers/meshHollowFixtures";

let runtime: ManifoldToplevel;
let body: WorkplaneShape;
let outside: MeshData;
let outsideVol: number;

beforeAll(async () => {
  runtime = await initMeshHollowRuntime();
  body = grooved();
  outside = meshForShape(body);
  outsideVol = volumeOf(runtime, outside);
});

describe("a textured body with a side open (rim and 2 mm open)", { timeout: 60_000 }, () => {
  it("keeps the wall up to the very rim", async () => {
    const lid = flatFaces(outside).filter(({ normal }) => normal.y > 0.999).sort((x, y) => y.area - x.area)[0];
    const { min } = wallRange({ ...outside, faces: outside.faces.filter((_, t) => !lid.triangles.has(t)) }, await hollowed(runtime, body, 1.2, ["top"]));
    expect(min).toBeGreaterThan(1.2 * 0.985);
  });

  it.each([[2, ["top"]]] as [number, ShellSide[]][])("keeps its walls of %s mm under the grooves, open %s", async (wall, sides) => {
    const positions = await hollowed(runtime, body, wall, sides);
    const { min, max } = wallRange(outside, positions, (p) => sides.includes("top") && p.y > 20 - wall * 1.1);
    expect(min).toBeGreaterThan(wall * 0.995);
    expect(max).toBeLessThan(wall * 1.25);
    expect(volumeOf(runtime, meshOf(positions))).toBeLessThan(outsideVol * 0.9);
  });
});
