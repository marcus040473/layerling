import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const GUIDE_ROOT = join(process.cwd(), "docs", "guide");
const GUIDE_LANGS = readdirSync(GUIDE_ROOT)
  .filter((name) => existsSync(join(GUIDE_ROOT, name, "01-getting-started.md")))
  .sort();

function chapter(lang: string, file: string): string {
  return readFileSync(join(GUIDE_ROOT, lang, file), "utf8");
}

describe("audit gp57-61: brick fits, multicolour section cut, and folder sorting in guide", () => {
  it("replaces stale tube-only brick.playUnderHint and explains per-brick underside fields across all 28 languages", () => {
    const stale: string[] = [];
    const missingBoreInUnderOwn: string[] = [];
    for (const lang of GUIDE_LANGS) {
      const md = chapter(lang, "03-shapes.md");
      if (md.includes("{{ui:brick.playUnderHint}}")) {
        stale.push(lang);
      }
      const line = md
        .split(/\r?\n/)
        .find((l) => l.startsWith("- ") && l.includes("{{ui:brick.playUnderOwn}}") && !l.includes("{{ui:brick.playBoreHint}}"));
      if (
        !line ||
        !line.includes("{{ui:brick.playTubes}}") ||
        !line.includes("{{ui:brick.playPins}}") ||
        !line.includes("{{ui:brick.playBore}}")
      ) {
        missingBoreInUnderOwn.push(lang);
      }
    }
    expect(GUIDE_LANGS.length).toBe(28);
    expect(stale).toEqual([]);
    expect(missingBoreInUnderOwn).toEqual([]);
  });

  it("documents multicolour group cut faces in section view in EN and DE", () => {
    const enLine = chapter("en", "02-view-and-workplane.md")
      .split(/\r?\n/)
      .find((l) => l.includes("{{ui:camera.sectionView}}") && l.includes("{{ui:camera.sectionCutFaceOpen}}"));
    const deLine = chapter("de", "02-view-and-workplane.md")
      .split(/\r?\n/)
      .find((l) => l.includes("{{ui:camera.sectionView}}") && l.includes("{{ui:camera.sectionCutFaceOpen}}"));
    expect(enLine).toMatch(/multicolour group.*own colour/i);
    expect(deLine).toMatch(/mehrfarbigen Gruppe.*eigenen Farbe/i);
  });

  it("documents that folders follow the dashboard sort order in all 28 languages", () => {
    const missing: string[] = [];
    for (const lang of GUIDE_LANGS) {
      const line = chapter(lang, "12-files-and-saving.md")
        .split(/\r?\n/)
        .find((l) => l.includes("{{ui:dashboard.sortLabel}}"));
      if (!line) {
        missing.push(lang);
        continue;
      }
      const recentCount = (line.match(/\{\{ui:dashboard\.sortRecent\}\}/g) ?? []).length;
      const nameCount = (line.match(/\{\{ui:dashboard\.sortName\}\}/g) ?? []).length;
      if (recentCount < 2 || nameCount < 2) {
        missing.push(lang);
      }
    }
    expect(missing).toEqual([]);
  });
});
