import type { WorkplaneShape } from "@/types/layerling";

const xrayCache = new WeakMap<WorkplaneShape, WorkplaneShape>();

/**
 * A body as the X-ray view draws it: see-through, so what lies inside or behind shows - a thread
 * in its nut - and a group with each part in its own colour, so its parts can be told apart without opening it. Holes
 * and hidden bodies stay as they are, and so does a tool's preview (the red overlap of Check clearance). Only the view: the design is not changed.
 * Unchanged bodies keep their object via WeakMap so viewport sync hits its `known.shape === shape` fast path.
 */
export function xrayLook(shape: WorkplaneShape): WorkplaneShape {
  if (shape.hole || shape.hidden || shape.previewOnly) return shape;
  const cached = xrayCache.get(shape);
  if (cached) return cached;
  const next = shape.groupedShapes?.length ? { ...shape, transparent: true, multicolor: true } : { ...shape, transparent: true };
  xrayCache.set(shape, next);
  return next;
}
