import { pathToFileURL } from "node:url";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { DECOMPOSE_DEFAULTS, decomposePlan, decomposeReport } from "@/lib/decompose";
import { decomposeCut, type DecomposeLooseParts } from "@/lib/decomposeCut";
import { splitShapeIfCrossed, splitShapesByPlane } from "@/lib/editorBooleans";
import { meshForShape, setManifoldAssetBase } from "@/lib/editorMeshCore";
import { setLanguage } from "@/lib/i18n";
import { normalizeSplitConnectorOptions, splitConnectorDefaults, type SplitConnectorOptions } from "@/lib/splitConnectors";
import { splitFitConnectorOverhang, type SplitFitBed } from "@/lib/splitFit";
import type { WorkplaneShape } from "@/types/layerling";

/*
 * Decompose's cut with the real kernel (decomposeCut.ts): the plan's planes cut one after the other, the progress told
 * after each, every seam with what its connectors came to, every piece measured as made and checked for being closed,
 * and a piece of loose bodies taken apart and named with letters - then the release check over all of it.
 */

function box(id: string, width: number, depth: number, height: number): WorkplaneShape {
  return { id, name: id, kind: "box", color: "#2f9bd8", x: 0, z: 0, elevation: 0, size: Math.max(width, depth), width, depth, height, rotation: 0, locked: false, hidden: false } as WorkplaneShape;
}

const connectors = (patch: Partial<SplitConnectorOptions>) => normalizeSplitConnectorOptions(patch, splitConnectorDefaults(null));
const cutWith = (options?: SplitConnectorOptions) => (targets: WorkplaneShape[], plane: Parameters<typeof splitShapesByPlane>[1]) => splitShapesByPlane(targets, plane, () => true, splitShapeIfCrossed, options);
const noLoose: DecomposeLooseParts = { count: () => 1, separate: () => [] };

beforeAll(async () => {
  setManifoldAssetBase(pathToFileURL(path.resolve("node_modules/manifold-3d") + path.sep).href);
  await setLanguage("en", false);
});

describe("Decompose: the cut", () => {
  it("cuts 361 mm into two uneven pieces with plugs that both fit the plate as made, and reports each seam", async () => {
    const target = box("Beam", 361, 60, 30);
    const plugs = connectors({ kind: "plugs" });
    const plate: SplitFitBed = { width: 195, depth: 195, height: 0 };
    const plan = decomposePlan(meshForShape(target).vertices, DECOMPOSE_DEFAULTS, plate, 5, splitFitConnectorOverhang(plugs));
    if (plan?.status !== "ready") throw new Error(String(plan?.status));
    expect(plan.total).toBe(2);
    const progress: Array<[number, number]> = [];
    const outcome = await decomposeCut([target], plan, plugs, cutWith(plugs), noLoose, (done, total) => progress.push([done, total]));
    if (outcome.status !== "done") throw new Error(outcome.status);
    expect(progress).toEqual([[0, 1], [1, 1]]);
    expect(outcome.parts.map((part) => part.name)).toEqual(["Beam (1/2)", "Beam (2/2)"]);
    expect(outcome.seams).toHaveLength(1);
    expect(outcome.seams[0].tally?.placed).toBeGreaterThan(0);
    expect(outcome.facts.every((fact) => fact.closed && !fact.fromLoose && fact.bodies === 1)).toBe(true);
    // Measured with its peg, the first (shorter) piece still fits; the last one carries none.
    const report = decomposeReport(outcome.facts, outcome.seams, plate, plugs.kind);
    expect(report.parts.map((part) => part.fits)).toEqual([true, true]);
    expect(report.light).toBe("green");
    expect(outcome.facts[0].size!.width).toBeLessThanOrEqual(195);
  });

  it("marks the dowels as dowels and keeps them out of the pieces' checks", async () => {
    const target = box("Plate", 300, 100, 30);
    const dowels = connectors({ kind: "dowels", diameter: 4, depth: 4 });
    const plan = decomposePlan(meshForShape(target).vertices, { ...DECOMPOSE_DEFAULTS, mode: "count", counts: { x: 2, y: 1, z: 1 } }, { width: 10, depth: 10, height: 0 }, 5, 0);
    if (plan?.status !== "ready") throw new Error(String(plan?.status));
    const outcome = await decomposeCut([target], plan, dowels, cutWith(dowels), noLoose);
    if (outcome.status !== "done") throw new Error(outcome.status);
    expect(outcome.seams[0].tally?.placed, outcome.parts.map((part) => part.name).join(", ")).toBeGreaterThan(0);
    expect(outcome.facts.filter((fact) => fact.dowels)).toHaveLength(1);
    expect(outcome.facts.filter((fact) => !fact.dowels).map((fact) => fact.name)).toEqual(["Plate (1/2)", "Plate (2/2)"]);
  });

  it("takes a piece of loose bodies apart and names them after it with letters", async () => {
    const target = box("Block", 200, 60, 30);
    const plan = decomposePlan(meshForShape(target).vertices, { ...DECOMPOSE_DEFAULTS, mode: "count", counts: { x: 2, y: 1, z: 1 } }, { width: 10, depth: 10, height: 0 }, 5, 0);
    if (plan?.status !== "ready") throw new Error(String(plan?.status));
    // Stand-in for Separate parts: the second piece is said to be two loose bodies.
    const loose: DecomposeLooseParts = {
      count: (shape) => (shape.name === "Block (2/2)" ? 2 : 1),
      separate: (shape) => [{ ...shape, id: `${shape.id}-1` }, { ...shape, id: `${shape.id}-2` }],
    };
    const outcome = await decomposeCut([target], plan, undefined, cutWith(), loose);
    if (outcome.status !== "done") throw new Error(outcome.status);
    expect(outcome.parts.map((part) => part.name)).toEqual(["Block (1/2)", "Block (2/2) a", "Block (2/2) b"]);
    expect(outcome.facts.map((fact) => fact.fromLoose)).toEqual([false, true, true]);
    const report = decomposeReport(outcome.facts, outcome.seams, null, "none");
    expect(report.light).toBe("yellow");
    expect(report.parts[1].problems).toContain("decompose.problem.separated");
    expect(report.seams[0].problems).toEqual(["decompose.problem.noConnectors"]);
  });
});
