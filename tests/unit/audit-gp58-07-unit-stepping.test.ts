// @vitest-environment jsdom
import { act, createElement, useState, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EdgeModifierSlider } from "@/components/workplane/EdgeModifierPanel";
import { MovableToolPanel } from "@/components/workplane/MovableToolPanel";
import { CompactMeasureField, RangeProperty } from "@/components/workplane/ShapeInspector";
import { setLengthUnit } from "@/lib/measurementUnits";
import { anyFieldWheelStep } from "@/lib/wheelAnyField";
import { setFieldSnapStep, setWheelSettings } from "@/lib/wheelValueStep";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneWorkspaceSettings } from "@/types/layerling";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MM: WorkplaneWorkspaceSettings = { ...DEFAULT_WORKPLANE_WORKSPACE };
const FRAC_IN: WorkplaneWorkspaceSettings = { ...MM, units: "Imperial", scale: "1:1 (inches)", inchFormat: "fraction" };
const DEC_IN: WorkplaneWorkspaceSettings = { ...MM, units: "Imperial", scale: "1:1 (inches)", inchFormat: "decimal" };
const FEET: WorkplaneWorkspaceSettings = { ...MM, units: "Imperial", scale: "1:1 (feet)" };
const METERS: WorkplaneWorkspaceSettings = { ...MM, units: "Metric (Default)", scale: "1:1000 (meters)" };

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  host.className = "workplane-stage";
  document.body.appendChild(host);
  root = createRoot(host);
  setLengthUnit(MM);
  setFieldSnapStep(0);
  setWheelSettings({ fieldStep: 0, dragStep: 0.01, turnStep: 0.1, millimetersPerUnit: 1 });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setLengthUnit(MM);
  setFieldSnapStep(0);
  setWheelSettings({ fieldStep: 0, dragStep: 0.01, turnStep: 0.1, millimetersPerUnit: 1 });
});

describe("Audit gp58-07: fine wheel/arrow stepping and short-range steps across units", () => {
  it("RangeProperty Ctrl+ArrowUp accumulates smoothly in fractional inches instead of getting stuck at rounded display text", () => {
    const commits: number[] = [];
    setLengthUnit(FRAC_IN);
    setWheelSettings({ fieldStep: 0, dragStep: 0.01, turnStep: 0.1, millimetersPerUnit: 25.4 });

    function Harness() {
      const [value, setValue] = useState(25.4);
      return createElement(RangeProperty, {
        id: "width",
        label: "Width",
        value,
        min: 1,
        max: 200,
        step: 0.1,
        workspace: FRAC_IN,
        onChange: (next: number) => {
          commits.push(next);
          setValue(next);
        },
      } as unknown as ComponentProps<typeof RangeProperty>);
    }

    act(() => root.render(createElement(Harness)));
    const input = host.querySelector<HTMLInputElement>("input[type=text]")!;
    act(() => input.focus());
    expect(input.value).toBe("1");

    for (let i = 0; i < 4; i += 1) {
      act(() => {
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", ctrlKey: true, bubbles: true, cancelable: true }));
      });
    }
    // 4 * (1/16 * 0.1) in = 0.025 in = 0.635 mm above 25.4 mm -> 26.035 mm
    expect(commits).toHaveLength(4);
    expect(commits[3]).toBeCloseTo(25.4 + 4 * (1 / 160) * 25.4, 3);
    expect(commits[3]).toBeGreaterThan(commits[0] + 0.4);
  });

  it("CompactMeasureField ArrowUp advances in inches/meters instead of getting stuck, and exposes wheel min/max & inch inputMode", () => {
    const commits: number[] = [];
    setLengthUnit(DEC_IN);
    setWheelSettings({ fieldStep: 0, dragStep: 0.01, turnStep: 0.1, millimetersPerUnit: 25.4 });

    function Harness() {
      const [value, setValue] = useState(25.4);
      return createElement(CompactMeasureField, {
        label: "Height",
        value,
        min: 0,
        max: 50.8,
        workspace: DEC_IN,
        onChange: (next: number) => {
          commits.push(next);
          setValue(next);
        },
      });
    }

    act(() => root.render(createElement(Harness)));
    const input = host.querySelector<HTMLInputElement>("input")!;
    expect(input.inputMode).toBe("text");
    expect(Number(input.dataset.wheelMin)).toBeCloseTo(0, 6);
    expect(Number(input.dataset.wheelMax)).toBeCloseTo(2, 6);

    act(() => input.focus());
    for (let i = 0; i < 3; i += 1) {
      act(() => {
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
      });
    }
    expect(commits).toHaveLength(3);
    expect(commits[2]).toBeGreaterThan(commits[0] + 0.15);
  });

  it("short-range EdgeModifierSlider and RangeProperty do not jump min-to-max in a single notch under meters or feet", () => {
    for (const [workspace, mmPerUnit] of [[METERS, 1000], [FEET, 304.8]] as const) {
      const sliderValues: number[] = [];
      setLengthUnit(workspace);
      setWheelSettings({ fieldStep: 0, dragStep: 0.01, turnStep: 0.1, millimetersPerUnit: mmPerUnit });

      function SliderHarness() {
        const [value, setValue] = useState(0.2);
        return createElement(MovableToolPanel, { className: "x", ariaLabel: "x" }, () =>
          createElement(EdgeModifierSlider, {
            label: "Clearance",
            picture: "clearance",
            min: 0,
            max: 2,
            step: 0.05,
            workspace,
            length: true,
            value,
            onChange: (next: number) => {
              sliderValues.push(next);
              setValue(next);
            },
          }),
        );
      }

      act(() => root.render(createElement(SliderHarness)));
      const input = host.querySelector<HTMLInputElement>("input[type=text]")!;
      act(() => input.focus());
      act(() => {
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
      });
      expect(sliderValues.at(-1)!, `EdgeModifierSlider ${workspace.scale}`).toBeGreaterThan(0.2);
      expect(sliderValues.at(-1)!, `EdgeModifierSlider ${workspace.scale}`).toBeLessThan(2);

      const propValues: number[] = [];
      function PropHarness() {
        const [value, setValue] = useState(0.2);
        return createElement(RangeProperty, {
          id: "gap",
          label: "Gap",
          value,
          min: 0,
          max: 2,
          step: 0.05,
          workspace,
          onChange: (next: number) => {
            propValues.push(next);
            setValue(next);
          },
        } as unknown as ComponentProps<typeof RangeProperty>);
      }

      act(() => root.render(createElement(PropHarness)));
      const propInput = host.querySelector<HTMLInputElement>("input[type=text]")!;
      act(() => propInput.focus());
      act(() => {
        propInput.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
      });
      expect(propValues.at(-1)!, `RangeProperty ${workspace.scale}`).toBeGreaterThan(0.2);
      expect(propValues.at(-1)!, `RangeProperty ${workspace.scale}`).toBeLessThan(2);
    }
  });

  it("anyFieldWheelStep('length') matches SettingsLengthInput steps for meters, feet, decimal inches, and fractional inches", () => {
    setLengthUnit(FRAC_IN);
    setWheelSettings({ fieldStep: 0, dragStep: 0.01, turnStep: 0.1, millimetersPerUnit: 25.4 });
    expect(anyFieldWheelStep("length", undefined, 25.4)).toBeCloseTo(1 / 16, 9);

    setLengthUnit(DEC_IN);
    expect(anyFieldWheelStep("length", undefined, 25.4)).toBeCloseTo(0.1, 9);

    setLengthUnit(FEET);
    setWheelSettings({ fieldStep: 0, dragStep: 0.01, turnStep: 0.1, millimetersPerUnit: 304.8 });
    expect(anyFieldWheelStep("length", undefined, 304.8)).toBeCloseTo(0.1, 9);

    setLengthUnit(METERS);
    setWheelSettings({ fieldStep: 0, dragStep: 0.01, turnStep: 0.1, millimetersPerUnit: 1000 });
    expect(anyFieldWheelStep("length", undefined, 1000)).toBeCloseTo(0.1, 9);
  });
});
