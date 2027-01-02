import { afterEach, describe, expect, it, vi } from "vitest";
import { heldByMesh } from "@/lib/cadQuickVolume";
import { buildGroupedShapeFromSelection, groupedShape } from "@/lib/editorBooleans";
import { cad, domeProfile, exportShapesToStep, makeRevolvedShape, makeShape, spyCutTurnedCalls } from "./helpers/stepCutTurnedCurveHarness";

/*
 * STEP export round-trip over cut turned freeform walls.
 * Split from audit-gp57-43-stepCutTurnedCurve.e2e.ts so CI runs it in parallel.
 */

describe("audit gp57-43: STEP volume checks over cut turned freeform walls (export)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("exportShapesToStep exports a sketched dome with cylinder hole(s) and with attached solid(s) as joined single solid without kernel calls on cut turned curves", async () => {
    const domeShape = makeRevolvedShape(domeProfile, "Dome");
    const cylHole1 = makeShape({ name: "CylHole1", kind: "cylinder", hole: true, x: 2, z: 0, width: 3, depth: 3, height: 20, elevation: -5 });
    const cylHole2 = makeShape({ name: "CylHole2", kind: "cylinder", hole: true, x: -2, z: 1, width: 3, depth: 3, height: 20, elevation: -5 });
    const attachBox1 = makeShape({ name: "AttachBox1", x: 2, z: 0, width: 2, depth: 2, height: 20, elevation: -5 });
    const attachBox2 = makeShape({ name: "AttachBox2", x: -2, z: 0, width: 2, depth: 2, height: 20, elevation: -5 });

    const oneHoleGroup = (await buildGroupedShapeFromSelection([domeShape, cylHole1], 200_000)).group!;
    const twoHolesGroup = (await buildGroupedShapeFromSelection([domeShape, cylHole1, cylHole2], 200_000)).group!;
    const joinedOneBox = { ...groupedShape([domeShape, attachBox1])!, multicolor: false };
    const joinedTwoBoxes = { ...groupedShape([domeShape, attachBox1, attachBox2])!, multicolor: false };

    const calls = spyCutTurnedCalls(cad);

    for (const [label, shapes, expectedVol] of [
      ["dome + 1 cyl hole (group)", [oneHoleGroup], 354.2],
      ["dome + 2 cyl holes (group)", [twoHolesGroup], 322.0],
      ["dome + 1 attached box (group)", [joinedOneBox], 448.4],
      ["dome + 2 attached boxes (group)", [joinedTwoBoxes], 509.5],
    ] as const) {
      const res = await exportShapesToStep([...shapes]);
      expect(res.skipped, label).toEqual([]);
      expect(res.exportedCount, label).toBe(1);
      const back = cad.importStep(await res.blob.text());
      try {
        expect(cad.subShapeCount(back, "solid"), label).toBe(1);
        expect(cad.isValid(back), label).toBe(true);
        const vol = heldByMesh(cad, back, true)!.volume;
        expect(Math.abs(vol - expectedVol), `${label}: vol=${vol}`).toBeLessThan(2);
      } finally {
        cad.release(back);
      }
    }

    expect(calls).toEqual([]);
  });
});
