import { describe, it } from "vitest";
import type { WorkplaneShape } from "@/types/layerling";
import { shape } from "./helpers/taperedBodiesHarness";
import { checkTaperedOutline, outlinePlacementsOf } from "./helpers/taperedOutlinesCheck";

/*
 * Tapered, leaning round knurl with chamfered ends as an exact loft.
 * Split from cadTaperedOutlines.e2e.ts so CI runs it in parallel.
 */

describe("tapered and leaning outline shapes: round chamfered knurl", () => {
  const cases: Array<[string, WorkplaneShape]> = [
    ["a tapered, leaning round knurl with chamfered ends", shape("knurl", { width: 30, depth: 30, height: 20, knurlPattern: "round", knurlCount: 20, knurlDepth: 1, knurlChamfer: 1, taperBottomWidth: 24, taperBottomDepth: 24, taperTopWidth: 36, taperTopDepth: 36, extrudeTopOffsetX: 4, extrudeTopOffsetZ: -3 })],
  ];

  it.each(outlinePlacementsOf(cases))("builds %s %s", (_name, _place, placed) => {
    checkTaperedOutline(placed);
  });
});
