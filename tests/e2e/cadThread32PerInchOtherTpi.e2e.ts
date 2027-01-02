import { describe, it } from "vitest";
import { checkThread32PerInch, thread32Cases } from "./helpers/thread32PerInchCheck";

/*
 * 16 and 48 TPI threads in the STEP export.
 * Split from cadThread32PerInch.e2e.ts so CI runs them in parallel.
 */
describe("threads with 16 and 48 turns per inch in the STEP export", () => {
  it.each(thread32Cases(['3/8"-16 UNC', '3/4"-16 UNF', "#4-48 UNF"]))("builds %s as a %s", (id, role) => {
    checkThread32PerInch(id, role);
  });
});
