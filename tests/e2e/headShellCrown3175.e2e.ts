import { beforeAll, describe, it } from "vitest";
import type { OcctKernel } from "occt-wasm";
import { HEAD_CROWN_CASES, initHeadCrownKernel, verifyHeadShellVariant } from "./helpers/headCrown3175Harness";

/*
 * Issue #3175: Hollowing an oval head keeps the crown smooth (reporter 241x278x303: shell in round).
 * The sharp inward and sharp outward variants live in headShellCrown3175InSharp.e2e.ts and
 * headShellCrown3175OutSharp.e2e.ts so CI runs all three in parallel.
 */

describe("Issue #3175: hollowing an oval head keeps the crown smooth (reporter, shell in round)", () => {
  let cad: OcctKernel;

  beforeAll(async () => {
    cad = await initHeadCrownKernel();
  });

  it.each(HEAD_CROWN_CASES.slice(0, 1))(
    "hollows without folding the crown ($label, shell in round)",
    (entry) => verifyHeadShellVariant(cad, entry, "in-round"),
    300_000,
  );
});
