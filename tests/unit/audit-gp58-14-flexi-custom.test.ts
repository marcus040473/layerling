// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FlexiPanel, type FlexiToolSettings } from "@/components/workplane/FlexiPanel";
import {
  flexiAddJointPosition,
  flexiDragJointPosition,
  flexiFitCustomPositions,
} from "@/lib/flexiJoints";
import { boundsForShapes, boundsForShapesOfVertices } from "@/lib/editorMeshCore";
import { setLanguage } from "@/lib/i18n";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const repoRoot = path.resolve(__dirname, "../..");

function EditorFlexiHarness({ initial, length }: { initial: FlexiToolSettings; length: number }) {
  const [settings, setSettings] = useState(initial);
  return createElement(FlexiPanel, {
    targetName: "Bar",
    settings,
    length,
    workspace: DEFAULT_WORKPLANE_WORKSPACE,
    busy: false,
    error: null,
    errorJoint: null,
    onChange: (patch) => setSettings((current) => {
      const endMax = Math.max(1, Math.floor(length / 2));
      const next = { ...current, ...patch };
      return {
        ...next,
        start: Math.min(next.start, endMax),
        end: Math.min(next.end, endMax),
        positions: next.placement === "custom" ? flexiFitCustomPositions(next.positions, length) : next.positions,
      };
    }),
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
  placement: "ends",
  start: 50,
  end: 50,
  positions: [25, 50, 75],
};

describe("audit gp58-14: flexi custom placement panel, bounds, and touch hover", () => {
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

  it("caps First-to-last sliders with floor(length/2) and never collapses custom joints to duplicates", () => {
    // Odd length 101 mm: editor and preview clamp endMax to floor(101/2) = 50.
    act(() => {
      root.render(createElement(EditorFlexiHarness, { initial: baseSettings, length: 101 }));
    });
    const ranges = Array.from(host.querySelectorAll<HTMLInputElement>('input[type="range"]'));
    const endSliders = ranges.slice(-2);
    expect(endSliders.map((el) => Number(el.max))).toEqual([50, 50]);

    // Switching from collapsed ends (start=50, end=50 on length 100) to One by one keeps joints strictly distinct and draggable.
    act(() => {
      root.render(createElement(EditorFlexiHarness, { initial: baseSettings, length: 100 }));
    });
    act(() => {
      buttonByText("One by one").click();
    });
    const values = Array.from(host.querySelectorAll<HTMLInputElement>(".flexi-position-input")).map((el) => Number(el.value));
    expect(values).toHaveLength(3);
    expect(values[1]).toBeGreaterThan(values[0]);
    expect(values[2]).toBeGreaterThan(values[1]);
    const dragged = flexiDragJointPosition(values, 1, 62, 100, 1);
    expect(dragged[1]).toBe(62);
  });

  it("adds a joint inside the end margin so LayerlingEditor's flexiFitCustomPositions preserves existing custom positions", () => {
    const initial = [1.8, 3.5, 5.2, 6.9, 8.2];
    const added = flexiAddJointPosition(initial, 10);
    expect(added).not.toBeNull();
    const fitted = flexiFitCustomPositions(added!, 10);
    expect(fitted).toEqual(added);
    for (const kept of initial) {
      expect(fitted).toContain(kept);
    }
    expect(fitted[0]).toBeGreaterThan(1);
    expect(fitted[fitted.length - 1]).toBeLessThan(9);
  });

  it("measures flexiExtent from real vertex bounds so cylinderWrap previews match the wrapped arc", () => {
    const editorSrc = fs.readFileSync(path.join(repoRoot, "apps/web/src/components/LayerlingEditor.tsx"), "utf8");
    const fnStart = editorSrc.indexOf("const flexiExtent = useCallback(");
    expect(fnStart).toBeGreaterThan(-1);
    const fnBody = editorSrc.slice(fnStart, fnStart + 350);
    expect(fnBody).toContain("boundsForShapesOfVertices(");

    // Cylinder-wrapped arc: full cylinder diameter is 100 x 100, while vertices cover only x in [-25..25], z in [35..50].
    const wrapped = canonicalizeShape({
      id: "cw-arc",
      name: "Arc",
      kind: "mesh",
      color: "#3b82f6",
      x: 0,
      z: 0,
      elevation: 0,
      size: 100,
      width: 100,
      depth: 100,
      height: 8,
      rotation: 0,
      locked: false,
      hidden: false,
      cylinderWrap: { diameter: 100 },
      importedMesh: {
        positions: [
          -25, 0, 35, 25, 0, 35, 25, 0, 50,
          -25, 0, 35, 25, 0, 50, -25, 0, 50,
          -25, 8, 35, 25, 8, 50, 25, 8, 35,
          -25, 8, 35, -25, 8, 50, 25, 8, 50,
        ],
        baseWidth: 100,
        baseHeight: 8,
        baseDepth: 100,
      },
    } as WorkplaneShape);
    const loose = boundsForShapes([wrapped]);
    const tight = boundsForShapesOfVertices([wrapped]);
    expect(loose.maxX - loose.minX).toBe(100);
    expect(tight.minX).toBeCloseTo(-25, 4);
    expect(tight.maxX).toBeCloseTo(25, 4);
    expect(tight.minZ).toBeCloseTo(35, 4);
    expect(tight.maxZ).toBeCloseTo(50, 4);
  });

  it("clears joint mark hover state after touch pointerup so badges do not stay stuck highlighted", () => {
    const viewportSrc = fs.readFileSync(path.join(repoRoot, "apps/web/src/components/WorkplaneViewport.tsx"), "utf8");
    const marker = viewportSrc.indexOf("finishSplitHover: (clientX, clientY) =>");
    expect(marker).toBeGreaterThan(-1);
    const snippet = viewportSrc.slice(marker, marker + 550);
    expect(snippet).toContain('event.pointerType === "touch"');
  });
});
