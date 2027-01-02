import { afterAll, describe, expect, it } from "vitest";
import { getLanguage, setLanguage, t } from "@/lib/i18n";
import type { Language } from "@/lib/languages";
import type { MessageKey } from "@/lib/messages.en";

const originalLanguage = getLanguage();

afterAll(async () => {
  await setLanguage(originalLanguage, false);
});

describe("GP58-31 post-2.1.0 locale form-of-address consistency", () => {
  const cases: Array<{
    lang: Language;
    key: MessageKey;
    values?: Record<string, string | number>;
    mustContain: string;
    mustNotContain: string;
  }> = [
    { lang: "cs", key: "flexi.lineError.notSeparated", values: { line: 1 }, mustContain: "Prořízněte", mustNotContain: "Prořízni " },
    { lang: "fr", key: "flexi.lineError.notSeparated", values: { line: 1 }, mustContain: "Coupez aussi", mustNotContain: "Coupe aussi" },
    { lang: "ru", key: "flexi.lineError.notSeparated", values: { line: 1 }, mustContain: "Разрежьте", mustNotContain: "Разрежь " },
    { lang: "uk", key: "flexi.lineError.notSeparated", values: { line: 1 }, mustContain: "Розріжте", mustNotContain: "Розріж " },
    { lang: "tr", key: "flexi.lineError.notSeparated", values: { line: 1 }, mustContain: "kesin.", mustNotContain: "kes." },
    { lang: "tr", key: "status.notAddedUndone", mustContain: "aldınız.", mustNotContain: "aldın." },
    { lang: "pt-pt", key: "skadis.cupsNoRoom", mustContain: "escolhe menos ou torna", mustNotContain: "escolha menos" },
    { lang: "pt-pt", key: "skadis.insertNoRoom", mustContain: "torna a parede", mustNotContain: "torne a parede" },
    { lang: "pt-pt", key: "skadis.notchBoxOnlyHint", mustContain: "podes agarrá-lo", mustNotContain: "pode agarrá-lo" },
    { lang: "ro", key: "skadis.insertNoRoom", mustContain: "subțiază-i peretele sau mărește", mustNotContain: "subțiați-i" },
    { lang: "ro", key: "skadis.notchBoxOnlyHint", mustContain: "o poți apuca", mustNotContain: "o puteți apuca" },
    { lang: "he", key: "flexi.lineError.notSeparated", values: { line: 1 }, mustContain: "יש לחתוך", mustNotContain: ". חתוך גם" },
    { lang: "he", key: "status.texturedLidGroupNotRebuilt", mustContain: "הסירו את הטקסטורה, שנו את גודל הקופסה והניחו", mustNotContain: "הסר את הטקסטורה" },
    { lang: "he", key: "status.notAddedUndone", mustContain: "ביטלתם צעד", mustNotContain: "ביטלת צעד" },
  ];

  it.each(cases)("$lang $key uses the locale's consistent form of address via editor t()", async ({ lang, key, values, mustContain, mustNotContain }) => {
    await setLanguage(lang, false);
    const rendered = t(key, values);
    expect(rendered).toContain(mustContain);
    expect(rendered).not.toContain(mustNotContain);
  });
});
