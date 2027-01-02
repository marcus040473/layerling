import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { cylinderWrappedShapes } from "@/components/LayerlingEditor";
import { measuredShapeExtent, projectShapeExtent } from "@/components/workplane/ViewportOverlays";
import { alignBounds, frameAabb } from "@/lib/alignSize";
import { boundsForShapesOfVertices, meshAabb, meshForShape } from "@/lib/editorMeshCore";
import { shapeFromCadMesh } from "@/lib/editorSketchCad";
import { canonicalizeShape, hasCylinderAxisWrapBox, shapeDepth, shapeWidth } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

const WORLD_X = new THREE.Vector3(1, 0, 0);
const WORLD_Y = new THREE.Vector3(0, 1, 0);
const WORLD_Z = new THREE.Vector3(0, 0, 1);
const ORIGIN = new THREE.Vector3(0, 0, 0);
const WORLD_AXES = {
  x: { x: 1, y: 0, z: 0 },
  y: { x: 0, y: 1, z: 0 },
  z: { x: 0, y: 0, z: 1 },
};

function flatStripBox(): WorkplaneShape {
  return canonicalizeShape({
    id: "strip-1",
    name: "Strip",
    kind: "box",
    color: "#3b82f6",
    x: 0,
    z: 0,
    elevation: 0,
    size: 30,
    width: 30,
    depth: 15,
    height: 4,
    rotation: 0,
  });
}

function cadRecenter(wrapped: WorkplaneShape): WorkplaneShape {
  const world = meshForShape(wrapped);
  const positions = new Float32Array(world.vertices.flatMap(([x, y, z]) => [x, y, z]));
  const indices = new Uint32Array(world.faces.flatMap(([a, b, c]) => [a, b, c]));
  const baked = shapeFromCadMesh(wrapped, positions, new Float32Array(0), indices, "MOCK-BREP");
  expect(baked).toBeTruthy();
  return baked!;
}

describe("Audit gp58-12: cylinderWrap after CAD operations (Fillet, Hollow, Offset, Delete Face, Make Exact)", () => {
  it("keeps cylinder-axis box semantics untouched for plain wrapped bodies (#106, #987)", () => {
    const wrapped = (cylinderWrappedShapes([flatStripBox()], 40, false) as WorkplaneShape[])[0];
    expect(wrapped.cylinderWrap).toEqual({ diameter: 40 });
    expect(hasCylinderAxisWrapBox(wrapped)).toBe(true);

    // Rotated 90°, a plain wrapped body still uses its square cylinder-axis box.
    const turned = canonicalizeShape({ ...wrapped, rotation: 90 });
    const box = meshAabb(turned);
    expect(box.maxX - box.minX).toBeCloseTo(shapeWidth(wrapped), 3);
    expect(box.maxZ - box.minZ).toBeCloseTo(shapeDepth(wrapped), 3);
  });

  it("re-centres CAD-modified wrapped bodies onto vertex bounds for align, measure, and snap when rotated while keeping double-wrap guard (#329)", () => {
    const wrapped = (cylinderWrappedShapes([flatStripBox()], 40, false) as WorkplaneShape[])[0];
    const cadBody = cadRecenter(wrapped);

    // Box was re-centred onto the partial arc (rectangular, not square cylinder diameter).
    const arcW = shapeWidth(cadBody);
    const arcD = shapeDepth(cadBody);
    expect(arcW).toBeGreaterThan(arcD + 10);

    // Double-wrap guard (#329) remains intact because cylinderWrap is still set.
    expect(cadBody.cylinderWrap).toEqual({ diameter: 40, recentered: true });
    expect(Boolean(cadBody.cylinderWrap)).toBe(true);
    expect(hasCylinderAxisWrapBox(cadBody)).toBe(false);

    // Rotate 90° around Y: width and depth swap in world space!
    const rotated90 = canonicalizeShape({ ...cadBody, rotation: 90 });
    const vertexBounds90 = boundsForShapesOfVertices([rotated90]);
    const aabb90 = meshAabb(rotated90);
    const align90 = alignBounds(rotated90);
    const frame90 = frameAabb(rotated90, WORLD_AXES);
    const projected90 = projectShapeExtent(rotated90, WORLD_X, WORLD_Y, WORLD_Z, ORIGIN);
    const measured90 = measuredShapeExtent(rotated90, WORLD_X, WORLD_Y, WORLD_Z, ORIGIN);

    // All five (snap/meshAabb, alignBounds, frameAabb, projectShapeExtent, measuredShapeExtent) match the true rotated vertices.
    for (const got of [aabb90, align90, frame90]) {
      expect(got.maxX - got.minX).toBeCloseTo(arcD, 2);
      expect(got.maxZ - got.minZ).toBeCloseTo(arcW, 2);
      expect(got.minX).toBeCloseTo(vertexBounds90.minX, 2);
      expect(got.maxX).toBeCloseTo(vertexBounds90.maxX, 2);
      expect(got.minZ).toBeCloseTo(vertexBounds90.minZ, 2);
      expect(got.maxZ).toBeCloseTo(vertexBounds90.maxZ, 2);
    }
    for (const got of [projected90, measured90]) {
      expect(got.max.x - got.min.x).toBeCloseTo(arcD, 2);
      expect(got.max.z - got.min.z).toBeCloseTo(arcW, 2);
    }

    // Rotate 45° around Y: must also match true rotated vertices (not unrotated box or inflated box corners).
    const rotated45 = canonicalizeShape({ ...cadBody, rotation: 45 });
    const vertexBounds45 = boundsForShapesOfVertices([rotated45]);
    const aabb45 = meshAabb(rotated45);
    const frame45 = frameAabb(rotated45, WORLD_AXES);
    const projected45 = projectShapeExtent(rotated45, WORLD_X, WORLD_Y, WORLD_Z, ORIGIN);

    expect(aabb45.maxX - aabb45.minX).toBeCloseTo(vertexBounds45.maxX - vertexBounds45.minX, 2);
    expect(aabb45.maxZ - aabb45.minZ).toBeCloseTo(vertexBounds45.maxZ - vertexBounds45.minZ, 2);
    expect(frame45.maxX - frame45.minX).toBeCloseTo(vertexBounds45.maxX - vertexBounds45.minX, 2);
    expect(frame45.maxZ - frame45.minZ).toBeCloseTo(vertexBounds45.maxZ - vertexBounds45.minZ, 2);
    expect(projected45.max.x - projected45.min.x).toBeCloseTo(vertexBounds45.maxX - vertexBounds45.minX, 2);
    expect(projected45.max.z - projected45.min.z).toBeCloseTo(vertexBounds45.maxZ - vertexBounds45.minZ, 2);
  });

  it("handles older saved CAD-modified wrapped designs (cadBrepFrame without recentered) without breaking old plain wraps", () => {
    const wrapped = (cylinderWrappedShapes([flatStripBox()], 40, false) as WorkplaneShape[])[0];
    const cadBody = cadRecenter(wrapped);
    // Simulate an older .lyl file that had cadBrepFrame + cylinderWrap: { diameter: 40 } (no recentered flag).
    const legacyCadWrap = canonicalizeShape({
      ...cadBody,
      cylinderWrap: { diameter: 40 },
      rotation: 90,
    });
    expect(hasCylinderAxisWrapBox(legacyCadWrap)).toBe(false);
    const aabb = meshAabb(legacyCadWrap);
    expect(aabb.maxX - aabb.minX).toBeCloseTo(shapeDepth(cadBody), 2);
    expect(aabb.maxZ - aabb.minZ).toBeCloseTo(shapeWidth(cadBody), 2);

    // Even if cadBrepFrame is later cleared (e.g. Simplify), recentered: true still keeps vertex-based bounds.
    const simplified = canonicalizeShape({ ...cadBody, cadBrep: undefined, cadBrepFrame: undefined, rotation: 90 });
    expect(hasCylinderAxisWrapBox(simplified)).toBe(false);
    const aabbSimplified = meshAabb(simplified);
    expect(aabbSimplified.maxX - aabbSimplified.minX).toBeCloseTo(shapeDepth(cadBody), 2);
    expect(aabbSimplified.maxZ - aabbSimplified.minZ).toBeCloseTo(shapeWidth(cadBody), 2);
  });
});
