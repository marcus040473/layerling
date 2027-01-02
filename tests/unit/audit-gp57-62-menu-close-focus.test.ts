// @vitest-environment jsdom
import { act, createElement, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShapeMenuPanel } from "@/components/workplane/ShapeMenuPanel";
import { useToolbarCollapse } from "@/components/workplane/useToolbarCollapse";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.restoreAllMocks();
});

function FoldedToolbarHarness() {
  const ref = useRef<HTMLDivElement>(null);
  useToolbarCollapse(ref, true);
  return createElement(
    "div",
    { ref },
    createElement(
      "div",
      { className: "toolbar-section", "data-group": "file", "data-collapsed": "", "data-open": "start" },
      createElement("button", { type: "button", "data-collapse-trigger": "" }, "File"),
      createElement(
        "div",
        { className: "toolbar-section-tools" },
        createElement("button", { type: "button", className: "inner-export" }, "Export"),
      ),
    ),
  );
}

describe("Audit gp57-62: closing a folded ribbon group or shape menu restores trigger focus", () => {
  it("moves focus from an inner button back to [data-collapse-trigger] when Escape closes a folded ribbon group", () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(createElement(FoldedToolbarHarness)));

    const section = host.querySelector<HTMLElement>(".toolbar-section")!;
    section.setAttribute("data-collapsed", "");
    section.setAttribute("data-open", "start");
    const trigger = host.querySelector<HTMLButtonElement>("[data-collapse-trigger]")!;
    const inner = host.querySelector<HTMLButtonElement>(".inner-export")!;
    inner.focus();
    expect(document.activeElement).toBe(inner);

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });

    expect(section.hasAttribute("data-open")).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it("moves focus back to .shape-menu-trigger when ShapeMenuPanel unmounts while holding focus", () => {
    host = document.createElement("div");
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "shape-menu-trigger";
    host.appendChild(trigger);
    const panelHost = document.createElement("div");
    host.appendChild(panelHost);
    document.body.appendChild(host);
    root = createRoot(panelHost);

    act(() => {
      root!.render(
        createElement(
          ShapeMenuPanel,
          { title: "Shapes", helpSection: "shapes", pinned: false, onTogglePinned: vi.fn() },
          createElement("button", { type: "button", className: "shape-choice" }, "Light letters"),
        ),
      );
    });

    const choice = panelHost.querySelector<HTMLButtonElement>(".shape-choice")!;
    choice.focus();
    expect(document.activeElement).toBe(choice);

    act(() => root!.render(null));
    expect(document.activeElement).toBe(trigger);
  });

  it("moves focus to [data-favorite-id='shapes-panel'] on unmount when Shapes is hidden from the ribbon", () => {
    host = document.createElement("div");
    const favTrigger = document.createElement("button");
    favTrigger.type = "button";
    favTrigger.setAttribute("data-favorite-id", "shapes-panel");
    host.appendChild(favTrigger);
    const panelHost = document.createElement("div");
    host.appendChild(panelHost);
    document.body.appendChild(host);
    root = createRoot(panelHost);

    act(() => {
      root!.render(
        createElement(
          ShapeMenuPanel,
          { title: "Shapes", helpSection: "shapes", pinned: false, onTogglePinned: vi.fn() },
          createElement("button", { type: "button", className: "shape-choice" }, "Box"),
        ),
      );
    });

    const choice = panelHost.querySelector<HTMLButtonElement>(".shape-choice")!;
    choice.focus();
    act(() => root!.render(null));
    expect(document.activeElement).toBe(favTrigger);
  });

  it("does not steal focus from a folded group's visible [data-collapse-action] button on pointerout", () => {
    vi.useFakeTimers();
    try {
      function ActionHarness() {
        const ref = useRef<HTMLDivElement>(null);
        useToolbarCollapse(ref, true);
        return createElement(
          "div",
          { ref },
          createElement(
            "div",
            { className: "toolbar-section", "data-group": "history", "data-collapsed": "" },
            createElement(
              "div",
              { className: "toolbar-section-tools toolbar-collapse-box" },
              createElement(
                "span",
                { className: "toolbar-collapse-anchor" },
                createElement("button", { type: "button", className: "undo-action", "data-collapse-action": "" }, "Undo"),
                createElement("button", { type: "button", className: "collapse-tab", "data-collapse-trigger": "" }, "History"),
              ),
            ),
            createElement("div", { className: "toolbar-section-tools" }, createElement("button", { type: "button" }, "Redo")),
          ),
        );
      }
      host = document.createElement("div");
      document.body.appendChild(host);
      root = createRoot(host);
      act(() => root!.render(createElement(ActionHarness)));

      const section = host.querySelector<HTMLElement>(".toolbar-section")!;
      section.setAttribute("data-collapsed", "");
      const undo = host.querySelector<HTMLButtonElement>(".undo-action")!;
      undo.focus();
      expect(document.activeElement).toBe(undo);

      act(() => {
        undo.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse", relatedTarget: document.body }));
        vi.advanceTimersByTime(500);
      });

      expect(document.activeElement).toBe(undo);
    } finally {
      vi.useRealTimers();
    }
  });
});
