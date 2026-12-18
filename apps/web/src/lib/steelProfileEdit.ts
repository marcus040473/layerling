import { transformMesh } from "@/lib/editorMeshCore";
import { normalizeSteelProfileType, steelProfileNaturalSize, steelProfileSettings, steelProfileTypeChange, type SteelProfileFields } from "@/lib/steelProfile";
import { resizedShapeSize, shapeDepth, shapeWidth } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

/** Where a shape's point (in its own frame, before it is placed) stands in the design. */
function placedPoint(shape: WorkplaneShape, point: [number, number, number]) {
  return transformMesh({ name: "point", vertices: [point], faces: [] }, shape).vertices[0];
}

/**
 * A change to a corrugated sheet's or steel section's settings (Discussion #2824) with its box made to fit: the new
 * settings, the length, width and height they give, stretched as much as the old box stretched the old part, moved so
 * that the middle of the part's foot stays where it was, also when the part is turned: a beam stood upright as a column
 * keeps its foot on the floor.
 *
 * A new type with no measures of its own takes that type's start (steelProfileTypeChange): an H after an I is a wide-flange
 * beam, a sheet after a beam a whole panel, rather than the old measures under a new name.
 */
export function steelProfileSettingsPatch(shape: WorkplaneShape, change: SteelProfileFields): Partial<WorkplaneShape> {
  const current = steelProfileSettings(shape);
  let wanted = change;
  if (change.steelType !== undefined) {
    const type = normalizeSteelProfileType(change.steelType);
    if (type !== current.steelType) wanted = { ...steelProfileTypeChange(type), steelLength: current.steelLength, ...change, steelType: type };
  }
  const before = steelProfileNaturalSize(shape);
  const after = steelProfileNaturalSize({ ...shape, ...wanted });
  const ratio = (box: number, own: number) => (Number.isFinite(box) && box > 0 && own > 0 ? box / own : 1);
  const width = after.width * ratio(shapeWidth(shape), before.width);
  const depth = after.depth * ratio(shapeDepth(shape), before.depth);
  const height = after.height * ratio(shape.height, before.height);
  const sized = { ...shape, ...wanted, width, depth, height, size: resizedShapeSize(width, depth) };
  const was = placedPoint(shape, [0, 0, 0]);
  const now = placedPoint(sized, [0, 0, 0]);
  return {
    ...wanted,
    width,
    depth,
    height,
    size: sized.size,
    x: shape.x + was[0] - now[0],
    z: shape.z + was[2] - now[2],
    elevation: (shape.elevation ?? 0) + was[1] - now[1],
  };
}
