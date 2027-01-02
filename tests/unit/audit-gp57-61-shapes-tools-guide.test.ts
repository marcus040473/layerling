import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_THREAD_DIAMETER, MAX_THREAD_QUALITY, THREAD_DIAMETER_SLIDER_MAX } from "@/lib/threadDiameterLimits";

const root = join(__dirname, "..", "..");
const guideRoot = join(root, "docs", "guide");
const LANGUAGES = readdirSync(guideRoot).filter((name) => name !== "images" && statSync(join(guideRoot, name)).isDirectory()).sort();
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

describe("audit gp57-61: Light letters without cover, Roof gutter shapes/pipes, and 500 mm threads in guide", () => {
  it("documents Light letters without a cover ({{ui:lightLetters.cover.none}}) in all 28 languages", () => {
    for (const lang of LANGUAGES) {
      const text = read(`docs/guide/${lang}/08-text.md`);
      expect(text, `${lang}/08-text.md`).toContain("{{ui:lightLetters.cover.none}}");
    }
  });

  it("documents Roof gutter shapes (half round/box) and hollow downpipe in all 28 languages", () => {
    for (const lang of LANGUAGES) {
      const text = read(`docs/guide/${lang}/06-edges-and-hollowing.md`);
      expect(text, `${lang}/06-edges-and-hollowing.md`).toContain("{{ui:moulding.gutterShape}}");
      expect(text, `${lang}/06-edges-and-hollowing.md`).toContain("{{ui:moulding.gutterShape.round}}");
      expect(text, `${lang}/06-edges-and-hollowing.md`).toContain("{{ui:moulding.gutterShape.box}}");
      expect(text, `${lang}/06-edges-and-hollowing.md`).toContain("{{ui:moulding.pipeHollow}}");
    }
  });

  it("documents typed thread diameter up to 500 mm (slider 160 mm) and Quality up to 180 in all 28 languages", () => {
    for (const lang of LANGUAGES) {
      const text = read(`docs/guide/${lang}/09-threads-and-mechanics.md`);
      const threadSection = text.slice(0, text.indexOf("## Gears") > 0 ? text.indexOf("## Gears") : text.indexOf("{{ui:shape.gear}}"));
      expect(threadSection, `${lang}/09-threads-and-mechanics.md`).toContain(String(MAX_THREAD_DIAMETER));
      expect(threadSection, `${lang}/09-threads-and-mechanics.md`).toContain(String(THREAD_DIAMETER_SLIDER_MAX));
      expect(threadSection, `${lang}/09-threads-and-mechanics.md`).toContain(String(MAX_THREAD_QUALITY));
    }
  });
});
