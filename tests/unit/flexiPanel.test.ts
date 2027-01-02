// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { FlexiPanel, type FlexiToolSettings } from "@/components/workplane/FlexiPanel";
import { evaluateFlexiLines, type FlexiOutline } from "@/lib/flexiLines";
import { syncSplitPlane, updateSplitPlaneArrowScale, type SplitConnectorMarks } from "@/components/workplane/viewportScene";
import { modelSplitPlane } from "@/lib/modelSplit";
import { setLanguage } from "@/lib/i18n";
import { DEFAULT_WORKPLANE_WORKSPACE, workspaceForUnits } from "@/lib/workplaneSettings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Harness({
  initial,
  length = 120,
  outline = null,
  workspace = DEFAULT_WORKPLANE_WORKSPACE,
  errorJoint = null,
}: {
  initial: FlexiToolSettings;
  length?: number;
  outline?: FlexiOutline | null;
  workspace?: typeof DEFAULT_WORKPLANE_WORKSPACE;
  errorJoint?: number | null;
}) {
  const [settings, setSettings] = useState(initial);
  const resolvedLines = outline && settings.bend === "fold" && settings.placement === "lines"
    ? evaluateFlexiLines(outline, settings.lines ?? [], settings.clearance, settings.swing).resolved
    : [];
  return createElement(FlexiPanel, {
    targetName: "Bar",
    settings,
    length,
    outline,
    resolvedLines,
    workspace,
    busy: false,
    error: null,
    errorJoint,
    onChange: (patch) => setSettings((current) => ({ ...current, ...patch })),
    onApply: () => undefined,
    onCancel: () => undefined,
  });
}

const baseSettings: FlexiToolSettings = {
  axis: "auto",
  bend: "side",
  joints: 3,
  clearance: 0.4,
  swing: 30,
  autoSize: true,
  size: 12,
  placement: "even",
  start: 20,
  end: 20,
  positions: [30, 60, 90],
};

describe("FlexiPanel placement choices and custom joint list", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    setLanguage("en");
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  const buttonByText = (text: string) => {
    const found = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find((btn) => btn.textContent?.trim() === text);
    if (!found) throw new Error(`Button "${text}" not found`);
    return found;
  };

  it("switches between Evenly, First to last, and One by one, starting with current joint places", () => {
    act(() => {
      root.render(createElement(Harness, { initial: baseSettings }));
    });
    expect(buttonByText("Evenly").getAttribute("aria-checked")).toBe("true");
    expect(host.textContent).toContain("Joints");
    expect(host.textContent).not.toContain("First joint from the start");
    expect(host.querySelectorAll(".flexi-position-row")).toHaveLength(0);

    // Switch to "First to last" -> start/end sliders appear, Joints slider stays.
    act(() => {
      buttonByText("First to last").click();
    });
    expect(buttonByText("First to last").getAttribute("aria-checked")).toBe("true");
    expect(host.textContent).toContain("First joint from the start");
    expect(host.textContent).toContain("Last joint from the end");

    // Switch to "One by one" -> inherits the current start/end joint places (20, 60, 100 on length 120) and hides Joints slider.
    act(() => {
      buttonByText("One by one").click();
    });
    expect(buttonByText("One by one").getAttribute("aria-checked")).toBe("true");
    expect(host.textContent).not.toContain("First joint from the start");
    const inputs = Array.from(host.querySelectorAll<HTMLInputElement>(".flexi-position-input"));
    expect(inputs.map((input) => input.value)).toEqual(["20", "60", "100"]);
    // Joints slider is hidden in One by one mode.
    const sliderNames = Array.from(host.querySelectorAll(".range-property-name")).map((el) => el.textContent?.trim());
    expect(sliderNames).not.toContain("Joints");
  });

  it("adds a joint in the middle of the longest link, removes a joint, and spreads evenly", () => {
    act(() => {
      root.render(createElement(Harness, {
        initial: { ...baseSettings, placement: "custom", positions: [25, 45, 100] },
      }));
    });
    const readValues = () => Array.from(host.querySelectorAll<HTMLInputElement>(".flexi-position-input")).map((el) => el.value);
    expect(readValues()).toEqual(["25", "45", "100"]);

    // Longest link is [45, 100] -> middle is 72.5.
    act(() => {
      buttonByText("Add joint").click();
    });
    expect(readValues()).toEqual(["25", "45", "72.5", "100"]);

    // Remove joint 2 (45).
    const removeBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Remove joint 2"]');
    expect(removeBtn).not.toBeNull();
    act(() => {
      removeBtn!.click();
    });
    expect(readValues()).toEqual(["25", "72.5", "100"]);

    // Spread evenly across 120 -> 30, 60, 90.
    act(() => {
      buttonByText("Spread evenly").click();
    });
    expect(readValues()).toEqual(["30", "60", "90"]);
  });

  it("never lets typing a neighbour's exact position collapse two rows onto the same place", () => {
    act(() => {
      root.render(createElement(Harness, {
        initial: { ...baseSettings, placement: "custom", positions: [45, 80] },
      }));
    });
    const inputs = () => Array.from(host.querySelectorAll<HTMLInputElement>(".flexi-position-input"));
    expect(inputs().map((el) => el.value)).toEqual(["45", "80"]);
    // Focus, type 45 into the second joint field, and press Enter.
    const second = inputs()[1];
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      second.focus();
      nativeSetter.call(second, "45");
      second.dispatchEvent(new Event("input", { bubbles: true }));
      second.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(inputs().map((el) => el.value)).toEqual(["45", "45.5"]);
  });

  it("displays joint distances in inches and highlights the errored joint row", () => {
    const imperial = workspaceForUnits(DEFAULT_WORKPLANE_WORKSPACE, "Imperial");
    act(() => {
      root.render(createElement(Harness, {
        initial: { ...baseSettings, placement: "custom", positions: [25.4, 50.8] },
        length: 101.6,
        workspace: imperial,
        errorJoint: 2,
      }));
    });
    const units = Array.from(host.querySelectorAll(".flexi-position-unit")).map((el) => el.textContent?.trim());
    expect(units).toEqual(["in", "in"]);
    const rows = Array.from(host.querySelectorAll(".flexi-position-row"));
    expect(rows[0].classList.contains("is-error")).toBe(false);
    expect(rows[1].classList.contains("is-error")).toBe(true);
  });

  it("shows In all directions choice with ball-and-ring summary, 10..35° bend slider, and ball diameter", () => {
    act(() => {
      root.render(createElement(Harness, {
        initial: { ...baseSettings, bend: "any", swing: 25, autoSize: false, size: 9.5 },
      }));
    });
    expect(buttonByText("In all directions").getAttribute("aria-checked")).toBe("true");
    expect(host.textContent).toContain("ball-and-ring joint");
    expect(host.textContent).toContain("Bend in all directions");
    expect(host.textContent).toContain("Ball diameter");
    const sliders = Array.from(host.querySelectorAll<HTMLInputElement>('input[type="range"]'));
    const bendSlider = sliders.find((el) => el.min === "10" && el.max === "35");
    expect(bendSlider).toBeDefined();
  });

  it("commits angle and hinge count on Enter/blur, allows clearing and '-', steps on arrow keys, and avoids duplicate error below visible row", () => {
    const outline: FlexiOutline = {
      polygons: [[[0, 0], [60, 0], [60, 30], [0, 30]]],
      width: 60,
      depth: 30,
      height: 5,
      minX: -30,
      maxX: 30,
      minY: 0,
      maxY: 5,
      minZ: -15,
      maxZ: 15,
    };
    act(() => {
      root.render(createElement(Harness, {
        initial: {
          ...baseSettings,
          bend: "fold",
          swing: 45,
          placement: "lines",
          lines: [{ id: "l1", from: [30, -3], to: [30, 33] }],
        },
        length: 60,
        outline,
      }));
    });
    const angleInput = host.querySelector<HTMLInputElement>('input[aria-label="Line 1 angle"]')!;
    const hingesInput = host.querySelector<HTMLInputElement>('input[aria-label="Line 1 number of hinges"]')!;
    expect(angleInput.type).toBe("text");
    expect(angleInput.dataset.wheelStep).toBe("1");
    expect(hingesInput.type).toBe("text");
    expect(hingesInput.dataset.wheelStep).toBe("1");
    expect(angleInput.value).toBe("90");
    expect(hingesInput.value).toBe("1");

    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;

    // Clearing angle or typing "-" must not jump to 0; blurring empty restores 90.
    act(() => {
      angleInput.focus();
      nativeSetter.call(angleInput, "-");
      angleInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(angleInput.value).toBe("-");
    act(() => {
      angleInput.blur();
    });
    expect(angleInput.value).toBe("90");

    // ArrowUp on angle commits at once.
    act(() => {
      angleInput.focus();
      angleInput.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    });
    expect(angleInput.value).toBe("91");

    // Clearing hinges and typing "2" sets 2 (not 12), committing on Enter.
    act(() => {
      hingesInput.focus();
      nativeSetter.call(hingesInput, "");
      hingesInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(hingesInput.value).toBe("");
    act(() => {
      nativeSetter.call(hingesInput, "2");
      hingesInput.dispatchEvent(new Event("input", { bubbles: true }));
      hingesInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      hingesInput.blur();
    });
    expect(hingesInput.value).toBe("2");

    // Error shown at row, not duplicated below list when row is visible.
    act(() => {
      root.render(createElement(Harness, {
        key: "bad",
        initial: {
          ...baseSettings,
          bend: "fold",
          swing: 45,
          placement: "lines",
          lines: [{ id: "l-bad", from: [30, 10], to: [30, 33] }],
        },
        length: 60,
        outline,
      }));
    });
    expect(host.querySelectorAll(".flexi-line-error")).toHaveLength(1);
    expect(host.querySelectorAll(".edge-modifier-error")).toHaveLength(0);
  });
});

describe("Flexi joint preview marks in syncSplitPlane", () => {
  it("builds numbered draggable badges, colours errored joints red, scales them, and disposes Three.js resources", () => {
    const pts: Array<[number, number, number]> = [[-60, 0, -10], [60, 8, 10]];
    const p1 = modelSplitPlane(pts, "x", -35)!;
    const p2 = modelSplitPlane(pts, "x", -15)!;
    const p3 = modelSplitPlane(pts, "x", 40)!;
    const plane = { ...p1, others: [p2, p3], fixed: true };
    const marks: SplitConnectorMarks = {
      points: [],
      radius: 0,
      jointMarks: [
        { number: 1, index: 0, point: [-35, 10, 0], position: -35, offsetMm: 25 },
        { number: 2, index: 1, point: [-15, 10, 0], position: -15, offsetMm: 45, error: true },
        { number: 3, index: 2, point: [40, 10, 0], position: 40, offsetMm: 100 },
      ],
    };
    const splitLayer = new THREE.Group();
    splitLayer.name = "SplitPlane";
    const state = { splitLayer, shapeLayer: new THREE.Group(), needsRender: false } as never;
    syncSplitPlane(state, plane, false, [], marks, null, false, null);

    expect(splitLayer.visible).toBe(true);
    expect(splitLayer.getObjectByName("SplitJointMark-1")).toBeDefined();
    expect(splitLayer.getObjectByName("SplitJointMark-2")).toBeDefined();
    expect(splitLayer.getObjectByName("SplitJointMark-3")).toBeDefined();

    // Error joint plane (index 1 -> first SplitPiecePlane) uses red fill #dc2626.
    const piecePlanes = splitLayer.children.filter((child) => child.name === "SplitPiecePlane");
    expect(piecePlanes).toHaveLength(2);
    const errorSurface = piecePlanes[0].children[0] as THREE.Mesh;
    expect((errorSurface.material as THREE.MeshBasicMaterial).color.getHexString()).toBe("dc2626");
    expect(errorSurface.userData.splitJointMarkIndex).toBe(1);

    // Badges scale to screen pixels via updateSplitPlaneArrowScale.
    const camera = new THREE.PerspectiveCamera(45, 16 / 10, 0.1, 2000);
    camera.position.set(0, 80, 200);
    camera.lookAt(0, 4, 0);
    camera.updateMatrixWorld();
    updateSplitPlaneArrowScale(splitLayer, camera, 800);
    const badge1 = splitLayer.getObjectByName("SplitJointMark-1")!;
    expect(badge1.scale.x).toBeGreaterThan(0);

    // Clearing disposes every non-cached geometry, material, and sprite CanvasTexture.
    const disposedTextures: Array<ReturnType<typeof vi.spyOn>> = [];
    const disposedMaterials: Array<ReturnType<typeof vi.spyOn>> = [];
    splitLayer.traverse((child) => {
      if (child instanceof THREE.Sprite) {
        expect(child.geometry.userData.cached).toBe(true);
        const mat = child.material as THREE.SpriteMaterial;
        disposedMaterials.push(vi.spyOn(mat, "dispose"));
        if (mat.map) disposedTextures.push(vi.spyOn(mat.map, "dispose"));
      }
    });
    expect(disposedTextures).toHaveLength(3);
    syncSplitPlane(state, null);
    expect(splitLayer.visible).toBe(false);
    expect(splitLayer.children).toHaveLength(0);
    disposedTextures.forEach((spy) => expect(spy).toHaveBeenCalledTimes(1));
    disposedMaterials.forEach((spy) => expect(spy).toHaveBeenCalledTimes(1));
  });
});
