import { describe, expect, it } from "vitest";
import Module, { type ManifoldToplevel } from "manifold-3d";
import { articulateSolid, normalizeFlexiOptions } from "@/lib/flexiJoints";
import type { FlexiLine } from "@/lib/flexiLines";

type Solid = { delete?: () => void };

function dispose(values: Solid[]) {
  Array.from(new Set(values)).forEach((value) => value?.delete?.());
}

async function runtime() {
  const manifold = await Module();
  manifold.setup();
  return manifold;
}

/** Butterfly lying flat on the plate (Three.js y = up, z = front), matching kernel probe `linien.mjs:butterfly`. */
function makeButterfly(kernel: ManifoldToplevel, height = 5) {
  const half: [number, number][] = [
    [0, -33], [2.5, -30], [3, -20], [8, -28], [16, -36], [26, -37], [36, -30], [41, -20], [40, -10],
    [42, -4], [46, 8], [51, 24], [50, 33], [42, 32], [26, 22], [12, 8], [4, -4], [2, 2], [0, 4],
  ];
  const pts: [number, number][] = [...half, ...half.slice(1, -1).reverse().map(([x, y]): [number, number] => [-x, y])];
  const ant = (s: number) => kernel.CrossSection.hull([
    kernel.CrossSection.circle(1.6, 24).translate([s * 1, 0]),
    kernel.CrossSection.circle(1.6, 24).translate([s * 12, 24]),
  ]);
  const base = kernel.CrossSection.ofPolygons([pts]).add(ant(1)).add(ant(-1));
  const extruded = base.extrude(height);
  // Rotate from Z-up (probe) to Layerling's Y-up (editor X = x, editor Y = -z, height = y).
  return extruded.rotate([-90, 0, 0]);
}

/** Converts probe coordinates (centered around 0) to mm from left and front edge of the butterfly. */
function butterflyLines(kernel: ManifoldToplevel, body: ReturnType<ManifoldToplevel["Manifold"]["cube"]>, raw: { p: [number, number]; q: [number, number]; size?: "thin" | "medium" | "thick"; hinges?: number[] }[]): FlexiLine[] {
  const bb = body.boundingBox();
  const minX = bb.min[0];
  const frontY = -bb.max[2];
  return raw.map((item) => ({
    from: [item.p[0] - minX, item.p[1] - frontY],
    to: [item.q[0] - minX, item.q[1] - frontY],
    size: item.size,
    hinges: item.hinges,
  }));
}

function makeBar(kernel: ManifoldToplevel, length: number, depth: number, height: number) {
  return kernel.Manifold.cube([length, height, depth], true).translate([0, height / 2, 0]);
}

describe("flexi folding hinges on user-drawn lines (Discussion #3362, real Manifold)", () => {
  it("cuts the butterfly with four lines into 5 captive links that fold -45..45 with 0.4 mm gap", async () => {
    const kernel = await runtime();
    const body = makeButterfly(kernel, 5);
    const lines = butterflyLines(kernel, body, [
      { p: [-54, 18], q: [-34, 32], size: "thin", hinges: [12] },
      { p: [-52, 4], q: [-20, 24], size: "medium" },
      { p: [-47, -28], q: [54, 24], size: "medium", hinges: [18, 38, 90] },
      { p: [4, -38], q: [46, -12], size: "medium" },
    ]);
    const result = articulateSolid(kernel, body, normalizeFlexiOptions({ bend: "fold", clearance: 0.4, swing: 45, lines }));
    if ("error" in result) throw new Error(JSON.stringify(result.error));
    const created: Solid[] = [body, ...result.links];
    try {
      expect(result.links).toHaveLength(6);
      expect(result.folds.length).toBeGreaterThanOrEqual(7);
      for (const link of result.links) {
        expect(link.status()).toBe("NoError");
      }
      // Every pair of links keeps the clearance.
      for (let i = 0; i < result.links.length; i += 1) {
        for (let j = i + 1; j < result.links.length; j += 1) {
          expect(result.links[i].minGap(result.links[j], 2)).toBeGreaterThan(0.35);
        }
      }
      // Fold the outer wing tip around line 1 (-45..45 deg) without overlap, and verify captivity.
      const bb = body.boundingBox();
      const l0 = lines[0];
      const px = bb.min[0] + l0.from[0];
      const pz = bb.max[2] - l0.from[1];
      const dx = l0.to[0] - l0.from[0];
      const dy = l0.to[1] - l0.from[1];
      const degY = (Math.atan2(dy, dx) * 180) / Math.PI - 90;
      const tip = result.links[0];
      const neighbour = result.links[1];
      for (const angle of [-45, -22.5, 22.5, 45]) {
        const turned = tip
          .translate([-px, -2.5, -pz])
          .rotate([0, -degY, 0])
          .rotate([0, 0, angle])
          .rotate([0, degY, 0])
          .translate([px, 2.5, pz]);
        const overlap = turned.intersect(neighbour);
        created.push(turned, overlap);
        expect(overlap.volume()).toBeLessThan(0.01);
      }
      // Captive: pushing along X, Y or Z runs into the neighbour.
      for (const shift of [[1.5, 0, 0], [-1.5, 0, 0], [0, 1.5, 0], [0, -1.5, 0], [0, 0, 1.5], [0, 0, -1.5]] as const) {
        const moved = tip.translate([...shift]);
        const overlap = moved.intersect(neighbour);
        created.push(moved, overlap);
        expect(overlap.volume()).toBeGreaterThan(0.05);
      }
    } finally {
      dispose(created);
    }
  });

  it("works on bars 3.5, 5, 8 and 15 mm high in thin, medium and thick sizes", async () => {
    const kernel = await runtime();
    for (const H of [3.5, 5, 8, 15]) {
      const bar = makeBar(kernel, 50, 24, H);
      for (const size of ["thin", "medium", "thick"] as const) {
        const result = articulateSolid(
          kernel,
          bar,
          normalizeFlexiOptions({ bend: "fold", clearance: 0.4, swing: 45, lines: [{ from: [21, -2], to: [29, 26], size, hinges: [14.5] }] }),
        );
        if ("error" in result) throw new Error(`H=${H} ${size}: ${JSON.stringify(result.error)}`);
        try {
          expect(result.links).toHaveLength(2);
          expect(result.links[0].minGap(result.links[1], 2)).toBeGreaterThan(0.35);
        } finally {
          dispose(result.links);
        }
      }
      dispose([bar]);
    }
  });

  it("supports skew lines and lines along either axis", async () => {
    const kernel = await runtime();
    const plate = makeBar(kernel, 50, 50, 6);
    const cases: FlexiLine[] = [
      { from: [25, -3], to: [25, 53], size: "medium" },
      { from: [-3, 25], to: [53, 25], size: "medium" },
      { from: [10, -3], to: [40, 53], size: "medium" },
    ];
    try {
      for (const line of cases) {
        const res = articulateSolid(kernel, plate, normalizeFlexiOptions({ bend: "fold", lines: [line] }));
        if ("error" in res) throw new Error(JSON.stringify(res.error));
        expect(res.links).toHaveLength(2);
        expect(res.links[0].minGap(res.links[1], 2)).toBeGreaterThan(0.35);
        dispose(res.links);
      }
    } finally {
      dispose([plate]);
    }
  });

  it("refuses all 7 invalid line cases with the failing line number", async () => {
    const kernel = await runtime();
    const bar = makeBar(kernel, 60, 30, 5);
    // 1. End inside body
    const r1 = articulateSolid(kernel, bar, normalizeFlexiOptions({ bend: "fold", lines: [{ from: [30, 10], to: [30, 34] }] }));
    expect("error" in r1 && r1.error.code === "lineInvalid" && r1.error.issue.code === "endInside" && r1.error.issue.line === 1).toBe(true);
    // 2. Misses body
    const r2 = articulateSolid(kernel, bar, normalizeFlexiOptions({ bend: "fold", lines: [{ from: [70, -4], to: [70, 34] }] }));
    expect("error" in r2 && r2.error.code === "lineInvalid" && r2.error.issue.code === "missesBody" && r2.error.issue.line === 1).toBe(true);
    // 3. Hinge footprint not wholly in body
    const r3 = articulateSolid(kernel, bar, normalizeFlexiOptions({ bend: "fold", lines: [{ from: [30, -4], to: [30, 34], size: "medium", hinges: [6] }] }));
    expect("error" in r3 && r3.error.code === "lineInvalid" && r3.error.issue.code === "hingeOutside" && r3.error.issue.line === 1).toBe(true);
    // 4. Stretch with no hinge (butterfly line crossing two wings with hinge only on left wing)
    const butterfly = makeButterfly(kernel, 5);
    const bLines = butterflyLines(kernel, butterfly, [{ p: [-47, -28], q: [54, 24], size: "medium", hinges: [18] }]);
    const r4 = articulateSolid(kernel, butterfly, normalizeFlexiOptions({ bend: "fold", lines: bLines }));
    expect("error" in r4 && r4.error.code === "lineInvalid" && r4.error.issue.code === "stretchNoHinge" && r4.error.issue.line === 1).toBe(true);
    // 5. Two lines crossing
    const r5 = articulateSolid(kernel, bar, normalizeFlexiOptions({
      bend: "fold",
      lines: [
        { from: [20, -4], to: [40, 34], size: "thin", hinges: [22] },
        { from: [40, -4], to: [20, 34], size: "thin", hinges: [22] },
      ],
    }));
    expect("error" in r5 && r5.error.code === "lineInvalid" && r5.error.issue.code === "linesCross").toBe(true);
    // 6. Too low / reach < clearance (thin at clearance 1.0)
    const r6 = articulateSolid(kernel, bar, normalizeFlexiOptions({ bend: "fold", clearance: 1.0, lines: [{ from: [30, -4], to: [30, 34], size: "thin" }] }));
    expect("error" in r6 && r6.error.code === "lineInvalid" && r6.error.issue.code === "reachTooSmall" && r6.error.issue.line === 1).toBe(true);
    // 7. Two non-collinear lines joining the same two links (a ring cut on both sides by angled lines)
    const outer = kernel.CrossSection.circle(30, 48);
    const inner = kernel.CrossSection.circle(12, 48);
    const ring = outer.subtract(inner).extrude(5).rotate([-90, 0, 0]);
    const r7 = articulateSolid(kernel, ring, normalizeFlexiOptions({
      bend: "fold",
      lines: [
        { from: [-4, 28], to: [26, 36], size: "thin", hinges: [14] },
        { from: [34, 34], to: [64, 24], size: "thin", hinges: [16] },
      ],
    }));
    expect("error" in r7 && r7.error.code === "lineInvalid" && r7.error.issue.code === "locksLinks" && r7.error.issue.line === 2).toBe(true);
    dispose([bar, butterfly, outer, inner, ring]);
  });

  it("handles a holed body, two joined bodies, and 10 lines under 2 s", async () => {
    const kernel = await runtime();
    // Body with a hole
    const outer = kernel.CrossSection.square([60, 40], true);
    const hole = kernel.CrossSection.circle(6, 32);
    const holed = outer.subtract(hole).extrude(5).rotate([-90, 0, 0]);
    const resHole = articulateSolid(kernel, holed, normalizeFlexiOptions({ bend: "fold", lines: [{ from: [30, -3], to: [30, 43], size: "thin" }] }));
    if ("error" in resHole) throw new Error(JSON.stringify(resHole.error));
    expect(resHole.links).toHaveLength(2);
    dispose([outer, hole, holed, ...resHole.links]);

    // Two bodies joined
    const partA = makeBar(kernel, 40, 24, 5).translate([-15, 0, 0]);
    const partB = makeBar(kernel, 40, 24, 5).translate([15, 0, 0]);
    const joined = partA.add(partB);
    const resTwo = articulateSolid(kernel, joined, normalizeFlexiOptions({ bend: "fold", lines: [{ from: [35, -3], to: [35, 27], size: "medium" }] }));
    if ("error" in resTwo) throw new Error(JSON.stringify(resTwo.error));
    expect(resTwo.links).toHaveLength(2);
    dispose([partA, partB, joined, ...resTwo.links]);

    // Speed: 10 lines under 2 s
    const longBar = makeBar(kernel, 180, 24, 5);
    const tenLines: FlexiLine[] = Array.from({ length: 10 }, (_, i) => ({
      from: [15 + i * 16, -3],
      to: [15 + i * 16, 27],
      size: "medium",
      hinges: [15],
    }));
    const t0 = performance.now();
    const resTen = articulateSolid(kernel, longBar, normalizeFlexiOptions({ bend: "fold", lines: tenLines }));
    const elapsedMs = performance.now() - t0;
    if ("error" in resTen) throw new Error(JSON.stringify(resTen.error));
    expect(resTen.links).toHaveLength(11);
    expect(elapsedMs).toBeLessThan(2000);
    dispose([longBar, ...resTen.links]);
  });

  it("handles round 2 findings: auto slanted bar, separate bodies, ring one-side notSeparated, slanted edge fold, and max clearance", async () => {
    const kernel = await runtime();
    // 1. Auto slanted line on 60x30x5 bar with nothing set
    const bar = makeBar(kernel, 60, 30, 5);
    const rAuto = articulateSolid(kernel, bar, normalizeFlexiOptions({ bend: "fold", lines: [{ from: [20, -3], to: [40, 33] }] }));
    if ("error" in rAuto) throw new Error(JSON.stringify(rAuto.error));
    expect(rAuto.links).toHaveLength(2);
    expect(rAuto.links[0].minGap(rAuto.links[1], 2)).toBeGreaterThan(0.35);
    dispose(rAuto.links);

    // 2. Two separate bodies: line through first only (3 links), line across both (4 links)
    const two = kernel.Manifold.compose([
      kernel.Manifold.cube([40, 5, 30], true),
      kernel.Manifold.cube([40, 5, 30], true).translate([60, 0, 0]),
    ]);
    const rTwoOne = articulateSolid(kernel, two, normalizeFlexiOptions({ bend: "fold", lines: [{ from: [20, -3], to: [20, 33] }] }));
    if ("error" in rTwoOne) throw new Error(JSON.stringify(rTwoOne.error));
    expect(rTwoOne.links).toHaveLength(3);
    dispose(rTwoOne.links);

    const rTwoBoth = articulateSolid(kernel, two, normalizeFlexiOptions({ bend: "fold", lines: [{ from: [-3, 15], to: [103, 15] }] }));
    if ("error" in rTwoBoth) throw new Error(JSON.stringify(rTwoBoth.error));
    expect(rTwoBoth.links).toHaveLength(4);
    dispose(rTwoBoth.links);

    // 3. Ring cut on one side only -> notSeparated
    const ringOuter = kernel.Manifold.cylinder(5, 30, 30, 64);
    const ringInner = kernel.Manifold.cylinder(7, 15, 15, 64).translate([0, 0, -1]);
    const ring = ringOuter.subtract(ringInner).rotate([-90, 0, 0]);
    const rRing = articulateSolid(kernel, ring, normalizeFlexiOptions({ bend: "fold", lines: [{ from: [30, -3], to: [30, 18], size: "thin" }] }));
    expect("error" in rRing && rRing.error.code === "lineInvalid" && rRing.error.issue.code === "notSeparated" && rRing.error.issue.line === 1).toBe(true);

    // 4. Trapezoid slanted edge: 0.1 mm past refused as endInside; 1 mm past builds and folds +/-45 without overlap
    const trapSec = kernel.CrossSection.ofPolygons([[[0, 0], [60, 0], [90, 40], [30, 40]]]);
    const trap = trapSec.extrude(5).rotate([-90, 0, 0]);
    const rTrapBad = articulateSolid(kernel, trap, normalizeFlexiOptions({ bend: "fold", lines: [{ from: [14.9, 20], to: [75.1, 20], size: "medium", hinges: 1 }] }));
    expect("error" in rTrapBad && rTrapBad.error.code === "lineInvalid" && rTrapBad.error.issue.code === "endInside").toBe(true);

    const rTrapOk = articulateSolid(kernel, trap, normalizeFlexiOptions({ bend: "fold", lines: [{ from: [14, 20], to: [76, 20], size: "medium", hinges: 1 }] }));
    if ("error" in rTrapOk) throw new Error(JSON.stringify(rTrapOk.error));
    expect(rTrapOk.links).toHaveLength(2);
    const trapBb = trap.boundingBox();
    const axisZ = trapBb.max[2] - 20;
    for (const foldAngle of [-45, 45]) {
      const turned = rTrapOk.links[0].translate([0, -2.5, -axisZ]).rotate([foldAngle, 0, 0]).translate([0, 2.5, axisZ]);
      const overlap = turned.intersect(rTrapOk.links[1]);
      expect(overlap.volume()).toBeLessThan(0.01);
      dispose([turned, overlap]);
    }
    dispose(rTrapOk.links);

    // 5. Clearance 1.0 on 5 mm height with auto size reports thick's maxClearance (>= 0.65), not thin's 0.45
    const rClear = articulateSolid(kernel, bar, normalizeFlexiOptions({ bend: "fold", clearance: 1.0, lines: [{ from: [30, -3], to: [30, 33] }] }));
    expect("error" in rClear && rClear.error.code === "lineInvalid" && (rClear.error.issue.maxClearance ?? 0) >= 0.65).toBe(true);

    dispose([bar, two, ringOuter, ringInner, ring, trapSec, trap]);
  });
});
