import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { OcctKernel } from "occt-wasm";
import { buildStrokedSketchSolid, hasCrackedOffsetMesh } from "@/lib/cadSketchStroke";
import type { SketchProfile, SketchStroke } from "@/types/layerling";

/*
 * Audit gp57-58: multi-island stroked sketches (e.g. a 49-outline cookie cutter) regressed from
 * v2.0.0 because `otherInsidesReached` ran O(N²) 3D `common` calls on disjoint drawn prisms,
 * rebuilt `delta=0` prisms already built as `inner`/`outer`, cut every neighbour one by one, and
 * fused pieces in a sequential O(N²) fold. Disjoint drawn boxes now skip `common`, `delta=0`
 * prisms are reused, non-crossing overlapping components fuse clean outers in a spatial tree and
 * batch-cut all openings once, and strictly disjoint components combine via `makeCompound`.
 */

function gridOfSquares(n: number, side = 8, step = 10.5): SketchProfile {
  const points: SketchProfile["points"] = [];
  const segments: SketchProfile["segments"] = [];
  let count = 0;
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      const x0 = c * step;
      const z0 = r * step;
      const coords = [[x0, z0], [x0 + side, z0], [x0 + side, z0 + side], [x0, z0 + side]];
      coords.forEach(([x, z], i) => points.push({ id: `i${count}p${i}`, x, z, mode: "corner" }));
      for (let i = 0; i < 4; i += 1) {
        segments.push({ id: `i${count}s${i}`, startId: `i${count}p${i}`, endId: `i${count}p${(i + 1) % 4}`, kind: "line" });
      }
      count += 1;
    }
  }
  return { points, segments };
}

describe("Audit gp57-58: multi-island stroked sketch avoids O(N^2) common/cut/fuse work", () => {
  let cad: OcctKernel;

  beforeAll(async () => {
    const wasm = join(dirname(fileURLToPath(import.meta.resolve("occt-wasm"))), "occt-wasm.wasm");
    cad = await OcctKernel.init({ wasm });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reuses delta=0 inner prisms and avoids 3D common/per-neighbour cut loops on close disjoint islands", () => {
    const profile = gridOfSquares(4); // 16 islands, 2.5 mm gap < 5.2 mm rim width
    const stroke: SketchStroke = { width: 5.2, align: "outside", join: "round", cap: "flat" };
    const mark = cad.checkpoint();
    const commonSpy = vi.spyOn(cad, "common");
    const extrudeSpy = vi.spyOn(cad, "extrude");
    const cutSpy = vi.spyOn(cad, "cut");
    try {
      const solid = buildStrokedSketchSolid(cad, profile, stroke, 2);
      expect(solid).not.toBeNull();
      expect(cad.isValid(solid!)).toBe(true);
      expect(cad.getSubShapes(solid!, "solid")).toHaveLength(1);
      expect(hasCrackedOffsetMesh(cad, solid!, profile)).toBe(false);
      // Previously called cad.common ~120+ times, cad.cut ~80+ times, and cad.extrude 48 times (3 per island).
      expect(commonSpy).not.toHaveBeenCalled();
      expect(extrudeSpy).toHaveBeenCalledTimes(32);
      expect(cutSpy).not.toHaveBeenCalled();
      // Exact area: outer rounded bounding square minus 12 perimeter scallops between adjacent rounded corners
      // (radius w = 5.2, gap g = 2.5) and minus 16 * 8^2 openings.
      const span = 3 * 10.5 + 8;
      const w = 5.2;
      const halfGap = 2.5 / 2;
      const scallop = w * (2 * halfGap) - (w * w * Math.asin(halfGap / w) + halfGap * Math.sqrt(w * w - halfGap * halfGap));
      const expectedArea = (span + 2 * w) ** 2 - (4 - Math.PI) * w * w - 12 * scallop - 16 * 64;
      expect(cad.getVolume(solid!) / 2).toBeCloseTo(expectedArea, 2);
    } finally {
      cad.releaseSince(mark);
    }
  });

  it("combines strictly disjoint stroked islands without calling cad.fuse", () => {
    const profile = gridOfSquares(4); // 16 islands, 2.5 mm gap > 1.2 mm wall width (strictly disjoint)
    const stroke: SketchStroke = { width: 1.2, align: "outside", join: "round", cap: "flat" };
    const mark = cad.checkpoint();
    const fuseSpy = vi.spyOn(cad, "fuse");
    const commonSpy = vi.spyOn(cad, "common");
    try {
      const solid = buildStrokedSketchSolid(cad, profile, stroke, 15);
      expect(solid).not.toBeNull();
      expect(cad.isValid(solid!)).toBe(true);
      expect(cad.getSubShapes(solid!, "solid")).toHaveLength(16);
      expect(fuseSpy).not.toHaveBeenCalled();
      expect(commonSpy).not.toHaveBeenCalled();
      const expectedVolume = 16 * 15 * (4 * 8 * 1.2 + Math.PI * 1.2 * 1.2);
      expect(cad.getVolume(solid!)).toBeCloseTo(expectedVolume, 2);
    } finally {
      cad.releaseSince(mark);
    }
  });

  // Only a line standing outside the outline can reach a neighbour's opening: a centred one starts half its width further in.
  it("is no result where the one big cut lost an opening", () => {
    const profile = gridOfSquares(3);
    const stroke: SketchStroke = { width: 5.2, align: "outside", join: "round", cap: "flat" };
    const batch = cad.booleanOp.bind(cad);
    const mark = cad.checkpoint();
    try {
      expect(buildStrokedSketchSolid(cad, profile, stroke, 2)).not.toBeNull();
      const spy = vi.spyOn(cad, "booleanOp").mockImplementation((op, objects, tools, ...rest) => batch(op, objects, tools.slice(1), ...rest));
      expect(buildStrokedSketchSolid(cad, profile, stroke, 2)).toBeNull();
      expect(spy).toHaveBeenCalled();
    } finally {
      cad.releaseSince(mark);
    }
  });
});
