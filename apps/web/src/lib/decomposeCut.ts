import { decomposeLooseName, type DecomposePartFacts, type DecomposeSeamFacts } from "@/lib/decompose";
import { splitFitPlaneGroups, splitShapesIntoGrid, type SplitShapesOutcome } from "@/lib/editorBooleans";
import { meshForShape } from "@/lib/editorMeshCore";
import { t } from "@/lib/i18n";
import { meshIsClosed } from "@/lib/punchTool";
import type { SplitConnectorOptions, SplitConnectorTally } from "@/lib/splitConnectors";
import { splitFitConnectorReach, splitFitPieceSize, type SplitFitPlan } from "@/lib/splitFit";
import type { WorkplaneShape } from "@/types/layerling";

/**
 * How Decompose counts and takes apart the loose bodies of a piece: the editor hands in Separate parts' own functions,
 * which keep a closed cavity with the shell round it.
 */
export type DecomposeLooseParts = {
  count: (shape: WorkplaneShape) => number;
  separate: (shape: WorkplaneShape) => WorkplaneShape[];
};

/** Decompose's cut as it came out: the pieces with loose bodies taken apart, and the facts of the release check. */
export type DecomposeCutOutcome =
  | Exclude<SplitShapesOutcome, { status: "done" }>
  | { status: "done"; replacements: Map<string, WorkplaneShape[]>; parts: WorkplaneShape[]; facts: DecomposePartFacts[]; seams: DecomposeSeamFacts[]; splitCount: number; closedHoles: number; connectors?: SplitConnectorTally };

/**
 * Decompose's cut (decompose.ts), for its window and the AI alike: the plan's planes cut one after the other as Fit
 * printer cuts them (splitShapesIntoGrid), each plane's connectors noted as its seam and `onProgress` told after each
 * plane. Then every piece that came out as loose bodies is taken apart into them, named after it with a letter
 * ("Box (X2 Y1) a"), and every piece is measured on its own mesh, connectors and all, and checked for being closed.
 */
export async function decomposeCut(
  targets: readonly WorkplaneShape[],
  plan: Extract<SplitFitPlan, { status: "ready" | "fits" }>,
  connectors: SplitConnectorOptions | undefined,
  cut: Parameters<typeof splitShapesIntoGrid>[3],
  loose: DecomposeLooseParts,
  onProgress?: (done: number, total: number) => void,
): Promise<DecomposeCutOutcome> {
  const groups = splitFitPlaneGroups(plan.planes, connectors ? splitFitConnectorReach(connectors) : 0);
  const total = groups.reduce((sum, group) => sum + group.length, 0);
  const seams: DecomposeSeamFacts[] = [];
  let done = 0;
  onProgress?.(0, total);
  const outcome = await splitShapesIntoGrid(targets, groups, plan.axes, async (cutTargets, plane) => {
    const result = await cut(cutTargets, plane);
    if (result.status === "done") seams.push({ axis: plane.axis, position: plane.position, ...(result.connectors ? { tally: result.connectors } : {}) });
    done += 1;
    onProgress?.(done, total);
    return result;
  });
  if (outcome.status !== "done") return outcome;
  const facts: DecomposePartFacts[] = [];
  const replacements = new Map<string, WorkplaneShape[]>();
  for (const target of targets) {
    const made = outcome.replacements.get(target.id);
    if (!made) continue;
    const dowelName = t("split.dowelsName", { name: target.name });
    const next: WorkplaneShape[] = [];
    for (const part of made) {
      const dowels = part.name === dowelName;
      let pieces = [part];
      let fromLoose = false;
      if (!dowels && !part.hole && part.importedMesh && loose.count(part) > 1) {
        const apart = loose.separate(part);
        if (apart.length > 1) {
          pieces = apart.map((piece, index) => ({ ...piece, name: decomposeLooseName(part.name, index) }));
          fromLoose = true;
        }
      }
      for (const piece of pieces) {
        next.push(piece);
        if (piece.hole) continue;
        const mesh = meshForShape(piece);
        facts.push({
          id: piece.id,
          name: piece.name,
          size: splitFitPieceSize(mesh.vertices),
          closed: meshIsClosed(mesh),
          fromLoose,
          bodies: !fromLoose && !dowels && piece.importedMesh ? Math.max(1, loose.count(piece)) : 1,
          ...(dowels ? { dowels: true } : {}),
        });
      }
    }
    replacements.set(target.id, next);
  }
  return {
    status: "done",
    replacements,
    parts: [...replacements.values()].flat(),
    facts,
    seams,
    splitCount: outcome.splitCount,
    closedHoles: outcome.closedHoles,
    ...(outcome.connectors ? { connectors: outcome.connectors } : {}),
  };
}
