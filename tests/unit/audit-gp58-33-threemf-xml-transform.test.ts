// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { setLanguage, t } from "@/lib/i18n";
import { importFailureReason, importModelFiles } from "@/lib/modelImport";
import { importedShapeFrom3mf } from "@/lib/threemfImport";

function make3mfFile(name: string, files: Record<string, string>) {
  const packed = zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
  const bytes = new Uint8Array(packed.byteLength);
  bytes.set(packed);
  const file = new File([bytes], name, { type: "model/3mf" });
  Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.buffer });
  return { file, buffer: bytes.buffer };
}

const VALID_TETRA_RESOURCES = `<resources><object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/><vertex x="0" y="10" z="0"/><vertex x="0" y="0" z="10"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/><triangle v1="0" v2="2" v3="3"/><triangle v1="0" v2="3" v3="1"/><triangle v1="1" v2="3" v3="2"/></triangles></mesh></object></resources>`;

describe("Audit gp58-33: 3MF DOCTYPE/ENTITY rejection and malformed transform handling", () => {
  it("rejects 3MF files with DOCTYPE or ENTITY declarations through the editor import path with a localized error", async () => {
    setLanguage("de");
    try {
      const entityModel = `<?xml version="1.0"?>
<!DOCTYPE model [
  <!ENTITY a "xxxxxxxxxx">
  <!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">
]>
<model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">${VALID_TETRA_RESOURCES}<build><item objectid="1"/></build></model>`;
      const { file, buffer } = make3mfFile("entity-bomb.3mf", { "3D/3dmodel.model": entityModel });
      const result = await importModelFiles([file], { nextIndex: 0 });
      expect(result).not.toBeNull();
      expect(result!.shapes).toHaveLength(0);
      expect(result!.failures).toHaveLength(1);
      expect(importFailureReason(result!.failures[0])).toBe(t("error.threemfBroken"));
      expect(importFailureReason(result!.failures[0])).not.toMatch(/DOCTYPE|ENTITY/i);
      // A design that holds such a file already still opens.
      expect(importedShapeFrom3mf("entity-bomb.3mf", buffer, { saved: true }).importedMesh?.triangleCount).toBe(4);
    } finally {
      setLanguage("en");
    }
  });

  it("reads a file whose item or component transform is broken, with that part at its own origin", async () => {
    setLanguage("de");
    try {
      const badItemTransform = `<?xml version="1.0"?><model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">${VALID_TETRA_RESOURCES}<build><item objectid="1" transform="1 0 0 0 1 0 0 0 1 NaN 0 0"/></build></model>`;
      const shortComponentTransform = `<?xml version="1.0"?><model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources><object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/><vertex x="0" y="10" z="0"/><vertex x="0" y="0" z="10"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/><triangle v1="0" v2="2" v3="3"/><triangle v1="0" v2="3" v3="1"/><triangle v1="1" v2="3" v3="2"/></triangles></mesh></object><object id="2" type="model"><components><component objectid="1" transform="1 0 0 0 1"/></components></object></resources><build><item objectid="2"/></build></model>`;

      const itemCase = make3mfFile("nan-transform.3mf", { "3D/3dmodel.model": badItemTransform });
      const compCase = make3mfFile("short-component-transform.3mf", { "3D/3dmodel.model": shortComponentTransform });

      const result = await importModelFiles([itemCase.file, compCase.file], { nextIndex: 0 });
      expect(result).not.toBeNull();
      expect(result!.failures).toHaveLength(0);
      expect(result!.shapes).toHaveLength(2);
      for (const shape of result!.shapes) expect(shape.width).toBeCloseTo(10, 3);

      // Already-saved designs remain openable under saved: true.
      const savedShape = importedShapeFrom3mf("saved-legacy.3mf", itemCase.buffer, { saved: true });
      expect(savedShape.width).toBeCloseTo(10, 3);
      expect(savedShape.importedMesh?.triangleCount).toBe(4);
    } finally {
      setLanguage("en");
    }
  });
});
