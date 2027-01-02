import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const GUIDE_ROOT = join(process.cwd(), "docs", "guide");
const GUIDE_LANGS = readdirSync(GUIDE_ROOT)
  .filter((name) => existsSync(join(GUIDE_ROOT, name, "19-features.md")))
  .sort();

function features(lang: string): string {
  return readFileSync(join(GUIDE_ROOT, lang, "19-features.md"), "utf8");
}

describe("audit gp57-61: 19-features.md covers 2.1 additions across all 28 languages", () => {
  it("lists new 2.1 shapes, tools, and options with UI keys in all 28 languages", () => {
    const requiredTokens = [
      "{{ui:moulding.profile.gutter}}",
      "{{ui:pipeFitting.type.cross}}",
      "{{ui:pipeFitting.type.doubleWye}}",
      "{{ui:pipeFitting.type.doubleElbow}}",
      "{{ui:cookieCutter.support.stamp}}",
      "{{ui:shape.channelTee}}",
      "{{ui:prop.diameter}}",
      "{{ui:prop.screwHoleBridge}}",
      "**PDFs**",
    ];
    const missing: string[] = [];
    for (const lang of GUIDE_LANGS) {
      const md = features(lang);
      for (const token of requiredTokens) {
        if (!md.includes(token)) {
          missing.push(`${lang}: missing ${token}`);
        }
      }
      if (!/500\s*(?:mm|мм|مم|מ״מ)/u.test(md)) {
        missing.push(`${lang}: missing 500 mm thread diameter`);
      }
    }
    expect(GUIDE_LANGS.length).toBe(28);
    expect(missing).toEqual([]);
  });

  it("mentions ribbon arrow, hidden build plates, Wall-System hooks/compartments, and multicolour section view in EN and DE", () => {
    const en = features("en");
    const de = features("de");

    expect(en).toMatch(/small arrow.*buttons you took out/i);
    expect(de).toMatch(/kleiner Pfeil.*herausgenommenen Knöpfe/i);

    expect(en).toMatch(/eye beside a plate.*Shift\+click/i);
    expect(de).toMatch(/Auge neben dem Namen einer Platte.*Umschalt\+Klick/i);

    expect(en).toMatch(/Nordic Board.*hooks on its back/i);
    expect(en).toMatch(/Nordic Box.*compartments of different widths/i);
    expect(de).toMatch(/Nordic Board.*Rückseite Haken/i);
    expect(de).toMatch(/Nordic Box.*Fächer unterschiedlicher Breite/i);

    expect(en).toMatch(/multicolour group.*cut surface.*own colour/i);
    expect(de).toMatch(/mehrfarbigen Gruppe.*Schnittfläche.*eigenen Farbe/i);
  });
});
