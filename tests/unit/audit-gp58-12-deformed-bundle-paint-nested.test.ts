import { beforeAll, describe, it } from "vitest";
import {
  BLUE,
  GOLD,
  GREEN,
  PURPLE,
  RED,
  box,
  bundleOf,
  expectMatchesViewIn3mfAndObj,
  initDeformedBundleManifold,
  sideBandStroke,
  topCircleStroke,
} from "./helpers/deformedBundlePaintFixture";

beforeAll(async () => {
  await initDeformedBundleManifold();
});

describe("Audit gp58-12: nested and single-colour twisted deformed bundles match view in 3MF and OBJ", () => {
  it("preserves paint and part colours in nested bundles (bundle in bundle) when deformed", async () => {
    const innerPainted = box("inner-painted", RED, -12, { paint: [topCircleStroke(BLUE)] });
    const innerGreen = box("inner-green", GREEN, 12);
    const innerBundle = bundleOf("inner", [innerPainted, innerGreen], { extrudeTwist: 30 });
    const outerPurple = box("outer-purple", PURPLE, 36, { paint: [sideBandStroke(GOLD)] });

    const outerTwisted = bundleOf("outer-twisted", [innerBundle, outerPurple], { extrudeTwist: 45 });
    await expectMatchesViewIn3mfAndObj([outerTwisted], [RED, BLUE, GREEN, PURPLE, GOLD]);
  });

  it("respects multicolor: false on a deformed bundle with painted children", async () => {
    const paintedRed = box("painted-red", RED, -15, { paint: [topCircleStroke(BLUE)] });
    const green = box("green", GREEN, 15);
    const singleColor = bundleOf("single-color", [paintedRed, green], { color: PURPLE, multicolor: false, extrudeTwist: 45 });

    await expectMatchesViewIn3mfAndObj([singleColor], [PURPLE]);
  });
});
