import { ARCH_PART_FIELD_KEYS, ARCH_PART_LIMITS, ARCH_PART_MAX_TEXT, ARCH_PART_MODELS, archPartCutoutBuild, archPartHasCutout, archPartModelOf, archPartNaturalSize, archPartOutlines } from "@/lib/archPartShape";
import { transformMesh } from "@/lib/editorMeshCore";
import { resizedShapeSize, shapeDepth, shapeWidth } from "@/lib/workplaneShapes";
import { surfaceTextureRegionPoint, type SurfaceTextureRegion } from "@/lib/surfaceTexture";
import type { WorkplaneShape } from "@/types/layerling";

/*
 * An architectural part with the wall or roof it is glued on (see archPartShape.ts): the texture kept away from under it,
 * and the cutout that goes through the wall behind it.
 */

/** How far a part's outline may lie off the textured body's box and still count as on it, mm. */
const REACH = 2;

/** Whether an architectural part keeps a texture away from under it (see archPartTextureRegions). */
export function keepsTextureAway(shape: WorkplaneShape) {
  return shape.kind === "archPart" && !shape.hidden && !shape.hole && !shape.archPartCutout && shape.archPartPose !== "print" && shape.archPartSmoothTexture !== false;
}

/**
 * The regions a texture on a body leaves smooth for the architectural parts glued onto it (WorkplaneShape.kind
 * "archPart"): per part the outlines of its frame, sill and jambs on the plane it is glued on, grown by its glue clearance
 * (archPartOutlines), seen along the way its back faces - so the bricks or boards end cleanly round a window and it sits
 * on a smooth bed. `positions` are the body's triangles as the texture takes them (surfaceTextureInput, nine numbers
 * each): a region's points are measured from the middle of their box. Only parts whose outlines touch that box count.
 * They go to SurfaceTextureSettings.exceptRegions of every layer, and are worked out each time the texture is made,
 * where the parts stand then (like the masks, see surfaceTextureMasksFor).
 */
export function archPartTextureRegions(target: WorkplaneShape, shapes: readonly WorkplaneShape[], positions: ArrayLike<number>): SurfaceTextureRegion[] {
  if (positions.length < 9) return [];
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k += 1) {
      lo[k] = Math.min(lo[k], positions[i + k]);
      hi[k] = Math.max(hi[k], positions[i + k]);
    }
  }
  const middle = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2);
  const near = ([x, y, z]: readonly number[]) =>
    x >= lo[0] - REACH && x <= hi[0] + REACH && y >= lo[1] - REACH && y <= hi[1] + REACH && z >= lo[2] - REACH && z <= hi[2] + REACH;
  const regions: SurfaceTextureRegion[] = [];
  for (const shape of shapes) {
    if (shape.id === target.id || !keepsTextureAway(shape)) continue;
    const outlines = archPartOutlines(shape);
    if (!outlines.length) continue;
    // The part's own origin and the way up from it go along with the outlines, where it stands in the design.
    const placed = transformMesh({ name: "outline", vertices: [[0, 0, 0], [0, 1, 0], ...outlines.flat()], faces: [] }, shape).vertices;
    const [origin, up] = placed;
    const nx = up[0] - origin[0], ny = up[1] - origin[1], nz = up[2] - origin[2];
    const length = Math.hypot(nx, ny, nz);
    if (!(length > 1e-9)) continue;
    const normal: [number, number, number] = [nx / length, ny / length, nz / length];
    let at = 2;
    for (const outline of outlines) {
      const points = placed.slice(at, at + outline.length);
      at += outline.length;
      if (points.length < 3 || !points.some(near)) continue;
      regions.push({ normal, points: points.map((point) => surfaceTextureRegionPoint(normal, middle, point)) });
    }
  }
  return regions;
}

/** A layer of a texture with the parts' regions left smooth as well (see archPartTextureRegions). */
export function withArchPartRegions<T extends { exceptRegions: SurfaceTextureRegion[] }>(layer: T, target: WorkplaneShape, shapes: readonly WorkplaneShape[], positions: ArrayLike<number>): T {
  if (!shapes.some(keepsTextureAway)) return layer;
  const regions = archPartTextureRegions(target, shapes, positions);
  return regions.length ? { ...layer, exceptRegions: [...layer.exceptRegions, ...regions] } : layer;
}

/**
 * The cutout of an architectural part as a hole of its own (archPartCutout), where it goes behind the part as it stands:
 * the openings behind its panes for a light, the opening under a dormer, the flue down through the roof. Turned and
 * stretched as the part is; grouped with the wall or roof it cuts through it. Null when the part has none with its
 * settings (a light hole switched off, a solid chimney) or in the print pose.
 */
export function archPartCutoutShape(part: WorkplaneShape): Omit<WorkplaneShape, "id" | "name"> | null {
  if (part.kind !== "archPart" || part.archPartCutout || part.archPartPose === "print" || !archPartHasCutout(part)) return null;
  const cutout = archPartCutoutBuild(part);
  const ratio = (value: number, own: number) => (Number.isFinite(value) && value > 0 && own > 0 ? value / own : 1);
  const sx = ratio(shapeWidth(part), cutout.partNatural.width);
  const sy = ratio(part.height, cutout.partNatural.height);
  const sz = ratio(shapeDepth(part), cutout.partNatural.depth);
  const width = cutout.natural.width * sx;
  const height = cutout.natural.height * sy;
  const depth = cutout.natural.depth * sz;
  // Its middle in the part's frame, then where that stands in the design.
  const [ox, oy, oz] = cutout.offset;
  const [middle] = transformMesh({ name: "cutout", vertices: [[ox * sx, part.height / 2 + oy * sy, oz * sz]], faces: [] }, part).vertices;
  const { groupedShapes: _children, surfaceTexture: _texture, surfaceTextureLayers: _layers, paint: _paint, ...rest } = part;
  return {
    ...rest,
    archPartCutout: true,
    hole: true,
    width,
    depth,
    height,
    size: resizedShapeSize(width, depth),
    x: middle[0],
    z: middle[2],
    elevation: middle[1] - height / 2,
  };
}

/** Where a shape's point (in its own frame, before it is placed) stands in the design. */
function placedPoint(shape: WorkplaneShape, point: [number, number, number]) {
  return transformMesh({ name: "point", vertices: [point], faces: [] }, shape).vertices[0];
}

/**
 * A change to a building part's settings with its box made to fit: the part's new own size, stretched as much as the box
 * was (not at all for another part of the catalogue, whose settings start from its own), and moved so that the middle
 * of its underside - where it is glued on - stays where it was, also on a wall or a roof.
 */
export function archPartSettingsPatch(shape: WorkplaneShape, patch: Partial<WorkplaneShape>): Partial<WorkplaneShape> {
  const draft = { ...shape, ...patch };
  const before = archPartNaturalSize(shape);
  const after = archPartNaturalSize(draft);
  const ratio = (box: number, own: number) => (Number.isFinite(box) && box > 0 && own > 0 ? box / own : 1);
  const otherPart = archPartModelOf(draft.archPartModel).id !== archPartModelOf(shape.archPartModel).id;
  const width = after.width * (otherPart ? 1 : ratio(shapeWidth(shape), before.width));
  const height = after.height * (otherPart ? 1 : ratio(shape.height, before.height));
  const depth = after.depth * (otherPart ? 1 : ratio(shapeDepth(shape), before.depth));
  const sized = { ...draft, width, height, depth, size: resizedShapeSize(width, depth) };
  const was = placedPoint(shape, [0, 0, 0]);
  const now = placedPoint(sized, [0, 0, 0]);
  return {
    ...patch,
    width,
    height,
    depth,
    size: sized.size,
    x: shape.x + was[0] - now[0],
    z: shape.z + was[2] - now[2],
    elevation: (shape.elevation ?? 0) + was[1] - now[1],
  };
}

/** The patch that makes a building part another part of the catalogue: its settings back to that part's own. */
export function archPartModelPatch(shape: WorkplaneShape, model: string): Partial<WorkplaneShape> {
  const reset = Object.fromEntries(ARCH_PART_FIELD_KEYS.filter((key) => key !== "archPartModel" && key !== "archPartPose" && key !== "archPartSmoothTexture" && key !== "archPartCutout").map((key) => [key, undefined]));
  return archPartSettingsPatch(shape, { ...reset, archPartModel: model });
}

const MCP_ARCH_PART_NUMBERS = {
  archPartWidth: ARCH_PART_LIMITS.width,
  archPartHeight: ARCH_PART_LIMITS.height,
  archPartRelief: ARCH_PART_LIMITS.relief,
  archPartPanes: ARCH_PART_LIMITS.panes,
  archPartArch: ARCH_PART_LIMITS.arch,
  archPartSmokeDia: ARCH_PART_LIMITS.smokeDia,
  archPartRoofAngle: ARCH_PART_LIMITS.roofAngle,
  archPartWall: ARCH_PART_LIMITS.wall,
  archPartClearance: ARCH_PART_LIMITS.clearance,
} as const;
const MCP_ARCH_PART_SWITCHES = ["archPartOpenPanes", "archPartLightHole", "archPartHollow", "archPartBevel", "archPartSmoothTexture"] as const;

/** The building part's settings an assistant asked for (create_shape, update_object), checked; an Error says what is wrong. */
export function mcpArchPartFields(params: Record<string, unknown>): Partial<WorkplaneShape> {
  const fields: Partial<WorkplaneShape> = {};
  if (params.archPartModel !== undefined) {
    if (typeof params.archPartModel !== "string" || !ARCH_PART_MODELS.some((model) => model.id === params.archPartModel)) {
      throw new Error(`archPartModel must be one of ${ARCH_PART_MODELS.map((model) => model.id).join(", ")}`);
    }
    fields.archPartModel = params.archPartModel;
  }
  for (const [key, [min, max]] of Object.entries(MCP_ARCH_PART_NUMBERS) as [keyof typeof MCP_ARCH_PART_NUMBERS, readonly [number, number]][]) {
    const value = params[key];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) throw new Error(`${key} must be a number from ${min} to ${max}`);
    fields[key] = key === "archPartPanes" ? Math.round(value) : value;
  }
  for (const key of MCP_ARCH_PART_SWITCHES) {
    const value = params[key];
    if (value === undefined) continue;
    if (typeof value !== "boolean") throw new Error(`${key} must be true or false`);
    fields[key] = value;
  }
  if (params.archPartText !== undefined) {
    if (typeof params.archPartText !== "string" || params.archPartText.length > ARCH_PART_MAX_TEXT) throw new Error(`archPartText must be a text of at most ${ARCH_PART_MAX_TEXT} characters`);
    fields.archPartText = params.archPartText;
  }
  if (params.archPartPose !== undefined) {
    if (params.archPartPose !== "mount" && params.archPartPose !== "print") throw new Error("archPartPose must be mount or print");
    fields.archPartPose = params.archPartPose === "print" ? "print" : undefined;
  }
  return fields;
}

/** Whether an assistant's call names any of a building part's settings. */
export function mcpNamesArchPartFields(params: Record<string, unknown>) {
  return ARCH_PART_FIELD_KEYS.some((key) => key !== "archPartCutout" && params[key] !== undefined);
}
