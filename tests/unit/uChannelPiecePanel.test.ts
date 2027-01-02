// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShapeInspector } from "@/components/workplane/ShapeInspector";
import { bentTubeSectionPatch, channelBranchFormPatch } from "@/lib/bentTubeGeometry";
import { channelCrossAsset, channelTeeAsset, channelWyeAsset, makeShapeFromAsset } from "@/lib/shapeCatalog";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";

/* The rows of a U channel's T, Y and X pieces in the panel (Discussion #3344). */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!HTMLElement.prototype.scrollTo) HTMLElement.prototype.scrollTo = () => {};

let root: Root | null = null;
let host: HTMLElement | null = null;
function clear() {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
}
afterEach(clear);

const made = (asset: typeof channelWyeAsset, patch: (shape: WorkplaneShape) => Partial<WorkplaneShape> = () => ({})) => {
  const shape = { ...makeShapeFromAsset(asset), id: "piece", x: 0, z: 0, elevation: 0 } as WorkplaneShape;
  return { ...shape, ...patch(shape) } as WorkplaneShape;
};

function render(shape: WorkplaneShape) {
  clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(ShapeInspector, {
    shape, snap: 1, snapOpen: false, workspace: DEFAULT_WORKPLANE_WORKSPACE, onUpdate: vi.fn(), onSnapChange: vi.fn(), onSnapOpenChange: vi.fn(),
  })));
  const row = (text: string) => [...host!.querySelectorAll("span")].find((entry) => entry.textContent?.startsWith(text))?.parentElement ?? null;
  return { row, select: (text: string) => row(text)?.querySelector("select") ?? null, arrow: (text: string) => row(text)?.querySelector(".property-reset") ?? null };
}

describe("a channel piece in the panel", () => {
  it("shows a branch angle with its fraction and its unit", () => {
    const { row } = render(made(channelWyeAsset, (shape) => channelBranchFormPatch(shape, { channelBranchAngle: 33.3 })));
    expect(row("Branch angle")!.querySelector<HTMLInputElement>("input:not([type=range])")!.value).toBe("33.3");
    expect(row("Branch angle")!.textContent).toContain("°");
  });

  it("greys out the second branch's end with the reason where the channel is too narrow for a joint, without an arrow that does nothing", () => {
    const wide = render(made(channelCrossAsset));
    expect(wide.select("Second branch")!.disabled).toBe(false);
    const narrow = render(made(channelCrossAsset, (shape) => bentTubeSectionPatch(shape, { bentTubeProfileWidth: 12 })));
    expect(narrow.select("Second branch")!.disabled).toBe(true);
    expect(host!.textContent).toContain("Dovetail ends need a channel at least");
    expect(narrow.arrow("Second branch")).toBeNull();
    expect(narrow.arrow("Side branch")).toBeNull();
    expect(render(made(channelTeeAsset, (shape) => bentTubeSectionPatch(shape, { bentTubeProfileWidth: 12 }))).arrow("Side branch")).toBeNull();
  });

  it("explains the piece's shape on the channel, not on a lid, which has no dovetail ends to point to", () => {
    const text = () => host!.innerHTML;
    render(made(channelWyeAsset));
    expect(text()).toContain("the channel parts into two equal branches");
    render(made(channelWyeAsset, () => ({ bentTubeLid: { of: "channel", play: 0.5, own: true }, channelBranch: "plain", channelDovetail: undefined })));
    expect(text()).toContain("Piece shape");
    expect(text()).not.toContain("the channel parts into two equal branches");
  });

  it("has a slider for the branch's length that ends where the length does", () => {
    const shape = made(channelWyeAsset, (piece) => ({ ...bentTubeSectionPatch(piece, { bentTubeProfileWidth: 500, bentTubeSize: 200, bentTubeWall: 120 }) }));
    const { row } = render({ ...shape, ...channelBranchFormPatch(shape, { channelBranchAngle: 20 }) } as WorkplaneShape);
    const slider = row("Branch length")!.querySelector<HTMLInputElement>("input[type=range]")!;
    expect(Number(slider.max)).toBeLessThan(1030);
  });
});
