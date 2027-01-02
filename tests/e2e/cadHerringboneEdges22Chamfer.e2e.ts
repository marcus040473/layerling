import { describe, expect, it } from "vitest";
import type { WorkplaneShape } from "@/types/layerling";
import { ask, meshVolume, prepareHerringboneGear } from "./helpers/herringboneEdgesHarness";

/*
 * The simple herringbone gear through the edge tool's worker (#1007): 22.5° helix offered edges and chamfer.
 * Split from cadHerringboneEdges.e2e.ts so CI runs it in parallel with the 22.5° fillet and 10° helix tests.
 */

describe("the herringbone gear in the edge tool's worker: simple teeth 22.5° chamfer (#1007)", () => {
  const helixAngle = 22.5;
  const simpleShape = { id: "g", name: "Gear", kind: "gear", color: "#888888", x: 0, z: 0, elevation: 0, rotation: 0, width: 30, depth: 30, size: 30, height: 6, teeth: 12, toothSize: 2.5, centerHoleSize: 6, gearType: "herringbone", gearProfile: "simple", helixAngle, helixQuality: 16 } as WorkplaneShape;
  const key = `simple-${helixAngle}`;

  it(`offers the edges where the flanks turn back, not the smooth ones (helix ${helixAngle}°)`, async () => {
    const { ready, offered } = await prepareHerringboneGear(key, simpleShape);
    const middle = ready.edges.filter((edge) => edge.points.every((value, index) => index % 3 !== 1 || Math.abs(value - 3) < 1e-6));
    // Of the 48 edges in the middle, the 24 where a flank turns back are offered; the tips and feet are not.
    expect(middle).toHaveLength(48);
    expect(middle.filter((edge) => offered.has(edge.id))).toHaveLength(24);
  });

  it(`takes a chamfer on all offered edges (helix ${helixAngle}°)`, async () => {
    const { offered, drawn } = await prepareHerringboneGear(key, simpleShape);
    const treated = await ask({ type: "preview", kind: "chamfer", edgeIds: [...offered], amount: 0.2, quality: "standard", chamferAngle: 45 });
    if (treated.type !== "preview") throw new Error("no preview");
    const ys = Array.from(treated.positions).filter((_, index) => index % 3 === 1);
    // Still on its foot and as high as drawn, a few cubic millimetres off at the edges.
    expect(Math.min(...ys), `${helixAngle} chamfer`).toBeCloseTo(0, 3);
    expect(Math.max(...ys)).toBeCloseTo(6, 3);
    expect(Math.abs(meshVolume(treated.positions, treated.indices) - drawn) / drawn).toBeLessThan(0.01);
  });
});
