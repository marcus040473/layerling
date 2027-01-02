import { describe, it } from "vitest";
import type { EggFields } from "@/lib/eggPlan";
import { checkSupportFreeEgg } from "./helpers/eggSupportFreeCheck";

/*
 * Support-free open-wall hinged egg as exact bodies.
 * Split from cadEggSupportFree.e2e.ts so CI runs it in parallel.
 */

const cases: Array<[string, EggFields]> = [
  ["open wall on a hinge, round inside", { eggParts: "hinge", eggWidth: 45, eggHeight: 60, eggBead: 0.15, eggPointedCeiling: false, eggOpenWall: true, eggOpenWallCell: 12 }],
];

describe("eggs whose ceiling prints without supports, as exact bodies (open wall, hinge)", () => {
  it.each(cases)("%s: two valid solids, as large as the mesh, that close without touching each other's inside", { timeout: 180_000 }, (_label, asked) => {
    checkSupportFreeEgg(asked);
  });
});
