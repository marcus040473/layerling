import { describe, expect, it } from "vitest";
import type { WorkplaneShape } from "@/types/layerling";
import { cadModifierProfileForShape } from "@/lib/cadProfileExtrusion";
import { profileExtrusionSolid } from "@/lib/cadProfileSolid";
import { cad, gear } from "./helpers/gearHarness";
import { checkInvoluteGear, checkRoundGear } from "./helpers/gearBodyChecks";

describe("involute and round gears' exact bodies (#201)", () => {
  it.each<[string, Partial<WorkplaneShape>]>([
    ["involute spur gear", { gearType: "spur" }],
    ["involute spur gear of 40 teeth, root outside the base circle", { gearType: "spur", teeth: 50, width: 52, depth: 52, size: 52 }],
    ["involute spur gear of 150 teeth, module 0.5 (#679)", { gearType: "spur", teeth: 150, width: 76, depth: 76, size: 76 }],
    ["involute helical gear", { gearType: "helical", helixAngle: 20 }],
    ["involute helical gear turned the other way, mirrored", { gearType: "helical", helixAngle: -25, mirrorX: true }],
    ["involute bevel gear", { gearType: "bevel" }],
  ])("builds the %s as drawn (#201)", (_name, extra) => {
    checkInvoluteGear(extra);
  });

  it.each<[string, Partial<WorkplaneShape>]>([
    ["round spur gear", { gearType: "spur" }],
    ["round spur gear of 6 teeth", { gearType: "spur", teeth: 6, width: 14.4, depth: 14.4, size: 14.4, centerHoleSize: 2 }],
    ["round spur gear of 50 teeth", { gearType: "spur", teeth: 50, width: 51.2, depth: 51.2, size: 51.2 }],
    ["round helical gear", { gearType: "helical", helixAngle: 20 }],
    ["round bevel gear", { gearType: "bevel" }],
  ])("builds the %s as drawn, from true arcs (#201)", (_name, extra) => {
    checkRoundGear(extra);
  });

  it("takes a fillet on the round spur gear's top edges", () => {
    const shape = gear({ width: 26.4, depth: 26.4, size: 26.4, gearType: "spur", gearProfile: "round", centerHoleSize: 5 });
    const solid = profileExtrusionSolid(cad, cadModifierProfileForShape(shape)!);
    const bounds = cad.getBoundingBox(solid);
    const up = bounds.ymax - bounds.ymin < bounds.zmax - bounds.zmin ? "y" : "z";
    const edges = cad.getSubShapes(solid, "edge").filter((edge) => {
      const box = cad.getBoundingBox(edge);
      return up === "y"
        ? box.ymax - box.ymin < 1e-6 && Math.abs(box.ymax - bounds.ymax) < 1e-6
        : box.zmax - box.zmin < 1e-6 && Math.abs(box.zmax - bounds.zmax) < 1e-6;
    });
    expect(edges.length).toBeGreaterThanOrEqual(12 * 2);
    const rounded = cad.fillet(solid, edges, 0.3);
    expect(cad.isValid(rounded)).toBe(true);
    expect(cad.getVolume(rounded)).toBeLessThan(cad.getVolume(solid));
  });

  it("takes a fillet on the involute spur gear's top edges", () => {
    const shape = gear({ width: 28, depth: 28, size: 28, gearType: "spur", gearProfile: "involute", centerHoleSize: 5 });
    const part = cadModifierProfileForShape(shape)!;
    const solid = profileExtrusionSolid(cad, part);
    // The top end: the edges lying flat at the solid's highest point, whichever axis is up here.
    const bounds = cad.getBoundingBox(solid);
    const up = bounds.ymax - bounds.ymin < bounds.zmax - bounds.zmin ? "y" : "z";
    const edges = cad.getSubShapes(solid, "edge").filter((edge) => {
      const box = cad.getBoundingBox(edge);
      return up === "y"
        ? box.ymax - box.ymin < 1e-6 && Math.abs(box.ymax - bounds.ymax) < 1e-6
        : box.zmax - box.zmin < 1e-6 && Math.abs(box.zmax - bounds.zmax) < 1e-6;
    });
    expect(edges.length).toBeGreaterThan(12 * 6);
    const rounded = cad.fillet(solid, edges, 0.3);
    expect(cad.isValid(rounded)).toBe(true);
    expect(cad.getVolume(rounded)).toBeLessThan(cad.getVolume(solid));
  });
});
