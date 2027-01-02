import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { SKETCH_CAD_DEFLECTION } from "@/lib/cadModifierRuntime";
import { hasOverFineCadMesh, OVER_FINE_LINEAR_DEFLECTION, relievedCadDeflection } from "@/lib/cadMeshRelief";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { mcpShapeSummary } from "@/lib/editorMcpSummary";
import { cloneAsGroupChild, restoreGroupedChildren } from "@/lib/editorBooleans";
import { exportLylProject, importLylProject } from "@/lib/lylProject";
import { DENSE_SKETCH_ANGULAR_DEFLECTION, DENSE_SKETCH_CURVES, normalizeSketchSmoothness, SKETCH_SMOOTHNESS, sketchSmoothCadDeflection } from "@/lib/sketchCadDeflection";
import { offersLoftSmoothness, offersSmoothLoft, rebuildSketchLoft } from "@/lib/sketchLoft";
import { canonicalizeShape, workplaneShapesEqual } from "@/lib/workplaneShapes";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { SketchProfile, SketchSegment, WorkplaneShape } from "@/types/layerling";

const built = vi.hoisted(() => ({ smoothness: undefined as string | undefined, heights: [] as number[] }));

vi.mock("@/lib/editorSketchCad", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/editorSketchCad")>();
  return {
    ...actual,
    cadShapeFromSketchLoft: async (sections: Array<{ place: { x: number; z: number; y: number } }>, _smooth?: boolean, _signal?: AbortSignal, smoothness?: string) => {
      built.smoothness = smoothness;
      built.heights = sections.map(({ place }) => place.y);
      const [low, high] = [Math.min(...built.heights), Math.max(...built.heights)];
      return { id: "body", name: "body", kind: "mesh", color: "#888888", x: sections[0].place.x, z: sections[0].place.z, elevation: low, size: 10, width: 10, depth: 10, height: high - low, rotation: 0, cadBrep: "BREP" };
    },
  };
});

const segments = (count: number): SketchSegment[] =>
  Array.from({ length: count }, (_, index) => ({ id: `s${index}`, startId: `p${index}`, endId: `p${index + 1}`, kind: "bezier" }));

const square: SketchProfile = {
  points: [[0, 0], [10, 0], [10, 10], [0, 10]].map(([x, z], index) => ({ id: `p${index}`, x, z })),
  segments: [0, 1, 2, 3].map((index) => ({ id: `s${index}`, kind: "line" as const, startId: `p${index}`, endId: `p${(index + 1) % 4}` })),
};

function sketchBody(id: string, extra: Partial<WorkplaneShape> = {}): WorkplaneShape {
  return {
    id,
    name: id,
    kind: "mesh",
    color: "#3d8fb5",
    x: 0,
    z: 0,
    elevation: 0,
    size: 10,
    width: 10,
    depth: 10,
    height: 10,
    rotation: 0,
    locked: false,
    hidden: false,
    cadBrep: "BREP",
    sketchProfile: square,
    sketchOperation: "extrude",
    ...extra,
  } as WorkplaneShape;
}

/** Discussion #3380: Smoothness on exact extruded/swept sketch bodies and sketch lofts. */
describe("smoothness on extruded, swept and lofted sketch bodies", () => {
  it("keeps standard unchanged (including dense sketches) and steps finer for fine and extraFine", () => {
    const simple = { segments: segments(8) };
    expect(sketchSmoothCadDeflection(simple, undefined)).toEqual(SKETCH_CAD_DEFLECTION);
    const dense = { segments: segments(DENSE_SKETCH_CURVES + 50) };
    expect(sketchSmoothCadDeflection(dense, undefined)).toEqual({ linear: SKETCH_CAD_DEFLECTION.linear, angular: DENSE_SKETCH_ANGULAR_DEFLECTION });

    const fine = sketchSmoothCadDeflection(simple, "fine");
    const extraFine = sketchSmoothCadDeflection(simple, "extraFine");
    expect(fine).toEqual({ linear: 0.02, angular: 0.08 });
    expect(extraFine).toEqual({ linear: 0.01, angular: 0.04 });
    expect(sketchSmoothCadDeflection(dense, "fine")).toEqual({ linear: 0.02, angular: 0.08 });
    expect(sketchSmoothCadDeflection(dense, "extraFine")).toEqual({ linear: 0.01, angular: 0.04 });

    for (const deflection of Object.values(SKETCH_SMOOTHNESS)) {
      expect(deflection.linear).toBeGreaterThanOrEqual(OVER_FINE_LINEAR_DEFLECTION);
    }
  });

  it("normalizes and compares sketchSmoothness only for supported body kinds", () => {
    expect(normalizeSketchSmoothness("fine")).toBe("fine");
    expect(normalizeSketchSmoothness("extraFine")).toBe("extraFine");
    expect(normalizeSketchSmoothness("standard")).toBeUndefined();
    expect(normalizeSketchSmoothness("ultra")).toBeUndefined();

    const extruded = canonicalizeShape(sketchBody("e1", { sketchSmoothness: "fine" }));
    expect(extruded.sketchSmoothness).toBe("fine");
    const swept = canonicalizeShape(sketchBody("s1", { sketchOperation: "sweep", sketchSmoothness: "extraFine" }));
    expect(swept.sketchSmoothness).toBe("extraFine");
    const loft = canonicalizeShape({
      ...sketchBody("l1", { sketchProfile: undefined, sketchOperation: undefined, groupOperation: "loft", groupedShapes: [sketchBody("a"), sketchBody("b", { elevation: 20 })], sketchSmoothness: "extraFine" }),
    } as WorkplaneShape);
    expect(loft.sketchSmoothness).toBe("extraFine");

    // Stripped on plain box, revolve, or invalid value.
    const box = canonicalizeShape({ ...sketchBody("b1"), kind: "box", sketchProfile: undefined, sketchOperation: undefined, sketchSmoothness: "fine" } as WorkplaneShape);
    expect(box.sketchSmoothness).toBeUndefined();
    const revolve = canonicalizeShape(sketchBody("r1", { sketchOperation: "revolve", sketchSmoothness: "fine" }));
    expect(revolve.sketchSmoothness).toBeUndefined();
    const invalid = canonicalizeShape(sketchBody("i1", { sketchSmoothness: "ultra" as never }));
    expect(invalid.sketchSmoothness).toBeUndefined();

    // workplaneShapesEqual distinguishes smoothness levels.
    const extrudedStd = canonicalizeShape(sketchBody("e1"));
    expect(workplaneShapesEqual(extruded, extrudedStd)).toBe(false);
  });

  it("offers smoothness on exact lofts from 2 sketches on (unlike smooth walls which start at 3)", () => {
    const loft = (count: number, withBrep: boolean) => canonicalizeShape({
      ...sketchBody("loft", { sketchProfile: undefined, sketchOperation: undefined, cadBrep: withBrep ? "BREP" : undefined }),
      groupOperation: "loft",
      groupedShapes: Array.from({ length: count }, (_, index) => sketchBody(`p${index}`, { elevation: index * 10 })),
    } as WorkplaneShape);
    expect(offersSmoothLoft(loft(2, true))).toBe(false);
    expect(offersLoftSmoothness(loft(2, true))).toBe(true);
    expect(offersLoftSmoothness(loft(3, true))).toBe(true);
    expect(offersLoftSmoothness(loft(2, false))).toBe(false);
  });

  it("is never lightened as over-fine on open and keeps its deflection floor in cadMeshRelief", () => {
    const extrudeFine = canonicalizeShape(sketchBody("e", {
      sketchSmoothness: "extraFine",
      cadMeshDeflection: SKETCH_SMOOTHNESS.extraFine,
      importedMesh: { positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], baseWidth: 1, baseDepth: 1, baseHeight: 1, triangleCount: 1, sourceFormat: "json" },
    }));
    expect(hasOverFineCadMesh(extrudeFine)).toBe(false);
    expect(relievedCadDeflection(extrudeFine)).toEqual(SKETCH_SMOOTHNESS.extraFine);

    const loftFine = canonicalizeShape({
      ...sketchBody("l", { sketchProfile: undefined, sketchOperation: undefined, cadMeshDeflection: SKETCH_SMOOTHNESS.fine }),
      groupOperation: "loft",
      sketchSmoothness: "fine",
      groupedShapes: [sketchBody("a"), sketchBody("b", { elevation: 20 })],
    } as WorkplaneShape);
    expect(relievedCadDeflection(loftFine)).toEqual(SKETCH_SMOOTHNESS.fine);
  });

  it("survives saving and loading a .lyl project for extrude, sweep and loft", async () => {
    const extruded = canonicalizeShape(sketchBody("e1", { sketchSmoothness: "fine" }));
    const swept = canonicalizeShape(sketchBody("s1", { sketchOperation: "sweep", sketchSmoothness: "extraFine" }));
    const loft = canonicalizeShape({
      ...sketchBody("l1", { sketchProfile: undefined, sketchOperation: undefined }),
      groupOperation: "loft",
      sketchSmoothness: "extraFine",
      groupedBaseWidth: 10,
      groupedBaseDepth: 10,
      groupedBaseHeight: 30,
      groupedShapes: [sketchBody("a"), sketchBody("b", { elevation: 20 })],
    } as WorkplaneShape);
    const saved = await exportLylProject({
      projectId: "p3380",
      projectName: "Smoothness",
      createdAt: 1,
      modifiedAt: 2,
      shapes: [extruded, swept, loft],
      history: [editorHistoryEntry([extruded, swept, loft], [])],
      historyIndex: 0,
      assets: [],
      workspace: DEFAULT_WORKPLANE_WORKSPACE,
      snapGrid: DEFAULT_SNAP_GRID,
      placementElevation: 0,
    });
    const loaded = await importLylProject(saved);
    expect(loaded.shapes.map((shape) => shape.sketchSmoothness)).toEqual(["fine", "extraFine", "extraFine"]);
  });

  it("preserves sketchSmoothness when rebuilding a tilted (laid-down) loft", async () => {
    const ribs = [sketchBody("a", { elevation: 0, height: 2 }), sketchBody("b", { elevation: 58, height: 2 })].map((part) => canonicalizeShape(part));
    const loft = canonicalizeShape({
      ...sketchBody("loft", { elevation: 12, height: 60, x: 7, z: -5, sketchProfile: undefined, sketchOperation: undefined }),
      groupOperation: "loft",
      sketchSmoothness: "extraFine",
      rotationX: 90,
      rotation: 20,
      groupedBaseWidth: 10,
      groupedBaseDepth: 10,
      groupedBaseHeight: 60,
      groupedShapes: ribs.map((part) => cloneAsGroupChild(part, 0, 0, 0)),
    } as WorkplaneShape);
    const rebuilt = await rebuildSketchLoft(loft, restoreGroupedChildren(loft));
    expect(rebuilt.failureNotice).toBeUndefined();
    expect(built.smoothness).toBe("extraFine");
    expect(rebuilt.group?.sketchSmoothness).toBe("extraFine");
  });

  it("reports sketchSmoothness in MCP summaries only when finer than standard", () => {
    const fine = canonicalizeShape(sketchBody("e1", { sketchSmoothness: "fine" }));
    const standard = canonicalizeShape(sketchBody("e2"));
    expect(mcpShapeSummary(fine).sketchSmoothness).toBe("fine");
    expect(mcpShapeSummary(standard).sketchSmoothness).toBeUndefined();
  });

  it("rejects invalid sketchSmoothness and unsupported bodies in MCP before changing the scene", () => {
    const editorSource = readFileSync(resolve(process.cwd(), "apps/web/src/components/LayerlingEditor.tsx"), "utf8");
    const updateStart = editorSource.indexOf('if (command.action === "update_object")');
    const updateEnd = editorSource.indexOf('if (command.action === "delete_objects")', updateStart);
    const updateBlock = editorSource.slice(updateStart, updateEnd);
    const mainCommit = updateBlock.indexOf("commitShapes(\n          committedNextShapes,");
    const badValueThrow = updateBlock.indexOf('throw new Error("sketchSmoothness must be standard, fine or extraFine")');
    const wrongBodyThrow = updateBlock.indexOf("sketchSmoothness is for an exact extruded or swept sketch body or a sketch loft");
    expect(mainCommit).toBeGreaterThan(0);
    expect(badValueThrow).toBeGreaterThan(0);
    expect(wrongBodyThrow).toBeGreaterThan(0);
    expect(badValueThrow).toBeLessThan(mainCommit);
    expect(wrongBodyThrow).toBeLessThan(mainCommit);

    const loftStart = editorSource.indexOf('if (command.action === "loft_sketches")');
    const loftEnd = editorSource.indexOf('if (command.action === "ungroup_objects")', loftStart);
    const loftBlock = editorSource.slice(loftStart, loftEnd);
    const loftBuild = loftBlock.indexOf("loftSketches(");
    const badLoftSmoothness = loftBlock.indexOf('throw new Error("smoothness must be standard, fine or extraFine")');
    expect(badLoftSmoothness).toBeGreaterThan(0);
    expect(badLoftSmoothness).toBeLessThan(loftBuild);
  });
});
