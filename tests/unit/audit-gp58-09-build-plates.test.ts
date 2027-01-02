import { describe, expect, it } from "vitest";
import { createPlateObstacleIndex, MAX_BUILD_PLATES, packOntoPlates, PLATE_PACK_MARGIN } from "@/lib/buildPlates";
import type { BedFootprint } from "@/lib/printBed";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";

function seededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function bruteForcePast(
  held: readonly BedFootprint[],
  left: number,
  back: number,
  width: number,
  depth: number,
  margin: number,
): number {
  let past = -Infinity;
  for (const f of held) {
    if (left < f.maxX + margin - 1e-6 && left + width > f.minX - margin + 1e-6
      && back < f.maxZ + margin - 1e-6 && back + depth > f.minZ - margin + 1e-6) {
      past = Math.max(past, f.maxX + margin);
    }
  }
  return past;
}

function boxShape(id: string, x: number, z: number, width = 30, depth = 30, extra: Partial<WorkplaneShape> = {}): WorkplaneShape {
  return {
    id,
    kind: "box",
    name: id,
    x,
    z,
    width,
    depth,
    height: 10,
    rotation: 0,
    color: "#3b82f6",
    ...extra,
  };
}

describe("audit gp58-09: buildPlates obstacle index & loose-hole sweep", () => {
  it("matches brute-force obstacle collision exactly across random placements and margins", () => {
    const rand = seededRandom(58094);
    const pMinX = -125;
    const pMinZ = -125;
    const usableW = 250;
    const usableD = 250;
    const held: BedFootprint[] = [];
    for (let i = 0; i < 120; i += 1) {
      const cx = -300 + rand() * 600;
      const cz = -300 + rand() * 600;
      const w = 2 + rand() * 25;
      const d = 2 + rand() * 25;
      held.push({ minX: cx, maxX: cx + w, minZ: cz, maxZ: cz + d });
    }

    for (const margin of [0, PLATE_PACK_MARGIN, 10]) {
      const index = createPlateObstacleIndex(held, pMinX, pMinZ, usableW, usableD, margin);
      for (let q = 0; q < 400; q += 1) {
        const w = 5 + rand() * 35;
        const d = 5 + rand() * 35;
        const left = pMinX + rand() * (usableW - w);
        const back = pMinZ + rand() * (usableD - d);
        expect(index(left, back, w, d)).toBe(bruteForcePast(held, left, back, w, d, margin));
      }
    }
  });

  it("stays strictly sub-quadratic on 1,000 obstacles queried 500 times (footprint read count)", () => {
    let reads = 0;
    const held: BedFootprint[] = [];
    for (let i = 0; i < 1000; i += 1) {
      const col = i % 40;
      const row = Math.floor(i / 40);
      const base: BedFootprint = {
        minX: -120 + col * 6,
        maxX: -120 + col * 6 + 3,
        minZ: -120 + row * 9,
        maxZ: -120 + row * 9 + 3,
      };
      held.push({
        get minX() { reads += 1; return base.minX; },
        get maxX() { reads += 1; return base.maxX; },
        get minZ() { reads += 1; return base.minZ; },
        get maxZ() { reads += 1; return base.maxZ; },
      });
    }
    const index = createPlateObstacleIndex(held, -125, -125, 250, 250, 2);
    const buildReads = reads;
    reads = 0;
    for (let q = 0; q < 500; q += 1) {
      const left = -120 + (q % 20) * 11;
      const back = -120 + Math.floor(q / 20) * 9;
      index(left, back, 6, 6);
    }
    // Brute-force scans 1,000 obstacles * 500 queries = 500,000 checks (> 1,000,000 reads).
    // Grid index checks only overlapping cells (< 40,000 reads).
    expect(buildReads).toBeLessThan(20_000);
    expect(reads).toBeLessThan(40_000);
  });

  it("keeps loose holes attached to their best host (including exact-area tie breaking) and handles plate overflow", () => {
    // Two solids with identical overlap with a loose hole -> first solid in input order wins.
    const shapes: WorkplaneShape[] = [
      boxShape("solid-first", 0, 0, 20, 20),
      boxShape("solid-second", 0, 0, 20, 20),
      boxShape("hole-tie", 0, 0, 10, 10, { hole: true }),
      boxShape("locked-blocker", -80, -80, 30, 30, { locked: true }),
    ];
    const result = packOntoPlates(
      DEFAULT_WORKPLANE_WORKSPACE,
      shapes,
      new Set(shapes.map((s) => s.id)),
    );
    const byId = new Map(result.shapes.map((s) => [s.id, s]));
    const first = byId.get("solid-first")!;
    const hole = byId.get("hole-tie")!;
    expect(hole.x - 0).toBeCloseTo(first.x - 0, 5);
    expect(hole.z - 0).toBeCloseTo(first.z - 0, 5);
    expect(byId.get("locked-blocker")!.x).toBe(-80);
    expect(byId.get("locked-blocker")!.z).toBe(-80);
    expect(result.leftOver).toEqual([]);

    // Overflowing packing: 1,000 shapes (30x30) across plates + stays round-trip.
    const many = Array.from({ length: 1000 }, (_, i) => boxShape(`m-${i}`, (i % 40) * 35, Math.floor(i / 40) * 35, 30, 30));
    const packed = packOntoPlates(DEFAULT_WORKPLANE_WORKSPACE, many, new Set(many.map((s) => s.id)));
    expect(packed.plateCount).toBe(MAX_BUILD_PLATES);
    expect(packed.noRoom.length).toBeGreaterThan(0);
    expect(packed.leftOver).toEqual(packed.noRoom);
  });
});
