import { describe, expect, it } from "vitest";
import { normalizeSurfaceTexture } from "@/lib/surfaceTexture";
import { surfaceMeshReport } from "@/lib/surfaceTextureMesh";
import { surfaceTextureInput, surfaceTextureResultShape, textureSurfacePositions } from "@/lib/surfaceTextureShape";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

function makeSphere(diameter = 50): WorkplaneShape {
  return canonicalizeShape({
    id: "sphere-1",
    name: "Sphere",
    kind: "sphere",
    color: "#d41721",
    x: 0,
    z: 0,
    elevation: 0,
    size: diameter,
    width: diameter,
    depth: diameter,
    height: diameter,
    rotation: 0,
    rotationX: 0,
    rotationZ: 0,
    locked: false,
    hidden: false,
  });
}

/**
 * Audit gp58-29 (#3368): editor path LayerlingEditor -> surfaceTextureInput -> textureSurfacePositions -> surfaceTextureResultShape.
 * Previously, on a sphere/dome tufted evenly (`projection: "even"` / `"auto"`) with a roll (`tuftRim !== "plain"`) and
 * a height band (`zoneFrom`/`zoneTo`), `weightsFor` used `onEnd = -ROLL_BEYOND` (-0.5 mm) even when `axis` was "x" or
 * "y" (or a region was picked) — where `fitTuftBall` does not place a roll at the height band ends. As a result,
 * full-depth cushions spilled up to 0.5 mm past both ends of the height band.
 */
describe("audit gp58-29: tufted roll height band stays within bounds on non-Z axes", () => {
  it.each(["x", "y"] as const)("does not spill full cushions 0.5 mm outside the height band on axis %s", (axis) => {
    const sphere = makeSphere(50);
    const radius = 25;
    const settings = normalizeSurfaceTexture({
      pattern: "tufted",
      projection: "auto",
      axis,
      tuftRim: "piping",
      tuftRimWidth: 4,
      depth: 2,
      zoneFrom: 30,
      zoneTo: 70,
      detail: "medium",
    });
    const input = surfaceTextureInput(sphere);
    let yMin = Infinity, yMax = -Infinity;
    for (let i = 1; i < input.length; i += 3) {
      if (input[i] < yMin) yMin = input[i];
      if (input[i] > yMax) yMax = input[i];
    }
    const yCenter = (yMin + yMax) / 2;
    const bandLow = yMin + 0.3 * (yMax - yMin);
    const bandHigh = yMin + 0.7 * (yMax - yMin);

    const outcome = textureSurfacePositions(input, settings);
    const result = surfaceTextureResultShape(sphere, null, outcome, settings, [], "Sphere – Pattern");
    expect(result).not.toBeNull();
    expect(outcome.stats.projection).toBe("even");

    const pos = outcome.positions;
    const vertexIds = new Map<string, number>();
    const indices = new Uint32Array(pos.length / 3);
    for (let i = 0; i < pos.length; i += 3) {
      const key = `${Math.round(pos[i] * 1e4)},${Math.round(pos[i + 1] * 1e4)},${Math.round(pos[i + 2] * 1e4)}`;
      let id = vertexIds.get(key);
      if (id === undefined) {
        id = vertexIds.size;
        vertexIds.set(key, id);
      }
      indices[i / 3] = id;
    }
    expect(surfaceMeshReport(indices, vertexIds.size, false)).toMatchObject({ openEdges: 0, nonManifoldEdges: 0 });

    // Check vertices beyond 0.45 mm past bandLow / bandHigh in base height: without the fix, `-ROLL_BEYOND` (-0.5 mm)
    // keeps `w0 = 1` up to 0.5 mm outside the band so full cushions (~1.5-1.9 mm) spill past 0.45 mm; with the fix,
    // `onEnd = -1e-9` keeps all `w0 = 1` vertices strictly inside [bandLow, bandHigh] and outward bulge past 0.45 mm is 0.
    let maxBulgeOutside = 0;
    let maxBulgeInside = 0;
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i], y = pos[i + 1], z = pos[i + 2];
      const r = Math.hypot(x, y - yCenter, z);
      const baseY = yCenter + (y - yCenter) * (radius / (r || 1));
      const bulge = r - radius;
      if (baseY < bandLow - 0.45 || baseY > bandHigh + 0.45) maxBulgeOutside = Math.max(maxBulgeOutside, bulge);
      else if (baseY > bandLow + 4 && baseY < bandHigh - 4) maxBulgeInside = Math.max(maxBulgeInside, bulge);
    }
    expect(maxBulgeInside).toBeGreaterThan(0.5);
    expect(maxBulgeOutside).toBeLessThan(0.05);
  });
});
