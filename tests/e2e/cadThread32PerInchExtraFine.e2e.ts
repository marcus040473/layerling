import { describe, it } from "vitest";
import { checkThread32PerInch, THREAD_32_TPI_SIZES, thread32Cases } from "./helpers/thread32PerInchCheck";

/*
 * Larger extra-fine 32 TPI threads (5/16"-32, 3/8"-32) in the STEP export.
 * Split from cadThread32PerInch.e2e.ts so CI runs them in parallel.
 */
describe("threads with 32 turns per inch in the STEP export (5/16 and 3/8 inch)", () => {
  it.each(thread32Cases(THREAD_32_TPI_SIZES.slice(5)))("builds %s as a %s", (id, role) => {
    checkThread32PerInch(id, role);
  });
});
