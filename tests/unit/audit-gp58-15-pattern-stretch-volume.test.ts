// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { meshExportFileInColors, splitShapesByPlaneInColors } from "@/components/workplane/groupColorsAsPaint";
import { closedMeshVolume } from "@/lib/cadProfileExtrusion";
import {
  buildGroupedShapeFromSelection,
  exportColorOrder,
  exportSolidVolume,
  groupedShape,
  splitShapesByPlane,
  stretchShapeByPlane,
  type RebuildStretchedGroup,
  type SplitPlaneArgs,
} from "@/lib/editorBooleans";
import { getManifoldRuntime, meshForShape, setManifoldAssetBase, type MeshData } from "@/lib/editorMeshCore";
import { libraryShapeAssets, makeShapeFromAsset } from "@/lib/shapeCatalog";
import { normalizeSurfaceTexture, type SurfaceTextureSettings } from "@/lib/surfaceTexture";
import { surfacePatternBundle, surfaceTextureInput, textureSurfacePositions } from "@/lib/surfaceTextureShape";
import { drawnMeshVolume } from "@/lib/touchingShells";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

const BODY_COLOR = "#2c7be5";
const PAT_COLOR = "#d4a72c";

const rebuildAsEditor: RebuildStretchedGroup = async (group, parts) => {
  if (group.groupOperation === "bundle") {
    const built = groupedShape(parts);
    if (!built) return { error: "empty bundle" };
    return canonicalizeShape({
      ...built,
      id: group.id,
      name: group.name,
      color: group.color,
      groupOperation: "bundle",
      multicolor: group.multicolor,
      ...(group.surfacePatternPair ? { surfacePatternPair: true } : {}),
    });
  }
  const res = await buildGroupedShapeFromSelection(parts, 2e6);
  if (!res.group) return { error: res.failureNotice || "rebuild failed" };
  return canonicalizeShape({ ...res.group, multicolor: group.multicolor });
};

function makeBox(id = "host"): WorkplaneShape {
  const boxAsset = libraryShapeAssets.find((e) => e.kind === "box")!;
  return canonicalizeShape({
    ...makeShapeFromAsset(boxAsset, { x: 0, z: 0 }),
    id,
    width: 28,
    depth: 28,
    size: 28,
    height: 28,
    elevation: 0,
    color: BODY_COLOR,
  });
}

const patternBundleCache = new Map<string, WorkplaneShape>();

function makePatternBundle(partial: Partial<SurfaceTextureSettings>): WorkplaneShape {
  const key = JSON.stringify(partial);
  const cached = patternBundleCache.get(key);
  if (cached) return cached;
  const host = makeBox();
  const settings = normalizeSurfaceTexture({
    detail: "coarse",
    depth: 1.5,
    patternPart: true,
    patternColor: PAT_COLOR,
    ...partial,
  });
  const outcome = textureSurfacePositions(surfaceTextureInput(host), settings);
  const bundle = surfacePatternBundle(
    host,
    outcome.positions,
    outcome.part!,
    settings,
    { color: PAT_COLOR, patternName: "Pattern" },
    1,
    [],
    outcome.under,
  );
  if (!bundle) throw new Error(`failed to build pattern bundle for ${settings.pattern}`);
  patternBundleCache.set(key, bundle);
  return bundle;
}

function openAndSameDirEdges(mesh: MeshData) {
  const ids = new Map<string, number>();
  const weld = new Int32Array(mesh.vertices.length);
  mesh.vertices.forEach((v, i) => {
    const k = `${Math.fround(v[0])},${Math.fround(v[1])},${Math.fround(v[2])}`;
    let id = ids.get(k);
    if (id === undefined) { id = ids.size; ids.set(k, id); }
    weld[i] = id;
  });
  const span = ids.size + 1;
  const uses = new Map<number, number>();
  for (const [a0, b0, c0] of mesh.faces) {
    const a = weld[a0], b = weld[b0], c = weld[c0];
    if (a === b || b === c || c === a) continue;
    for (const [u, v] of [[a, b], [b, c], [c, a]] as const) {
      const k = u < v ? u * span + v : v * span + u;
      uses.set(k, (uses.get(k) ?? 0) + (u < v ? 1 : 0x10000));
    }
  }
  let open = 0;
  let sameDir = 0;
  for (const count of uses.values()) {
    const fwd = count & 0xffff;
    const rev = count >>> 16;
    if (fwd === 1 && rev === 1) continue;
    if (fwd + rev === 1) open += 1;
    else if (fwd === 0 || rev === 0) sameDir += 1;
  }
  return { open, sameDir };
}

beforeAll(async () => {
  setManifoldAssetBase(pathToFileURL(path.resolve("node_modules/manifold-3d") + path.sep).href);
  await getManifoldRuntime();
}, 180_000);

describe("GP58-15: stretching and shortening surface-pattern bundles preserves volume, watertightness, and colours", () => {
  it("closedMeshVolume ignores degenerate collapsed triangles without flipping half a mesh", () => {
    // Unit 10x10x10 cube (volume 1000) with an extra degenerate collapsed triangle (0, 0, 1) sharing an edge.
    const vertices: [number, number, number][] = [
      [0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0],
      [0, 0, 10], [10, 0, 10], [10, 10, 10], [0, 10, 10],
    ];
    const faces: [number, number, number][] = [
      [0, 2, 1], [0, 3, 2],
      [4, 5, 6], [4, 6, 7],
      [0, 1, 5], [0, 5, 4],
      [2, 3, 7], [2, 7, 6],
      [0, 4, 7], [0, 7, 3],
      [1, 2, 6], [1, 6, 5],
      [0, 0, 1], // degenerate triangle sharing edge (0, 1)
    ];
    expect(closedMeshVolume(vertices, faces)).toBeCloseTo(1000, 3);
  });

  it("inward coarse knurl bundle keeps exact volume, watertightness, and both 3MF colours on oblique +6 and Y -6", async () => {
    const bundle = makePatternBundle({ pattern: "knurl", direction: "inward" });
    const origVol = (await exportSolidVolume([bundle])).volumeMm3;
    expect(origVol).toBeCloseTo(21952, -1);

    const cases: Array<{ plane: SplitPlaneArgs; stretch: number; expected: number }> = [
      { plane: { axis: "custom", normal: [Math.SQRT1_2, Math.SQRT1_2, 0], position: 10 }, stretch: 6, expected: 28570 },
      { plane: { axis: "y", normal: [0, 1, 0], position: 10 }, stretch: -6, expected: 17248 },
    ];

    for (const c of cases) {
      const out = await splitShapesByPlaneInColors([bundle], c.plane, () => true, undefined, undefined, c.stretch, rebuildAsEditor);
      expect(out.status).toBe("done");
      if (out.status !== "done") return;
      expect(out.colorsLost).toBeUndefined();
      const [res] = out.replacements.get(bundle.id)!;
      expect(res.surfacePatternPair).toBe(true);
      const kids = res.groupedShapes ?? [res];
      expect(kids).toHaveLength(2);
      let sumCmv = 0;
      for (const k of kids) {
        const m = meshForShape(k);
        expect(openAndSameDirEdges(m)).toEqual({ open: 0, sameDir: 0 });
        sumCmv += Math.abs(closedMeshVolume(m.vertices, m.faces));
      }
      expect(Math.abs(sumCmv - c.expected) / c.expected).toBeLessThan(0.01);
      // Full exportSolidVolume + 3MF colour check on the shortening case (keeps runtime under ~15 s while testing exportPatternPair).
      if (c.stretch < 0) {
        const vol = (await exportSolidVolume([res])).volumeMm3;
        expect(Math.abs(vol - c.expected) / c.expected).toBeLessThan(0.01);
      }
      const mf = await meshExportFileInColors([res], "3mf", "knurl");
      const colors = new Set((mf.filamentColors ?? []).filter(Boolean).map((col) => col!.toLowerCase()));
      expect(colors).toEqual(new Set([BODY_COLOR, PAT_COLOR]));
    }
  }, 180_000);

  it("inward coarse Voronoi (cells) bundle preserves volume and both colours on oblique +6, Y -6, replace, and a second stretch", async () => {
    const bundle = makePatternBundle({ pattern: "cells", direction: "inward" });

    // Oblique +6
    const oblOut = await splitShapesByPlaneInColors(
      [bundle],
      { axis: "custom", normal: [Math.SQRT1_2, Math.SQRT1_2, 0], position: 10 },
      () => true,
      undefined,
      undefined,
      6,
      rebuildAsEditor,
    );
    expect(oblOut.status).toBe("done");
    if (oblOut.status !== "done") return;
    const [oblRes] = oblOut.replacements.get(bundle.id)!;
    const oblVol = (await exportSolidVolume([oblRes])).volumeMm3;
    expect(Math.abs(oblVol - 28570) / 28570).toBeLessThan(0.01);
    expect(exportColorOrder([oblRes])).toHaveLength(2);

    // Y -6 (shorten)
    const shortOut = await splitShapesByPlaneInColors(
      [bundle],
      { axis: "y", normal: [0, 1, 0], position: 10 },
      () => true,
      undefined,
      undefined,
      -6,
      rebuildAsEditor,
    );
    expect(shortOut.status).toBe("done");
    if (shortOut.status !== "done") return;
    const [shortRes] = shortOut.replacements.get(bundle.id)!;
    const shortVol = (await exportSolidVolume([shortRes])).volumeMm3;
    expect(Math.abs(shortVol - 17248) / 17248).toBeLessThan(0.01);
    expect(exportColorOrder([shortRes])).toHaveLength(2);

    // Stretching the already-stretched bundle a second time keeps surfacePatternPair and both colours
    const secondOut = await splitShapesByPlaneInColors(
      [shortRes],
      { axis: "x", normal: [1, 0, 0], position: 0 },
      () => true,
      undefined,
      undefined,
      4,
      rebuildAsEditor,
    );
    expect(secondOut.status).toBe("done");
    if (secondOut.status !== "done") return;
    const [secondRes] = secondOut.replacements.get(shortRes.id)!;
    expect(secondRes.surfacePatternPair).toBe(true);
    expect(exportColorOrder([secondRes])).toHaveLength(2);
    const secondDrawn = (secondRes.groupedShapes ?? [secondRes]).reduce((sum, k) => sum + drawnMeshVolume(meshForShape(k)), 0);
    expect(secondDrawn).toBeGreaterThan(shortVol + 1500);
  }, 180_000);

  it("outward wood pattern shell keeps cavity volume subtracted on oblique +6", async () => {
    const bundle = makePatternBundle({ pattern: "wood", direction: "outward" });
    const out = await splitShapesByPlaneInColors(
      [bundle],
      { axis: "custom", normal: [Math.SQRT1_2, Math.SQRT1_2, 0], position: 10 },
      () => true,
      undefined,
      undefined,
      6,
      rebuildAsEditor,
    );
    expect(out.status).toBe("done");
    if (out.status !== "done") return;
    const [res] = out.replacements.get(bundle.id)!;
    const kids = res.groupedShapes ?? [res];
    const drawn = kids.reduce((sum, k) => sum + drawnMeshVolume(meshForShape(k)), 0);
    const cmv = kids.reduce((sum, k) => sum + Math.abs(closedMeshVolume(meshForShape(k).vertices, meshForShape(k).faces)), 0);
    expect(Math.abs(cmv - drawn) / drawn).toBeLessThan(0.01);
  }, 180_000);

  it("falls back to single body with colorsLost=true on child volume mismatch, and rejects when single body also fails", async () => {
    const bundle = makePatternBundle({ pattern: "cells", direction: "inward" });
    const plane: SplitPlaneArgs = { axis: "y", normal: [0, 1, 0], position: 14 };

    const fallbackOut = await splitShapesByPlane(
      [bundle],
      plane,
      () => true,
      async (shape, p, _asked, stretch, opts) => {
        if (shape.id !== bundle.id) {
          return { parts: null, error: "simulated mismatch", volumeMismatch: true } as Awaited<ReturnType<typeof stretchShapeByPlane>>;
        }
        return stretchShapeByPlane(shape, p, stretch!, opts);
      },
      undefined,
      6,
      rebuildAsEditor,
    );
    expect(fallbackOut.status).toBe("done");
    if (fallbackOut.status === "done") {
      expect(fallbackOut.colorsLost).toBe(true);
      const [single] = fallbackOut.replacements.get(bundle.id)!;
      expect(single.groupedShapes).toBeUndefined();
      expect(exportColorOrder([single])).toHaveLength(1);
    }

    const rejectedOut = await splitShapesByPlane(
      [bundle],
      plane,
      () => true,
      async () => ({ parts: null, error: "The split kernel could not process this model.", volumeMismatch: true } as Awaited<ReturnType<typeof stretchShapeByPlane>>),
      undefined,
      6,
      rebuildAsEditor,
    );
    expect(rejectedOut.status).toBe("failed");
    if (rejectedOut.status === "failed") {
      expect(rejectedOut.error).toBeTruthy();
    }

    // Verify LayerlingEditor.tsx surfaces outcome.colorsLost as status.paintCleared (UI + MCP) and paintRemoved (MCP)
    const editorSrc = fs.readFileSync(path.resolve("apps/web/src/components/LayerlingEditor.tsx"), "utf8");
    expect(editorSrc).toContain('outcome.colorsLost ? `${stretchedWithZones.replace(/\\.$/, "")}. ${t("status.paintCleared")}`');
    expect(editorSrc).toContain('outcome.colorsLost ? `${mcpStretchNotice.replace(/\\.$/, "")}. ${t("status.paintCleared")}`');
    expect(editorSrc).toContain("...(outcome.colorsLost ? { paintRemoved: true } : {})");
  }, 180_000);
});
