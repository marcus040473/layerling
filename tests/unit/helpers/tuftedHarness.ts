import { createSurfaceTextureSession, normalizeSurfaceTexture, type SurfaceTextureSettings } from "@/lib/surfaceTexture";

/* The bodies the tests of tufted upholstery are made on, and the texture laid on them. */

export type Vec3 = [number, number, number];
export type Settings = Partial<SurfaceTextureSettings>;

/** A lathed body's triangles, y up: `profile` its outline as [radius, height] from the bottom middle to the top. */
export function lathe(profile: [number, number][], n = 64): number[] {
  const at = ([r, y]: [number, number], k: number): Vec3 => [r * Math.cos((2 * Math.PI * k) / n), y, r * Math.sin((2 * Math.PI * k) / n)];
  const out: number[] = [];
  for (let i = 0; i < profile.length - 1; i += 1) {
    for (let k = 0; k < n; k += 1) {
      const a = at(profile[i], k), b = at(profile[i], (k + 1) % n), c = at(profile[i + 1], (k + 1) % n), d = at(profile[i + 1], k);
      if (profile[i][0] > 0) out.push(...a, ...c, ...b);
      if (profile[i + 1][0] > 0) out.push(...a, ...d, ...c);
    }
  }
  return out;
}

/** An upright prism over a convex outline [x, z], counterclockwise seen from above, or a pyramid with its tip in the middle. */
export function prism(outline: [number, number][], h: number, tip = false): number[] {
  const out: number[] = [];
  const n = outline.length;
  const low = (k: number): Vec3 => [outline[k % n][0], 0, -outline[k % n][1]], high = (k: number): Vec3 => (tip ? [0, h, 0] : [outline[k % n][0], h, -outline[k % n][1]]);
  for (let k = 0; k < n; k += 1) {
    out.push(...low(k), ...low(k + 1), ...high(k + 1));
    if (!tip) out.push(...low(k), ...high(k + 1), ...high(k));
    if (k > 0 && k < n - 1) {
      out.push(...low(0), ...low(k + 1), ...low(k));
      if (!tip) out.push(...high(0), ...high(k), ...high(k + 1));
    }
  }
  return out;
}

/** An upright box open at the top: a prism over `outer`, hollow within `inner` (as many points) down to `floor`. */
export function openBox(outer: [number, number][], inner: [number, number][], h: number, floor: number): number[] {
  const out: number[] = [];
  const n = outer.length;
  const at = (outline: [number, number][], k: number, y: number): Vec3 => [outline[k % n][0], y, -outline[k % n][1]];
  for (let k = 0; k < n; k += 1) {
    out.push(...at(outer, k, 0), ...at(outer, k + 1, 0), ...at(outer, k + 1, h), ...at(outer, k, 0), ...at(outer, k + 1, h), ...at(outer, k, h));
    out.push(...at(inner, k, floor), ...at(inner, k + 1, h), ...at(inner, k + 1, floor), ...at(inner, k, floor), ...at(inner, k, h), ...at(inner, k + 1, h));
    out.push(...at(outer, k, h), ...at(outer, k + 1, h), ...at(inner, k + 1, h), ...at(outer, k, h), ...at(inner, k + 1, h), ...at(inner, k, h));
    if (k > 0 && k < n - 1) {
      out.push(...at(outer, 0, 0), ...at(outer, k + 1, 0), ...at(outer, k, 0));
      out.push(...at(inner, 0, floor), ...at(inner, k, floor), ...at(inner, k + 1, floor));
    }
  }
  return out;
}

export const ring = (n: number, r: number, turn = 0): [number, number][] => Array.from({ length: n }, (_, k) => [r * Math.cos((2 * Math.PI * k) / n + turn), r * Math.sin((2 * Math.PI * k) / n + turn)]);
export const square = (a: number): [number, number][] => [[a, a], [-a, a], [-a, -a], [a, -a]];

export const BODIES: Record<string, number[]> = {
  box: prism(square(20), 40),
  cylinder: lathe([[0, 0], [18, 0], [18, 40], [0, 40]]),
  cup: lathe([[0, 0], [18, 0], [18, 36], [15, 36], [15, 3], [0, 3]]),
  ball: lathe(Array.from({ length: 33 }, (_, i): [number, number] => [i === 0 || i === 32 ? 0 : 20 * Math.sin((Math.PI * i) / 32), 20 - 20 * Math.cos((Math.PI * i) / 32)])),
  lampshade: lathe([[26, 0], [14, 36], [12, 36], [24, 0], [26, 0]]),
  octagon: prism(ring(8, 20, Math.PI / 8), 36),
  pyramid: prism(square(22), 40, true),
};

export function layoutOf(positions: number[], settings: Settings, maxTriangles?: number) {
  const s = normalizeSurfaceTexture({ pattern: "tufted", ...settings });
  return { s, ...createSurfaceTextureSession(positions).apply({ ...s }, { maxTriangles }) };
}
