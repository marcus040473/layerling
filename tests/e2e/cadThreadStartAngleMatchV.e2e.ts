import { describe, it } from "vitest";
import { checkThreadMatch, THREAD_MATCH_TITLE, type ThreadMatchCase } from "./helpers/threadMatchCases";

describe("planThreadMatch verified with OCCT boolean intersections (V profiles and orientations)", () => {
  const matchCases: ThreadMatchCase[] = [
    { name: "V right-hand 0.4 clearance", profile: "v", clearance: 0.4 },
    { name: "V with axial clearance", profile: "v", clearance: 0.2, axialClearance: 0.2 },
    { name: "Upside-down nut on upright screw", profile: "v", clearance: 0.4, upsideDown: true },
    { name: "Lying screw and nut (rotated 90 deg)", profile: "v", clearance: 0.4, lying: true },
  ];

  it.each(matchCases)(THREAD_MATCH_TITLE, checkThreadMatch);
});
