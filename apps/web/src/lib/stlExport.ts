import { layerlingToZUp, type MeshPoint } from "@/lib/meshCoordinates";

export type StlExportMesh = {
  vertices: readonly MeshPoint[];
  faces: readonly (readonly [number, number, number])[];
};

const STL_HEADER_BYTES = 80;
const STL_TRIANGLE_COUNT_BYTES = 4;
const STL_TRIANGLE_BYTES = 50;
const STL_PREFIX_BYTES = STL_HEADER_BYTES + STL_TRIANGLE_COUNT_BYTES;

function normalFromCoords(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
): [number, number, number] {
  const ux = bx - ax;
  const uy = by - ay;
  const uz = bz - az;
  const vx = cx - ax;
  const vy = cy - ay;
  const vz = cz - az;
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const length = Math.hypot(nx, ny, nz);
  return length > 0 ? [nx / length, ny / length, nz / length] : [0, 0, 0];
}

/** Whether two float32 vertices coincide, collapsing the triangle to a zero-area degenerate facet in binary STL. */
function hasCoincidentFloat32Corners(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
): boolean {
  return (ax === bx && ay === by && az === bz)
    || (bx === cx && by === cy && bz === cz)
    || (cx === ax && cy === ay && cz === az);
}

/** As the 3MF and OBJ writers refuse it: a slicer cannot read such a triangle. One number that is none makes the sum none. */
function refuseNonFinite(sum: number) {
  if (!Number.isFinite(sum)) throw new Error("Mesh contains a non-finite vertex");
}

function writeStlTriangle(
  view: DataView,
  offset: number,
  ax64: number, ay64: number, az64: number,
  bx64: number, by64: number, bz64: number,
  cx64: number, cy64: number, cz64: number,
): number {
  refuseNonFinite(ax64 + ay64 + az64 + bx64 + by64 + bz64 + cx64 + cy64 + cz64);
  const ax = Math.fround(ax64), ay = Math.fround(ay64), az = Math.fround(az64);
  const bx = Math.fround(bx64), by = Math.fround(by64), bz = Math.fround(bz64);
  const cx = Math.fround(cx64), cy = Math.fround(cy64), cz = Math.fround(cz64);
  // Binary STL stores vertices in float32: skip triangles whose corners collapse to the same point,
  // avoiding zero-area degenerate facets with [0,0,0] normals while keeping 3-distinct-corner stitching tris.
  if (hasCoincidentFloat32Corners(ax, ay, az, bx, by, bz, cx, cy, cz)) return offset;
  // Compute the facet normal from the quantized float32 vertices so it matches the stored winding;
  // fall back to float64 only if the float32 cross product vanishes on a collinear stitching triangle.
  let [nx, ny, nz] = normalFromCoords(ax, ay, az, bx, by, bz, cx, cy, cz);
  if (nx === 0 && ny === 0 && nz === 0) {
    [nx, ny, nz] = normalFromCoords(ax64, ay64, az64, bx64, by64, bz64, cx64, cy64, cz64);
  }
  view.setFloat32(offset, nx, true);
  view.setFloat32(offset + 4, ny, true);
  view.setFloat32(offset + 8, nz, true);
  view.setFloat32(offset + 12, ax, true);
  view.setFloat32(offset + 16, ay, true);
  view.setFloat32(offset + 20, az, true);
  view.setFloat32(offset + 24, bx, true);
  view.setFloat32(offset + 28, by, true);
  view.setFloat32(offset + 32, bz, true);
  view.setFloat32(offset + 36, cx, true);
  view.setFloat32(offset + 40, cy, true);
  view.setFloat32(offset + 44, cz, true);
  view.setUint16(offset + 48, 0, true);
  return offset + STL_TRIANGLE_BYTES;
}

export function exportMeshesToStl(meshes: readonly StlExportMesh[]): ArrayBuffer {
  const triangleCount = meshes.reduce((count, mesh) => count + mesh.faces.length, 0);
  if (triangleCount === 0) {
    throw new Error("STL export needs at least one body with triangles");
  }
  if (triangleCount > 0xffff_ffff) {
    throw new Error("STL export exceeds the binary format's triangle limit");
  }

  const buffer = new ArrayBuffer(STL_PREFIX_BYTES + triangleCount * STL_TRIANGLE_BYTES);
  const bytes = new Uint8Array(buffer);
  const header = new TextEncoder().encode("Binary STL (Z-up coordinates)");
  bytes.set(header.subarray(0, STL_HEADER_BYTES));

  const view = new DataView(buffer);
  let offset = STL_PREFIX_BYTES;

  meshes.forEach((mesh) => {
    mesh.faces.forEach(([ai, bi, ci]) => {
      const a = layerlingToZUp(mesh.vertices[ai]);
      const b = layerlingToZUp(mesh.vertices[bi]);
      const c = layerlingToZUp(mesh.vertices[ci]);
      offset = writeStlTriangle(view, offset, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    });
  });

  const written = (offset - STL_PREFIX_BYTES) / STL_TRIANGLE_BYTES;
  if (written === 0) {
    throw new Error("STL export needs at least one body with triangles");
  }
  view.setUint32(STL_HEADER_BYTES, written, true);
  return written === triangleCount ? buffer : buffer.slice(0, offset);
}

/** Triangles one after the other, nine numbers each (three corners, x y z); `reversed` writes each as a, c, b. */
export type StlExportSoup = { positions: ArrayLike<number>; reversed?: boolean };

/**
 * The same file as exportMeshesToStl writes for meshes whose triangles each have their own three corners, read
 * straight off the numbers: no array per corner and per triangle, which for half a million triangles were two
 * million small arrays held at once. Every sum is the one writeStlTriangle makes, so the bytes are the same.
 */
export function exportTriangleSoupsToStl(soups: readonly StlExportSoup[]): ArrayBuffer {
  const triangleCount = soups.reduce((count, soup) => count + Math.floor(soup.positions.length / 9), 0);
  if (triangleCount === 0) {
    throw new Error("STL export needs at least one body with triangles");
  }
  if (triangleCount > 0xffff_ffff) {
    throw new Error("STL export exceeds the binary format's triangle limit");
  }

  const buffer = new ArrayBuffer(STL_PREFIX_BYTES + triangleCount * STL_TRIANGLE_BYTES);
  const bytes = new Uint8Array(buffer);
  const header = new TextEncoder().encode("Binary STL (Z-up coordinates)");
  bytes.set(header.subarray(0, STL_HEADER_BYTES));

  const view = new DataView(buffer);
  let offset = STL_PREFIX_BYTES;

  for (const { positions, reversed } of soups) {
    const end = Math.floor(positions.length / 9) * 9;
    for (let at = 0; at < end; at += 9) {
      const second = reversed ? at + 6 : at + 3;
      const third = reversed ? at + 3 : at + 6;
      // layerlingToZUp: x, -z, y.
      offset = writeStlTriangle(
        view, offset,
        positions[at], -positions[at + 2], positions[at + 1],
        positions[second], -positions[second + 2], positions[second + 1],
        positions[third], -positions[third + 2], positions[third + 1],
      );
    }
  }

  const written = (offset - STL_PREFIX_BYTES) / STL_TRIANGLE_BYTES;
  if (written === 0) {
    throw new Error("STL export needs at least one body with triangles");
  }
  view.setUint32(STL_HEADER_BYTES, written, true);
  return written === triangleCount ? buffer : buffer.slice(0, offset);
}
