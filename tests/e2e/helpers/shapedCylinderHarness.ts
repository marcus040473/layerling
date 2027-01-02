import * as THREE from "three";
import { beforeAll, expect } from "vitest";
import { OcctKernel } from "occt-wasm";
import type { ShapedCylinderFields } from "@/lib/shapedCylinder";
import { shapedHeightForEdge } from "@/lib/shapedCylinder";
import { movedShapedCylinderSolid, shapedCylinderSolid } from "@/lib/shapedCylinderSolid";
import { SHAPED_CASES } from "../../unit/shapedCylinderCases";

export let cad: OcctKernel;

beforeAll(async () => {
  cad = await OcctKernel.init();
}, 120_000);

export function meshVolume(geometry: THREE.BufferGeometry) {
  const at = geometry.getAttribute("position");
  let sum = 0;
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < at.count; i += 3) {
    a.fromBufferAttribute(at, i); b.fromBufferAttribute(at, i + 1); c.fromBufferAttribute(at, i + 2);
    sum += a.dot(b.cross(c));
  }
  return sum / 6;
}

const OVAL_OFFSET_NAMES = new Set(["oval", "oval ring", "oval ring, thick wall", "dished bean", "dished bean ring"]);
const BEAN_OFFSET_NAMES = new Set(["bean", "bean ring", "deepest bean"]);

export const SHAPED_OFFSET_OVAL = SHAPED_CASES.filter(([name]) => OVAL_OFFSET_NAMES.has(name));
export const SHAPED_OFFSET_BEAN = SHAPED_CASES.filter(([name]) => BEAN_OFFSET_NAMES.has(name));
export const SHAPED_OFFSET_ROUND = SHAPED_CASES.filter(([name]) => !OVAL_OFFSET_NAMES.has(name) && !BEAN_OFFSET_NAMES.has(name));

export function checkMovedShapedCylinder(size: { width: number; depth: number }, edge: number, fields: ShapedCylinderFields) {
  const height = shapedHeightForEdge(size, fields, edge);
  const solid = shapedCylinderSolid(cad, { ...fields, ...size, height });
  const box = cad.getBoundingBox(solid);
  for (const grow of [-1.5, -0.8, 0.3]) {
    const next = movedShapedCylinderSolid(cad, { ...fields, ...size, height }, grow);
    if (next === null) continue;
    expect(cad.isValid(next)).toBe(true);
    const now = cad.getBoundingBox(next);
    expect(now.xmax - now.xmin).toBeCloseTo(box.xmax - box.xmin + 2 * grow, 1);
    expect(now.zmax - now.zmin).toBeCloseTo(box.zmax - box.zmin + 2 * grow, 1);
    if (grow < 0) {
      const hollow = cad.cut(solid, next);
      expect(cad.getVolume(hollow) / (cad.getVolume(solid) - cad.getVolume(next))).toBeCloseTo(1, 4);
      cad.release(hollow);
    }
    cad.release(next);
  }
  cad.release(solid);
}
