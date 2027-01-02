import { describe, it } from "vitest";
import type { EggFields } from "@/lib/eggPlan";
import { checkSupportFreeEgg } from "./helpers/eggSupportFreeCheck";

/*
 * Support-free screwed eggs as exact bodies.
 * Split from cadEggSupportFree.e2e.ts so CI runs them in parallel.
 */

const cases: Array<[string, EggFields]> = [
  ["screwed", { eggParts: "screw", eggWidth: 45, eggHeight: 60 }],
  ["screwed, thick wall, wide gap", { eggParts: "screw", eggWidth: 60, eggHeight: 85, eggWall: 4, eggGap: 0.4, eggBase: 0.4 }],
];

describe("eggs whose ceiling prints without supports, as exact bodies (screwed)", () => {
  it.each(cases)("%s: two valid solids, as large as the mesh, that close without touching each other's inside", { timeout: 180_000 }, (_label, asked) => {
    checkSupportFreeEgg(asked);
  });
});
