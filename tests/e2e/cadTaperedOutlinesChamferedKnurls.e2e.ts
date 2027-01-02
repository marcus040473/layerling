import { describe, it } from "vitest";
import type { WorkplaneShape } from "@/types/layerling";
import { shape } from "./helpers/taperedBodiesHarness";
import { checkTaperedOutline, outlinePlacementsOf } from "./helpers/taperedOutlinesCheck";

/*
 * Twisted and leaning knurls with large/chamfered ends as exact lofts.
 * Split from cadTaperedOutlines.e2e.ts so CI runs them in parallel.
 */

describe("tapered and leaning outline shapes: chamfered knurls", () => {
  const cases: Array<[string, WorkplaneShape]> = [
    ["a twisted knurl with chamfered ends", shape("knurl", { width: 30, depth: 30, height: 20, knurlCount: 16, knurlDepth: 1, knurlChamfer: 1, extrudeTwist: 45 })],
    ["a leaning knurl with a large chamfer", shape("knurl", { height: 10, knurlCount: 24, knurlDepth: 0.6, knurlChamfer: 3, extrudeTopOffsetX: 3 })],
    ["a tapered, leaning round knurl with a large chamfer", shape("knurl", { height: 10, knurlPattern: "round", knurlCount: 18, knurlDepth: 0.6, knurlChamfer: 4, taperTopWidth: 16, taperTopDepth: 16, extrudeTopOffsetX: 3 })],
  ];

  it.each(outlinePlacementsOf(cases))("builds %s %s", (_name, _place, placed) => {
    checkTaperedOutline(placed);
  });
});
