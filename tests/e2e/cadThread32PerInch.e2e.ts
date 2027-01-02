import { describe, expect, it } from "vitest";
import { checkThread32PerInch, THREAD_32_TPI_SIZES, thread32Cases } from "./helpers/thread32PerInchCheck";

/*
 * At 32 threads per inch the pitch is 0.79375 mm: every height of the thread's inner faces lies right between two
 * ten-thousandths, and rounding noise kept some of them in the body, which then did not close (found with PR #3186).
 * With 16 and 48 threads per inch it happened too. The STEP export (`retrySew`) pairs them by distance; the editor keeps such a thread on its mesh, as saved fillets
 * count that mesh's edges.
 * The remaining size groups live in cadThread32PerInchFine.e2e.ts, cadThread32PerInchExtraFine.e2e.ts
 * and cadThread32PerInchOtherTpi.e2e.ts so CI runs them in parallel.
 */
describe("threads with 32 turns per inch in the STEP export", () => {
  it("covers the coarse, fine and extra-fine sizes", () => {
    expect(THREAD_32_TPI_SIZES).toEqual(["#6-32 UNC", "#8-32 UNC", "#10-32 UNF", "#12-32 UNEF", '1/4"-32 UNEF', '5/16"-32 UNEF', '3/8"-32 UNEF']);
  });

  it.each(thread32Cases(THREAD_32_TPI_SIZES.slice(0, 2)))("builds %s as a %s", (id, role) => {
    checkThread32PerInch(id, role);
  });
});
