// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EdgeModifierPanel } from "@/components/workplane/EdgeModifierPanel";
import { SplitPanel } from "@/components/workplane/SplitPanel";
import { escapeWasHandled } from "@/lib/escapeHandled";
import { NO_SPLIT_ROTATION } from "@/lib/modelSplit";
import { splitConnectorDefaults } from "@/lib/splitConnectors";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let windowListener: ((event: KeyboardEvent) => void) | null = null;

afterEach(() => {
  if (windowListener) {
    window.removeEventListener("keydown", windowListener);
    windowListener = null;
  }
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function mountWithEditorEscape(element: React.ReactElement, onClose: () => void) {
  host = document.createElement("div");
  host.className = "workplane-stage";
  document.body.appendChild(host);
  // Mirror LayerlingEditor's window Escape cascade: close the active tool panel only when Escape was not handled.
  windowListener = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.isComposing || escapeWasHandled(event)) return;
    event.preventDefault();
    onClose();
  };
  window.addEventListener("keydown", windowListener);
  root = createRoot(host);
  act(() => {
    root!.render(element);
  });
  return host;
}

function typeInto(input: HTMLInputElement, value: string) {
  act(() => {
    input.focus();
  });
  expect(document.activeElement).toBe(input);
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function pressEscapeOnFocused() {
  const target = (document.activeElement as HTMLElement | null) ?? document.body;
  const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

describe("Audit gp58-16: Escape in EdgeModifierPanel and SplitPanel number fields keeps focus on the panel", () => {
  it("EdgeModifierPanel: first Escape reverts the radius and moves focus to the panel; second Escape closes", () => {
    const onAmountChange = vi.fn();
    const onCancel = vi.fn();
    const container = mountWithEditorEscape(
      createElement(EdgeModifierPanel, {
        kind: "fillet",
        amount: 2,
        maxAmount: 10,
        chamferAngle: 45,
        quality: "standard",
        sharpAngle: 30,
        workspace: DEFAULT_WORKPLANE_WORKSPACE,
        tangentChain: true,
        onlyVisibleEdges: false,
        preserveEdgeSize: true,
        targetName: "Box",
        groupedCount: 1,
        appliedFeatureCount: 0,
        reversibleFeatureCount: 0,
        historyOptions: [],
        selectedCount: 1,
        availableCount: 12,
        busy: false,
        prepared: true,
        error: null,
        onAmountChange,
        onChamferAngleChange: vi.fn(),
        onKindChange: vi.fn(),
        onQualityChange: vi.fn(),
        onSharpAngleChange: vi.fn(),
        onTangentChainChange: vi.fn(),
        onOnlyVisibleEdgesChange: vi.fn(),
        onPreserveEdgeSizeChange: vi.fn(),
        onSelectAll: vi.fn(),
        onSelectTop: vi.fn(),
        onSelectBottom: vi.fn(),
        onSelectVertical: vi.fn(),
        onSelectHorizontal: vi.fn(),
        onClear: vi.fn(),
        onRemoveFeature: vi.fn(),
        onApply: vi.fn(),
        onCancel,
      }),
      onCancel,
    );

    const panel = container.querySelector<HTMLElement>("aside")!;
    const input = container.querySelector<HTMLInputElement>(".edge-modifier-slider input[type=text]")!;
    const original = input.value;

    typeInto(input, "9.5");
    expect(input.value).toBe("9.5");

    // 1st Escape: revert value, blur field, move focus to panel (NOT document.body), do not close.
    const first = pressEscapeOnFocused();
    expect(escapeWasHandled(first)).toBe(true);
    expect(input.value).toBe(original);
    expect(onAmountChange).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(panel);
    expect(onCancel).not.toHaveBeenCalled();

    // 2nd Escape from the focused panel: unhandled by panel, closes the tool window.
    const second = pressEscapeOnFocused();
    expect(escapeWasHandled(second)).toBe(false);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("SplitPanel: position, face-offset, rotation, and slider number fields all move focus to the panel on 1st Escape and close on 2nd Escape", () => {
    const cases: Array<{ name: string; selector: string; typed: string }> = [
      {
        name: "position field",
        selector: ".split-position-control:not(.split-rotation-control) input[type=text]",
        typed: "77",
      },
      {
        name: "face-offset field",
        selector: ".split-position-face input[type=text]",
        typed: "-25",
      },
      {
        name: "rotation field",
        selector: ".split-rotation-control input[type=text]",
        typed: "45",
      },
      {
        name: "connector slider field",
        selector: ".edge-modifier-slider input[type=text]",
        typed: "9.5",
      },
    ];

    for (const { name, selector, typed } of cases) {
      if (windowListener) {
        window.removeEventListener("keydown", windowListener);
        windowListener = null;
      }
      act(() => root?.unmount());
      host?.remove();
      root = null;
      host = null;

      const onPositionChange = vi.fn();
      const onRotationChange = vi.fn();
      const onConnectorsChange = vi.fn();
      const onCancel = vi.fn();
      const container = mountWithEditorEscape(
        createElement(SplitPanel, {
          axis: "y",
          rotation: NO_SPLIT_ROTATION,
          position: 10,
          facePosition: 10,
          min: 0,
          max: 200,
          targetCount: 1,
          workspace: DEFAULT_WORKPLANE_WORKSPACE,
          busy: false,
          error: null,
          picking: false,
          connectors: { ...splitConnectorDefaults(null), kind: "dowels" },
          connectorPreview: { state: "idle" },
          onPickToggle: vi.fn(),
          onAxisChange: vi.fn(),
          onAlignToWorkplane: vi.fn(),
          onRotationChange,
          onPositionChange,
          onConnectorsChange,
          onApply: vi.fn(),
          onCancel,
        }),
        onCancel,
      );

      const panel = container.querySelector<HTMLElement>("aside")!;
      const input = container.querySelector<HTMLInputElement>(selector)!;
      expect(input, name).not.toBeNull();
      const original = input.value;

      typeInto(input, typed);
      expect(input.value, name).toBe(typed);

      // 1st Escape: revert value, keep focus on enclosing panel, do not close.
      const first = pressEscapeOnFocused();
      expect(escapeWasHandled(first), name).toBe(true);
      expect(input.value, name).toBe(original);
      expect(document.activeElement, name).toBe(panel);
      expect(onPositionChange, name).not.toHaveBeenCalled();
      expect(onRotationChange, name).not.toHaveBeenCalled();
      expect(onConnectorsChange, name).not.toHaveBeenCalled();
      expect(onCancel, name).not.toHaveBeenCalled();

      // 2nd Escape: closes panel.
      const second = pressEscapeOnFocused();
      expect(escapeWasHandled(second), name).toBe(false);
      expect(onCancel, name).toHaveBeenCalledTimes(1);
    }
  });
});
