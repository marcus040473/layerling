import type { ManifoldToplevel } from "manifold-3d";
import { beforeAll, describe, expect, it } from "vitest";
import { meshForShape, type Vec3 } from "@/lib/editorMeshCore";
import { meshHollowPositions } from "@/lib/meshHollow";
import { asMesh, catalog, grooved, initMeshHollowRuntime, meshBody, pebble, volumeOf } from "./helpers/meshHollowFixtures";

/*
 * Open-bottle thickness guard and level-by-level vs grid routing in mesh hollowing.
 * Split from meshHollowReload.test.ts so CI runs them in parallel.
 */

let runtime: ManifoldToplevel;
beforeAll(async () => {
  runtime = await initMeshHollowRuntime();
});

describe("mesh hollowing open-side guard and level-by-level routing", { timeout: 60_000 }, () => {
  it("does not leave a side shut that was asked for open", async () => {
    // A bottle whose neck is thinner than two walls: hollowing its belly alone would look like nothing went wrong.
    const profile = [[0, 0], [20, 0], [20, 20], [6, 34], [6, 44], [0, 44]];
    const at = (n: number, step: number): Vec3 => [profile[n][0] * Math.cos((step * Math.PI) / 16), profile[n][1], profile[n][0] * Math.sin((step * Math.PI) / 16)];
    const positions: number[] = [];
    for (let n = 0; n < profile.length - 1; n++) for (let step = 0; step < 32; step++) {
      const [a, b, c, d] = [at(n, step), at(n + 1, step), at(n + 1, step + 1), at(n, step + 1)];
      if (n > 0) positions.push(...a, ...c, ...d);
      if (n < profile.length - 2) positions.push(...a, ...b, ...c);
    }
    const bottle = meshBody(positions);
    expect(volumeOf(runtime, meshForShape(bottle))).toBeGreaterThan(0);
    expect(await meshHollowPositions(bottle, 7, ["top"], {}, runtime)).toEqual({ tooThick: true });
    expect(await meshHollowPositions(bottle, 7, [], {}, runtime)).toHaveProperty("positions");
    expect(await meshHollowPositions(bottle, 2, ["top"], {}, runtime)).toHaveProperty("positions");
  });

  it("takes the grid only where a body is not one outline from end to end", async () => {
    expect(await meshHollowPositions(asMesh(catalog("box")), 2, ["top"], { levels: true }, runtime)).toMatchObject({ onGrid: false });
    expect(await meshHollowPositions(pebble(), 2, [], { levels: true }, runtime)).toMatchObject({ onGrid: true });
    expect(await meshHollowPositions(grooved(), 2, ["top"], { levels: true }, runtime)).toMatchObject({ onGrid: true });
  });
});
