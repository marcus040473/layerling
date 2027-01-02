import { groupedShape, rebuiltGroupFinish, tryBuildGroupedShapeSync } from "@/lib/editorBooleans";
import {
  canonicalShapeList,
  editorHistoryEntry,
  historyWithUnfinishedState,
  projectSceneFingerprint,
  projectShapesFingerprint,
  type EditorHistoryEntry,
  type EditorHistoryExportLimit,
  type EditorHistoryState,
} from "@/lib/editorHistory";
import { groupShowsPartColors } from "@/lib/groupColors";
import {
  groupDeformOf,
  groupLinksOf,
  groupMarksOf,
  isTurnedDeformedGroup,
  partsUntouched,
  returnDeformedGroupToPose,
  unturnPartsForDeformedGroup,
} from "@/lib/groupMarks";
import {
  multicolorOfRebuiltGroup,
  rebuiltMulticolorIsFromPaint,
  withPaintOfClosedGroup,
  type NewPartPaint,
} from "@/lib/groupPaint";
import { withListFolder } from "@/lib/listFolders";
import { madeToKeep } from "@/lib/manifoldHandle";
import { notesAfterShapeChange } from "@/lib/noteAnchoring";
import { openGroupPartOrder, type OpenGroupLevel } from "@/lib/openGroupParts";
import { canPaintShape } from "@/lib/paint";
import { withRebasedPaint } from "@/lib/paintMesh";
import {
  COMPACT_RESOURCE_KEYS,
  COMPACT_STRING_KEYS,
  objectResourceSignature,
  stringResourceSignature,
} from "@/lib/resourceSignature";
import { carryShapePivot } from "@/lib/rotationPivot";
import { rebuiltGroupTransparency } from "@/lib/selectionTransparency";
import { withNameOf } from "@/lib/shapeCatalog";
import { reopenedLooseBricks } from "@/lib/surfaceTextureShape";
import { ungroupedParts } from "@/lib/ungroupAllLevels";
import { canonicalizeShape, shapeHasShapeDeform, withHoleMode } from "@/lib/workplaneShapes";
import type { PlacementWorkplane } from "@/lib/placementWorkplaneFrame";
import type { WorkplaneNote, WorkplaneShape } from "@/types/layerling";

export type RebuiltGroupOperation = "group" | "intersection" | "hull" | "blend" | "bundle" | "loft";

export type GroupRebuildAsync = (
  original: WorkplaneShape,
  parts: WorkplaneShape[],
  paintedInside?: readonly NewPartPaint[],
) => Promise<{ group: WorkplaneShape; mergeWarning: string } | { group: null; failure: string }>;

export type ClosedOpenGroupScene = {
  shapes: WorkplaneShape[];
  notes: WorkplaneNote[];
};

export type ClosedOpenGroupOutcome =
  | { ok: true; shapes: WorkplaneShape[]; notes: WorkplaneNote[] }
  | { ok: false; failure: string };

const SINGLE_PART_LINK_KEYS = [
  "gridfinityLabelOf",
  "gridfinityLabelShelf",
  "gridfinityLabelOwnText",
  "gridfinityKeyOf",
  "gridfinityClipOf",
  "vasePartOf",
  "surfaceFillOf",
  "supportRibFor",
] as const;

/**
 * The one part a group or bundle comes down to takes over the group's links to another body (a bin's swap label, key or
 * clip, a vase part, a texture fill, a support rib), where it has none of its own: otherwise "Add labels" no longer
 * finds the blank label left after its text was deleted and lays a second one on it (Antigravity round 32).
 */
export function withGroupLinksOnPart(part: WorkplaneShape, group: WorkplaneShape): WorkplaneShape {
  const carried: Partial<Pick<WorkplaneShape, (typeof SINGLE_PART_LINK_KEYS)[number]>> = {};
  for (const key of SINGLE_PART_LINK_KEYS) {
    if (group[key] && !part[key]) carried[key] = group[key];
  }
  return Object.keys(carried).length ? { ...part, ...carried } : part;
}

/**
 * Applies `original`'s identity, appearance, marks, links, deformation, pivot, folder and own paint to a newly built
 * group body. Shared by `rebuildGroupFromParts` (Done / Add / TakeOut / Stretch / KeepParts) and `tryRebuildGroupSync`
 * so closing a group for saving matches Done field-for-field.
 */
export function finalizeRebuiltGroup(
  original: WorkplaneShape,
  rawGroup: WorkplaneShape,
  operation: RebuiltGroupOperation,
  parts: readonly WorkplaneShape[],
  turnedDeform: boolean,
  paintedInside?: readonly NewPartPaint[],
): WorkplaneShape {
  // Its colour stays if it had been given one apart from its first part.
  const firstSolid = original.groupedShapes?.find((child) => !child.hole) ?? original.groupedShapes?.[0];
  const ownColour = Boolean(firstSolid && firstSolid.color !== original.color);
  const rebuilt = canonicalizeShape({ ...rawGroup, groupOperation: operation });
  const deformOriginal = turnedDeform ? { ...original, rotation: 0, rotationX: 0, rotationZ: 0 } : original;
  const multicolor = multicolorOfRebuiltGroup(original, parts, paintedInside);
  const builtGroup: WorkplaneShape = {
    ...withNameOf(original, rebuilt),
    id: original.id,
    color: ownColour ? original.color : rebuilt.color,
    transparent: rebuiltGroupTransparency(original, rebuilt),
    hidden: original.hidden,
    groupResize: original.groupResize,
    // Its pinned sizes, and the overall sizes it shares with other bodies, stay too (Discussions #2458, #2464).
    pinnedSizes: original.pinnedSizes,
    pinnedSelections: original.pinnedSelections,
    // The calculations in its fields, its shape lock and its part in another body's texture stay too (Antigravity round 30).
    ...(original.formulas ? { formulas: original.formulas } : {}),
    ...(original.shapeLocked ? { shapeLocked: original.shapeLocked } : {}),
    ...(original.surfaceTextureMask ? { surfaceTextureMask: original.surfaceTextureMask } : {}),
    ...(original.surfacePatternPair ? { surfacePatternPair: true } : {}),
    ...(original.keepShapeZone ? { keepShapeZone: original.keepShapeZone } : {}),
    // Multicolor switched on or off stays so after Done; a group cut into one body lost it and turned one colour (#1323).
    // One that never had the choice stays so: the cut now sets it on its own for a body of several colours (Discussion #2604).
    // A part painted since switches it on, or its colours were gone after Done.
    multicolor,
    multicolorFromPaint: rebuiltMulticolorIsFromPaint(original, multicolor) || undefined,
    // A name tag, icon tag, QR code, SBC board or fan stays one, with its card (Discussion #1692).
    ...groupMarksOf(original),
    // A lid with its labels, an insert, a mold part, a rib keep their link, the finish its look (Antigravity round 29).
    ...groupLinksOf(original, parts.length),
    ...groupDeformOf(deformOriginal, rebuilt),
    ...reopenedLooseBricks(original),
    finish: rebuiltGroupFinish(original, rebuilt, operation),
  };
  const group = canonicalizeShape(
    carryShapePivot(
      original,
      withHoleMode(turnedDeform ? returnDeformedGroupToPose(original, builtGroup) : builtGroup, Boolean(original.hole)),
    ),
  );
  // The group stays in its folder of the object list, and parts that joined it come out of it into that folder.
  const filed = withListFolder(group, original.listFolder);
  // The group's own paint (paint.ts) goes over to the group built again, where it lay in the world.
  return original.paint?.length && canPaintShape(filed) ? withRebasedPaint(original, filed) : filed;
}

/** Compact part text for untouched checks: uses cached signatures for heavy meshes/BREPs so huge imports stay O(1). */
function compactPartText(part: WorkplaneShape): string {
  const { id: _id, locked: _locked, listFolder: _listFolder, ...own } = canonicalizeShape(part);
  return JSON.stringify(own, (key, value) => {
    if (COMPACT_RESOURCE_KEYS.has(key) && value && typeof value === "object") {
      return objectResourceSignature(value as object).fingerprint;
    }
    if (COMPACT_STRING_KEYS.has(key) && typeof value === "string") {
      return stringResourceSignature(value).fingerprint;
    }
    if (typeof value === "number") return Math.round(value * 1e4) / 1e4 + 0;
    if (value === false) return undefined;
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(
      Object.entries(value)
        .filter(([name]) => key !== "groupedShapes" || name !== "id")
        .sort(([left], [right]) => (left < right ? -1 : 1)),
    );
  });
}

/**
 * Whether `parts` are identical to what opening `original` produced, so `original` itself can be saved directly
 * without running the geometry kernel (also preserving edge treatments, CAD BREPs and linear rails).
 * Multicolor groups and bundles compare in order so dragged list reordering is honoured.
 */
export function partsUntouchedForSave(original: WorkplaneShape, parts: readonly WorkplaneShape[]): boolean {
  const opened = ungroupedParts({ ...original, hidden: false });
  if (opened.length !== parts.length) return false;
  const openedTexts = opened.map(compactPartText);
  const currentTexts = parts.map(compactPartText);
  if (groupShowsPartColors(original)) {
    return currentTexts.every((text, index) => text === openedTexts[index]);
  }
  openedTexts.sort();
  currentTexts.sort();
  return currentTexts.every((text, index) => text === openedTexts[index]);
}

/** The live unlocked parts belonging to `level` in the exact order Done rebuilds them in. */
export function openGroupLevelParts(level: OpenGroupLevel, shapes: readonly WorkplaneShape[]): WorkplaneShape[] {
  const byId = new Map(shapes.map((shape) => [shape.id, shape]));
  const openedIds = new Set(level.openedIds ?? level.childIds);
  return openGroupPartOrder(level.childIds, openedIds, shapes.map((shape) => shape.id)).flatMap((id) => {
    const shape = byId.get(id);
    return shape ? [{ ...shape, locked: false }] : [];
  });
}

/** Applies the object-list folder move rule used by Done when every part was moved into one folder while open. */
export function effectiveOriginalForOpenGroup(original: WorkplaneShape, parts: readonly WorkplaneShape[]): WorkplaneShape {
  const inOnePlace = (list: readonly WorkplaneShape[]) =>
    list.length > 0 && list.every((shape) => shape.listFolder === list[0]!.listFolder);
  const shared = parts[0]?.listFolder;
  const remembered = original.groupedShapes ?? [];
  const moved =
    inOnePlace(parts)
    && shared !== original.listFolder
    && !(inOnePlace(remembered) && remembered[0]!.listFolder === shared);
  return moved ? withListFolder(original, shared) : original;
}

/** Cache key for one open-group level rebuild. */
export function openGroupLevelCacheKey(
  effectiveOriginal: WorkplaneShape,
  parts: readonly WorkplaneShape[],
  painted?: readonly NewPartPaint[],
): string {
  const bodyKey = projectShapesFingerprint([effectiveOriginal, ...parts]);
  return painted?.length ? `${bodyKey}|${JSON.stringify(painted)}` : bodyKey;
}

/**
 * Rebuilds a single open group synchronously when possible:
 * - Untouched groups (of any kind, preserving edge treatments / BREPs / meshes / rails / deforms)
 * - Bundles (`groupOperation === "bundle"`)
 * - Plain solid groups and clean axis-aligned box-minus-box groups
 * Returns `null` when an async kernel rebuild (`rebuildGroupFromParts`) is required.
 */
export function tryRebuildGroupSync(
  original: WorkplaneShape,
  parts: readonly WorkplaneShape[],
  paintedInside?: readonly NewPartPaint[],
): WorkplaneShape | null {
  if (!paintedInside?.length && partsUntouchedForSave(original, parts)) {
    return original;
  }
  if ((original.linearRail || original.linearCarriage) && partsUntouched(original, parts)) {
    return original;
  }
  const operation: RebuiltGroupOperation =
    original.groupOperation === "intersection"
    || original.groupOperation === "hull"
    || original.groupOperation === "blend"
    || original.groupOperation === "bundle"
    || original.groupOperation === "loft"
      ? original.groupOperation
      : "group";
  if (
    (!original.groupOperation || original.groupOperation === "group" || original.groupOperation === "bundle" || original.groupOperation === "intersection")
    && !paintedInside?.length
    && shapeHasShapeDeform(original)
    && partsUntouched(original, parts)
  ) {
    return original;
  }
  if (operation !== "bundle" && operation !== "group") return null;
  const turnedDeform = isTurnedDeformedGroup(original);
  const buildParts = turnedDeform ? unturnPartsForDeformedGroup(original, parts) : parts.slice();
  const rawGroup = operation === "bundle"
    ? madeToKeep(() => groupedShape(buildParts))
    : tryBuildGroupedShapeSync(buildParts);
  if (!rawGroup) return null;
  return finalizeRebuiltGroup(original, rawGroup, operation, parts, turnedDeform, paintedInside);
}

function collapseSingleOrEmptyLevel(
  workingShapes: WorkplaneShape[],
  workingNotes: WorkplaneNote[],
  workingLevels: OpenGroupLevel[],
  levelIndex: number,
  parts: WorkplaneShape[],
): { shapes: WorkplaneShape[]; notes: WorkplaneNote[] } {
  const session = workingLevels[levelIndex]!;
  const original = session.original;
  const outer = workingLevels.slice(0, levelIndex);
  const parent = outer.at(-1);
  if (parent && parts.length === 1) {
    const at = parent.childIds.indexOf(original.id) + 1;
    workingLevels[levelIndex - 1] = withPaintOfClosedGroup(
      { ...parent, childIds: [...parent.childIds.slice(0, at), parts[0]!.id, ...parent.childIds.slice(at)] },
      original.id,
      parts[0]!,
      parts,
      session.painted,
    );
  }
  const byId = new Map(workingShapes.map((shape) => [shape.id, shape]));
  const rawPart = parts.length === 1 ? (byId.get(parts[0]!.id) ?? parts[0]!) : null;
  const linked = rawPart ? withGroupLinksOnPart(rawPart, original) : null;
  const nextShapes = linked && linked !== rawPart
    ? workingShapes.map((shape) => (shape.id === linked.id ? linked : shape))
    : workingShapes;
  const nextNotes = notesAfterShapeChange(
    workingNotes,
    workingShapes.filter((shape) => shape.id !== parts[0]?.id),
    nextShapes,
    new Set(outer.map((level) => level.original.id)),
  );
  return { shapes: nextShapes, notes: nextNotes };
}

function applyClosedLevel(
  workingShapes: WorkplaneShape[],
  workingNotes: WorkplaneNote[],
  workingLevels: OpenGroupLevel[],
  levelIndex: number,
  parts: WorkplaneShape[],
  regrouped: WorkplaneShape,
): { shapes: WorkplaneShape[]; notes: WorkplaneNote[] } {
  const session = workingLevels[levelIndex]!;
  const outer = workingLevels.slice(0, levelIndex);
  if (levelIndex > 0) {
    workingLevels[levelIndex - 1] = withPaintOfClosedGroup(
      workingLevels[levelIndex - 1]!,
      session.original.id,
      regrouped,
      parts,
      session.painted,
    );
  }
  const partIds = new Set(parts.map((shape) => shape.id));
  const nextShapes = [...workingShapes.filter((shape) => !partIds.has(shape.id)), regrouped];
  const nextNotes = notesAfterShapeChange(
    workingNotes,
    workingShapes,
    nextShapes,
    new Set(outer.map((level) => level.original.id)),
    true,
  );
  return { shapes: nextShapes, notes: nextNotes };
}

/**
 * Folds all open group levels from innermost to outermost synchronously using `tryRebuildGroupSync` and an optional
 * per-level cache. Returns `null` if any level needs an async kernel rebuild that is not cached yet.
 * Never mutates the caller's live shapes, notes, or open-group stack.
 */
export function closeOpenGroupsSync(
  shapes: readonly WorkplaneShape[],
  notes: WorkplaneNote[],
  levels: readonly OpenGroupLevel[],
  cacheLookup?: (key: string) => WorkplaneShape | undefined,
): ClosedOpenGroupScene | null {
  if (levels.length === 0) {
    return { shapes: canonicalShapeList(shapes.slice()), notes };
  }
  let workingShapes = shapes.slice();
  let workingNotes = notes;
  const workingLevels = levels.slice();
  for (let index = workingLevels.length - 1; index >= 0; index -= 1) {
    const session = workingLevels[index]!;
    const parts = openGroupLevelParts(session, workingShapes);
    if (parts.length < 2) {
      const collapsed = collapseSingleOrEmptyLevel(workingShapes, workingNotes, workingLevels, index, parts);
      workingShapes = collapsed.shapes;
      workingNotes = collapsed.notes;
      continue;
    }
    const effectiveOriginal = effectiveOriginalForOpenGroup(session.original, parts);
    const key = cacheLookup ? openGroupLevelCacheKey(effectiveOriginal, parts, session.painted) : "";
    const regrouped = tryRebuildGroupSync(effectiveOriginal, parts, session.painted ?? []) ?? (key ? cacheLookup?.(key) : undefined) ?? null;
    if (!regrouped) return null;
    const applied = applyClosedLevel(workingShapes, workingNotes, workingLevels, index, parts, regrouped);
    workingShapes = applied.shapes;
    workingNotes = applied.notes;
  }
  return { shapes: canonicalShapeList(workingShapes), notes: workingNotes };
}

/**
 * Folds all open group levels from innermost to outermost, running `rebuildAsync` for levels that need an async
 * geometry kernel pass (Manifold cut, imported mesh merge, intersection, hull, blend, loft) and storing rebuilt
 * levels in `cacheStore` so subsequent sync saves/flushes hit the cache immediately.
 */
export async function closeOpenGroupsAsync(
  shapes: readonly WorkplaneShape[],
  notes: WorkplaneNote[],
  levels: readonly OpenGroupLevel[],
  rebuildAsync: GroupRebuildAsync,
  cacheLookup?: (key: string) => WorkplaneShape | undefined,
  cacheStore?: (key: string, group: WorkplaneShape) => void,
): Promise<ClosedOpenGroupOutcome> {
  if (levels.length === 0) {
    return { ok: true, shapes: canonicalShapeList(shapes.slice()), notes };
  }
  let workingShapes = shapes.slice();
  let workingNotes = notes;
  const workingLevels = levels.slice();
  for (let index = workingLevels.length - 1; index >= 0; index -= 1) {
    const session = workingLevels[index]!;
    const parts = openGroupLevelParts(session, workingShapes);
    if (parts.length < 2) {
      const collapsed = collapseSingleOrEmptyLevel(workingShapes, workingNotes, workingLevels, index, parts);
      workingShapes = collapsed.shapes;
      workingNotes = collapsed.notes;
      continue;
    }
    const effectiveOriginal = effectiveOriginalForOpenGroup(session.original, parts);
    const key = openGroupLevelCacheKey(effectiveOriginal, parts, session.painted);
    let regrouped = tryRebuildGroupSync(effectiveOriginal, parts, session.painted ?? []) ?? cacheLookup?.(key) ?? null;
    if (!regrouped) {
      const rebuilt = await rebuildAsync(effectiveOriginal, parts, session.painted ?? []);
      if (!rebuilt.group) {
        return { ok: false, failure: rebuilt.failure };
      }
      regrouped = rebuilt.group;
      cacheStore?.(key, regrouped);
    }
    const applied = applyClosedLevel(workingShapes, workingNotes, workingLevels, index, parts, regrouped);
    workingShapes = applied.shapes;
    workingNotes = applied.notes;
  }
  return { ok: true, shapes: canonicalShapeList(workingShapes), notes: workingNotes };
}

/** Fast count of top-level shapes once open groups are folded (for start-page card counts). */
export function closedShapeCount(shapes: readonly WorkplaneShape[], levels: readonly OpenGroupLevel[]): number {
  if (levels.length === 0) return shapes.length;
  const present = new Set(shapes.map((shape) => shape.id));
  const workingLevels = levels.map((level) => ({ id: level.original.id, childIds: level.childIds.slice() }));
  for (let index = workingLevels.length - 1; index >= 0; index -= 1) {
    const level = workingLevels[index]!;
    const matched = level.childIds.filter((id) => present.has(id));
    if (matched.length < 2) {
      if (index > 0 && matched.length === 1) {
        workingLevels[index - 1]!.childIds.push(matched[0]!);
      }
      continue;
    }
    matched.forEach((id) => present.delete(id));
    present.add(level.id);
  }
  return present.size;
}

/**
 * Selection ids valid for the closed-group snapshot: keeps selected ids still present at top level, and falls back
 * to the outermost closed group if the user had parts inside an open group selected.
 */
export function closedSelectionIds(
  selectedIds: readonly string[],
  closedShapes: readonly WorkplaneShape[],
  levels: readonly OpenGroupLevel[],
): string[] {
  const closedIds = new Set(closedShapes.map((shape) => shape.id));
  const kept = selectedIds.filter((id) => closedIds.has(id));
  if (kept.length > 0 || selectedIds.length === 0 || levels.length === 0) return kept;
  const outermostId = levels[0]!.original.id;
  return closedIds.has(outermostId) ? [outermostId] : [];
}

/**
 * Produces the undo history to persist for a design whose current (or viewed) state has open groups folded closed:
 * - Walks backwards from `requestedIndex` past trailing steps recorded while any group was open, keeping all earlier
 *   closed history intact.
 * - Appends the closed state via `historyWithUnfinishedState` (so an untouched open group reuses the pre-open closed
 *   step with zero duplicates, while an edited open group records one clean closed step whose fingerprint matches the
 *   saved shapes, notes and workplane).
 * Never mutates `entries`.
 */
export function historyForClosedOpenGroups(
  entries: EditorHistoryEntry[],
  requestedIndex: number,
  openCountAt: (entry: EditorHistoryEntry) => number,
  closedShapes: WorkplaneShape[],
  closedNotes: WorkplaneNote[],
  closedSelection: string[],
  placementWorkplane: PlacementWorkplane,
  limit: EditorHistoryExportLimit = "unlimited",
  now: number = Date.now(),
): EditorHistoryState {
  const shapesFingerprint = projectShapesFingerprint(closedShapes);
  const sceneFingerprint = projectSceneFingerprint(closedShapes, closedNotes, placementWorkplane);
  const makeCurrent = () => editorHistoryEntry(closedShapes, closedSelection, closedNotes, placementWorkplane, now);
  if (entries.length === 0) {
    return { entries: [makeCurrent()], index: 0 };
  }
  let baseIndex = Math.min(Math.max(0, requestedIndex), entries.length - 1);
  while (baseIndex >= 0 && openCountAt(entries[baseIndex]!) > 0) {
    baseIndex -= 1;
  }
  if (baseIndex < 0) {
    return { entries: [makeCurrent()], index: 0 };
  }
  const baseEntries = entries.slice(0, baseIndex + 1);
  return historyWithUnfinishedState(
    baseEntries,
    baseIndex,
    shapesFingerprint,
    makeCurrent,
    limit,
    now,
    sceneFingerprint,
  );
}
