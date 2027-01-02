import { describe, expect, it } from "vitest";
import { numberedOnFormerArchPart } from "@/lib/archPartEdgeNumbers";
import { archPartFormerMesh, meshForShape } from "@/lib/editorMeshCore";
import { archPart, edgesOf, expectOtherEdges, historyEntry } from "./helpers/archPartFormerEdgeHarness";

/*
 * Former edge numbers on a chimney (schornstein).
 * Split from archPartFormerEdgeNumbers.e2e.ts so CI runs it in parallel with the other building parts.
 */

describe("an edge number of a building part's former mesh (chimney)", () => {
  it("is not followed on a schornstein (roof pitch undefined), where it names another edge now", async () => {
    const shape = archPart("schornstein", undefined);
    expect(numberedOnFormerArchPart(historyEntry(shape))).toBe(true);
    expectOtherEdges(await edgesOf(archPartFormerMesh(shape, "plain")!), await edgesOf(meshForShape(shape)));
  }, 120_000);
});
