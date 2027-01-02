// @vitest-environment node
import path from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { meshExportFileInColors, splitShapesByPlaneInColors } from "@/components/workplane/groupColorsAsPaint";
import {
  buildGroupedShapeFromSelection,
  exportSolidVolume,
  groupedShape,
  type RebuildStretchedGroup,
} from "@/lib/editorBooleans";
import { getManifoldRuntime, meshForShape, setManifoldAssetBase, type MeshData } from "@/lib/editorMeshCore";
import { libraryShapeAssets, makeShapeFromAsset } from "@/lib/shapeCatalog";
import { normalizeSurfaceTexture } from "@/lib/surfaceTexture";
import { surfacePatternBundle, surfaceTextureInput, textureSurfacePositions } from "@/lib/surfaceTextureShape";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

const CUSHION_COLOR = "#2c7be5";
const BUTTON_COLOR = "#d4a72c";

function openEdges(mesh: MeshData) {
  const points = new Map<string, number>();
  const ids = new Int32Array(mesh.vertices.length);
  for (let i = 0; i < mesh.vertices.length; i += 1) {
    const v = mesh.vertices[i];
    const key = `${Math.round(v[0] * 2e4)},${Math.round(v[1] * 2e4)},${Math.round(v[2] * 2e4)}`;
    let id = points.get(key);
    if (id === undefined) {
      id = points.size;
      points.set(key, id);
    }
    ids[i] = id;
  }
  const directed = new Map<string, number>();
  for (const [f0, f1, f2] of mesh.faces) {
    const a = ids[f0], b = ids[f1], c = ids[f2];
    if (a === b || b === c || c === a) continue;
    for (const [u, v] of [[a, b], [b, c], [c, a]] as const) {
      const ek = `${u}>${v}`;
      directed.set(ek, (directed.get(ek) ?? 0) + 1);
    }
  }
  let open = 0;
  for (const [ek, count] of directed) {
    const sep = ek.indexOf(">");
    const rev = `${ek.slice(sep + 1)}>${ek.slice(0, sep)}`;
    if ((directed.get(rev) ?? 0) !== count) open += 1;
  }
  return open;
}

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
      // Simulate LayerlingEditor.tsx's reopenedLooseBricks carrying history back when original had one.
      ...(group.edgeTreatmentHistory?.length ? { edgeTreatmentHistory: group.edgeTreatmentHistory } : {}),
    });
  }
  const res = await buildGroupedShapeFromSelection(parts, 2e6);
  if (!res.group) return { error: res.failureNotice || "rebuild failed" };
  return canonicalizeShape({ ...res.group, multicolor: group.multicolor });
};

function makeTuftedButtonBundle(): WorkplaneShape {
  const boxAsset = libraryShapeAssets.find((entry) => entry.kind === "box")!;
  const host = canonicalizeShape({
    ...makeShapeFromAsset(boxAsset, { x: 0, z: 0 }),
    id: "tufted-box",
    width: 28,
    depth: 28,
    size: 28,
    height: 28,
    elevation: 0,
    color: CUSHION_COLOR,
  });
  const settings = normalizeSurfaceTexture({
    pattern: "tufted",
    detail: "coarse",
    depth: 1.5,
    scale: 10,
    tuftStyle: "diamond",
    tuftButton: "round",
    patternPart: true,
    tuftButtonPart: true,
    patternColor: BUTTON_COLOR,
  });
  const outcome = textureSurfacePositions(surfaceTextureInput(host), settings);
  const bundle = surfacePatternBundle(
    host,
    outcome.positions,
    outcome.part!,
    settings,
    { color: BUTTON_COLOR, patternName: "Buttons" },
    1,
    [],
    outcome.under,
  );
  if (!bundle) throw new Error("failed to build tufted button bundle");
  return bundle;
}

beforeAll(async () => {
  setManifoldAssetBase(pathToFileURL(path.resolve("node_modules/manifold-3d") + path.sep).href);
  await getManifoldRuntime();
}, 60_000);

describe("audit gp57-06: splitting and stretching a surface pattern bundle (tufted buttons) the way the editor does", () => {
  it("keeps both part colours, watertight meshes and volume on plain split, without stale texture history", async () => {
    const bundle = makeTuftedButtonBundle();
    const origVol = (await exportSolidVolume([bundle])).volumeMm3;

    const splitOut = await splitShapesByPlaneInColors(
      [bundle],
      { axis: "y", normal: [0, 1, 0], position: 14 },
      () => true,
      undefined,
      undefined,
      undefined,
      rebuildAsEditor,
    );
    expect(splitOut.status).toBe("done");
    if (splitOut.status !== "done") return;

    const halves = splitOut.replacements.get(bundle.id) ?? [];
    expect(halves).toHaveLength(2);

    let sumVol = 0;
    for (const half of halves) {
      expect(openEdges(meshForShape(half))).toBe(0);

      const mf = await meshExportFileInColors([half], "3mf", "half");
      const colors = new Set((mf.filamentColors ?? []).filter(Boolean).map((c) => c!.toLowerCase()));
      expect(colors).toEqual(new Set([CUSHION_COLOR, BUTTON_COLOR]));
      sumVol += (await exportSolidVolume([half])).volumeMm3;
    }
    expect(Math.abs(sumVol - origVol) / origVol).toBeLessThan(0.005);
  }, 60_000);

  it("keeps both part colours and watertightness on stretch without stale texture history", async () => {
    const bundle = makeTuftedButtonBundle();
    const origVol = (await exportSolidVolume([bundle])).volumeMm3;

    const stretchOut = await splitShapesByPlaneInColors(
      [bundle],
      { axis: "y", normal: [0, 1, 0], position: 14 },
      () => true,
      undefined,
      undefined,
      6,
      rebuildAsEditor,
    );
    expect(stretchOut.status).toBe("done");
    if (stretchOut.status !== "done") return;

    const stretched = stretchOut.replacements.get(bundle.id) ?? [];
    expect(stretched).toHaveLength(1);
    const [body] = stretched;
    expect(openEdges(meshForShape(body))).toBe(0);

    const mf = await meshExportFileInColors([body], "3mf", "stretched");
    const colors = new Set((mf.filamentColors ?? []).filter(Boolean).map((c) => c!.toLowerCase()));
    expect(colors).toEqual(new Set([CUSHION_COLOR, BUTTON_COLOR]));
    expect((await exportSolidVolume([body])).volumeMm3).toBeGreaterThan(origVol);
  }, 60_000);

  it("keeps both part colours and watertightness on replace-stretch even when the plane lies between buttons", async () => {
    const bundle = makeTuftedButtonBundle();

    const replaceOut = await splitShapesByPlaneInColors(
      [bundle],
      { axis: "y", normal: [0, 1, 0], position: 10 },
      () => true,
      undefined,
      undefined,
      6,
      rebuildAsEditor,
      { fill: "replace" },
    );
    expect(replaceOut.status).toBe("done");
    if (replaceOut.status !== "done") return;

    const replaced = replaceOut.replacements.get(bundle.id) ?? [];
    expect(replaced).toHaveLength(1);
    const [body] = replaced;
    expect(openEdges(meshForShape(body))).toBe(0);

    const mf = await meshExportFileInColors([body], "3mf", "replaced");
    const colors = new Set((mf.filamentColors ?? []).filter(Boolean).map((c) => c!.toLowerCase()));
    expect(colors).toEqual(new Set([CUSHION_COLOR, BUTTON_COLOR]));
  }, 60_000);
});
