import type { OcctKernel, ShapeHandle } from "occt-wasm";
import type { CadModifierProfileLoop } from "@/lib/cadModifierTypes";
import { profileExtrusionSolid } from "@/lib/cadProfileSolid";
import { withSolidHandles, type OwnShape } from "@/lib/cadSolidHandles";
import { LITHOPHANE_STAND_BUILD, lithophaneBaseCorner, lithophaneStandPlan, type LithophaneBarPlan, type LithophaneBasePlan, type LithophaneCurvedPlan, type LithophaneStandSettings } from "@/lib/lithophane/stand";

/*
 * The exact bodies of a lithophane's stands, from the same measures as their meshes (standMesh.ts): a bar is its
 * section pushed along x, a lamp's base an upright block with its groove, the light's opening and the hollow foot cut
 * out, with true round walls and corners.
 */

export type LithophaneStandSolidFields = { settings?: LithophaneStandSettings; width: number; depth: number; height: number };

/** How far a cutter runs on past the face it opens. */
const REACH = 1;

function barSolid(cad: OcctKernel, own: OwnShape, { section, width }: LithophaneBarPlan): ShapeHandle {
  const points = section.map(([z, y]) => ({ x: -width / 2, y, z }));
  const edges = points.map((point, i) => own(cad.makeLineEdge(point, points[(i + 1) % points.length])));
  return own(cad.extrude(own(cad.makeFace(own(cad.makeWire(edges)))), width, 0, 0));
}

/** A round wall, or a square one with round corners, as an outline seen from above. */
function wallLoop(half: number, corner: number | null): CadModifierProfileLoop {
  if (corner === null) return { x: half, z: 0, segments: [{ kind: "arc", x: half, z: 0, cx: 0, cz: 0, rx: half, rz: half, start: 0, end: Math.PI * 2 }] };
  const flat = half - corner, quarter = Math.PI / 2;
  const segments: CadModifierProfileLoop["segments"] = [];
  // From the right side's lower end on, a corner and a side at a time.
  for (let k = 0; k < 4; k += 1) {
    const start = k * quarter, end = start + quarter;
    const cx = k === 0 || k === 3 ? flat : -flat, cz = k < 2 ? flat : -flat;
    const x = cx + corner * Math.cos(end), z = cz + corner * Math.sin(end);
    segments.push({ kind: "arc", x, z, cx, cz, rx: corner, rz: corner, start, end });
    const nextX = k === 0 || k === 3 ? (k === 3 ? flat + corner : -flat) : k === 1 ? -flat - corner : flat;
    const nextZ = k === 0 ? flat + corner : k === 1 ? -flat : k === 2 ? -flat - corner : flat;
    segments.push({ kind: "line", x: nextX, z: nextZ });
  }
  return { x: flat + corner, z: flat, segments };
}

function baseSolid(cad: OcctKernel, own: OwnShape, plan: LithophaneBasePlan): ShapeHandle {
  const wall = (half: number) => wallLoop(half, plan.square ? lithophaneBaseCorner(plan, half) : null);
  const block = (loops: CadModifierProfileLoop[], from: number, to: number) =>
    own(cad.translate(own(profileExtrusionSolid(cad, { kind: "extrusion", loops, height: to - from })), 0, from, 0));
  const cutters = [block([wall(plan.grooveOuter), wall(plan.grooveInner)], plan.grooveFloor, plan.height + REACH)];
  if (plan.hollow > 0) cutters.push(block([wall(plan.hollowHalf)], -REACH, plan.hollow));
  if (plan.opening > 0) cutters.push(block([wallLoop(plan.opening / 2, null)], plan.hollow > 0 ? plan.hollow - REACH : plan.openingFloor, plan.height + REACH));
  if (plan.cableWidth > 0) {
    cutters.push(own(cad.makeBoxFromCorners(
      { x: -plan.cableWidth / 2, y: -REACH, z: -plan.outer - REACH },
      { x: plan.cableWidth / 2, y: plan.cableHeight, z: -plan.hollowHalf + Math.max(REACH, plan.hollowHalf / 4) },
    )));
  }
  let body = block([wall(plan.outer)], 0, plan.height);
  for (const cutter of cutters) body = own(cad.cut(body, cutter));
  const solids = cad.isSolid(body) ? [body] : cad.getSubShapes(body, "solid").map(own);
  if (solids.length !== 1) throw new Error(`The lithophane stand came out as ${solids.length} solids`);
  return solids[0];
}

function curvedSolid(cad: OcctKernel, own: OwnShape, plan: LithophaneCurvedPlan): ShapeHandle {
  const { radii, angle, centre, foot, slotFloor, holder, height } = plan;
  const block = (loop: CadModifierProfileLoop, from: number, to: number) =>
    own(cad.translate(own(profileExtrusionSolid(cad, { kind: "extrusion", loops: [loop], height: to - from })), 0, from, 0));
  const at = (radius: number, turn: number) => ({ x: radius * Math.cos(turn), z: centre + radius * Math.sin(turn) });
  /** A stretch of a ring between two radii, `over` further round at either end. */
  const sector = (inner: number, outer: number, over = 0): CadModifierProfileLoop => {
    const start = Math.PI / 2 - angle / 2 - over, end = Math.PI / 2 + angle / 2 + over;
    return {
      ...at(outer, start),
      segments: [
        { kind: "arc", ...at(outer, end), cx: 0, cz: centre, rx: outer, rz: outer, start, end },
        { kind: "line", ...at(inner, end) },
        { kind: "arc", ...at(inner, start), cx: 0, cz: centre, rx: inner, rz: inner, start: end, end: start },
        { kind: "line", ...at(outer, start) },
      ],
    };
  };
  let body = own(cad.cut(block(sector(radii[0], radii[3]), 0, foot), block(sector(radii[1], radii[2], 1 / radii[2]), slotFloor, foot + REACH)));
  if (holder) {
    let holding = own(cad.makeBoxFromCorners({ x: -holder.half, y: 0, z: holder.back }, { x: holder.half, y: height, z: holder.front }));
    /** A round opening through the block from one depth to another, its axis level with the block's top. */
    const opening = (radius: number, from: number, to: number) => {
      const upright = own(profileExtrusionSolid(cad, { kind: "extrusion", loops: [wallLoop(radius, null)], height: to - from }));
      const laid = own(cad.rotate(upright, { point: { x: 0, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 } }, Math.PI / 2));
      return own(cad.translate(laid, 0, height, from));
    };
    holding = own(cad.cut(holding, opening(holder.pocket, holder.pocketBack, holder.pocketFront)));
    holding = own(cad.cut(holding, opening(holder.window, holder.pocketFront - REACH / 2, holder.front + REACH)));
    const arms = [-1, 1].map((side) => {
      // From the holder to the middle of the foot's inner wall, and there as round as the wall.
      const [near, far] = holder.arms, reach = (radii[0] + radii[1]) / 2;
      const turn = (x: number) => Math.acos(x / reach), from = side * near, to = side * far;
      const inside = holder.front - LITHOPHANE_STAND_BUILD.holder / 2;
      return block({
        x: from,
        z: inside,
        segments: [
          { kind: "line", x: to, z: inside },
          { kind: "line", ...at(reach, turn(to)) },
          { kind: "arc", ...at(reach, turn(from)), cx: 0, cz: centre, rx: reach, rz: reach, start: turn(to), end: turn(from) },
          { kind: "line", x: from, z: inside },
        ],
      }, 0, holder.armHeight);
    });
    body = own(cad.unifySameDomain(own(cad.fuseAll([body, holding, ...arms]))));
  }
  const solids = cad.isSolid(body) ? [body] : cad.getSubShapes(body, "solid").map(own);
  if (solids.length !== 1) throw new Error(`The lithophane stand came out as ${solids.length} solids`);
  return solids[0];
}

/** The stand's exact solid in its own frame, y up. */
export function lithophaneStandSolid(cad: OcctKernel, { settings, width, depth, height }: LithophaneStandSolidFields): ShapeHandle {
  return withSolidHandles(cad, (own) => {
    const plan = lithophaneStandPlan({ lithophaneStand: settings, width, depth, height });
    return plan.kind === "bar" ? barSolid(cad, own, plan) : plan.kind === "curved" ? curvedSolid(cad, own, plan) : baseSolid(cad, own, plan);
  });
}
