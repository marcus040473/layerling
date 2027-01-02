import { beforeAll, describe, expect, it, vi } from "vitest";
import Module, { type ManifoldToplevel } from "manifold-3d";
import {
  articulateShapes,
  normalizeFlexiOptions,
} from "@/lib/flexiJoints";
import { targetsToManifoldSolid } from "@/lib/editorBooleans";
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
});
