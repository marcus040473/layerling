import { beforeAll, describe, expect, it, vi } from "vitest";
import Module from "manifold-3d";
import { articulateShapes, articulateSolid, automaticFlexiJoints, buildFlexiPreview, flexiBodyBounds, normalizeFlexiOptions } from "@/lib/flexiJoints";
import { targetsHaveCutters, targetsToManifoldSolid } from "@/lib/editorBooleans";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import type { WorkplaneShape } from "@/types/layerling";

const kernelHolder = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/editorMeshCore")>()),
  getManifoldRuntime: () => kernelHolder.runtime,
}));
beforeAll(async () => {
  kernelHolder.runtime = Module().then((loaded) => {
    loaded.setup();
    rememberManifoldRuntime(loaded);
    return loaded;
  });
  await kernelHolder.runtime;
});

function boxShape(id: string, x: number, z: number, elevation: number, width: number, height: number, depth: number, extra: Partial<WorkplaneShape> = {}): WorkplaneShape {
  return { id, name: id, kind: "box", color: "#3b82f6", x, z, elevation, size: Math.max(width, depth), width, depth, height, rotation: 0, locked: false, hidden: false, ...extra } as WorkplaneShape;
}

type Solid = { delete?: () => void };

function dispose(values: Solid[]) {
  Array.from(new Set(values)).forEach((value) => value?.delete?.());
}

async function runtime() {
  const manifold = await Module();
  manifold.setup();
  return manifold;
}

describe("flexi joints (real Manifold kernel)", () => {
  it("cuts a flat bar into links that keep the clearance from one another and hold together", async () => {
    const kernel = await runtime();
    // 100 long along x, 8 high (the scene's y is up), 20 deep, standing on the plate.
    const bar = kernel.Manifold.cube([100, 8, 20], true).translate([0, 4, 0]);
    const result = articulateSolid(kernel, bar, normalizeFlexiOptions({ joints: 4, clearance: 0.4, swing: 30 }));
    if ("error" in result) throw new Error(JSON.stringify(result.error));
    const { links, plans } = result;
    try {
      expect(plans).toHaveLength(4);
      expect(links).toHaveLength(5);
      links.forEach((link) => expect(link.status()).toBe("NoError"));
      // Each link is one piece, and the links are in order along the bar.
      links.forEach((link) => {
        const pieces = link.decompose();
        expect(pieces).toHaveLength(1);
        dispose(pieces);
      });
      const centres = links.map((link) => {
        const box = link.boundingBox();
        return (box.min[0] + box.max[0]) / 2;
      });
      expect([...centres].sort((a, b) => a - b)).toEqual(centres);
      // No two links touch: the clearance (less a little for the faceted cones) stays between every two.
      for (let first = 0; first < links.length; first += 1) {
        for (let second = first + 1; second < links.length; second += 1) {
          expect(links[first].minGap(links[second], 2)).toBeGreaterThan(0.3);
        }
      }
      // A knuckle reaches past the cut into the next link: pulled along the axis, the links hold.
      plans.forEach((plan, index) => {
        expect(links[index].boundingBox().max[0]).toBeGreaterThan(plan.u + plan.knuckle - 0.01);
      });
      const volume = links.reduce((sum, link) => sum + link.volume(), 0);
      expect(volume).toBeLessThan(100 * 8 * 20);
      expect(volume).toBeGreaterThan(0.85 * 100 * 8 * 20);
      // Every overhang is 45 degrees or steeper, the joints print without support.
      plans.forEach((plan) => {
        expect(plan.bulge).toBeLessThanOrEqual(plan.knuckle);
        expect(plan.swing * 180 / Math.PI).toBeCloseTo(30, 5);
      });
    } finally {
      dispose([bar, ...links]);
    }
  });

  it("turns a link by the swing angle without it running into its neighbour", async () => {
    const kernel = await runtime();
    const bar = kernel.Manifold.cube([60, 8, 20], true).translate([0, 4, 0]);
    const result = articulateSolid(kernel, bar, normalizeFlexiOptions({ joints: 1, clearance: 0.4, swing: 25 }));
    if ("error" in result) throw new Error(JSON.stringify(result.error));
    const [first, second] = result.links;
    const plan = result.plans[0];
    const created: Solid[] = [bar, first, second];
    try {
      for (const degrees of [-24, -12, 12, 24]) {
        // About the knuckle's upright axis: the scene's y through the pivot. Along x the joint frame's side is -z.
        const turned = first.translate([-plan.u, 0, plan.v]).rotate([0, degrees, 0]).translate([plan.u, 0, -plan.v]);
        created.push(turned);
        const overlap = turned.intersect(second);
        created.push(overlap);
        expect(overlap.volume()).toBeLessThan(1e-3);
      }
      // Pulled apart along the axis, or lifted off its neighbour, the knuckle runs into the socket.
      for (const shift of [[-3, 0, 0], [0, 1, 0], [0, -1, 0]] as const) {
        const moved = first.translate([...shift]);
        const overlap = moved.intersect(second);
        created.push(moved, overlap);
        expect(overlap.volume()).toBeGreaterThan(0.5);
      }
    } finally {
      dispose(created);
    }
  });

  it("says which joint does not fit in a body too narrow or too flat", async () => {
    const kernel = await runtime();
    const narrow = kernel.Manifold.cube([80, 8, 5], true).translate([0, 4, 0]);
    const flat = kernel.Manifold.cube([80, 1.2, 20], true).translate([0, 0.6, 0]);
    try {
      const thin = articulateSolid(kernel, narrow, normalizeFlexiOptions({ joints: 2 }));
      expect("error" in thin && thin.error).toMatchObject({ code: "tooThin", joint: 1 });
      const low = articulateSolid(kernel, flat, normalizeFlexiOptions({ joints: 2 }));
      expect("error" in low && low.error).toMatchObject({ code: "tooFlat", joint: 1 });
    } finally {
      dispose([narrow, flat]);
    }
  });

  it("fits the joints into a body that narrows towards its ends", async () => {
    const kernel = await runtime();
    // An ellipse 80 long and 20 wide, 8 high, lying on the plate.
    const fish = kernel.Manifold.cylinder(8, 10, 10, 96).scale([4, 1, 1]).rotate([-90, 0, 0]);
    const result = articulateSolid(kernel, fish, normalizeFlexiOptions({}));
    if ("error" in result) throw new Error(JSON.stringify(result.error));
    try {
      expect(result.links.length).toBeGreaterThan(2);
      for (let first = 0; first < result.links.length; first += 1) {
        for (let second = first + 1; second < result.links.length; second += 1) {
          expect(result.links[first].minGap(result.links[second], 2)).toBeGreaterThan(0.3);
        }
      }
    } finally {
      dispose([fish, ...result.links]);
    }
  });

  it("makes as many joints as the panel suggests for bars of usual sizes", async () => {
    const kernel = await runtime();
    for (const [length, width, height] of [[90, 18, 7], [60, 12, 6], [150, 25, 10], [120, 40, 8]]) {
      const bar = kernel.Manifold.cube([length, height, width], true).translate([0, height / 2, 0]);
      const joints = automaticFlexiJoints(length, width);
      const result = articulateSolid(kernel, bar, normalizeFlexiOptions({ joints }));
      try {
        if ("error" in result) throw new Error(`${length} x ${width}: ${JSON.stringify(result.error)}`);
        expect(result.links).toHaveLength(joints + 1);
      } finally {
        dispose([bar, ...("links" in result ? result.links : [])]);
      }
    }
  });

  it("follows the depth when the body is longer that way", async () => {
    const kernel = await runtime();
    const bar = kernel.Manifold.cube([20, 8, 90], true).translate([0, 4, 0]);
    const result = articulateSolid(kernel, bar, normalizeFlexiOptions({}));
    if ("error" in result) throw new Error(JSON.stringify(result.error));
    try {
      expect(result.links.length).toBeGreaterThan(2);
      const spans = result.links.map((link) => link.boundingBox());
      spans.forEach((box) => expect(box.max[2] - box.min[2]).toBeLessThan(60));
    } finally {
      dispose([bar, ...result.links]);
    }
  });

  it("places joints at custom positions on a 120 x 20 x 8 bar for both side and fold, and keeps default results unchanged", async () => {
    const kernel = await runtime();
    const bar = kernel.Manifold.cube([120, 8, 20], true).translate([0, 4, 0]);
    const created: Solid[] = [bar];
    try {
      for (const bend of ["side", "fold"] as const) {
        // Unsorted input + joints/start/end passed alongside: positions takes precedence, sorts, and keeps every joint.
        const result = articulateSolid(kernel, bar, normalizeFlexiOptions({
          bend,
          joints: 1,
          start: 10,
          end: 10,
          clearance: 0.4,
          positions: [100, 25, 45],
        }));
        if ("error" in result) throw new Error(`${bend} failed: ${JSON.stringify(result.error)}`);
        created.push(...result.links);
        expect(result.links).toHaveLength(4);
        const cuts = bend === "fold" ? result.folds.map((f) => f.u) : result.plans.map((p) => p.u);
        expect(cuts).toEqual([-35, -15, 40]);
        // Each link spans from the cut before it to the cut after it (outer edges at -60 and +60; knuckles reach slightly across cuts).
        const boxes = result.links.map((link) => link.boundingBox());
        expect(boxes[0].min[0]).toBeCloseTo(-60, 4);
        expect(boxes[3].max[0]).toBeCloseTo(60, 4);
        // Expected nominal link lengths: 25, 20, 55, 20 (link 2 is clearly longest, links 1 and 3 shorter).
        const lengths = boxes.map((b) => b.max[0] - b.min[0]);
        expect(lengths[2]).toBeGreaterThan(lengths[0] + 15);
        expect(lengths[2]).toBeGreaterThan(lengths[1] + 20);
        expect(lengths[2]).toBeGreaterThan(lengths[3] + 20);
        // No two links touch.
        for (let first = 0; first < result.links.length; first += 1) {
          for (let second = first + 1; second < result.links.length; second += 1) {
            expect(result.links[first].minGap(result.links[second], 2)).toBeGreaterThan(0.25);
          }
        }
        // Without positions, results are unchanged (even spacing with joints: 3 => cuts at -30, 0, 30).
        const plain = articulateSolid(kernel, bar, normalizeFlexiOptions({ bend, joints: 3, clearance: 0.4 }));
        if ("error" in plain) throw new Error(`${bend} plain failed: ${JSON.stringify(plain.error)}`);
        created.push(...plain.links);
        expect(plain.links).toHaveLength(4);
        const plainCuts = bend === "fold" ? plain.folds.map((f) => f.u) : plain.plans.map((p) => p.u);
        expect(plainCuts).toEqual([-30, 0, 30]);
      }

      // Two joints too close fail with the right 1-based joint number and are never silently dropped.
      const tooCloseSide = articulateSolid(kernel, bar, normalizeFlexiOptions({ bend: "side", positions: [25, 30, 100] }));
      expect("error" in tooCloseSide && tooCloseSide.error).toMatchObject({ code: "tooClose", joint: 2 });

      const tooCloseFold = articulateSolid(kernel, bar, normalizeFlexiOptions({ bend: "fold", positions: [25, 30, 100] }));
      expect("error" in tooCloseFold && tooCloseFold.error).toMatchObject({ code: "tooClose", joint: 2 });

      // Duplicate positions are never silently dropped and report tooClose on the exact 1-based joint number.
      const dupSide = articulateSolid(kernel, bar, normalizeFlexiOptions({ bend: "side", positions: [45, 45, 100] }));
      expect("error" in dupSide && dupSide.error).toMatchObject({ code: "tooClose", joint: 2 });

      const dupFold = articulateSolid(kernel, bar, normalizeFlexiOptions({ bend: "fold", positions: [45, 45, 100] }));
      expect("error" in dupFold && dupFold.error).toMatchObject({ code: "tooClose", joint: 2 });
    } finally {
      dispose(created);
    }
  });

  it("aligns preview marks with built joints when a hole cuts away the start of the body", async () => {
    const kernel = await runtime();
    // Bar 120 x 8 x 20 over x = 0..120, hole cutting away x = 0..20 -> remaining solid is x = 20..120 (length 100).
    const bar = boxShape("bar-hole-test", 60, 0, 0, 120, 8, 20);
    const hole = boxShape("hole-start-test", 10, 0, -1, 20, 10, 24, { hole: true });
    const targets = [bar, hole];
    expect(targetsHaveCutters(targets)).toBe(true);

    const cutExtent = await flexiBodyBounds(targets);
    expect(cutExtent).not.toBeNull();
    // targetsToManifoldSolid pads cutters by CUTTER_PADDING (~0.001 mm), so minX is ~20.001 and matches articulateSolid.
    expect(cutExtent!.minX).toBeCloseTo(20, 2);
    expect(cutExtent!.maxX).toBeCloseTo(120, 2);
    expect(cutExtent!.x).toBeCloseTo(100, 2);

    const created: Solid[] = [];
    try {
      const solid = targetsToManifoldSolid(kernel, targets, created as never)!;
      expect(solid).not.toBeNull();

      // 1) One by one: positions [45, 80] -> joints built at ~65 and ~100; preview marks match built cuts exactly.
      const customPreview = buildFlexiPreview(cutExtent!, { axis: "auto", placement: "custom", joints: 2, start: 20, end: 20, positions: [45, 80] });
      const customResult = articulateSolid(kernel, solid, normalizeFlexiOptions({ positions: [45, 80] }));
      if ("error" in customResult) throw new Error(JSON.stringify(customResult.error));
      created.push(...customResult.links);
      expect(customPreview!.jointMarks).toHaveLength(2);
      expect(customResult.plans).toHaveLength(2);
      customPreview!.jointMarks.forEach((mark, index) => {
        expect(mark.position).toBeCloseTo(customResult.plans[index].u, 4);
      });
      expect(customPreview!.jointMarks[0].position).toBeCloseTo(65, 2);
      expect(customPreview!.jointMarks[1].position).toBeCloseTo(100, 2);

      // 2) Evenly: 3 joints -> built at ~45, ~70, ~95; preview marks match built cuts.
      const evenPreview = buildFlexiPreview(cutExtent!, { axis: "auto", placement: "even", joints: 3, start: 20, end: 20, positions: [] });
      const evenResult = articulateSolid(kernel, solid, normalizeFlexiOptions({ joints: 3 }));
      if ("error" in evenResult) throw new Error(JSON.stringify(evenResult.error));
      created.push(...evenResult.links);
      expect(evenPreview!.jointMarks).toHaveLength(3);
      evenPreview!.jointMarks.forEach((mark, index) => {
        expect(mark.position).toBeCloseTo(evenResult.plans[index].u, 2);
      });

      // 3) First to last: 3 joints, start 20, end 20 -> built at ~40, ~70, ~100; preview marks match built cuts.
      const endsPreview = buildFlexiPreview(cutExtent!, { axis: "auto", placement: "ends", joints: 3, start: 20, end: 20, positions: [] });
      const endsResult = articulateSolid(kernel, solid, normalizeFlexiOptions({ joints: 3, start: 20, end: 20 }));
      if ("error" in endsResult) throw new Error(JSON.stringify(endsResult.error));
      created.push(...endsResult.links);
      expect(endsPreview!.jointMarks).toHaveLength(3);
      endsPreview!.jointMarks.forEach((mark, index) => {
        expect(mark.position).toBeCloseTo(endsResult.plans[index].u, 2);
      });

      // End-to-end via articulateShapes too: 3 links spanning x = 20..120.
      const shaped = await articulateShapes(targets, normalizeFlexiOptions({ positions: [45, 80] }));
      expect(shaped.links).not.toBeNull();
      expect(shaped.links).toHaveLength(3);
    } finally {
      dispose(created);
    }
  });
});
