import { beforeAll, describe, expect, it } from "vitest";
import type { ManifoldToplevel } from "manifold-3d";
import { skadisCadPart, skadisCupPlateWidth } from "@/lib/skadisGeometry";
import { holder } from "./helpers/skadisHolderHarness";
import { compareSkadisExact, initExactSkadis, SKADIS_EXACT_BOXES } from "./helpers/skadisHolderExactCheck";

/*
 * The Nordic Box and the Nordic Cup as exact bodies for STEP files.
 * The cup-grid and shallow-notch suites live in skadisHolderExactCupSingle.e2e.ts,
 * skadisHolderExactCupRow.e2e.ts and skadisHolderExactNotchBack.e2e.ts so CI runs them in parallel.
 */
let m: ManifoldToplevel;
beforeAll(async () => {
  m = await initExactSkadis();
});

describe("the Nordic Box and the Nordic Cup as exact bodies", () => {
  it("builds the box as its mesh, with every setting", () => {
    for (const options of SKADIS_EXACT_BOXES) compareSkadisExact(m, holder("bin", options));
  }, 180_000);

  it("keeps the wall of an oval cup true where a notch cuts it, in programs that draw the STEP file with this kernel", () => {
    // With each wall as one face it was drawn 100 mm³ too thick, up to 0.15 mm.
    const options = holder("cup", { width: 111.98, height: 24.69, depth: 62.83, skadisClearance: 0.05, skadisWall: 7.13, skadisFloor: 0, skadisNotchFront: true, skadisNotchWidth: 12.96, skadisNotchDepth: 11.35 });
    compareSkadisExact(m, options);
  }, 60_000);

  it("builds a cup whose round wall meets the plate's side or front to a hair", () => {
    // Strips and steps of less than a hundred-thousandth of a millimetre threw, and the cup was left out of the file.
    const width = 100, skadisWall = 6;
    const half = skadisCupPlateWidth(width, 0.2) / 2;
    const meets = (2 * skadisWall) / (1 + Math.sqrt(1 - (half / (width / 2)) ** 2));
    for (const deep of [meets, meets + 5e-8, meets + 1e-7]) compareSkadisExact(m, holder("cup", { width, height: 40, skadisWall, holder: deep }));
    // The same for its inner wall, on a cup with the snap lock's 4 mm back.
    const slope = Math.sqrt(1 - (skadisCupPlateWidth(30, 0.2, true) / 2 / 13.4) ** 2);
    compareSkadisExact(m, holder("cup", { width: 30, height: 40, skadisWall: 1.6, skadisSnapLock: true, skadisHookMarks: "-", holder: (2 * (4 + 1.6 * slope)) / (1 + slope) + 1e-7 }));
    for (const hair of [5e-7, 2e-6, 1e-5]) compareSkadisExact(m, holder("cup", { width: 20 + 2 * hair, height: 40, skadisWall: 2, holder: 5 }));
  }, 120_000);

  it("keeps a part with very many hooks a mesh", () => {
    expect(skadisCadPart(holder("bin", { width: 400, height: 400, skadisHookEveryRow: true }))).toBeNull();
    expect(skadisCadPart(holder("bin", { width: 400, height: 100 }))).not.toBeNull();
  });
});
