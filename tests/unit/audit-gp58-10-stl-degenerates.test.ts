import { describe, expect, it } from "vitest";
import { meshExportFileInColors } from "@/components/workplane/groupColorsAsPaint";
import { makeShapeFromAsset, skadisBinAsset, toolbarShapeAssets } from "@/lib/shapeCatalog";
import { importedShapeFromTriangleSoup } from "@/lib/stlImport";
import { importedMeshesStlFile, joinedMeshExportFile } from "@/lib/meshExportFile";
import { canonicalizeShape } from "@/lib/workplaneShapes";

function parseBinaryStl(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(80, true);
  expect(bytes.byteLength).toBe(84 + count * 50);
  const triangles: Array<{ n: [number, number, number]; v: [[number, number, number], [number, number, number], [number, number, number]] }> = [];
  for (let i = 0; i < count; i += 1) {
    const off = 84 + i * 50;
    const n: [number, number, number] = [view.getFloat32(off, true), view.getFloat32(off + 4, true), view.getFloat32(off + 8, true)];
    const v: [[number, number, number], [number, number, number], [number, number, number]] = [
      [view.getFloat32(off + 12, true), view.getFloat32(off + 16, true), view.getFloat32(off + 20, true)],
      [view.getFloat32(off + 24, true), view.getFloat32(off + 28, true), view.getFloat32(off + 32, true)],
      [view.getFloat32(off + 36, true), view.getFloat32(off + 40, true), view.getFloat32(off + 44, true)],
    ];
    triangles.push({ n, v });
  }
  return { count, triangles };
}

function samePoint(a: readonly [number, number, number], b: readonly [number, number, number]) {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

describe("Audit gp58-10: binary STL export skips collapsed float32 triangles and writes float32-consistent normals", () => {
  it("drops zero-area collapsed triangles on library shapes (gratingPlatform, tyre, skadisBin) through the editor export path", async () => {
    const gratingAsset = toolbarShapeAssets.find((a) => a.kind === "gratingPlatform")!;
    const tyreAsset = toolbarShapeAssets.find((a) => a.kind === "tyre")!;

    for (const asset of [gratingAsset, tyreAsset, skadisBinAsset]) {
      const shape = canonicalizeShape(makeShapeFromAsset(asset, { x: -6.7, z: -4.0 }));
      const exported = await meshExportFileInColors([shape], "stl", asset.id);
      const { count, triangles } = parseBinaryStl(exported.bytes);
      expect(exported.triangles).toBe(count);

      let collapsed = 0;
      let badNormals = 0;
      for (const { n, v } of triangles) {
        if (samePoint(v[0], v[1]) || samePoint(v[1], v[2]) || samePoint(v[2], v[0])) {
          collapsed += 1;
          continue;
        }
        const ux = v[1][0] - v[0][0], uy = v[1][1] - v[0][1], uz = v[1][2] - v[0][2];
        const vx = v[2][0] - v[0][0], vy = v[2][1] - v[0][1], vz = v[2][2] - v[0][2];
        const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
        const len = Math.hypot(gx, gy, gz);
        if (len > 1e-8) {
          const dot = (n[0] * gx + n[1] * gy + n[2] * gz) / len;
          if (dot < 0.999) badNormals += 1;
        }
      }
      expect(collapsed, `${asset.id} has collapsed float32 triangles`).toBe(0);
      expect(badNormals, `${asset.id} has stored normals disagreeing with float32 vertices`).toBe(0);
    }
  });

  it("keeps short and long STL paths byte-identical when an imported mesh contains collapsed triangles", async () => {
    const soup = [
      // Valid tetrahedron faces
      0, 0, 0, 0, 10, 0, 10, 0, 0,
      0, 0, 0, 10, 0, 0, 0, 0, 10,
      10, 0, 0, 0, 10, 0, 0, 0, 10,
      0, 10, 0, 0, 0, 0, 0, 0, 10,
      // Degenerate collapsed triangle (identical corners after float32)
      5, 5, 5, 5 + 1e-10, 5, 5, 5, 6, 5,
    ];
    const shape = canonicalizeShape({ ...importedShapeFromTriangleSoup("part.stl", soup, undefined), id: "s1" });
    const short = importedMeshesStlFile([shape]);
    const long = await joinedMeshExportFile([shape], "stl", "test");
    expect(short).not.toBeNull();
    expect(short!.triangles).toBe(4);
    expect(long.triangles).toBe(4);
    expect(Buffer.from(short!.bytes).equals(Buffer.from(long.bytes))).toBe(true);
  });
});
