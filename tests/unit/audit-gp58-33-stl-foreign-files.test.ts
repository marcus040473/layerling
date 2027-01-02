// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { setLanguage, t } from "@/lib/i18n";
import { importFailureReason, importModelFiles } from "@/lib/modelImport";

function makeBinaryFile(name: string, bytes: Uint8Array) {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const file = new File([copy], name, { type: "application/octet-stream" });
  Object.defineProperty(file, "arrayBuffer", { value: async () => copy.buffer });
  return file;
}

function withSmallFaceCountAt80(header: readonly number[], totalLength = 400) {
  const bytes = new Uint8Array(totalLength);
  bytes.set(header, 0);
  // Write a small uint32 face count = 2 at bytes 80..83 and non-zero finite floats in triangle payload.
  const view = new DataView(bytes.buffer);
  view.setUint32(80, 2, true);
  const coords = [
    0, 0, 0, 10, 0, 0, 0, 10, 0,
    0, 0, 0, 0, 10, 0, 0, 0, 10,
  ];
  for (let tri = 0; tri < 2; tri += 1) {
    const start = 84 + tri * 50;
    for (let v = 0; v < 3; v += 1) {
      const base = tri * 9 + v * 3;
      view.setFloat32(start + 12 + v * 12, coords[base], true);
      view.setFloat32(start + 16 + v * 12, coords[base + 1], true);
      view.setFloat32(start + 20 + v * 12, coords[base + 2], true);
    }
  }
  return bytes;
}

function makeSolidPrefixedBinaryStlWithTrailingPadding() {
  const bytes = new Uint8Array(84 + 4 * 50 + 16);
  const header = new TextEncoder().encode("solid exported-binary-stl");
  bytes.set(header, 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(80, 4, true);
  const tris = [
    [0, 0, 0, 10, 0, 0, 0, 10, 0],
    [0, 0, 0, 0, 10, 0, 0, 0, 10],
    [0, 0, 0, 0, 0, 10, 10, 0, 0],
    [10, 0, 0, 0, 0, 10, 0, 10, 0],
  ];
  tris.forEach((tri, idx) => {
    const start = 84 + idx * 50;
    for (let i = 0; i < 9; i += 1) {
      view.setFloat32(start + 12 + i * 4, tri[i], true);
    }
  });
  return bytes;
}

describe("Audit gp58-33: reject foreign file signatures renamed to .stl", () => {
  it("rejects PNG, ZIP, PDF, JPEG, GIF, WebP, and UTF-16 files renamed to .stl even when bytes 80..83 hold a small count", async () => {
    setLanguage("de");
    try {
      const pngBytes = withSmallFaceCountAt80([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const zipPayload = zipSync({ "hello.txt": strToU8("a".repeat(200)) });
      const zipBytes = withSmallFaceCountAt80([0x50, 0x4b, 0x03, 0x04], Math.max(400, zipPayload.byteLength));
      const pdfBytes = withSmallFaceCountAt80([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
      const jpgBytes = withSmallFaceCountAt80([0xff, 0xd8, 0xff, 0xe0]);
      const gifBytes = withSmallFaceCountAt80([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
      const webpBytes = withSmallFaceCountAt80([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
      const utf16Bytes = withSmallFaceCountAt80([0xff, 0xfe, 0x73, 0x00, 0x6f, 0x00, 0x6c, 0x00]);

      const files = [
        makeBinaryFile("photo.stl", pngBytes),
        makeBinaryFile("archive.stl", zipBytes),
        makeBinaryFile("document.stl", pdfBytes),
        makeBinaryFile("camera.stl", jpgBytes),
        makeBinaryFile("anim.stl", gifBytes),
        makeBinaryFile("sticker.stl", webpBytes),
        makeBinaryFile("utf16.stl", utf16Bytes),
      ];

      const result = await importModelFiles(files, { nextIndex: 0 });
      expect(result).not.toBeNull();
      expect(result!.shapes).toHaveLength(0);
      expect(result!.failures).toHaveLength(files.length);
      for (const failure of result!.failures) {
        expect(importFailureReason(failure)).toBe(t("error.stlTruncated"));
      }
    } finally {
      setLanguage("en");
    }
  });

  it("still imports valid solid-prefixed binary STLs with trailing zero padding", async () => {
    const file = makeBinaryFile("padded-solid-binary.stl", makeSolidPrefixedBinaryStlWithTrailingPadding());
    const result = await importModelFiles([file], { nextIndex: 0 });
    expect(result).not.toBeNull();
    expect(result!.failures).toHaveLength(0);
    expect(result!.shapes).toHaveLength(1);
    expect(result!.shapes[0].importedMesh?.triangleCount).toBe(4);
    expect(result!.shapes[0].width).toBeCloseTo(10, 3);
  });
});
