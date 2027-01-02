import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(path.resolve(__dirname, "../../apps/web/src/app/myShapes.css"), "utf8");

describe("my-shape tile actions layout", () => {
  it("disables pointer-events while hidden and re-enables them on hover, focus, danger and touch", () => {
    const base = css.match(/\.my-shape-tile-actions\s*\{[^}]+\}/)?.[0] ?? "";
    expect(base).toContain("pointer-events: none;");
    expect(base).not.toContain("top: 50%;");
    expect(css).toMatch(/\.my-shape-tile:hover \.my-shape-tile-actions,\s*\.my-shape-tile:focus-within \.my-shape-tile-actions\s*\{[^}]*pointer-events:\s*auto;/);
    expect(css).toMatch(/\.my-shape-tile-actions:has\(\.danger\)\s*\{[^}]*pointer-events:\s*auto;/);
  });

  it("places action buttons in normal flow below the icon in icons-only mode and overrides touch padding-right", () => {
    expect(css).toMatch(/\.shape-menu-icons-only \.my-shape-tile\s*\{[^}]*flex-direction:\s*column;/);
    expect(css).toMatch(/\.shape-menu-icons-only \.my-shape-tile-actions\s*\{[^}]*position:\s*static;/);
    expect(css).toMatch(/\.shape-menu-icons-only \.my-shape-tile \.shape-menu-item:has\(\+ \.my-shape-tile-actions\[data-count\]\)\s*\{[^}]*padding-right:\s*5px;/);
  });

  it("keeps base .my-shape-tile-action at 26px so AttachmentsPanel and touch targets stay unchanged", () => {
    const action = css.match(/^\.my-shape-tile-action\s*\{[^}]+\}/m)?.[0] ?? "";
    expect(action).toContain("min-width: 26px;");
    expect(action).toContain("height: 26px;");
  });
});
