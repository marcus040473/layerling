import { beforeAll, describe, it } from "vitest";
import {
  BLUE,
  GOLD,
  GREEN,
  RED,
  box,
  bundleOf,
  expectMatchesViewIn3mfAndObj,
  initDeformedBundleManifold,
  topCircleStroke,
} from "./helpers/deformedBundlePaintFixture";

beforeAll(async () => {
  await initDeformedBundleManifold();
});

describe("Audit gp58-12: twisted deformed bundles match view in 3MF and OBJ", () => {
  it("preserves painted child colours in a twisted bundle", async () => {
    const paintedRed = box("painted-red", RED, -15, { paint: [topCircleStroke(BLUE)] });
    const green = box("green", GREEN, 15);
    const twisted = bundleOf("twisted", [paintedRed, green], { extrudeTwist: 60 });
    await expectMatchesViewIn3mfAndObj([twisted], [RED, BLUE, GREEN]);
  });

  it("preserves paint and nested bundle colours in a twisted bundle containing a hole", async () => {
    const paintedRed = box("painted-red", RED, -15, { paint: [topCircleStroke(BLUE)] });
    const innerBundle = bundleOf("inner-deformed", [box("i-green", GREEN, 15), box("i-gold", GOLD, 15, { elevation: 20, height: 10 })], { taperTopWidth: 14, taperTopDepth: 14 });
    const hole = box("bundle-hole", "#888888", 0, { hole: true, width: 6, depth: 6, height: 40 });
    const holedTwisted = bundleOf("holed-twisted", [paintedRed, innerBundle, hole], { extrudeTwist: 45 });

    await expectMatchesViewIn3mfAndObj([holedTwisted], [RED, BLUE, GREEN, GOLD]);
  });
});
