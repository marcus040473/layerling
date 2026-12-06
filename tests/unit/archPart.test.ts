import { beforeAll, describe, expect, it } from "vitest";
import manifoldModule from "manifold-3d";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import {
  ARCH_PART_LIBRARY_ENTRIES,
  ARCH_PART_MODELS,
  archPartModelText,
  archPartNaturalSize,
  archPartOffers,
  archPartBuild,
  archPartOutlines,
  archPartParams,
  archPartPieceCount,
  archPartPieces,
  archPartTriangles,
  unionArchPartShells,
} from "@/lib/archPartShape";
import { buildScene, COL, computeBounds, orientPartForPrintBed, SIGN_HALVES_GAP, type MeshBuilder } from "@/lib/archParts/engine";
import {
  archPartCutoutShape,
  archPartModelPatch,
  archPartSettingsPatch,
  archPartTextureRegions,
  keepsTextureAway,
  mcpArchPartFields,
  mcpArchPartPatch,
  mcpNamesArchPartFields,
  withArchPartRegions,
} from "@/lib/archPartWall";
import { transformMesh } from "@/lib/editorMeshCore";
import { exportLylProject, importLylProject } from "@/lib/lylProject";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import { canonicalizeShape, workplaneShapesEqual } from "@/lib/workplaneShapes";
import { displayShapeName, libraryShapeAssets, makeShapeFromAsset, shapeAssetLabel } from "@/lib/shapeCatalog";
import { SHAPE_LIBRARY_SECTIONS } from "@/lib/shapeLibrarySections";
import { MCP_SHAPE_SETTING_KEYS } from "@/lib/mcpShapeSettings";
import { SURFACE_TEXTURE_MAX_EXCEPT_REGIONS } from "@/lib/surfaceTexture";
import { creatableShapeKinds, shapeSettingSchema } from "../../scripts/layerling-mcp-tools.mjs";
import type { WorkplaneShape } from "@/types/layerling";

let manifold: Awaited<ReturnType<typeof manifoldModule>>;

beforeAll(async () => {
  manifold = await manifoldModule();
  manifold.setup();
  rememberManifoldRuntime(manifold);
});

function part(overrides: Partial<WorkplaneShape> = {}): WorkplaneShape {
  const model = overrides.archPartModel ?? "rundbogenfenster";
  const natural = archPartNaturalSize({ archPartModel: model });
  return {
    id: "part",
    name: "Building part",
    kind: "archPart",
    color: "#cccccc",
    x: 0,
    z: 0,
    elevation: 0,
    rotation: 0,
    width: natural.width,
    depth: natural.depth,
    height: natural.height,
    size: Math.max(natural.width, natural.depth),
    archPartModel: model,
    ...overrides,
  };
}

function bounds(positions: ArrayLike<number>) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k += 1) {
      lo[k] = Math.min(lo[k], positions[i + k]);
      hi[k] = Math.max(hi[k], positions[i + k]);
    }
  }
  return { lo, hi };
}

/** A plate's triangles, as a texture takes them: the box from (-50, 0, -50) to (50, 5, 50). */
function plateTriangles() {
  const corners = [[-50, 0, -50], [50, 0, -50], [50, 0, 50], [-50, 0, 50], [-50, 5, -50], [50, 5, -50], [50, 5, 50], [-50, 5, 50]];
  const faces = [[4, 5, 6], [4, 6, 7], [0, 2, 1], [0, 3, 2], [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6], [1, 2, 6], [1, 6, 5], [0, 4, 7], [0, 7, 3]];
  return faces.flatMap((face) => face.flatMap((corner) => corners[corner]));
}

const plate: WorkplaneShape = { id: "plate", name: "Wall", kind: "box", color: "#aaaaaa", x: 0, z: 0, elevation: 0, rotation: 0, width: 100, depth: 100, height: 5, size: 100 };

/** The bay window built with these settings, its closed pieces as kernel solids. */
function bayWindow(panes: number, windowEmpty: boolean) {
  const model = ARCH_PART_MODELS.find((entry) => entry.id === "erker")!;
  const params = { ...archPartParams({ archPartModel: "erker" }), panes, windowEmpty };
  const mb = buildScene(model, params, true, false).part;
  const triangles = new Map<number, number[]>();
  mb.stlPieces.forEach((piece, index) => {
    if (piece < 0) return;
    if (!triangles.has(piece)) triangles.set(piece, []);
    triangles.get(piece)!.push(index);
  });
  const solids = [...triangles.values()].map((list) => {
    const points: number[] = [], corners: number[] = [], seen = new Map<string, number>();
    let lowY = Infinity, highY = -Infinity;
    for (const index of list) {
      for (let k = 0; k < 3; k += 1) {
        const p = mb.stlTris[index].slice(k * 3, k * 3 + 3);
        lowY = Math.min(lowY, p[1]);
        highY = Math.max(highY, p[1]);
        const key = p.map((value) => value.toFixed(5)).join(",");
        if (!seen.has(key)) {
          seen.set(key, points.length / 3);
          points.push(...p);
        }
        corners.push(seen.get(key)!);
      }
    }
    const solid = manifold.Manifold.ofMesh(new manifold.Mesh({ numProp: 3, vertProperties: Float32Array.from(points), triVerts: Uint32Array.from(corners) }));
    return { solid, frame: mb.stlColors[list[0]] === COL.frame, height: highY - lowY };
  });
  // As the engine sizes its muntins: a share of the frame, which is a share of the part's smaller side.
  const barW = Math.max(0.75, Math.max(1.4, Math.min(params.w, params.h) * 0.1) * 0.42);
  const crossBars = solids.filter((entry) => entry.frame && Math.abs(entry.height - barW) < 1e-3);
  return { solids, crossBars, frameCount: solids.filter((entry) => entry.frame).length };
}

const HANGING_SIGNS = ["nasenschild_wappen", "nasenschild_zunft", "western_haengeschild"] as const;

/** A hanging sign built by the generator with this text, on one side or on both. */
function hangingSign(id: string, signText: string, signBothSides: boolean) {
  const model = ARCH_PART_MODELS.find((entry) => entry.id === id)!;
  const params = { ...archPartParams({ archPartModel: id }), signText, signBothSides };
  return { model, params, part: buildScene(model, params, true, false).part };
}

/** Each closed piece's signed volume (positive: it faces outward), from a builder's triangles. */
function pieceVolumes(mb: MeshBuilder) {
  const volumes = new Map<number, number>();
  mb.stlTris.forEach((t, index) => {
    const piece = mb.stlPieces[index];
    const v = (t[0] * (t[4] * t[8] - t[5] * t[7]) - t[1] * (t[3] * t[8] - t[5] * t[6]) + t[2] * (t[3] * t[7] - t[4] * t[6])) / 6;
    volumes.set(piece, (volumes.get(piece) ?? 0) + v);
  });
  return volumes;
}

/** The points some triangles have corners at, moved by `map`, as sorted keys to compare (each once: shapes the same but triangulated otherwise compare equal). */
function cornerKeys(tris: readonly (readonly number[])[], map: (x: number, y: number, z: number) => [number, number, number]) {
  const keys = new Set<string>();
  for (const t of tris) for (let k = 0; k < 3; k += 1) keys.add(map(t[k * 3], t[k * 3 + 1], t[k * 3 + 2]).map((value) => (Math.abs(value) < 5e-4 ? 0 : value).toFixed(3)).join(","));
  return [...keys].sort();
}

function boxOf(tris: readonly (readonly number[])[]) {
  return bounds(tris.flatMap((t) => t.slice(0, 9)));
}

/** The middle of a few triangles along one axis. */
function middleOf(tris: readonly (readonly number[])[], axis: number) {
  const box = boxOf(tris);
  return (box.lo[axis] + box.hi[axis]) / 2;
}

describe("building parts (archPart)", () => {
  it("builds every part of the catalogue in both poses, the mount pose glued on at y = 0", () => {
    expect(ARCH_PART_MODELS).toHaveLength(60);
    for (const model of ARCH_PART_MODELS) {
      for (const pose of ["mount", "print"] as const) {
        const shape = part({ archPartModel: model.id, archPartPose: pose === "print" ? "print" : undefined });
        const natural = archPartNaturalSize(shape);
        const triangles = archPartTriangles({ ...shape, ...natural });
        expect(triangles.length, `${model.id} ${pose}`).toBeGreaterThan(9 * 12);
        expect(triangles.length % 9).toBe(0);
        const { lo, hi } = bounds(triangles);
        expect(lo[1], `${model.id} ${pose} floor`).toBeGreaterThan(-1e-3);
        expect(hi[1] - lo[1], `${model.id} ${pose} height`).toBeCloseTo(natural.height, 1);
        if (pose === "mount") expect(lo[1], `${model.id} sits on its glued side`).toBeLessThan(1e-3);
      }
    }
  }, 240_000);

  it("names every part in German and in English", () => {
    for (const model of ARCH_PART_MODELS) {
      expect(archPartModelText(model, "de").name).toBeTruthy();
      expect(archPartModelText(model, "en").name).toBeTruthy();
    }
  });

  it("offers the print pose only to parts that print better another way", () => {
    expect(archPartOffers(ARCH_PART_MODELS.find((model) => model.id === "rundbogenfenster")!).printPose).toBe(false);
    expect(ARCH_PART_MODELS.some((model) => archPartOffers(model).printPose)).toBe(true);
  });

  it("lays its outlines on its glued side, and none in the print pose", () => {
    const outlines = archPartOutlines(part());
    expect(outlines.length).toBeGreaterThan(0);
    for (const point of outlines.flat()) expect(Math.abs(point[1])).toBeLessThan(1e-3);
    expect(archPartOutlines(part({ archPartPose: "print" }))).toEqual([]);
  });

  it("keeps a texture away from under a part glued on the textured body", () => {
    const window = part({ elevation: 5 });
    const regions = archPartTextureRegions(plate, [plate, window], plateTriangles());
    expect(regions.length).toBeGreaterThan(0);
    for (const region of regions) {
      expect(region.normal[1]).toBeCloseTo(1, 6);
      expect(region.points.length).toBeGreaterThanOrEqual(3);
    }
    const natural = archPartNaturalSize(window);
    const reach = Math.max(...regions.flatMap((region) => region.points.flatMap(([u, v]) => [Math.abs(u), Math.abs(v)])));
    expect(reach).toBeLessThan(Math.max(natural.width, natural.depth));

    const layer = { exceptRegions: [] as typeof regions };
    expect(withArchPartRegions(layer, plate, [plate, window], plateTriangles()).exceptRegions).toHaveLength(regions.length);
  });

  it("leaves the texture alone for parts far off, switched off, hidden or in the print pose", () => {
    const positions = plateTriangles();
    expect(archPartTextureRegions(plate, [plate, part({ x: 500, elevation: 5 })], positions)).toEqual([]);
    expect(keepsTextureAway(part({ archPartSmoothTexture: false }))).toBe(false);
    expect(keepsTextureAway(part({ hidden: true }))).toBe(false);
    expect(keepsTextureAway(part({ archPartPose: "print" }))).toBe(false);
    expect(keepsTextureAway(part())).toBe(true);
    const layer = { exceptRegions: [] };
    expect(withArchPartRegions(layer, plate, [plate], positions)).toBe(layer);
  });

  it("makes the cutout as a hole behind the part, not in the print pose", () => {
    const window = part({ x: 10, z: -4, elevation: 5 });
    const cutout = archPartCutoutShape(window);
    expect(cutout).not.toBeNull();
    expect(cutout!.hole).toBe(true);
    expect(cutout!.archPartCutout).toBe(true);
    expect(cutout!.width).toBeLessThanOrEqual(window.width! + 1e-6);
    // Glued on the plate's top: the cutout reaches down into it, below the part's glued side.
    expect(cutout!.elevation!).toBeLessThan(5);
    expect(Math.abs(cutout!.x - 10)).toBeLessThan(window.width!);
    // What belongs to the part alone stays with it: a hidden or locked part does not make a hidden or locked cutout.
    const owned = archPartCutoutShape(part({
      hidden: true, locked: true, shapeLocked: true, rotationPivot: { x: 1, y: 2, z: 3 }, formulas: { width: "20*2" }, transparent: true, finish: "metal",
    } as never))!;
    for (const key of ["hidden", "locked", "shapeLocked", "rotationPivot", "formulas", "transparent", "finish"]) expect(owned, key).not.toHaveProperty(key);
    expect(archPartCutoutShape(part({ archPartPose: "print" }))).toBeNull();
    expect(archPartCutoutShape(part({ archPartLightHole: false }))).toBeNull();
    expect(archPartCutoutShape(plate)).toBeNull();
  });

  it("keeps the glued point where it was when a setting changes, also on a turned part", () => {
    const glued = (shape: WorkplaneShape) => transformMesh({ name: "p", vertices: [[0, 0, 0]], faces: [] }, shape).vertices[0];
    const onWall = part({ x: 20, z: 7, elevation: 30, rotationX: 90, rotation: 30 });
    const patch = archPartSettingsPatch(onWall, { archPartWidth: 60 });
    const after = { ...onWall, ...patch };
    expect(after.width!).toBeGreaterThan(onWall.width!);
    const [ax, ay, az] = glued(onWall);
    const [bx, by, bz] = glued(after);
    expect(bx).toBeCloseTo(ax, 6);
    expect(by).toBeCloseTo(ay, 6);
    expect(bz).toBeCloseTo(az, 6);
  });

  it("keeps the box's stretch for a setting and drops it for another part", () => {
    const stretched = part();
    stretched.width = stretched.width! * 2;
    const wider = archPartSettingsPatch(stretched, { archPartHeight: 70 });
    const own = archPartNaturalSize({ ...stretched, archPartHeight: 70 });
    expect(wider.width).toBeCloseTo(own.width * 2, 6);
    const other = archPartModelPatch(stretched, "spitzbogenfenster");
    expect(other.archPartModel).toBe("spitzbogenfenster");
    expect(other.width).toBeCloseTo(archPartNaturalSize({ archPartModel: "spitzbogenfenster" }).width, 6);
  });

  it("drops the print pose when another part has none, and keeps it where the new part has one too", () => {
    const signs = ARCH_PART_MODELS.filter((model) => archPartOffers(model).printPose);
    const windows = ARCH_PART_MODELS.filter((model) => !archPartOffers(model).printPose);
    const sign = part({ archPartModel: signs[0].id, archPartPose: "print" });
    const window = { ...sign, ...archPartModelPatch(sign, windows[0].id) };
    expect(window.archPartPose).toBeUndefined();
    expect(keepsTextureAway(window)).toBe(true);
    expect(archPartCutoutShape({ ...window, archPartModel: "rundbogenfenster" })).not.toBeNull();
    if (signs.length > 1) expect({ ...sign, ...archPartModelPatch(sign, signs[1].id) }.archPartPose).toBe("print");
  });

  it("starts another part from its own settings when an assistant switches it, the settings given on top", () => {
    const wide = part({ archPartWidth: 60, archPartHeight: 90, archPartRelief: 3 });
    const chimney = mcpArchPartPatch(wide, { archPartModel: "schornstein" });
    expect(chimney.archPartWidth).toBeUndefined();
    expect(chimney.archPartHeight).toBeUndefined();
    expect(chimney.width).toBeCloseTo(archPartNaturalSize({ archPartModel: "schornstein" }).width, 6);
    const given = mcpArchPartPatch(wide, { archPartModel: "spitzbogenfenster", archPartRelief: 2 });
    expect(given.archPartRelief).toBe(2);
    expect(given.archPartWidth).toBeUndefined();
    // The same part keeps what it has; only the setting given changes.
    expect(mcpArchPartPatch(wide, { archPartModel: "rundbogenfenster", archPartRelief: 2 }).archPartWidth).toBeUndefined();
    expect({ ...wide, ...mcpArchPartPatch(wide, { archPartRelief: 2 }) }.archPartWidth).toBe(60);
    expect(() => mcpArchPartPatch(wide, { archPartPose: "print" })).toThrow(/archPartPose/);
    const sign = ARCH_PART_MODELS.find((model) => archPartOffers(model).printPose)!;
    expect(mcpArchPartPatch(wide, { archPartModel: sign.id, archPartPose: "print" }).archPartPose).toBe("print");
  });

  it("makes the cutout a plain block, without the taper or twist laid on the part", () => {
    const cutout = archPartCutoutShape(part({ taperTopWidth: 0.5, extrudeTwist: 30, slopeEnd: 0.4 }));
    expect(cutout).not.toBeNull();
    expect(cutout!.taperTopWidth).toBeUndefined();
    expect(cutout!.extrudeTwist).toBeUndefined();
    expect(cutout!.slopeEnd).toBeUndefined();
  });

  it("gives every part on a crowded wall its smooth bed, one region round each part", () => {
    // A row of detailed doors along the plate, more outlines than a texture keeps.
    const doors = Array.from({ length: 12 }, (_, index) => part({ id: `door-${index}`, archPartModel: "klinker_stichbogen_oberlichttuer", x: -44 + index * 8, elevation: 5, width: 6, depth: 10 }));
    const detailed = archPartTextureRegions(plate, [plate, ...doors], plateTriangles());
    expect(detailed.length).toBeGreaterThan(SURFACE_TEXTURE_MAX_EXCEPT_REGIONS);
    const kept = withArchPartRegions({ exceptRegions: [] as typeof detailed }, plate, [plate, ...doors], plateTriangles()).exceptRegions;
    expect(kept).toHaveLength(doors.length);
    for (const region of kept) expect(region.points.length).toBeGreaterThanOrEqual(3);
  });

  it("saves and opens a part with all its settings", async () => {
    const shape = part({
      archPartWidth: 40, archPartHeight: 60, archPartRelief: 2, archPartPanes: 3, archPartArch: 40, archPartOpenPanes: false,
      archPartLightHole: false, archPartClearance: 0.4, archPartBevel: false, archPartSmoothTexture: false, archPartText: "Bakery",
    });
    const sign = part({ id: "sign", archPartModel: "nasenschild_zunft", archPartText: "Inn", archPartSignBothSides: true, archPartPose: "print" });
    const cutout = { ...part({ id: "cutout", archPartCutout: true, hole: true }) };
    const shapes = [shape, cutout, sign];
    const bytes = await exportLylProject({
      projectId: "p", projectName: "House", createdAt: 1, modifiedAt: 2, shapes, history: [editorHistoryEntry(shapes, [])], historyIndex: 0,
      assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0,
    });
    const restored = await importLylProject(bytes);
    expect(JSON.stringify(restored.shapes)).toBe(JSON.stringify(shapes.map(canonicalizeShape)));
  });

  it("refuses a project in which an arch part switch is not true or false (Antigravity on #2426)", async () => {
    for (const key of ["archPartOpenPanes", "archPartLightHole", "archPartHollow", "archPartBevel", "archPartCutout", "archPartSmoothTexture", "archPartSignBothSides"]) {
      const bad = { ...part(), [key]: "yes" } as never;
      const shapes = [bad];
      await expect((async () => {
        const bytes = await exportLylProject({
          projectId: "p", projectName: "House", createdAt: 1, modifiedAt: 2, shapes, history: [editorHistoryEntry(shapes, [])], historyIndex: 0,
          assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0,
        });
        await importLylProject(bytes);
      })(), key).rejects.toThrow(/true or false/);
    }
  });

  it("tells parts with other settings apart", () => {
    const shape = canonicalizeShape(part());
    expect(workplaneShapesEqual(shape, canonicalizeShape(part()))).toBe(true);
    for (const patch of [{ archPartModel: "spitzbogenfenster" }, { archPartPanes: 2 }, { archPartText: "Inn" }, { archPartPose: "print" as const }, { archPartSmoothTexture: false }, { archPartSignBothSides: true }]) {
      expect(workplaneShapesEqual(shape, canonicalizeShape(part(patch))), JSON.stringify(patch)).toBe(false);
    }
  });

  it("has one library tile per style, each starting as its own part at its own size", () => {
    const section = SHAPE_LIBRARY_SECTIONS.find((entry) => entry.id === "architecture")!;
    expect([...section.shapes].sort()).toEqual(ARCH_PART_LIBRARY_ENTRIES.map((entry) => entry.id).sort());
    for (const entry of ARCH_PART_LIBRARY_ENTRIES) {
      const asset = libraryShapeAssets.find((candidate) => candidate.id === entry.id);
      expect(asset, entry.id).toBeDefined();
      const shape = makeShapeFromAsset(asset!);
      expect(shape.kind).toBe("archPart");
      expect(shape.archPartModel).toBe(entry.model);
      const natural = archPartNaturalSize({ archPartModel: entry.model });
      expect(shape.height).toBeCloseTo(natural.height, 6);
      expect(ARCH_PART_MODELS.find((model) => model.id === entry.model)?.cat).toBe(entry.category);
    }
  });

  it("is called after the part it is, not after its style's tile", () => {
    const brick = libraryShapeAssets.find((asset) => asset.id === "archPart-brick")!;
    const shape = part({ archPartModel: "klinker_stichbogen_t_fenster", name: shapeAssetLabel(brick) });
    const name = archPartModelText(ARCH_PART_MODELS.find((model) => model.id === "klinker_stichbogen_t_fenster")!, "en").name;
    expect(displayShapeName(shape)).toBe(name);
    expect(displayShapeName(part({ archPartModel: "klinker_stichbogen_t_fenster", name: "Building part" }))).toBe(name);
    expect(displayShapeName(part({ name: "Front door" }))).toBe("Front door");
  });

  it("checks an assistant's settings", () => {
    expect(mcpArchPartFields({ archPartModel: "spitzbogenfenster", archPartPanes: 2.6, archPartBevel: false, archPartPose: "mount" }))
      .toEqual({ archPartModel: "spitzbogenfenster", archPartPanes: 3, archPartBevel: false, archPartPose: undefined });
    expect(() => mcpArchPartFields({ archPartModel: "castle" })).toThrow(/archPartModel/);
    expect(() => mcpArchPartFields({ archPartWidth: 1 })).toThrow(/archPartWidth/);
    expect(() => mcpArchPartFields({ archPartHollow: "yes" })).toThrow(/archPartHollow/);
    expect(mcpArchPartFields({ archPartSignBothSides: true })).toEqual({ archPartSignBothSides: true });
    expect(() => mcpArchPartFields({ archPartSignBothSides: "yes" })).toThrow(/archPartSignBothSides/);
    expect(() => mcpArchPartFields({ archPartText: "x".repeat(25) })).toThrow(/archPartText/);
    expect(mcpNamesArchPartFields({ archPartRelief: 2 })).toBe(true);
    expect(mcpNamesArchPartFields({ width: 2 })).toBe(false);
  });

  it("gives all three windows of the bay the same muntins, joined to the frame (Issue #2467)", () => {
    for (const windowEmpty of [false, true]) {
      const none = bayWindow(0, windowEmpty), one = bayWindow(1, windowEmpty), two = bayWindow(2, windowEmpty);
      // Each row adds a cross bar to each of the three windows, and the first a middle post too; none leaves no bar.
      expect(none.crossBars, `windowEmpty ${windowEmpty}`).toHaveLength(0);
      expect(one.frameCount - none.frameCount, `windowEmpty ${windowEmpty}`).toBe(6);
      expect(two.frameCount - none.frameCount, `windowEmpty ${windowEmpty}`).toBe(9);
      expect(two.crossBars, `windowEmpty ${windowEmpty}`).toHaveLength(6);
      if (!windowEmpty) continue;
      // With the windows open, every cross bar meets the frame at both ends as well as the middle post: three places.
      for (const bar of two.crossBars) {
        const others = manifold.Manifold.union(two.solids.filter((entry) => entry !== bar).map((entry) => entry.solid));
        expect(bar.solid.intersect(others).decompose()).toHaveLength(3);
      }
    }
  });

  it("offers every part and setting to an assistant", () => {
    expect(creatableShapeKinds).toContain("archPart");
    const schema = shapeSettingSchema as Record<string, { enum?: string[] }>;
    expect(schema.archPartModel.enum).toEqual(ARCH_PART_MODELS.map((model) => model.id));
    for (const key of ["archPartModel", "archPartWidth", "archPartText", "archPartPose", "archPartSmoothTexture", "archPartSignBothSides"]) {
      expect(MCP_SHAPE_SETTING_KEYS as readonly string[]).toContain(key);
      expect(schema[key], key).toBeDefined();
    }
  });

  it("takes a part apart into one piece per colour, together as large as the joined part (#2465)", () => {
    for (const id of ["saloon_schwingtuer", "rundbogenfenster", "nasenschild_zunft", "satteldachgaube"]) {
      const shape = part({ archPartModel: id });
      const sized = { ...shape, ...archPartNaturalSize(shape) };
      const pieces = archPartPieces(sized);
      expect(pieces.length, id).toBe(archPartPieceCount(shape));
      expect(pieces.length, id).toBeGreaterThan(1);
      expect(new Set(pieces.map((piece) => piece.color)).size, id).toBe(pieces.length);
      const joined = bounds(archPartTriangles(sized, false));
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (const piece of pieces) {
        expect(piece.color, id).toMatch(/^#[0-9a-f]{6}$/);
        expect(piece.positions.length % 9, id).toBe(0);
        const box = bounds(piece.positions);
        for (let k = 0; k < 3; k += 1) {
          lo[k] = Math.min(lo[k], box.lo[k]);
          hi[k] = Math.max(hi[k], box.hi[k]);
        }
      }
      for (let k = 0; k < 3; k += 1) {
        expect(lo[k], `${id} min ${k}`).toBeCloseTo(joined.lo[k], 2);
        expect(hi[k], `${id} max ${k}`).toBeCloseTo(joined.hi[k], 2);
      }
    }
  });

  it("keeps a cutout in one piece", () => {
    const shape = part({ archPartModel: "rundbogenfenster", archPartLightHole: true, archPartCutout: true });
    expect(archPartPieceCount(shape)).toBe(1);
    expect(archPartPieces({ ...shape, ...archPartNaturalSize(shape) })).toEqual([]);
  });
  it("does not tear a closed shell open when it takes the chimney pot and the bay window glass apart (#2472)", () => {
    for (const [id, extra] of [["cottage_aussenkamin", { archPartHollow: true }], ["cottage_aussenkamin", { archPartHollow: false }], ["erker", { archPartOpenPanes: false }]] as const) {
      const shape = part({ archPartModel: id, ...extra });
      const sized = { ...shape, ...archPartNaturalSize(shape) };
      for (const piece of archPartPieces(sized)) {
        const mesh = new manifold.Mesh({ numProp: 3, vertProperties: piece.positions, triVerts: Uint32Array.from({ length: piece.positions.length / 3 }, (_, i) => i) });
        mesh.merge();
        const solid = new manifold.Manifold(mesh);
        expect(solid.status(), `${id} ${piece.color}`).toBe("NoError");
        expect(solid.volume(), `${id} ${piece.color}`).toBeGreaterThan(0);
      }
    }
  });

  it("offers text on both sides only to the hanging signs, and builds them as before while it is off (Discussion #2477)", () => {
    const signs = ARCH_PART_MODELS.filter((model) => archPartOffers(model).bothSides).map((model) => model.id);
    expect(signs.sort()).toEqual([...HANGING_SIGNS].sort());
    for (const model of ARCH_PART_MODELS) expect(archPartOffers(model).bothSides, model.id).toBe(model.mount === "wallSign");
    // Another part ignores the switch, so it does not build anew for it either.
    expect(archPartParams({ archPartModel: "fassadenschild_band", archPartSignBothSides: true }).signBothSides).toBe(false);
    expect(archPartParams({ archPartModel: "nasenschild_zunft", archPartSignBothSides: true }).signBothSides).toBe(true);
    expect(archPartParams({ archPartModel: "nasenschild_zunft" }).signBothSides).toBe(false);
    // As the generator built them before the switch: the same triangles, the back flush on x = -0.9, the plate out to 2.7.
    const before = { nasenschild_wappen: [336, 28, 28.4], nasenschild_zunft: [488, 28, 32.4], western_haengeschild: [512, 26, 30] } as const;
    for (const id of HANGING_SIGNS) {
      const model = ARCH_PART_MODELS.find((entry) => entry.id === id)!;
      const params = archPartParams({ archPartModel: id });
      const scene = buildScene(model, params, true, false);
      const box = computeBounds(scene.part);
      expect(scene.part.stlTris.length, id).toBe(before[id][0]);
      expect([box.x0, box.x1, box.y0, box.y1, box.z0], id).toEqual([-0.9, 2.7, 0, before[id][1], 0]);
      expect(box.z1, id).toBeCloseTo(before[id][2], 9);
      expect(scene.part.signHalves, id).toBeUndefined();
      const off = buildScene(model, { ...params, signBothSides: false }, true, false).part;
      expect(off.stlTris, id).toEqual(scene.part.stlTris);
      const laid = computeBounds(orientPartForPrintBed(scene.part, model, params));
      expect(laid.y0, id).toBeCloseTo(0, 9);
      expect(laid.y1, id).toBeCloseTo(3.6, 9);
    }
  });

  it("glues a sign with text on both sides back to back with its mirror image, its letters reading the right way on each side", () => {
    for (const id of HANGING_SIGNS) {
      const one = hangingSign(id, "TAVERN", false).part, both = hangingSign(id, "TAVERN", true).part;
      const bare = hangingSign(id, "", false).part.stlTris.length;
      const half = one.stlTris.length;
      expect(both.stlTris.length, id).toBe(2 * half);
      expect(both.signHalves, id).toHaveLength(2);
      // Twice the closed pieces, each its own, closed and facing outward.
      const onePieces = new Set(one.stlPieces), bothPieces = new Set(both.stlPieces);
      expect(onePieces.has(-1) || bothPieces.has(-1), id).toBe(false);
      expect(bothPieces.size, id).toBe(2 * onePieces.size);
      for (const [piece, volume] of pieceVolumes(both)) expect(volume, `${id} piece ${piece}`).toBeGreaterThan(1e-6);
      const solids = [...bothPieces].map((piece) => {
        const tris = both.stlTris.filter((_, index) => both.stlPieces[index] === piece);
        const mesh = new manifold.Mesh({ numProp: 3, vertProperties: Float32Array.from(tris.flatMap((t) => t.slice(0, 9))), triVerts: Uint32Array.from({ length: tris.length * 3 }, (_, i) => i) });
        mesh.merge();
        return new manifold.Manifold(mesh);
      });
      for (const solid of solids) {
        expect(solid.status(), id).toBe("NoError");
        expect(solid.volume(), id).toBeGreaterThan(0);
      }
      // Mirrored across the back plane x = -0.9: as wide on both sides of it, as high and as far out as the sign.
      const boxOne = computeBounds(one), boxBoth = computeBounds(both);
      expect((boxBoth.x0 + boxBoth.x1) / 2, id).toBeCloseTo(-0.9, 9);
      expect(boxBoth.x1, id).toBeCloseTo(boxOne.x1, 9);
      for (const key of ["y0", "y1", "z0", "z1"] as const) expect(boxBoth[key], `${id} ${key}`).toBeCloseTo(boxOne[key], 9);
      // The mirror image without its letters is the sign's mirror image.
      const shell = (tris: number[][], from: number) => tris.slice(from, from + bare);
      expect(cornerKeys(shell(both.stlTris, half), (x, y, z) => [x, y, z]), id).toEqual(cornerKeys(shell(one.stlTris, 0), (x, y, z) => [-1.8 - x, y, z]));
      // The letters: on the +X face of the first half, on the -X face of the second.
      const front = both.stlTris.slice(bare, half), back = both.stlTris.slice(half + bare, 2 * half);
      expect(boxOf(front).lo[0], id).toBeGreaterThan(0.9);
      expect(boxOf(back).hi[0], id).toBeLessThan(-2.7);
      // Read from +X the text runs towards -z, read from -X towards +z: T before N either way.
      const strokes = (tris: number[][], from: number) => {
        const first = both.stlPieces[from], last = both.stlPieces[from + tris.length - 1];
        return [tris.filter((_, i) => both.stlPieces[from + i] === first), tris.filter((_, i) => both.stlPieces[from + i] === last)];
      };
      const [frontT, frontN] = strokes(front, bare), [backT, backN] = strokes(back, half + bare);
      expect(middleOf(frontT, 2), id).toBeGreaterThan(middleOf(frontN, 2));
      expect(middleOf(backT, 2), id).toBeLessThan(middleOf(backN, 2));
      // The back's letters are the front's turned 180° about the vertical (a turn, not a mirror): they read as the front's do.
      const turn = boxOf(back).lo[2] + boxOf(front).hi[2];
      expect(cornerKeys(back, (x, y, z) => [x, y, z]), id).toEqual(cornerKeys(front, (x, y, z) => [-1.8 - x, y, turn - z]));
    }
  });

  it("lays the two halves of a sign with text on both sides side by side to print, each on its back with its letters up", () => {
    for (const id of HANGING_SIGNS) {
      const { model, params, part: both } = hangingSign(id, "TAVERN", true);
      const bare = hangingSign(id, "", false).part.stlTris.length, half = both.stlTris.length / 2;
      const laid = orientPartForPrintBed(both, model, params);
      expect(laid.stlTris.length, id).toBe(both.stlTris.length);
      expect(laid.stlPieces, id).toEqual(both.stlPieces);
      for (const [piece, volume] of pieceVolumes(laid)) expect(volume, `${id} piece ${piece}`).toBeGreaterThan(1e-6);
      const first = laid.stlTris.slice(0, half), second = laid.stlTris.slice(half);
      const boxA = boxOf(first), boxB = boxOf(second);
      // Both flat on the bed, as thick as one half, apart along the bed by the gap.
      for (const box of [boxA, boxB]) {
        expect(box.lo[1], id).toBeCloseTo(0, 9);
        expect(box.hi[1], id).toBeCloseTo(3.6, 9);
      }
      expect(boxB.lo[2] - boxA.hi[2], id).toBeCloseTo(SIGN_HALVES_GAP, 9);
      expect(boxB.hi[0] - boxB.lo[0], id).toBeCloseTo(boxA.hi[0] - boxA.lo[0], 9);
      // The letters on top of each half (above the board, 1.8 thick), and the same from above: the second half's are
      // the first's moved along the bed, so both read from above the same way round.
      const lettersA = first.slice(bare), lettersB = second.slice(bare);
      for (const letters of [lettersA, lettersB]) expect(boxOf(letters).lo[1], id).toBeGreaterThan(1.8);
      const [dx, dy, dz] = [0, 1, 2].map((k) => boxOf(lettersB).lo[k] - boxOf(lettersA).lo[k]);
      expect(dy, id).toBeCloseTo(0, 9);
      expect(cornerKeys(lettersB, (x, y, z) => [x - dx, y - dy, z - dz]), id).toEqual(cornerKeys(lettersA, (x, y, z) => [x, y, z]));
      // T left of N, seen from above.
      const pieceOf = (from: number, tris: number[][], which: "first" | "last") => {
        const piece = laid.stlPieces[which === "first" ? from : from + tris.length - 1];
        return tris.filter((_, i) => laid.stlPieces[from + i] === piece);
      };
      expect(middleOf(pieceOf(bare, lettersA, "first"), 0), id).toBeLessThan(middleOf(pieceOf(bare, lettersA, "last"), 0));
    }
  });

  it("builds a sign with text on both sides in the editor, in both poses, every colour of it a closed body", () => {
    for (const id of HANGING_SIGNS) {
      for (const pose of [undefined, "print"] as const) {
        const shape = part({ archPartModel: id, archPartSignBothSides: true, archPartPose: pose });
        const natural = archPartNaturalSize(shape);
        const sized = { ...shape, ...natural };
        const one = archPartNaturalSize(part({ archPartModel: id, archPartPose: pose }));
        if (pose === "print") {
          // Side by side: twice as deep plus the gap, as thick as one half.
          expect(natural.depth, id).toBeCloseTo(2 * one.depth + SIGN_HALVES_GAP, 6);
          expect(natural.height, id).toBeCloseTo(one.height, 6);
        } else {
          expect(natural.width, id).toBeCloseTo(2 * one.width, 6);
        }
        const build = archPartBuild(shape);
        expect(build.params.signBothSides, id).toBe(true);
        const triangles = archPartTriangles(sized, false);
        const { lo } = bounds(triangles);
        expect(lo[1], `${id} ${pose}`).toBeGreaterThan(-1e-3);
        const pieces = archPartPieces(sized);
        expect(pieces.length, `${id} ${pose}`).toBeGreaterThan(1);
        for (const piece of pieces) {
          const mesh = new manifold.Mesh({ numProp: 3, vertProperties: piece.positions, triVerts: Uint32Array.from({ length: piece.positions.length / 3 }, (_, i) => i) });
          mesh.merge();
          const solid = new manifold.Manifold(mesh);
          expect(solid.status(), `${id} ${pose} ${piece.color}`).toBe("NoError");
          expect(solid.volume(), `${id} ${pose} ${piece.color}`).toBeGreaterThan(0);
        }
      }
    }
  }, 60_000);
});
