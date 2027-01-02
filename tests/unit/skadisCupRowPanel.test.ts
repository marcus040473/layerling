// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShapeInspector } from "@/components/workplane/ShapeInspector";
import { t } from "@/lib/i18n";
import { skadisCupRowSize, skadisDepthForHolder } from "@/lib/skadisGeometry";
import { libraryShapeAssets, makeShapeFromAsset } from "@/lib/shapeCatalog";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";

/*
 * The diameters of several Nordic Cups in a row in the panel (Discussion #3303): typed as numbers, in the unit shown, they
 * set the row's width and depth; a text that is no row yet leaves the cup as it is.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!HTMLElement.prototype.scrollTo) {
  HTMLElement.prototype.scrollTo = () => {};
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function mount(overrides: Partial<WorkplaneShape>, workspace = DEFAULT_WORKPLANE_WORKSPACE) {
  const asset = libraryShapeAssets.find((entry) => entry.id === "skadisCup")!;
  const shape: WorkplaneShape = { ...makeShapeFromAsset(asset, { x: 0, z: 0, elevation: 0 }), id: "part", ...overrides };
  const onUpdate = vi.fn();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(ShapeInspector, {
    shape,
    snap: 1,
    snapOpen: false,
    workspace,
    onUpdate,
    onSnapChange: vi.fn(),
    onSnapOpenChange: vi.fn(),
    onUnitsChange: vi.fn(),
    showStuds: false,
    onObjectSnapChange: vi.fn(),
    onSnapHighlightChange: vi.fn(),
  })));
  return { container: host, onUpdate };
}

/** Types into the row's field or number field with this label; gives what the cup was asked to become. */
function typed(overrides: Partial<WorkplaneShape>, label: string, value: string, workspace = DEFAULT_WORKPLANE_WORKSPACE) {
  const { container, onUpdate } = mount(overrides, workspace);
  const field = [...container.querySelectorAll<HTMLElement>("label, .property-row, .range-property")].find((row) => row.textContent?.startsWith(label) && row.querySelector("input"))!;
  const input = field.querySelector<HTMLInputElement>("input:not([type=range])")!;
  act(() => input.focus());
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => input.blur());
  return { container, input, updates: onUpdate.mock.calls.map(([patch]) => patch as Partial<WorkplaneShape>) };
}

const sized = (numbers: number[], wall = 2) => {
  const { width, holder } = skadisCupRowSize(numbers, wall);
  return { width, depth: skadisDepthForHolder(holder) };
};
const row = { ...sized([60, 90, 30]), skadisWall: 2, skadisCupDiameters: "60 90 30" };
const diameters = t("prop.skadisCupDiameters");

function expectSize(patch: Partial<WorkplaneShape> | undefined, size: { width: number; depth: number }) {
  expect(patch?.width).toBeCloseTo(size.width, 6);
  expect(patch?.depth).toBeCloseTo(size.depth, 6);
}

describe("several Nordic Cups in the panel (Discussion #3303)", () => {
  it("takes the numbers and the size they need", () => {
    const { updates } = typed({}, diameters, "40, 80");
    expect(updates.at(-1)?.skadisCupDiameters).toBe("40 80");
    expectSize(updates.at(-1), sized([40, 80]));
  });

  it("takes them in inches too, and shows them so", () => {
    const inches = { ...DEFAULT_WORKPLANE_WORKSPACE, units: "Imperial", scale: "1:1 (inches)" } as typeof DEFAULT_WORKPLANE_WORKSPACE;
    const { updates } = typed({}, diameters, "2.375 3", inches);
    expect(updates.at(-1)?.skadisCupDiameters).toBe("60.33 76.2");
    act(() => root?.unmount());
    host?.remove();
    expect(typed({ ...sized([60.33, 76.2]), skadisCupDiameters: "60.33 76.2" }, diameters, "x", inches).input.value).toBe("2.375 3");
  });

  it("leaves the cup as it is while the text is no row yet", () => {
    for (const value of ["4", "40 ", "40 x", ","]) {
      const { input, updates } = typed(row, diameters, value);
      expect(updates, value).toEqual([]);
      expect(input.value, value).toBe("60 90 30");
      act(() => root?.unmount());
      host?.remove();
    }
  });

  it("is one round cup again when emptied", () => {
    const { updates } = typed(row, diameters, "");
    expect(updates.at(-1)).toMatchObject({ skadisCupDiameters: undefined });
    expectSize(updates.at(-1), { width: 94, depth: skadisDepthForHolder(94) });
  });

  it("keeps the cups round with another width and as wide inside with another wall", () => {
    expectSize(typed(row, t("prop.width"), "98").updates.at(-1), sized([30, 45, 15]));
    act(() => root?.unmount());
    host?.remove();
    expectSize(typed(row, t("prop.skadisWall"), "3").updates.at(-1), sized([60, 90, 30], 3));
  });

  it("says how large the cups come out, or that there is no room", () => {
    expect(mount(row).container.textContent).toContain("60 / 90 / 30");
    act(() => root?.unmount());
    host?.remove();
    // Drawn to twice the clear width, the field shows what the cups are now.
    const wider = mount({ ...row, width: 368 }).container;
    expect([...wider.querySelectorAll("input")].map((input) => input.value)).toContain("120 180 60");
    act(() => root?.unmount());
    host?.remove();
    expect(mount({ ...row, width: 9 }).container.textContent).toContain(t("skadis.cupsNoRoom"));
  });
});
