// @vitest-environment node
import path from "node:path";
import { pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { beforeAll, describe, expect, it } from "vitest";
import { meshExportFileInColors, splitShapesByPlaneInColors } from "@/components/workplane/groupColorsAsPaint";
import { closedMeshFaceOrientation, closedMeshVolume } from "@/lib/cadProfileExtrusion";
import {
  buildGroupedShapeFromSelection,
  disposeManifold,
  expandBundles,
  exportColorOrder,
  exportSolidVolume,
  groupedShape,
  shapeToManifoldSolid,
  stretchShapeByPlane,
  visibleExportShapes,
  type RebuildStretchedGroup,
  type SplitPlaneArgs,
} from "@/lib/editorBooleans";
import { getManifoldRuntime, meshForShape, setManifoldAssetBase, type MeshData } from "@/lib/editorMeshCore";
import { meshExportFile } from "@/lib/meshExportFile";
import type { PaintStroke } from "@/lib/paint";
import { libraryShapeAssets, makeShapeFromAsset, toolbarShapeAssets } from "@/lib/shapeCatalog";
import { normalizeSurfaceTexture, type SurfaceTextureSettings } from "@/lib/surfaceTexture";
import { surfacePatternBundle, surfaceTextureInput, surfaceTextureResultShape, textureSurfacePositions } from "@/lib/surfaceTextureShape";
import { drawnMeshVolume } from "@/lib/touchingShells";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";
import { compareColours, solidity, threeMfSurface, viewSurface } from "./helpers/fileColours";

const RED = "#d41721";
const BLUE = "#2563eb";
const GREEN = "#16a34a";
const GOLD = "#f2b705";

const rebuildAsEditor: RebuildStretchedGroup = async (group, parts) => {
  const firstSolid = group.groupedShapes?.find((child) => !child.hole) ?? group.groupedShapes?.[0];
  const ownColour = Boolean(firstSolid && firstSolid.color !== group.color);
  if (group.groupOperation === "bundle") {
    const built = groupedShape(parts);
    if (!built) return { error: "empty bundle" };
    return canonicalizeShape({
      ...built,
      id: group.id,
      name: group.name,
      color: ownColour ? group.color : built.color,
      groupOperation: "bundle",
      multicolor: group.multicolor,
      ...(group.surfacePatternPair ? { surfacePatternPair: true } : {}),
    });
  }
  const res = await buildGroupedShapeFromSelection(parts, 2e6);
  if (!res.group) return { error: res.failureNotice || "rebuild failed" };
  return canonicalizeShape({
    ...res.group,
    id: group.id,
    name: group.name,
    color: ownColour ? group.color : res.group.color,
    multicolor: group.multicolor,
  });
};

function makePrimitive(kind: string, id: string, color: string, overrides: Partial<WorkplaneShape> = {}): WorkplaneShape {
  const asset = libraryShapeAssets.find((e) => e.kind === kind) ?? toolbarShapeAssets.find((e) => e.kind === kind)!;
  const w = overrides.width ?? 20;
  const d = overrides.depth ?? 20;
  return canonicalizeShape({
    ...makeShapeFromAsset(asset, { x: overrides.x ?? 0, z: overrides.z ?? 0 }),
    id,
    name: id,
    color,
    elevation: 0,
    height: 20,
    ...overrides,
    width: w,
    depth: d,
    size: Math.max(w, d),
  });
}

function makePatternBundle(partial: Partial<SurfaceTextureSettings>, host = makePrimitive("box", "host", BLUE, { width: 28, depth: 28, height: 28 })): WorkplaneShape {
  const settings = normalizeSurfaceTexture({
    detail: "coarse",
    depth: 1.5,
    patternPart: true,
    patternColor: GOLD,
    ...partial,
  });
  const outcome = textureSurfacePositions(surfaceTextureInput(host), settings);
  const bundle = surfacePatternBundle(host, outcome.positions, outcome.part!, settings, { color: GOLD, patternName: "Pattern" }, 1, [], outcome.under);
  if (!bundle) throw new Error(`failed to build pattern bundle for ${settings.pattern}`);
  return bundle;
}

function boundsOf(shape: WorkplaneShape) {
  const m = meshForShape(shape);
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const [x, y, z] of m.vertices) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  return [minX, minY, minZ, maxX, maxY, maxZ] as const;
}

async function verifyMirroredStretch(
  label: string,
  shape: WorkplaneShape,
  plane: SplitPlaneArgs,
  stretch: number,
  expectedColors: string[],
  options: { checkRef?: boolean; checkViewCompare?: boolean } = {},
) {
  const { checkRef = true, checkViewCompare = true } = options;
  const out = await splitShapesByPlaneInColors([shape], plane, () => true, undefined, undefined, stretch, rebuildAsEditor);
  expect(out.status, `${label}: status`).toBe("done");
  if (out.status !== "done") return;
  expect(out.colorsLost, `${label}: colorsLost`).toBeUndefined();
  const [res] = out.replacements.get(shape.id)!;

  const expectedUpper = expectedColors.map((c) => c.toUpperCase()).sort();
  expect(exportColorOrder([res]).slice().sort(), `${label}: exportColorOrder`).toEqual(expectedUpper);

  const volActual = (await exportSolidVolume([res])).volumeMm3;
  if (checkRef) {
    const ref = await stretchShapeByPlane(shape, plane, stretch);
    expect(ref.parts, `${label}: reference stretch`).toBeTruthy();
    const volRef = (await exportSolidVolume(ref.parts!)).volumeMm3;
    expect(Math.abs(volActual - volRef) / Math.max(1, volRef), `${label}: volume`).toBeLessThan(0.01);
    const bAct = boundsOf(res);
    const bRef = boundsOf(ref.parts![0]);
    for (let i = 0; i < 6; i += 1) {
      expect(Math.abs(bAct[i] - bRef[i]), `${label}: bound[${i}]`).toBeLessThan(0.15);
    }
  }

  const { visible } = visibleExportShapes([res]);
  const mf = await meshExportFileInColors(visible, "3mf", label);
  expect(mf.failed, `${label}: 3mf failed`).toBe(0);
  const surf = threeMfSurface(mf.bytes);
  expect([...new Set(surf.colours.map((c) => c.toUpperCase()))].sort(), `${label}: 3mf colors`).toEqual(expectedUpper);
  expect(solidity(surf).openEdges, `${label}: 3mf openEdges`).toBe(0);
  if (checkViewCompare) {
    const view = viewSurface([res]);
    const cmp = compareColours(surf, [res], { view });
    expect(cmp.wrong, `${label}: view vs 3mf`).toBeLessThan(1.0);
  }

  const stl = await meshExportFileInColors(visible, "stl", label);
  expect(stl.failed, `${label}: stl failed`).toBe(0);
  expect(stl.triangles, `${label}: stl triangles`).toBeGreaterThan(0);
  return res;
}

beforeAll(async () => {
  globalThis.DOMParser ??= new JSDOM("").window.DOMParser;
  setManifoldAssetBase(pathToFileURL(path.resolve("node_modules/manifold-3d") + path.sep).href);
  await getManifoldRuntime();
}, 60_000);

describe("GP58-22 (1): pattern-pair export, exportSolidVolume, and closedMeshFaceOrientation on 4-edge meshes", () => {
  it("preserves triangles, bodies, volume, and colours on hair-apart pattern pairs, plain pattern pairs, and ordinary shapes", async () => {
    // Hair-apart inward knurl pattern pair keeps both watertight shells and exact volume
    const knurl = makePatternBundle({ pattern: "knurl", direction: "inward" });
    const expK = expandBundles([knurl]);
    const stlK = await meshExportFile(expK, "stl", "knurl");
    expect(stlK.failed).toBe(0);
    expect(stlK.bodies).toBe(2);
    expect(stlK.merged).toBe(0);
    const volK = await exportSolidVolume([knurl]);
    expect(volK.bodies).toBe(2);
    expect(volK.volumeMm3).toBeCloseTo(21952, -1);
    const mfK = await meshExportFileInColors([knurl], "3mf", "knurl");
    expect(mfK.failed).toBe(0);
    expect(new Set((mfK.filamentColors ?? []).filter(Boolean).map((c) => c!.toLowerCase()))).toEqual(new Set([BLUE, GOLD]));

    // Plain bricks wall without hair-shift still joins cleanly into 1 body
    const wall = makePrimitive("box", "wall", GREEN, { width: 60, depth: 12, height: 40 });
    const bricks = normalizeSurfaceTexture({ pattern: "bricks", direction: "inward", depth: 0.6, detail: "coarse", patternPart: true });
    const madeWall = surfaceTextureResultShape(wall, null, textureSurfacePositions(surfaceTextureInput(wall), bricks), bricks, [], "Wall – Pattern")!;
    const stlWall = await meshExportFile(expandBundles([madeWall]), "stl", "wall");
    expect(stlWall.bodies).toBe(1);
    expect(stlWall.merged).toBe(2);
    const volWall = await exportSolidVolume([madeWall]);
    expect(volWall.bodies).toBe(1);
    expect(volWall.volumeMm3).toBeCloseTo(60 * 12 * 40, -1);

    // Ordinary overlapping boxes without pattern remain unchanged
    const boxA = makePrimitive("box", "ord-a", BLUE, { x: 0, width: 30, depth: 30, height: 20 });
    const boxB = makePrimitive("box", "ord-b", RED, { x: 10, width: 20, depth: 20, height: 25 });
    const volOrd = await exportSolidVolume([boxA, boxB]);
    expect(volOrd.bodies).toBe(1);
    expect(volOrd.volumeMm3).toBeCloseTo(22000, 1);
    const stlOrd = await meshExportFile([boxA, boxB], "stl", "ord");
    expect(stlOrd.bodies).toBe(1);
    expect(stlOrd.merged).toBe(2);
    const mfOrd = await meshExportFileInColors([boxA, boxB], "3mf", "ord");
    expect(mfOrd.bodies).toBe(2);
    expect(new Set((mfOrd.filamentColors ?? []).filter(Boolean).map((c) => c!.toLowerCase()))).toEqual(new Set([BLUE, RED]));
  }, 60_000);

  it("closedMeshFaceOrientation matches volume accurately on a unioned pattern mesh with hundreds of 4-edges", async () => {
    const rt = await getManifoldRuntime();
    const knurl = makePatternBundle({ pattern: "knurl", direction: "inward" });
    const expK = expandBundles([knurl]);
    const created: any[] = [];
    const s0 = shapeToManifoldSolid(rt, expK[0], created, true)!;
    const s1 = shapeToManifoldSolid(rt, expK[1], created, true)!;
    const u = rt.Manifold.union([s0, s1]);
    const gm = u.getMesh();
    const uMesh: MeshData = {
      name: "uK",
      vertices: Array.from({ length: gm.numVert }, (_, i) => [gm.vertProperties[i * gm.numProp], gm.vertProperties[i * gm.numProp + 1], gm.vertProperties[i * gm.numProp + 2]] as [number, number, number]),
      faces: Array.from({ length: gm.triVerts.length / 3 }, (_, i) => [gm.triVerts[i * 3], gm.triVerts[i * 3 + 1], gm.triVerts[i * 3 + 2]] as [number, number, number]),
    };
    const orient = closedMeshFaceOrientation(uMesh.vertices, uMesh.faces);
    const totalVol = orient.pieceVolume.reduce((sum, v) => sum + v, 0);
    expect(Math.abs(totalVol - Math.abs(drawnMeshVolume(uMesh)))).toBeLessThan(1.0);
    expect(closedMeshVolume(uMesh.vertices, uMesh.faces)).toBeCloseTo(totalVol, 4);
    (gm as { delete?: () => void }).delete?.();
    disposeManifold(u);
    created.forEach(disposeManifold);
  }, 60_000);
});

describe("GP58-22 (2): stretching and shortening mirrored multi-colour groups and bundles", () => {
  it("stretches and shortens mirrored + rotated uncut multi-colour groups across mirrorX/Y/Z and mirrorXYZ", async () => {
    const a = makePrimitive("wedge", "w1", RED, { x: -10, z: 0, width: 20, depth: 16, height: 20, rotation: 15 });
    const b = makePrimitive("box", "b1", BLUE, { x: 10, z: 3, width: 20, depth: 14, height: 14, elevation: 6 });
    const base = canonicalizeShape({ ...groupedShape([a, b])!, id: "g-uncut", multicolor: true });

    const poses: Array<[string, Partial<WorkplaneShape>]> = [
      ["mirrorX+rot35", { mirrorX: true, rotation: 35 }],
      ["mirrorY+rotX20", { mirrorY: true, rotationX: 20 }],
      ["mirrorZ+rotZ-15", { mirrorZ: true, rotationZ: -15 }],
      ["mirrorXYZ+rot3D", { mirrorX: true, mirrorY: true, mirrorZ: true, rotation: 30, rotationX: 20, rotationZ: -15 }],
    ];
    for (const [name, pose] of poses) {
      const shaped = canonicalizeShape({ ...base, ...pose });
      const bnd = boundsOf(shaped);
      const midX = (bnd[0] + bnd[3]) / 2;
      const midY = (bnd[1] + bnd[4]) / 2;
      await verifyMirroredStretch(`uncut-${name}-stretchX`, shaped, { axis: "x", normal: [1, 0, 0], position: midX }, 8, [RED, BLUE]);
      await verifyMirroredStretch(`uncut-${name}-shortenY`, shaped, { axis: "y", normal: [0, 1, 0], position: midY - 2 }, -4, [RED, BLUE]);
    }
  }, 60_000);

  it("stretches and shortens mirrored + rotated cut multi-colour groups with holes", async () => {
    const a = makePrimitive("box", "c1", RED, { x: -8, width: 16, depth: 20, height: 20 });
    const b = makePrimitive("box", "c2", BLUE, { x: 8, width: 16, depth: 20, height: 20 });
    const h = makePrimitive("cylinder", "h1", "#888888", { x: 4, z: 2, width: 8, depth: 8, height: 28, elevation: -4, hole: true });
    const built = (await buildGroupedShapeFromSelection([a, b, h], 2e6)).group!;
    const base = canonicalizeShape({ ...built, id: "g-cut", multicolor: true });

    for (const [name, pose] of [
      ["mirrorX+rot40", { mirrorX: true, rotation: 40 }],
      ["mirrorXY+rot3D", { mirrorX: true, mirrorY: true, rotation: 25, rotationX: 15, rotationZ: 10 }],
    ] as Array<[string, Partial<WorkplaneShape>]>) {
      const shaped = canonicalizeShape({ ...base, ...pose });
      const bnd = boundsOf(shaped);
      const midY = (bnd[1] + bnd[4]) / 2;
      await verifyMirroredStretch(`cut-${name}-stretchY`, shaped, { axis: "y", normal: [0, 1, 0], position: midY }, 6, [RED, BLUE]);
      await verifyMirroredStretch(`cut-${name}-shortenY`, shaped, { axis: "y", normal: [0, 1, 0], position: midY - 2 }, -4, [RED, BLUE]);
    }
  }, 60_000);

  it("stretches and shortens mirrored + rotated multi-colour bundles (painted child, asymmetric shapes, nested bundles, child removal)", async () => {
    const topCircle: PaintStroke = { mode: "circle", color: GOLD, point: [0, 20, 0], normal: [0, 1, 0], diameter: 8, size: [20, 20, 20] } as unknown as PaintStroke;
    const painted = makePrimitive("box", "p1", RED, { x: -12, width: 20, depth: 20, height: 20, paint: [topCircle] });
    const wedge = makePrimitive("wedge", "p2", GREEN, { x: 12, z: 2, width: 16, depth: 18, height: 20, rotation: 20 });
    const bundle = canonicalizeShape({
      ...groupedShape([painted, wedge])!,
      id: "b-paint",
      groupOperation: "bundle",
      multicolor: true,
      mirrorX: true,
      mirrorZ: true,
      rotation: 30,
      rotationX: 15,
    });
    const bnd = boundsOf(bundle);
    const midY = (bnd[1] + bnd[4]) / 2;
    await verifyMirroredStretch("bundle-paint-stretchY", bundle, { axis: "y", normal: [0, 1, 0], position: midY }, 6, [RED, GOLD, GREEN]);
    await verifyMirroredStretch("bundle-paint-shortenY", bundle, { axis: "y", normal: [0, 1, 0], position: midY - 2 }, -4, [RED, GOLD, GREEN]);

    // Asymmetric primitives: cone + 3-sided prism + wedge, mirrored & 3D rotated
    const asym = canonicalizeShape({
      ...groupedShape([
        makePrimitive("cone", "co", RED, { x: -12, width: 16, depth: 16, height: 22, rotation: 20 }),
        makePrimitive("cylinder", "pr3", GREEN, { x: 4, z: 3, width: 16, depth: 16, height: 20, sides: 3, rotation: 35 }),
        makePrimitive("wedge", "wg", BLUE, { x: 18, z: -2, width: 16, depth: 16, height: 18, rotation: 15 }),
      ])!,
      id: "asym",
      multicolor: true,
      mirrorX: true,
      mirrorY: true,
      rotation: 28,
      rotationX: 18,
      rotationZ: -12,
    });
    const asymBnd = boundsOf(asym);
    await verifyMirroredStretch("asym-stretchY", asym, { axis: "y", normal: [0, 1, 0], position: (asymBnd[1] + asymBnd[4]) / 2 }, 7, [RED, GREEN, BLUE]);

    // Shortening a mirrored bundle removes a part wholly inside the removed band while keeping remaining part colours
    const row = canonicalizeShape({
      ...groupedShape([
        makePrimitive("box", "s1", RED, { x: -20, width: 12, depth: 16, height: 16 }),
        makePrimitive("box", "s2", GREEN, { x: 0, width: 6, depth: 16, height: 16 }),
        makePrimitive("box", "s3", BLUE, { x: 20, width: 12, depth: 16, height: 16 }),
      ])!,
      id: "row",
      groupOperation: "bundle",
      multicolor: true,
      mirrorX: true,
      mirrorZ: true,
    });
    await verifyMirroredStretch("row-shorten", row, { axis: "x", normal: [1, 0, 0], position: -8 }, -16, [RED, BLUE]);

    // Nested mirrored bundle inside a mirrored rotated bundle
    const inner = canonicalizeShape({
      ...groupedShape([
        makePrimitive("box", "i1", RED, { x: -8, width: 14, depth: 14, height: 20 }),
        makePrimitive("box", "i2", GREEN, { x: 8, width: 14, depth: 14, height: 20 }),
      ])!,
      id: "inner-b",
      groupOperation: "bundle",
      multicolor: true,
      mirrorX: true,
      rotation: 20,
    });
    const outer = canonicalizeShape({
      ...groupedShape([inner, makePrimitive("box", "o1", BLUE, { x: 26, width: 14, depth: 14, height: 20 })])!,
      id: "outer-b",
      groupOperation: "bundle",
      multicolor: true,
      mirrorY: true,
      mirrorZ: true,
      rotation: 30,
      rotationX: 10,
    });
    const outerBnd = boundsOf(outer);
    await verifyMirroredStretch("nested-stretchY", outer, { axis: "y", normal: [0, 1, 0], position: (outerBnd[1] + outerBnd[4]) / 2 }, 6, [RED, GREEN, BLUE]);
  }, 60_000);

  it("stretches and shortens a mirrored + rotated surface-pattern bundle preserving both colours and volume", async () => {
    const bundle = makePatternBundle({ pattern: "knurl", direction: "inward" });
    const mirrored = canonicalizeShape({ ...bundle, mirrorX: true, mirrorY: true, rotation: 25, rotationZ: 10 });
    const origVol = (await exportSolidVolume([mirrored])).volumeMm3;
    const bnd = boundsOf(mirrored);
    const midY = (bnd[1] + bnd[4]) / 2;

    const stretched = await verifyMirroredStretch(
      "pattern-mirrored-stretch",
      mirrored,
      { axis: "y", normal: [0, 1, 0], position: midY },
      6,
      [BLUE, GOLD],
      { checkRef: false, checkViewCompare: false },
    );
    expect(stretched?.surfacePatternPair).toBe(true);
    expect((await exportSolidVolume([stretched!])).volumeMm3).toBeGreaterThan(origVol + 3000);

    const shortened = await verifyMirroredStretch(
      "pattern-mirrored-shorten",
      mirrored,
      { axis: "y", normal: [0, 1, 0], position: midY - 2 },
      -4,
      [BLUE, GOLD],
      { checkRef: false, checkViewCompare: false },
    );
    expect(shortened?.surfacePatternPair).toBe(true);
    expect((await exportSolidVolume([shortened!])).volumeMm3).toBeLessThan(origVol - 2000);
  }, 60_000);

  it("falls back with colorsLost=true when stretching by parts is unsafe, and keeps single-colour mirrored groups without false notice", async () => {
    // 1. Deformed mirrored multi-colour bundle (tapered) -> cannot safely stretch by parts -> single-body fallback with colorsLost=true
    const deformed = canonicalizeShape({
      ...groupedShape([
        makePrimitive("box", "d1", RED, { x: -10 }),
        makePrimitive("box", "d2", BLUE, { x: 10 }),
      ])!,
      id: "b-deform",
      groupOperation: "bundle",
      multicolor: true,
      mirrorX: true,
      taperTopWidth: 24,
      taperTopDepth: 12,
    });
    const defOut = await splitShapesByPlaneInColors([deformed], { axis: "y", normal: [0, 1, 0], position: 10 }, () => true, undefined, undefined, 6, rebuildAsEditor);
    expect(defOut.status).toBe("done");
    if (defOut.status === "done") expect(defOut.colorsLost).toBe(true);

    // 2. Unevenly resized mirrored plain group with rotated child (!groupOpensAsDrawn) -> single-body fallback with colorsLost=true
    const rawSheared = groupedShape([
      makePrimitive("box", "rc", RED, { x: -8, width: 16, depth: 10, height: 18, rotation: 35 }),
      makePrimitive("box", "pc", BLUE, { x: 10, width: 14, depth: 14, height: 18 }),
    ])!;
    const shearedMirrored = canonicalizeShape({
      ...rawSheared,
      id: "sheared",
      multicolor: true,
      width: rawSheared.width! * 1.5,
      depth: rawSheared.depth! * 0.7,
      size: rawSheared.width! * 1.5,
      mirrorX: true,
    });
    const shOut = await splitShapesByPlaneInColors([shearedMirrored], { axis: "y", normal: [0, 1, 0], position: 9 }, () => true, undefined, undefined, 6, rebuildAsEditor);
    expect(shOut.status).toBe("done");
    if (shOut.status === "done") expect(shOut.colorsLost).toBe(true);

    // 3. Single-colour mirrored group keeps its single colour and does NOT set colorsLost
    const mono = canonicalizeShape({
      ...groupedShape([
        makePrimitive("box", "m1", RED, { x: -8 }),
        makePrimitive("box", "m2", BLUE, { x: 8 }),
      ])!,
      id: "mono",
      color: GOLD,
      multicolor: false,
      mirrorX: true,
      rotation: 25,
    });
    const monoOut = await splitShapesByPlaneInColors([mono], { axis: "y", normal: [0, 1, 0], position: 10 }, () => true, undefined, undefined, 6, rebuildAsEditor);
    expect(monoOut.status).toBe("done");
    if (monoOut.status === "done") {
      expect(monoOut.colorsLost).toBeUndefined();
      expect(exportColorOrder(monoOut.replacements.get(mono.id)!)).toEqual([GOLD.toUpperCase()]);
    }
  }, 60_000);
});
