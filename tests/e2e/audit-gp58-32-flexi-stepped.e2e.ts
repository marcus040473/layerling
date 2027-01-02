import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { articulateShapes, flexiBodyOutline, normalizeFlexiOptions } from "@/lib/flexiJoints";
import { getManifoldRuntime, meshForShape } from "@/lib/editorMeshCore";
import { makeShapeFromAsset, toolbarShapeAssets } from "@/lib/shapeCatalog";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

(globalThis as unknown as { window: unknown }).window = {
  location: { href: pathToFileURL(resolve("apps/web/public") + "/").href },
};

const BOX = toolbarShapeAssets.find((a) => a.kind === "box")!;
const CYL = toolbarShapeAssets.find((a) => a.kind === "cylinder")!;

function makeBox(id: string, width: number, depth: number, height: number, x: number, z: number, elevation = 0): WorkplaneShape {
  return canonicalizeShape({
    ...makeShapeFromAsset(BOX),
    id,
    width,
    depth,
    height,
    size: Math.max(width, depth),
    x,
    z,
    elevation,
  });
}

describe("Audit gp58-32: Flexi drawn lines on stepped bodies whose lower plate lies below mid-height", () => {
  it("extracts the full footprint and cuts clean captive folding links across the 5 mm plate of a 20 mm tall stepped body", async () => {
    const plate = makeBox("plate", 80, 30, 5, 0, 0, 0);
    const tower = makeBox("tower", 20, 30, 15, -30, 0, 5);

    const outline = await flexiBodyOutline([plate, tower]);
    expect(outline).not.toBeNull();
    expect(outline!.width).toBeCloseTo(80, 3);
    expect(outline!.depth).toBeCloseTo(30, 3);
    expect(outline!.height).toBeCloseTo(20, 3);
    const allX = outline!.polygons.flat().map((p) => p[0]);
    expect(Math.min(...allX)).toBeCloseTo(0, 2);
    expect(Math.max(...allX)).toBeCloseTo(80, 2);

    const res = await articulateShapes(
      [plate, tower],
      normalizeFlexiOptions({
        bend: "fold",
        clearance: 0.4,
        swing: 45,
        lines: [{ from: [50, -3], to: [50, 33] }],
      }),
    );
    expect(res.links).not.toBeNull();
    if (!res.links) throw new Error(res.error);
    expect(res.links).toHaveLength(2);

    // Verify both links are valid closed Manifold solids with >= 0.35 mm clearance and zero +/-45 deg fold overlap.
    const runtime = await getManifoldRuntime();
    const solids = res.links.map((link) => {
      const m = meshForShape(link);
      const vertProperties = new Float32Array(m.vertices.length * 3);
      for (let i = 0; i < m.vertices.length; i += 1) {
        vertProperties[i * 3] = m.vertices[i][0] + link.x;
        vertProperties[i * 3 + 1] = m.vertices[i][1] + (link.elevation ?? 0);
        vertProperties[i * 3 + 2] = m.vertices[i][2] + link.z;
      }
      const triVerts = new Uint32Array(m.faces.length * 3);
      for (let i = 0; i < m.faces.length; i += 1) {
        triVerts[i * 3] = m.faces[i][0];
        triVerts[i * 3 + 1] = m.faces[i][1];
        triVerts[i * 3 + 2] = m.faces[i][2];
      }
      const manifoldMesh = new runtime.Mesh({ numProp: 3, vertProperties, triVerts });
      manifoldMesh.merge();
      return new runtime.Manifold(manifoldMesh);
    });
    try {
      for (const s of solids) {
        expect(s.status()).toBe("NoError");
        expect(s.volume()).toBeGreaterThan(100);
      }
      expect(solids[0].minGap(solids[1], 2)).toBeGreaterThan(0.35);

      // Fold the smaller (plate-only) link around the line at worldX = -40 + 50 = 10, worldY = 2.5.
      const [a, b] = solids[0].volume() < solids[1].volume() ? [solids[0], solids[1]] : [solids[1], solids[0]];
      for (const angle of [-45, 45]) {
        const turned = a.translate([-10, -2.5, 0]).rotate([0, 0, angle]).translate([10, 2.5, 0]);
        const overlap = turned.intersect(b);
        expect(overlap.volume()).toBeLessThan(0.01);
        overlap.delete();
        turned.delete();
      }
    } finally {
      solids.forEach((s) => s.delete());
    }
  });

  it("preserves a through-hole in the lower plate of a stepped body in the projected footprint", async () => {
    const plate = makeBox("plate", 80, 30, 5, 0, 0, 0);
    const tower = makeBox("tower", 20, 30, 15, -30, 0, 5);
    const hole: WorkplaneShape = canonicalizeShape({
      ...makeShapeFromAsset(CYL),
      id: "hole",
      hole: true,
      width: 8,
      depth: 8,
      height: 10,
      size: 8,
      x: 10,
      z: 0,
      elevation: 0,
    });

    const outline = await flexiBodyOutline([plate, tower, hole]);
    expect(outline).not.toBeNull();
    // Outer loop + circular through-hole loop in the 5 mm plate.
    expect(outline!.polygons.length).toBe(2);
  });
});
