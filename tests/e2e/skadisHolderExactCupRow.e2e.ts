import { beforeAll, describe, it } from "vitest";
import type { ManifoldToplevel } from "manifold-3d";
import { holder } from "./helpers/skadisHolderHarness";
import { compareSkadisExact, initExactSkadis, SKADIS_EXACT_CUPS } from "./helpers/skadisHolderExactCheck";

let m: ManifoldToplevel;
beforeAll(async () => {
  m = await initExactSkadis();
});

describe("the Nordic Cup as exact bodies (hooked and multi-cup rows)", () => {
  it("builds hooked and row cups as their mesh, with every setting", () => {
    for (const options of SKADIS_EXACT_CUPS.slice(15)) compareSkadisExact(m, holder("cup", options));
  }, 180_000);
});
