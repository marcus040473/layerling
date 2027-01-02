import { describe, expect, it } from "vitest";
import { numberedOnFormerArchPart } from "@/lib/archPartEdgeNumbers";
import { groupOpensAsDrawn, restoreGroupedChildrenForEdges } from "@/lib/editorBooleans";
import { archPartFormerMesh, boundsForShapes, meshForShape } from "@/lib/editorMeshCore";
import { makeShapeFromAsset, toolbarShapeAssets } from "@/lib/shapeCatalog";
import { shapeHasShapeDeform } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";
import { archPart, edgesOf, expectOtherEdges, historyEntry, OVERLAPPED_DAY, PLAIN_DAY } from "./helpers/archPartFormerEdgeHarness";

/*
 * Former edge numbers on tapered building parts (v1.211.0) and grouped/stretched/bundled building parts.
 * Split from archPartFormerEdgeNumbers.e2e.ts so CI runs them in parallel.
 */

describe("an edge number of a building part's former mesh (tapered and grouped)", () => {
  // Version 1.211.0 joined the parts in a way of its own; a tapered one went to the edge tool as that mesh.
  it.each([["rundbogentuer", undefined], ["satteldachgaube", 45], ["spitzgaube", 38]] as const)("of version 1.211.0 is not followed on a tapered %s (roof pitch %s), where it names another edge now", async (model, angle) => {
    const shape = archPart(model, angle, { taperTopScale: 0.8 });
    expect(numberedOnFormerArchPart(historyEntry(shape, { createdAt: OVERLAPPED_DAY }))).toBe(true);
    expectOtherEdges(await edgesOf(archPartFormerMesh(shape, "overlapped")!), await edgesOf(meshForShape(shape)));
  }, 120_000);

  // Such a group goes to the edge tool as one mesh, not as its parts, so the part inside has to be looked for there.
  it.each(["stretched", "tapered", "bundled"] as const)("is not followed in a %s group, where it names another edge now", async (how) => {
    const dormer = archPart("spitzgaube", 38, { id: "dormer" });
    const box = { ...makeShapeFromAsset(toolbarShapeAssets.find((asset) => asset.kind === "box")!), id: "box", x: 40, rotation: how === "stretched" ? 20 : 0, hole: false } as WorkplaneShape;
    const { minX, maxX, minY, maxY, minZ, maxZ } = boundsForShapes([dormer, box]);
    const group = (groupedShapes: WorkplaneShape[], more: Partial<WorkplaneShape>) => ({ ...box, id: "group", kind: "mesh", x: 0, groupedShapes, size: maxX - minX, width: maxX - minX, depth: maxZ - minZ, height: maxY - minY, ...more }) as WorkplaneShape;
    const before = how === "stretched" ? group([dormer, box], { width: (maxX - minX) * 1.4 })
      : how === "tapered" ? group([dormer, box], { taperTopScale: 0.8 })
        : group([group([dormer, box], { id: "bundle", groupOperation: "bundle" })], {});
    // A group is marked as numbered on the exact body for the part in it, also where it went as one mesh.
    expect(numberedOnFormerArchPart(historyEntry(before, { createdAt: PLAIN_DAY, exactNumbered: true }))).toBe(true);
    const sent = shapeHasShapeDeform(before) || !groupOpensAsDrawn(before) ? before : restoreGroupedChildrenForEdges(before).map(({ shape }) => shape).find((shape) => shape.groupedShapes)!;
    expect(sent.id.startsWith(how === "bundled" ? "bundle" : "group")).toBe(true);
    expectOtherEdges(await edgesOf(archPartFormerMesh(sent, "plain")!), await edgesOf(meshForShape(sent)));
  }, 120_000);
});
