import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { meshExportFileInColors } from "@/components/workplane/groupColorsAsPaint";
import { makeShapeFromAsset, toolbarShapeAssets } from "@/lib/shapeCatalog";
import { toSvgProjection } from "@/lib/svgExport";
import { sectionSvgDocument } from "@/lib/sectionSvg";
import { canonicalizeShape } from "@/lib/workplaneShapes";

describe("Audit gp58-10: strip DEL control char and avoid whitespace-only names in 3MF and SVG", () => {
  it("strips U+007F DEL and falls back to Body N for whitespace-only names in 3MF via editor export path", async () => {
    const boxAsset = toolbarShapeAssets.find((a) => a.kind === "box")!;
    const s1 = canonicalizeShape({ ...makeShapeFromAsset(boxAsset, { x: -20, z: 0 }), id: "b1", name: "   " });
    const s2 = canonicalizeShape({ ...makeShapeFromAsset(boxAsset, { x: 20, z: 0 }), id: "b2", name: "Teil\x7fEnde" });

    const exported = await meshExportFileInColors([s1, s2], "3mf", "Titel\x7fTest");
    const model = strFromU8(unzipSync(exported.bytes)["3D/3dmodel.model"]);
    expect(model).not.toContain("\x7f");
    expect(model).toContain("<metadata name=\"Title\">TitelTest</metadata>");
    expect(model).toContain('name="Body 1"');
    expect(model).toContain('name="TeilEnde"');
  });

  it("strips U+007F DEL in SVG projection and section SVG exports", () => {
    const proj = toSvgProjection([{ name: "Körper\x7f1", color: "#e63946", polygons: [[[0, 0], [10, 0], [10, 10], [0, 10]]] }], "Titel\x7f1");
    expect(proj).not.toContain("\x7f");
    expect(proj).toContain('data-name="Körper1"');
    expect(proj).toContain("<title>Titel1</title>");

    const sec = sectionSvgDocument(
      [{ name: "Schnitt\x7f1", color: "#e63946", loops: [{ closed: true, points: [{ u: 0, v: 0 }, { u: 10, v: 0 }, { u: 10, v: 10 }] }] }],
      "y",
      1,
      "Titel\x7f2",
    );
    expect(sec?.svg).not.toContain("\x7f");
    expect(sec?.svg).toContain("<title>Schnitt1</title>");
    expect(sec?.svg).toContain("<title>Titel2</title>");
  });
});
