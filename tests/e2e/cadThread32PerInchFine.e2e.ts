import { describe, it } from "vitest";
import { checkThread32PerInch, THREAD_32_TPI_SIZES, thread32Cases } from "./helpers/thread32PerInchCheck";

/*
 * Fine and extra-fine 32 TPI threads (#10-32, #12-32, 1/4"-32) in the STEP export.
 * Split from cadThread32PerInch.e2e.ts so CI runs them in parallel.
 */
describe("threads with 32 turns per inch in the STEP export (fine and 1/4 inch)", () => {
  it.each(thread32Cases(THREAD_32_TPI_SIZES.slice(2, 5)))("builds %s as a %s", (id, role) => {
    checkThread32PerInch(id, role);
  });
});
