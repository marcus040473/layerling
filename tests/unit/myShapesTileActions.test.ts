import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(path.resolve(__dirname, "../../apps/web/src/app/myShapes.css"), "utf8");

describe("my-shape tile actions layout", () => {
  it("disables pointer-events while hidden, uses RTL-safe inline-end positioning, and re-enables on hover, focus, danger and touch", () => {
    const base = css.match(/\.my-shape-tile-actions\s*\{[^}]+\}/)?.[0] ?? "";
    expect(base).toContain("pointer-events: none;");
    expect(base).toContain("inset-inline-end: 3px;");
    expect(base).not.toContain("top: 50%;");
    expect(base).not.toContain("right: 3px;");
    expect(css).toMatch(/\.my-shape-tile:hover \.my-shape-tile-actions,\s*\.my-shape-tile:focus-within \.my-shape-tile-actions\s*\{[^}]*pointer-events:\s*auto;/);
    expect(css).toMatch(/\.my-shape-tile-actions:has\(\.danger\)\s*\{[^}]*pointer-events:\s*auto;/);
  });

  it("places action buttons in normal flow below the icon in icons-only mode and overrides touch padding-inline-end in standalone rules", () => {
    expect(css).toMatch(/\.shape-menu-icons-only \.my-shape-tile\s*\{[^}]*flex-direction:\s*column;/);
    expect(css).toMatch(/\.shape-menu-icons-only \.my-shape-tile-actions\s*\{[^}]*position:\s*static;/);
    // Standalone rules (never sharing a selector list with :has(), so Firefox 115 keeps the non-:has() fallback).
    expect(css).toMatch(/^\s*\.shape-menu-icons-only \.my-shape-tile \.shape-menu-item\s*\{\s*padding-inline-end:\s*5px;/m);
    expect(css).toMatch(/^\s*\.shape-menu-icons-only \.my-shape-tile \.shape-menu-item:has\(\+ \.my-shape-tile-actions\[data-count\]\)\s*\{\s*padding-inline-end:\s*5px;/m);
  });

  it("applies 20px icons-only button sizing after @media (hover: hover) so desktop does not override it to 22px (Audit gp58-35)", () => {
    const hoverIndex = css.indexOf("@media (hover: hover)");
    const iconsActionIndex = css.indexOf(".shape-menu-icons-only .my-shape-tile-actions .my-shape-tile-action");
    expect(hoverIndex).toBeGreaterThan(-1);
    expect(iconsActionIndex).toBeGreaterThan(hoverIndex);
  });

  it("spans full row in icons-only mode while renaming, confirming delete, or moving to a folder (Audit gp58-35)", () => {
    expect(css).toMatch(/\.shape-menu-icons-only \.my-shape-tile:has\(\.my-shape-rename\)\s*\{[^}]*grid-column:\s*1 \/ -1;/);
    expect(css).toMatch(/\.shape-menu-icons-only \.my-shape-tile:has\(\.danger\)\s*\{[^}]*grid-column:\s*1 \/ -1;/);
    expect(css).toMatch(/\.shape-menu-icons-only \.my-shape-tile:has\(\.my-shape-move-select\)\s*\{[^}]*grid-column:\s*1 \/ -1;/);
  });

  it("keeps base .my-shape-tile-action at 26px so AttachmentsPanel and touch targets stay unchanged", () => {
    const action = css.match(/^\.my-shape-tile-action\s*\{[^}]+\}/m)?.[0] ?? "";
    expect(action).toContain("min-width: 26px;");
    expect(action).toContain("height: 26px;");
  });
});
