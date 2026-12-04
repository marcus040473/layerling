// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { MagnetPocketPanel } from "@/components/workplane/MagnetPocketPanel";
import { MAGNET_POCKET_DEFAULTS, type MagnetPocketSpec } from "@/lib/magnetPocket";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The magnet pocket's measures were written anew after every key: "0,1" lost its comma on the way back to "0," (the
// value 0 shown as "0"), the next digit made "02", and that was held at the gap's 0,5 mm limit for good.
describe("the magnet pocket's typed measures", () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;
  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    container = null;
    root = null;
  });

  const mount = () => {
    const seen: { spec: MagnetPocketSpec } = { spec: MAGNET_POCKET_DEFAULTS };
    function Host() {
      const [spec, setSpec] = useState<MagnetPocketSpec>(MAGNET_POCKET_DEFAULTS);
      seen.spec = spec;
      return createElement(MagnetPocketPanel, {
        targetName: "Box",
        spec,
        both: false,
        partner: { state: "none" },
        partnerResult: null,
        result: null,
        ready: false,
        busy: false,
        coordinates: null,
        centerAvailable: false,
        onSpec: setSpec,
        onBoth: () => undefined,
        onCoordinates: () => undefined,
        onCenter: () => undefined,
        onRepick: () => undefined,
        onApply: () => undefined,
        onCancel: () => undefined,
      });
    }
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root!.render(createElement(Host)));
    const inputs = [...container.querySelectorAll<HTMLInputElement>("input[type=text]")];
    return { seen, diameter: inputs[0]!, height: inputs[1]!, gap: inputs[2]! };
  };

  const type = (input: HTMLInputElement, text: string) => {
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  it("keeps the comma when the gap is typed back to 0, and on to 0,2", () => {
    const { seen, gap } = mount();
    act(() => gap.focus());
    for (const text of ["0,1", "0,", "0,2"]) {
      type(gap, text);
      expect(gap.value).toBe(text);
    }
    expect(seen.spec.gap).toBeCloseTo(0.2);
  });

  it("lets a height pass below its limit on the way to 0,8 and holds a typed value only when the field is left", () => {
    const { seen, height, gap } = mount();
    act(() => height.focus());
    for (const text of ["", "0", "0,", "0,8"]) {
      type(height, text);
      expect(height.value).toBe(text);
    }
    expect(seen.spec.height).toBeCloseTo(0.8);

    act(() => gap.focus());
    type(gap, "0,9");
    expect(gap.value).toBe("0,9");
    act(() => gap.blur());
    expect(seen.spec.gap).toBe(0.5);
    expect(gap.value).toMatch(/^0[.,]5$/);
  });
});
