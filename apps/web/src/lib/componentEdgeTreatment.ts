import { hasOneToOneCadComponentMapping } from "@/lib/cadModifierGroups";
import { compactEdgeTreatmentHistory } from "@/lib/edgeTreatmentHistory";
import { cloneAsGroupChild } from "@/lib/editorBooleans";
import { groupShowsPartColors } from "@/lib/groupColors";
import { canPaintShape } from "@/lib/paint";
import { withPaintFinished, withRebasedPaint } from "@/lib/paintMesh";
import { carryPreservedShapeMetadata } from "@/lib/shapeMetadataCarry";
import { canonicalizeShape, shapeDepth, shapeHasShapeDeform, shapeWidth } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

export type ComponentEdgePreview = {
  owner: number;
  shape: WorkplaneShape;
};

export type ComponentEdgeSession = {
  edges: ReadonlyArray<{ id: number; owner?: number }>;
  selectedEdgeIds: readonly number[];
  preserveEdgeSize: boolean;
  componentPreviews: ComponentEdgePreview[];
};

function shapeCenterDistance(a: WorkplaneShape, b: WorkplaneShape) {
  const ax = a.x;
  const ay = (a.elevation ?? 0) + a.height / 2;
  const az = a.z;
  const bx = b.x;
  const by = (b.elevation ?? 0) + b.height / 2;
  const bz = b.z;
  return Math.hypot(ax - bx, ay - by, az - bz);
}

function shapeDimensionDistance(a: WorkplaneShape, b: WorkplaneShape) {
  return Math.hypot(shapeWidth(a) - shapeWidth(b), a.height - b.height, shapeDepth(a) - shapeDepth(b));
}

export function matchCadComponentsToSources(sourceParts: WorkplaneShape[], componentPreviews: ComponentEdgePreview[]) {
  const candidates = componentPreviews.flatMap((component, componentIndex) =>
    sourceParts.map((source, sourceIndex) => ({
      component,
      componentIndex,
      sourceIndex,
      score: shapeCenterDistance(component.shape, source) + shapeDimensionDistance(component.shape, source) * 0.25,
    })),
  );
  candidates.sort((a, b) => a.score - b.score);

  const usedComponents = new Set<number>();
  const usedSources = new Set<number>();
  const ownerToSourceIndex = new Map<number, number>();
  candidates.forEach((candidate) => {
    if (usedComponents.has(candidate.componentIndex) || usedSources.has(candidate.sourceIndex)) return;
    usedComponents.add(candidate.componentIndex);
    usedSources.add(candidate.sourceIndex);
    ownerToSourceIndex.set(candidate.component.owner, candidate.sourceIndex);
  });
  return ownerToSourceIndex;
}

/**
 * Applies per-component CAD edge treatment results back onto a disjoint group's children when every visible child
 * maps 1:1 to a CAD component. Returns null to fall back to whole-group edge treatment history whenever children
 * would otherwise be lost or flattened (deformed, grown, hidden children, or flattened nested groups).
 */
export function applyComponentEdgeTreatmentToGroup(
  base: WorkplaneShape,
  preview: WorkplaneShape,
  sourceParts: WorkplaneShape[],
  session: ComponentEdgeSession,
  feature: NonNullable<WorkplaneShape["edgeTreatments"]>[number],
  createdAt: number,
  options: {
    isGrown?: (part: WorkplaneShape) => boolean;
    recordPart: (
      shape: WorkplaneShape,
      before: WorkplaneShape,
      partFeature: NonNullable<WorkplaneShape["edgeTreatments"]>[number],
      preserveEdgeSize: boolean,
      at: number,
    ) => WorkplaneShape;
    finishGroup?: (before: WorkplaneShape, made: WorkplaneShape) => WorkplaneShape;
  },
): WorkplaneShape | null {
  if (
    !base.groupedShapes?.length ||
    // A tapered or twisted/leaned group is sent to CAD as one baked final mesh
    // because the parent deformation cannot be represented by its undeformed
    // child primitives. Keep the treated result flattened instead of
    // rebuilding a nested group that would reintroduce the old pre-deform
    // children.
    shapeHasShapeDeform(base) ||
    // Replacing groupedShapes with sourceParts would drop hidden children or flatten nested groups opened for CAD.
    base.groupedShapes.some((part) => part.hidden) ||
    sourceParts.length !== base.groupedShapes.length ||
    // A part that grew in the kernel is not at its size here: the result stays one body.
    (options.isGrown && sourceParts.some(options.isGrown)) ||
    !hasOneToOneCadComponentMapping(sourceParts.length, session.componentPreviews.map((component) => component.owner))
  ) {
    return null;
  }

  const edgeById = new Map(session.edges.map((edge) => [edge.id, edge]));
  const ownerEdgeCounts = new Map<number, number>();
  session.selectedEdgeIds.forEach((edgeId) => {
    const owner = edgeById.get(edgeId)?.owner;
    if (typeof owner !== "number") return;
    ownerEdgeCounts.set(owner, (ownerEdgeCounts.get(owner) ?? 0) + 1);
  });
  if (ownerEdgeCounts.size === 0) {
    return null;
  }

  const ownerToSourceIndex = matchCadComponentsToSources(sourceParts, session.componentPreviews);
  if (ownerToSourceIndex.size !== sourceParts.length) {
    return null;
  }
  const componentByOwner = new Map(session.componentPreviews.map((component) => [component.owner, component]));
  const updatedSources = [...sourceParts];
  let changed = false;

  ownerEdgeCounts.forEach((edgeCount, owner) => {
    const sourceIndex = ownerToSourceIndex.get(owner);
    const component = componentByOwner.get(owner);
    if (sourceIndex === undefined || !component) return;
    const source = sourceParts[sourceIndex];
    const ownerFeature = { ...feature, edgeCount };
    // `cadModifierComponentPreviews` built `component.shape` from `sourceParts[owner]`; when geometric matching maps
    // `owner` to another `sourceIndex`, drop the wrong sibling's paint and rebase `source`'s own paint instead.
    const paintedComponent = sourceIndex === owner
      ? withPaintFinished(source, component.shape)
      : source.paint?.length && canPaintShape(component.shape)
        ? withRebasedPaint(source, { ...component.shape, paint: undefined })
        : { ...component.shape, paint: undefined };
    const childMulticolor = source.groupedShapes?.length && source.groupOperation !== "bundle" && source.multicolor === undefined && groupShowsPartColors(source)
      ? true
      : source.multicolor;
    const retargeted = canonicalizeShape(carryPreservedShapeMetadata(source, {
      ...paintedComponent,
      id: source.id,
      name: source.name,
      color: source.color,
      hole: source.hole || undefined,
      locked: source.locked,
      hidden: source.hidden,
      finish: source.finish,
      transparent: source.transparent,
      listFolder: source.listFolder,
      groupOperation: source.groupOperation,
      multicolor: childMulticolor,
      multicolorFromPaint: source.multicolorFromPaint,
      groupedShapes: source.groupedShapes,
      groupedBaseWidth: source.groupedBaseWidth,
      groupedBaseDepth: source.groupedBaseDepth,
      groupedBaseHeight: source.groupedBaseHeight,
    }));
    updatedSources[sourceIndex] = options.recordPart(retargeted, source, ownerFeature, session.preserveEdgeSize, createdAt);
    changed = true;
  });

  if (!changed) {
    return null;
  }

  const elevation = preview.elevation ?? 0;
  // `preview` now carries `importedMesh`; an uncut group that showed its parts' colours implicitly
  // (`multicolor === undefined && !base.importedMesh`) would otherwise flip `groupShowsPartColors` to false.
  const preservedMulticolor = base.groupOperation !== "bundle" && base.multicolor === undefined && groupShowsPartColors(base)
    ? true
    : base.multicolor;
  const result = canonicalizeShape({
    ...preview,
    multicolor: preservedMulticolor,
    edgeResizeMode: session.preserveEdgeSize ? "preserve" : "scale",
    edgeTreatments: base.edgeTreatments,
    edgeTreatmentHistory: base.edgeTreatmentHistory?.length ? compactEdgeTreatmentHistory(base.edgeTreatmentHistory) : undefined,
    groupedBaseWidth: shapeWidth(preview),
    groupedBaseDepth: shapeDepth(preview),
    groupedBaseHeight: preview.height,
    groupedShapes: updatedSources.map((shape) => cloneAsGroupChild(shape, preview.x, preview.z, elevation)),
  });
  return options.finishGroup ? options.finishGroup(base, result) : result;
}
