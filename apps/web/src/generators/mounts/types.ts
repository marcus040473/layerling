import type { Manifold } from "manifold-3d";
import type { MessageKey } from "@/lib/messages.en";
import type { BuildContext, ParamDef, ParamValues } from "@/generators/types";

/** One point where the part reaches into the wall: a hook that holds, or a plain peg that keeps it from swinging. */
export type MountPoint = { y: number; z: number; role: "clip" | "stift" };

/**
 * A wall the parts hang on. It knows its grid and makes the clips; the parts know nothing about it. Only Skådis is
 * built for now: French cleat and pegboards were left out on purpose.
 */
export type MountAdapter = {
  id: "skadis";
  name: MessageKey;
  /** The grid: columns along y, rows along z. */
  pitch: { y: number; z: number };
  /** How far the adapter builds behind x = 0, for the bounding box. */
  depthBehind: number;
  /** Extra fields shown in the "wall" group. */
  params: readonly ParamDef[];
  /** The clip and peg positions for a back of this size. */
  layout: (area: { width: number; height: number }, p: ParamValues) => MountPoint[];
  /** One clip or peg at the origin: the point is the bottom middle of where it leaves the back. */
  clip: (role: "clip" | "stift", p: ParamValues, ctx: BuildContext) => Manifold;
};
