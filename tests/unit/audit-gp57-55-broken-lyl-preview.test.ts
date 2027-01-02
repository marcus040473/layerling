import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { thumbnailOfPackage } from "@/lib/fileBackups";
import {
  exportLylProject,
  importLylProject,
  inspectLylProjectPackage,
  LYL_THUMBNAIL_FILE,
  lylPackageFitsItsDirectory,
  lylThumbnailFiles,
  withLylProjectName,
  withLylThumbnail,
} from "@/lib/lylProject";
import { packBackup, readBackupDesign, listBackupDesigns } from "@/lib/projectBackup";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import { makeShapeFromAsset, toolbarShapeAssets } from "@/lib/shapeCatalog";

const VALID_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41,
  0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
  0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d,
  0xb0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

/** Corrupts the compressed payload bytes of one named entry in a ZIP buffer. */
function corruptZipEntryData(zip: Uint8Array, entryName: string): Uint8Array {
  const out = zip.slice();
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  let eocd = out.byteLength - 22;
  while (eocd >= 0 && view.getUint32(eocd, true) !== 0x06054b50) eocd -= 1;
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  for (let i = 0; i < count; i += 1) {
    const nameLen = view.getUint16(offset + 28, true);
    const name = new TextDecoder().decode(out.subarray(offset + 46, offset + 46 + nameLen));
    const packed = view.getUint32(offset + 20, true);
    const local = view.getUint32(offset + 42, true);
    if (name === entryName) {
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      for (let j = 0; j < packed; j += 1) out[start + j] = (out[start + j] ^ 0xff) & 0xff;
      return out;
    }
    offset += 46 + nameLen + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
  }
  throw new Error(`Entry ${entryName} not found`);
}

/** Corrupts the local file header signature of one named entry in a ZIP buffer. */
function corruptZipEntryLocalHeader(zip: Uint8Array, entryName: string): Uint8Array {
  const out = zip.slice();
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  let eocd = out.byteLength - 22;
  while (eocd >= 0 && view.getUint32(eocd, true) !== 0x06054b50) eocd -= 1;
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  for (let i = 0; i < count; i += 1) {
    const nameLen = view.getUint16(offset + 28, true);
    const name = new TextDecoder().decode(out.subarray(offset + 46, offset + 46 + nameLen));
    const local = view.getUint32(offset + 42, true);
    if (name === entryName) {
      view.setUint32(local, 0xdeadbeef, true);
      return out;
    }
    offset += 46 + nameLen + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
  }
  throw new Error(`Entry ${entryName} not found`);
}

async function makeSampleLyl(thumbnail: Uint8Array = VALID_PNG) {
  const box = makeShapeFromAsset(toolbarShapeAssets.find((a) => a.kind === "box")!, [0, 0, 0]);
  const now = Date.now();
  const exported = await exportLylProject({
    projectName: "Preview Test",
    createdAt: now,
    modifiedAt: now,
    shapes: [box],
    history: [],
    historyIndex: 0,
    assets: [],
    workspace: DEFAULT_WORKPLANE_WORKSPACE,
    snapGrid: DEFAULT_SNAP_GRID,
    placementElevation: 0,
    extraFiles: lylThumbnailFiles(thumbnail),
  });
  return exported instanceof Uint8Array ? exported : new Uint8Array(await exported.arrayBuffer());
}

describe("audit gp57-55: .lyl with broken preview image opens while other corrupt entries stay rejected", () => {
  it("opens a .lyl with corrupt deflated thumbnail.png on file, server (bounded), directory check, rename, and thumbnail replace paths", async () => {
    // Make a compressible thumbnail payload so exportLylProject deflates it (method 8).
    const compressiblePng = new Uint8Array(4096);
    compressiblePng.set(VALID_PNG, 0);
    const base = await makeSampleLyl(compressiblePng);
    const brokenDeflate = corruptZipEntryData(base, LYL_THUMBNAIL_FILE);
    const brokenHeader = corruptZipEntryLocalHeader(base, LYL_THUMBNAIL_FILE);

    for (const broken of [brokenDeflate, brokenHeader]) {
      const restored = await importLylProject(broken);
      expect(restored.projectName).toBe("Preview Test");
      expect(restored.shapes).toHaveLength(1);

      // Server upload validation path (bounded: true) and client inspection path
      const boundedSummary = await inspectLylProjectPackage(broken, { bounded: true });
      expect(boundedSummary.projectName).toBe("Preview Test");
      const clientSummary = await inspectLylProjectPackage(broken);
      expect(clientSummary.projectName).toBe("Preview Test");

      // Custom-shape / directory fast check
      expect(await lylPackageFitsItsDirectory(broken)).toBe(true);

      // Rename & thumbnail rewrite paths
      const renamed = await withLylProjectName(broken, "Renamed Design");
      expect((await importLylProject(renamed)).projectName).toBe("Renamed Design");
      const rethumbed = await withLylThumbnail(broken, VALID_PNG);
      expect(await thumbnailOfPackage(rethumbed)).toMatch(/^data:image\/png;base64,/);

      // Backup thumbnail extractor returns null instead of throwing
      expect(await thumbnailOfPackage(broken)).toBeNull();
    }
  });

  it("returns null from thumbnailOfPackage for non-PNG garbage bytes in thumbnail.png", async () => {
    const garbageLyl = await makeSampleLyl(strToU8("not a png at all"));
    expect(await thumbnailOfPackage(garbageLyl)).toBeNull();
    expect((await importLylProject(garbageLyl)).projectName).toBe("Preview Test");
  });

  it("still opens a design from a backup ZIP whose sibling .png preview is damaged", async () => {
    const base = await makeSampleLyl();
    const brokenLyl = corruptZipEntryLocalHeader(base, LYL_THUMBNAIL_FILE);
    const backup = zipSync({
      "Preview Test.lyl": [brokenLyl, { level: 0 }],
      "Preview Test.png": [new Uint8Array(2048).fill(65), { level: 6 }],
    });
    const backupBrokenThumb = corruptZipEntryData(backup, "Preview Test.png");
    const entries = listBackupDesigns(backupBrokenThumb);
    expect(entries).toHaveLength(1);
    const design = readBackupDesign(backupBrokenThumb, entries[0]);
    expect(design.thumbnail).toBeUndefined();
    expect((await importLylProject(design.bytes)).projectName).toBe("Preview Test");
    // Valid backup still keeps thumbnail
    const intactBackup = packBackup([
      { name: "Preview Test.lyl", bytes: base },
      { name: "Preview Test.png", bytes: VALID_PNG },
    ]);
    const intactDesign = readBackupDesign(intactBackup, listBackupDesigns(intactBackup)[0]);
    expect(intactDesign.thumbnail).toEqual(VALID_PNG);
  });

  it("still rejects a .lyl whose project.json or asset entry is damaged", async () => {
    const base = await makeSampleLyl();
    const brokenProject = corruptZipEntryData(base, "project.json");
    await expect(importLylProject(brokenProject)).rejects.toThrow();
    await expect(inspectLylProjectPackage(brokenProject, { bounded: true })).rejects.toThrow();
  });
});
