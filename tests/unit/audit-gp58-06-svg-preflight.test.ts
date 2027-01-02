// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { setLanguage } from "@/lib/i18n";
import { importFailureReason, importModelFiles } from "@/lib/modelImport";
import { svgEmbeddedPicture } from "@/lib/pictureIcon";
import { sketchImportFromSvg, SvgSketchImportError } from "@/lib/svgSketch";

function svgFile(text: string, name = "test.svg"): File {
  const bytes = new TextEncoder().encode(text);
  const file = new File([bytes], name, { type: "image/svg+xml" });
  if (typeof file.arrayBuffer !== "function") {
    Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.slice().buffer });
  }
  return file;
}

describe("Audit gp58-06: SVG preflight runs before DOM scaling and embedded-picture parsing", () => {
  const entityBombPhysicalSvg =
    `<!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;"><!ENTITY c "&b;&b;&b;&b;&b;">]>` +
    `<svg xmlns="http://www.w3.org/2000/svg" width="50mm" height="50mm"><rect x="0" y="0" width="10" height="10"/><text>&c;</text></svg>`;

  it("refuses physical-unit SVGs with DTD entities on the 3D editor import path", async () => {
    const result = await importModelFiles([svgFile(entityBombPhysicalSvg, "laughs.svg")]);
    expect(result).not.toBeNull();
    expect(result!.shapes).toHaveLength(0);
    expect(result!.failures).toHaveLength(1);
    expect(result!.failures[0].reason).toMatch(/entities/i);
    setLanguage("de");
    expect(importFailureReason(result!.failures[0])).not.toMatch(/^Etwas ist schiefgelaufen/i);
    setLanguage("en");
  });

  it("refuses physical-unit SVGs with DTD entities on the sketch SVG import path", () => {
    expect(() => sketchImportFromSvg(entityBombPhysicalSvg)).toThrow(SvgSketchImportError);
    expect(() => sketchImportFromSvg(entityBombPhysicalSvg)).toThrow(/entities/i);
  });

  it("rejects 100k-element physical-unit SVGs quickly without DOM-parsing them first", async () => {
    const huge = `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm">${'<rect width="1" height="1"/>'.repeat(100_000)}</svg>`;
    const t0 = performance.now();
    const result = await importModelFiles([svgFile(huge, "100k.svg")]);
    const dt3d = performance.now() - t0;
    expect(result!.shapes).toHaveLength(0);
    expect(result!.failures[0].reason).toMatch(/too large/i);
    expect(dt3d).toBeLessThan(1000);

    const t1 = performance.now();
    expect(() => sketchImportFromSvg(huge)).toThrow(/too large/i);
    expect(performance.now() - t1).toBeLessThan(1000);
  });

  it("still finds the picture in an Illustrator file, which names its namespaces as entities", () => {
    const picture = "data:image/png;base64,iVBORw0KGgo=";
    const svg = `<?xml version="1.0"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [<!ENTITY ns_svg "http://www.w3.org/2000/svg"><!ENTITY ns_xlink "http://www.w3.org/1999/xlink">]><svg xmlns="&ns_svg;" xmlns:xlink="&ns_xlink;" width="10" height="10"><image width="10" height="10" xlink:href="${picture}"/></svg>`;
    expect(svgEmbeddedPicture(svg)).toBe(picture);
  });

  it("does not DOM-parse SVGs with DTD entities in svgEmbeddedPicture", () => {
    const entityImage = `<!DOCTYPE svg [<!ENTITY a "bad"><!ENTITY x "&a;&a;">]><svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/png;base64,AA=="/></svg>`;
    expect(svgEmbeddedPicture(entityImage)).toBeNull();
  });
});
