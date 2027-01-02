import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
// @ts-expect-error the guide build is a plain .mjs module
import { loadMessages, loadValues, readChapters, readGuideIcons, readToolIcons, renderBlocks, renderInline } from "../../scripts/build-guide.mjs";

vi.setConfig({ testTimeout: 30_000 });

const root = join(__dirname, "..", "..");
const guideRoot = join(root, "docs", "guide");
const LANGUAGES = readdirSync(guideRoot).filter((name) => name !== "images" && statSync(join(guideRoot, name)).isDirectory()).sort();

describe("audit gp57-61: no raw {placeholder} leaks in rendered guide pages", () => {
  it("strips bracketed ({unit}) and expands {{ui:key|value}} for non-count placeholders", async () => {
    const messages = await loadMessages("en");
    const ctx = { language: "en", messages, values: {}, toolIcons: {}, icons: {}, references: { uiKeys: new Set<string>(), shots: new Set<string>(), chapters: new Set<string>() } };
    expect(renderInline("{{ui:toolInsert.drawingWidth}}", ctx)).toBe('<strong class="ui">“Width of the drawing”</strong>');
    expect(renderInline("{{ui:referenceImage.distance}}", ctx)).toBe('<strong class="ui">“Real distance”</strong>');
    expect(renderInline("{{ui:workspace.overhangAngle|45}}", ctx)).toBe('<strong class="ui">“Mark overhangs from 45°”</strong>');
    expect(renderInline("{{ui:inspector.gearPairKeep|…}}", ctx)).toBe('<strong class="ui">“Keep …, fit the other”</strong>');
    expect(() => renderInline("{{ui:workspace.overhangAngle}}", ctx)).toThrow(/workspace\.overhangAngle/);
  });

  it("renders zero raw {placeholder} tokens outside <code> in any chapter of any of the 28 languages", async () => {
    const values = await loadValues();
    const toolIcons = await readToolIcons();
    const icons = await readGuideIcons((await readChapters("en")).map((chapter: { body: string }) => chapter.body));
    const leaks: string[] = [];
    for (const language of LANGUAGES) {
      const messages = await loadMessages(language);
      for (const chapter of (await readChapters(language)) as Array<{ file: string; body: string }>) {
        const ctx = { language, messages, values, toolIcons, icons, imageSize: () => null, shortcutsHtml: "", references: { uiKeys: new Set<string>(), shots: new Set<string>(), chapters: new Set<string>() } };
        const { html } = renderBlocks(chapter.body, ctx);
        const plain = html.replace(/<code[^>]*>[\s\S]*?<\/code>/g, "");
        const matches = [...plain.matchAll(/\{[a-zA-Z_][a-zA-Z0-9_]*\}/g)].map((match) => match[0]);
        if (matches.length) leaks.push(`${language}/${chapter.file}: ${[...new Set(matches)].join(", ")}`);
      }
    }
    expect(leaks).toEqual([]);
  });
});
