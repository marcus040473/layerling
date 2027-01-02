import { channelJoint, type ChannelBranchEnd } from "@/lib/uChannelDovetail";

/*
 * The U channel's side branches: a straight channel that parts into two or three, a T, Y or X piece. Its section runs
 * along every side from opening to opening and round the inside corners between them, over one floor of that shape.
 * The snap-on lid is the same with the lid's section, so it follows the channel round the same corners.
 *
 * Described once, as flat faces (whose edges may be arcs) and walls turned round the two corners; the display mesh and
 * the exact body are both made from it. No three.js here.
 *
 * Drawn with `s` along the channel, `u` across it with the first branch towards -u, and `z` up from the channel's underside.
 */

export type TeePoint = [s: number, u: number, z: number];
/** The edge from this corner to the next is part of a circle, given by its middle and the angles it runs between. */
export type TeeArc = { center: [s: number, u: number]; radius: number; from: number; to: number };
export type TeeCorner = { at: TeePoint; arc?: TeeArc };
export type TeeFace = TeeCorner[];
/** One edge of the section turned round an inside corner. */
export type TeeTurn = { a: TeePoint; b: TeePoint; arcs: [TeeArc, TeeArc]; out: [across: number, up: number] };
export type TeeShape = { faces: TeeFace[]; turns: TeeTurn[] };

export type TeeSettings = {
  /** Half of the section, counter-clockwise from the middle of its underside to the middle of the plate's top: how far out and how high. */
  half: ReadonlyArray<[out: number, z: number]>;
  /** The channel's half width, the corners' radius at that width. */
  side: number;
  radius: number;
  /** Where on the channel the arms meet. */
  middle: number;
  /**
   * The arms, counter-clockwise: the way each goes from there, in radians from straight on, how far it reaches, and
   * what its opening is. Two neighbours stand at most half a turn apart; at exactly that the wall runs straight on.
   * A joint needs `section` and `gap`, for the channel itself.
   */
  arms: ReadonlyArray<{ way: number; reach: number; end: ChannelBranchEnd }>;
  section?: { size: number; width: number; wall: number; ridge: number };
  floor: number;
  gap: number;
};

const EPS = 1e-9;

/** A face turned so that it is counter-clockwise seen from the side `out` points to. */
function facing(face: TeeFace, out: TeePoint): TeeFace {
  const normal: TeePoint = [0, 0, 0];
  face.forEach(({ at: a }, index) => {
    const b = face[(index + 1) % face.length].at;
    normal[0] += (a[1] - b[1]) * (a[2] + b[2]);
    normal[1] += (a[2] - b[2]) * (a[0] + b[0]);
    normal[2] += (a[0] - b[0]) * (a[1] + b[1]);
  });
  return normal[0] * out[0] + normal[1] * out[1] + normal[2] * out[2] < 0 ? reversedFace(face) : face;
}

/** The face run the other way round, each arc with the edge it belongs to. */
export function reversedFace(face: TeeFace): TeeFace {
  return face.map((_corner, index) => {
    const at = face[face.length - 1 - index].at;
    // The edge on from here was the one that led here.
    const arc = face[(2 * face.length - 2 - index) % face.length].arc;
    return arc ? { at, arc: { ...arc, from: arc.to, to: arc.from } } : { at };
  });
}

export function teeShape(settings: TeeSettings): TeeShape {
  const { half, side, radius, middle, section, floor, gap } = settings;
  const corner = side + radius;
  const faces: TeeFace[] = [];
  const turns: TeeTurn[] = [];
  const flat = (points: TeePoint[], out: TeePoint) => faces.push(facing(points.map((at) => ({ at })), out));
  const clean = (value: number) => (Math.abs(value) < EPS ? 0 : value);

  // Every arm with its own directions: out of the body, and to its right looking that way.
  const arms = settings.arms.map(({ way, reach, end }) => {
    const [cos, sin] = [clean(Math.cos(way)), clean(Math.sin(way))];
    return { way, reach, end, out: [cos, sin] as const, right: [sin, clean(-cos)] as const };
  });
  type Arm = (typeof arms)[number];
  /** A point of an arm, so far out from the middle and so far to its right. */
  const on = ({ out, right }: Arm, far: number, aside: number): [s: number, u: number] => [
    middle + out[0] * far + right[0] * aside, out[1] * far + right[1] * aside,
  ];
  /** The corner from an arm's left side to the next arm's right side; null where the wall runs straight on. */
  const corners = arms.map((arm, index) => {
    const next = arms[(index + 1) % arms.length];
    const between = next.way - arm.way + (index + 1 === arms.length ? 2 * Math.PI : 0);
    if (Math.abs(between - Math.PI) < 1e-9) return { arm, next, turn: null };
    const far = Math.abs(between - Math.PI / 2) < 1e-9 ? corner : corner / Math.tan(between / 2);
    const center = on(arm, far, -corner);
    const from = arm.way - Math.PI / 2;
    return { arm, next, turn: { far, arc: (aside: number): TeeArc => ({ center, radius: corner - aside, from, to: from + between - Math.PI }) } };
  });

  for (let index = 1; index + 2 < half.length; index += 1) {
    const [d0, z0] = half[index];
    const [d1, z1] = half[index + 1];
    const [across, up] = [z1 - z0, d0 - d1];
    const strip = (at: (d: number, end: 0 | 1) => [number, number], out: TeePoint) => flat([
      [...at(d0, 0), z0], [...at(d0, 1), z0], [...at(d1, 1), z1], [...at(d1, 0), z1],
    ] as TeePoint[], out);
    // First the walls that run straight on, then the channel's own (every other arm), then the branches': edges are
    // stored by number, and a T piece's have been numbered in this order, each from this corner on, since it came.
    const strips: Array<{ rank: number; draw: () => void }> = [];
    for (const { arm, next, turn } of corners) {
      const left: TeePoint = [-arm.right[0] * across, -arm.right[1] * across, up];
      if (!turn) {
        strips.push({ rank: 0, draw: () => strip((d, end) => (end ? on(arm, arm.reach, -d) : on(next, next.reach, d)), left) });
        continue;
      }
      const rank = (of: Arm): 1 | 2 => (arms.indexOf(of) % 2 === 0 ? 1 : 2);
      strips.push(
        { rank: rank(arm), draw: () => strip((d, end) => on(arm, (end === 1) === (rank(arm) === 1) ? turn.far : arm.reach, -d), left) },
        { rank: rank(next), draw: () => strip((d, end) => on(next, end ? next.reach : turn.far, d), [next.right[0] * across, next.right[1] * across, up]) },
      );
      turns.push({ a: [...on(arm, turn.far, -d0), z0], b: [...on(arm, turn.far, -d1), z1], arcs: [turn.arc(d0), turn.arc(d1)], out: [across, up] });
    }
    strips.sort((a, b) => a.rank - b.rank).forEach(({ draw }) => draw());
  }

  // Each opening in its own frame, `s` into the body from 0, set onto its arm.
  const mouths = arms.map((arm) => {
    const set = ([s, u, z]: TeePoint): TeePoint => [...on(arm, arm.reach - s, u), z];
    if (arm.end === "plain" || !section) {
      const rim = half.slice(1, -1);
      flat([...rim.map(([d, z]) => set([0, d, z])), ...[...rim].reverse().map(([d, z]) => set([0, -d, z]))], [arm.out[0], arm.out[1], 0]);
      return { under: [] as TeePoint[], over: [] as TeePoint[] };
    }
    const joint = channelJoint(arm.end, section, floor, gap);
    joint.faces.forEach((face) => faces.push(face.map((point) => ({ at: set(point) }))));
    return {
      under: joint.underside.map(([s, u]) => set([s, u, half[0][1]])),
      over: joint.floor.map(([s, u]) => set([s, u, half[half.length - 1][1]])),
    };
  });

  // The two plates: the underside and the floor, with the joints' outlines in their openings.
  const plate = (d: number, z: number, cut: "under" | "over", up: number) => {
    const at = (point: [number, number]): TeeCorner => ({ at: [...point, z] });
    faces.push(facing(corners.flatMap(({ arm, next, turn }, index) => [
      at(on(arm, arm.reach, d)), ...mouths[index][cut].map((point) => ({ at: point })), at(on(arm, arm.reach, -d)),
      ...(turn ? [{ ...at(on(arm, turn.far, -d)), arc: turn.arc(d) }, at(on(next, turn.far, d))] : []),
    ]), [0, 0, up]));
  };
  plate(half[1][0], half[0][1], "under", -1);
  plate(half[half.length - 2][0], half[half.length - 1][1], "over", 1);
  return { faces, turns };
}

/** A point of an arc; its two ends are the corners themselves, so that everything that meets there shares them. */
export function teeArcPoint(arc: TeeArc, share: number, z: number): TeePoint {
  const angle = arc.from + (arc.to - arc.from) * share;
  const cos = Math.abs(Math.cos(angle)) < EPS ? 0 : Math.cos(angle);
  const sin = Math.abs(Math.sin(angle)) < EPS ? 0 : Math.sin(angle);
  return [arc.center[0] + arc.radius * cos, arc.center[1] + arc.radius * sin, z];
}

/** The body as flat faces for the display: every arc in straight pieces, as many as its turn in degrees takes, every turned wall in as many quads. */
export function teePolygons(shape: TeeShape, stepsFor: (degrees: number) => number): TeePoint[][] {
  const stepsOf = (arc: TeeArc) => stepsFor((Math.abs(arc.to - arc.from) * 180) / Math.PI);
  const polygons = shape.faces.map((face) => face.flatMap(({ at, arc }) => {
    const steps = arc ? stepsOf(arc) : 0;
    return arc ? [at, ...Array.from({ length: steps - 1 }, (_, index) => arcStep(arc, index + 1, steps, at[2]))] : [at];
  }));
  for (const { arcs: [first, second], a, b, out } of shape.turns) {
    const steps = stepsOf(first);
    for (let step = 0; step < steps; step += 1) {
      const corners = [arcStep(first, step, steps, a[2]), arcStep(first, step + 1, steps, a[2]), arcStep(second, step + 1, steps, b[2]), arcStep(second, step, steps, b[2])];
      // Out of the section is towards the corner's middle, round which the walls are turned.
      const angle = first.from + ((first.to - first.from) * (step + 0.5)) / steps;
      polygons.push(facing(corners.map((at) => ({ at })), [-Math.cos(angle) * out[0], -Math.sin(angle) * out[0], out[1]]).map(({ at }) => at));
    }
  }
  return polygons;
}

/** The same point whichever way round the arc is run: always reckoned from its smaller angle. */
function arcStep(arc: TeeArc, step: number, steps: number, z: number): TeePoint {
  return arc.from <= arc.to ? teeArcPoint(arc, step / steps, z) : teeArcPoint({ ...arc, from: arc.to, to: arc.from }, (steps - step) / steps, z);
}
