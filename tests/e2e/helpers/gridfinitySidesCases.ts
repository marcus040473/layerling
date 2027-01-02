import type { CadModifierGridfinityPart } from "@/lib/cadModifierTypes";
import { GRIDFINITY_OPEN_WALL_KEYS } from "@/lib/gridfinityGeometry";

export const ALL_OPEN_SIDES = {
  gridfinityOpenBack: true,
  gridfinityOpenFront: true,
  gridfinityOpenLeft: true,
  gridfinityOpenRight: true,
};

const keys = Object.values(GRIDFINITY_OPEN_WALL_KEYS);

/** Every one of the 15 ways to open one side or more. */
export const OPEN_SIDE_COMBINATIONS: Array<Partial<CadModifierGridfinityPart>> = Array.from(
  { length: 15 },
  (_, k) => Object.fromEntries(keys.filter((_, i) => (k + 1) & (1 << i)).map((key) => [key, true])) as Partial<CadModifierGridfinityPart>,
);
