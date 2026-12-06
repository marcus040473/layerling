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
 * A hanging sign's text on both sides in the building part's settings (Discussion #2477): the switch is there for the
 * three hanging signs only, and turning it on or off builds the sign anew, its box made to fit.
 */
beforeAll(() => {
  // jsdom lays nothing out; the panel only scrolls itself back to the top.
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

/** The settings panel for the building part of the signs' library tile, with these fields on top. */
function mount(fields: Partial<WorkplaneShape>, onUpdate: (patch: Partial<WorkplaneShape>) => void = () => {}) {
  const asset = libraryShapeAssets.find((entry) => entry.id === "archPart-signs")!;
  const shape = { ...makeShapeFromAsset(asset, { x: 0, z: 0 }), ...fields } as WorkplaneShape;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(createElement(ShapeInspector, { shape, snap: DEFAULT_SNAP_GRID, snapOpen: false, workspace: DEFAULT_WORKPLANE_WORKSPACE, onUpdate, onSnapChange: () => {}, onSnapOpenChange: () => {} }));
  });
  return container;
}

const checkbox = (panel: HTMLElement, name: string) => [...panel.querySelectorAll<HTMLLabelElement>("label")]
  .find((label) => label.textContent?.trim().startsWith(name))?.querySelector<HTMLInputElement>("input[type=checkbox]") ?? null;

describe("a hanging sign's text on both sides in the settings panel", () => {
  it("is offered for the three hanging signs and for no other part", () => {
    for (const model of ["nasenschild_wappen", "nasenschild_zunft", "western_haengeschild"]) {
      const panel = mount({ archPartModel: model });
      expect(checkbox(panel, "Text on both sides"), model).not.toBeNull();
      expect(checkbox(panel, "Text on both sides")!.checked, model).toBe(false);
      expect(panel.textContent, model).toContain("Two halves glued back to back; they lie side by side to print.");
      act(() => root?.unmount());
      container?.remove();
    }
    // A facade sign has text too, but only one side; a window has none.
    for (const model of ["fassadenschild_band", "rundbogenfenster", "schornstein"]) {
      const panel = mount({ archPartModel: model });
      expect(panel.querySelector("input"), model).not.toBeNull();
      if (model === "fassadenschild_band") expect(panel.textContent, model).toContain("Sign text");
      expect(checkbox(panel, "Text on both sides"), model).toBeNull();
      act(() => root?.unmount());
      container?.remove();
    }
  });

  it("turns it on with the sign built anew, twice as wide, and off again by leaving the field out", () => {
    const patches: Partial<WorkplaneShape>[] = [];
    const panel = mount({ archPartModel: "nasenschild_zunft" }, (patch) => patches.push(patch));
    act(() => checkbox(panel, "Text on both sides")!.click());
    expect(patches.at(-1)).toMatchObject({ archPartSignBothSides: true });
    const shape = makeShapeFromAsset(libraryShapeAssets.find((entry) => entry.id === "archPart-signs")!, { x: 0, z: 0 });
    expect(patches.at(-1)!.width!).toBeCloseTo(shape.width! * 2, 6);

    act(() => root?.unmount());
    container?.remove();
    const on = mount({ archPartModel: "nasenschild_zunft", archPartSignBothSides: true }, (patch) => patches.push(patch));
    expect(checkbox(on, "Text on both sides")!.checked).toBe(true);
    act(() => checkbox(on, "Text on both sides")!.click());
    expect(patches.at(-1)).toHaveProperty("archPartSignBothSides", undefined);
  });
});
