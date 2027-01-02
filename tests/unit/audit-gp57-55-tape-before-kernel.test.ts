import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as THREE from "three";
import manifoldModule from "manifold-3d";
import ts from "typescript";
import { expect, it, vi } from "vitest";
import * as viewport from "@/components/WorkplaneViewport";
import { findShapeObject, tapePointWorld, type TapeModel, type ThreeState } from "@/components/workplane/ViewportOverlays";
import { createShapeObject, tapeShapeTopologyKey } from "@/components/workplane/viewportShapeObjects";
import { followTapeEdges, withTapeTopologyKeys } from "@/components/workplane/viewportTape";
import { manifoldRevision, rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { makeShapeFromAsset, toolbarShapeAssets } from "@/lib/shapeCatalog";
import type { WorkplaneShape } from "@/types/layerling";

/*
 * A design opens before the mesh kernel has loaded, and entry stairs, a brick, a rim or a tower stand in the view as their
 * stand-ins until then. The measurements kept with the design were held against those: a corner only the whole body has
 * was not found, and the measurement was deleted, in the design as well.
 */

const source = readFileSync(resolve("apps/web/src/components/WorkplaneViewport.tsx"), "utf8");

/** The viewport's effect that follows the bodies with the measurements, to run with the view's own functions. */
function tapeEffect() {
  const marker = source.indexOf("const current = withTapeTopologyKeys(tapeModelRef.current");
  const start = source.lastIndexOf("useEffect(() => {", marker);
  const end = source.indexOf("\n  }, [", marker);
  const deps = source.slice(end, source.indexOf("]", end));
  const body = source.slice(source.indexOf("{", start) + 1, end);
  // The functions the viewport keeps to itself, as they stand in it.
  const own = ["tapeNormalizedLineSegments", "tapePointToSegmentDistance", "tapeObjectBuilt", "tapeAttachmentMatchesTopology"].map((name) => {
    const at = source.indexOf(`function ${name}(`);
    return source.slice(at, source.indexOf("\n}\n", at) + 3);
  }).join("\n");
  const js = ts.transpileModule(`${own}\nfunction effect() {${body}\n}\neffect();`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  return { js, deps };
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const tapeShapeDimensions = (object: THREE.Object3D) => object.userData.tapeDimensions as [number, number, number];

it("keeps the measurements of a design that opens before the mesh kernel is there", async () => {
  const bodies = ["entryStairs", "brick", "rim", "latticeTower", "box"].map((id) => ({
    ...makeShapeFromAsset(toolbarShapeAssets.find((asset) => asset.kind === id)!, [0, 0, 0]), id,
  } as WorkplaneShape));
  const standIns = new Map(bodies.map((shape) => [shape.id, { shape, object: createShapeObject(shape, true) }]));
  expect(manifoldRevision()).toBe(0);
  const runtime = await manifoldModule();
  runtime.setup();
  // The form of a stand-in as the view reads it from the drawn body while the kernel is missing.
  const keysBefore = new Map([...standIns].map(([id, { object }]) => [id, object.userData.tapeTopologyKey as string]));
  const { js, deps } = tapeEffect();

  // Saved with the kernel there: the drawn corners of each body, and a corner of a box that has changed since.
  rememberManifoldRuntime(runtime);
  const points: TapeModel["points"] = [];
  const whole = new Map(bodies.map((shape) => [shape.id, { shape, object: createShapeObject({ ...shape }, true) }]));
  whole.forEach(({ shape, object }) => {
    object.updateMatrixWorld(true);
    const size = tapeShapeDimensions(object);
    const corners = new Map<string, [number, number, number]>();
    object.traverse((child) => {
      if (!(child instanceof THREE.Line)) return;
      const position = child.geometry.getAttribute("position");
      for (let index = 0; index < position.count; index += 1) {
        const at = object.worldToLocal(new THREE.Vector3().fromBufferAttribute(position, index).applyMatrix4(child.matrixWorld));
        const place: [number, number, number] = [at.x / size[0], at.y / size[1], at.z / size[2]];
        corners.set(place.map((value) => value.toFixed(3)).join(), place);
      }
    });
    [...corners.values()].slice(0, 200).forEach((normalized, index) => points.push({
      id: `${shape.id}-${index}`, x: 0, y: 0, z: 0, attachment: { shapeId: shape.id, normalized, kind: "vertex", topologyKey: tapeShapeTopologyKey(shape) },
    }));
  });
  points.push({ id: "stale", x: 0, y: 0, z: 0, attachment: { shapeId: "box", normalized: [0.2, 0.5, 0.1], kind: "vertex", topologyKey: "another form" } });

  const tapeModelRef = { current: { points: points, segments: [], startPointId: null, hover: null } as TapeModel };
  const tapeFittedShapesRef = { current: new Map<string, WorkplaneShape>() };
  const store = vi.fn((next: TapeModel) => { tapeModelRef.current = next; });
  const run = (records: typeof standIns, revision: number, shapes = bodies) => {
    const scope = {
      THREE, clamp, tapeShapeDimensions, findShapeObject, tapePointWorld, withTapeTopologyKeys, followTapeEdges,
      // As the kernel stands at that moment.
      manifoldRevision: () => revision,
      tapeShapeTopologyKey: (shape: WorkplaneShape) => (revision === 0 ? keysBefore.get(shape.id)! : tapeShapeTopologyKey(shape)),
      tapeEdgeMatchesTopology: viewport.tapeEdgeMatchesTopology, tapeResizedRoundEdge: viewport.tapeResizedRoundEdge,
      historyViewActive: false, shapes, tapeModelRef, tapeFittedShapesRef, threeRef: { current: { shapeRecords: records } as unknown as ThreeState },
      tapeElementStartRef: { current: null }, tapePointDragRef: { current: null }, storeTapeModel: store,
    };
    new Function(...Object.keys(scope), js)(...Object.values(scope));
  };
  const kept = () => Object.fromEntries(bodies.map(({ id }) => [id, tapeModelRef.current.points.filter((point) => point.attachment?.shapeId === id && point.id !== "stale").length]));
  const all = kept();
  expect(all.entryStairs).toBeGreaterThan(20);

  // The design opens: the stand-ins are in the view.
  run(standIns, 0);
  expect(kept()).toEqual(all);
  // The kernel has loaded, the bodies are drawn whole, and now a measurement that fits no longer is taken away.
  expect(deps).toContain("drawRound");
  run(whole, 1);
  expect(kept()).toEqual(all);
  expect(tapeModelRef.current.points.some((point) => point.id === "stale")).toBe(false);
});
