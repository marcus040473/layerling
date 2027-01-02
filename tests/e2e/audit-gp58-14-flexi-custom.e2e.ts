import { beforeAll, describe, expect, it, vi } from "vitest";
import Module from "manifold-3d";
import {
  articulateShapes,
  articulateSolid,
  buildFlexiPreview,
  flexiExtentFromBounds,
  normalizeFlexiOptions,
} from "@/lib/flexiJoints";
import { boundsForShapesOfVertices } from "@/lib/editorMeshCore";
import { targetsToManifoldSolid } from "@/lib/editorBooleans";
import { setLanguage } from "@/lib/i18n";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

const kernelHolder = vi.hoisted(() => ({ runtime: null as Promise<any> | null }));
vi.mock("@/lib/editorMeshCore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/editorMeshCore")>()),
  getManifoldRuntime: () => kernelHolder.runtime,
}));

let kernel: any;
beforeAll(async () => {
  setLanguage("en");
  kernelHolder.runtime = Module().then((loaded: any) => {
    loaded.setup();
    rememberManifoldRuntime(loaded);
    return loaded;
  });
  kernel = await kernelHolder.runtime;
});

function boxShape(id: string, width: number, height: number, depth: number): WorkplaneShape {
  return canonicalizeShape({
    id,
    name: id,
    kind: "box",
    color: "#3b82f6",
    x: 0,
    z: 0,
    elevation: 0,
    size: Math.max(width, depth),
    width,
    depth,
    height,
    rotation: 0,
    locked: false,
    hidden: false,
  } as WorkplaneShape);
}

describe("audit gp58-14: near-edge flexi error reporting and cylinderWrap preview alignment", () => {
  it("reports tooShort with the offending 1-based errorJoint (not false tooThin) when a joint lies near either end", async () => {
    const bar = boxShape("wide-bar", 120, 8, 20);

    // Side bend near start and near end: 20 mm is plenty wide, so it must NOT claim "only 20 mm wide".
    const sideStart = await articulateShapes([bar], normalizeFlexiOptions({ bend: "side", positions: [2, 60] }));
    expect(sideStart.links).toBeNull();
    if (sideStart.links === null) {
      expect(sideStart.errorJoint).toBe(1);
      expect(sideStart.error).not.toContain("20 mm wide");
      expect(sideStart.error).toContain("do not fit along the body");
    }

    const sideEnd = await articulateShapes([bar], normalizeFlexiOptions({ bend: "side", positions: [60, 118] }));
    expect(sideEnd.links).toBeNull();
    if (sideEnd.links === null) {
      expect(sideEnd.errorJoint).toBe(2);
      expect(sideEnd.error).not.toContain("20 mm wide");
      expect(sideEnd.error).toContain("do not fit along the body");
    }

    // Fold bend near start and near end: must identify the exact 1-based errorJoint so the mark turns red.
    const foldStart = await articulateShapes([bar], normalizeFlexiOptions({ bend: "fold", positions: [2, 60] }));
    expect(foldStart.links).toBeNull();
    if (foldStart.links === null) {
      expect(foldStart.errorJoint).toBe(1);
      expect(foldStart.error).toContain("do not fit along the body");
    }

    const foldEnd = await articulateShapes([bar], normalizeFlexiOptions({ bend: "fold", positions: [60, 118] }));
    expect(foldEnd.links).toBeNull();
    if (foldEnd.links === null) {
      expect(foldEnd.errorJoint).toBe(2);
      expect(foldEnd.error).toContain("do not fit along the body");
    }

    // Outside the 1 mm end guard: must also identify the exact offending custom joint.
    const outsideStart = await articulateShapes([bar], normalizeFlexiOptions({ bend: "side", positions: [0.5, 60] }));
    expect(outsideStart.links).toBeNull();
    if (outsideStart.links === null) {
      expect(outsideStart.errorJoint).toBe(1);
    }

    const outsideEnd = await articulateShapes([bar], normalizeFlexiOptions({ bend: "side", positions: [60, 150] }));
    expect(outsideEnd.links).toBeNull();
    if (outsideEnd.links === null) {
      expect(outsideEnd.errorJoint).toBe(2);
    }
  });

  it("matches cylinderWrap preview cut marks to actual articulateSolid cuts within 0.01 mm", () => {
    const arcPositions = [
      // Closed box covering x in [-40..40], y in [0..8], z in [30..50] inside a 100x100 cylinderWrap frame
      -40, 0, 30, 40, 0, 30, 40, 0, 50,   -40, 0, 30, 40, 0, 50, -40, 0, 50,
      -40, 8, 30, 40, 8, 50, 40, 8, 30,   -40, 8, 30, -40, 8, 50, 40, 8, 50,
      -40, 0, 30, -40, 8, 30, 40, 8, 30,  -40, 0, 30, 40, 8, 30, 40, 0, 30,
      -40, 0, 50, 40, 8, 50, -40, 8, 50,  -40, 0, 50, 40, 0, 50, 40, 8, 50,
      -40, 0, 30, -40, 0, 50, -40, 8, 50, -40, 0, 30, -40, 8, 50, -40, 8, 30,
      40, 0, 30, 40, 8, 50, 40, 0, 50,    40, 0, 30, 40, 8, 30, 40, 8, 50,
    ];
    const wrapped = canonicalizeShape({
      id: "cw-bar",
      name: "WrappedBar",
      kind: "mesh",
      color: "#3b82f6",
      x: 0,
      z: 0,
      elevation: 0,
      size: 100,
      width: 100,
      depth: 100,
      height: 8,
      rotation: 0,
      locked: false,
      hidden: false,
      cylinderWrap: { diameter: 100 },
      importedMesh: { positions: arcPositions, baseWidth: 100, baseHeight: 8, baseDepth: 100 },
    } as WorkplaneShape);

    const created: Array<{ delete?: () => void }> = [];
    try {
      const solid = targetsToManifoldSolid(kernel, [wrapped], created as never);
      expect(solid).not.toBeNull();
      const extent = flexiExtentFromBounds(boundsForShapesOfVertices([wrapped]));
      const preview = buildFlexiPreview(extent, {
        axis: "x",
        placement: "custom",
        joints: 2,
        start: 20,
        end: 20,
        positions: [25, 55],
      });
      const built = articulateSolid(kernel, solid!, normalizeFlexiOptions({ axis: "x", bend: "side", positions: [25, 55] }));
      if ("error" in built) throw new Error(JSON.stringify(built.error));
      created.push(...built.links);
      expect(preview!.jointMarks).toHaveLength(2);
      expect(built.plans).toHaveLength(2);
      preview!.jointMarks.forEach((mark, i) => {
        expect(Math.abs(mark.position - built.plans[i].u)).toBeLessThanOrEqual(0.01);
      });
    } finally {
      Array.from(new Set(created)).forEach((x) => x?.delete?.());
    }
  });
});
