import type { OcctKernel, ShapeHandle } from "occt-wasm";
import { applyCadTransform } from "@/lib/cadModifierRuntime";
import { withSolidHandles, type OwnShape } from "@/lib/cadSolidHandles";
import { latticeTowerLayout, type LatticeTowerFields, type LatticeTowerLayout, type LatticeTowerPoint, type LatticeTowerRod } from "@/lib/latticeTower";
import { latticeTowerRibOutline, latticeTowerRibSide } from "@/lib/latticeTowerGeometry";

/*
 * The exact body of a lattice tower part (latticeTower.ts), from the same rods, plates and holes as its display mesh,
 * with true cylinders for everything round and true arcs at the top plate's corners.
 *
 * Built in the part's own frame at the size its settings give, or stretched from it (y up, the foot at y = 0, centred on x and z).
 */

/** The part's exact solid. Throws when the kernel cannot build it. */
export function latticeTowerSolid(cad: OcctKernel, fields: LatticeTowerFields, stretch?: [number, number, number]): ShapeHandle {
  return withSolidHandles(cad, (own) => {
    const solid = buildLatticeTowerSolid(cad, own, latticeTowerLayout(fields));
    if (!stretch) return solid;
    const [x, y, z] = stretch;
    const stretched = applyCadTransform(cad, solid, [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0]);
    return stretched === solid ? solid : own(stretched);
  });
}

/** Golden angle in radians: spins each cylinder's seam to a distinct orientation so tangent equal-radius braces do not share seam edges on their grazing intersection. */
const SEAM_SPIN_ANGLES = [0, 2.399963229728653, 0.73] as const;

function rodSolid(cad: OcctKernel, own: OwnShape, { from, to, radius, level }: LatticeTowerRod, seamSpin = 0) {
  const [x, y, z] = [to.x - from.x, to.y - from.y, to.z - from.z];
  if (level) return own(cad.extrude(own(cad.makeFace(own(cad.makeWire([own(cad.makeCircleEdge(from, { x: 0, y: 1, z: 0 }, radius))])))), x, y, z));
  const length = Math.hypot(x, y, z);
  // The kernel's cylinder stands on z: laid along the rod about the axis square to both.
  let rod = own(cad.makeCylinder(radius, length));
  if (seamSpin !== 0) rod = own(cad.rotate(rod, { point: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 0, z: 1 } }, seamSpin));
  const turn = Math.acos(Math.max(-1, Math.min(1, z / length)));
  const across = Math.hypot(x, y);
  // A rod straight along -z has no such axis: any level one turns it over.
  const direction = across > 1e-12 ? { x: -y / across, y: x / across, z: 0 } : { x: 1, y: 0, z: 0 };
  if (turn > 1e-12) rod = own(cad.rotate(rod, { point: { x: 0, y: 0, z: 0 }, direction }, turn));
  return own(cad.translate(rod, from.x, from.y, from.z));
}

/** A closed outline of straight edges as a face. */
function outlineFace(cad: OcctKernel, own: OwnShape, points: LatticeTowerPoint[]) {
  return own(cad.makeFace(own(cad.makeWire(points.map((point, index) => own(cad.makeLineEdge(point, points[(index + 1) % points.length])))))));
}

function plateSolid(cad: OcctKernel, own: OwnShape, { corners, radius, height }: NonNullable<LatticeTowerLayout["plate"]>) {
  if (radius <= 0) return own(cad.extrude(outlineFace(cad, own, corners.map(({ x, z }) => ({ x, y: 0, z }))), 0, height, 0));
  const edges: ShapeHandle[] = [];
  const beside = (corner: { x: number; z: number }, x: number, z: number) => {
    const length = Math.hypot(x, z);
    return { x: corner.x + (x / length) * radius, y: 0, z: corner.z + (z / length) * radius };
  };
  corners.forEach((corner, index) => {
    const before = corners[(index + corners.length - 1) % corners.length];
    const after = corners[(index + 1) % corners.length];
    // The corners run from the front left to the front right: an edge's outer side is (-dz, dx) from it.
    const [ax, az] = [-(corner.z - before.z), corner.x - before.x];
    const [bx, bz] = [-(after.z - corner.z), after.x - corner.x];
    edges.push(own(cad.makeArcEdge(beside(corner, ax, az), beside(corner, ax + bx, az + bz), beside(corner, bx, bz))));
    edges.push(own(cad.makeLineEdge(beside(corner, bx, bz), beside(after, bx, bz))));
  });
  return own(cad.extrude(own(cad.makeFace(own(cad.makeWire(edges)))), 0, height, 0));
}

function solidsOf(cad: OcctKernel, own: OwnShape, shape: ShapeHandle): ShapeHandle[] {
  return cad.isSolid(shape) ? [shape] : cad.getSubShapes(shape, "solid").map(own);
}

function validSingleSolid(cad: OcctKernel, own: OwnShape, shape: ShapeHandle): ShapeHandle | null {
  const solids = solidsOf(cad, own, shape);
  if (solids.length !== 1) return null;
  return cad.isValid(solids[0]) && cad.getVolume(solids[0]) > 0 ? solids[0] : null;
}

function buildLatticeTowerSolid(cad: OcctKernel, own: OwnShape, layout: LatticeTowerLayout): ShapeHandle {
  const buildPieces = (spinStep: number) => {
    const pieces = layout.rods.map((rod, index) => rodSolid(cad, own, rod, spinStep ? (index + 1) * spinStep : 0));
    if (layout.plate) pieces.push(plateSolid(cad, own, layout.plate));
    for (const corners of layout.strips) pieces.push(plateSolid(cad, own, { corners, radius: 0, height: layout.height }));
    for (const rib of layout.ribs) {
      const side = latticeTowerRibSide(rib);
      const outline = latticeTowerRibOutline(rib, layout.plate!.height).map(({ x, y, z }) => ({ x: x - side.x, y, z: z - side.z }));
      pieces.push(own(cad.extrude(outlineFace(cad, own, outline), 2 * side.x, 0, 2 * side.z)));
    }
    return pieces;
  };
  let lastCount = 0;
  // Try unspun seams first so saved designs keep identical face/edge numbering; when equal-radius braces
  // meet at a shallow angle outside the leg, their default cylinder seams can coincide on the grazing
  // intersection and make OCCT fuseAll drop the solid, so retry with rotated cylinder seams.
  for (const spinStep of SEAM_SPIN_ANGLES) {
    const pieces = buildPieces(spinStep);
    let body = pieces.length === 1 ? pieces[0] : own(cad.fuseAll(pieces));
    const joinedSolids = solidsOf(cad, own, body);
    lastCount = joinedSolids.length;
    if (joinedSolids.length !== 1 || !cad.isValid(joinedSolids[0]) || !(cad.getVolume(joinedSolids[0]) > 0)) continue;
    for (let i = 0; i < layout.holes.length; i += 1) {
      body = own(cad.cut(body, rodSolid(cad, own, layout.holes[i], spinStep ? (i + 1) * spinStep : 0)));
    }
    const unified = own(cad.unifySameDomain(body));
    const result = validSingleSolid(cad, own, unified) ?? validSingleSolid(cad, own, body);
    if (result) return result;
    lastCount = solidsOf(cad, own, unified).length;
  }
  throw new Error(`The lattice tower came out as ${lastCount} solids`);
}
