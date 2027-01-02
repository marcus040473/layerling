import { beforeAll, describe, expect, it } from "vitest";
import { Triangle, Vector3 } from "three";
import { buildVaseBody } from "@/lib/vaseBody";
import { normalizeVaseSettings, vaseSettingsInFrame } from "@/lib/vaseSettings";
import { ensureVasePatternMaps } from "@/lib/vasePatternMaps";
import { meshVolume } from "@/lib/vase/vase-geometry.mjs";

beforeAll(() => ensureVasePatternMaps());

type BuiltBody = ReturnType<typeof buildVaseBody>;

function openAndNonManifoldEdges(body: BuiltBody) {
  const ids = new Map<string, number>();
  const id = Array.from({ length: body.vertices.length / 3 }, (_, i) => {
    const key = [0, 1, 2].map((k) => Math.round(body.vertices[i * 3 + k] * 1e4)).join();
    if (!ids.has(key)) ids.set(key, ids.size);
    return ids.get(key)!;
  });
  const edges = new Map<number, number>();
  const name = (a: number, b: number) => a * ids.size + b;
  for (let t = 0; t < body.indices.length; t += 3) {
    for (let k = 0; k < 3; k += 1) {
      const e = name(id[body.indices[t + k]], id[body.indices[t + ((k + 1) % 3)]]);
      edges.set(e, (edges.get(e) ?? 0) + 1);
    }
  }
  let open = 0, nonManifold = 0;
  for (const [edge, count] of edges) {
    const rev = edges.get(name(edge % ids.size, Math.floor(edge / ids.size))) ?? 0;
    if (count > 1 || rev > 1) nonManifold += 1;
    else if (rev !== 1) open += 1;
  }
  return { open, nonManifold };
}

/** Minimum 3D distance from inner wall triangles (vertices and midpoints) to the outer wall. */
function minWallThickness(body: BuiltBody, zFrom: number, zTo: number, wall: number) {
  const cellSize = Math.max(2, wall * 2.5);
  const cell = (v: number) => Math.floor(v / cellSize);
  const outer = new Map<string, Triangle[]>();
  const innerPts: Vector3[] = [];
  for (let t = 0; t < body.indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => new Vector3().fromArray(body.vertices, body.indices[t + k] * 3));
    const tri = new Triangle(a, b, c);
    const mid = tri.getMidpoint(new Vector3());
    if (mid.z < zFrom - cellSize * 2 || mid.z > zTo + cellSize * 2) continue;
    const normal = tri.getNormal(new Vector3());
    if (Math.abs(normal.z) > 0.995) continue;
    if (normal.x * mid.x + normal.y * mid.y > 0) {
      const key = `${cell(mid.x)},${cell(mid.y)},${cell(mid.z)}`;
      let list = outer.get(key);
      if (!list) outer.set(key, (list = []));
      list.push(tri);
    } else if (mid.z >= zFrom && mid.z <= zTo) {
      innerPts.push(mid);
      if (a.z >= zFrom && a.z <= zTo) innerPts.push(a);
    }
  }
  const step = Math.max(1, Math.floor(innerPts.length / 2500));
  let least = Infinity;
  const near = new Vector3();
  for (let i = 0; i < innerPts.length; i += step) {
    const p = innerPts[i];
    const cx = cell(p.x), cy = cell(p.y), cz = cell(p.z);
    let d = Infinity;
    for (let dx = -1; dx <= 1; dx += 1) for (let dy = -1; dy <= 1; dy += 1) for (let dz = -1; dz <= 1; dz += 1) {
      const list = outer.get(`${cx + dx},${cy + dy},${cz + dz}`);
      if (!list) continue;
      for (const tri of list) {
        const dist = tri.closestPointToPoint(p, near).distanceTo(p);
        if (dist < d) d = dist;
      }
    }
    if (d < least) least = d;
  }
  return least;
}

/** Minimum radial clearance (rOut - rIn) at inner triangle centroids and edge midpoints; < 0 means inner pokes through outer. */
function minRadialClearance(body: BuiltBody, height: number, zFrom: number, zTo: number) {
  const v = body.vertices, I = body.indices;
  const zBins = 80, tBins = 180;
  const grid = new Map<number, number[]>();
  const innerTris: number[] = [];
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const mx = (v[a] + v[b] + v[c]) / 3, my = (v[a + 1] + v[b + 1] + v[c + 1]) / 3, mz = (v[a + 2] + v[b + 2] + v[c + 2]) / 3;
    if (mz < zFrom - 3 || mz > zTo + 3) continue;
    const ux = v[b] - v[a], uy = v[b + 1] - v[a + 1], uz = v[b + 2] - v[a + 2];
    const wx = v[c] - v[a], wy = v[c + 1] - v[a + 1], wz = v[c + 2] - v[a + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    if (Math.abs(nz) > 0.99 * Math.hypot(nx, ny, nz)) continue;
    if (nx * mx + ny * my > 0) {
      const zb = Math.floor((mz / height) * zBins);
      const tb = ((Math.floor(((Math.atan2(my, mx) + Math.PI) / (2 * Math.PI)) * tBins) % tBins) + tBins) % tBins;
      const key = zb * tBins + tb;
      let list = grid.get(key);
      if (!list) grid.set(key, (list = []));
      list.push(t);
    } else if (mz >= zFrom && mz <= zTo) innerTris.push(t);
  }
  let minGap = Infinity;
  for (let idx = 0; idx < innerTris.length; idx += Math.max(1, Math.floor(innerTris.length / 4000))) {
    const t = innerTris[idx];
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const pts = [
      [(v[a] + v[b] + v[c]) / 3, (v[a + 1] + v[b + 1] + v[c + 1]) / 3, (v[a + 2] + v[b + 2] + v[c + 2]) / 3],
      [(v[a] + v[b]) / 2, (v[a + 1] + v[b + 1]) / 2, (v[a + 2] + v[b + 2]) / 2],
      [(v[b] + v[c]) / 2, (v[b + 1] + v[c + 1]) / 2, (v[b + 2] + v[c + 2]) / 2],
      [(v[c] + v[a]) / 2, (v[c + 1] + v[a + 1]) / 2, (v[c + 2] + v[a + 2]) / 2],
    ];
    for (const [px, py, pz] of pts) {
      const pr = Math.hypot(px, py), pth = Math.atan2(py, px);
      const zb = Math.floor((pz / height) * zBins);
      const tb = ((Math.floor(((pth + Math.PI) / (2 * Math.PI)) * tBins) % tBins) + tBins) % tBins;
      const dx = Math.cos(pth), dy = Math.sin(pth);
      for (let dz = -1; dz <= 1; dz += 1) for (let dt = -1; dt <= 1; dt += 1) {
        for (const ot of grid.get((zb + dz) * tBins + ((tb + dt + tBins) % tBins)) ?? []) {
          const oa = I[ot] * 3, ob = I[ot + 1] * 3, oc = I[ot + 2] * 3;
          const e1x = v[ob] - v[oa], e1y = v[ob + 1] - v[oa + 1], e1z = v[ob + 2] - v[oa + 2];
          const e2x = v[oc] - v[oa], e2y = v[oc + 1] - v[oa + 1], e2z = v[oc + 2] - v[oa + 2];
          const hx = dy * e2z, hy = -dx * e2z, hz = dx * e2y - dy * e2x;
          const det = e1x * hx + e1y * hy + e1z * hz;
          if (Math.abs(det) < 1e-12) continue;
          const inv = 1 / det;
          const sx = -v[oa], sy = -v[oa + 1], sz = pz - v[oa + 2];
          const u = inv * (sx * hx + sy * hy + sz * hz);
          if (u < -1e-6 || u > 1 + 1e-6) continue;
          const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
          const w = inv * (dx * qx + dy * qy);
          if (w < -1e-6 || u + w > 1 + 1e-6) continue;
          const rOut = inv * (e2x * qx + e2y * qy + e2z * qz);
          if (rOut > 0 && rOut - pr < minGap) minGap = rOut - pr;
        }
      }
    }
  }
  return minGap;
}

function buildFromEditor(over: Record<string, unknown>, diameter = 80, height = 80) {
  const settings = vaseSettingsInFrame(
    normalizeVaseSettings({
      purpose: "vase", profile: "zylinder", body: "hohl", lamp: "keine", wall: 0.8, bottom: 2,
      ribCount: 32, ribDepth: 1.5, effect: "rillen", innerShape: "muster", quality: "standard", vaseV2: true, ...over,
    }),
    diameter, diameter, height,
  );
  return { settings, body: buildVaseBody(settings) };
}

function soupFromBody(body: BuiltBody) {
  const out = new Float32Array(body.indices.length * 3);
  for (let i = 0; i < body.indices.length; i += 1) {
    const v = body.indices[i] * 3;
    out[i * 3] = body.vertices[v];
    out[i * 3 + 1] = body.vertices[v + 1];
    out[i * 3 + 2] = body.vertices[v + 2];
  }
  return out;
}

/**
 * Audit gp58-29 (#3369): editor path ShapeInspector -> vaseSettingsInFrame -> buildVaseBody -> buildVase -> offsetInwards.
 * Previously:
 * - Voronoi inner quads bridged straight across sliced outer Voronoi joints and poked through the outer wall
 *   (radial gap -0.073 mm at wall 0.4 standard, -0.182 mm at wall 0.8 entwurf).
 * - Narrow radii (steep bowl `schale`) dropped to 64% of set wall thickness due to planar tangent approximation.
 * - Curved twists (`twistMode: "kurve"`) and strong sway dropped to 64%-72% because offsetInwards interpolated along
 *   the untriangulated twisted surface rather than the actual untwisted outer mesh triangles.
 */
describe("audit gp58-29: vase inner pattern wall thickness on Voronoi, narrow radii, and curved twists", () => {
  it("keeps Voronoi inner walls clear of sliced outer joints without poking through", () => {
    for (const [over, minGapShare, minDistShare] of [
      [{ wall: 0.4, effect: "voronoi", voronoiDepth: 2, voronoiCell: 12, voronoiGap: 2, quality: "standard" }, 0.65, 0.7],
      [{ wall: 0.8, effect: "voronoi", voronoiDepth: 2, voronoiCell: 12, voronoiGap: 2, quality: "entwurf" }, 0.65, 0.65],
    ] as const) {
      const { settings, body } = buildFromEditor(over);
      expect(openAndNonManifoldEdges(body)).toEqual({ open: 0, nonManifold: 0 });
      expect(meshVolume(soupFromBody(body))).toBeGreaterThan(0);
      expect(minRadialClearance(body, 80, 15, 65)).toBeGreaterThan(minGapShare * settings.wall);
      expect(minWallThickness(body, 15, 65, settings.wall)).toBeGreaterThan(minDistShare * settings.wall);
    }
  });

  it("holds wall thickness on narrow radii (steep bowl), curved twists, and strong sway", () => {
    for (const [over, minDistShare] of [
      [{ profile: "schale", wall: 1.2, ribDepth: 2, ribCount: 24 }, 0.8],
      [{ wall: 0.8, ribDepth: 2, ribCount: 24, twistMode: "kurve", twistPoints: [[0, 0], [0.5, 180], [1, -90]] }, 0.85],
      [{ wall: 0.8, ribDepth: 2.5, ribCount: 32, swayAngle: 45, swayCount: 3 }, 0.85],
    ] as const) {
      const { settings, body } = buildFromEditor(over);
      expect(openAndNonManifoldEdges(body)).toEqual({ open: 0, nonManifold: 0 });
      expect(minWallThickness(body, 15, 65, settings.wall)).toBeGreaterThan(minDistShare * settings.wall);
    }
  });
});
