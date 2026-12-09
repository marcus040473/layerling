import type { ManifoldToplevel } from "manifold-3d";
import type { MeshData, Vec3 } from "@/lib/editorMeshCore";

/*
 * Decompose by colours (decompose.ts, its third mode): a body whose faces carry several colours - painted with the Paint
 * tool, or a coloured 3MF whose colours came in as patches of its surface - becomes one closed piece per colour, so a
 * printer without a filament changer prints each colour on its own and they are glued together.
 *
 * A colour on a surface has no thickness, so each colour other than the body's main one (`base`, by default the one
 * with the most area) becomes an inlay: its faces are pushed into the body by `depth` and the room between is the
 * colour's piece; the main body gets the matching pocket. That is what the slicers do with painted faces too (they
 * print the colour a few layers deep). It is done with the kernel, as a skin - the faces of the colour, a copy of them
 * moved `depth` inwards along each corner's normal, and walls along the colour's edge - cut with the body: the piece is
 * the body and the skin together, the pocket is the body less the skin. Where two inlay colours meet, the one with
 * more area keeps the overlap. Where the body is thinner than `depth`, the colour goes right through it.
 *
 * The outside of the skin stands a hair outside the body, so the kernel does not cut along the body's own faces. Each
 * colour goes in along its own faces' normals, so one on a flat side goes straight in; where two inlay colours meet at
 * an edge, the wedge between their two directions stays with the main body.
 */

/** The depth of the inlays, in mm: its default and range. */
export const COLOR_SPLIT_DEPTH_DEFAULT = 1.2;
export const COLOR_SPLIT_DEPTH_MIN = 0.2;
export const COLOR_SPLIT_DEPTH_MAX = 20;
/** The most colours on one body: more come from a gradient, not from painting, and would take a cut each. */
export const COLOR_SPLIT_MAX_COLORS = 16;
/** Corners closer than this, in mm, are one corner. */
const WELD = 1e-4;
/** How far the skin's outside stands out of the body, in mm. */
const OUTSIDE = 0.02;

export function clampColorSplitDepth(value: unknown) {
  const depth = typeof value === "number" && Number.isFinite(value) ? value : COLOR_SPLIT_DEPTH_DEFAULT;
  return Math.min(COLOR_SPLIT_DEPTH_MAX, Math.max(COLOR_SPLIT_DEPTH_MIN, depth));
}

/** A mesh with a colour on each face, in the world, as Decompose cuts it. */
export type ColoredMesh = { mesh: MeshData; faceColors: readonly string[] };

/** The colours of a coloured mesh with the area each covers, in mm², the largest first. */
export function colorAreas({ mesh, faceColors }: ColoredMesh): Array<{ color: string; area: number }> {
  const areas = new Map<string, number>();
  mesh.faces.forEach((face, index) => {
    const color = faceColors[index];
    if (!color) return;
    areas.set(color, (areas.get(color) ?? 0) + triangleArea(mesh.vertices[face[0]], mesh.vertices[face[1]], mesh.vertices[face[2]]));
  });
  return [...areas].map(([color, area]) => ({ color, area })).sort((a, b) => b.area - a.area || a.color.localeCompare(b.color));
}

function triangleArea(a: Vec3, b: Vec3, c: Vec3) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
}

/**
 * Corners at the same place made one, and faces left with two corners in one place dropped: patches of a 3MF's colours
 * share their edges only by where their corners lie, and a painted mesh's cut leaves corners twice.
 */
export function weldColoredMesh({ mesh, faceColors }: ColoredMesh): ColoredMesh {
  const keyOf = (vertex: Vec3) => `${Math.round(vertex[0] / WELD)},${Math.round(vertex[1] / WELD)},${Math.round(vertex[2] / WELD)}`;
  const index = new Map<string, number>();
  const vertices: Vec3[] = [];
  const map = mesh.vertices.map((vertex) => {
    const key = keyOf(vertex);
    let at = index.get(key);
    if (at === undefined) {
      at = vertices.length;
      index.set(key, at);
      vertices.push([vertex[0], vertex[1], vertex[2]]);
    }
    return at;
  });
  const faces: [number, number, number][] = [];
  const colors: string[] = [];
  mesh.faces.forEach((face, at) => {
    const [a, b, c] = [map[face[0]], map[face[1]], map[face[2]]];
    if (a === b || b === c || a === c) return;
    faces.push([a, b, c]);
    colors.push(faceColors[at]);
  });
  return { mesh: { name: mesh.name, vertices, faces }, faceColors: colors };
}

/** Whether every edge of a mesh is used by exactly two faces, once each way: a closed surface the kernel takes. */
export function coloredMeshIsClosed({ mesh }: ColoredMesh) {
  const edges = new Map<string, number>();
  for (const [a, b, c] of mesh.faces) {
    for (const [from, to] of [[a, b], [b, c], [c, a]]) {
      const key = `${from},${to}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  for (const [key, count] of edges) {
    if (count !== 1) return false;
    const [from, to] = key.split(",");
    if (edges.get(`${to},${from}`) !== 1) return false;
  }
  return mesh.faces.length > 0;
}

/**
 * The normal at each corner of `faces`: those of them round it, each by its area (a cross product's length is twice
 * the area). Only the colour's own faces count, so a colour on a flat side goes straight in, also at its corners where
 * the body's other sides turn away.
 */
function cornerNormals(mesh: MeshData, faces: readonly number[]) {
  const normals = mesh.vertices.map(() => [0, 0, 0] as Vec3);
  for (const face of faces) {
    const [a, b, c] = mesh.faces[face];
    const [pa, pb, pc] = [mesh.vertices[a], mesh.vertices[b], mesh.vertices[c]];
    const ux = pb[0] - pa[0], uy = pb[1] - pa[1], uz = pb[2] - pa[2];
    const vx = pc[0] - pa[0], vy = pc[1] - pa[1], vz = pc[2] - pa[2];
    const n: Vec3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    for (const corner of [a, b, c]) {
      normals[corner][0] += n[0];
      normals[corner][1] += n[1];
      normals[corner][2] += n[2];
    }
  }
  return normals.map((n) => {
    const length = Math.hypot(n[0], n[1], n[2]);
    return length > 0 ? ([n[0] / length, n[1] / length, n[2] / length] as Vec3) : ([0, 1, 0] as Vec3);
  });
}

/**
 * The skin of one colour: its faces a hair outside the body, a copy `depth` inside it turned inwards, and a wall along
 * every edge the colour shares with another one, as one closed mesh in flat lists for the kernel.
 */
export function colorSkin(mesh: MeshData, faces: readonly number[], depth: number) {
  const normals = cornerNormals(mesh, faces);
  const outer = new Map<number, number>();
  const inner = new Map<number, number>();
  const positions: number[] = [];
  const corner = (map: Map<number, number>, vertex: number, along: number) => {
    let at = map.get(vertex);
    if (at === undefined) {
      at = positions.length / 3;
      map.set(vertex, at);
      const p = mesh.vertices[vertex];
      const n = normals[vertex];
      positions.push(p[0] + n[0] * along, p[1] + n[1] * along, p[2] + n[2] * along);
    }
    return at;
  };
  const triangles: number[] = [];
  const edges = new Map<string, [number, number]>();
  for (const face of faces) {
    const [a, b, c] = mesh.faces[face];
    triangles.push(corner(outer, a, OUTSIDE), corner(outer, b, OUTSIDE), corner(outer, c, OUTSIDE));
    triangles.push(corner(inner, a, -depth), corner(inner, c, -depth), corner(inner, b, -depth));
    for (const [from, to] of [[a, b], [b, c], [c, a]]) {
      // An edge the colour has on both sides goes once each way: the two cancel out, no wall.
      const back = `${to},${from}`;
      if (edges.has(back)) edges.delete(back);
      else edges.set(`${from},${to}`, [from, to]);
    }
  }
  for (const [from, to] of edges.values()) {
    const [aO, bO, aI, bI] = [corner(outer, from, OUTSIDE), corner(outer, to, OUTSIDE), corner(inner, from, -depth), corner(inner, to, -depth)];
    triangles.push(aO, aI, bI, aO, bI, bO);
  }
  return { positions, triangles };
}

export type ColorSplitPiece = { color: string; mesh: MeshData; base: boolean };

export type ColorSplitResult =
  | { status: "done"; pieces: ColorSplitPiece[]; base: string; colors: Array<{ color: string; area: number }>; skipped: string[] }
  /** The surface is not closed, has one colour only, or too many. */
  | { status: "open" | "oneColor" | "tooMany"; colors: Array<{ color: string; area: number }> }
  | { status: "failed"; error: string };

/**
 * Cuts a coloured, closed mesh into one piece per colour (see the top of this file). `base` is the colour that keeps
 * the body; without it, the one with the most area. A colour whose skin the kernel cannot take (a patch folded so
 * tight that its inside crosses itself) is left on the body and named in `skipped`.
 */
export function splitMeshByColors(runtime: ManifoldToplevel, input: ColoredMesh, options: { depth?: number; base?: string | null } = {}): ColorSplitResult {
  const welded = weldColoredMesh(input);
  const colors = colorAreas(welded);
  if (colors.length < 2) return { status: "oneColor", colors };
  if (colors.length > COLOR_SPLIT_MAX_COLORS) return { status: "tooMany", colors };
  if (!coloredMeshIsClosed(welded)) return { status: "open", colors };
  const depth = clampColorSplitDepth(options.depth);
  const base = options.base && colors.some((entry) => entry.color === options.base) ? options.base : colors[0].color;
  const created: Array<{ delete?: () => void }> = [];
  const keep = <T extends { delete?: () => void }>(value: T) => (created.push(value), value);
  const solidOf = (positions: ArrayLike<number>, triangles: ArrayLike<number>) => {
    const made = new runtime.Mesh({ numProp: 3, vertProperties: Float32Array.from(positions), triVerts: Uint32Array.from(triangles) });
    made.merge();
    const solid = keep(runtime.Manifold.ofMesh(made));
    return solid.status() === "NoError" ? solid : null;
  };
  const toMesh = (solid: InstanceType<ManifoldToplevel["Manifold"]>, name: string): MeshData => {
    const raw = solid.getMesh();
    const vertices: Vec3[] = [];
    for (let offset = 0; offset + 2 < raw.vertProperties.length; offset += raw.numProp) vertices.push([raw.vertProperties[offset], raw.vertProperties[offset + 1], raw.vertProperties[offset + 2]]);
    const faces: [number, number, number][] = [];
    for (let offset = 0; offset + 2 < raw.triVerts.length; offset += 3) faces.push([raw.triVerts[offset], raw.triVerts[offset + 1], raw.triVerts[offset + 2]]);
    return { name, vertices, faces };
  };
  try {
    const { mesh } = welded;
    const body = solidOf(mesh.vertices.flat(), mesh.faces.flat());
    if (!body || body.isEmpty()) return { status: "open", colors };
    const pieces: ColorSplitPiece[] = [];
    const skipped: string[] = [];
    let taken: InstanceType<ManifoldToplevel["Manifold"]> | null = null;
    for (const { color } of colors) {
      if (color === base) continue;
      const faces = welded.faceColors.flatMap((each, index) => (each === color ? [index] : []));
      const skin = colorSkin(mesh, faces, depth);
      const solid = solidOf(skin.positions, skin.triangles);
      if (!solid) {
        skipped.push(color);
        continue;
      }
      let piece = keep(body.intersect(solid));
      if (taken) piece = keep(piece.subtract(taken));
      taken = taken ? keep(taken.add(solid)) : solid;
      if (piece.isEmpty() || piece.volume() <= 1e-9) {
        skipped.push(color);
        continue;
      }
      pieces.push({ color, mesh: toMesh(piece, mesh.name), base: false });
    }
    const rest = taken ? keep(body.subtract(taken)) : body;
    if (!rest.isEmpty()) pieces.unshift({ color: base, mesh: toMesh(rest, mesh.name), base: true });
    return { status: "done", pieces, base, colors, skipped };
  } catch (error) {
    return { status: "failed", error: error instanceof Error ? error.message : String(error) };
  } finally {
    for (const value of new Set(created)) value.delete?.();
  }
}
