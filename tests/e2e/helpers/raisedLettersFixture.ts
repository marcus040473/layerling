import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import manifoldModule from "manifold-3d";
import { OcctKernel } from "occt-wasm";
import { vi } from "vitest";
import { exactSolidFromMesh } from "@/lib/cadMeshExact";
import { meshForShape, type MeshData } from "@/lib/editorMeshCore";
import { exportMeshesToStl } from "@/lib/stlExport";
import { importedShapeFromStl } from "@/lib/stlImport";
import { loadTextFonts } from "@/lib/textFonts";
import type { WorkplaneShape } from "@/types/layerling";

export type Man = Awaited<ReturnType<typeof manifoldModule>>;
export type Solid = ReturnType<Man["Manifold"]["cube"]>;

export type RaisedLettersEnv = {
  cad: OcctKernel;
  man: Man;
  plate: () => Solid;
  letters: (text: string) => MeshData;
  solidOf: (mesh: MeshData, lift?: number) => Solid;
  fromStl: (mesh: MeshData, name?: string) => WorkplaneShape;
  imported: (solid: Solid, name?: string) => WorkplaneShape;
  raisedLetters: () => WorkplaneShape;
  bolt: () => WorkplaneShape;
  arrays: (body: WorkplaneShape) => { positions: Float64Array; indices: Uint32Array; triangles: number };
  rebuilt: (body: WorkplaneShape, options: object) => { result: ReturnType<typeof exactSolidFromMesh>; shells: number; tolerances: number };
};

export const shape = (over: object) => ({ id: "x", name: "x", color: "#888888", x: 0, z: 0, elevation: 0, rotation: 0, ...over }) as unknown as WorkplaneShape;

export async function initRaisedLettersEnv(): Promise<RaisedLettersEnv> {
  await loadTextFonts();
  const man = await manifoldModule();
  man.setup();
  const cad = await OcctKernel.init({ wasm: join(dirname(fileURLToPath(import.meta.resolve("occt-wasm"))), "occt-wasm.wasm") } as never);

  const solidOf = (mesh: MeshData, lift = 0): Solid => {
    const data = new man.Mesh({ numProp: 3, vertProperties: Float32Array.from(mesh.vertices.flatMap(([x, y, z]) => [x, y + lift, z])), triVerts: Uint32Array.from(mesh.faces.flat()) });
    data.merge();
    return new man.Manifold(data);
  };

  /** The body as an STL file brings it in. */
  const fromStl = (mesh: MeshData, name = "Part"): WorkplaneShape =>
    ({ ...importedShapeFromStl(`${name}.stl`, exportMeshesToStl([mesh]) as ArrayBuffer), id: name, name }) as WorkplaneShape;

  const imported = (solid: Solid, name?: string): WorkplaneShape => {
    const { vertProperties, triVerts, numProp } = solid.getMesh();
    const vertices: MeshData["vertices"] = [];
    const faces: MeshData["faces"] = [];
    for (let i = 0; i < vertProperties.length; i += numProp) vertices.push([vertProperties[i], vertProperties[i + 1], vertProperties[i + 2]]);
    for (let i = 0; i < triVerts.length; i += 3) faces.push([triVerts[i], triVerts[i + 1], triVerts[i + 2]]);
    return fromStl({ vertices, faces } as MeshData, name);
  };

  const plate = () => man.Manifold.cube([60, 5, 24], true).translate([0, 2.5, 0]);
  const letters = (text: string) => meshForShape(shape({ kind: "text", text, width: 36, depth: 12, height: 3, size: 36, font: "Sans" }));
  let cachedRaisedLetters: WorkplaneShape | null = null;
  const raisedLetters = () => (cachedRaisedLetters ??= imported(plate().add(solidOf(letters("ABC"), 4.5)), "Sign"));
  let cachedBolt: WorkplaneShape | null = null;
  const bolt = () => (cachedBolt ??= fromStl(meshForShape(shape({ kind: "thread", threadType: "bolt", threadDiameter: 10, threadPitch: 1.5, width: 20, depth: 20, size: 20, height: 20 })), "Bolt"));

  const arrays = (body: WorkplaneShape) => {
    const mesh = meshForShape(body);
    return { positions: Float64Array.from(mesh.vertices.flat()), indices: Uint32Array.from(mesh.faces.flat()), triangles: mesh.faces.length };
  };

  const rebuilt = (body: WorkplaneShape, options: object) => {
    const { positions, indices } = arrays(body);
    const lines: string[] = [];
    const result = exactSolidFromMesh(cad, positions, indices, { ...options, debug: (line) => lines.push(line) });
    const count = (start: string) => lines.filter((line) => line.startsWith(start)).length;
    return { result, shells: count("sewn shell"), tolerances: count("tolerance ") };
  };

  return { cad, man, plate, letters, solidOf, fromStl, imported, raisedLetters, bolt, arrays, rebuilt };
}

/** A slow PC runs out of the export's time before it knows the reason (CI, 25.12.2026): with this the clock runs at a quarter. */
export function slowClock() {
  for (const clock of [Date, performance]) {
    const now = clock.now.bind(clock);
    const from = now();
    vi.spyOn(clock, "now").mockImplementation(() => from + (now() - from) / 4);
  }
}
