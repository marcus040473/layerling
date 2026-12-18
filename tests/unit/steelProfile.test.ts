import manifoldModule from "manifold-3d";
import { beforeAll, describe, expect, it } from "vitest";
import type { WorkplaneShape } from "@/types/layerling";
import {
  STEEL_PROFILE_KEYS,
  STEEL_PROFILE_TYPES,
  isSteelProfileSheet,
  steelProfileArea,
  steelProfileEntrySettings,
  steelProfileLayout,
  steelProfileNaturalSize,
  steelProfileSettings,
  type SteelProfileFields,
} from "@/lib/steelProfile";
import { steelProfileTriangles } from "@/lib/steelProfileGeometry";
import { steelProfileSettingsPatch } from "@/lib/steelProfileEdit";
import { meshForShape, transformMesh } from "@/lib/editorMeshCore";
import { closedMeshVolume } from "@/lib/cadProfileExtrusion";
import { exportLylProject, importLylProject } from "@/lib/lylProject";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE, normalizeShapeCustomizations } from "@/lib/workplaneSettings";
import { makeShapeFromAsset, shapeAssetDefaultDimensions, shapeAssetLabel, toolbarShapeAssets } from "@/lib/shapeCatalog";
import { SHAPE_LIBRARY_SECTIONS } from "@/lib/shapeLibrarySections";
import { workplaneShapesEqual } from "@/lib/workplaneShapes";
import { MCP_SHAPE_SETTING_KEYS } from "@/lib/mcpShapeSettings";
import { MESSAGES_EN } from "@/lib/messages.en";
import { guideSectionForShape } from "@/lib/guideLinks";
// @ts-expect-error the tool list is a plain .mjs module
import { settingKinds } from "../../scripts/layerling-mcp-shape-settings.mjs";

// Corrugated sheets and steel sections of Discussion #2824: roofs and siding, and beams for halls, bridges and an H0 crane.

let runtime: Awaited<ReturnType<typeof manifoldModule>>;
beforeAll(async () => {
  runtime = await manifoldModule();
  runtime.setup();
});

function shape(extra: Partial<WorkplaneShape> = {}): WorkplaneShape {
  const settings = steelProfileSettings(extra as SteelProfileFields);
  const natural = steelProfileNaturalSize(settings);
  return { id: "steel-1", name: "Steel section", kind: "steelProfile", x: 0, z: 0, elevation: 0, size: natural.width, width: natural.width, depth: natural.depth, height: natural.height, rotation: 0, color: "#7d858c", ...settings, ...extra } as WorkplaneShape;
}

function solidOf(positions: Float32Array) {
  const mesh = new runtime.Mesh({ numProp: 3, vertProperties: positions, triVerts: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i) });
  mesh.merge();
  return runtime.Manifold.ofMesh(mesh);
}

function bounds(positions: Float32Array) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 1) {
    min[i % 3] = Math.min(min[i % 3], positions[i]);
    max[i % 3] = Math.max(max[i % 3], positions[i]);
  }
  return { min, max };
}

describe("the steel profiles' cross-sections", () => {
  it("start as the I-beam of the beam tile and the sinusoidal panel of the sheet tile", () => {
    expect(steelProfileSettings({})).toMatchObject({ steelType: "i", steelLength: 60, steelWidth: 2.4, steelHeight: 4, steelThickness: 0.5, steelFlange: 0.6 });
    expect(steelProfileEntrySettings("steelProfile-sheet")).toMatchObject({ steelType: "sine", steelLength: 60, steelWidth: 40, steelHeight: 1.2, steelPitch: 3 });
    // A section saved as the default does not turn the sheet tile into a beam, nor a sheet the beam tile into a sheet.
    expect(steelProfileEntrySettings("steelProfile-sheet", { steelType: "h", steelLength: 80 }).steelType).toBe("sine");
    expect(steelProfileEntrySettings("steelProfile", { steelType: "rib" }).steelType).toBe("i");
    expect(steelProfileEntrySettings("steelProfile", { steelType: "h", steelLength: 80 })).toMatchObject({ steelType: "h", steelLength: 80, steelWidth: 4 });
  });

  it("are the textbook outlines: an I's area is its flanges and web, a tube's a ring, a channel open upwards", () => {
    const beam = steelProfileLayout({ steelType: "i", steelWidth: 3, steelHeight: 5, steelThickness: 0.5, steelFlange: 0.8 });
    expect(steelProfileArea(beam)).toBeCloseTo(2 * 3 * 0.8 + 0.5 * (5 - 1.6), 9);
    expect([beam.width, beam.height]).toEqual([3, 5]);
    const tube = steelProfileLayout({ steelType: "chs", steelWidth: 4, steelHeight: 99, steelThickness: 0.5 });
    // The 48-sided ring, slightly less than the true circle's, and as high as it is wide whatever the height says.
    expect(steelProfileArea(tube)).toBeCloseTo((48 / 2) * Math.sin((2 * Math.PI) / 48) * (2 ** 2 - 1.5 ** 2), 6);
    expect(tube.height).toBeCloseTo(4, 9);
    const rhs = steelProfileLayout({ steelType: "rhs", steelWidth: 4, steelHeight: 3, steelThickness: 0.5 });
    expect(steelProfileArea(rhs)).toBeCloseTo(4 * 3 - 3 * 2, 9);
    const channel = steelProfileLayout({ steelType: "channel", steelWidth: 4, steelHeight: 2, steelThickness: 0.5, steelFlange: 0.6 });
    expect(steelProfileArea(channel)).toBeCloseTo(4 * 0.5 + 2 * 0.6 * 1.5, 9);
    const angle = steelProfileLayout({ steelType: "angle", steelWidth: 3, steelHeight: 3, steelThickness: 0.6 });
    expect(steelProfileArea(angle)).toBeCloseTo(3 * 0.6 + 0.6 * 2.4, 9);
    const tee = steelProfileLayout({ steelType: "tee", steelWidth: 3, steelHeight: 3, steelThickness: 0.5, steelFlange: 0.6 });
    expect(steelProfileArea(tee)).toBeCloseTo(3 * 0.6 + 0.5 * 2.4, 9);
    const zed = steelProfileLayout({ steelType: "zed", steelWidth: 4, steelHeight: 4, steelThickness: 0.5, steelFlange: 0.6 });
    expect(steelProfileArea(zed)).toBeCloseTo(2 * 2.25 * 0.6 + 0.5 * 2.8, 9);
  });

  it("give a sheet its height over all and about its thickness times its unrolled width in area", () => {
    for (const steelType of ["sine", "trapezoid", "rib"] as const) {
      const layout = steelProfileLayout({ steelType, steelWidth: 40, steelHeight: 1.6, steelThickness: 0.5, steelPitch: 8 });
      expect(layout.height, steelType).toBeCloseTo(1.6, 6);
      expect(layout.width).toBe(40);
      const area = steelProfileArea(layout);
      expect(area, steelType).toBeGreaterThan(40 * 0.5);
      expect(area, steelType).toBeLessThan(40 * 0.5 * 1.6);
    }
    const seam = steelProfileLayout({ steelType: "standingSeam", steelWidth: 36, steelHeight: 2, steelThickness: 0.5, steelPitch: 6 });
    // Six seams 1 mm wide (twice the sheet) standing 1.5 mm above the flat sheet.
    expect(steelProfileArea(seam)).toBeCloseTo(36 * 0.5 + 6 * 1 * 1.5, 9);
    expect(seam.height).toBe(2);
  });

  it("end a sheet of whole corrugations in a valley on both sides, so the next sheet overlaps it", () => {
    const layout = steelProfileLayout({ steelType: "sine", steelWidth: 30, steelHeight: 1.2, steelThickness: 0.5, steelPitch: 3 });
    const atEdge = (z: number) => Math.min(...layout.outline.filter((point) => Math.abs(point.z - z) < 0.3).map((point) => point.y));
    expect(atEdge(-15)).toBeCloseTo(0, 6);
    expect(atEdge(15)).toBeCloseTo(0, 6);
  });

  it("hold a thickness too large for the cross-section back and warn, and warn about thin walls", () => {
    const thick = steelProfileLayout({ steelType: "i", steelWidth: 2, steelHeight: 4, steelThickness: 5, steelFlange: 3 });
    expect(thick.warnings).toContain("thick");
    expect(thick.flange).toBeCloseTo(1.6, 9);
    expect(thick.thickness).toBeCloseTo(1.6, 9);
    expect(steelProfileLayout({ steelType: "i", steelThickness: 0.3 }).warnings).toContain("thin");
    expect(steelProfileLayout({}).warnings).toEqual([]);
    expect(steelProfileSettings({ steelLength: -4, steelPitch: 1e9, steelType: "x" as never })).toMatchObject({ steelType: "i", steelLength: 0.5, steelPitch: 500 });
  });
});

describe("the steel profiles' bodies", () => {
  it("are one closed body of the cross-section's area times the length, for every type", () => {
    for (const steelType of STEEL_PROFILE_TYPES) {
      const fields = steelProfileSettings({ steelType, steelLength: 20 });
      const positions = steelProfileTriangles(fields);
      const solid = solidOf(positions);
      expect(solid.status(), steelType).toBe("NoError");
      expect(solid.decompose(), steelType).toHaveLength(1);
      const layout = steelProfileLayout(fields);
      expect(solid.volume(), steelType).toBeCloseTo(steelProfileArea(layout) * 20, 2);
      expect(solid.genus(), steelType).toBe(steelType === "rhs" || steelType === "chs" ? 1 : 0);
      const box = bounds(positions);
      expect(box.min[0], steelType).toBeCloseTo(-10, 5);
      expect(box.max[0], steelType).toBeCloseTo(10, 5);
      expect(box.min[1], steelType).toBeCloseTo(0, 5);
      expect(box.max[1], steelType).toBeCloseTo(layout.height, 5);
      expect(box.max[2] - box.min[2], steelType).toBeCloseTo(layout.width, 5);
      expect(isSteelProfileSheet(steelType)).toBe(["sine", "trapezoid", "rib", "standingSeam"].includes(steelType));
    }
  });

  it("stays a closed body for a wide sheet of fine corrugations, with a bounded number of triangles", () => {
    const positions = steelProfileTriangles({ steelType: "sine", steelLength: 100, steelWidth: 1000, steelHeight: 1, steelThickness: 0.4, steelPitch: 0.5 });
    expect(positions.length / 9).toBeLessThan(70000);
    expect(solidOf(positions).status()).toBe("NoError");
  });

  it("is the mesh the editor's tools take, with a volume, and is stretched by a box drawn larger", () => {
    const mesh = meshForShape(shape());
    expect(closedMeshVolume(mesh.vertices, mesh.faces)).toBeCloseTo(steelProfileArea(steelProfileLayout({})) * 60, 3);
    const stretched = bounds(steelProfileTriangles({ ...steelProfileSettings({}), width: 120, depth: 4.8, height: 4 }));
    expect(stretched.max[0] - stretched.min[0]).toBeCloseTo(120, 5);
    expect(stretched.max[2] - stretched.min[2]).toBeCloseTo(4.8, 5);
  });
});

describe("the steel profiles in the editor", () => {
  it("have two tiles among the building parts: a beam and a corrugated sheet", () => {
    const beamAsset = toolbarShapeAssets.find((entry) => entry.id === "steelProfile")!;
    const sheetAsset = toolbarShapeAssets.find((entry) => entry.id === "steelProfile-sheet")!;
    expect(beamAsset).toMatchObject({ kind: "steelProfile" });
    expect(sheetAsset).toMatchObject({ kind: "steelProfile" });
    expect(SHAPE_LIBRARY_SECTIONS.find((section) => section.id === "architecture")!.shapes).toEqual(expect.arrayContaining(["steelProfile", "steelProfile-sheet"]));
    expect(shapeAssetDefaultDimensions("steelProfile")).toEqual({ width: 60, depth: 2.4, height: 4 });
    const beam = makeShapeFromAsset(beamAsset);
    expect(beam).toMatchObject({ kind: "steelProfile", steelType: "i", width: 60, depth: 2.4, height: 4 });
    const sheet = makeShapeFromAsset(sheetAsset);
    expect(sheet).toMatchObject({ kind: "steelProfile", steelType: "sine", steelWidth: 40, width: 60, depth: 40 });
    expect(sheet.height).toBeCloseTo(1.2, 6);
    expect(shapeAssetLabel(sheetAsset)).toBe("Corrugated sheet");
    expect(MESSAGES_EN["shape.steelProfile"]).toBe("Steel section");
    expect(guideSectionForShape(beam)).toBe("steelProfile");
  });

  it("take a new type's own measures and keep the length and the foot where they were", () => {
    const before = { ...shape(), x: 10, z: 5, rotation: 90, elevation: 3 } as WorkplaneShape;
    const patch = steelProfileSettingsPatch(before, { steelType: "h" });
    expect(patch).toMatchObject({ steelType: "h", steelLength: 60, steelWidth: 4, steelHeight: 4, depth: 4, height: 4 });
    const after = { ...before, ...patch } as WorkplaneShape;
    const foot = (s: WorkplaneShape) => transformMesh({ name: "p", vertices: [[0, 0, 0]], faces: [] }, s).vertices[0];
    foot(after).forEach((value, i) => expect(value).toBeCloseTo(foot(before)[i], 6));
    // A measure given with the type is kept; a type left as it was keeps the other measures.
    expect(steelProfileSettingsPatch(before, { steelType: "h", steelHeight: 6 })).toMatchObject({ steelHeight: 6, steelWidth: 4 });
    const same = steelProfileSettingsPatch(before, { steelType: "i", steelHeight: 6 });
    expect(same).toMatchObject({ steelHeight: 6, depth: 2.4, height: 6 });
    expect(same.steelWidth).toBeUndefined();
    // A box stretched to twice the length stays twice as long when the cross-section changes.
    const long = { ...shape(), width: 120 } as WorkplaneShape;
    expect(steelProfileSettingsPatch(long, { steelHeight: 5 }).width).toBeCloseTo(120, 9);
  });

  it("are told apart, read by an AI, saved and refused with nonsense", async () => {
    expect(workplaneShapesEqual(shape(), shape())).toBe(true);
    expect(workplaneShapesEqual(shape(), shape({ steelFlange: 0.7 }))).toBe(false);
    for (const key of STEEL_PROFILE_KEYS) {
      expect(MCP_SHAPE_SETTING_KEYS).toContain(key);
      expect(settingKinds[key]).toEqual(["steelProfile"]);
    }
    expect(normalizeShapeCustomizations({ steelProfile: { steelType: "zed", steelLength: 5000, steelPitch: "x" } } as never).steelProfile).toMatchObject({ steelType: "zed", steelLength: 2000 });
    const pack = (shapes: WorkplaneShape[]) => exportLylProject({
      projectId: "p", projectName: "Steel", createdAt: 1, modifiedAt: 2, shapes,
      history: [editorHistoryEntry(shapes, [])], historyIndex: 0, assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0,
    });
    const restored = await importLylProject(await pack([shape({ steelType: "trapezoid", steelPitch: 7, steelWidth: 30 })]));
    expect(restored.shapes[0]).toMatchObject({ kind: "steelProfile", steelType: "trapezoid", steelPitch: 7, steelWidth: 30 });
    await expect(pack([shape({ steelLength: -1 })]).then(importLylProject)).rejects.toThrow(/steelLength/);
    await expect(pack([shape({ steelType: "x" as never })]).then(importLylProject)).rejects.toThrow(/steelType/);
  });
});
