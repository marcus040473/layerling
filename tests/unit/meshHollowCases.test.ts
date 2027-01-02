import type { ManifoldToplevel } from "manifold-3d";
import { beforeAll, describe, expect, it } from "vitest";
import { meshForShape } from "@/lib/editorMeshCore";
import { catalog, hollowed, initMeshHollowRuntime, meshBody, meshOf, volumeOf } from "./helpers/meshHollowFixtures";

let runtime: ManifoldToplevel;
beforeAll(async () => {
  runtime = await initMeshHollowRuntime();
});

describe("hollowing nested bodies", { timeout: 60_000 }, () => {
  it("hollows bodies that lie in each other as one, and keeps what lies loose in a cavity", async () => {
    const at = (kind: string, x: number, size: number, elevation = 0) => {
      const mesh = meshForShape(catalog(kind, { x, width: size, depth: size, height: size, size, elevation }));
      return mesh.faces.flatMap((face) => face.flatMap((v) => mesh.vertices[v]));
    };
    // Two boxes of 30 mm, 20 mm apart: 50 x 30 x 30 together, so the cavity is 46 x 26 x 26 without a web between them.
    const pair = meshBody([...at("box", -10, 30), ...at("box", 10, 30)]);
    const positions = await hollowed(runtime, pair, 2, []);
    expect(Math.abs((50 * 30 * 30 - volumeOf(runtime, meshOf(positions))) / (46 * 26 * 26) - 1)).toBeLessThan(0.01);
    // A hollow box with a smaller box standing free inside: both get walls, the space between them stays empty.
    const inner = at("box", 0, 34, 3);
    for (let i = 0; i < inner.length; i += 9) for (let k = 0; k < 3; k++) [inner[i + 3 + k], inner[i + 6 + k]] = [inner[i + 6 + k], inner[i + 3 + k]];
    const nested = meshBody([...at("box", 0, 40), ...inner, ...at("box", 0, 20, 10)]);
    const before = 40 ** 3 - 34 ** 3 + 20 ** 3;
    expect(volumeOf(runtime, meshForShape(nested)) / before).toBeCloseTo(1, 3);
    const cavities = before - volumeOf(runtime, meshOf(await hollowed(runtime, nested, 1, [])));
    expect(Math.abs(cavities / (18 ** 3 + 38 ** 3 - 36 ** 3) - 1)).toBeLessThan(0.05);
  });
});
