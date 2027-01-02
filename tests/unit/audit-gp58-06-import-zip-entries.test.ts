// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { setLanguage } from "@/lib/i18n";
import { IMPORT_ZIP_MAX_ENTRIES, importFailureReason, importModelFiles } from "@/lib/modelImport";

function makeZipFile(entries: Record<string, Uint8Array>, name: string): File {
  const bytes = zipSync(entries, { level: 0 });
  const file = new File([bytes as BlobPart], name, { type: "application/zip" });
  if (typeof file.arrayBuffer !== "function") {
    Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.slice().buffer });
  }
  return file;
}

describe("Audit gp58-06: imported ZIP caps model entry count", () => {
  it("refuses a ZIP containing more than IMPORT_ZIP_MAX_ENTRIES tiny model files cleanly and quickly", async () => {
    const tinyObj = strToU8("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n");
    const map: Record<string, Uint8Array> = {};
    for (let i = 0; i < IMPORT_ZIP_MAX_ENTRIES + 500; i += 1) {
      map[`p${i}.obj`] = tinyObj;
    }
    const zip = makeZipFile(map, "many-tiny.zip");
    const t0 = performance.now();
    const result = await importModelFiles([zip]);
    const elapsed = performance.now() - t0;
    expect(result).not.toBeNull();
    expect(result!.shapes).toHaveLength(0);
    expect(result!.failures).toHaveLength(1);
    expect(elapsed).toBeLessThan(1500);
    setLanguage("de");
    const reason = importFailureReason(result!.failures[0]);
    expect(reason.length).toBeGreaterThan(0);
    expect(reason).not.toMatch(/^Etwas ist schiefgelaufen/i);
    setLanguage("en");
  });
});
