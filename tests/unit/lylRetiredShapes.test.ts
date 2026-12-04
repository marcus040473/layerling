import { describe, expect, it } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { exportLylProject, importLylProject, type LylProjectDocumentV1 } from "@/lib/lylProject";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";

/*
 * The box generator was a shape of this version only and is gone: a design saved while it was
 * there opens with everything else in it, only the box generator's box is left out.
 */

const box: WorkplaneShape = { id: "b", name: "Box", kind: "box", color: "#123456", x: 0, z: 0, size: 20, width: 20, depth: 20, height: 10, rotation: 0 };

async function designWithBoxGenerator() {
  const bytes = await exportLylProject({
    projectName: "Old box",
    createdAt: 1_700_000_000_000,
    modifiedAt: 1_700_000_100_000,
    shapes: [box],
    history: [editorHistoryEntry([box], [])],
    historyIndex: 0,
    assets: [],
    workspace: DEFAULT_WORKPLANE_WORKSPACE,
    snapGrid: DEFAULT_SNAP_GRID,
    placementElevation: 0,
  });
  const files = unzipSync(bytes);
  const document = JSON.parse(strFromU8(files["project.json"])) as LylProjectDocumentV1;
  for (const state of document.states) {
    const node = JSON.parse(JSON.stringify(state.nodes[0]));
    node.nodeId = `${node.nodeId}-generator`;
    node.objectId = "g";
    node.definition = { ...node.definition, id: "g", name: "Old box", kind: "boxGenerator", boxWall: 2.4 };
    state.nodes.push(node);
    state.rootNodeIds.push(node.nodeId);
  }
  files["project.json"] = strToU8(JSON.stringify(document));
  return zipSync(files);
}

describe("designs with a retired shape", () => {
  it("open without the box generator's box and keep everything else", async () => {
    const restored = await importLylProject(await designWithBoxGenerator());
    const ids = JSON.stringify(restored);
    expect(ids).toContain('"kind":"box"');
    expect(ids).not.toContain("boxGenerator");
  });
});
