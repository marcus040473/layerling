import { describe, it } from "vitest";
import { holder } from "./helpers/skadisHolderHarness";
import { checkSkadisAsDrawn, skadisShape } from "./helpers/skadisHolderStepHelper";

/*
 * Placement accuracy of Nordic Box and Nordic Cup in STEP files (one-sided box and cup).
 * Split from skadisHolderStep.e2e.ts so CI runs it in parallel.
 */

describe("the Nordic Box and the Nordic Cup in STEP files (placement)", () => {
  it("puts them where they are drawn: a one-sided box and cup, turned, tilted and mirrored", async () => {
    const parts = [
      holder("bin", { skadisNotchLeft: true, skadisSnapLock: true }),
      holder("cup", { width: 80, skadisNotchLeft: true, skadisHookMarks: "HP" }),
    ];
    for (const options of parts) for (const changes of [{}, { rotation: 30, rotationX: 20, rotationZ: 70 }, { mirrorX: true, rotation: 40 }, { mirrorY: true, mirrorZ: true, rotationX: 90 }]) {
      await checkSkadisAsDrawn(skadisShape(options, { x: 12, z: -7, elevation: 9, ...changes }));
    }
  }, 120_000);
});
