import type { MessageKey } from "@/lib/messages.en";
import { binPart } from "@/generators/parts/bin";
import { cupPart } from "@/generators/parts/cup";
import { fitTestPart } from "@/generators/parts/fitTest";
import { hookPart } from "@/generators/parts/hook";
import { PRESETS, presetById, type Preset } from "@/generators/parts/presets";
import { slotBarPart } from "@/generators/parts/slotBar";
import type { PartCategory, PartDefinition } from "@/generators/types";

/*
 * The registry: the base parts, the catalogue built on them and the categories the picker shows. A new part is a new
 * file in parts/ and one line here; the panel needs nothing else.
 */

export const PARTS: readonly PartDefinition[] = [hookPart, binPart, cupPart, slotBarPart, fitTestPart];

export function partById(id: string | undefined | null): PartDefinition | undefined {
  return PARTS.find((part) => part.id === id);
}

/** The base part a preset is made from. */
export function presetPart(preset: Preset): PartDefinition {
  const part = partById(preset.base);
  if (!part) throw new Error(`Unknown base part ${preset.base}`);
  return part;
}

export const CATEGORIES: readonly { id: PartCategory; label: MessageKey }[] = [
  { id: "haken", label: "wallGen.category.haken" },
  { id: "behaelter", label: "wallGen.category.behaelter" },
  { id: "koecher", label: "wallGen.category.koecher" },
  { id: "leisten", label: "wallGen.category.leisten" },
  { id: "kalibrierung", label: "wallGen.category.kalibrierung" },
];

export { PRESETS, presetById };
export type { Preset };
