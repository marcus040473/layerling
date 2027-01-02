import { beforeAll, describe, expect, it, vi } from "vitest";
import manifoldModule from "manifold-3d";
import { strFromU8, unzipSync } from "fflate";
import * as THREE from "three";
import { meshExportFileInColors } from "@/components/workplane/groupColorsAsPaint";
import {
  colorSeparatedExportMeshes,
  exportBodiesWithLooseHoles,
  quaternionForShape,
  unionOverlappingExportMeshes,
  visibleExportShapes,
} from "@/lib/editorBooleans";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { exportMeshesToObjBytes } from "@/lib/objExport";
import { exportMeshesToStl } from "@/lib/stlExport";
import type { WorkplaneShape } from "@/types/layerling";

const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/editorMeshCore")>()),
  getManifoldRuntime: () => kernel.runtime,
}));

beforeAll(async () => {
  kernel.runtime = manifoldModule().then((runtime) => {
    runtime.setup();
    rememberManifoldRuntime(runtime);
    return runtime;
  });
  await kernel.runtime;
});

function box(id: string, color: string, x: number, z = 0, extra: Partial<WorkplaneShape> = {}): WorkplaneShape {
  return {
    id,
    name: id,
    kind: "box",
    color,
    x,
    z,
    elevation: 0,
    rotation: 0,
    width: 20,
    depth: 20,
    size: 20,
    height: 10,
    ...extra,
  } as WorkplaneShape;
}

function cylHole(id: string, x: number, z = 0, d = 10, extra: Partial<WorkplaneShape> = {}): WorkplaneShape {
  return {
    id,
    name: id,
    kind: "cylinder",
    color: "#999999",
    x,
    z,
    elevation: -1,
    rotation: 0,
    width: d,
    depth: d,
    size: d,
    height: 12,
    sides: 32,
    hole: true,
    ...extra,
  } as WorkplaneShape;
}

/** Parses a binary STL in float32 coordinates and checks manifoldness, shell count, volume, and surface area. */
function inspectBinaryStl(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(80, true);
  const vMap = new Map<string, number>();
  const verts: [number, number, number][] = [];
  const tris: [number, number, number][] = [];
  const getV = (x: number, y: number, z: number) => {
    const key = `${x},${y},${z}`;
    let id = vMap.get(key);
    if (id === undefined) {
      id = verts.length;
      vMap.set(key, id);
      verts.push([x, y, z]);
    }
    return id;
  };

  let offset = 84;
  let volume = 0;
  let area = 0;
  let collapsed = 0;
  for (let i = 0; i < count; i += 1) {
    offset += 12;
    const ax = view.getFloat32(offset, true);
    const ay = view.getFloat32(offset + 4, true);
    const az = view.getFloat32(offset + 8, true);
    const bx = view.getFloat32(offset + 12, true);
    const by = view.getFloat32(offset + 16, true);
    const bz = view.getFloat32(offset + 20, true);
    const cx = view.getFloat32(offset + 24, true);
    const cy = view.getFloat32(offset + 28, true);
    const cz = view.getFloat32(offset + 32, true);
    offset += 38;
    const ia = getV(ax, ay, az);
    const ib = getV(bx, by, bz);
    const ic = getV(cx, cy, cz);
    if (ia === ib || ib === ic || ic === ia) {
      collapsed += 1;
      continue;
    }
    tris.push([ia, ib, ic]);
    volume += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = cx - ax;
    const vy = cy - ay;
    const vz = cz - az;
    area += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
  }

  const edges = new Map<string, [number, number]>();
  const adj: number[][] = Array.from({ length: verts.length }, () => []);
  for (const [a, b, c] of tris) {
    adj[a].push(b, c);
    adj[b].push(a, c);
    adj[c].push(a, b);
    for (const [u, v] of [[a, b], [b, c], [c, a]] as const) {
      const key = u < v ? `${u}:${v}` : `${v}:${u}`;
      const pair = edges.get(key) ?? [0, 0];
      if (u < v) pair[0] += 1;
      else pair[1] += 1;
      edges.set(key, pair);
    }
  }

  let openEdges = 0;
  let nonManifoldEdges = 0;
  let badOrientation = 0;
  for (const [fwd, rev] of edges.values()) {
    const total = fwd + rev;
    if (total === 1) openEdges += 1;
    else if (total > 2) nonManifoldEdges += 1;
    else if (fwd !== 1 || rev !== 1) badOrientation += 1;
  }

  const seen = new Uint8Array(verts.length);
  let components = 0;
  for (let i = 0; i < verts.length; i += 1) {
    if (seen[i] || adj[i].length === 0) continue;
    components += 1;
    const stack = [i];
    seen[i] = 1;
    while (stack.length > 0) {
      const cur = stack.pop()!;
      for (const next of adj[cur]) {
        if (!seen[next]) {
          seen[next] = 1;
          stack.push(next);
        }
      }
    }
  }

  return { count, collapsed, openEdges, nonManifoldEdges, badOrientation, components, volume, area };
}

function expectWatertightSingleBody(bytes: Uint8Array, expectedVolume: number, expectedArea: number) {
  const stats = inspectBinaryStl(bytes);
  expect(stats.collapsed).toBe(0);
  expect(stats.openEdges).toBe(0);
  expect(stats.nonManifoldEdges).toBe(0);
  expect(stats.badOrientation).toBe(0);
  expect(stats.components).toBe(1);
  expect(Math.abs(stats.volume - expectedVolume)).toBeLessThan(2);
  // Internal double walls across a 20x10 seam with d=10 hole add ~200 mm²; stay tightly on the outer surface.
  expect(Math.abs(stats.area - expectedArea)).toBeLessThan(2);
}

const CYL32_R5_AREA = (32 / 2) * 25 * Math.sin((2 * Math.PI) / 32);
const CYL32_R5_PERIM = 32 * 2 * 5 * Math.sin(Math.PI / 32);
// 40x20x10 combined box minus d=10 through-hole:
const TWO_BOX_HOLE_VOL = 40 * 20 * 10 - CYL32_R5_AREA * 10;
const TWO_BOX_HOLE_AREA = (2 * (40 * 20 + 40 * 10 + 20 * 10)) - 2 * CYL32_R5_AREA + CYL32_R5_PERIM * 10;

describe("Audit gp58-16: flush-touching solids with a shared loose hole in STL", () => {
  it("writes one watertight STL body without internal walls while leaving 3MF and OBJ unchanged", async () => {
    const shapes = [box("left", "#ff0000", -10), box("right", "#0000ff", 10), cylHole("hole", 0)];
    const { visible } = visibleExportShapes(shapes);

    const stl = await meshExportFileInColors(visible, "stl", "SharedHole");
    expect(stl.bodies).toBe(1);
    expect(stl.merged).toBe(2);
    expect(stl.failed).toBe(0);
    expectWatertightSingleBody(stl.bytes, TWO_BOX_HOLE_VOL, TWO_BOX_HOLE_AREA);

    // 3MF keeps both colours as separate bodies.
    const mf = await meshExportFileInColors(visible, "3mf", "SharedHole");
    expect(mf.bodies).toBe(2);
    const modelXml = strFromU8(unzipSync(mf.bytes)["3D/3dmodel.model"]);
    expect(modelXml.toLowerCase()).toContain("#ff0000");
    expect(modelXml.toLowerCase()).toContain("#0000ff");

    // OBJ keeps the exact colour-separated output unchanged.
    const obj = await meshExportFileInColors(visible, "obj", "SharedHole");
    expect(obj.bodies).toBe(2);
    const { solids, meshes, cut } = await exportBodiesWithLooseHoles(visible, { painted: true });
    const sep = await colorSeparatedExportMeshes(solids, meshes, cut);
    const expectedObj = exportMeshesToObjBytes(
      sep.meshes.map((mesh, idx) => ({ ...mesh, color: solids[sep.quellen[idx]]?.color })),
    );
    expect(strFromU8(obj.bytes)).toBe(strFromU8(expectedObj));
  });

  it("handles rotated (2D and 3D) flush-touching solids with a shared loose hole", async () => {
    // 2D rotation around Y by 30°
    const rad = (30 * Math.PI) / 180;
    const dx = 10 * Math.cos(rad);
    const dz = -10 * Math.sin(rad);
    const rotated2d = [
      box("left", "#ff0000", -dx, -dz, { rotation: 30 }),
      box("right", "#0000ff", dx, dz, { rotation: 30 }),
      cylHole("hole", 0, 0, 10, { rotation: 30 }),
    ];
    const stl2d = await meshExportFileInColors(visibleExportShapes(rotated2d).visible, "stl", "Rot2D");
    expect(stl2d.bodies).toBe(1);
    expect(stl2d.merged).toBe(2);
    expectWatertightSingleBody(stl2d.bytes, TWO_BOX_HOLE_VOL, TWO_BOX_HOLE_AREA);

    // 3D rotation (X, Y, Z) with local offsets mapped into world coordinates using the editor's quaternion
    const rotProps = { rotation: 37, rotationX: 20, rotationZ: 15 };
    const shift = new THREE.Vector3(10, 0, 0).applyQuaternion(quaternionForShape(rotProps));
    const rotated3d = [
      box("left", "#ff0000", -shift.x, -shift.z, { elevation: 20 - shift.y, ...rotProps }),
      box("right", "#0000ff", shift.x, shift.z, { elevation: 20 + shift.y, ...rotProps }),
      cylHole("hole", 0, 0, 10, { elevation: 19, ...rotProps }),
    ];
    const stl3d = await meshExportFileInColors(visibleExportShapes(rotated3d).visible, "stl", "Rot3D");
    expect(stl3d.bodies).toBe(1);
    expect(stl3d.merged).toBe(2);
    expectWatertightSingleBody(stl3d.bytes, TWO_BOX_HOLE_VOL, TWO_BOX_HOLE_AREA);
  });

  it("handles mirrored flush-touching solids (1, 2, and 3 mirrored axes) with a shared loose hole", async () => {
    for (const mirror of [
      { mirrorX: true },
      { mirrorX: true, mirrorZ: true },
      { mirrorX: true, mirrorY: true, mirrorZ: true },
    ]) {
      const shapes = [
        box("left", "#ff0000", -10, 0, mirror),
        box("right", "#0000ff", 10, 0, mirror),
        cylHole("hole", 0, 0, 10, mirror),
      ];
      const stl = await meshExportFileInColors(visibleExportShapes(shapes).visible, "stl", "Mirrored");
      expect(stl.bodies).toBe(1);
      expect(stl.merged).toBe(2);
      expectWatertightSingleBody(stl.bytes, TWO_BOX_HOLE_VOL, TWO_BOX_HOLE_AREA);
    }
  });

  it("handles three flush-touching bodies (shared hole across two or all three)", async () => {
    // Three 20x20x10 boxes at [-20,0], [0,20], [20,40] with shared hole at x=0 (cuts 1st and 2nd)
    const threeRow = [
      box("a", "#ff0000", -10),
      box("b", "#00ff00", 10),
      box("c", "#0000ff", 30),
      cylHole("hole", 0),
    ];
    const threeVol = 60 * 20 * 10 - CYL32_R5_AREA * 10;
    const threeArea = 2 * (60 * 20 + 60 * 10 + 20 * 10) - 2 * CYL32_R5_AREA + CYL32_R5_PERIM * 10;
    const stlRow = await meshExportFileInColors(visibleExportShapes(threeRow).visible, "stl", "ThreeRow");
    expect(stlRow.bodies).toBe(1);
    expect(stlRow.merged).toBe(3);
    expectWatertightSingleBody(stlRow.bytes, threeVol, threeArea);

    // Three 10x20x10 boxes at [-15,-5], [-5,5], [5,15] with shared d=16 hole spanning all three
    const r8Area = (32 / 2) * 64 * Math.sin((2 * Math.PI) / 32);
    const r8Perim = 32 * 2 * 8 * Math.sin(Math.PI / 32);
    const threeAll = [
      box("a", "#ff0000", -10, 0, { width: 10 }),
      box("b", "#00ff00", 0, 0, { width: 10 }),
      box("c", "#0000ff", 10, 0, { width: 10 }),
      cylHole("hole", 0, 0, 16),
    ];
    const stlAll = await meshExportFileInColors(visibleExportShapes(threeAll).visible, "stl", "ThreeAll");
    expect(stlAll.bodies).toBe(1);
    expect(stlAll.merged).toBe(3);
    expectWatertightSingleBody(
      stlAll.bytes,
      30 * 20 * 10 - r8Area * 10,
      2 * (30 * 20 + 30 * 10 + 20 * 10) - 2 * r8Area + r8Perim * 10,
    );
  });

  it("handles a hole in only one of two touching bodies and stays byte-identical without a shared hole", async () => {
    const holeOnlyInLeft = [box("left", "#ff0000", -10), box("right", "#0000ff", 10), cylHole("hole", -10, 0, 8)];
    const holeFlushInLeft = [box("left", "#ff0000", -10), box("right", "#0000ff", 10), cylHole("hole", -4, 0, 8)];
    const noHole = [box("left", "#ff0000", -10), box("right", "#0000ff", 10)];
    const apartWithHoles = [
      box("left", "#ff0000", -30),
      box("right", "#0000ff", 30),
      cylHole("h1", -30, 0, 8),
      cylHole("h2", 30, 0, 8),
    ];

    const r4Area = (32 / 2) * 16 * Math.sin((2 * Math.PI) / 32);
    const r4Perim = 32 * 2 * 4 * Math.sin(Math.PI / 32);
    const oneHoleVol = 40 * 20 * 10 - r4Area * 10;
    const oneHoleArea = 2 * (40 * 20 + 40 * 10 + 20 * 10) - 2 * r4Area + r4Perim * 10;

    for (const [label, shapes, checkGeom] of [
      ["hole only in left", holeOnlyInLeft, true],
      ["hole flush in left", holeFlushInLeft, true],
      ["no hole", noHole, false],
      ["apart with holes", apartWithHoles, false],
    ] as const) {
      const { visible } = visibleExportShapes(shapes);
      const stl = await meshExportFileInColors(visible, "stl", label);
      const legacyCut = await exportBodiesWithLooseHoles(visible, { painted: false });
      const legacyJoined = await unionOverlappingExportMeshes(legacyCut.solids, legacyCut.meshes, legacyCut.cut);
      const legacyBytes = new Uint8Array(exportMeshesToStl(legacyJoined.meshes));
      expect(Buffer.compare(Buffer.from(stl.bytes), Buffer.from(legacyBytes)), label).toBe(0);
      if (checkGeom) {
        expectWatertightSingleBody(stl.bytes, oneHoleVol, oneHoleArea);
      }
    }
  });

  it("respects keepOverlaps: true even with a shared loose hole", async () => {
    const shapes = [box("left", "#ff0000", -10), box("right", "#0000ff", 10), cylHole("hole", 0)];
    const { visible } = visibleExportShapes(shapes);
    const kept = await meshExportFileInColors(visible, "stl", "Kept", undefined, { keepOverlaps: true });
    expect(kept.bodies).toBe(2);
    expect(kept.merged).toBe(0);
  });
});
