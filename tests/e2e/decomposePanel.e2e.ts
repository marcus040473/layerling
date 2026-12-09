// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DecomposePanel } from "@/components/workplane/DecomposePanel";
import { DECOMPOSE_DEFAULTS, decomposePlan, decomposeReport, type DecomposeReport, type DecomposeSettings, type DecomposeStep } from "@/lib/decompose";
import { setLanguage } from "@/lib/i18n";
import { SPLIT_CONNECTOR_DEFAULTS } from "@/lib/splitConnectors";
import type { SplitFitBed, SplitFitPlan } from "@/lib/splitFit";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";

/*
 * Decompose's window (DecomposePanel): four steps one after the other, a later one only once the plan cuts, the colours
 * shown but locked, the uneven split named, the cut's progress with Stop, and the release check with its lights.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(async () => {
  await setLanguage("en", false);
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
});

const corners = (width: number, depth: number, height: number): Array<[number, number, number]> => [[-width / 2, 0, -depth / 2], [width / 2, height, depth / 2]];
const plate: SplitFitBed = { width: 195, depth: 195, height: 0 };

function mount(options: { step?: DecomposeStep; plan?: SplitFitPlan | null; settings?: DecomposeSettings; refusal?: string | null; busy?: boolean; progress?: { done: number; total: number } | null; report?: DecomposeReport | null } = {}) {
  const calls = { steps: [] as DecomposeStep[], settings: [] as unknown[], compute: 0, stop: 0, select: [] as Array<string[] | undefined>, download: 0, finish: 0 };
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(createElement(DecomposePanel, {
      step: options.step ?? "cut",
      targetCount: 1,
      workspace: DEFAULT_WORKPLANE_WORKSPACE,
      busy: options.busy ?? false,
      error: null,
      settings: options.settings ?? DECOMPOSE_DEFAULTS,
      bed: plate,
      bedSource: "The plate of the Test printer.",
      margin: 5,
      plan: options.plan === undefined ? decomposePlan(corners(361, 60, 30), options.settings ?? DECOMPOSE_DEFAULTS, plate, 5, 6) : options.plan,
      overhang: 6,
      refusal: options.refusal ?? null,
      connectors: { ...SPLIT_CONNECTOR_DEFAULTS, kind: "plugs" },
      connectorPreview: { state: "idle" },
      progress: options.progress ?? null,
      report: options.report ?? null,
      onStepChange: (step) => calls.steps.push(step),
      onSettingsChange: (patch) => calls.settings.push(patch),
      onBedChange: () => {},
      onMarginChange: () => {},
      onConnectorsChange: () => {},
      onCompute: () => { calls.compute += 1; },
      onStop: () => { calls.stop += 1; },
      onSelectParts: (ids) => calls.select.push(ids),
      onDownload: () => { calls.download += 1; },
      onFinish: () => { calls.finish += 1; },
      onCancel: () => {},
    }));
  });
  return { panel: container, calls };
}

const stepButtons = (panel: HTMLElement) => [...panel.querySelectorAll<HTMLButtonElement>(".decompose-steps button")];
const modeButtons = (panel: HTMLElement) => [...panel.querySelectorAll<HTMLButtonElement>(".split-mode-control button")];
const primary = (panel: HTMLElement) => panel.querySelector<HTMLButtonElement>(".split-panel-footer button.primary")!;
const text = (panel: HTMLElement) => panel.textContent ?? "";

describe("Decompose's window", () => {
  it("has its own title and four steps, the first one current", () => {
    const { panel } = mount();
    expect(panel.querySelector("#decompose-panel-title")?.textContent).toBe("Decompose & assemble");
    expect(stepButtons(panel).map((button) => button.textContent)).toEqual(["1Cut", "2Connect", "3Compute", "4Release"]);
    expect(stepButtons(panel)[0].getAttribute("aria-current")).toBe("step");
    // The release check opens only after the cut.
    expect(stepButtons(panel)[3].disabled).toBe(true);
  });

  it("offers by build volume, into N pieces and by colours", () => {
    const { panel, calls } = mount();
    expect(modeButtons(panel).map((button) => [button.textContent, button.disabled])).toEqual([["By build volume", false], ["Into N pieces", false], ["By colours", false]]);
    act(() => modeButtons(panel)[1].click());
    expect(calls.settings).toEqual([{ mode: "count" }]);
  });

  it("says when the uneven split saves a piece, and goes on to Connect", () => {
    const { panel, calls } = mount();
    expect(text(panel)).toContain("Uneven split");
    expect(text(panel)).toContain("= 2 pieces");
    act(() => primary(panel).click());
    expect(calls.steps).toEqual(["connect"]);
  });

  it("shows the grid's shift and centre only on a grid", () => {
    const even = mount();
    expect(text(even.panel)).not.toContain("Centre the rest");
    act(() => root?.unmount());
    const grid = mount({ settings: { ...DECOMPOSE_DEFAULTS, distribution: "grid" } });
    expect(text(grid.panel)).toContain("Centre the rest");
    expect([...grid.panel.querySelectorAll(".range-property-name")].map((label) => label.textContent)).toEqual(expect.arrayContaining(["Shift X", "Shift Y", "Shift Z"]));
  });

  it("shows a count per axis into N pieces", () => {
    const settings: DecomposeSettings = { ...DECOMPOSE_DEFAULTS, mode: "count", counts: { x: 3, y: 1, z: 2 } };
    const { panel } = mount({ settings });
    expect([...panel.querySelectorAll(".range-property-name")].map((label) => label.textContent)).toEqual(["Pieces along X", "Pieces along Y", "Pieces along Z"]);
    expect(text(panel)).toContain("3 × 2 × 1 = 6 pieces");
  });

  it("keeps Next and the later steps closed while there is nothing to cut", () => {
    const { panel, calls } = mount({ plan: decomposePlan(corners(100, 60, 30), DECOMPOSE_DEFAULTS, plate, 5, 0), refusal: "Nothing to cut." });
    expect(primary(panel).disabled).toBe(true);
    expect(stepButtons(panel)[1].disabled).toBe(true);
    act(() => primary(panel).click());
    expect(calls.steps).toEqual([]);
  });

  it("lets a connector that does not suit the planes be changed in Connect, but not computed", () => {
    // Cut in two directions with a dovetail chosen: the plan cuts, the connector does not go with it.
    const crossed = mount({ plan: decomposePlan(corners(361, 361, 30), DECOMPOSE_DEFAULTS, plate, 5, 0), refusal: "A dovetail only goes with one direction." });
    expect(primary(crossed.panel).disabled).toBe(false);
    expect(stepButtons(crossed.panel)[1].disabled).toBe(false);
    expect(stepButtons(crossed.panel)[2].disabled).toBe(true);
    act(() => root?.unmount());
    // A connector so long that it leaves no room on the plate: Connect is the way out, Compute stays closed.
    const noRoom = mount({ step: "connect", plan: decomposePlan(corners(361, 60, 30), DECOMPOSE_DEFAULTS, { width: 30, depth: 30, height: 0 }, 5, 25), refusal: "No room left." });
    expect(stepButtons(noRoom.panel)[1].disabled).toBe(false);
    expect(stepButtons(noRoom.panel)[2].disabled).toBe(true);
    expect(primary(noRoom.panel).disabled).toBe(true);
  });

  it("computes, shows the progress, and stops", () => {
    const idle = mount({ step: "compute" });
    expect(text(idle.panel)).toContain("2 pieces with 1 cuts.");
    act(() => primary(idle.panel).click());
    expect(idle.calls.compute).toBe(1);
    act(() => root?.unmount());
    const running = mount({ step: "compute", busy: true, progress: { done: 1, total: 4 } });
    expect(running.panel.querySelector("progress")?.getAttribute("value")).toBe("0.25");
    expect(text(running.panel)).toContain("25 % – cut 1 of 4");
    const stop = [...running.panel.querySelectorAll<HTMLButtonElement>(".split-panel-footer button")].find((button) => button.textContent === "Stop")!;
    act(() => stop.click());
    expect(running.calls.stop).toBe(1);
  });

  it("lists every piece and seam with its light, selects, downloads and goes back", () => {
    const report = decomposeReport([
      { id: "a", name: "Beam (1/2)", size: { width: 180, depth: 60, height: 30 }, closed: true, fromLoose: false, bodies: 1 },
      { id: "b", name: "Beam (2/2)", size: { width: 200, depth: 60, height: 30 }, closed: true, fromLoose: false, bodies: 1 },
    ], [{ axis: "x", position: 0, tally: { placed: 2, faces: 1, tooSmall: 0, tooThin: 0 } }], plate, "plugs");
    const { panel, calls } = mount({ step: "release", report, plan: null });
    expect(panel.querySelector(".decompose-light")?.className).toContain("decompose-light-red");
    expect(text(panel)).toContain("Too big for the plate as made");
    expect(text(panel)).toContain("Seam 1 across X");
    expect(text(panel)).toContain("2 connectors");
    expect(stepButtons(panel)[3].getAttribute("aria-current")).toBe("step");
    const rows = [...panel.querySelectorAll<HTMLButtonElement>("button.decompose-row")];
    act(() => rows[1].click());
    expect(calls.select).toEqual([["b"]]);
    const download = [...panel.querySelectorAll<HTMLButtonElement>(".split-panel-footer button")].find((button) => button.textContent?.includes("Download"))!;
    act(() => download.click());
    expect(calls.download).toBe(1);
    const back = [...panel.querySelectorAll<HTMLButtonElement>(".split-panel-footer button")].find((button) => button.textContent?.includes("Back"))!;
    expect(back.title).toContain("takes the cut back");
    act(() => back.click());
    expect(calls.steps).toEqual(["compute"]);
  });

  it("by colours lists the colours with their share, takes the main colour and the depth, and needs no connectors", () => {
    const colorSource = { kind: "paint" as const, input: { mesh: { name: "B", vertices: [], faces: [] }, faceColors: [] }, targets: [], colors: [{ color: "#ffffff", area: 300 }, { color: "#ff0000", area: 100 }] };
    const settings: DecomposeSettings = { ...DECOMPOSE_DEFAULTS, mode: "colors" };
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    const patches: unknown[] = [];
    const steps: DecomposeStep[] = [];
    const render = (step: DecomposeStep) => act(() => {
      root!.render(createElement(DecomposePanel, {
        step, targetCount: 1, workspace: DEFAULT_WORKPLANE_WORKSPACE, busy: false, error: null, settings, bed: plate, bedSource: "", margin: 5, plan: null, overhang: 0, refusal: null,
        colorSource, connectors: { ...SPLIT_CONNECTOR_DEFAULTS, kind: "none" }, connectorPreview: { state: "idle" }, progress: null, report: null,
        onStepChange: (next) => steps.push(next), onSettingsChange: (patch) => patches.push(patch), onBedChange: () => {}, onMarginChange: () => {}, onConnectorsChange: () => {},
        onCompute: () => {}, onStop: () => {}, onSelectParts: () => {}, onDownload: () => {}, onFinish: () => {}, onCancel: () => {},
      }));
    });
    render("cut");
    const panel = container;
    expect(text(panel)).toContain("A painted body");
    expect([...panel.querySelectorAll(".decompose-color-row")].map((row) => row.textContent)).toEqual(["Colour 1 (#ffffff)75 %", "Colour 2 (#ff0000)25 %"]);
    expect(panel.querySelectorAll<HTMLInputElement>(".decompose-color-row input")[0].checked).toBe(true);
    act(() => panel.querySelectorAll<HTMLInputElement>(".decompose-color-row input")[1].click());
    expect(patches).toContainEqual({ colorBase: "#ff0000" });
    expect([...panel.querySelectorAll(".range-property-name")].map((label) => label.textContent)).toEqual(["Depth of the inlays"]);
    expect(primary(panel).disabled).toBe(false);
    act(() => primary(panel).click());
    expect(steps).toEqual(["connect"]);
    render("connect");
    expect(text(panel)).toContain("needs no connectors");
    expect(panel.querySelector(".split-connector-control")).toBeNull();
    render("compute");
    expect(text(panel)).toContain("2 colours, one piece each.");
  });

  it("by colours says why it cannot cut, and keeps Next closed", () => {
    const { panel } = mount({ settings: { ...DECOMPOSE_DEFAULTS, mode: "colors" }, plan: null, refusal: "The selection has one colour only." });
    expect(primary(panel).disabled).toBe(true);
    expect(stepButtons(panel)[1].disabled).toBe(true);
  });
});
