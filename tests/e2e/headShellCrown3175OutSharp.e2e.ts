import { beforeAll, describe, it } from "vitest";
import type { OcctKernel } from "occt-wasm";
import { HEAD_CROWN_CASES, initHeadCrownKernel, verifyHeadShellVariant } from "./helpers/headCrown3175Harness";

describe("Issue #3175: hollowing an oval head keeps the crown smooth (reporter, shell out sharp)", () => {
  let cad: OcctKernel;

  beforeAll(async () => {
    cad = await initHeadCrownKernel();
  });

  it.each(HEAD_CROWN_CASES.slice(0, 1))(
    "hollows without folding the crown ($label, shell out sharp)",
    (entry) => verifyHeadShellVariant(cad, entry, "out-sharp"),
    300_000,
  );
});
