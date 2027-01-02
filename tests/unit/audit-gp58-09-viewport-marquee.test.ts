import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { shapeGeometryTouchesScreenRect } from "@/components/WorkplaneViewport";
import type { ThreeState } from "@/components/workplane/ViewportOverlays";

function makeViewportState(mesh: THREE.Mesh, shapeId: string, sectionPlane: THREE.Plane | null = null): ThreeState {
  const camera = new THREE.PerspectiveCamera(45, 800 / 600, 0.1, 2000);
  camera.position.set(0, 0, 120);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();

  const group = new THREE.Group();
  mesh.userData.shapeId = shapeId;
  group.add(mesh);
  group.updateMatrixWorld(true);

  const shapeRecords = new Map([[shapeId, { object: group }]]);
  return {
    camera,
    scene: new THREE.Scene(),
    renderer: {
      domElement: {
        width: 800,
        height: 600,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
      },
      clippingPlanes: [],
    },
    sectionPlane,
    shapeRecords,
    viewSize: { width: 800, height: 600 },
  } as unknown as ThreeState;
}

describe("audit gp58-09: shapeGeometryTouchesScreenRect streaming path & viewport batching", () => {
  it("short-circuits on triangle 0 for a large non-indexed mesh without touching later vertices", () => {
    const triCount = 50_000;
    const raw = new Float32Array(triCount * 9);
    // Triangle 0 sits right at the center of the camera view (world origin).
    raw.set([-5, -5, 0, 5, -5, 0, 0, 5, 0], 0);
    // Remaining triangles sit far away so only triangle 0 hits the center rect.
    for (let t = 1; t < triCount; t += 1) {
      const base = t * 9;
      raw[base] = 500;
      raw[base + 3] = 501;
      raw[base + 6] = 500;
      raw[base + 7] = 1;
    }

    let reads = 0;
    const trackedArray = new Proxy(raw, {
      get(target, prop) {
        if (typeof prop === "string" && /^\d+$/.test(prop)) reads += 1;
        return Reflect.get(target, prop);
      },
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(trackedArray, 3));
    const mesh = new THREE.Mesh(geometry);
    const state = makeViewportState(mesh, "huge");

    const hit = shapeGeometryTouchesScreenRect(state, "huge", { left: 390, top: 290, right: 410, bottom: 310 });
    expect(hit).toBe(true);
    // Old eager pre-transform loop read all 150,000 vertices (450,000 array reads).
    // Streaming path stops after triangle 0 (9 float reads).
    expect(reads).toBeLessThan(100);
  });

  it("matches indexed and non-indexed results on hits, misses, behind-camera triangles, and section clips", () => {
    const indexedGeo = new THREE.BoxGeometry(20, 20, 20);
    const nonIndexedGeo = indexedGeo.toNonIndexed();
    const indexedState = makeViewportState(new THREE.Mesh(indexedGeo), "box");
    const nonIndexedState = makeViewportState(new THREE.Mesh(nonIndexedGeo), "box");

    const rects = [
      { left: 380, top: 280, right: 420, bottom: 320 }, // center hit
      { left: 0, top: 0, right: 30, bottom: 30 },       // top-left miss
      { left: 350, top: 250, right: 450, bottom: 350 }, // enclose
      { left: 400, top: 300, right: 790, bottom: 590 }, // edge straddle
    ];
    for (const rect of rects) {
      expect(shapeGeometryTouchesScreenRect(nonIndexedState, "box", rect)).toBe(
        shapeGeometryTouchesScreenRect(indexedState, "box", rect),
      );
    }

    // Behind-camera mesh must miss in both paths.
    const behindMesh = new THREE.Mesh(nonIndexedGeo.clone());
    behindMesh.position.set(0, 0, 200);
    const behindState = makeViewportState(behindMesh, "behind");
    expect(shapeGeometryTouchesScreenRect(behindState, "behind", { left: 0, top: 0, right: 800, bottom: 600 })).toBe(false);

    // Clipped half-box still excludes cut-away air.
    const clipPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0); // keeps x <= 0
    const clippedState = makeViewportState(new THREE.Mesh(nonIndexedGeo.clone()), "clipped", clipPlane);
    expect(shapeGeometryTouchesScreenRect(clippedState, "clipped", { left: 415, top: 290, right: 440, bottom: 310 })).toBe(false);
    expect(shapeGeometryTouchesScreenRect(clippedState, "clipped", { left: 360, top: 290, right: 385, bottom: 310 })).toBe(true);
  });

  it("batches drag-end commits via updateShapeBatch and uses Set for additive marquee", () => {
    const viewport = readFileSync(
      resolve(__dirname, "../../apps/web/src/components/WorkplaneViewport.tsx"),
      "utf8",
    );
    const finishStart = viewport.indexOf("const finishDrag = useCallback(");
    const finishEnd = viewport.indexOf("finishDragRef.current = finishDrag;", finishStart);
    const finishSlice = viewport.slice(finishStart, finishEnd);
    expect(finishSlice).toContain("const currentSet = new Set(current);");
    expect(finishSlice).toContain("if (dragChanges.length > 0) updateShapeBatch(dragChanges);");
    expect(finishSlice).not.toContain("shapesRef.current.find(");
  });
});
