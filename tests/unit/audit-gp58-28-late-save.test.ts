import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { lateSaveStillFits } from "@/lib/lateSave";

describe("a group built after its design was left", () => {
  it("is saved over the state it was built from", () => {
    expect(lateSaveStillFits(100, [100, 90, undefined], false)).toBe(true);
  });
  it("is dropped where anything newer is known, or the design is open again", () => {
    expect(lateSaveStillFits(100, [100, 101], false)).toBe(false);
    expect(lateSaveStillFits(100, [undefined, 100], true)).toBe(false);
  });
  it("is asked before the save gets a revision of its own", () => {
    const page = readFileSync(path.resolve("apps/web/src/app/page.tsx"), "utf8");
    const save = page.slice(page.indexOf("const updateProjectShapes = useCallback("));
    expect(save.indexOf("lateSaveStillFits(")).toBeGreaterThan(0);
    expect(save.indexOf("lateSaveStillFits(")).toBeLessThan(save.indexOf("nextProjectRevision("));
  });
});
