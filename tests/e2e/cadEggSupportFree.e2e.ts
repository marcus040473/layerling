import { describe, it } from "vitest";
import type { EggFields } from "@/lib/eggPlan";
import { checkSupportFreeEgg } from "./helpers/eggSupportFreeCheck";

/*
 * Support-free eggs as exact bodies (slipped, clicking, hinged, and broken).
 * Heavy screwed and open-wall cases live in cadEggSupportFreeScrewed.e2e.ts,
 * cadEggSupportFreeOpenScrewed.e2e.ts and cadEggSupportFreeOpenHinge.e2e.ts so CI runs them in parallel.
 */

const cases: Array<[string, EggFields]> = [
  ["slipped", { eggParts: "slip", eggWidth: 45, eggHeight: 60, eggGap: 0.1 }],
  ["slipped, wide and flat", { eggParts: "slip", eggWidth: 70, eggHeight: 50, eggWall: 3 }],
  ["clicking, widest high, string hole", { eggParts: "click", eggWidth: 45, eggHeight: 62, eggWidest: 0.55, eggHole: 4, eggBead: 0.15 }],
  ["clicking, wide gap", { eggParts: "click", eggWidth: 70, eggHeight: 93, eggGap: 0.5, eggWall: 6 }],
  ["on a hinge", { eggParts: "hinge", eggWidth: 45, eggHeight: 60, eggBead: 0.15 }],
  ["on a hinge, smallest", { eggParts: "hinge", eggWidth: 20, eggHeight: 30, eggBead: 0.15 }],
  ["broken", { eggParts: "broken", eggWidth: 45, eggHeight: 60 }],
];

describe("eggs whose ceiling prints without supports, as exact bodies", () => {
  it.each(cases)("%s: two valid solids, as large as the mesh, that close without touching each other's inside", { timeout: 180_000 }, (_label, asked) => {
    checkSupportFreeEgg(asked);
  });
});
