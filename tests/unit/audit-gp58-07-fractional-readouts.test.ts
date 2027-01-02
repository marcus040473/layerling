// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ScalePercentPanel, type ScalePercentSettings } from "@/components/workplane/ScalePercentPanel";
import { PointCoordinateField } from "@/components/workplane/ViewportOverlays";
import { formatSectionOffsetDisplay, sectionWheelStart } from "@/components/WorkplaneViewport";
import { parseLengthInput } from "@/lib/measurementUnits";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneWorkspaceSettings } from "@/types/layerling";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MM: WorkplaneWorkspaceSettings = { ...DEFAULT_WORKPLANE_WORKSPACE };
const FRAC_IN: WorkplaneWorkspaceSettings = { ...MM, units: "Imperial", scale: "1:1 (inches)", inchFormat: "fraction", accuracy: 2 };
const DEC_IN: WorkplaneWorkspaceSettings = { ...MM, units: "Imperial", scale: "1:1 (inches)", inchFormat: "decimal", accuracy: 2 };
const METERS: WorkplaneWorkspaceSettings = { ...MM, units: "Metric (Default)", scale: "1:1000 (meters)", accuracy: 2 };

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

describe("Audit gp58-07: fractional inches and small-value precision in ScalePercentPanel and PointCoordinateField", () => {
  it("ScalePercentPanel does not round valid small scaled sizes to 0 in fractional inches or 0.00 in meters", () => {
    const baseSettings: ScalePercentSettings = {
      percent: 100,
      mode: "together",
      by: "scale",
      ratio: 220,
      useRealSize: false,
      realSize: 16000,
      axis: "height",
    };

    // 30 mm at Z 1:220 = 0.136 mm (< 1/128 in = 0.198 mm)
    act(() => root.render(createElement(ScalePercentPanel, {
      targetName: "Box",
      count: 1,
      selectionSize: { width: 30, depth: 30, height: 30 },
      settings: baseSettings,
      workspace: FRAC_IN,
      error: null,
      onChange: () => {},
      onApply: () => {},
      onCancel: () => {},
    })));
    const fracText = host.querySelector(".model-scale-result")?.textContent ?? "";
    expect(fracText).not.toContain("0 × 0 × 0 in");

    // 2 mm at 1:1 in meters = 0.002 m (< 0.005 m)
    act(() => root.render(createElement(ScalePercentPanel, {
      targetName: "Box",
      count: 1,
      selectionSize: { width: 2, depth: 2, height: 2 },
      settings: { ...baseSettings, ratio: 1 },
      workspace: METERS,
      error: null,
      onChange: () => {},
      onApply: () => {},
      onCancel: () => {},
    })));
    const meterText = host.querySelector(".model-scale-result")?.textContent ?? "";
    expect(meterText).not.toContain("0.00 × 0.00 × 0.00 m");
    expect(meterText).toContain("0.002");
  });

  it("PointCoordinateField formats fractional inches and updates when inchFormat toggles between fraction and decimal", () => {
    act(() => root.render(createElement(PointCoordinateField, {
      label: "X",
      value: 38.1,
      workspace: FRAC_IN,
      onCommit: () => {},
    })));
    const input = host.querySelector<HTMLInputElement>("input")!;
    expect(input.value).toBe("1½");

    act(() => input.focus());
    act(() => root.render(createElement(PointCoordinateField, {
      label: "X",
      value: 38.1,
      workspace: DEC_IN,
      onCommit: () => {},
    })));
    expect(input.value).toBe("1.50");
  });

  it("formatSectionOffsetDisplay shows fractional inches and keeps sub-mm precision in meters", () => {
    expect(formatSectionOffsetDisplay(1.5, FRAC_IN)).toBe("1½");
    expect(formatSectionOffsetDisplay(0.004, FRAC_IN)).toBe("0.004");
    expect(formatSectionOffsetDisplay(1.5, DEC_IN)).toBe("1.5");
    expect(formatSectionOffsetDisplay(0.0005, METERS)).toBe("0.0005");
    expect(formatSectionOffsetDisplay(10, MM)).toBe("10");
  });

  it("fine notches of the wheel in the section field go on although the fraction shown rounds to 1/64", () => {
    const notch = 1 / 160;
    let wheelValue: number | null = null;
    let shown = formatSectionOffsetDisplay(1, FRAC_IN);
    for (let turn = 0; turn < 10; turn += 1) {
      wheelValue = sectionWheelStart({ parsed: parseLengthInput(shown, FRAC_IN), edited: false, wheelValue, offsetDisplay: 1 }) + notch;
      shown = formatSectionOffsetDisplay(wheelValue, FRAC_IN);
    }
    expect(wheelValue).toBeCloseTo(1.0625, 9);
    // What was typed still counts, and a field only opened starts from the exact value behind its reading.
    expect(sectionWheelStart({ parsed: 2, edited: true, wheelValue: null, offsetDisplay: 1 })).toBe(2);
    expect(sectionWheelStart({ parsed: 1.5, edited: false, wheelValue: null, offsetDisplay: 1.503 })).toBe(1.503);
  });
});
