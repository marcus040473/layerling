import { pathToFileURL } from "node:url";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { splitMeshByColors } from "@/lib/colorSplit";
import { DECOMPOSE_DEFAULTS } from "@/lib/decompose";
import type { DecomposeLooseParts } from "@/lib/decomposeCut";
import { decomposeByColors, decomposeColorRefusal, decomposeColorSource } from "@/lib/decomposeColors";
import { colorSeparatedExportMeshes } from "@/lib/editorBooleans";
import { getManifoldRuntime, meshForShape, setManifoldAssetBase } from "@/lib/editorMeshCore";
import { setLanguage } from "@/lib/i18n";
import { importedShapeFromTriangleSoup } from "@/lib/stlImport";
import type { WorkplaneShape } from "@/types/layerling";

/*
 * Decompose by colours (decomposeColors.ts): where the selection's colours come from - one painted body, a coloured
 * 3MF's patches of one surface, or bodies of different colours - and the pieces made of them, with the real kernel.
 */
beforeAll(async () => {
  setManifoldAssetBase(pathToFileURL(path.resolve("node_modules/manifold-3d") + path.sep).href);
  await setLanguage("en", false);
});

const noLoose: DecomposeLooseParts = { count: () => 1, separate: () => [] };

function box(id: string, color: string, x = 0, size = 20): WorkplaneShape {
  return { id, name: id, kind: "box", color, x, z: 0, elevation: 0, size, width: size, depth: size, height: size, rotation: 0, locked: false, hidden: false } as WorkplaneShape;
}

/** A 20 mm cube's six sides as triangles in the world, y up: the top in `top`'s colour, the rest in `rest`. */
function cubePatches(top: string, rest: string) {
  const v = (x: number, y: number, z: number) => [x, y, z];
  const quad = (a: number[], b: number[], c: number[], d: number[]) => [...a, ...b, ...c, ...a, ...c, ...d];
  const [p000, p100, p110, p010, p001, p101, p111, p011] = [v(0, 0, 0), v(20, 0, 0), v(20, 20, 0), v(0, 20, 0), v(0, 0, 20), v(20, 0, 20), v(20, 20, 20), v(0, 20, 20)];
  const topSide = quad(p010, p011, p111, p110);
  const others = [quad(p000, p100, p101, p001), quad(p000, p010, p110, p100), quad(p001, p101, p111, p011), quad(p000, p001, p011, p010), quad(p100, p110, p111, p101)].flat();
  const part = (name: string, positions: number[], color: string): WorkplaneShape => ({ ...importedShapeFromTriangleSoup(name, positions, undefined, "json", { keepPosition: true, color }), name, color });
  return [part("Cube top", topSide, top), part("Cube rest", others, rest)];
}

describe("Decompose by colours: where the colours come from", () => {
  it("has nothing to cut on one body without paint, nor on bodies of one colour", () => {
    expect(decomposeColorSource([box("A", "#ffffff")], () => null).kind).toBe("oneColor");
    expect(decomposeColorSource([box("A", "#ffffff"), box("B", "#ffffff", 30)], () => null).kind).toBe("oneColor");
    expect(decomposeColorRefusal(decomposeColorSource([box("A", "#ffffff")], () => null))).toBe("decompose.colors.oneColor");
    expect(decomposeColorRefusal(null)).toBe("decompose.colors.oneColor");
  });

  it("takes closed bodies of different colours as bodies, the larger colour first", () => {
    const source = decomposeColorSource([box("Small", "#ff0000", 0, 10), box("Large", "#ffffff", 30, 20)], () => null);
    expect(source.kind).toBe("bodies");
    expect(source.colors.map((entry) => entry.color)).toEqual(["#ffffff", "#ff0000"]);
  });

  it("puts a coloured file's open patches of one surface together, and says when they do not close", () => {
    const patches = cubePatches("#ff0000", "#ffffff");
    expect(decomposeColorSource(patches, () => null).kind).toBe("patches");
    expect(decomposeColorSource([patches[1], box("Other", "#ff0000", 40)], () => null).kind).toBe("open");
  });

  it("takes a painted body's colours from its faces", () => {
    const shape = box("Painted", "#ffffff");
    const mesh = meshForShape(shape);
    const source = decomposeColorSource([shape], () => ({ mesh, faceColors: mesh.faces.map((_, index) => (index < 2 ? "#ff0000" : "#ffffff")) }));
    expect(source.kind).toBe("paint");
    expect(source.colors).toHaveLength(2);
  });
});

describe("Decompose by colours: the pieces", () => {
  it("cuts a coloured file's patches into an inlay and a body with its pocket, in their colours, the patches gone", async () => {
    const patches = cubePatches("#ff0000", "#ffffff");
    const source = decomposeColorSource(patches, () => null);
    if (source.kind !== "patches") throw new Error(source.kind);
    const runtime = await getManifoldRuntime();
    const outcome = await decomposeByColors(source, { ...DECOMPOSE_DEFAULTS, colorDepth: 2 }, async (input, options) => splitMeshByColors(runtime, input, options), (shapes, meshes) => colorSeparatedExportMeshes(shapes, meshes), noLoose);
    if (outcome.status !== "done") throw new Error(outcome.status === "failed" ? outcome.error : outcome.status);
    expect(outcome.parts.map((part) => [part.name, part.color])).toEqual([["Cube top – colour 1", "#ffffff"], ["Cube top – colour 2", "#ff0000"]]);
    expect(outcome.facts.every((fact) => fact.closed)).toBe(true);
    expect(outcome.facts[1].size).toMatchObject({ width: expect.closeTo(20, 3), height: expect.closeTo(2, 3) });
    // The first patch's place takes the pieces, the other patch goes.
    expect(outcome.replacements.get(patches[0].id)).toHaveLength(2);
    expect(outcome.replacements.get(patches[1].id)).toEqual([]);
  });

  it("makes one piece per colour of bodies of different colours, the overlap going to the later one", async () => {
    const outcome = await decomposeByColors(
      decomposeColorSource([box("White", "#ffffff"), box("Red", "#ff0000", 10)], () => null) as Parameters<typeof decomposeByColors>[0],
      DECOMPOSE_DEFAULTS,
      async () => ({ status: "failed", error: "not used" }),
      (shapes, meshes) => colorSeparatedExportMeshes(shapes, meshes),
      noLoose,
    );
    if (outcome.status !== "done") throw new Error(outcome.status);
    expect(outcome.parts.map((part) => part.color)).toEqual(["#ffffff", "#ff0000"]);
    // The white box loses the half the red one reaches into.
    expect(outcome.facts[0].size?.width).toBeCloseTo(10, 3);
    expect(outcome.facts[1].size?.width).toBeCloseTo(20, 3);
  });

  it("names a colour's loose bodies with letters", async () => {
    const shape = box("Painted", "#ffffff");
    const mesh = meshForShape(shape);
    const source = decomposeColorSource([shape], () => ({ mesh, faceColors: mesh.faces.map((_, index) => (index < 2 ? "#ff0000" : "#ffffff")) }));
    if (source.kind !== "paint") throw new Error(source.kind);
    const runtime = await getManifoldRuntime();
    const loose: DecomposeLooseParts = { count: (piece) => (piece.color === "#ff0000" ? 2 : 1), separate: (piece) => [{ ...piece, id: `${piece.id}-a` }, { ...piece, id: `${piece.id}-b` }] };
    const outcome = await decomposeByColors(source, DECOMPOSE_DEFAULTS, async (input, options) => splitMeshByColors(runtime, input, options), (shapes, meshes) => colorSeparatedExportMeshes(shapes, meshes), loose);
    if (outcome.status !== "done") throw new Error(outcome.status === "failed" ? outcome.error : outcome.status);
    expect(outcome.parts.map((part) => part.name)).toEqual(["Painted – colour 1", "Painted – colour 2 a", "Painted – colour 2 b"]);
    expect(outcome.facts.map((fact) => fact.fromLoose)).toEqual([false, true, true]);
  });
});
