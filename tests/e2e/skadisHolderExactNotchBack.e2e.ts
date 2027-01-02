import { beforeAll, describe, it } from "vitest";
import type { ManifoldToplevel } from "manifold-3d";
import { holder } from "./helpers/skadisHolderHarness";
import { compareSkadisExact, initExactSkadis } from "./helpers/skadisHolderExactCheck";

let m: ManifoldToplevel;
beforeAll(async () => {
  m = await initExactSkadis();
});

describe("the Nordic Cup snap-lock front notch as exact bodies", () => {
  it("starts the front notch before the back of a shallow cup with the snap lock also where no hook has a tongue", () => {
    // Hooks set by hand with none in the top row: no tongue, but the back is as thick as with one. The notch was cut
    // up to 1.27 mm into it.
    for (const skadisHookMarks of ["P", "--", "-/H"]) for (const more of [{ width: 40, holder: 5, skadisWall: 0.8 }, { width: 30, holder: 5.8, skadisWall: 1.6 }]) {
      compareSkadisExact(m, holder("cup", { height: 40, skadisSnapLock: true, skadisNotchFront: true, skadisNotchWidth: 22, skadisHookMarks, ...more }));
    }
    // A box's loose insert stands wholly in front of that back, so its notch comes out the same either way.
    for (const skadisHookMarks of ["P", "--"]) for (const deep of [7, 12]) {
      compareSkadisExact(m, holder("bin", { holder: deep, skadisWall: 0.8, skadisSnapLock: true, skadisHookMarks, skadisNotchFront: true, skadisNotchLeft: true, skadisDividersX: 1, skadisDividerInsert: true }));
    }
  }, 120_000);
});
