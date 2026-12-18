import * as THREE from "three";
import { toCreasedNormals } from "@/lib/creasedNormals";
import { steelProfileLayout, type SteelProfileFields, type SteelProfileLayout, type SteelProfilePoint } from "@/lib/steelProfile";

/**
 * The body of a corrugated sheet or steel section (Discussion #2824): its cross-section (lib/steelProfile.ts) run
 * straight along x. It is one closed prism from the start, with a hole through it for a hollow section, so it needs no
 * kernel to be joined and is the same body before and after the kernel has loaded.
 */

type Sized = SteelProfileFields & { width?: number; depth?: number; height?: number; size?: number };

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** The prism's triangles, three corners of (x, y, z) each, facing out, in the part's own measures. */
function prismTriangles(layout: SteelProfileLayout): number[] {
  const { outline, hole } = layout;
  const x0 = -layout.length / 2;
  const x1 = layout.length / 2;
  const out: number[] = [];
  const corner = (x: number, p: SteelProfilePoint) => out.push(x, p.y, p.z);
  // The sides: an outline turning counter-clockwise (z towards y) faces out with the corners in this order; the hole
  // turns the other way, so its sides face into the hole, which is out of the body.
  for (const loop of hole.length ? [outline, hole] : [outline]) {
    for (let i = 0; i < loop.length; i += 1) {
      const p = loop[i];
      const q = loop[(i + 1) % loop.length];
      corner(x0, p); corner(x1, q); corner(x0, q);
      corner(x0, p); corner(x1, p); corner(x1, q);
    }
  }
  // The ends: a triangle turning counter-clockwise faces towards -x, the near end; the far end is turned over.
  const contour = outline.map((p) => new THREE.Vector2(p.z, p.y));
  const holes = hole.length ? [hole.map((p) => new THREE.Vector2(p.z, p.y))] : [];
  const all = [...outline, ...hole];
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(contour, holes)) {
    const a = all[i];
    const b = all[j];
    const c = all[k];
    const turn = (b.z - a.z) * (c.y - a.y) - (b.y - a.y) * (c.z - a.z);
    const [p, q, r] = turn > 0 ? [a, b, c] : [a, c, b];
    corner(x0, p); corner(x0, q); corner(x0, r);
    corner(x1, p); corner(x1, r); corner(x1, q);
  }
  return out;
}

/**
 * The part's triangles in its box: the cross-section centred across, its foot at y = 0, the length centred on x,
 * stretched as much as the box is larger than the settings give.
 */
export function steelProfileTriangles(shape: Sized): Float32Array {
  const layout = steelProfileLayout(shape);
  const base = prismTriangles(layout);
  const ratio = (box: number | undefined, own: number) => (finite(box) && box > 0 && own > 0 ? box / own : 1);
  const sx = ratio(shape.width ?? shape.size, layout.length);
  const sy = ratio(shape.height, layout.height);
  const sz = ratio(shape.depth ?? shape.size, layout.width);
  const positions = new Float32Array(base.length);
  for (let i = 0; i < base.length; i += 3) {
    positions[i] = base[i] * sx;
    positions[i + 1] = base[i + 1] * sy;
    positions[i + 2] = base[i + 2] * sz;
  }
  return positions;
}

/** The part as the view draws it, and the mesh the editor's other tools take (editorMeshCore). */
export function createSteelProfileGeometry(shape: Sized): THREE.BufferGeometry {
  const raw = new THREE.BufferGeometry();
  raw.setAttribute("position", new THREE.Float32BufferAttribute(steelProfileTriangles(shape), 3));
  // A sinusoidal sheet turns by a few degrees from one facet to the next and is drawn smooth; a section's corners stay sharp.
  const geometry = toCreasedNormals(raw, THREE.MathUtils.degToRad(30));
  raw.dispose();
  geometry.computeBoundingBox();
  return geometry;
}
