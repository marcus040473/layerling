import type { CadModifierGridfinityPart } from "@/lib/cadModifierTypes";
import { bin } from "./gridfinityHarness";

export const divided = (extra: Partial<CadModifierGridfinityPart> = {}) => bin({ gridfinityCompartmentsX: 3, gridfinityCompartmentsZ: 2, ...extra });

export const tray = (extra: Partial<CadModifierGridfinityPart> = {}): CadModifierGridfinityPart => ({
  width: 80,
  depth: 40,
  height: 20,
  gridfinityType: "tray",
  gridfinityLip: false,
  gridfinityMagnets: false,
  ...extra,
});
