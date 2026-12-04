import { exportMeshesToStl } from "@/lib/stlExport";
import { exportMeshesTo3mfAsync } from "@/lib/threemfExport";
import type { MeshPoint } from "@/lib/meshCoordinates";
import type { IndexedMesh } from "@/generators/engine/build";
import type { ParamValues, PartDefinition } from "@/generators/types";

/*
 * Saving a part as a file for the slicer, lying as it is printed. The file is named after the entry and its main
 * measures, so several parts in one folder can be told apart: parts-bin_skadis_84x54x52.stl.
 */

/** The file name without its ending: the entry, the wall and the outer measures (width × depth × height) in whole mm. */
export function wallPartFileBase(entryId: string, part: PartDefinition, values: ParamValues): string {
  const outer = part.outerSize(values);
  const mm = (value: number) => String(Math.round(value));
  const safeId = entryId.replace(/[^a-z0-9-]+/gi, "-");
  return `${safeId}_skadis_${mm(outer.y)}x${mm(outer.x)}x${mm(outer.z)}`;
}

function meshParts(mesh: IndexedMesh) {
  const vertices: MeshPoint[] = [];
  for (let i = 0; i < mesh.vertices.length; i += 3) vertices.push([mesh.vertices[i], mesh.vertices[i + 1], mesh.vertices[i + 2]]);
  const faces: [number, number, number][] = [];
  for (let i = 0; i < mesh.indices.length; i += 3) faces.push([mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]]);
  return { vertices, faces };
}

/** A binary STL of the mesh (the scene's frame, y up; the file is z up as slicers expect). */
export function wallPartStl(mesh: IndexedMesh): Blob {
  return new Blob([exportMeshesToStl([meshParts(mesh)])], { type: "model/stl" });
}

/** A 3MF of the mesh, one body named after the part. */
export async function wallPart3mf(mesh: IndexedMesh, name: string, color: string): Promise<Blob> {
  const bytes = await exportMeshesTo3mfAsync([{ name, color, ...meshParts(mesh) }], { title: name });
  return new Blob([bytes as BlobPart], { type: "model/3mf" });
}

/** Hands a file to the browser as a download. */
export function downloadWallPart(file: Blob, fileName: string) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The scene's flat triangle list (nine numbers a triangle) of an indexed mesh, for a mesh body in the editor. */
export function trianglePositions(mesh: IndexedMesh): number[] {
  const positions = new Array<number>(mesh.indices.length * 3);
  for (let i = 0; i < mesh.indices.length; i += 1) {
    const v = mesh.indices[i] * 3;
    positions[i * 3] = mesh.vertices[v];
    positions[i * 3 + 1] = mesh.vertices[v + 1];
    positions[i * 3 + 2] = mesh.vertices[v + 2];
  }
  return positions;
}
