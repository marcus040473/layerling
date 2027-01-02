import { describe, expect, it } from "vitest";
import type { ShapeHandle } from "occt-wasm";
import type { WorkplaneShape } from "@/types/layerling";
import { cadModifierHelicalGearForShape } from "@/lib/cadProfileExtrusion";
import { cadProfileSolidMismatch } from "@/lib/cadProfileSolid";
import { MIN_GEAR_HELIX_QUALITY, MAX_GEAR_HELIX_QUALITY } from "@/lib/gearGeometry";
import { cad, gear, displayMesh, body } from "./helpers/gearHarness";
import { cachedGearBody, checkHelicalOrBevelGear } from "./helpers/gearBodyChecks";

/*
 * The helical and bevel gears' exact bodies.
 * Heavy 64-tooth helical, involute/round profile cases, and 500-tooth involute live in
 * cadGearBodyHelical64.e2e.ts, cadGearBodyProfiles.e2e.ts and cadGearBodyInvolute500.e2e.ts
 * (and herringbone in cadGearBodyHerringbone.e2e.ts) so CI runs them in parallel.
 */

describe("the helical and bevel gears' exact bodies", () => {
  const cases: Array<[string, Partial<WorkplaneShape>]> = [
    ["default helical gear", {}],
    ["helical gear turned the other way", { helixAngle: -30 }],
    ["helical gear of 7 teeth at 5 degrees, stretched unevenly as drawn", { teeth: 7, helixAngle: 5 }],
    ["helical gear at 0 degrees", { helixAngle: 0 }],
    ["helical gear without a bore, tall", { centerHoleSize: 0, height: 25 }],
    ["helical gear turned, tipped and lifted", { rotation: 30, rotationX: 90, rotationZ: 15, elevation: 4, x: 12, z: -5 }],
    ["mirrored helical gear", { mirrorX: true }],
    ["default bevel gear", { gearType: "bevel" }],
    ["bevel gear of 7 teeth", { gearType: "bevel", teeth: 7 }],
    ["bevel gear on an oval footprint", { gearType: "bevel", width: 30, depth: 18 }],
    ["bevel gear without a bore, tall", { gearType: "bevel", centerHoleSize: 0, height: 25 }],
    ["bevel gear turned, tipped, lifted and mirrored", { gearType: "bevel", rotation: 30, rotationX: 90, elevation: 4, x: 12, z: -5, mirrorZ: true }],
  ];

  it.each(cases)("matches the drawn %s", (_name, extra) => {
    checkHelicalOrBevelGear(extra);
  });

  it("keeps an oval helical gear on its mesh: its corners do not turn as one ring", () => {
    expect(cadModifierHelicalGearForShape(gear({ width: 30, depth: 18 }))).toBeNull();
  });

  it("builds the same exact helical gear at any quality, which only sets how finely the turn is drawn", () => {
    const coarse = gear({ helixQuality: MIN_GEAR_HELIX_QUALITY, helixAngle: 45 });
    const solid = body(coarse);
    expect(cadProfileSolidMismatch(cad, solid, displayMesh(coarse))).toBeNull();
    expect(Math.abs(cad.getVolume(solid) - cad.getVolume(body(gear({ helixQuality: MAX_GEAR_HELIX_QUALITY, helixAngle: 45 }))))).toBeLessThan(1e-6 * cad.getVolume(solid));
  });

  it("takes edge treatment: the helical gear's ends filleted, the bevel gear's ends chamfered", () => {
    const ends = (solid: ShapeHandle, height: number) => cad.getSubShapes(solid, "edge").filter((edge) => {
      const box = cad.getBoundingBox(edge);
      return box.ymax - box.ymin < 1e-6 && (Math.abs(box.ymin) < 1e-6 || Math.abs(box.ymin - height) < 1e-6);
    });
    const helical = cachedGearBody(gear());
    const helicalEnds = ends(helical, 6);
    // The 48 sides of the ring and the bore's rim, at both ends.
    expect(helicalEnds.length).toBeGreaterThanOrEqual(98);
    const rounded = cad.fillet(helical, helicalEnds, 0.5);
    expect(cad.isValid(rounded)).toBe(true);
    expect(cad.getVolume(rounded)).toBeLessThan(cad.getVolume(helical));

    const bevel = cachedGearBody(gear({ gearType: "bevel" }));
    const bevelEnds = ends(bevel, 6);
    expect(bevelEnds.length).toBeGreaterThanOrEqual(98);
    const chamfered = cad.chamfer(bevel, bevelEnds, 0.5);
    expect(cad.isValid(chamfered)).toBe(true);
    expect(cad.getVolume(chamfered)).toBeLessThan(cad.getVolume(bevel));
  });
});
