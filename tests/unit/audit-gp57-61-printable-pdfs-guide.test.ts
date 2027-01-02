import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..", "..");
const guideRoot = join(root, "docs", "guide");
const LANGUAGES = readdirSync(guideRoot).filter((name) => name !== "images" && statSync(join(guideRoot, name)).isDirectory()).sort();

const read = (rel: string) => readFileSync(join(root, rel), "utf8");

describe("audit gp57-61: printable PDFs documented where the program offers them", () => {
  it("mentions PDFs in the footer description and no longer places Logos directly beside Facebook (all 28 languages)", () => {
    for (const lang of LANGUAGES) {
      const text = read(`docs/guide/${lang}/01-getting-started.md`);
      const footerIdx = text.indexOf("{{ui:dashboard.sponsor}}");
      expect(footerIdx, lang).toBeGreaterThan(-1);
      const footerPara = text.slice(footerIdx, text.indexOf("\n\n", footerIdx));
      expect(footerPara, `${lang}/01-getting-started.md`).toContain("**PDFs**");
      expect(footerPara, `${lang}/01-getting-started.md`).toContain("**Logos**");
    }
    expect(read("docs/guide/en/01-getting-started.md")).not.toContain("**Logos**, beside **Facebook**");
    expect(read("docs/guide/de/01-getting-started.md")).not.toContain("**Logos** steht auf der Startseite neben **Facebook**");
  });

  it("documents the printable PDFs page and the Tools, settings & shortcuts PDF button in shortcuts, settings and FAQ (all 28 languages)", () => {
    for (const lang of LANGUAGES) {
      const shortcuts = read(`docs/guide/${lang}/13-shortcuts.md`);
      expect(shortcuts, `${lang}/13-shortcuts.md`).toContain("{{ui:workspace.toolsCatalogue}}");
      expect(shortcuts, `${lang}/13-shortcuts.md`).toContain("**PDFs**");
      const settings = read(`docs/guide/${lang}/02-view-and-workplane.md`);
      expect(settings, `${lang}/02-view-and-workplane.md`).toContain("{{ui:workspace.toolsCatalogue}}");
      const faq = read(`docs/guide/${lang}/18-faq.md`);
      expect(faq, `${lang}/18-faq.md`).toContain("pdfs.html");
    }
  });

  it("links the printable PDFs hub in README.md and README.de.md", () => {
    expect(read("README.md")).toContain("https://layerling.com/pdfs.html");
    expect(read("README.de.md")).toContain("https://layerling.com/pdfs.html?lang=de");
  });
});
