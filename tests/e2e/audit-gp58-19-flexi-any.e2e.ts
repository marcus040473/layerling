import { beforeAll, describe, expect, it, vi } from "vitest";
import Module, { type ManifoldToplevel } from "manifold-3d";
import {
  articulateShapes,
  normalizeFlexiOptions,
} from "@/lib/flexiJoints";
import { groupedShape, targetsToManifoldSolid } from "@/lib/editorBooleans";
import { boundsForShapesOfVertices } from "@/lib/editorMeshCore";
import { checkLayers } from "@/lib/layerCheck";
import { printCheckOpenMeshes } from "@/lib/printCheck";
import { setLanguage } from "@/lib/i18n";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

const kernelHolder = vi.hoisted(() => ({ runtime: null as Promise<ManifoldToplevel> | null }));
vi.mock("@/lib/editorMeshCore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/editorMeshCore")>()),
  getManifoldRuntime: () => kernelHolder.runtime,
}));

let kernel: ManifoldToplevel;
beforeAll(async () => {
  setLanguage("en");
  kernelHolder.runtime = Module().then((loaded) => {
    loaded.setup();
    rememberManifoldRuntime(loaded);
    return loaded;
  });
  kernel = await kernelHolder.runtime;
});

function boxShape(id: string, width: number, height: number, depth: number, extra: Partial<WorkplaneShape> = {}): WorkplaneShape {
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
    ...extra,
  } as WorkplaneShape);
}

describe("Audit gp58-19: all-direction flexi joints (bend: any) end checks and errorJoint", () => {
  it("keeps every near-end link in one solid piece (never detaching the ring+stub) and reports tooShort with 1-based errorJoint", async () => {
    const bar = boxShape("any-bar-60", 60, 10, 16);

    // Near right end (55 mm = 5 mm from end): scales down so the stub still anchors solidly into link 2 (single piece).
    const at55 = await articulateShapes([bar], normalizeFlexiOptions({ bend: "any", positions: [55], clearance: 0.4, swing: 25 }));
    expect(at55.links).not.toBeNull();
    if (at55.links) {
      const created: Array<{ delete?: () => void }> = [];
      try {
        for (const link of at55.links) {
          const solid = targetsToManifoldSolid(kernel, [link], created as never);
          expect(solid).not.toBeNull();
          const parts = solid!.decompose();
          created.push(...parts);
          expect(parts.filter((part) => part.volume() > 0)).toHaveLength(1);
        }
      } finally {
        Array.from(new Set(created)).forEach((item) => item?.delete?.());
      }
    }

    // Too close to the right end (56.5 mm = 3.5 mm from end): previously accepted and broke link 2 into two loose pieces.
    // Must refuse with tooShort and exact 1-based errorJoint (not false tooThin, not unhighlighted).
    const rightEnd = await articulateShapes([bar], normalizeFlexiOptions({ bend: "any", positions: [20, 56.5], clearance: 0.4, swing: 25 }));
    expect(rightEnd.links).toBeNull();
    if (rightEnd.links === null) {
      expect(rightEnd.errorJoint).toBe(2);
      expect(rightEnd.error).toContain("do not fit along the body");
    }

    // Too close to the left end (2.5 mm and 3.0 mm from start): previously returned tooShort without errorJoint at 2.5 mm,
    // and at 3.0 mm let the internal ring channel punch through the front face.
    for (const pos of [2.5, 3.0]) {
      const leftEnd = await articulateShapes([bar], normalizeFlexiOptions({ bend: "any", positions: [pos, 30], clearance: 0.4, swing: 25 }));
      expect(leftEnd.links).toBeNull();
      if (leftEnd.links === null) {
        expect(leftEnd.errorJoint).toBe(1);
        expect(leftEnd.error).toContain("do not fit along the body");
      }
    }
  });

  it("produces watertight links with zero openMesh or floating findings in printCheck and checkLayers across clearances, swings, and shapes", async () => {
    // Clearances 0.2..0.6 and swings 10..35 on a box: previously every ball-bearing link had 2..9 non-manifold edges.
    for (const [clearance, swing] of [[0.2, 25], [0.4, 10], [0.4, 25], [0.4, 35], [0.6, 35]] as const) {
      const bar = boxShape(`bar-${clearance}-${swing}`, 50, 10, 16);
      const res = await articulateShapes([bar], normalizeFlexiOptions({ bend: "any", joints: 1, clearance, swing }));
      expect(res.links, `c=${clearance} sw=${swing}`).not.toBeNull();
      if (!res.links) continue;
      expect(printCheckOpenMeshes(res.links), `c=${clearance} sw=${swing}`).toEqual([]);
      const created: Array<{ delete?: () => void }> = [];
      try {
        const s0 = targetsToManifoldSolid(kernel, [res.links[0]], created as never)!;
        const s1 = targetsToManifoldSolid(kernel, [res.links[1]], created as never)!;
        expect(s0.minGap(s1, 2), `c=${clearance} sw=${swing}`).toBeGreaterThan(clearance * 0.95);
      } finally {
        Array.from(new Set(created)).forEach((item) => item?.delete?.());
      }
    }

    // Full checkLayers on a 3-joint box, a horizontal cylinder on the plate, and a capsule: no openMesh or floatsAbove.
    const cylRaw = canonicalizeShape({
      id: "horiz-cyl", name: "horiz-cyl", kind: "cylinder", color: "#3b82f6",
      x: 0, z: 0, elevation: 0, size: 60, width: 14, depth: 14, height: 60, rotation: 0, rotationZ: 90, locked: false, hidden: false,
    } as WorkplaneShape);
    const cyl = canonicalizeShape({ ...cylRaw, elevation: -boundsForShapesOfVertices([cylRaw]).minY });
    const capsule = canonicalizeShape({
      id: "cap", name: "cap", kind: "slot", color: "#3b82f6",
      x: 0, z: 0, elevation: 0, size: 70, width: 70, depth: 16, height: 10, rotation: 0, locked: false, hidden: false,
    } as WorkplaneShape);

    for (const [label, shape, joints] of [
      ["box-3", boxShape("box-3", 90, 10, 16), 3],
      ["horiz-cyl", cyl, 2],
      ["capsule", capsule, 2],
    ] as const) {
      const res = await articulateShapes([shape], normalizeFlexiOptions({ bend: "any", joints, clearance: 0.4, swing: 25 }));
      expect(res.links, label).not.toBeNull();
      if (!res.links) continue;
      const bundle = canonicalizeShape({ ...groupedShape(res.links)!, groupOperation: "bundle" });
      const layers = await checkLayers([bundle], { layerHeight: 0.2, lineWidth: 0.4, nozzleDiameter: 0.4 });
      expect(layers.findings.filter((f) => f.kind === "openMesh"), `${label} openMesh`).toEqual([]);
      expect(layers.findings.filter((f) => f.kind === "floatsAbove"), `${label} floatsAbove`).toEqual([]);
      for (const link of res.links) {
        expect(boundsForShapesOfVertices([link]).minY, `${label} ${link.name} on plate`).toBeCloseTo(0, 3);
      }
    }
  });
});
