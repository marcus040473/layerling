import { describe, it } from "vitest";
import { checkThreadMatch, THREAD_MATCH_TITLE, type ThreadMatchCase } from "./helpers/threadMatchCases";

describe("planThreadMatch verified with OCCT boolean intersections (multi-start)", () => {
  const matchCases: ThreadMatchCase[] = [
    { name: "2-start trapezoidal", profile: "trapezoidal", clearance: 0.4, starts: 2 },
    { name: "4-start trapezoidal", profile: "trapezoidal", clearance: 0.4, starts: 4 },
  ];

  it.each(matchCases)(THREAD_MATCH_TITLE, checkThreadMatch);
});
