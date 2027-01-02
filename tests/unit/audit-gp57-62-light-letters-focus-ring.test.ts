import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(process.cwd(), "apps/web/src/app/globals.css"), "utf8").replace(/\r\n/g, "\n");

describe("Audit gp57-62: LightLetters preview handles show a visible focus ring", () => {
  it("gives .light-letters-handle:focus-visible a distinct high-contrast stroke ring", () => {
    const match = css.match(/\.light-letters-handle:focus-visible\s*\{([^}]+)\}/);
    expect(match).not.toBeNull();
    const body = match![1];
    expect(body).toMatch(/stroke:\s*#fff(?:fff)?\s*;/i);
    expect(body).toMatch(/stroke-width:\s*[3-9](?:\.\d+)?px\s*;/);
  });
});
