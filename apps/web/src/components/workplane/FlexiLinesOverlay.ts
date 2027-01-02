import * as THREE from "three";
import { disposeObject, RENDER_LAYER_HELPERS, setObjectRenderLayer, type ThreeState } from "@/components/workplane/ViewportOverlays";
import {
  flexiLineHingeLength,
  flexiLineToWorld,
  worldToFlexiLine,
  type FlexiOutline,
  type FlexiPoint2,
  type ResolvedFlexiLine,
} from "@/lib/flexiLines";

export type FlexiLinesOverlayData = {
  outline: FlexiOutline;
  resolved: readonly ResolvedFlexiLine[];
  clearance: number;
  drawing: boolean;
  draft?: { from: FlexiPoint2; to: FlexiPoint2 } | null;
};

export type FlexiLineHit = {
  lineIndex: number;
  kind: "from" | "to" | "line" | "hinge";
  hingeIndex?: number;
};

const groups = new WeakMap<ThreeState, THREE.Group>();
const badgeTextures = new Map<string, THREE.CanvasTexture>();

function createLineBadgeTexture(number: number, isError: boolean) {
  const key = `${number}:${isError ? "err" : "ok"}`;
  const existing = badgeTextures.get(key);
  if (existing) return existing;
  const size = 96;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const cx = size / 2;
    const cy = size / 2;
    const r = 38;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = isError ? "#dc2626" : "#0284c7";
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.font = "700 34px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(isError ? `!${number}` : String(number), cx, cy + 2);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  badgeTextures.set(key, texture);
  return texture;
}

/** A flat bar `width` wide from `from` to `to`, whole or in dashes, that the pointer passes through. */
function addBar(group: THREE.Group, from: THREE.Vector3, to: THREE.Vector3, color: number, width: number, dashed: boolean, renderOrder: number) {
  const length = from.distanceTo(to);
  if (!(length > 1e-3)) return;
  const pieces = dashed ? Math.min(199, Math.max(1, Math.round((length / (5 * width) + 1) / 2) * 2 - 1)) : 1;
  const sideX = ((to.z - from.z) / length) * (width / 2);
  const sideZ = (-(to.x - from.x) / length) * (width / 2);
  const corners: number[] = [];
  const faces: number[] = [];
  for (let index = 0; index < pieces; index += 2) {
    const start = from.clone().lerp(to, index / pieces);
    const end = from.clone().lerp(to, (index + 1) / pieces);
    const first = corners.length / 3;
    for (const point of [start, end]) {
      corners.push(point.x - sideX, point.y, point.z - sideZ, point.x + sideX, point.y, point.z + sideZ);
    }
    faces.push(first, first + 1, first + 2, first + 2, first + 1, first + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(corners, 3));
  geometry.setIndex(faces);
  const bar = new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, depthTest: false, transparent: true, opacity: 0.95 }),
  );
  bar.renderOrder = renderOrder;
  bar.raycast = () => {};
  group.add(bar);
}

/** Draws custom hinge lines, endpoint handles, true-size hinge boxes, numbered badges and error markers. */
export function syncFlexiLinesOverlay(state: ThreeState, overlay: FlexiLinesOverlayData | null) {
  const previous = groups.get(state);
  if (previous) {
    state.scene.remove(previous);
    disposeObject(previous);
    groups.delete(state);
  }
  if (!overlay) {
    state.needsRender = true;
    return;
  }

  const group = new THREE.Group();
  group.name = "FlexiLinesOverlay";
  const { outline, resolved, clearance, draft } = overlay;
  const yTop = outline.maxY + 0.14;
  const handleRadius = Math.max(1.2, Math.min(2.6, Math.hypot(outline.width, outline.depth) * 0.018));

  for (const line of resolved) {
    const isError = Boolean(line.issue);
    const color = isError ? 0xdc2626 : 0x0284c7;
    const pFrom = flexiLineToWorld(line.from, outline, yTop);
    const pTo = flexiLineToWorld(line.to, outline, yTop);
    const vFrom = new THREE.Vector3(...pFrom);
    const vTo = new THREE.Vector3(...pTo);

    // Main cut line as a flat bar, since drawn lines are one pixel thin everywhere (in pieces when invalid, so that is
    // not shown by colour alone).
    addBar(group, vFrom, vTo, color, handleRadius * 0.4, isError, 910);

    // Invisible wide hit bar along the whole line for dragging the whole line.
    if (line.length > 0.5) {
      const mid = vFrom.clone().add(vTo).multiplyScalar(0.5);
      const yaw = Math.atan2(vTo.x - vFrom.x, vTo.z - vFrom.z);
      const hitBar = new THREE.Mesh(
        new THREE.BoxGeometry(2.6, 0.6, line.length),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      hitBar.position.copy(mid);
      hitBar.rotation.y = yaw;
      hitBar.userData.flexiLineHit = { lineIndex: line.index, kind: "line" } satisfies FlexiLineHit;
      group.add(hitBar);
    }

    // Endpoint drag handles (from & to). All marks are "transparent" so they are drawn after the grid, which would cover them beside the body.
    for (const [kind, pos] of [["from", vFrom], ["to", vTo]] as const) {
      const knob = new THREE.Mesh(
        new THREE.SphereGeometry(handleRadius, 14, 10),
        new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true }),
      );
      knob.position.copy(pos);
      knob.renderOrder = 914;
      knob.userData.flexiLineHit = { lineIndex: line.index, kind } satisfies FlexiLineHit;
      group.add(knob);

      const ring = new THREE.Mesh(
        new THREE.RingGeometry(handleRadius * 1.15, handleRadius * 1.45, 20),
        new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, depthTest: false, transparent: true }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(pos.x, yTop + 0.02, pos.z);
      ring.renderOrder = 913;
      ring.raycast = () => {};
      group.add(ring);
    }

    // True-size hinges along the line, draggable along the line.
    const hingeLen = flexiLineHingeLength(line.metrics, clearance);
    const hingeWidth = 2 * line.metrics.R;
    const yaw = Math.atan2(vTo.x - vFrom.x, vTo.z - vFrom.z);
    for (let hIdx = 0; hIdx < line.hinges.length; hIdx += 1) {
      const v = line.hinges[hIdx];
      const pt2: FlexiPoint2 = [line.from[0] + line.dir[0] * v, line.from[1] + line.dir[1] * v];
      const wp = flexiLineToWorld(pt2, outline, yTop + 0.04);
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(Math.max(0.8, hingeWidth), 0.25, Math.max(1, hingeLen)),
        new THREE.MeshBasicMaterial({
          color: isError ? 0xef4444 : 0x38bdf8,
          transparent: true,
          opacity: 0.45,
          depthTest: false,
        }),
      );
      box.position.set(wp[0], wp[1], wp[2]);
      box.rotation.y = yaw;
      box.renderOrder = 911;
      box.userData.flexiLineHit = { lineIndex: line.index, kind: "hinge", hingeIndex: hIdx } satisfies FlexiLineHit;
      group.add(box);

      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(box.geometry),
        new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }),
      );
      edges.position.copy(box.position);
      edges.rotation.copy(box.rotation);
      edges.renderOrder = 912;
      edges.raycast = () => {};
      group.add(edges);
    }

    // Numbered badge sprite at midpoint.
    const midPt = vFrom.clone().add(vTo).multiplyScalar(0.5);
    const badgeScale = Math.max(4.5, Math.min(9, Math.hypot(outline.width, outline.depth) * 0.075));
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: createLineBadgeTexture(line.number, isError),
        transparent: true,
        depthTest: false,
        depthWrite: false,
      }),
    );
    sprite.geometry.userData.cached = true;
    sprite.position.set(midPt.x, yTop + badgeScale * 0.7, midPt.z);
    sprite.scale.set(badgeScale, badgeScale, 1);
    sprite.renderOrder = 916;
    sprite.raycast = () => {};
    group.add(sprite);

    // Invalid spot marker (red X + ring) so the exact problem spot is clearly marked.
    if (line.issue) {
      const sp = flexiLineToWorld(line.issue.spot, outline, yTop + 0.16);
      const r = Math.max(1.8, handleRadius * 1.4);
      const crossPts = [
        new THREE.Vector3(sp[0] - r, sp[1], sp[2] - r),
        new THREE.Vector3(sp[0] + r, sp[1], sp[2] + r),
        new THREE.Vector3(sp[0] - r, sp[1], sp[2] + r),
        new THREE.Vector3(sp[0] + r, sp[1], sp[2] - r),
      ];
      const cross = new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints(crossPts),
        new THREE.LineBasicMaterial({ color: 0xdc2626, depthTest: false, transparent: true }),
      );
      cross.renderOrder = 918;
      cross.raycast = () => {};
      group.add(cross);

      const spotRing = new THREE.Mesh(
        new THREE.RingGeometry(r * 1.1, r * 1.45, 24),
        new THREE.MeshBasicMaterial({ color: 0xdc2626, side: THREE.DoubleSide, depthTest: false, transparent: true }),
      );
      spotRing.rotation.x = -Math.PI / 2;
      spotRing.position.set(sp[0], sp[1], sp[2]);
      spotRing.renderOrder = 917;
      spotRing.raycast = () => {};
      group.add(spotRing);
    }
  }

  // Live line currently being drawn by pointer drag.
  if (draft) {
    const pFrom = flexiLineToWorld(draft.from, outline, yTop + 0.08);
    const pTo = flexiLineToWorld(draft.to, outline, yTop + 0.08);
    addBar(group, new THREE.Vector3(...pFrom), new THREE.Vector3(...pTo), 0xd97813, handleRadius * 0.4, true, 915);
  }

  group.traverse((child) => setObjectRenderLayer(child, RENDER_LAYER_HELPERS));
  group.updateMatrixWorld(true);
  state.scene.add(group);
  groups.set(state, group);
  state.needsRender = true;
}

/** Projects a pointer client coordinate onto the horizontal plane at the body's top, returning `[x, y]` in line coordinates. */
export function flexiLinePlanePoint(
  state: ThreeState,
  clientX: number,
  clientY: number,
  outline: FlexiOutline,
): FlexiPoint2 | null {
  const rect = state.renderer.domElement.getBoundingClientRect();
  if (!(rect.width > 0 && rect.height > 0)) return null;
  const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
  const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
  state.pointer.set(ndcX, ndcY);
  state.raycaster.setFromCamera(state.pointer, state.camera);
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -outline.maxY);
  const hit = new THREE.Vector3();
  if (!state.raycaster.ray.intersectPlane(plane, hit)) return null;
  return worldToFlexiLine(hit.x, hit.z, outline);
}

const HIT_PRIORITY: Record<FlexiLineHit["kind"], number> = { from: 0, to: 0, hinge: 1, line: 2 };
const FLEXI_LINE_TOUCH_ENDPOINT_PX = 28;
const flexiEndpointWorld = new THREE.Vector3();

/** Picks an endpoint, hinge, or line from the FlexiLinesOverlay under the pointer. */
export function pickFlexiLinesOverlay(state: ThreeState, clientX: number, clientY: number, pointerType = "mouse"): FlexiLineHit | null {
  const group = groups.get(state);
  if (!group || !group.children.length) return null;
  const rect = state.renderer.domElement.getBoundingClientRect();
  if (!(rect.width > 0 && rect.height > 0)) return null;
  const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
  const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
  group.updateWorldMatrix(true, true);
  state.pointer.set(ndcX, ndcY);
  state.raycaster.setFromCamera(state.pointer, state.camera);
  const prevFirstHit = (state.raycaster as THREE.Raycaster & { firstHitOnly?: boolean }).firstHitOnly;
  const prevLayers = state.raycaster.layers.mask;
  let hits: THREE.Intersection[];
  try {
    (state.raycaster as THREE.Raycaster & { firstHitOnly?: boolean }).firstHitOnly = false;
    state.raycaster.layers.set(RENDER_LAYER_HELPERS);
    hits = state.raycaster.intersectObjects(group.children, true);
  } finally {
    (state.raycaster as THREE.Raycaster & { firstHitOnly?: boolean }).firstHitOnly = prevFirstHit;
    state.raycaster.layers.mask = prevLayers;
  }
  let best: FlexiLineHit | null = null;
  for (const hit of hits) {
    const data = hit.object.userData.flexiLineHit as FlexiLineHit | undefined;
    if (!data) continue;
    if (!best || HIT_PRIORITY[data.kind] < HIT_PRIORITY[best.kind]) {
      best = data;
    }
  }
  if (best?.kind === "from" || best?.kind === "to" || best?.kind === "hinge") return best;
  if (pointerType === "touch") {
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    let nearest: FlexiLineHit | null = null;
    let nearestDist = FLEXI_LINE_TOUCH_ENDPOINT_PX;
    group.traverse((child) => {
      const data = child.userData.flexiLineHit as FlexiLineHit | undefined;
      if (!data || (data.kind !== "from" && data.kind !== "to")) return;
      child.getWorldPosition(flexiEndpointWorld);
      const projected = flexiEndpointWorld.project(state.camera);
      if (projected.z < -1 || projected.z > 1) return;
      const sx = ((projected.x + 1) / 2) * rect.width;
      const sy = ((1 - projected.y) / 2) * rect.height;
      const dist = Math.hypot(px - sx, py - sy);
      if (dist <= nearestDist) {
        nearestDist = dist;
        nearest = data;
      }
    });
    if (nearest) return nearest;
  }
  return best;
}
