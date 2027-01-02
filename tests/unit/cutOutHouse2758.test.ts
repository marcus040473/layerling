import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import manifoldModule, { type ManifoldToplevel } from "manifold-3d";
import * as THREE from "three";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  buildGroupedShapeFromSelection,
  exportBodiesWithLooseHoles,
  multicolorExportSolids,
} from "@/lib/editorBooleans";
import { meshForShape } from "@/lib/editorMeshCore";
import { foldedFaceOverlapAreaFromPositions } from "@/lib/foldedCutFaces";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { knownExportFaceColors } from "@/lib/paintMesh";
import { analyzeTriangleSoup } from "@/lib/svgImport";
import type { WorkplaneShape } from "@/types/layerling";

/*
 * Issue #2758: Cutting a group of seven house walls out of a 2 mm plate left folded skins across the slots
 * because the wall-widened cutter self-intersected. When a widened cut introduces folded coplanar faces that
 * neither the source body nor an unwidened (vertically padded) cut has, the cut retries without lateral
 * widening and keeps the clean result on both grouped display and loose-hole export, at any 3D orientation.
 */

const kernel = vi.hoisted(() => ({ runtime: null as Promise<ManifoldToplevel> | null }));
vi.mock("@/lib/editorMeshCore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/editorMeshCore")>()),
  getManifoldRuntime: () => kernel.runtime,
}));

const HOUSE_WIDTH = 48.07500076293945;
const HOUSE_HEIGHT = 38;
const HOUSE_DEPTH = 62.00000071525574;
const ALL_ELEVATIONS = [-1, -2, -2.5, -3, -33, -33.5, -34, -34.5] as const;

let housePositions: number[];

beforeAll(async () => {
  const runtime = await manifoldModule();
  runtime.setup();
  rememberManifoldRuntime(runtime);
  kernel.runtime = Promise.resolve(runtime);
  const gz = fs.readFileSync(path.resolve(__dirname, "../fixtures/house-walls-2758.f64.gz"));
  const raw = zlib.gunzipSync(gz);
  housePositions = Array.from(new Float64Array(raw.buffer, raw.byteOffset, raw.byteLength / 8));
});

function makePlate(extra: Partial<WorkplaneShape> = {}): WorkplaneShape {
  return {
    id: "plate",
    name: "Plate",
    kind: "box",
    color: "#888888",
    x: 2,
    z: 22,
    elevation: 0,
    width: 100,
    depth: 100,
    height: 2,
    size: 100,
    rotation: 0,
    ...extra,
  } as WorkplaneShape;
}

function makeHouse(elevation: number, extra: Partial<WorkplaneShape> = {}): WorkplaneShape {
  return {
    id: "house",
    name: "House",
    kind: "mesh",
    color: "#cc4444",
    hole: true,
    x: 12.4625,
    z: 27.5,
    elevation,
    width: HOUSE_WIDTH,
    depth: HOUSE_DEPTH,
    height: HOUSE_HEIGHT,
    size: Math.max(HOUSE_WIDTH, HOUSE_DEPTH),
    rotation: 0,
    importedMesh: {
      positions: housePositions,
      baseWidth: HOUSE_WIDTH,
      baseHeight: HOUSE_HEIGHT,
      baseDepth: HOUSE_DEPTH,
      triangleCount: housePositions.length / 9,
      sourceFormat: "stl",
    },
    ...extra,
  } as WorkplaneShape;
}

/** Rotates shapes together around the plate centre using the editor's Euler(rx, -rotation, rz, "XYZ") convention. */
function rotateTogether(shapes: WorkplaneShape[], rxDeg: number, ryDeg: number, rzDeg: number): WorkplaneShape[] {
  const pivot = new THREE.Vector3(2, 1, 22);
  const euler = new THREE.Euler(
    THREE.MathUtils.degToRad(rxDeg),
    THREE.MathUtils.degToRad(-ryDeg),
    THREE.MathUtils.degToRad(rzDeg),
    "XYZ",
  );
  const matrix = new THREE.Matrix4().makeRotationFromEuler(euler);
  return shapes.map((shape) => {
    const center = new THREE.Vector3(shape.x, (shape.elevation ?? 0) + shape.height / 2, shape.z);
    center.sub(pivot).applyMatrix4(matrix).add(pivot);
    return {
      ...shape,
      x: center.x,
      z: center.z,
      elevation: center.y - shape.height / 2,
      rotation: (shape.rotation ?? 0) + ryDeg,
      rotationX: (shape.rotationX ?? 0) + rxDeg,
      rotationZ: (shape.rotationZ ?? 0) + rzDeg,
    };
  });
}

/** Measures net (signed) vs gross (unsigned) area on the two outer faces along `axisNormal` at offsets `topOffset` / `botOffset`. */
function plateFaceAreas(
  positions: ArrayLike<number>,
  axisNormal: THREE.Vector3,
  pivot: THREE.Vector3,
  halfThickness = 1,
) {
  let topSigned = 0;
  let topGross = 0;
  let botSigned = 0;
  let botGross = 0;
  for (let i = 0; i + 8 < positions.length; i += 9) {
    const ax = positions[i], ay = positions[i + 1], az = positions[i + 2];
    const bx = positions[i + 3], by = positions[i + 4], bz = positions[i + 5];
    const cx = positions[i + 6], cy = positions[i + 7], cz = positions[i + 8];
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const area2 = Math.hypot(nx, ny, nz);
    if (area2 < 1e-12) continue;
    const dot = (nx * axisNormal.x + ny * axisNormal.y + nz * axisNormal.z) / area2;
    if (Math.abs(dot) < 0.999) continue;
    const mx = (ax + bx + cx) / 3 - pivot.x;
    const my = (ay + by + cy) / 3 - pivot.y;
    const mz = (az + bz + cz) / 3 - pivot.z;
    const d = mx * axisNormal.x + my * axisNormal.y + mz * axisNormal.z;
    const area = area2 * 0.5;
    const sign = dot >= 0 ? 1 : -1;
    if (Math.abs(d - halfThickness) < 1e-4) {
      topSigned += sign * area;
      topGross += area;
    } else if (Math.abs(d + halfThickness) < 1e-4) {
      botSigned += sign * area;
      botGross += area;
    }
  }
  return {
    topNet: Math.abs(topSigned),
    topGross,
    botNet: Math.abs(botSigned),
    botGross,
  };
}

function worldPositionsOf(shape: WorkplaneShape): number[] {
  const mesh = meshForShape(shape);
  return mesh.faces.flatMap((face) => face.flatMap((index) => mesh.vertices[index]));
}

describe("Cut out a group of walls leaves no folded skins (#2758)", () => {
  it("keeps top and bottom faces free of folded skins across all eight elevations", async () => {
    const up = new THREE.Vector3(0, 1, 0);
    const pivot = new THREE.Vector3(2, 1, 22);

    for (const elevation of ALL_ELEVATIONS) {
      const result = await buildGroupedShapeFromSelection([makePlate(), makeHouse(elevation)], 2_000_000);
      expect(result.group, `elevation ${elevation} should build a group`).toBeTruthy();
      const group = result.group!;
      const worldPos = worldPositionsOf(group);
      const faces = plateFaceAreas(worldPos, up, pivot);

      expect(faces.topGross - faces.topNet, `elevation ${elevation} top folded area`).toBeLessThan(0.05);
      expect(faces.botGross - faces.botNet, `elevation ${elevation} bottom folded area`).toBeLessThan(0.05);
      expect(faces.topNet, `elevation ${elevation} top area`).toBeGreaterThan(9200);
      expect(faces.botNet, `elevation ${elevation} bottom area`).toBeGreaterThan(9200);

      // At -1 the door sill ends flush with the top of the plate: the slot is open there too, without a skin of a thousandth.
      if (elevation === -1) expect(faces.topNet, "the slot under the door sill is open").toBeLessThan(9390);

      // Total folded overlap stays minimal (house fixture's ~2-6 mm² touching-wall seam, plus ~11 mm² at e=-3 where a
      // house window ledge sits 0.0007 mm below y=2; vs 234-3709 mm² before fix).
      expect(foldedFaceOverlapAreaFromPositions(worldPos), `elevation ${elevation} total folded overlap`).toBeLessThan(25);

      const stats = analyzeTriangleSoup(Array.from(group.importedMesh!.positions));
      expect(stats.degenerateTriangles, `elevation ${elevation} degenerate`).toBe(0);
      expect(stats.boundaryEdges, `elevation ${elevation} boundary`).toBe(0);
      expect(stats.volume, `elevation ${elevation} volume`).toBeGreaterThan(18500);
      expect(stats.volume, `elevation ${elevation} volume`).toBeLessThan(19500);
    }
  });

  it("keeps the slot under the door sill open when a bundle with a hole is grouped along", async () => {
    const part = (id: string, width: number, hole: boolean) => makePlate({ id, hole, x: -67, z: 22, elevation: 5, width, depth: width, height: 4, size: width });
    const children = [part("peg", 4, false), part("peg-hole", 2, true)];
    const bundle = makePlate({ id: "bundle", x: -67, z: 22, elevation: 5, width: 4, depth: 4, height: 4, size: 4, groupOperation: "bundle", groupedShapes: children });
    const result = await buildGroupedShapeFromSelection([makePlate(), makeHouse(-1), bundle], 2_000_000);
    expect(result.group).toBeTruthy();
    const faces = plateFaceAreas(worldPositionsOf(result.group!), new THREE.Vector3(0, 1, 0), new THREE.Vector3(2, 1, 22));
    expect(faces.topNet).toBeGreaterThan(9200);
    expect(faces.topNet).toBeLessThan(9390);
  });

  it("keeps faces clean when plate and house are rotated together by 30 degrees (in-plane and tilted 3D)", async () => {
    const pivot = new THREE.Vector3(2, 1, 22);
    const rotations: Array<[string, number, number, number]> = [
      ["yaw-30", 0, 30, 0],
      ["tilt-x-30", 30, 0, 0],
      ["tilt-z-30", 0, 0, 30],
    ];

    for (const [label, rx, ry, rz] of rotations) {
      const euler = new THREE.Euler(
        THREE.MathUtils.degToRad(rx),
        THREE.MathUtils.degToRad(-ry),
        THREE.MathUtils.degToRad(rz),
        "XYZ",
      );
      const plateNormal = new THREE.Vector3(0, 1, 0).applyEuler(euler).normalize();

      for (const elevation of [-1, -33, -34]) {
        const [plate, house] = rotateTogether([makePlate(), makeHouse(elevation)], rx, ry, rz);
        const result = await buildGroupedShapeFromSelection([plate, house], 2_000_000);
        expect(result.group, `${label} e=${elevation} group`).toBeTruthy();
        const worldPos = worldPositionsOf(result.group!);
        const faces = plateFaceAreas(worldPos, plateNormal, pivot);

        expect(faces.topGross - faces.topNet, `${label} e=${elevation} top folded`).toBeLessThan(0.05);
        expect(faces.botGross - faces.botNet, `${label} e=${elevation} bottom folded`).toBeLessThan(0.05);
        if (elevation === -1) expect(faces.topNet, `${label} the slot under the door sill is open`).toBeLessThan(9390);
        expect(foldedFaceOverlapAreaFromPositions(worldPos), `${label} e=${elevation} total overlap`).toBeLessThan(15);
      }
    }
  });

  it("produces the same clean cut on loose-hole export (unpainted and multicolor)", async () => {
    const up = new THREE.Vector3(0, 1, 0);
    const pivot = new THREE.Vector3(2, 1, 22);

    for (const elevation of [-1, -33, -34]) {
      const plate = makePlate();
      const house = makeHouse(elevation);
      const grouped = await buildGroupedShapeFromSelection([plate, house], 2_000_000);
      expect(grouped.group).toBeTruthy();
      const groupedStats = analyzeTriangleSoup(Array.from(grouped.group!.importedMesh!.positions));

      const loose = await exportBodiesWithLooseHoles([plate, house]);
      expect(loose.holeCutsFailed, `loose e=${elevation} failed`).toBe(0);
      expect(loose.meshes).toHaveLength(1);
      const loosePos = loose.meshes[0].faces.flatMap((f) => f.flatMap((idx) => loose.meshes[0].vertices[idx]));
      const looseFaces = plateFaceAreas(loosePos, up, pivot);
      const looseStats = analyzeTriangleSoup(loosePos);

      expect(looseFaces.topGross - looseFaces.topNet, `loose e=${elevation} top folded`).toBeLessThan(0.05);
      if (elevation === -1) expect(looseFaces.topNet, "loose: the slot under the door sill is open").toBeLessThan(9390);
      expect(looseFaces.botGross - looseFaces.botNet, `loose e=${elevation} bottom folded`).toBeLessThan(0.05);
      expect(foldedFaceOverlapAreaFromPositions(loosePos), `loose e=${elevation} total overlap`).toBeLessThan(15);
      expect(looseStats.degenerateTriangles).toBe(0);
      expect(looseStats.nonManifoldEdges).toBe(groupedStats.nonManifoldEdges);
      expect(looseStats.boundaryEdges).toBe(0);
      expect(Math.abs(looseStats.volume - groupedStats.volume), `loose vs grouped vol e=${elevation}`).toBeLessThan(1);
    }

    // Multicolor loose-hole export (cutInColors / withoutCutters path): two-colour plate cut by the house.
    const leftHalf = makePlate({ id: "left", x: -22.5, width: 51, color: "#3b82f6" });
    const rightHalf = makePlate({ id: "right", x: 26.5, width: 51, color: "#22c55e" });
    const twoColorPlate = (await buildGroupedShapeFromSelection([leftHalf, rightHalf], 2_000_000)).group!;
    const coloredPlate: WorkplaneShape = { ...twoColorPlate, multicolor: true };
    const partsOf = (shape: WorkplaneShape, drawn = false) => multicolorExportSolids(shape, true, drawn);
    const coloredLoose = await exportBodiesWithLooseHoles([coloredPlate, makeHouse(-33)], {
      painted: true,
      partsOf,
    });
    expect(coloredLoose.holeCutsFailed).toBe(0);
    expect(coloredLoose.meshes).toHaveLength(1);
    const coloredPos = coloredLoose.meshes[0].faces.flatMap((f) => f.flatMap((idx) => coloredLoose.meshes[0].vertices[idx]));
    const coloredFaces = plateFaceAreas(coloredPos, up, pivot);
    expect(coloredFaces.topGross - coloredFaces.topNet).toBeLessThan(0.05);
    expect(coloredFaces.botGross - coloredFaces.botNet).toBeLessThan(0.05);
    expect(foldedFaceOverlapAreaFromPositions(coloredPos)).toBeLessThan(15);

    // 3MF / OBJ loose-hole export (painted: true) at e=-1: door sill slot must be open on both plain and multicolor plates.
    const plain3mf = await exportBodiesWithLooseHoles([makePlate(), makeHouse(-1)], { painted: true });
    expect(plain3mf.holeCutsFailed).toBe(0);
    expect(plain3mf.meshes).toHaveLength(1);
    const plain3mfPos = plain3mf.meshes[0].faces.flatMap((f) => f.flatMap((idx) => plain3mf.meshes[0].vertices[idx]));
    const plain3mfFaces = plateFaceAreas(plain3mfPos, up, pivot);
    expect(plain3mfFaces.topGross - plain3mfFaces.topNet).toBeLessThan(0.05);
    expect(plain3mfFaces.topNet, "3MF plain plate: slot under door sill is open").toBeLessThan(9390);

    const colored3mf = await exportBodiesWithLooseHoles([coloredPlate, makeHouse(-1)], {
      painted: true,
      partsOf,
    });
    expect(colored3mf.holeCutsFailed).toBe(0);
    expect(colored3mf.meshes).toHaveLength(1);
    const colored3mfPos = colored3mf.meshes[0].faces.flatMap((f) => f.flatMap((idx) => colored3mf.meshes[0].vertices[idx]));
    const colored3mfFaces = plateFaceAreas(colored3mfPos, up, pivot);
    expect(colored3mfFaces.topGross - colored3mfFaces.topNet).toBeLessThan(0.05);
    expect(colored3mfFaces.topNet, "3MF multicolor plate: slot under door sill is open").toBeLessThan(9390);
    const exportColors = new Set((knownExportFaceColors(colored3mf.meshes[0]) ?? []).map((c) => c.toLowerCase()));
    expect(exportColors).toEqual(new Set(["#3b82f6", "#22c55e"]));
  });

  it("distinguishes disjoint coplanar opposite-facing ledges from overlapping folded skins at arbitrary orientation", () => {
    // Two disjoint 10x10 squares on the same plane facing opposite ways (like the house's y=35 wall tops and lintel undersides).
    const disjoint = [
      // +Y square on [0..10] x [0..10]
      0, 0, 0, 0, 0, 10, 10, 0, 10,
      0, 0, 0, 10, 0, 10, 10, 0, 0,
      // -Y square on [20..30] x [0..10]
      20, 0, 0, 30, 0, 10, 20, 0, 10,
      20, 0, 0, 30, 0, 0, 30, 0, 10,
    ];
    expect(foldedFaceOverlapAreaFromPositions(disjoint)).toBe(0);

    // Two overlapping opposite-facing 10x10 squares (overlap region [5..10] x [0..10] = 50 mm²), rotated by 30 deg in 3D.
    const overlapping = [
      0, 0, 0, 0, 0, 10, 10, 0, 10,
      0, 0, 0, 10, 0, 10, 10, 0, 0,
      5, 0, 0, 15, 0, 10, 5, 0, 10,
      5, 0, 0, 15, 0, 0, 15, 0, 10,
    ];
    const rot = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.52, 0.71, 0.37, "XYZ"));
    const rotated: number[] = [];
    const v = new THREE.Vector3();
    for (let i = 0; i < overlapping.length; i += 3) {
      v.set(overlapping[i], overlapping[i + 1], overlapping[i + 2]).applyMatrix4(rot);
      rotated.push(v.x, v.y, v.z);
    }
    expect(foldedFaceOverlapAreaFromPositions(rotated)).toBeCloseTo(50, 2);
  });
});
