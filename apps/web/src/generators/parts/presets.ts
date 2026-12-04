import type { MessageKey } from "@/lib/messages.en";
import type { PartCategory, ParamValues } from "@/generators/types";

/*
 * The catalogue: each entry is only a preset of one of the base parts, so the geometry stays small and testable.
 * All measures in mm.
 */

export type PresetArea = "buero" | "werkstatt" | "kalibrierung";

export type Preset = {
  id: string;
  name: MessageKey;
  /** The base part's id. */
  base: "hook" | "bin" | "cup" | "slotBar" | "fitTest";
  category: PartCategory;
  area: PresetArea;
  /** What differs from the base part's defaults. */
  values: ParamValues;
};

const bin = (innerWidth: number, innerDepth: number, innerHeight: number, rest: ParamValues = {}): ParamValues => ({ innerWidth, innerDepth, innerHeight, ...rest });

export const PRESETS: readonly Preset[] = [
  // Office
  { id: "label-roll", name: "wallGen.preset.label-roll", base: "cup", category: "koecher", area: "buero", values: { innerDiameter: 80, height: 120, bottom: "offen", tilt: 0 } },
  { id: "pen-cup", name: "wallGen.preset.pen-cup", base: "cup", category: "koecher", area: "buero", values: { innerDiameter: 45, height: 85, compartments: 1 } },
  { id: "pen-cup-3", name: "wallGen.preset.pen-cup-3", base: "cup", category: "koecher", area: "buero", values: { innerDiameter: 70, height: 85, compartments: 3 } },
  { id: "doc-tray", name: "wallGen.preset.doc-tray", base: "bin", category: "behaelter", area: "buero", values: bin(155, 60, 40, { frontHeight: 25, slopeAngle: 15 }) },
  { id: "doc-tray-a4", name: "wallGen.preset.doc-tray-a4", base: "bin", category: "behaelter", area: "buero", values: bin(215, 70, 45, { frontHeight: 30, slopeAngle: 15 }) },
  { id: "card-rack", name: "wallGen.preset.card-rack", base: "bin", category: "behaelter", area: "buero", values: bin(110, 25, 60, { frontHeight: 35, dividers: 3 }) },
  { id: "headset-hook", name: "wallGen.preset.headset-hook", base: "hook", category: "haken", area: "buero", values: { length: 60, tipHeight: 20, width: 28, fillet: 4 } },
  { id: "charger-shelf", name: "wallGen.preset.charger-shelf", base: "bin", category: "behaelter", area: "buero", values: bin(70, 55, 25, { frontHeight: 18, drainHole: true }) },
  { id: "phone-stand", name: "wallGen.preset.phone-stand", base: "bin", category: "behaelter", area: "buero", values: bin(80, 15, 35, { frontHeight: 22, slopeAngle: 25 }) },
  { id: "key-rack", name: "wallGen.preset.key-rack", base: "slotBar", category: "leisten", area: "buero", values: { slots: 6, slotType: "u-nut", slotSize: 6, spacing: 25, barHeight: 12 } },
  { id: "stamp-rack", name: "wallGen.preset.stamp-rack", base: "slotBar", category: "leisten", area: "buero", values: { slots: 3, slotType: "bohrung", slotSize: 32, spacing: 40, depth: 40 } },
  { id: "scissor-hook", name: "wallGen.preset.scissor-hook", base: "hook", category: "haken", area: "buero", values: { length: 35, tipHeight: 16, width: 10, prongs: "doppelt", prongGap: 25 } },
  // Workshop
  { id: "bit-bar", name: "wallGen.preset.bit-bar", base: "slotBar", category: "leisten", area: "werkstatt", values: { slots: 12, slotSize: 7, spacing: 12, barHeight: 12, depth: 18 } },
  { id: "screwdriver-rack", name: "wallGen.preset.screwdriver-rack", base: "slotBar", category: "leisten", area: "werkstatt", values: { slots: 5, slotType: "u-nut", slotSize: 10, spacing: 25, angle: 10 } },
  { id: "drill-stand", name: "wallGen.preset.drill-stand", base: "slotBar", category: "leisten", area: "werkstatt", values: { slots: 25, slotSize: 1, slotSizeEnd: 13, spacing: 12, angle: 0 } },
  { id: "plier-rack", name: "wallGen.preset.plier-rack", base: "hook", category: "haken", area: "werkstatt", values: { prongs: "doppelt", prongGap: 22, length: 45, tipHeight: 18, width: 12 } },
  { id: "driver-dock", name: "wallGen.preset.driver-dock", base: "bin", category: "behaelter", area: "werkstatt", values: bin(70, 60, 40, { frontHeight: 20, slopeAngle: 10 }) },
  { id: "tape-roll", name: "wallGen.preset.tape-roll", base: "cup", category: "koecher", area: "werkstatt", values: { innerDiameter: 78, height: 50, bottom: "offen" } },
  { id: "spray-ring", name: "wallGen.preset.spray-ring", base: "cup", category: "koecher", area: "werkstatt", values: { innerDiameter: 68, height: 25, bottom: "offen" } },
  { id: "caulk-hook", name: "wallGen.preset.caulk-hook", base: "hook", category: "haken", area: "werkstatt", values: { length: 70, tipHeight: 25, width: 20, thickness: 8 } },
  { id: "cable-hook", name: "wallGen.preset.cable-hook", base: "hook", category: "haken", area: "werkstatt", values: { length: 95, tipHeight: 35, width: 25, thickness: 10, fillet: 5 } },
  { id: "sandpaper-rack", name: "wallGen.preset.sandpaper-rack", base: "bin", category: "behaelter", area: "werkstatt", values: bin(240, 40, 60, { frontHeight: 40, dividers: 5 }) },
  { id: "clamp-bar", name: "wallGen.preset.clamp-bar", base: "slotBar", category: "leisten", area: "werkstatt", values: { slots: 4, slotType: "schlitz", slotSize: 12, spacing: 45, depth: 40 } },
  { id: "magnet-bar", name: "wallGen.preset.magnet-bar", base: "slotBar", category: "leisten", area: "werkstatt", values: { slots: 8, slotType: "bohrung", slotSize: 6.2, spacing: 25, depth: 12 } },
  { id: "caliper-hook", name: "wallGen.preset.caliper-hook", base: "hook", category: "haken", area: "werkstatt", values: { length: 30, tipHeight: 12, width: 30, thickness: 6 } },
  { id: "parts-bin", name: "wallGen.preset.parts-bin", base: "bin", category: "behaelter", area: "werkstatt", values: bin(80, 50, 50, { slopeAngle: 25 }) },
  { id: "parts-bin-3", name: "wallGen.preset.parts-bin-3", base: "bin", category: "behaelter", area: "werkstatt", values: bin(140, 50, 45, { frontHeight: 45, dividers: 2, slopeAngle: 25 }) },
  { id: "shelf", name: "wallGen.preset.shelf", base: "bin", category: "behaelter", area: "werkstatt", values: bin(120, 70, 40, { frontHeight: 12 }) },
  { id: "shelf-wide", name: "wallGen.preset.shelf-wide", base: "bin", category: "behaelter", area: "werkstatt", values: bin(180, 90, 45, { frontHeight: 15 }) },
  // Calibration
  { id: "fit-test", name: "wallGen.preset.fit-test", base: "fitTest", category: "kalibrierung", area: "kalibrierung", values: {} },
];

/** The entry the panel opens with. */
export const DEFAULT_PRESET_ID = "parts-bin";

export function presetById(id: string | undefined | null): Preset | undefined {
  return PRESETS.find((preset) => preset.id === id);
}
