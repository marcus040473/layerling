import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as THREE from "three";
import type { WorkplaneShape } from "@/types/layerling";
import { getPartColoredMeshGeometry } from "@/components/workplane/viewportShapeObjects";
import { restoreGroupedChildren } from "@/lib/editorBooleans";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { getManifoldRuntime, meshForShape, setManifoldAssetBase, type MeshData } from "@/lib/editorMeshCore";
import { paintedWorldMesh } from "@/lib/paintMesh";
import { exportLylProject, forgetProjectPackingCaches, importLylProject } from "@/lib/lylProject";
import { loadTextFonts } from "@/lib/textFonts";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import { canonicalizeShape } from "@/lib/workplaneShapes";

// Designs saved with v2.1.0 must open unchanged (kept in its own file beside releasedDesigns.e2e.ts so each file stays under 40 s).
// v2.1.0.lyl and v2.1.0.json were generated and measured strictly with the released v2.1.0 source code, covering every
// ShapeKind, library entry, composite group, deformation, and v2.0/v2.1.0 feature missing from v1.207.0 and v1.213.0
// (including all 15 post-v1.213.0 toolbar kinds, the 6 legacy kinds, channel T-pieces and lids, SKÅDIS 30 mm screw-hole
// board, hooks, patterns and compartment widths, Gridfinity half-at-edge and custom hex magnets, wide/angled threads,
// counterbore bridge layer, heart tip-front, tufted upholstery, deformed groups, and composite library hardware).
// Shapes whose triangle count was intentionally changed after v2.1.0 (large >= 200-cell bricks on the fast builder, and
// watertightness fixes to upright nasenschild_zunft / fabrikschlot) are omitted so every recorded figure is verbatim v2.1.0.
// When an intended change named in the changelog alters released bodies, renew with RELEASED_DESIGNS_UPDATE=v2.1.0
// (or RELEASED_DESIGNS_UPDATE=1) and review the diff of v2.1.0.json before committing.
const DIR = path.join(__dirname, "..", "fixtures", "released-designs");

type Print = {
  color?: string;
  shown?: Record<string, number>;
  parts?: Print[];
  name?: string;
  kind?: string;
  faces?: number;
  vol?: number;
  lo?: number[];
  hi?: number[];
  bodies?: number;
  paint?: Record<string, number>;
  error?: string;
};

/** Connected triangle components after welding identical vertex positions within 1e-4 mm. */
function countConnectedBodies(mesh: MeshData): number {
  const { vertices, faces } = mesh;
  if (faces.length === 0) return 0;
  const BIAS = 0x10000000n;
  const weldMap = new Map<bigint, number>();
  const vToWeld = new Int32Array(vertices.length);
  let weldCount = 0;
  for (let i = 0; i < vertices.length; i += 1) {
    const v = vertices[i];
    const key =
      ((BigInt(Math.round(v[0] * 1e4)) + BIAS) << 58n) |
      ((BigInt(Math.round(v[1] * 1e4)) + BIAS) << 29n) |
      (BigInt(Math.round(v[2] * 1e4)) + BIAS);
    let wid = weldMap.get(key);
    if (wid === undefined) {
      wid = weldCount++;
      weldMap.set(key, wid);
    }
    vToWeld[i] = wid;
  }
  const parent = new Int32Array(weldCount);
  for (let i = 0; i < weldCount; i += 1) parent[i] = i;
  const used = new Uint8Array(weldCount);
  const find = (x: number) => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    let c = x;
    while (c !== r) {
      const n = parent[c];
      parent[c] = r;
      c = n;
    }
    return r;
  };
  const unite = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  for (let i = 0; i < faces.length; i += 1) {
    const [a, b, c] = faces[i];
    const wa = vToWeld[a], wb = vToWeld[b], wc = vToWeld[c];
    used[wa] = 1; used[wb] = 1; used[wc] = 1;
    unite(wa, wb); unite(wb, wc);
  }
  const roots = new Set<number>();
  for (let i = 0; i < weldCount; i += 1) if (used[i]) roots.add(find(i));
  return roots.size;
}

function fingerprint(shape: WorkplaneShape): Print {
  try {
    const mesh = meshForShape(shape);
    let vol6 = 0;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const v of mesh.vertices) for (let i = 0; i < 3; i += 1) { lo[i] = Math.min(lo[i], v[i]); hi[i] = Math.max(hi[i], v[i]); }
    for (const [a, b, c] of mesh.faces) {
      const p0 = mesh.vertices[a], p1 = mesh.vertices[b], p2 = mesh.vertices[c];
      vol6 += p0[0] * (p1[1] * p2[2] - p1[2] * p2[1]) + p0[1] * (p1[2] * p2[0] - p1[0] * p2[2]) + p0[2] * (p1[0] * p2[1] - p1[1] * p2[0]);
    }
    let paint: Record<string, number> | undefined;
    if (shape.paint?.length) {
      const painted = paintedWorldMesh(shape);
      const sums: Record<string, number> = {};
      if (painted) painted.mesh.faces.forEach(([a, b, c], i) => {
        const p0 = painted.mesh.vertices[a], p1 = painted.mesh.vertices[b], p2 = painted.mesh.vertices[c];
        const u = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], v = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
        const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
        const key = painted.faceColors[i] ?? "none";
        sums[key] = (sums[key] ?? 0) + area;
      });
      paint = sums;
    }
    return { color: shape.color, faces: mesh.faces.length, vol: Math.abs(vol6) / 6, lo, hi, bodies: countConnectedBodies(mesh), ...(paint ? { paint } : {}) };
  } catch (error) {
    return { error: String(error).slice(0, 200) };
  }
}

const cutMulticolor = (shape: WorkplaneShape) => Boolean(shape.multicolor && shape.importedMesh && shape.groupedShapes?.length);

function shownColours(shape: WorkplaneShape) {
  const geometry = getPartColoredMeshGeometry(shape);
  if (!geometry) return undefined;
  const at = geometry.getAttribute("position"), colour = geometry.getAttribute("color");
  const sums: Record<string, number> = {};
  const triangle = new THREE.Triangle();
  for (let i = 0; i < at.count; i += 3) {
    triangle.a.fromBufferAttribute(at, i); triangle.b.fromBufferAttribute(at, i + 1); triangle.c.fromBufferAttribute(at, i + 2);
    const key = `#${new THREE.Color(colour.getX(i), colour.getY(i), colour.getZ(i)).getHexString()}`;
    sums[key] = (sums[key] ?? 0) + triangle.getArea();
  }
  return sums;
}

function wholePrint(shape: WorkplaneShape): Print {
  return {
    ...fingerprint(shape),
    ...(cutMulticolor(shape) ? { shown: shownColours(shape) } : {}),
    ...(shape.groupedShapes?.length ? { parts: restoreGroupedChildren(shape).map(wholePrint) } : {}),
  };
}

const close = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a));

function differences(name: string, was: Print, now: Print): string[] {
  if (was.error || now.error) return !!was.error !== !!now.error ? [`${name}: error "${was.error ?? ""}" -> "${now.error ?? ""}"`] : [];
  const out: string[] = [];
  if (was.faces !== now.faces) out.push(`${name}: triangles ${was.faces} -> ${now.faces}`);
  if (was.bodies !== undefined && was.bodies !== now.bodies) out.push(`${name}: bodies ${was.bodies} -> ${now.bodies}`);
  if (!close(was.vol!, now.vol!, 1e-6)) out.push(`${name}: volume ${was.vol!.toFixed(4)} -> ${now.vol!.toFixed(4)}`);
  for (let i = 0; i < 3; i += 1) {
    if (!close(was.lo![i], now.lo![i], 1e-6) || !close(was.hi![i], now.hi![i], 1e-6)) {
      out.push(`${name}: bounding box [${was.lo}]..[${was.hi}] -> [${now.lo}]..[${now.hi}]`);
      break;
    }
  }
  if (was.color && was.color !== now.color) out.push(`${name}: colour ${was.color} -> ${now.color}`);
  const colours = new Set([...Object.keys(was.paint ?? {}), ...Object.keys(now.paint ?? {})]);
  for (const colour of colours) {
    if (!close(was.paint?.[colour] ?? 0, now.paint?.[colour] ?? 0, 1e-3)) out.push(`${name}: painted ${colour} ${was.paint?.[colour] ?? 0} -> ${now.paint?.[colour] ?? 0} mm²`);
  }
  for (const colour of new Set([...Object.keys(was.shown ?? {}), ...Object.keys(now.shown ?? {})])) {
    if (!close(was.shown?.[colour] ?? 0, now.shown?.[colour] ?? 0, 1e-3)) out.push(`${name}: shows ${colour} ${was.shown?.[colour] ?? 0} -> ${now.shown?.[colour] ?? 0} mm²`);
  }
  if ((was.parts?.length ?? 0) !== (now.parts?.length ?? 0)) out.push(`${name}: parts ${was.parts?.length ?? 0} -> ${now.parts?.length ?? 0}`);
  else was.parts?.forEach((part, i) => out.push(...differences(`${name} part ${i + 1}`, part, now.parts![i])));
  return out;
}

async function savedAgain(shapes: WorkplaneShape[]) {
  const other = { id: "other", name: "other", kind: "box", color: "#123456", x: 300, z: 300, elevation: 0, size: 5, width: 5, depth: 5, height: 5, rotation: 0 } as WorkplaneShape;
  const all = [...shapes, other];
  const saved = await exportLylProject({ projectId: "p", projectName: "Released v2.1.0", createdAt: 1, modifiedAt: 2, shapes: all, history: [editorHistoryEntry(all, [])], historyIndex: 0, assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0 });
  forgetProjectPackingCaches();
  const { shapes: opened } = await importLylProject(saved);
  expect(opened.at(-1)!.id).toBe("other");
  return opened.slice(0, -1);
}

describe("designs saved with v2.1.0 open unchanged", () => {
  it("opens every body of the v2.1.0 corpus as that version built it", async () => {
    setManifoldAssetBase(pathToFileURL(path.resolve("apps/web/public") + path.sep).href);
    await getManifoldRuntime();
    await loadTextFonts();

    const file = path.join(DIR, "v2.1.0.json");
    const recorded: Record<string, Print> = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
    const restored = await importLylProject(new Uint8Array(fs.readFileSync(path.join(DIR, "v2.1.0.lyl"))));
    if (["1", "v2.1.0"].includes(process.env.RELEASED_DESIGNS_UPDATE ?? "")) {
      const renewed = Object.fromEntries(restored.shapes.map((shape) => [shape.id, { kind: shape.kind, ...wholePrint(shape) }]));
      fs.writeFileSync(file, JSON.stringify(renewed));
      return;
    }

    expect(restored.shapes.length).toBe(Object.keys(recorded).length);
    const found: string[] = [];
    for (const raw of restored.shapes) {
      const was = recorded[raw.id];
      const name = `${raw.id} (${raw.kind})`;
      if (!was) { found.push(`${name}: not in the recorded figures`); continue; }
      found.push(...differences(name, was, wholePrint(raw)));
      found.push(...differences(`${name} after canonicalizeShape`, was, wholePrint(canonicalizeShape(raw) as WorkplaneShape)));
    }
    for (const again of await savedAgain(restored.shapes)) {
      found.push(...differences(`${again.id} (${again.kind}) saved again`, recorded[again.id] ?? {}, wholePrint(again)));
    }
    expect(found, `v2.1.0 released bodies changed; if intended, renew with RELEASED_DESIGNS_UPDATE=v2.1.0:\n${found.join("\n")}`).toEqual([]);
  }, 120_000);
});
