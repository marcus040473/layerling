import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const REPO_ROOT = process.cwd();
const GUIDE_ROOT = join(REPO_ROOT, "docs", "guide");
const GUIDE_LANGS = readdirSync(GUIDE_ROOT)
  .filter((name) => existsSync(join(GUIDE_ROOT, name, "01-getting-started.md")))
  .sort();

describe("audit gp57-61: all 28 README files link to the printable PDFs overview", () => {
  it("links to layerling.com/pdfs.html in README.md and all 27 translated README.<lang>.md files", () => {
    const missing: string[] = [];
    for (const lang of GUIDE_LANGS) {
      const file = lang === "en" ? "README.md" : `README.${lang}.md`;
      const content = readFileSync(join(REPO_ROOT, file), "utf8");
      const expectedUrl =
        lang === "en"
          ? "https://layerling.com/pdfs.html"
          : `https://layerling.com/pdfs.html?lang=${lang}`;
      if (!content.includes(expectedUrl)) {
        missing.push(`${file} (expected ${expectedUrl})`);
      }
    }
    expect(GUIDE_LANGS.length).toBe(28);
    expect(missing).toEqual([]);
  });
});
