import { describe, expect, it } from "vitest";
import type { CadModifierGridfinityPart } from "@/lib/cadModifierTypes";
import { cad, bin, cachedSolid, material, expectBuilt } from "./helpers/gridfinityHarness";
import { divided, tray } from "./helpers/gridfinityDividersLowerHelper";

/*
 * Gridfinity bins with lower dividers (core volume, wall cut, and notch checks).
 * Split from cadGridfinityDividers.e2e.ts; labels and boundary sweeps live in
 * cadGridfinityDividersLowerLabels.e2e.ts, cadGridfinityDividersLowerWallBoundaries.e2e.ts and
 * cadGridfinityDividersLowerLandBoundaries.e2e.ts so CI runs them in parallel.
 */

describe("exact Gridfinity bins with lower dividers", () => {
  const volume = (part: CadModifierGridfinityPart) => Math.abs(cad.getVolume(cachedSolid(part)));
  /** The compartments' inner corners a divider fills where it meets the wall: the square less the quarter circle. */
  const corner = (r: number) => ((4 - Math.PI) / 4) * r * r;

  it("builds the bin it built before with the height unset, at its full 14.2 mm or over it", () => {
    // 28347.58 mm³, as the bin of 3 x 2 compartments with a front scoop has without the setting.
    for (const height of [undefined, 14.2, 100]) expect(Math.abs(volume(divided({ gridfinityScoopFront: true, gridfinityDividerHeight: height })) - 28347.58), `${height}`).toBeLessThan(0.05);
  });

  it("takes the height off the dividers alone, as calculated by hand, in a tray, a bin without the lip and a bin with a thick wall", () => {
    // Each divider's section is its thickness along the inside and the compartments' inner corners at its ends: 566.46 mm³
    // in a tray 10.8 mm lower, 336.35 in a bin without the lip and 295.30 behind a wall of 2 mm, both 6.2 mm lower.
    for (const [part, drop] of [
      [tray({ gridfinityCompartmentsX: 2 }), (38.1 * 1.2 + 4 * corner(2.8)) * 10.8],
      [bin({ gridfinityCompartmentsX: 2, gridfinityLip: false, height: 21 }), (39.6 * 1.2 + 4 * corner(2.8)) * 6.2],
      [bin({ gridfinityCompartmentsX: 2, gridfinityWallThickness: 2 }), (37.5 * 1.2 + 4 * corner(1.75)) * 6.2],
    ] as const) {
      const lowered = { ...part, gridfinityDividerHeight: 8 };
      const loweredSolid = expectBuilt(lowered);
      expect(Math.abs(volume(part) - Math.abs(cad.getVolume(loweredSolid)) - drop), JSON.stringify(part)).toBeLessThan(0.05);
    }
  });

  it("cuts the inside between the lower dividers' top and the ledge of a thick wall", () => {
    const solid = cachedSolid(bin({ gridfinityCompartmentsX: 2, gridfinityWallThickness: 2, gridfinityDividerHeight: 8 }));
    // Over the divider at x = 0 the inside is empty from 13.95 up to the ledge at 20.15, and the divider stands below it.
    expect(material(solid, 0, 0, 14, 20)).toBe(0);
    expect(material(solid, 0, 0, 10, 13.9)).toBeCloseTo(0.09 * 3.9, 3);
  });

  it("builds a notch whose bottom lands on the lower dividers' top, and one through an open side", () => {
    // 11.45 mm deep from the lip's top at 25.4 lands on 13.95 and is moved 0.05 mm up.
    expectBuilt(bin({ gridfinityCompartmentsX: 2, gridfinityOpenFront: true, gridfinityOpenings: [{ side: "front", width: 20, depth: 11.45 }], gridfinityDividerHeight: 8 }));
    expectBuilt(bin({ gridfinityCompartmentsZ: 2, gridfinityOpenFront: true, gridfinityOpenings: [{ side: "front", width: 30, depth: 15 }], gridfinityDividerHeight: 6 }));
    expectBuilt(divided({ gridfinityOpenLeft: true, gridfinityScoopFront: true, gridfinityDividerHeight: 8 }));
  });
});
