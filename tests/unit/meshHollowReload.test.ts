import type { ManifoldToplevel } from "manifold-3d";
import { beforeAll, describe, expect, it } from "vitest";
import { meshForShape } from "@/lib/editorMeshCore";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { exportLylProject, importLylProject } from "@/lib/lylProject";
import { hollowedAsMesh, meshHollowRoute } from "@/lib/meshHollow";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import { splitShapeFromWorldPositions } from "@/lib/modelSplit";
import { edgeTreatmentAppliedFrame, restoreShapeBeforeEdgeTreatment } from "@/lib/edgeTreatmentHistory";
import { shellNeedingRebuild, shellRebuildReference } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";
import { grooved, hollowed, initMeshHollowRuntime, wallRange } from "./helpers/meshHollowFixtures";

/*
 * Textured body re-hollowed after resize and .lyl save/reload.
 * Open-bottle thickness and level-by-level grid routing checks live in
 * meshHollowBottleAndLevels.test.ts so CI runs them in parallel.
 */

let runtime: ManifoldToplevel;
beforeAll(async () => {
  runtime = await initMeshHollowRuntime();
});

describe("a textured body hollowed again after resize and reload", { timeout: 60_000 }, () => {
  it("is hollowed again at another size, also after saving and reloading", async () => {
    const body = grooved();
    const made = splitShapeFromWorldPositions(body, await hollowed(runtime, body, 2, ["top"]), body.id, body.name)!;
    const feature = { kind: "shell" as const, amount: 2, edgeCount: 0, openings: "top" as const };
    const hollow: WorkplaneShape = { ...made, edgeResizeMode: "preserve", edgeTreatments: [feature], edgeTreatmentHistory: [{ id: "h", createdAt: 1, feature, before: body, appliedFrame: edgeTreatmentAppliedFrame(made) }] };
    expect(hollowedAsMesh(hollow)).toBe(true);
    const loaded = (await importLylProject(await exportLylProject({
      projectId: "p", projectName: "Grooves", createdAt: 1, modifiedAt: 2, shapes: [hollow], history: [editorHistoryEntry([hollow], [])], historyIndex: 0,
      assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0,
    }))).shapes[0];
    for (const kept of [hollow, loaded]) {
      const stale = { ...kept, width: 30, depth: 30, size: 30, height: 28 };
      const entry = shellNeedingRebuild(stale)!;
      expect(entry.feature).toMatchObject({ kind: "shell", amount: 2, openings: "top" });
      const before = restoreShapeBeforeEdgeTreatment(stale, shellRebuildReference(stale, entry));
      expect(before.surfaceTexture?.pattern).toBe("grooves");
      expect(meshHollowRoute(before)).toBe("mesh");
      const outside = meshForShape(before);
      const top = Math.max(...outside.vertices.map((v) => v[1]));
      expect(top).toBeCloseTo(28, 3);
      const { min, max } = wallRange(outside, await hollowed(runtime, before, entry.feature.amount, ["top"]), (p) => p.y > top - 2.2);
      expect(min).toBeGreaterThan(2 * 0.995);
      expect(max).toBeLessThan(2 * 1.25);
    }
  });
});
