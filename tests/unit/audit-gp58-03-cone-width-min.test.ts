import { describe, expect, it } from "vitest";
import { getShapeProperties, type ShapeInspectorUpdateOptions } from "@/components/workplane/ShapeInspector";
import { patchFromInspector } from "@/components/WorkplaneViewport";
import { meshForShape } from "@/lib/editorMeshCore";
import { makeShapeFromAsset, toolbarShapeAssets } from "@/lib/shapeCatalog";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import { canonicalizeShape, shapeDepth, shapeWidth } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

function applyRange(shape: WorkplaneShape, id: string, value: number): WorkplaneShape {
  let appliedPatch: Partial<WorkplaneShape> | null = null;
  let appliedOptions: ShapeInspectorUpdateOptions | undefined;
  const props = getShapeProperties(
    shape,
    (patch, options) => {
      appliedPatch = patch;
      appliedOptions = options;
    },
    DEFAULT_WORKPLANE_WORKSPACE,
  );
  const prop = props.find((entry) => entry.id === id && (!entry.type || entry.type === "range"));
  expect(prop).toBeDefined();
  if (!prop || (prop.type && prop.type !== "range")) throw new Error(`Missing range property ${id}`);
  prop.onChange(value);
  expect(appliedPatch).not.toBeNull();
  const patch = patchFromInspector(shape, appliedPatch!, appliedOptions, false, null, undefined, false);
  return canonicalizeShape({ ...shape, ...patch });
}

function meshSize(shape: WorkplaneShape) {
  const mesh = meshForShape(shape);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, y, z] of mesh.vertices) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { x: maxX - minX, y: maxY - minY, z: maxZ - minZ };
}

describe("Audit gp58-03: cone at its minimum keeps width, depth and baseRadius consistent", () => {
  it("does not double width and depth when setting the bottom radius to its minimum (0.005 mm, 0.01 mm wide)", () => {
    const asset = toolbarShapeAssets.find((entry) => entry.id === "cone")!;
    const cone = canonicalizeShape(makeShapeFromAsset(asset));
    const narrowed = applyRange(cone, "baseRadius", 0.005);

    expect(shapeWidth(narrowed)).toBeCloseTo(0.01, 5);
    expect(shapeDepth(narrowed)).toBeCloseTo(0.01, 5);
    expect(narrowed.baseRadius).toBeCloseTo(0.005, 5);

    const size = meshSize(narrowed);
    expect(size.x).toBeCloseTo(0.01, 3);
    expect(size.z).toBeCloseTo(0.01, 3);
  });
});
