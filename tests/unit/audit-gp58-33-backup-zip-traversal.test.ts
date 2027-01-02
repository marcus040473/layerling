import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  designPlace,
  listBackupDesigns,
  unpackBackup,
  unpackBackupFolders,
} from "@/lib/projectBackup";

describe("Audit gp58-33: backup ZIP path traversal hardening", () => {
  it("drops unsafe folder traversal segments in designPlace while preserving normal backup folders", () => {
    expect(designPlace("Folders/../../evil/Box.lyl")).toEqual({ name: "Box.lyl", folder: [] });
    expect(designPlace("Folders/./Work/Box.lyl")).toEqual({ name: "Box.lyl", folder: [] });
    expect(designPlace("Folders/..\\evil/Box.lyl")).toEqual({ name: "Box.lyl", folder: [] });
    expect(designPlace("Folders/C:/Windows/Box.lyl")).toEqual({ name: "Box.lyl", folder: [] });
    expect(designPlace("..\\..\\escaped.lyl")).toEqual({ name: "escaped.lyl", folder: [] });
    expect(designPlace("Folders/Workshop/2027/Box.lyl")).toEqual({ name: "Box.lyl", folder: ["Workshop", "2027"] });
  });

  it("ignores traversal folder entries in unpackBackupFolders, listBackupDesigns, and unpackBackup", () => {
    const zip = zipSync({
      "Folders/../../evil/": new Uint8Array(0),
      "Folders/./dot/": new Uint8Array(0),
      "Folders/C:/drive/": new Uint8Array(0),
      "Folders/SafeFolder/": new Uint8Array(0),
      "Folders/../../evil/Part.lyl": strToU8("a"),
      "Folders/SafeFolder/Clean.lyl": strToU8("b"),
    });

    expect(unpackBackupFolders(zip)).toEqual([["SafeFolder"]]);

    const listed = listBackupDesigns(zip);
    expect(listed.map(({ name, folder }) => ({ name, folder }))).toEqual([
      { name: "Part.lyl", folder: [] },
      { name: "Clean.lyl", folder: ["SafeFolder"] },
    ]);

    const unpacked = unpackBackup(zip);
    expect(unpacked.map(({ name, folder }) => ({ name, folder }))).toEqual([
      { name: "Part.lyl", folder: [] },
      { name: "Clean.lyl", folder: ["SafeFolder"] },
    ]);
  });
});
