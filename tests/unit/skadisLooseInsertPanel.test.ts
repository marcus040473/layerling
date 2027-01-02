// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShapeInspector } from "@/components/workplane/ShapeInspector";
import { t, type MessageKey } from "@/lib/i18n";
import { libraryShapeAssets, makeShapeFromAsset } from "@/lib/shapeCatalog";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";

/*
 * The loose insert in the panel of a Nordic Box (Discussion #3354): offered without any divider, with its own wall and
 * height, and the grip notches that stay out of it offered only where there is an insert and a notch.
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

function panel(overrides: Partial<WorkplaneShape>) {
  act(() => root?.unmount());
  host?.remove();
  const asset = libraryShapeAssets.find((entry) => entry.id === "skadisBin")!;
  const shape: WorkplaneShape = { ...makeShapeFromAsset(asset, { x: 0, z: 0, elevation: 0 }), id: "part", ...overrides };
  const onUpdate = vi.fn();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(ShapeInspector, {
    shape,
    snap: 1,
    snapOpen: false,
    workspace: DEFAULT_WORKPLANE_WORKSPACE,
    onUpdate,
    onSnapChange: vi.fn(),
    onSnapOpenChange: vi.fn(),
    onUnitsChange: vi.fn(),
    showStuds: false,
    onObjectSnapChange: vi.fn(),
    onSnapHighlightChange: vi.fn(),
  })));
  const row = (key: MessageKey) => [...host!.querySelectorAll<HTMLElement>("label, .property-row, .toggle-property")].find((each) => each.textContent?.trim().startsWith(t(key)));
  const press = (key: MessageKey) => {
    act(() => row(key)!.querySelector<HTMLElement>("input[type=checkbox], button[role=switch]")!.click());
    return onUpdate.mock.calls.at(-1)![0] as Partial<WorkplaneShape>;
  };
  return { has: (key: MessageKey) => Boolean(row(key)), press };
}

describe("Nordic Box loose insert in the panel (Discussion #3354)", () => {
  it("is offered without a divider, and brings its wall and height along", () => {
    const plain = panel({});
    expect(plain.has("prop.skadisInsertWall")).toBe(false);
    expect(plain.press("prop.skadisDividerInsert")).toEqual({ skadisInsert: true, skadisDividerInsert: undefined });
    const loose = panel({ skadisInsert: true });
    expect(loose.has("prop.skadisInsertWall")).toBe(true);
    expect(loose.has("prop.skadisInsertHeight")).toBe(true);
    expect(loose.has("prop.skadisDividerThickness")).toBe(false);
    expect(loose.press("prop.skadisDividerInsert")).toEqual({ skadisInsert: undefined, skadisDividerInsert: undefined });
    // Switched off, it takes the notch in the box only along, which would come back unseen with the next insert.
    expect(panel({ skadisInsert: true, skadisNotchLeft: true, skadisNotchBoxOnly: true }).press("prop.skadisDividerInsert")).toHaveProperty("skadisNotchBoxOnly", undefined);
    // With dividers the same two settings are theirs; the older switch shows as on with them, and as off without.
    expect(panel({ skadisInsert: true, skadisDividersX: 1 }).has("prop.skadisDividerThickness")).toBe(true);
    expect(panel({ skadisDividerInsert: true, skadisDividersX: 1 }).press("prop.skadisDividerInsert").skadisInsert).toBeUndefined();
    expect(panel({ skadisDividerInsert: true }).press("prop.skadisDividerInsert").skadisInsert).toBe(true);
  });

  it("offers the notch in the box only where there is an insert and a notch", () => {
    expect(panel({ skadisNotchLeft: true }).has("prop.skadisNotchBoxOnly")).toBe(false);
    expect(panel({ skadisInsert: true }).has("prop.skadisNotchBoxOnly")).toBe(false);
    expect(panel({ skadisInsert: true, skadisNotchLeft: true }).press("prop.skadisNotchBoxOnly")).toEqual({ skadisNotchBoxOnly: true });
  });
});
