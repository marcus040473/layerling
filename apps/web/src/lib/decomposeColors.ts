import { colorAreas, coloredMeshIsClosed, COLOR_SPLIT_MAX_COLORS, weldColoredMesh, type ColoredMesh, type ColorSplitResult } from "@/lib/colorSplit";
import { decomposeLooseName, type DecomposePartFacts, type DecomposeSettings } from "@/lib/decompose";
import type { DecomposeCutOutcome, DecomposeLooseParts } from "@/lib/decomposeCut";
import { meshForShape, type MeshData } from "@/lib/editorMeshCore";
import { t } from "@/lib/i18n";
import { meshIsClosed } from "@/lib/punchTool";
import { splitFitPieceSize } from "@/lib/splitFit";
import { importedShapeFromTriangleSoup } from "@/lib/stlImport";
import type { WorkplaneShape } from "@/types/layerling";

/*
 * Decompose by colours (decompose.ts, colorSplit.ts): where the colours of the selection come from, and the pieces made
 * of them. Three kinds of selection have colours to cut along:
 *
 * - "paint":   one body painted with the Paint tool - its faces carry the colours;
 * - "patches": the parts of a coloured 3MF whose colours came in as patches of one surface (each part open, all of them
 *              together closed) - they are put together into one body again, each patch keeping its colour;
 * - "bodies":  closed bodies of different colours - each colour becomes one piece, where they overlap the later one
 *              keeps the overlap, as the 3MF export does it.
 *
 * Anything else says why it cannot: one colour only, an open surface, or more colours than a body can be cut into.
 */

export type DecomposeColorEntry = { color: string; area: number };

export type DecomposeColorSource =
  | { kind: "paint" | "patches"; input: ColoredMesh; targets: WorkplaneShape[]; colors: DecomposeColorEntry[] }
  | { kind: "bodies"; targets: WorkplaneShape[]; colors: DecomposeColorEntry[] }
  | { kind: "oneColor" | "open" | "tooMany"; colors: DecomposeColorEntry[] };

/** The surface of a mesh in mm², for the share each colour has when the colours are whole bodies. */
function meshArea(mesh: MeshData) {
  return colorAreas({ mesh, faceColors: mesh.faces.map(() => "#000000") })[0]?.area ?? 0;
}

/**
 * Where the colours of `targets` come from (see the top of this file). `painted` gives a painted body's world mesh with
 * the colour of each face (paintedWorldMesh), or null for a body without paint.
 */
export function decomposeColorSource(targets: readonly WorkplaneShape[], painted: (shape: WorkplaneShape) => ColoredMesh | null): DecomposeColorSource {
  const solids = targets.filter((shape) => !shape.hole && !shape.hidden);
  if (solids.length === 1) {
    const paint = painted(solids[0]);
    if (!paint) return { kind: "oneColor", colors: [] };
    const welded = weldColoredMesh(paint);
    const colors = colorAreas(welded);
    if (colors.length < 2) return { kind: "oneColor", colors };
    if (colors.length > COLOR_SPLIT_MAX_COLORS) return { kind: "tooMany", colors };
    return { kind: coloredMeshIsClosed(welded) ? "paint" : "open", input: paint, targets: [...solids], colors } as DecomposeColorSource;
  }
  const meshes = solids.map((shape) => meshForShape(shape));
  const areas = new Map<string, number>();
  solids.forEach((shape, index) => areas.set(shape.color, (areas.get(shape.color) ?? 0) + meshArea(meshes[index])));
  const colors = [...areas].map(([color, area]) => ({ color, area })).sort((a, b) => b.area - a.area || a.color.localeCompare(b.color));
  if (colors.length < 2) return { kind: "oneColor", colors };
  if (colors.length > COLOR_SPLIT_MAX_COLORS) return { kind: "tooMany", colors };
  if (meshes.every((mesh) => meshIsClosed(mesh))) return { kind: "bodies", targets: [...solids], colors };
  const input: ColoredMesh = {
    mesh: { name: solids[0].name, vertices: meshes.flatMap((mesh) => mesh.vertices), faces: [] },
    faceColors: [],
  };
  let offset = 0;
  meshes.forEach((mesh, index) => {
    for (const [a, b, c] of mesh.faces) {
      input.mesh.faces.push([a + offset, b + offset, c + offset]);
      (input.faceColors as string[]).push(solids[index].color);
    }
    offset += mesh.vertices.length;
  });
  return coloredMeshIsClosed(weldColoredMesh(input)) ? { kind: "patches", input, targets: [...solids], colors } : { kind: "open", colors };
}

/** Whether the source can be cut, and the message key that says why not. */
export function decomposeColorRefusal(source: DecomposeColorSource | null) {
  if (!source || source.kind === "oneColor") return "decompose.colors.oneColor" as const;
  if (source.kind === "open") return "decompose.colors.open" as const;
  if (source.kind === "tooMany") return "decompose.colors.tooMany" as const;
  return null;
}

/** A piece of one colour as a body in the world, where its mesh lies. */
function pieceShape(mesh: MeshData, name: string, color: string): WorkplaneShape {
  const positions: number[] = [];
  for (const face of mesh.faces) for (const corner of face) positions.push(...mesh.vertices[corner]);
  return { ...importedShapeFromTriangleSoup(name, positions, undefined, "json", { keepPosition: true, color }), name, color };
}

/** The name of a colour's piece: the body's and the colour's place by area, the main colour first. */
export function decomposeColorPieceName(name: string, colors: readonly DecomposeColorEntry[], color: string) {
  return t("decompose.colors.pieceName", { name, number: colors.findIndex((entry) => entry.color === color) + 1 });
}

/**
 * Decompose's cut by colours: the coloured mesh cut into one piece per colour (`run`, splitMeshByColors in the worker),
 * or the bodies of different colours joined per colour with their overlaps taken off (`joinByColor`, the 3MF export's
 * colour separation). Every piece of loose bodies is taken apart and named with letters, and measured as made.
 */
export async function decomposeByColors(
  source: Extract<DecomposeColorSource, { kind: "paint" | "patches" | "bodies" }>,
  settings: Pick<DecomposeSettings, "colorDepth" | "colorBase">,
  run: (input: ColoredMesh, options: { depth: number; base: string | null }) => Promise<ColorSplitResult>,
  joinByColor: (shapes: WorkplaneShape[], meshes: MeshData[]) => Promise<{ meshes: MeshData[]; quellen: number[] }>,
  loose: DecomposeLooseParts,
): Promise<DecomposeCutOutcome> {
  const first = source.targets[0];
  let made: Array<{ color: string; shape: WorkplaneShape }>;
  if (source.kind === "bodies") {
    const joined = await joinByColor(source.targets, source.targets.map((shape) => meshForShape(shape)));
    made = joined.meshes.map((mesh, index) => {
      const from = source.targets[joined.quellen[index]];
      return { color: from.color, shape: pieceShape(mesh, decomposeColorPieceName(first.name, source.colors, from.color), from.color) };
    });
  } else {
    const result = await run(source.input, { depth: settings.colorDepth, base: settings.colorBase });
    if (result.status === "failed") return { status: "failed", shape: first, error: result.error };
    if (result.status !== "done") return { status: "failed", shape: first, error: t(decomposeColorRefusal({ kind: result.status, colors: result.colors })!) };
    made = result.pieces.map((piece) => ({ color: piece.color, shape: pieceShape(piece.mesh, decomposeColorPieceName(first.name, result.colors, piece.color), piece.color) }));
  }
  const facts: DecomposePartFacts[] = [];
  const parts: WorkplaneShape[] = [];
  for (const { shape } of made) {
    const count = loose.count(shape);
    const apart = count > 1 ? loose.separate(shape) : [];
    const pieces = apart.length > 1 ? apart.map((piece, index) => ({ ...piece, name: decomposeLooseName(shape.name, index) })) : [shape];
    for (const piece of pieces) {
      parts.push(piece);
      const mesh = meshForShape(piece);
      facts.push({
        id: piece.id,
        name: piece.name,
        size: splitFitPieceSize(mesh.vertices),
        closed: meshIsClosed(mesh),
        fromLoose: apart.length > 1,
        bodies: apart.length > 1 ? 1 : Math.max(1, count),
      });
    }
  }
  // The pieces take the first body's place in the list; the other bodies they were made of go.
  const replacements = new Map<string, WorkplaneShape[]>(source.targets.map((shape, index) => [shape.id, index === 0 ? parts : []]));
  return { status: "done", replacements, parts, facts, seams: [], splitCount: source.targets.length, closedHoles: 0 };
}
