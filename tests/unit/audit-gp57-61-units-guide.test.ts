import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..", "..");
const guideRoot = join(root, "docs", "guide");
const LANGUAGES = readdirSync(guideRoot).filter((name) => name !== "images" && statSync(join(guideRoot, name)).isDirectory()).sort();
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

describe("audit gp57-61: Tool insert units and sketch mm | in switch in guide", () => {
  it("does not claim Tool insert custom sheet size or SVG drawing width are mm-only (EN and DE)", () => {
    const en = read("docs/guide/en/09-threads-and-mechanics.md");
    expect(en).not.toContain("{{ui:toolInsert.paper.custom}} with its two sides in mm");
    expect(en).not.toContain("{{ui:toolInsert.drawingWidth}} sets how wide the whole drawing is in mm");
    expect(en).not.toContain("from a photo or from an SVG drawing; {{ui:toolInsert.browse}} takes either");

    const de = read("docs/guide/de/09-threads-and-mechanics.md");
    expect(de).not.toContain("{{ui:toolInsert.paper.custom}} mit seinen zwei Seiten in mm");
    expect(de).not.toContain("{{ui:toolInsert.drawingWidth}} legt fest, wie breit die ganze Zeichnung in mm ist");
    expect(de).not.toContain("aus einem Foto oder aus einer SVG-Zeichnung; {{ui:toolInsert.browse}} nimmt beides");
  });

  it("documents the mm | in unit switch in sketch mode (07-sketches.md and 02-view-and-workplane.md, all 28 languages)", () => {
    for (const lang of LANGUAGES) {
      const sketch = read(`docs/guide/${lang}/07-sketches.md`);
      expect(sketch, `${lang}/07-sketches.md`).toContain("**mm | in**");
    }
    const enView = read("docs/guide/en/02-view-and-workplane.md");
    const enLine = enView.split(/\r?\n/).find((l) => l.includes("{{icon:BrickUnitIcon}}")) ?? "";
    expect(enLine).toMatch(/sketch/i);

    const deView = read("docs/guide/de/02-view-and-workplane.md");
    const deLine = deView.split(/\r?\n/).find((l) => l.includes("{{icon:BrickUnitIcon}}")) ?? "";
    expect(deLine).toMatch(/Skizze/i);
  });
});
