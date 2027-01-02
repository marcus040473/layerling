// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ExtrudeHeightField, SketchImageRange } from "@/components/SketchWorkspace";
import { setLengthUnit } from "@/lib/measurementUnits";
import { MAX_SKETCH_EXTRUDE_HEIGHT, MIN_SKETCH_EXTRUDE_HEIGHT } from "@/lib/sketchExtrudeHeight";
import { wheelableField } from "@/lib/wheelAnyField";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneWorkspaceSettings } from "@/types/layerling";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MM: WorkplaneWorkspaceSettings = { ...DEFAULT_WORKPLANE_WORKSPACE };
const FRAC_IN: WorkplaneWorkspaceSettings = { ...MM, units: "Imperial", scale: "1:1 (inches)", inchFormat: "fraction" };
const METERS: WorkplaneWorkspaceSettings = { ...MM, units: "Metric (Default)", scale: "1:1000 (meters)" };

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  setLengthUnit(MM);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setLengthUnit(MM);
});

describe("Audit gp58-07: sketch length fields have unit-aware wheel stepping, bounds, and inch inputMode", () => {
  it("SketchExtrudeHeightField exposes data-wheel-step=length, unit-converted min/max, and text inputMode in inches", () => {
    setLengthUnit(FRAC_IN);
    act(() => root.render(createElement(ExtrudeHeightField, {
      height: 25.4,
      workspace: FRAC_IN,
      onChange: () => {},
    })));
    const input = host.querySelector<HTMLInputElement>("input[data-sketch-extrude-height]")!;
    expect(input.inputMode).toBe("text");
    expect(input.dataset.wheelStep).toBe("length");
    expect(Number(input.dataset.wheelMin)).toBeCloseTo(MIN_SKETCH_EXTRUDE_HEIGHT / 25.4, 6);
    expect(Number(input.dataset.wheelMax)).toBeCloseTo(MAX_SKETCH_EXTRUDE_HEIGHT / 25.4, 6);

    setLengthUnit(METERS);
    act(() => root.render(createElement(ExtrudeHeightField, {
      height: 10,
      workspace: METERS,
      onChange: () => {},
    })));
    const mInput = host.querySelector<HTMLInputElement>("input[data-sketch-extrude-height]")!;
    expect(mInput.dataset.wheelStep).toBe("length");
    expect(Number(mInput.dataset.wheelMin)).toBeCloseTo(MIN_SKETCH_EXTRUDE_HEIGHT / 1000, 6);
    expect(Number(mInput.dataset.wheelMax)).toBeCloseTo(MAX_SKETCH_EXTRUDE_HEIGHT / 1000, 6);
  });

  it("SketchImageRange remains wheelable in inches with unit-converted min/max bounds", () => {
    setLengthUnit(FRAC_IN);
    act(() => root.render(createElement(SketchImageRange, {
      label: "Width",
      value: 25.4,
      min: 1,
      max: 254,
      accuracy: 2,
      suffix: "mm",
      onChange: () => {},
    })));
    const input = host.querySelector<HTMLInputElement>("input[type=text]")!;
    act(() => input.focus());
    expect(input.inputMode).toBe("text");
    expect(input.dataset.wheelStep).toBe("length");
    expect(wheelableField(input)).toBe(input);
    expect(Number(input.dataset.wheelMin)).toBeCloseTo(1 / 25.4, 6);
    expect(Number(input.dataset.wheelMax)).toBeCloseTo(10, 6);
  });
});
