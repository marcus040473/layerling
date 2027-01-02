import { describe, expect, it } from "vitest";
import { numberedOnFormerArchPart } from "@/lib/archPartEdgeNumbers";
import { archPartFormerMesh, meshForShape } from "@/lib/editorMeshCore";
import { makeShapeFromAsset, toolbarShapeAssets } from "@/lib/shapeCatalog";
import type { WorkplaneShape } from "@/types/layerling";
import { archPart, edgesOf, expectOtherEdges, historyEntry, OVERLAPPED_DAY, PLAIN_DAY, TODAY } from "./helpers/archPartFormerEdgeHarness";

/*
 * A chimney, an arched door and most dormers are joined another way since version 1.211.0 (#2899), so their mesh has
 * other edges, and the number a fillet of version 1.207.0 or older was stored with can name another edge of it. Editing
 * such a fillet preselected that wrong edge. Next to none of the numbers holds, so the edges are chosen anew.
 * The chimney test and the tapered/grouped checks live in archPartFormerEdgeNumbersChimney.e2e.ts and
 * archPartFormerEdgeNumbersTapered.e2e.ts so CI runs them in parallel.
 */

describe("an edge number of a building part's former mesh", () => {
  it.each([["rundbogentuer", undefined], ["satteldachgaube", 45], ["spitzgaube", 38]] as const)("is not followed on a %s (roof pitch %s), where it names another edge now", async (model, angle) => {
    const shape = archPart(model, angle);
    expect(numberedOnFormerArchPart(historyEntry(shape))).toBe(true);
    expectOtherEdges(await edgesOf(archPartFormerMesh(shape, "plain")!), await edgesOf(meshForShape(shape)));
  }, 120_000);

  it("is looked for only where the part's mesh changed and the number is that old", () => {
    const chimney = archPart("schornstein");
    expect(numberedOnFormerArchPart(historyEntry(chimney, { exactNumbered: true, createdAt: PLAIN_DAY }))).toBe(false);
    // A part joined as it always was, and any other shape.
    const same = ["ziegelwand", "sprossenfenster", ...toolbarShapeAssets.filter((asset) => asset.kind === "archPart").map((asset) => makeShapeFromAsset(asset).archPartModel!)]
      .map((model) => archPart(model)).find((shape) => meshForShape(shape).faces.length && !archPartFormerMesh(shape, "plain"))!;
    expect(numberedOnFormerArchPart(historyEntry(same))).toBe(false);
    expect(numberedOnFormerArchPart(historyEntry(makeShapeFromAsset(toolbarShapeAssets.find((asset) => asset.kind === "box")!)))).toBe(false);
    // In a group, unless hidden or in a hull, which keeps the mesh it was made with.
    const group = (more: Partial<WorkplaneShape> = {}, child: Partial<WorkplaneShape> = {}) => ({ ...chimney, kind: "group", groupedShapes: [{ ...chimney, ...child }], ...more }) as WorkplaneShape;
    expect(numberedOnFormerArchPart(historyEntry(group()))).toBe(true);
    expect(numberedOnFormerArchPart(historyEntry(group({}, { hidden: true })))).toBe(false);
    expect(numberedOnFormerArchPart(historyEntry(group({ groupOperation: "hull", kind: "mesh", importedMesh: { positions: [], sourceFormat: "stl", baseWidth: 1, baseDepth: 1, baseHeight: 1, triangleCount: 0 } })))).toBe(false);
    expect(numberedOnFormerArchPart(historyEntry(group(), { exactNumbered: true, createdAt: TODAY }))).toBe(false);
    // One set on the part's exact body in a group that opens into its parts keeps its number, whenever it was set.
    expect(numberedOnFormerArchPart(historyEntry(group(), { exactNumbered: true, createdAt: PLAIN_DAY }))).toBe(false);
    // A tapered one has no exact body and no mark: the time it was set tells (versions 1.211.0 and 1.212.0 joined the parts anew).
    const tapered = archPart("schornstein", undefined, { taperTopScale: 0.8 });
    expect(numberedOnFormerArchPart(historyEntry(tapered, { createdAt: PLAIN_DAY }))).toBe(true);
    expect(numberedOnFormerArchPart(historyEntry(tapered, { createdAt: OVERLAPPED_DAY }))).toBe(true);
    expect(numberedOnFormerArchPart(historyEntry(tapered, { createdAt: TODAY }))).toBe(false);
    expect(numberedOnFormerArchPart(historyEntry(tapered))).toBe(true);
  });
});
