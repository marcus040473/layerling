import { describe, it } from "vitest";
import { checkThreadMatch, THREAD_MATCH_TITLE, type ThreadMatchCase } from "./helpers/threadMatchCases";

describe("planThreadMatch verified with OCCT boolean intersections (profiles and left-hand)", () => {
  const matchCases: ThreadMatchCase[] = [
    { name: "Whitworth 0.4 clearance", profile: "whitworth", clearance: 0.4 },
    { name: "Trapezoidal 0.4 clearance", profile: "trapezoidal", clearance: 0.4 },
    { name: "Custom 0.4 clearance", profile: "custom", clearance: 0.4 },
    { name: "Left-hand V 0.4 clearance", profile: "v", clearance: 0.4, hand: "left" },
  ];

  it.each(matchCases)(THREAD_MATCH_TITLE, checkThreadMatch);
});
