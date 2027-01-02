import { describe, expect, it } from "vitest";
import { meshExportFileInColors } from "@/components/workplane/groupColorsAsPaint";
import { makeShapeFromAsset, toolbarShapeAssets } from "@/lib/shapeCatalog";
import { importedShapesFromObj } from "@/lib/objImport";
import { importedShapeFromTriangleSoup } from "@/lib/stlImport";
import { importedMeshesExportFile, joinedMeshExportFile } from "@/lib/meshExportFile";
import { canonicalizeShape } from "@/lib/workplaneShapes";

function closedCubeSoup() {
  const v: [number, number, number][] = [
    [-5, 0, -5], [5, 0, -5], [5, 10, -5], [-5, 10, -5],
    [-5, 0, 5], [5, 0, 5], [5, 10, 5], [-5, 10, 5],
  ];
  const tris = [
    [0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7],
    [0, 1, 5], [0, 5, 4], [3, 7, 6], [3, 6, 2],
    [0, 4, 7], [0, 7, 3], [1, 2, 6], [1, 6, 5],
  ];
  return tris.flatMap(([a, b, c]) => [...v[a], ...v[b], ...v[c]]);
}

describe("Audit gp58-10: OBJ export preserves UTF-8 body names (umlauts, symbols, spaces)", () => {
  it("preserves umlauts and spaces in OBJ object lines through the editor export path and round-trips through objImport", async () => {
    const boxAsset = toolbarShapeAssets.find((a) => a.kind === "box")!;
    const cylAsset = toolbarShapeAssets.find((a) => a.kind === "cylinder")!;
    const shapes = [
      canonicalizeShape({ ...makeShapeFromAsset(boxAsset, { x: -25, z: 0 }), id: "b1", name: "Gehäuse ÄÖÜäöüß Ø20", color: "#e63946" }),
      canonicalizeShape({ ...makeShapeFromAsset(cylAsset, { x: 25, z: 0 }), id: "c1", name: "ÄÖÜ", color: "#2a9d8f" }),
    ];

    const exported = await meshExportFileInColors(shapes, "obj", "Test");
    const text = new TextDecoder().decode(exported.bytes);
    const objNames = text.split("\n").filter((line) => line.startsWith("o ")).map((line) => line.slice(2));
    expect(objNames).toEqual(["Gehäuse ÄÖÜäöüß Ø20", "ÄÖÜ"]);

    const reimported = importedShapesFromObj("test.obj", text);
    expect(reimported.shapes.map((s) => s.name)).toEqual(["test Gehäuse ÄÖÜäöüß Ø20", "test ÄÖÜ"]);
  });

  it("preserves umlauts on the short imported-mesh OBJ path and stays byte-identical with the long path", async () => {
    const shape = canonicalizeShape({
      ...importedShapeFromTriangleSoup("teil.stl", closedCubeSoup(), undefined),
      id: "imp1",
      name: "Deckel groß ÄÖÜß",
      color: "#3fa7d6",
    });
    const short = await importedMeshesExportFile([shape], "obj", "Test");
    const long = await joinedMeshExportFile([shape], "obj", "Test");
    expect(short).not.toBeNull();
    expect(Buffer.from(short!.bytes).equals(Buffer.from(long.bytes))).toBe(true);
    const text = new TextDecoder().decode(short!.bytes);
    expect(text).toContain("\no Deckel groß ÄÖÜß\n");
  });
});
