import { readFileSync } from "node:fs";
import path from "node:path";
import * as THREE from "three";
import manifoldModule from "manifold-3d";
import { beforeAll, describe, expect, it } from "vitest";
import { pickFlexiLinesOverlay, syncFlexiLinesOverlay } from "@/components/workplane/FlexiLinesOverlay";
import type { ThreeState } from "@/components/workplane/ViewportOverlays";
import { evaluateFlexiLines, flexiLineToWorld, type FlexiOutline } from "@/lib/flexiLines";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { libraryShapeAssets, makeShapeFromAsset } from "@/lib/shapeCatalog";
import { createSkadisGeometry, DEFAULT_SKADIS_BOARD, DEFAULT_SKADIS_SPACER, skadisBoardLayout } from "@/lib/skadisGeometry";
import { canonicalizeShape } from "@/lib/workplaneShapes";

function makeOverlayTestState(width = 800, height = 600): ThreeState {
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-60, 60, 45, -45, 0.1, 500);
  camera.position.set(0, 100, 0);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();

  const domElement = {
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height, right: width, bottom: height, x: 0, y: 0, toJSON: () => ({}) }),
  } as HTMLCanvasElement;

  return {
    scene,
    camera,
    renderer: { domElement } as unknown as THREE.WebGLRenderer,
    raycaster: new THREE.Raycaster(),
    pointer: new THREE.Vector2(),
    needsRender: false,
  } as unknown as ThreeState;
}

function projectToClient(state: ThreeState, world: THREE.Vector3) {
  const rect = state.renderer.domElement.getBoundingClientRect();
  const p = world.clone().project(state.camera);
  return {
    x: rect.left + ((p.x + 1) / 2) * rect.width,
    y: rect.top + ((1 - p.y) / 2) * rect.height,
  };
}

describe("Audit gp58-32: Flexi line touch hit radius", () => {
  it("gives touch pointers a 28 px hit radius around line endpoints (matching pickSplitJointMark) while keeping mouse picking precise", () => {
    const prevDocument = (globalThis as Record<string, unknown>).document;
    (globalThis as Record<string, unknown>).document = {
      createElement: () => ({ width: 0, height: 0, getContext: () => null }),
    };
    try {
    const state = makeOverlayTestState(800, 600);
    const outline: FlexiOutline = {
      polygons: [[[0, 0], [80, 0], [80, 40], [0, 40]]],
      width: 80,
      depth: 40,
      height: 5,
      minX: -40,
      maxX: 40,
      minY: 0,
      maxY: 5,
      minZ: -20,
      maxZ: 20,
    };
    const { resolved } = evaluateFlexiLines(outline, [{ from: [40, -4], to: [40, 44], size: "medium" }], 0.4, 45);
    syncFlexiLinesOverlay(state, { outline, resolved, clearance: 0.4, drawing: false });

    const fromWorld = new THREE.Vector3(0, 5.14, 24);
    const toWorld = new THREE.Vector3(0, 5.14, -24);
    const fromPx = projectToClient(state, fromWorld);
    const toPx = projectToClient(state, toWorld);

    // 18 px off the "from" endpoint knob (outside the 1.6 mm sphere ~ 11 px radius, inside 28 px touch target).
    expect(pickFlexiLinesOverlay(state, fromPx.x + 18, fromPx.y, "mouse")).toBeNull();
    expect(pickFlexiLinesOverlay(state, fromPx.x + 18, fromPx.y, "touch")).toEqual({ lineIndex: 0, kind: "from" });

    // 18 px inward along the line bar from "to" (ray hits the invisible "line" bar, touch must still prefer the endpoint).
    expect(pickFlexiLinesOverlay(state, toPx.x, toPx.y + 18, "mouse")).toEqual({ lineIndex: 0, kind: "line" });
    expect(pickFlexiLinesOverlay(state, toPx.x, toPx.y + 18, "touch")).toEqual({ lineIndex: 0, kind: "to" });

    // 35 px off the endpoint knob (outside 28 px touch target): miss.
    expect(pickFlexiLinesOverlay(state, fromPx.x + 35, fromPx.y, "touch")).toBeNull();

    // Direct hit on the first hinge box still picks the hinge for both mouse and touch.
    const h0 = resolved[0].hinges[0];
    const h0Pt: [number, number] = [resolved[0].from[0] + resolved[0].dir[0] * h0, resolved[0].from[1] + resolved[0].dir[1] * h0];
    const h0World = flexiLineToWorld(h0Pt, outline, outline.maxY + 0.18);
    const hingeWorld = new THREE.Vector3(...h0World);
    const hingePx = projectToClient(state, hingeWorld);
    expect(pickFlexiLinesOverlay(state, hingePx.x, hingePx.y, "mouse")).toEqual({ lineIndex: 0, kind: "hinge", hingeIndex: 0 });
    expect(pickFlexiLinesOverlay(state, hingePx.x, hingePx.y, "touch")).toEqual({ lineIndex: 0, kind: "hinge", hingeIndex: 0 });

    syncFlexiLinesOverlay(state, null);
    } finally {
      (globalThis as Record<string, unknown>).document = prevDocument;
    }
  });

  it("passes event.pointerType to pickFlexiLinesOverlay in WorkplaneViewport", () => {
    const src = readFileSync(path.resolve("apps/web/src/components/WorkplaneViewport.tsx"), "utf8");
    expect(src).toContain("pickFlexiLinesOverlay(state, event.clientX, event.clientY, event.pointerType)");
  });
});

describe("Audit gp58-32: SKADIS board depth centering at height = 30 mm", () => {
  beforeAll(async () => {
    const runtime = await manifoldModule();
    runtime.setup();
    rememberManifoldRuntime(runtime);
  });

  it("centres a 30 mm tall board (with 0 fitting screw holes) on z = 0 instead of offsetting by the unused spacer", () => {
    const boardAsset = libraryShapeAssets.find((a) => a.id === "skadisBoard")!;
    const board30 = canonicalizeShape({ ...makeShapeFromAsset(boardAsset, { x: 0, z: 0 }), height: 30 });
    expect(skadisBoardLayout(board30.width, board30.height, board30.skadisClearance, true).screws).toHaveLength(0);

    const geom30 = createSkadisGeometry(board30);
    geom30.computeBoundingBox();
    const bb30 = geom30.boundingBox!;
    geom30.dispose();
    expect(bb30.max.z - bb30.min.z).toBeCloseTo(DEFAULT_SKADIS_BOARD, 3);
    expect(bb30.min.z).toBeCloseTo(-DEFAULT_SKADIS_BOARD / 2, 3);
    expect(bb30.max.z).toBeCloseTo(DEFAULT_SKADIS_BOARD / 2, 3);

    // shape.depth keeps the user's spacer setting so growing height back restores the bosses.
    expect(board30.depth).toBeCloseTo(DEFAULT_SKADIS_BOARD + DEFAULT_SKADIS_SPACER, 3);
    const board60 = canonicalizeShape({ ...board30, height: 60 });
    const geom60 = createSkadisGeometry(board60);
    geom60.computeBoundingBox();
    const bb60 = geom60.boundingBox!;
    geom60.dispose();
    expect(bb60.max.z - bb60.min.z).toBeCloseTo(DEFAULT_SKADIS_BOARD + DEFAULT_SKADIS_SPACER, 3);
    expect(bb60.min.z).toBeCloseTo(-(DEFAULT_SKADIS_BOARD + DEFAULT_SKADIS_SPACER) / 2, 3);
    expect(bb60.max.z).toBeCloseTo((DEFAULT_SKADIS_BOARD + DEFAULT_SKADIS_SPACER) / 2, 3);
  });
});
