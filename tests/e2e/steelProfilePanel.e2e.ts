// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { ShapeInspector } from "@/components/workplane/ShapeInspector";
import { libraryShapeAssets, makeShapeFromAsset } from "@/lib/shapeCatalog";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Corrugated sheets and steel sections (Discussion #2824) in the settings panel: the type of its family, the measures
 * the type uses, a line with the cross-section's area, and the box that follows the settings.
 */
beforeAll(() => {
  Element.prototype.scrollTo ??= () => {};
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
});

function mount(id: string, fields: Partial<WorkplaneShape> = {}, onUpdate: (patch: Partial<WorkplaneShape>) => void = () => {}) {
  const asset = libraryShapeAssets.find((entry) => entry.id === id)!;
  const shape = { ...makeShapeFromAsset(asset, { x: 0, z: 0, elevation: 0 }), ...fields } as WorkplaneShape;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(createElement(ShapeInspector, { shape, snap: DEFAULT_SNAP_GRID, snapOpen: false, workspace: DEFAULT_WORKPLANE_WORKSPACE, onUpdate, onSnapChange: () => {}, onSnapOpenChange: () => {} }));
  });
  return container;
}

const rows = (panel: HTMLElement) => [...panel.querySelectorAll<HTMLLabelElement>("label.range-property")];
const rowNamed = (panel: HTMLElement, name: string) => rows(panel).find((row) => row.querySelector(".range-property-name")?.textContent === name);
const field = (panel: HTMLElement, name: string) => rowNamed(panel, name)!.querySelector<HTMLInputElement>("input:not([type=range])")!;
const hint = (panel: HTMLElement, name: string) => rowNamed(panel, name)!.nextElementSibling?.textContent ?? "";
const selectNamed = (panel: HTMLElement, name: string) => [...panel.querySelectorAll<HTMLLabelElement>("label.select-property")].find((row) => row.querySelector("span")?.textContent === name)?.querySelector("select");

function type(input: HTMLInputElement, value: string) {
  act(() => input.focus());
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => input.blur());
}

function choose(select: HTMLSelectElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, value);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("the steel profiles in the settings panel", () => {
  it("shows a beam's type, its measures with the flanges, and the cross-section's area", () => {
    const panel = mount("steelProfile");
    const names = rows(panel).map((row) => row.querySelector(".range-property-name")?.textContent);
    expect(names).toEqual(["Length", "Width", "Height", "Web thickness", "Flange thickness"]);
    expect(Number(field(panel, "Height").value)).toBe(4);
    expect(hint(panel, "Flange thickness")).toBe("Cross-section 4.28 mm², 2.4 × 4 mm, 60 mm long.");
    expect([...selectNamed(panel, "Type")!.options].map((option) => option.textContent)).toEqual([
      "H-beam (wide flange)", "I-beam", "Channel (U)", "Angle (L)", "T-section", "Z-section", "Square hollow section", "Round tube",
    ]);
  });

  it("shows a sheet's types and its pitch, a tube's diameter and wall, and warns about thin walls", () => {
    const sheet = mount("steelProfile-sheet");
    expect([...selectNamed(sheet, "Type")!.options].map((option) => option.value)).toEqual(["sine", "trapezoid", "rib", "standingSeam"]);
    expect(rowNamed(sheet, "Sheet thickness")).toBeDefined();
    expect(rowNamed(sheet, "Corrugation pitch")).toBeDefined();
    expect(rowNamed(sheet, "Flange thickness")).toBeUndefined();
    act(() => root?.unmount());
    container?.remove();
    const tube = mount("steelProfile", { steelType: "chs", steelThickness: 0.3 });
    expect(rowNamed(tube, "Diameter")).toBeDefined();
    expect(rowNamed(tube, "Height")).toBeUndefined();
    expect(hint(tube, "Wall thickness")).toContain("thinner than one line of a common nozzle");
  });

  it("sends a setting with the box that fits it, and a new type with its own measures", () => {
    const patches: Partial<WorkplaneShape>[] = [];
    const panel = mount("steelProfile", {}, (patch) => patches.push(patch));
    type(field(panel, "Height"), "6");
    expect(patches.at(-1)).toMatchObject({ steelHeight: 6, height: 6, width: 60, depth: 2.4 });
    choose(selectNamed(panel, "Type")!, "h");
    expect(patches.at(-1)).toMatchObject({ steelType: "h", steelWidth: 4, steelHeight: 4, steelLength: 60, depth: 4, height: 4 });
  });
});
