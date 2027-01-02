// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LayerCheckPanel, LAYER_VIEW_DEFAULTS, type LayerCheckToolState } from "@/components/workplane/LayerCheckPanel";
import { SupportRibPanel } from "@/components/workplane/SupportRibPanel";
import { DEFAULT_LAYER_CHECK } from "@/lib/layerCheck";
import { DEFAULT_SUPPORT_RIB } from "@/lib/supportRib";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneWorkspaceSettings } from "@/types/layerling";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MM: WorkplaneWorkspaceSettings = { ...DEFAULT_WORKPLANE_WORKSPACE };
const INCH: WorkplaneWorkspaceSettings = { ...MM, units: "Imperial", scale: "1:1 (inches)", inchFormat: "fraction", accuracy: 2 };

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function layerCheckState(layerHeight: number): LayerCheckToolState {
  return {
    settings: { ...DEFAULT_LAYER_CHECK, layerHeight },
    result: null,
    running: false,
    progress: 0,
    stopped: false,
    error: null,
    checked: null,
    scopeIds: null,
    activeId: null,
    request: 0,
    filterKind: "",
    filterPart: "",
    view: LAYER_VIEW_DEFAULTS,
  };
}

describe("Audit gp58-07: sub-mm precision and mm preset labels in LayerCheckPanel and SupportRibPanel", () => {
  it("LayerCheckPanel distinguishes 0.16, 0.20, and 0.28 mm layer heights in inches and labels mm presets in non-mm units", () => {
    const shownFor = (layerHeight: number, workspace: WorkplaneWorkspaceSettings) => {
      act(() => root.render(createElement(LayerCheckPanel, {
        scope: "Box",
        state: layerCheckState(layerHeight),
        workspace,
        stale: false,
        onChange: () => {},
        onCheck: () => {},
        onStop: () => {},
        onFinding: () => {},
        onStep: () => {},
        onAction: () => {},
        onFilter: () => {},
        onView: () => {},
        onClose: () => {},
      })));
      return host.querySelector<HTMLInputElement>("input[type=text]")!.value;
    };

    const shown = [0.16, 0.2, 0.28].map((h) => shownFor(h, INCH));
    expect(shown).toEqual(["0.0063", "0.0079", "0.011"]);

    const presetTexts = Array.from(host.querySelectorAll<HTMLButtonElement>(".layer-check-presets button")).map((b) => b.textContent);
    expect(presetTexts.every((text) => text?.includes("mm"))).toBe(true);

    shownFor(0.2, MM);
    const mmPresetTexts = Array.from(host.querySelectorAll<HTMLButtonElement>(".layer-check-presets button")).map((b) => b.textContent);
    expect(mmPresetTexts.every((text) => !text?.includes("mm"))).toBe(true);
  });

  it("SupportRibPanel keeps sub-mm precision for nozzle, layerHeight, and firstLayer in inches", () => {
    act(() => root.render(createElement(SupportRibPanel, {
      targetName: "Box",
      step: "pick",
      settings: { ...DEFAULT_SUPPORT_RIB, nozzle: 0.4, layerHeight: 0.2, firstLayer: 0.2 },
      workspace: INCH,
      face: null,
      plan: null,
      problem: null,
      busy: false,
      onChange: () => {},
      onRepick: () => {},
      onApply: () => {},
      onCancel: () => {},
    })));
    const inputs = Array.from(host.querySelectorAll<HTMLInputElement>("input[type=text]"));
    // First three inputs are nozzle (0.4 mm), layerHeight (0.2 mm), firstLayer (0.2 mm)
    expect(inputs[0].value).toBe("0.0157");
    expect(inputs[1].value).toBe("0.0079");
    expect(inputs[2].value).toBe("0.0079");
  });
});
