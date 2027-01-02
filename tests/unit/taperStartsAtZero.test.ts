// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShapeInspector } from "@/components/workplane/ShapeInspector";
import { cornerKeepsBothSides, resizeAnchorPointForFrame, resizeShapeAlongFrameNormal, resizeSelectionFromHandle, resizeShapeFromFrameHandle, resizeSignsForHandle, type TransformDragState } from "@/components/workplane/viewportResize";
import { shapeCenter } from "@/components/workplane/ViewportOverlays";
import { selectionFrameForShapes } from "@/components/workplane/viewportShapeObjects";
import { worldBoxOfShapes } from "@/lib/scaleByPercent";
import { mcpConeRoundPatch, mcpFootprintSizePatch } from "@/lib/mcpShapeSettings";
import { horizontalPlacementWorkplane } from "@/lib/placementWorkplane";
import { footprintFollowerPatch } from "@/lib/scaleByPercent";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import {
  canonicalizeShape,
  coneMadeRoundPatch,
  coneNeedsMakingRound,
  coneSeenDiameters,
  patchKeepingConeRound,
  patchKeepingTaper,
  shapeHasTaper,
  shapeTaperDimensions,
} from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!HTMLElement.prototype.scrollTo) HTMLElement.prototype.scrollTo = () => {};

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function shapeOf(kind: WorkplaneShape["kind"], overrides: Partial<WorkplaneShape> = {}): WorkplaneShape {
  return { id: `t-${kind}`, kind, name: kind, color: "#3b82f6", width: 40, depth: 40, height: 40, x: 0, z: 0, elevation: 0, rotation: 0, ...overrides };
}

/** A body after a change, as the editor makes it: the two rules, then the tidy-up. */
function changed(shape: WorkplaneShape, patch: Partial<WorkplaneShape>) {
  return canonicalizeShape({ ...shape, ...patchKeepingTaper(shape, patchKeepingConeRound(shape, patch)) } as WorkplaneShape);
}

/** The hole cone of a lamp shade from a real design: round, but with a taper of its own stored in millimetres. */
const lightShadeHole = shapeOf("cone", {
  width: 167.7,
  depth: 167.7,
  height: 69.33,
  baseRadius: 83.85,
  topRadius: 42.41,
  hole: true,
  taperBottomWidth: 187.79,
  taperBottomDepth: 187.79,
  taperTopWidth: 171.7,
  taperTopDepth: 171.7,
});

describe("a size change keeps the taper", () => {
  it("lets no taper appear when the stored taper sizes only copied the body", () => {
    const box = shapeOf("box", { taperTopWidth: 40, taperTopDepth: 40, taperBottomWidth: 40, taperBottomDepth: 40 });
    expect(shapeHasTaper(box)).toBe(false);
    const wider = changed(box, { width: 60, size: 60 });
    expect(shapeHasTaper(wider)).toBe(false);
    expect(wider.taperTopWidth).toBeUndefined();
  });

  it("keeps a real taper's share of the body", () => {
    const box = shapeOf("box", { taperTopWidth: 30, taperTopDepth: 40, taperBottomWidth: 40, taperBottomDepth: 40 });
    const wider = changed(box, { width: 80, size: 80 });
    const taper = shapeTaperDimensions(wider);
    expect(taper.topWidth).toBeCloseTo(60, 6);
    expect(taper.bottomWidth).toBeCloseTo(80, 6);
    expect(taper.topDepth).toBeCloseTo(40, 6);
  });

  it("passes a change of the taper itself on as it is", () => {
    const box = shapeOf("box", { taperTopWidth: 30 });
    const patch = { width: 80, taperTopWidth: 20 };
    expect(patchKeepingTaper(box, patch)).toBe(patch);
  });

  it("moves a tapered cone's bottom, not its top, when its bottom radius changes", () => {
    const before = coneSeenDiameters(lightShadeHole);
    const after = coneSeenDiameters(changed(lightShadeHole, { baseRadius: 80, width: 160, depth: 160, size: 160 }));
    expect(after.bottomX).toBeLessThan(before.bottomX - 5);
    expect(after.topX).toBeCloseTo(before.topX, 6);
  });
});

describe("a round cone stays round", () => {
  const plate = horizontalPlacementWorkplane();
  function pull(shape: WorkplaneShape, handleKey: string, by: THREE.Vector3) {
    const frame = selectionFrameForShapes([shape], [shape.id], plate)!;
    const signs = resizeSignsForHandle(handleKey);
    const start = frame.center.clone().add(new THREE.Vector3((signs.x * frame.width) / 2, 0, (signs.z * frame.depth) / 2));
    const transform = {
      startShape: shape,
      items: [{ id: shape.id, startShape: shape, startCenter: shapeCenter(shape), startQuaternion: new THREE.Quaternion().setFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(shape.rotationX ?? 0), 0, 0)) }],
      selectionFrame: frame,
      scaleStartPoint: start,
      scaleSigns: signs,
      scaleAnchorPoint: resizeAnchorPointForFrame(frame, signs),
    } as unknown as TransformDragState;
    const patch = resizeShapeFromFrameHandle(transform, start.clone().add(by), handleKey, false, false, 0, 1000);
    return changed(shape, patch);
  }

  it("takes a width alone both ways, its bottom and top radii along", () => {
    const cone = shapeOf("cone", { baseRadius: 20, topRadius: 5 });
    const wider = changed(cone, { width: 60, size: 60 });
    expect(wider.width).toBe(60);
    expect(wider.depth).toBe(60);
    expect(wider.baseRadius).toBe(30);
    expect(wider.topRadius).toBeCloseTo(7.5, 6);
    // An explicitly set topRadius or baseRadius in the same patch wins.
    expect(changed(cone, { width: 60, topRadius: 5 }).topRadius).toBe(5);
    expect(changed(cone, { width: 60, baseRadius: 25 }).baseRadius).toBe(25);
  });

  it("gives the same radii across dragging, 3D dimension mark, patchKeepingConeRound and MCP (normal and tip-down)", () => {
    const frustum = shapeOf("cone", { width: 20, depth: 20, size: 20, baseRadius: 10, topRadius: 5 });
    const tipDown = shapeOf("cone", { width: 20, depth: 20, size: 20, baseRadius: 0, topRadius: 10 });
    for (const [cone, expected] of [
      [frustum, { width: 40, depth: 40, baseRadius: 20, topRadius: 10 }],
      [tipDown, { width: 40, depth: 40, baseRadius: 0, topRadius: 20 }],
    ] as const) {
      // 1. Dragging Z side, X side, and corner: diameter applies both ways, opposite edge stays anchored.
      const draggedZ = pull(cone, "near", new THREE.Vector3(0, 0, 20));
      expect(draggedZ).toMatchObject(expected);
      expect(draggedZ.z).toBeCloseTo(10, 6);
      expect(draggedZ.x).toBeCloseTo(0, 6);

      const draggedX = pull(cone, "right", new THREE.Vector3(20, 0, 0));
      expect(draggedX).toMatchObject(expected);
      expect(draggedX.x).toBeCloseTo(10, 6);
      expect(draggedX.z).toBeCloseTo(0, 6);

      const draggedCorner = pull(cone, "near-right", new THREE.Vector3(10, 0, 30));
      expect(draggedCorner).toMatchObject(expected);
      expect(draggedCorner.x).toBeCloseTo(10, 6);
      expect(draggedCorner.z).toBeCloseTo(10, 6);

      // 2. patchKeepingConeRound (width or depth alone)
      expect(changed(cone, { width: 40 })).toMatchObject(expected);
      expect(changed(cone, { depth: 40 })).toMatchObject(expected);

      // 3. 3D dimension mark (width and depth, round cone path in WorkplaneViewport)
      for (const _axis of ["width", "depth"] as const) {
        const markPatch: Partial<WorkplaneShape> = {
          width: 40,
          depth: 40,
          size: 40,
          ...footprintFollowerPatch(cone, 40 / 20, 40 / 20),
          baseRadius: cone.baseRadius === 0 ? 0 : 40 / 2,
        };
        expect(changed(cone, markPatch)).toMatchObject(expected);
      }

      // 4. MCP (mcpConeRoundPatch + mcpFootprintSizePatch): not double-scaled
      for (const params of [{ width: 40 }, { depth: 40 }] as const) {
        const patch: Partial<WorkplaneShape> = { ...params };
        Object.assign(patch, mcpConeRoundPatch(cone, patch));
        Object.assign(patch, mcpFootprintSizePatch(cone, patch, params));
        expect(canonicalizeShape({ ...cone, ...patch } as WorkplaneShape)).toMatchObject(expected);
      }
    }
  });

  it("keeps a lying cone round and on the plate, at a side handle and at the height handle", () => {
    const lying = shapeOf("cone", { width: 20, depth: 20, size: 20, height: 30, baseRadius: 10, topRadius: 4, rotationX: 90 });
    const onPlate = { ...lying, elevation: -worldBoxOfShapes([lying]).min.y };
    expect(worldBoxOfShapes([onPlate]).min.y).toBeCloseTo(0, 5);
    const expected = { width: 30, depth: 30, baseRadius: 15, topRadius: 6 };

    const side = pull(onPlate, "right", new THREE.Vector3(10, 0, 0));
    expect(side).toMatchObject(expected);
    expect(worldBoxOfShapes([side]).min.y).toBeCloseTo(0, 5);

    const frame = selectionFrameForShapes([onPlate], [onPlate.id], plate)!;
    const higher = changed(onPlate, resizeShapeAlongFrameNormal(onPlate, frame, frame.height + 10, false));
    expect(higher).toMatchObject(expected);
    expect(worldBoxOfShapes([higher]).min.y).toBeCloseTo(0, 5);
  });

  it("keeps a lying cone round and on the plate when it is pulled together with a box", () => {
    const lying = shapeOf("cone", { width: 20, depth: 20, size: 20, height: 30, baseRadius: 10, topRadius: 4, rotationX: 90 });
    const cone = { ...lying, elevation: -worldBoxOfShapes([lying]).min.y };
    const shapes = [cone, shapeOf("box", { x: 40, width: 20, depth: 20, height: 20 })];
    const frame = selectionFrameForShapes(shapes, shapes.map((shape) => shape.id), plate)!;
    const signs = resizeSignsForHandle("right");
    const start = frame.center.clone().add(new THREE.Vector3(frame.width / 2, 0, 0));
    const items = shapes.map((shape) => ({ id: shape.id, startShape: shape, startCenter: shapeCenter(shape), startQuaternion: new THREE.Quaternion().setFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(shape.rotationX ?? 0), 0, 0)) }));
    const transform = { startShape: cone, items, selectionFrame: frame, scaleStartPoint: start, scaleSigns: signs, scaleAnchorPoint: resizeAnchorPointForFrame(frame, signs) } as unknown as TransformDragState;
    const patches = resizeSelectionFromHandle(transform, start.clone().add(new THREE.Vector3(20, 0, 0)), "right", false, false, 0, 1000);
    const wider = changed(cone, patches.find((entry) => entry.id === cone.id)!.patch);
    expect(wider.width).toBeGreaterThan(25);
    expect(wider.depth).toBeCloseTo(wider.width!, 5);
    expect(wider.baseRadius).toBeCloseTo(wider.width! / 2, 4);
    expect(worldBoxOfShapes([wider]).min.y).toBeCloseTo(0, 3);
  });

  it("offers no separate snap for width and depth at the corner of a round cone, only of an oval one", () => {
    expect(cornerKeepsBothSides(shapeOf("cone"))).toBe(false);
    expect(cornerKeepsBothSides(shapeOf("cone", { depth: 50 }))).toBe(true);
  });

  it("leaves an oval cone from an older design to each direction, also when dragged", () => {
    const oval = shapeOf("cone", { width: 160, depth: 175, baseRadius: 80, topRadius: 40 });
    expect(patchKeepingConeRound(oval, { width: 170 })).toEqual({ width: 170 });
    const draggedZ = pull(oval, "near", new THREE.Vector3(0, 0, 25));
    expect(draggedZ.width).toBeCloseTo(160, 6);
    expect(draggedZ.depth).toBeCloseTo(200, 6);
  });

  it("inspector radius fields do not change the other radius", () => {
    const cone = shapeOf("cone", { width: 40, depth: 40, size: 40, baseRadius: 20, topRadius: 5 });
    const { container, onUpdate } = renderInspector(cone);
    const typeIn = (id: string, value: string) => {
      const input = row(container, id)!.querySelector<HTMLInputElement>('input[type="text"]')!;
      act(() => input.focus());
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      act(() => input.blur());
    };
    typeIn("baseRadius", "30");
    const afterBase = changed(cone, onUpdate.mock.calls[0][0]);
    expect(afterBase.baseRadius).toBe(30);
    expect(afterBase.topRadius).toBe(5);
    typeIn("topRadius", "12");
    const afterTop = changed(cone, onUpdate.mock.calls[1][0]);
    expect(afterTop.topRadius).toBe(12);
    expect(afterTop.baseRadius).toBe(20);
  });
});

describe("Make round", () => {
  it("keeps what is seen of the lamp shade's hole cone and clears the taper", () => {
    expect(coneNeedsMakingRound(lightShadeHole)).toBe(true);
    const seen = coneSeenDiameters(lightShadeHole);
    expect(seen.bottomX).toBeCloseTo(187.79, 2);
    expect(seen.topX).toBeCloseTo((2 * 42.41 * 171.7) / 167.7, 6);
    const round = canonicalizeShape({ ...lightShadeHole, ...coneMadeRoundPatch(lightShadeHole) } as WorkplaneShape);
    expect(coneNeedsMakingRound(round)).toBe(false);
    expect(shapeHasTaper(round)).toBe(false);
    expect(round.width).toBeCloseTo(187.79, 2);
    expect(round.depth).toBeCloseTo(187.79, 2);
    expect(coneSeenDiameters(round).topX).toBeCloseTo(seen.topX, 6);
  });

  it("averages an oval's two ways", () => {
    const oval = shapeOf("cone", { width: 160, depth: 176, baseRadius: 80, topRadius: 40 });
    const round = canonicalizeShape({ ...oval, ...coneMadeRoundPatch(oval) } as WorkplaneShape);
    expect(round.width).toBeCloseTo(168, 6);
    expect(round.depth).toBeCloseTo(168, 6);
  });
});

function renderInspector(shape: WorkplaneShape, onUpdate = vi.fn()) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(createElement(ShapeInspector, { shape, snap: 1, snapOpen: false, workspace: DEFAULT_WORKPLANE_WORKSPACE, onUpdate, onSnapChange: vi.fn(), onSnapOpenChange: vi.fn() }));
  });
  return { container: host, onUpdate };
}

const row = (container: HTMLElement, id: string) => container.querySelector<HTMLLabelElement>(`label.range-property[data-property="${id}"]`);

describe("the panel", () => {
  it("shows a cone its radii and height only", () => {
    const { container } = renderInspector(shapeOf("cone", { baseRadius: 20, topRadius: 5 }));
    expect(row(container, "baseRadius")).not.toBeNull();
    expect(row(container, "topRadius")).not.toBeNull();
    expect(row(container, "height")).not.toBeNull();
    expect(row(container, "width")).toBeNull();
    expect(row(container, "length")).toBeNull();
    expect(container.querySelector('[data-testid="cone-make-round"]')).toBeNull();
  });

  it("offers Make round on a cone that needs it", () => {
    const { container, onUpdate } = renderInspector(lightShadeHole);
    const button = container.querySelector<HTMLButtonElement>('[data-testid="cone-make-round"]');
    expect(button).not.toBeNull();
    act(() => button!.click());
    expect(onUpdate.mock.calls[0][0]).toEqual(coneMadeRoundPatch(lightShadeHole));
  });
});
