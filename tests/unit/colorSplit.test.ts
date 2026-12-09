import { beforeAll, describe, expect, it } from "vitest";
import manifoldModule, { type ManifoldToplevel } from "manifold-3d";
import { clampColorSplitDepth, colorAreas, coloredMeshIsClosed, COLOR_SPLIT_DEPTH_MAX, COLOR_SPLIT_DEPTH_MIN, COLOR_SPLIT_MAX_COLORS, splitMeshByColors, weldColoredMesh, type ColoredMesh } from "@/lib/colorSplit";
import type { MeshData, Vec3 } from "@/lib/editorMeshCore";

/*
 * Decompose by colours (colorSplit.ts) with the real kernel: each colour but the main one becomes an inlay as deep as
 * set, the main body gets the matching pocket, and the pieces together are the body again.
 */
let runtime: ManifoldToplevel;
beforeAll(async () => {
  runtime = await manifoldModule();
  runtime.setup();
});

/** A box from 0 to `size` on each axis, two triangles per side, with the colour each side is given (y up: "top" is +y). */
function box(size: Vec3, sides: Partial<Record<"top" | "bottom" | "left" | "right" | "front" | "back", string>>, base = "#ffffff"): ColoredMesh {
  const [w, h, d] = size;
  const vertices: Vec3[] = [[0, 0, 0], [w, 0, 0], [w, h, 0], [0, h, 0], [0, 0, d], [w, 0, d], [w, h, d], [0, h, d]];
  const quads: Array<[keyof typeof sides, [number, number, number, number]]> = [
    ["bottom", [0, 1, 5, 4]], ["top", [3, 7, 6, 2]], ["back", [0, 3, 2, 1]], ["front", [4, 5, 6, 7]], ["left", [0, 4, 7, 3]], ["right", [1, 2, 6, 5]],
  ];
  const faces: [number, number, number][] = [];
  const faceColors: string[] = [];
  for (const [side, [a, b, c, e]] of quads) {
    faces.push([a, b, c], [a, c, e]);
    faceColors.push(sides[side] ?? base, sides[side] ?? base);
  }
  return { mesh: { name: "Box", vertices, faces }, faceColors };
}

function volume(mesh: MeshData) {
  let total = 0;
  for (const [a, b, c] of mesh.faces) {
    const [p, q, r] = [mesh.vertices[a], mesh.vertices[b], mesh.vertices[c]];
    total += (p[0] * (q[1] * r[2] - q[2] * r[1]) - p[1] * (q[0] * r[2] - q[2] * r[0]) + p[2] * (q[0] * r[1] - q[1] * r[0])) / 6;
  }
  return total;
}

describe("Decompose by colours", () => {
  it("makes the painted top an inlay of the depth set and leaves the pocket in the body", () => {
    const result = splitMeshByColors(runtime, box([20, 20, 20], { top: "#ff0000" }), { depth: 2 });
    if (result.status !== "done") throw new Error(result.status);
    expect(result.base).toBe("#ffffff");
    expect(result.pieces.map((piece) => [piece.color, piece.base])).toEqual([["#ffffff", true], ["#ff0000", false]]);
    expect(volume(result.pieces[1].mesh)).toBeCloseTo(20 * 20 * 2, 0);
    expect(volume(result.pieces[0].mesh)).toBeCloseTo(8000 - 800, 0);
    expect(result.pieces.every((piece) => coloredMeshIsClosed({ mesh: piece.mesh, faceColors: [] }))).toBe(true);
  });

  it("takes the colour with the most area as the main one, or the one asked for", () => {
    const mostlyRed = box([20, 20, 20], { top: "#ffffff" }, "#ff0000");
    const auto = splitMeshByColors(runtime, mostlyRed, { depth: 1 });
    if (auto.status !== "done") throw new Error(auto.status);
    expect(auto.base).toBe("#ff0000");
    const asked = splitMeshByColors(runtime, mostlyRed, { depth: 1, base: "#ffffff" });
    if (asked.status !== "done") throw new Error(asked.status);
    expect(asked.base).toBe("#ffffff");
    expect(asked.pieces.find((piece) => piece.base)?.color).toBe("#ffffff");
  });

  it("goes right through where the body is thinner than the depth, and the pieces add up to the body", () => {
    const plate = box([30, 1, 30], { top: "#00ff00" });
    const result = splitMeshByColors(runtime, plate, { depth: 3 });
    if (result.status !== "done") throw new Error(result.status);
    const total = result.pieces.reduce((sum, piece) => sum + volume(piece.mesh), 0);
    expect(total).toBeCloseTo(900, 0);
  });

  it("gives two inlay colours that meet at an edge the overlap to the one with more area, and the pieces add up to the body", () => {
    // The front (20 x 10) is larger than the top (20 x 6): it keeps the corner where they meet.
    const result = splitMeshByColors(runtime, box([20, 10, 6], { top: "#ff0000", front: "#0000ff" }), { depth: 2 });
    if (result.status !== "done") throw new Error(result.status);
    expect(result.pieces.map((piece) => piece.color)).toEqual(["#ffffff", "#0000ff", "#ff0000"]);
    expect(volume(result.pieces[1].mesh)).toBeCloseTo(20 * 10 * 2, 0);
    expect(volume(result.pieces[2].mesh)).toBeCloseTo(20 * 6 * 2 - 20 * 2 * 2, 0);
    const total = result.pieces.reduce((sum, piece) => sum + volume(piece.mesh), 0);
    expect(total).toBeCloseTo(1200, 0);
  });

  it("says when there is one colour only, too many, or the surface is open", () => {
    expect(splitMeshByColors(runtime, box([10, 10, 10], {})).status).toBe("oneColor");
    const open = box([10, 10, 10], { top: "#ff0000" });
    const cut: ColoredMesh = { mesh: { ...open.mesh, faces: open.mesh.faces.slice(2) }, faceColors: open.faceColors.slice(2) };
    expect(splitMeshByColors(runtime, { ...cut, faceColors: cut.faceColors.map((color, index) => (index === 0 ? "#00ff00" : color)) }).status).toBe("open");
    const many = box([10, 10, 10], {});
    const colors = Array.from({ length: COLOR_SPLIT_MAX_COLORS + 1 }, (_, index) => `#0000${index.toString(16).padStart(2, "0")}`);
    const tiles: ColoredMesh = { mesh: { name: "M", vertices: [], faces: [] }, faceColors: [] };
    colors.forEach((color, index) => {
      const at = tiles.mesh.vertices.length;
      tiles.mesh.vertices.push([index, 0, 0], [index + 1, 0, 0], [index, 1, 0]);
      tiles.mesh.faces.push([at, at + 1, at + 2]);
      (tiles.faceColors as string[]).push(color);
    });
    expect(splitMeshByColors(runtime, tiles).status).toBe("tooMany");
    expect(many.faceColors.length).toBe(12);
  });

  it("welds patches that share their edges only by where the corners lie", () => {
    const whole = box([10, 10, 10], { top: "#ff0000" });
    // Each face with corners of its own, as a 3MF's colour patches come in.
    const soup: ColoredMesh = {
      mesh: { name: "Soup", vertices: whole.mesh.faces.flatMap((face) => face.map((at) => whole.mesh.vertices[at])), faces: whole.mesh.faces.map((_, index) => [index * 3, index * 3 + 1, index * 3 + 2]) },
      faceColors: whole.faceColors,
    };
    expect(coloredMeshIsClosed(soup)).toBe(false);
    expect(coloredMeshIsClosed(weldColoredMesh(soup))).toBe(true);
    expect(splitMeshByColors(runtime, soup, { depth: 1 }).status).toBe("done");
  });

  it("measures each colour's area and keeps the depth in its range", () => {
    expect(colorAreas(box([10, 10, 10], { top: "#ff0000" }))).toEqual([{ color: "#ffffff", area: expect.closeTo(500, 6) }, { color: "#ff0000", area: expect.closeTo(100, 6) }]);
    expect(clampColorSplitDepth(0)).toBe(COLOR_SPLIT_DEPTH_MIN);
    expect(clampColorSplitDepth(COLOR_SPLIT_DEPTH_MAX + 5)).toBe(COLOR_SPLIT_DEPTH_MAX);
    expect(clampColorSplitDepth(Number.NaN)).toBe(1.2);
  });
});
