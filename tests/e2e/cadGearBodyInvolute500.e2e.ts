import { describe, it } from "vitest";
import { checkInvoluteGear } from "./helpers/gearBodyChecks";

describe("involute spur gear of 500 teeth exact body (#679)", () => {
  it("builds the involute spur gear of 500 teeth, module 0.5 (#679) as drawn (#201)", () => {
    checkInvoluteGear({ gearType: "spur", teeth: 500, width: 251, depth: 251, size: 251 });
  });
});
