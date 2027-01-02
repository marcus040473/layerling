import { describe, it } from "vitest";
import { holder } from "./helpers/skadisHolderHarness";
import { checkSkadisAsDrawn, skadisShape } from "./helpers/skadisHolderStepHelper";

/*
 * Placement accuracy of Nordic Box and Nordic Cup in STEP files (shallow labeled box and sub-minimum cup).
 * Split from skadisHolderStep.e2e.ts so CI runs it in parallel.
 */

describe("the Nordic Box and the Nordic Cup in STEP files (shallow and small placement)", () => {
  it("puts them where they are drawn: a shallow labeled box and one below its least size, turned, tilted and mirrored", async () => {
    const parts = [
      // Built 1.6 mm deeper than it is stored, round its own middle.
      holder("bin", { width: 60, height: 40, holder: 5, skadisLabel: true, skadisSnapLock: true, skadisNotchLeft: true }),
      { ...holder("cup", { skadisNotchRight: true }), width: 6, height: 8, depth: 11 },
    ];
    for (const options of parts) for (const changes of [{}, { rotation: 30, rotationX: 20, rotationZ: 70 }, { mirrorX: true, rotation: 40 }, { mirrorY: true, mirrorZ: true, rotationX: 90 }]) {
      await checkSkadisAsDrawn(skadisShape(options, { x: 12, z: -7, elevation: 9, ...changes }));
    }
  }, 120_000);
});
