import { describe, it } from "vitest";
import { checkHelicalOrBevelGear } from "./helpers/gearBodyChecks";

describe("the helical gear of 64 teeth exact body", () => {
  it("matches the drawn helical gear of 64 teeth at -45 degrees", () => {
    checkHelicalOrBevelGear({ teeth: 64, helixAngle: -45, toothSize: 1 });
  });
});
