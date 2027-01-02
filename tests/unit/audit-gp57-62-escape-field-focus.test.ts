// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { MovableToolPanel } from "@/components/workplane/MovableToolPanel";
import { escapeWasHandled } from "@/lib/escapeHandled";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

describe("Audit gp57-62: Escape leaving a field keeps focus on the tool panel", () => {
  it("moves focus from an input, textarea, or select to the panel instead of dropping it to document.body", () => {
    host = document.createElement("div");
    host.className = "workplane-stage";
    document.body.appendChild(host);
    root = createRoot(host);

    act(() => {
      root!.render(
        createElement(
          MovableToolPanel,
          { className: "light-letters-panel", ariaLabel: "Light letters" },
          () => [
            createElement("input", { key: "i", type: "text", defaultValue: "OPEN" }),
            createElement("textarea", { key: "t", defaultValue: "HELLO" }),
            createElement("select", { key: "s" }, createElement("option", null, "A4")),
          ],
        ),
      );
    });

    const panel = host.querySelector<HTMLElement>("aside")!;
    for (const selector of ["input", "textarea", "select"]) {
      const field = host.querySelector<HTMLElement>(selector)!;
      field.focus();
      expect(document.activeElement).toBe(field);

      const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      act(() => {
        field.dispatchEvent(event);
      });

      expect(escapeWasHandled(event)).toBe(true);
      expect(document.activeElement).toBe(panel);
    }
  });
});
