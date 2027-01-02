import { afterEach, describe, expect, it } from "vitest";
import { strToU8, unzipSync, zipSync } from "fflate";
import { setLanguage } from "@/lib/i18n";
import { MESSAGES_DE } from "@/lib/messages.de";
import { exportLylProject, importLylProject, LEGACY_LYL_SCHEMA_ID } from "@/lib/lylProject";
import { localizedThrownError } from "@/lib/userErrors";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";

function box(id: string): WorkplaneShape {
  return {
    id,
    name: "Box",
    kind: "box",
    color: "#0098c7",
    x: 0,
    z: 0,
    elevation: 0,
    size: 20,
    width: 20,
    depth: 20,
    height: 10,
    rotation: 0,
    rotationX: 0,
    rotationZ: 0,
  };
}

function makeRawZip(entries: Array<{ name: string; payload: Uint8Array; flags?: number; fakeExpanded?: number }>): Uint8Array {
  const locals: Uint8Array[] = [];
  const cds: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBytes = strToU8(entry.name);
    const flags = entry.flags ?? 2048;
    const expanded = entry.fakeExpanded ?? entry.payload.byteLength;
    const local = new Uint8Array(30 + nameBytes.length + entry.payload.byteLength);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, flags, true);
    lv.setUint32(18, entry.payload.byteLength, true);
    lv.setUint32(22, expanded, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(entry.payload, 30 + nameBytes.length);
    locals.push(local);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, flags, true);
    cv.setUint32(20, entry.payload.byteLength, true);
    cv.setUint32(24, expanded, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    cds.push(cd);
    offset += local.length;
  }
  const cdBytes = cds.reduce((sum, item) => sum + item.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdBytes, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + cdBytes + 22);
  let at = 0;
  for (const local of locals) { out.set(local, at); at += local.length; }
  for (const cd of cds) { out.set(cd, at); at += cd.length; }
  out.set(eocd, at);
  return out;
}

describe("Audit gp58-33: damaged .lyl open errors localize cleanly instead of falling back to raw English", () => {
  afterEach(() => setLanguage("en"));

  it("localizes ZIP path traversal, cyclic groups, missing nodes, bad dimensions, missing assets, and legacy v0 errors", async () => {
    setLanguage("de");
    const valid = await exportLylProject({
      projectName: "Sample",
      createdAt: 1_700_000_000_000,
      modifiedAt: 1_700_000_001_000,
      shapes: [box("s1"), box("s2")],
      history: [],
      historyIndex: 0,
      assets: [],
      workspace: DEFAULT_WORKPLANE_WORKSPACE,
      snapGrid: DEFAULT_SNAP_GRID,
      placementElevation: 0,
    });
    const baseJson = JSON.parse(new TextDecoder().decode(unzipSync(valid)["project.json"]));
    const pack = (doc: unknown) => zipSync({ "project.json": strToU8(JSON.stringify(doc)) }, { level: 0 });

    const cyclic = structuredClone(baseJson);
    cyclic.states[0].nodes[0].groupedShapeNodeIds = [cyclic.states[0].nodes[1].nodeId];
    cyclic.states[0].nodes[1].groupedShapeNodeIds = [cyclic.states[0].nodes[0].nodeId];

    const missingNode = structuredClone(baseJson);
    missingNode.states[0].rootNodeIds.push("missing-node");

    const badDim = structuredClone(baseJson);
    badDim.states[0].nodes[0].definition.width = -5;

    const missingAsset = structuredClone(baseJson);
    missingAsset.assets = [{ id: "a1", kind: "source", path: "assets/missing.stl", mediaType: "model/stl", byteLength: 10, sha256: "0".repeat(64), sourceFormat: "stl" }];

    const badHist = structuredClone(baseJson);
    badHist.history.index = 99;

    const badFont = structuredClone(baseJson);
    badFont.fonts = [{ id: "invalid-id", name: "Bad", typeface: {} }];

    const legacyDup = strToU8(JSON.stringify({
      schema: LEGACY_LYL_SCHEMA_ID,
      formatVersion: 0,
      project: { id: "p1", name: "Old", createdAt: 1_700_000_000_000, modifiedAt: 1_700_000_001_000 },
      shapes: [box("dup"), box("dup")],
      workspace: DEFAULT_WORKPLANE_WORKSPACE,
      snapGrid: DEFAULT_SNAP_GRID,
      placementElevation: 0,
    }));

    const brokenFiles: Array<[string, Uint8Array]> = [
      ["zip-traversal", makeRawZip([{ name: "project.json", payload: strToU8(JSON.stringify(baseJson)) }, { name: "../escape.txt", payload: strToU8("x") }])],
      ["zip-encrypted", makeRawZip([{ name: "project.json", payload: strToU8(JSON.stringify(baseJson)), flags: 1 }])],
      ["zip-over-limit", makeRawZip([{ name: "project.json", payload: strToU8(JSON.stringify(baseJson)), fakeExpanded: 100 * 1024 * 1024 }])],
      ["cyclic-group", pack(cyclic)],
      ["missing-node", pack(missingNode)],
      ["negative-dim", pack(badDim)],
      ["missing-asset", pack(missingAsset)],
      ["bad-history", pack(badHist)],
      ["bad-font", pack(badFont)],
      ["legacy-dup", legacyDup],
    ];

    for (const [label, bytes] of brokenFiles) {
      const error = await importLylProject(bytes).then(() => null, (caught: unknown) => caught);
      expect(error, label).toBeInstanceOf(Error);
      expect(localizedThrownError(error), label).toBe(MESSAGES_DE["error.lylDamaged"]);
    }
  });
});
