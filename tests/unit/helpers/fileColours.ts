import { strFromU8, unzipSync } from "fflate";
import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";
import { createShapeObject, flushGroupDisplayMerges } from "@/components/workplane/viewportShapeObjects";
import { restoreGroupedChildren } from "@/lib/editorBooleans";
import { meshForShape } from "@/lib/editorMeshCore";
import type { WorkplaneShape } from "@/types/layerling";

/*
 * The colours of an exported file held against those the 3D view shows, point by point all over the surface: the file
 * is read back from its bytes, the view's bodies are the very objects the editor draws. Lengths are in mm.
 */

/** Triangles in the editor's frame (Y up), nine numbers each, with a colour ("#rrggbb", small letters) and the body they belong to. */
export type ColouredSurface = { positions: number[]; colours: string[]; bodies: number[] };

const newSurface = (): ColouredSurface => ({ positions: [], colours: [], bodies: [] });

/** The bodies as the 3D view draws them once it has joined the parts of plain groups, holes left out. */
export function viewSurface(shapes: readonly WorkplaneShape[]): ColouredSurface {
  const surface = newSurface();
  const drawn = shapes.filter((shape) => !shape.hole && !shape.hidden);
  drawn.forEach((shape) => createShapeObject(shape));
  flushGroupDisplayMerges();
  drawn.forEach((shape, body) => {
    const object = createShapeObject(shape);
    object.updateMatrixWorld(true);
    object.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (!mesh.isMesh || !mesh.userData.shapeSurface) return;
      const geometry = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
      const position = geometry.getAttribute("position");
      const colours = geometry.getAttribute("color");
      const materials = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.MeshStandardMaterial[];
      const mirrored = mesh.matrixWorld.determinant() < 0;
      const corner = new THREE.Vector3();
      for (let at = 0; at + 2 < position.count; at += 3) {
        for (const index of mirrored ? [0, 2, 1] : [0, 1, 2]) surface.positions.push(...corner.fromBufferAttribute(position, at + index).applyMatrix4(mesh.matrixWorld).toArray());
        const run = Array.isArray(mesh.material) ? geometry.groups.find(({ start, count }) => at >= start && at < start + count) : null;
        const material = materials[run?.materialIndex ?? 0];
        const colour = material.vertexColors && colours ? new THREE.Color(colours.getX(at), colours.getY(at), colours.getZ(at)) : material.color;
        surface.colours.push(`#${colour.getHexString()}`);
        surface.bodies.push(body);
      }
    });
  });
  return surface;
}

const attribute = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];

/** What a slicer reads from `paint_color` on a whole triangle: the filament's number (TriangleSelector, two bits "not split" first). */
function paintedFilament(text: string): number {
  const digits = [...text].reverse().map((digit) => parseInt(digit, 16));
  if (digits[0] !== 0xc) return digits[0] / 4;
  return digits[1] === 0xf ? 18 + digits[2] : 3 + digits[1];
}

/**
 * A 3MF layerling wrote, read from its text alone. A triangle's colour is the one of the colour group it names; where a
 * slicer reads its filament from the paint on it, or from the object when nothing is painted, that has to be the same.
 */
export function threeMfSurface(bytes: Uint8Array): ColouredSurface {
  const model = strFromU8(unzipSync(bytes)["3D/3dmodel.model"]);
  const surface = newSurface();
  const groups = [...model.matchAll(/<m:colorgroup id="(\d+)"><m:color color="(#\w{6})/g)].map((match) => ({ id: match[1], colour: match[2].toLowerCase() }));
  const colourOf = new Map(groups.map(({ id, colour }) => [id, colour]));
  [...model.matchAll(/<object ([^>]*)>(.*?)<\/object>/gs)].forEach(([, head, content], body) => {
    const corners = [...content.matchAll(/<vertex [^>]*>/g)].map(([tag]) => ["x", "y", "z"].map((axis) => Number(attribute(tag, axis))));
    const own = colourOf.get(attribute(head, "pid")!);
    for (const [tag] of content.matchAll(/<triangle [^>]*>/g)) {
      const colour = colourOf.get(attribute(tag, "pid")!)!;
      const paint = attribute(tag, "paint_color");
      const printed = paint ? groups[paintedFilament(paint) - 1]?.colour : own;
      if (printed !== colour) throw new Error(`a slicer prints ${printed} where the file says ${colour}: ${tag}`);
      for (const name of ["v1", "v2", "v3"]) {
        const [x, y, z] = corners[Number(attribute(tag, name))];
        surface.positions.push(x, z, -y);
      }
      surface.colours.push(colour);
      surface.bodies.push(body);
    }
  });
  return surface;
}

/** An OBJ layerling wrote. A corner has one colour for all its faces, so a body of several says each face's in a comment ("# colour #"). */
export function objSurface(bytes: Uint8Array): ColouredSurface {
  const surface = newSurface();
  const corners: { at: number[]; colour: string }[] = [];
  let body = -1;
  let named: string | null = null;
  for (const line of strFromU8(bytes).split("\n")) {
    const [kind, ...rest] = line.trim().split(/\s+/);
    if (kind === "o") {
      body += 1;
      named = null;
    } else if (line.startsWith("# colour #")) named = line.trim().slice(9);
    else if (kind === "v") {
      const [x, y, z, ...rgb] = rest.map(Number);
      corners.push({ at: [x, z, -y], colour: `#${rgb.map((value) => Math.round(value * 255).toString(16).padStart(2, "0")).join("")}` });
    } else if (kind === "f") {
      const three = rest.map((entry) => corners[parseInt(entry, 10) - 1]);
      three.forEach(({ at }) => surface.positions.push(...at));
      surface.colours.push(named ?? three[0].colour);
      surface.bodies.push(body);
    }
  }
  return surface;
}

/** Points all over a triangle, none further than `step` from the next, each with the area it stands for. */
function samplesOf(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  step: number,
  out: THREE.Vector3,
  take: (point: THREE.Vector3, area: number) => void,
) {
  const stepSq = step * step;
  const halve = (
    x0: number, y0: number, z0: number,
    x1: number, y1: number, z1: number,
    x2: number, y2: number, z2: number,
  ) => {
    const abSq = (x1 - x0) ** 2 + (y1 - y0) ** 2 + (z1 - z0) ** 2;
    const bcSq = (x2 - x1) ** 2 + (y2 - y1) ** 2 + (z2 - z1) ** 2;
    const caSq = (x0 - x2) ** 2 + (y0 - y2) ** 2 + (z0 - z2) ** 2;
    const longestSq = abSq >= bcSq ? (abSq >= caSq ? abSq : caSq) : (bcSq >= caSq ? bcSq : caSq);
    if (longestSq <= stepSq) {
      const ux = x1 - x0, uy = y1 - y0, uz = z1 - z0;
      const vx = x2 - x0, vy = y2 - y0, vz = z2 - z0;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      out.set((x0 + x1 + x2) / 3, (y0 + y1 + y2) / 3, (z0 + z1 + z2) / 3);
      take(out, 0.5 * Math.hypot(nx, ny, nz));
    } else if (longestSq === abSq) {
      const mx = (x0 + x1) * 0.5, my = (y0 + y1) * 0.5, mz = (z0 + z1) * 0.5;
      halve(x0, y0, z0, mx, my, mz, x2, y2, z2);
      halve(mx, my, mz, x1, y1, z1, x2, y2, z2);
    } else if (longestSq === bcSq) {
      const mx = (x1 + x2) * 0.5, my = (y1 + y2) * 0.5, mz = (z1 + z2) * 0.5;
      halve(x0, y0, z0, x1, y1, z1, mx, my, mz);
      halve(x0, y0, z0, mx, my, mz, x2, y2, z2);
    } else {
      const mx = (x2 + x0) * 0.5, my = (y2 + y0) * 0.5, mz = (z2 + z0) * 0.5;
      halve(x0, y0, z0, x1, y1, z1, mx, my, mz);
      halve(mx, my, mz, x1, y1, z1, x2, y2, z2);
    }
  };
  halve(ax, ay, az, bx, by, bz, cx, cy, cz);
}

function treeOf(positions: readonly number[]) {
  const geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(Float32Array.from(positions), 3));
  return new MeshBVH(geometry, { indirect: true });
}

type ViewIndex = { tree: MeshBVH; normals: Float32Array };
const viewIndexCache = new WeakMap<ColouredSurface, ViewIndex>();

function viewIndexOf(view: ColouredSurface): ViewIndex {
  let entry = viewIndexCache.get(view);
  if (entry) return entry;
  const pos = view.positions;
  const triCount = view.colours.length;
  const normals = new Float32Array(triCount * 3);
  for (let i = 0; i < triCount; i += 1) {
    const o = i * 9;
    const ux = pos[o + 3] - pos[o], uy = pos[o + 4] - pos[o + 1], uz = pos[o + 5] - pos[o + 2];
    const vx = pos[o + 6] - pos[o], vy = pos[o + 7] - pos[o + 1], vz = pos[o + 8] - pos[o + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len > 0) {
      normals[i * 3] = nx / len;
      normals[i * 3 + 1] = ny / len;
      normals[i * 3 + 2] = nz / len;
    }
  }
  entry = { tree: treeOf(pos), normals };
  viewIndexCache.set(view, entry);
  return entry;
}

const ON_SURFACE = 0.02;
const RAY = new THREE.Vector3(0.5773, 0.5774, 0.5775).normalize();

/** Whether a point lies in a solid: a ray from there leaves it once more than it goes in, for each of its bodies that lie in each other. */
const holds = (tree: MeshBVH, point: THREE.Vector3) => tree.raycast(new THREE.Ray(point, RAY), THREE.DoubleSide).reduce((out, { face }) => out + Math.sign(face!.normal.dot(RAY)), 0) !== 0;

/** The solids that show a colour each, parts of groups that show their parts' colours one by one, in the order of the Objects list. */
export function solidsIn(shapes: readonly WorkplaneShape[]): { colour: string; tree: MeshBVH }[] {
  return shapes.flatMap((shape): { colour: string; tree: MeshBVH }[] => {
    if (shape.hole || shape.hidden) return [];
    if (shape.groupedShapes?.length && (shape.multicolor || shape.groupOperation === "bundle")) return solidsIn(restoreGroupedChildren(shape));
    const mesh = meshForShape({ ...shape, paint: undefined });
    return [{ colour: shape.color.toLowerCase(), tree: treeOf(mesh.faces.flatMap((face) => face.flatMap((corner) => mesh.vertices[corner]))) }];
  });
}

export type ColourComparison = {
  /** The area in all, and of the part of it that lies on no surface the view has: the walls of holes. */
  area: number;
  walls: number;
  /** The area in a colour the view does not show there, and where it was found. */
  wrong: number;
  wrongWalls: number;
  examples: { at: number[]; file: string; shown: string[]; wall: boolean }[];
  /** The area of the walls in each colour. */
  wallColours: Record<string, number>;
};

/**
 * The colour of every place of a file's surface against the one the view shows there. Where the view has no surface, on
 * the wall of a hole that is not grouped, it is that of the part the hole runs through, the first in the Objects list
 * that has the place just below the wall; `shapes` are the bodies of the design. A place within `margin` of a border
 * between two colours may have either.
 */
export function compareColours(file: ColouredSurface, shapes: readonly WorkplaneShape[], { step = 0.7, margin = 0.06, view = viewSurface(shapes) }: { step?: number; margin?: number; view?: ColouredSurface } = {}): ColourComparison {
  const { tree, normals } = viewIndexOf(view);
  let solids: { colour: string; tree: MeshBVH }[][] | null = null;
  const result: ColourComparison = { area: 0, walls: 0, wrong: 0, wrongWalls: 0, examples: [], wallColours: {} };
  const [normal, near, side, samplePoint, probe] = Array.from({ length: 5 }, () => new THREE.Vector3());
  const [along, across] = [new THREE.Vector3(), new THREE.Vector3()];
  const marginSq = margin * margin;
  // Of each body the first part there: where two bodies lie in each other either may have been left standing.
  const partsAt = (point: THREE.Vector3) =>
    (solids ??= shapes.map((shape) => solidsIn([shape]))).flatMap((parts) => parts.find((solid) => holds(solid.tree, point))?.colour ?? []);
  const pos = file.positions;
  const shown = new Set<string>();
  for (let face = 0; face < file.colours.length; face += 1) {
    const colour = file.colours[face];
    const o = face * 9;
    const ax = pos[o], ay = pos[o + 1], az = pos[o + 2];
    const bx = pos[o + 3], by = pos[o + 4], bz = pos[o + 5];
    const cx = pos[o + 6], cy = pos[o + 7], cz = pos[o + 8];
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len * 0.5 < 1e-9) continue;
    const invLen = 1 / len;
    const fnx = nx * invLen, fny = ny * invLen, fnz = nz * invLen;
    normal.set(fnx, fny, fnz);
    samplesOf(ax, ay, az, bx, by, bz, cx, cy, cz, step, samplePoint, (point, area) => {
      result.area += area;
      shown.clear();
      let nearestSq = Infinity;
      tree.shapecast({
        intersectsBounds: (box) => box.distanceToPoint(point) <= margin,
        intersectsTriangle: (drawn, index) => {
          const no = index * 3;
          if (normals[no] * fnx + normals[no + 1] * fny + normals[no + 2] * fnz < 0.9) return false;
          const distSq = drawn.closestPointToPoint(point, near).distanceToSquared(point);
          if (distSq > marginSq) return false;
          if (distSq < nearestSq) nearestSq = distSq;
          shown.add(view.colours[index]);
          return false;
        },
      });
      const wall = nearestSq > ON_SURFACE * ON_SURFACE;
      if (wall) {
        result.walls += area;
        result.wallColours[colour] = (result.wallColours[colour] ?? 0) + area;
        shown.clear();
        along.set(ux, uy, uz).normalize();
        across.crossVectors(normal, along).normalize();
        for (const [u, v] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
          // What the hole left there can be a skin thinner than the first of these depths.
          for (const depth of [0.03, 0.003]) {
            probe.copy(point).addScaledVector(normal, -depth).addScaledVector(along, u * margin).addScaledVector(across, v * margin);
            partsAt(probe).forEach((found) => shown.add(found));
          }
        }
      }
      if (shown.has(colour)) return;
      if (wall) result.wrongWalls += area;
      else result.wrong += area;
      if (result.examples.length < 12 || (wall && result.examples.length < 40)) result.examples.push({ at: point.toArray().map((value) => Number(value.toFixed(3))), file: colour, shown: [...shown], wall });
    });
  }
  return result;
}

/** The volume of the bodies together, and the edges that are not shared by two faces going opposite ways, corners at one place taken as one. */
export function solidity(surface: ColouredSurface): { volume: number; openEdges: number } {
  let volume = 0;
  const pos = surface.positions;
  const uses = new Map<string, number>();
  const keys = ["", "", ""];
  for (let face = 0; face < surface.colours.length; face += 1) {
    const o = face * 9;
    const ax = pos[o], ay = pos[o + 1], az = pos[o + 2];
    const bx = pos[o + 3], by = pos[o + 4], bz = pos[o + 5];
    const cx = pos[o + 6], cy = pos[o + 7], cz = pos[o + 8];
    volume += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
    keys[0] = `${Math.round(ax * 1e5)},${Math.round(ay * 1e5)},${Math.round(az * 1e5)}`;
    keys[1] = `${Math.round(bx * 1e5)},${Math.round(by * 1e5)},${Math.round(bz * 1e5)}`;
    keys[2] = `${Math.round(cx * 1e5)},${Math.round(cy * 1e5)},${Math.round(cz * 1e5)}`;
    const body = surface.bodies[face];
    for (let e = 0; e < 3; e += 1) {
      const k0 = keys[e];
      const k1 = keys[(e + 1) % 3];
      if (k0 === k1) continue;
      const key = k0 < k1 ? `${body}|${k0}|${k1}` : `${body}|${k1}|${k0}`;
      uses.set(key, (uses.get(key) ?? 0) + (k0 < k1 ? 1 : -1));
    }
  }
  let openEdges = 0;
  for (const count of uses.values()) if (count) openEdges += 1;
  return { volume, openEdges };
}
