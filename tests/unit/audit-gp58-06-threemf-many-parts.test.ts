// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { setLanguage } from "@/lib/i18n";
import { importFailureReason, importModelFiles } from "@/lib/modelImport";
import { MAX_3MF_OBJECT_PARTS } from "@/lib/threemfImport";

function make3mfFile(xml: string, name: string): File {
  const bytes = zipSync({ "3D/3dmodel.model": strToU8(xml) });
  const file = new File([bytes as BlobPart], name, { type: "model/3mf" });
  if (typeof file.arrayBuffer !== "function") {
    Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.slice().buffer });
  }
  return file;
}

const TETRA_OBJECT = `<object id="1" type="model"><mesh>
  <vertices>
    <vertex x="0" y="0" z="0"/><vertex x="2" y="0" z="0"/>
    <vertex x="0" y="2" z="0"/><vertex x="0" y="0" z="2"/>
  </vertices>
  <triangles>
    <triangle v1="0" v2="1" v3="2"/><triangle v1="0" v2="3" v3="1"/>
    <triangle v1="0" v2="2" v3="3"/><triangle v1="1" v2="3" v3="2"/>
  </triangles>
</mesh></object>`;

describe("Audit gp58-06: 3MF import caps split parts to avoid stalling the editor", () => {
  it("collapses a 3MF with more than MAX_3MF_OBJECT_PARTS build items into one body", async () => {
    const count = MAX_3MF_OBJECT_PARTS + 500;
    const items = Array.from({ length: count }, (_, i) =>
      `<item objectid="1" transform="1 0 0 0 1 0 0 0 1 ${(i % 50) * 3} ${Math.floor(i / 50) * 3} 0"/>`,
    ).join("");
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <resources>${TETRA_OBJECT}</resources>
  <build>${items}</build>
</model>`;
    const result = await importModelFiles([make3mfFile(xml, "many-tiny.3mf")]);
    expect(result).not.toBeNull();
    expect(result!.failures).toEqual([]);
    expect(result!.shapes).toHaveLength(1);
    expect(result!.shapes[0].importedMesh?.triangleCount).toBe(count * 4);
  });

  it("refuses a 3MF with 100,000 build items cleanly with a translated error", async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <resources>${TETRA_OBJECT}</resources>
  <build>${'<item objectid="1"/>'.repeat(100_000)}</build>
</model>`;
    const result = await importModelFiles([make3mfFile(xml, "100k.3mf")]);
    expect(result).not.toBeNull();
    expect(result!.shapes).toHaveLength(0);
    expect(result!.failures).toHaveLength(1);
    setLanguage("de");
    expect(importFailureReason(result!.failures[0])).not.toMatch(/^Etwas ist schiefgelaufen/i);
    setLanguage("en");
  });
});
