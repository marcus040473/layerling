import { BooleanOp, JoinType, type OcctKernel, type ShapeHandle } from "occt-wasm";
import { tessellateCappingFlatGaps } from "@/lib/cadRuledStrips";
import { EdgeTable } from "@/lib/edgeTable";
import { weldFlatOnGrid } from "@/lib/gridWeld";
import { isKernelMemoryFault } from "@/lib/kernelFault";
import { sketchCadDeflection } from "@/lib/sketchCadDeflection";
import { cadSketchRegions, orderedCadSketchPaths, type OrderedCadSketchPath } from "@/lib/sketchCadProfile";
import { pathWire } from "@/lib/sketchCadWire";
import { sampledPath } from "@/lib/sketchStroke";
import type { SketchProfile, SketchStroke } from "@/types/layerling";

/** Round corners, and corners carried on to a point. */
const JOIN_ARC = JoinType.Arc;
const JOIN_INTERSECTION = JoinType.Intersection;
/** A miter longer than this many times the half width is cut off in the polygon stroke; here the polygon stroke does it. */
const MITER_LIMIT = 4;

/**
 * Whether a drawn corner is too sharp for the kernel's pointed corner: it carries on without a
 * limit, where the stroke cuts a spike off beyond MITER_LIMIT (sketchStroke.ts).
 */
function hasSpikeCorner(path: OrderedCadSketchPath): boolean {
  const points = sampledPath(path);
  const count = points.length;
  for (let index = 0; index < count; index += 1) {
    const before = points[(index + count - 1) % count];
    const corner = points[index];
    const after = points[(index + 1) % count];
    const ax = corner.x - before.x;
    const az = corner.z - before.z;
    const bx = after.x - corner.x;
    const bz = after.z - corner.z;
    const lengths = Math.hypot(ax, az) * Math.hypot(bx, bz);
    if (lengths < 1e-12) continue;
    const cosTurn = (ax * bx + az * bz) / lengths;
    // The miter is 1 / cos(turn / 2) times the half width.
    if (Math.sqrt(Math.max(0, (1 + cosTurn) / 2)) < 1 / MITER_LIMIT) return true;
  }
  return false;
}

/** An offset wire edge shorter than this, in mm, may extrude into a sliver face that cracks the tessellated mesh. */
export const MIN_OFFSET_EDGE = 1e-4;

/**
 * Whether an indexed mesh has any boundary or non-manifold edge at the same quantization as `analyzeTriangleSoup`,
 * checked directly on the indexed mesh without unindexing.
 */
function hasOpenOrNonManifoldEdges(mesh: { positions: Float32Array; indices: Uint32Array; triangleCount: number }): boolean {
  const { positions, indices, triangleCount } = mesh;
  if (triangleCount === 0) return true;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < positions.length; index += 3) {
    const x = positions[index];
    const y = positions[index + 1];
    const z = positions[index + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  const largestDimension = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
  const quantization = Math.max(largestDimension * 1e-7, 1e-9);
  const { ids } = weldFlatOnGrid(positions, quantization);
  const edges = new EdgeTable(triangleCount * 3);
  const edgeUses = new Uint8Array(edges.capacity);
  let boundaryEdges = 0;
  for (let triangle = 0; triangle < triangleCount; triangle += 1) {
    const a = ids[indices[triangle * 3]];
    const b = ids[indices[triangle * 3 + 1]];
    const c = ids[indices[triangle * 3 + 2]];
    for (let side = 0; side < 3; side += 1) {
      const u = side === 0 ? a : side === 1 ? b : c;
      const v = side === 0 ? b : side === 1 ? c : a;
      const slot = edges.slot(u, v);
      const uses = edgeUses[slot] + 1;
      if (uses > 2) return true;
      edgeUses[slot] = uses;
      boundaryEdges += uses === 1 ? 1 : -1;
    }
  }
  return boundaryEdges !== 0;
}

/**
 * Tessellates a fresh copy of `solid` (so `solid` keeps no cached triangulation for `toBREP`) with the sketch's
 * deflection and checks whether a micro-edge sliver actually cracked the mesh into boundary or non-manifold edges.
 */
export function hasCrackedOffsetMesh(cad: OcctKernel, solid: ShapeHandle, profile: SketchProfile): boolean {
  const copy = cad.copy(solid);
  try {
    const deflection = sketchCadDeflection(profile);
    const mesh = tessellateCappingFlatGaps(cad, copy, {
      linearDeflection: deflection.linear,
      angularDeflection: deflection.angular,
    });
    return hasOpenOrNonManifoldEdges(mesh);
  } finally {
    try {
      cad.release(copy);
    } catch (error) {
      if (isKernelMemoryFault(error)) throw error;
    }
  }
}

/**
 * The area inside an outline as a flat prism `height` tall, the outline moved out by `delta` (in by a negative one). Null when
 * the kernel cannot move it. An outline with a neck thinner than twice the way in comes back as several wires, one for each
 * piece the neck parts: a prism each, together. Moved out, a slot that closes leaves a wire around what it shut in: a hole.
 */
function filledLoop(cad: OcctKernel, path: OrderedCadSketchPath, delta: number, join: number, height: number, state: { microEdge: boolean }): ShapeHandle | null | "closed" {
  const owned: ShapeHandle[] = [];
  const keep = (handle: ShapeHandle) => {
    owned.push(handle);
    return handle;
  };
  try {
    const wire = keep(pathWire(cad, path));
    const base = keep(cad.makeFace(wire));
    if (delta === 0) return cad.extrude(base, 0, height, 0);
    const offset = keep(cad.offsetWire2D(wire, delta, join));
    const pieces = cad.isWire(offset) ? [offset] : cad.getSubShapes(offset, "wire").map(keep);
    // Moved in so far that nothing is left: the kernel gives an empty compound. The caller decides what that means.
    if (pieces.length === 0) return delta < 0 ? "closed" : null;
    // offsetWire2D on a smooth spline with a slight kink can emit a 0–1e-5 mm degenerate edge whose extruded sliver cracks
    // the mesh; remember it so we only pay for a tessellation soundness check when such a micro-edge is present.
    if (!state.microEdge && pieces.some((piece) => cad.getSubShapes(piece, "edge").map(keep).some((edge) => cad.curveLength(edge) < MIN_OFFSET_EDGE))) {
      state.microEdge = true;
    }
    let faces = pieces.map((piece) => keep(cad.makeFace(piece)));
    // A long outline that runs close past itself, as a traced QR code does, can come out crossing itself: the fuse then drops
    // the piece without a word and the rest is still a valid solid (#1195). The polygon stroke does it then.
    if (faces.some((face) => !cad.isValid(face))) return null;
    if (delta > 0 && faces.length > 1) {
      const bySize = faces.map((face) => ({ face, area: cad.getSurfaceArea(face) })).sort((a, b) => b.area - a.area);
      faces = [bySize.slice(1).reduce((whole, inner) => keep(cad.cut(whole, inner.face)), bySize[0].face)];
      if (!cad.isValid(faces[0])) return null;
    }
    const baseArea = cad.getSurfaceArea(base);
    const area = faces.reduce((sum, face) => sum + cad.getSurfaceArea(face), 0);
    // Out must be wider, in narrower and not gone: a collapsed or turned-inside-out offset is no result.
    if (!(area > 1e-9) || (delta > 0 ? area <= baseArea : area >= baseArea)) return null;
    if (faces.length === 1) return cad.extrude(faces[0], 0, height, 0);
    const prisms = faces.map((face) => keep(cad.extrude(face, 0, height, 0)));
    // The pieces lie apart, so the fuse only puts them side by side; the last one is the result and stays.
    return prisms.slice(2).reduce((whole, prism) => cad.fuse(keep(whole), prism), cad.fuse(prisms[0], prisms[1]));
  } finally {
    for (const handle of owned) {
      try {
        cad.release(handle);
      } catch (error) {
        if (isKernelMemoryFault(error)) throw error;
      }
    }
  }
}

/** The material of one region - its outline and the holes in it - moved out by `delta` (the holes shrink then). */
function regionPrism(cad: OcctKernel, region: ReturnType<typeof cadSketchRegions>[number], delta: number, join: number, height: number, state: { microEdge: boolean }, own: (handle: ShapeHandle) => ShapeHandle): ShapeHandle | null {
  const filled = filledLoop(cad, region.outer, delta, join, height, state);
  if (!filled || filled === "closed") return null;
  let solid = own(filled);
  for (const hole of region.holes) {
    const hollow = filledLoop(cad, hole, -delta, join, height + 2, state);
    // A hole the widening has closed leaves nothing to cut, as in the widened text (cadProfileSolid.ts); before, the whole
    // exact body was given up for the polygon stroke (Antigravity round 32). An outline that vanishes stays a failure.
    if (hollow === "closed" && delta > 0) continue;
    if (!hollow || hollow === "closed") return null;
    solid = own(cad.cut(solid, own(cad.translate(own(hollow), 0, -1, 0))));
  }
  return solid;
}

type XzBox = { xmin: number; xmax: number; zmin: number; zmax: number };

function xzOverlaps(a: XzBox, b: XzBox, pad = 0): boolean {
  return a.xmax + pad > b.xmin && b.xmax + pad > a.xmin && a.zmax + pad > b.zmin && b.zmax + pad > a.zmin;
}

/** Fuses a list of shapes in spatial pairs (O(N log N) instead of sequential O(N²)), keeping strictly disjoint components in a compound. */
function fuseSpatially(cad: OcctKernel, shapes: readonly ShapeHandle[], boxes: readonly XzBox[], own: (handle: ShapeHandle) => ShapeHandle): ShapeHandle {
  if (shapes.length === 1) return shapes[0];
  const parent = shapes.map((_, index) => index);
  const find = (node: number): number => (parent[node] === node ? node : (parent[node] = find(parent[node])));
  const touchPad = 1e-2;
  for (let i = 0; i < shapes.length; i += 1) {
    for (let j = i + 1; j < shapes.length; j += 1) {
      if (xzOverlaps(boxes[i], boxes[j], touchPad)) parent[find(i)] = find(j);
    }
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < shapes.length; i += 1) {
    const root = find(i);
    const list = groups.get(root);
    if (list) list.push(i);
    else groups.set(root, [i]);
  }
  const merged: ShapeHandle[] = [];
  for (const indices of groups.values()) {
    indices.sort((a, b) => (boxes[a].xmin - boxes[b].xmin) || (boxes[a].zmin - boxes[b].zmin));
    let layer = indices.map((index) => shapes[index]);
    while (layer.length > 1) {
      const next: ShapeHandle[] = [];
      for (let i = 0; i < layer.length; i += 2) {
        next.push(i + 1 < layer.length ? own(cad.fuse(layer[i], layer[i + 1])) : layer[i]);
      }
      layer = next;
    }
    merged.push(layer[0]);
  }
  return merged.length === 1 ? merged[0] : own(cad.makeCompound(merged));
}

/** Cuts one or more tool solids from `target` in one batch BOP call when multiple tools are present, falling back to sequential cuts. */
function cutAllTools(cad: OcctKernel, target: ShapeHandle, tools: readonly ShapeHandle[], own: (handle: ShapeHandle) => ShapeHandle): ShapeHandle {
  if (tools.length === 0) return target;
  if (tools.length === 1) return own(cad.cut(target, tools[0]));
  try {
    return own(cad.booleanOp(BooleanOp.Cut, [target], [...tools]).result);
  } catch (error) {
    if (isKernelMemoryFault(error)) throw error;
    return tools.reduce((whole, tool) => own(cad.cut(whole, tool)), target);
  }
}

/**
 * For each region, checks which other regions overlap its outer box and whether any overlapping pair crosses in the drawn
 * sketch (as the rings of a chain do). Drawn outlines whose boxes do not overlap never cross, avoiding unnecessary 3D `common`
 * booleans; and when no pair in a connected component crosses, all outer prisms in that component can be fused once and cut
 * by all its inner prisms in a single batch cut instead of O(N²) pairwise `common` + `cut` calls.
 */
function analyzeRegionOverlaps(
  cad: OcctKernel,
  parts: ReadonlyArray<{ outer: ShapeHandle; inner: ShapeHandle | null }>,
  boxes: ReadonlyArray<{ outer: XzBox; inner: XzBox | null }>,
  drawn: (index: number) => { shape: ShapeHandle; box: XzBox; volumeScale: number } | null,
  own: (handle: ShapeHandle) => ShapeHandle,
): { anyCrosses: boolean; crosses: (a: number, b: number) => boolean; reachesOtherInside: boolean } {
  const pairCrosses = new Map<string, boolean>();
  const common = (a: ShapeHandle, b: ShapeHandle, threshold: number) => cad.getVolume(own(cad.common(a, b))) > threshold;
  const crosses = (a: number, b: number) => {
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    let hit = pairCrosses.get(key);
    if (hit === undefined) {
      const one = drawn(a);
      const two = drawn(b);
      if (!one || !two) {
        hit = true;
      } else if (!xzOverlaps(one.box, two.box)) {
        hit = false;
      } else {
        hit = common(one.shape, two.shape, 1e-6 * Math.min(one.volumeScale, two.volumeScale));
      }
      pairCrosses.set(key, hit);
    }
    return hit;
  };
  let anyCrosses = false;
  let reachesOtherInside = false;
  for (let index = 0; index < parts.length; index += 1) {
    const a = boxes[index].outer;
    for (let other = 0; other < parts.length; other += 1) {
      if (other === index) continue;
      const b = boxes[other].inner;
      if (!parts[other].inner || !b || !xzOverlaps(a, b)) continue;
      if (crosses(index, other)) anyCrosses = true;
      else reachesOtherInside = true;
    }
  }
  return { anyCrosses, crosses, reachesOtherInside };
}

/**
 * A stroked sketch (#154) or a widened one (#215) as an exact solid: the closed outlines moved
 * in or out by the kernel, so a line stays a plane, an arc a cylinder and a curve a single
 * spline face - not the hundreds of short straight pieces the polygon stroke makes, which the
 * edge tool cannot work on and which show as stripes. Null whenever the polygon stroke has to
 * do it: open lines, bevelled corners (the kernel has none), a pointed corner that would run
 * into a spike, a stroke wider than the outline allows, or any failure of the kernel.
 */
export function buildStrokedSketchSolid(cad: OcctKernel, profile: SketchProfile, stroke: SketchStroke, height: number): ShapeHandle | null {
  if (stroke.join === "bevel") return null;
  if (orderedCadSketchPaths(profile).some((path) => !path.closed)) return null;
  let regions: ReturnType<typeof cadSketchRegions>;
  try {
    regions = cadSketchRegions(profile);
  } catch {
    return null;
  }
  if (!regions.length) return null;
  const join = stroke.join === "round" ? JOIN_ARC : JOIN_INTERSECTION;
  if (stroke.join === "miter" && regions.some((region) => [region.outer, ...region.holes].some(hasSpikeCorner))) return null;
  const made = new Set<ShapeHandle>();
  const own = (handle: ShapeHandle) => {
    made.add(handle);
    return handle;
  };
  let returned: ShapeHandle | null = null;
  try {
    const [outerDelta, innerDelta] = stroke.align === "inside"
      ? [0, -stroke.width]
      : stroke.align === "outside"
        ? [stroke.width, 0]
        : stroke.align === "grow"
          ? [stroke.width, null]
          : stroke.align === "shrink"
            ? [-stroke.width, null]
            : [stroke.width / 2, -stroke.width / 2];
    const state = { microEdge: false };
    const parts: Array<{ outer: ShapeHandle; inner: ShapeHandle | null }> = [];
    for (const region of regions) {
      const outer = regionPrism(cad, region, outerDelta, join, height, state, own);
      if (!outer) return null;
      let inner: ShapeHandle | null = null;
      if (innerDelta !== null) {
        const inside = regionPrism(cad, region, innerDelta, join, height + 2, state, own);
        if (!inside) return null;
        inner = own(cad.translate(inside, 0, -1, 0));
      }
      parts.push({ outer, inner });
    }
    // Islands closer together than the line is wide: each one's line is cut by the insides of non-overlapping
    // neighbours it reaches into, not only by its own, or it stood in the neighbour's opening. Outlines drawn across
    // each other keep their whole lines; islands further apart are built as before.
    let result: ShapeHandle;
    let shared = false;
    const reach = 1e-3;
    const checkReach = (whole: ShapeHandle, expectedBoxes: readonly XzBox[]) => {
      // Two walls grown into each other can lose one of them in the fuse, and the rest is still a valid solid (#982: the rim of a
      // mirrored "Rb" kept the R alone). The whole has to reach as far as every piece did.
      const box = cad.getBoundingBox(whole, false);
      return !expectedBoxes.some((piece) => piece.xmin < box.xmin - reach || piece.xmax > box.xmax + reach || piece.zmin < box.zmin - reach || piece.zmax > box.zmax + reach);
    };
    if (parts.length === 1) {
      const { outer, inner } = parts[0];
      result = inner ? own(cad.cut(outer, inner)) : outer;
    } else {
      const boxes = parts.map(({ outer, inner }) => ({
        outer: cad.getBoundingBox(outer, false),
        // A line wide enough to fill its region leaves no inside, and nothing has no box.
        inner: inner && cad.getVolume(inner) > 1e-9 ? cad.getBoundingBox(inner, false) : null,
      }));
      const drawnCache = new Map<number, { shape: ShapeHandle; box: XzBox; volumeScale: number } | null>();
      const drawn = (index: number) => {
        if (drawnCache.has(index)) return drawnCache.get(index)!;
        let entry: { shape: ShapeHandle; box: XzBox; volumeScale: number } | null = null;
        if (outerDelta === 0) {
          entry = { shape: parts[index].outer, box: boxes[index].outer, volumeScale: 1 };
        } else if (innerDelta === 0 && parts[index].inner && boxes[index].inner) {
          entry = { shape: parts[index].inner!, box: boxes[index].inner!, volumeScale: (height + 2) / Math.max(height, 1e-6) };
        } else {
          const shape = regionPrism(cad, regions[index], 0, join, height, state, own);
          if (shape) entry = { shape, box: cad.getBoundingBox(shape, false), volumeScale: 1 };
        }
        drawnCache.set(index, entry);
        return entry;
      };
      const { anyCrosses, crosses, reachesOtherInside } = analyzeRegionOverlaps(cad, parts, boxes, drawn, own);
      shared = reachesOtherInside;
      if (reachesOtherInside && !anyCrosses) {
        // Non-crossing regions where walls reach into neighbours' openings:
        // (U outer_i) \ (U inner_j) is identical to U (outer_i \ (U inner_j)), fusing clean un-notched prisms first
        // and cutting all openings once per connected component.
        const parent = parts.map((_, index) => index);
        const find = (node: number): number => (parent[node] === node ? node : (parent[node] = find(parent[node])));
        const touchPad = 1e-2;
        for (let i = 0; i < parts.length; i += 1) {
          for (let j = i + 1; j < parts.length; j += 1) {
            if (xzOverlaps(boxes[i].outer, boxes[j].outer, touchPad)) parent[find(i)] = find(j);
          }
        }
        const components = new Map<number, number[]>();
        for (let i = 0; i < parts.length; i += 1) {
          const root = find(i);
          const list = components.get(root);
          if (list) list.push(i);
          else components.set(root, [i]);
        }
        const built: ShapeHandle[] = [];
        for (const indices of components.values()) {
          if (indices.length === 1) {
            const { outer, inner } = parts[indices[0]];
            built.push(inner ? own(cad.cut(outer, inner)) : outer);
            continue;
          }
          const compOuters = indices.map((index) => parts[index].outer);
          const compOuterBoxes = indices.map((index) => boxes[index].outer);
          const fusedOuters = fuseSpatially(cad, compOuters, compOuterBoxes, own);
          if (!checkReach(fusedOuters, compOuterBoxes)) return null;
          const compInners = indices.map((index) => parts[index].inner).filter((inner): inner is ShapeHandle => inner !== null);
          const cut = cutAllTools(cad, fusedOuters, compInners, own);
          // The openings lie apart and inside the walls, so the cut takes away exactly them (each prism stands 1 mm out at
          // both ends). A wall or an opening lost in the one big cut still leaves a valid, closed solid.
          const openings = compInners.reduce((sum, inner) => sum + cad.getVolume(inner), 0) * (height / (height + 2));
          const full = cad.getVolume(fusedOuters);
          if (Math.abs(full - openings - cad.getVolume(cut)) > 1e-4 * full) return null;
          built.push(cut);
        }
        result = built.length === 1 ? built[0] : own(cad.makeCompound(built));
      } else {
        const pieces = parts.map(({ outer, inner }, index) => {
          const tools: ShapeHandle[] = inner ? [inner] : [];
          if (reachesOtherInside) {
            const a = boxes[index].outer;
            for (let other = 0; other < parts.length; other += 1) {
              if (other === index) continue;
              const b = boxes[other].inner;
              const neighbour = parts[other].inner;
              if (!neighbour || !b || !xzOverlaps(a, b) || crosses(index, other)) continue;
              tools.push(neighbour);
            }
          }
          return cutAllTools(cad, outer, tools, own);
        });
        const pieceBoxes = pieces.map((piece) => cad.getBoundingBox(piece, false));
        result = fuseSpatially(cad, pieces, pieceBoxes, own);
        if (!checkReach(result, pieceBoxes)) return null;
      }
    }
    if (!cad.isValid(result) || !(cad.getVolume(result) > 1e-9)) return null;
    if ((state.microEdge || shared) && hasCrackedOffsetMesh(cad, result, profile)) return null;
    returned = result;
    return returned;
  } catch (error) {
    // A kernel that has crashed is for the caller to reset; any other failure is the polygon route's to handle.
    if (isKernelMemoryFault(error)) {
      made.clear();
      throw error;
    }
    return null;
  } finally {
    for (const handle of made) {
      if (handle === returned) continue;
      try {
        cad.release(handle);
      } catch (error) {
        if (isKernelMemoryFault(error)) throw error;
      }
    }
  }
}

/** Closer than this to the top, in mm, a point of an edge lies on it. */
const TOP_TOLERANCE = 1e-4;
/**
 * Rims with a piece shorter than this, in mm, take no cutting edge. Offsetting an outline cut from a body's triangles leaves
 * arcs a few thousandths of a millimetre long, and the kernel cannot chamfer them: one try at the 1 670 rim pieces of a text
 * body "Wera" ran 159 s before it failed, past the sketch worker's 30 s, and the cookie cutter failed with it (#982). A clean
 * outline of the same size chamfers in seconds: 900 pieces round a circle took 3.5 s.
 */
const MIN_EDGE_PIECE = 0.01;
/** More rim pieces than this take no cutting edge either. */
const MAX_EDGE_PIECES = 1000;
/** After this many milliseconds no further try is started; the one running cannot be stopped. */
const EDGE_BUDGET_MS = 8000;

/**
 * The rims along the very top of a solid standing from 0 to `height` (y up), split by the top faces' wires: `outer` the outer
 * wire of each top face - the wall's outside - and `inner` the rest, the outline the wall stands round.
 */
function topRims(cad: OcctKernel, solid: ShapeHandle, height: number, own: (handle: ShapeHandle) => ShapeHandle) {
  const outer: ShapeHandle[] = [];
  const inner: ShapeHandle[] = [];
  const spread = (edges: ShapeHandle[]) => {
    const box = cad.getBoundingBox(own(cad.makeCompound(edges)), false);
    return (box.xmax - box.xmin) * (box.zmax - box.zmin);
  };
  for (const face of cad.getSubShapes(solid, "face").map(own)) {
    const box = cad.getBoundingBox(face, false);
    if (Math.abs(box.ymin - height) > TOP_TOLERANCE || Math.abs(box.ymax - height) > TOP_TOLERANCE) continue;
    // The outer wire of a flat face reaches furthest; the holes in it lie inside.
    // Each wire's reach measured once, not in every comparison of the sort (a plate with many holes asked it thousands of times).
    const wires = cad.getSubShapes(face, "wire").map(own).map((wire) => cad.getSubShapes(wire, "edge").map(own)).filter((edges) => edges.length)
      .map((edges) => ({ edges, reach: spread(edges) }))
      .sort((a, b) => b.reach - a.reach)
      .map((entry) => entry.edges);
    if (wires.length) outer.push(...wires[0]);
    wires.slice(1).forEach((edges) => inner.push(...edges));
  }
  return { outer, inner };
}

/**
 * A wall with a cutting edge (#982): the rims along the very top of the solid get a 45° chamfer reaching `amount` in from
 * each side, so the top runs in to a narrow edge. The solid stands from 0 to `height` (y up). A cut or a fuse leaves a
 * compound, which the kernel does not chamfer: each solid in it is chamfered on its own. Where the kernel cannot chamfer both
 * rims at once - a tight bend of a letter, where the two chamfers meet - it chamfers them one after the other, and failing
 * that one rim by twice as much, which leaves the same edge on top. Null when no solid has an edge up there, when the rims
 * have pieces too short or too many to try (an outline cut from a body's triangles), or when none of this works in time.
 */
export function chamferTopEdges(cad: OcctKernel, shape: ShapeHandle, height: number, amount: number): ShapeHandle | null {
  const made = new Set<ShapeHandle>();
  const own = (handle: ShapeHandle) => {
    made.add(handle);
    return handle;
  };
  let returned: ShapeHandle | null = null;
  try {
    const solids = cad.getSubShapes(shape, "solid").map((solid) => ({ solid: own(solid), ...topRims(cad, solid, height, own) }));
    const rims = solids.flatMap(({ outer, inner }) => [...outer, ...inner]);
    if (!rims.length || rims.length > MAX_EDGE_PIECES || rims.some((edge) => cad.curveLength(edge) < MIN_EDGE_PIECE)) return null;
    const started = performance.now();
    const attempt = (build: () => ShapeHandle) => {
      if (performance.now() - started > EDGE_BUDGET_MS) return null;
      try {
        const result = own(build());
        return cad.isValid(result) && cad.getVolume(result) > 1e-9 ? result : null;
      } catch (error) {
        if (isKernelMemoryFault(error)) throw error;
        return null;
      }
    };
    const chamfered: ShapeHandle[] = [];
    for (const { solid, outer, inner } of solids) {
      if (!outer.length && !inner.length) {
        chamfered.push(solid);
        continue;
      }
      const result = attempt(() => cad.chamfer(solid, [...outer, ...inner], amount))
        ?? (outer.length && inner.length
          ? attempt(() => {
            const first = own(cad.chamfer(solid, outer, amount));
            return cad.chamfer(first, topRims(cad, first, height, own).inner, amount);
          })
          : null)
        ?? (outer.length ? attempt(() => cad.chamfer(solid, outer, amount * 2)) : null)
        ?? (inner.length ? attempt(() => cad.chamfer(solid, inner, amount * 2)) : null);
      if (!result) return null;
      chamfered.push(result);
    }
    returned = chamfered.length === 1 ? chamfered[0] : own(cad.makeCompound(chamfered));
    return returned;
  } catch (error) {
    if (isKernelMemoryFault(error)) made.clear();
    throw error;
  } finally {
    for (const handle of made) {
      if (handle === returned) continue;
      try {
        cad.release(handle);
      } catch (error) {
        if (isKernelMemoryFault(error)) throw error;
      }
    }
  }
}
