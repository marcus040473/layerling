import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d";
import type { MessageKey } from "@/lib/messages.en";
import type { MountAdapter } from "@/generators/mounts/types";

/*
 * The wall part generator: parts for a pegboard wall (IKEA Skådis), each a schema of parameters and a build
 * function. The panel is made from the schema, never by hand, and every value is checked before anything is
 * built, so a wrong number gives a sentence instead of a broken body.
 *
 * Every part follows one rule without exception: its back lies in the plane x = 0, the part grows towards +x, its
 * width runs along y, its height along z, and its origin is the bottom left corner. The wall adapter puts its clips
 * behind x = 0. That is what lets any part hang on any wall the adapter knows.
 */

export type Unit = "mm" | "deg" | "-";

/** Where a field stands in the panel: the main measures, folded away under Advanced, or with the wall. */
export type ParamGroup = "basis" | "erweitert" | "wand";

export type ParamValues = Record<string, number | boolean | string>;

type ParamCommon = {
  key: string;
  /** The field's name; the panel reads it in the user's language. */
  label: MessageKey;
  /** One sentence under the label. */
  help?: MessageKey;
  group: ParamGroup;
  /** Shown only when this says so; a hidden field keeps its value but is not checked. */
  showIf?: (p: ParamValues) => boolean;
};

export type NumberParam = ParamCommon & {
  kind: "number";
  unit: Unit;
  default: number;
  /** Required: there are no open ranges. */
  min: number;
  max: number;
  /** 0.5 for mm and 1 for degrees and counts when left out. */
  step?: number;
  /** A count: only whole numbers. */
  integer?: boolean;
  /** The sentence for a value under `min` (above 0), when the plain range sentence would not say why. */
  belowMin?: MessageKey;
  /** The sentence for a value over `max`. */
  aboveMax?: MessageKey;
};

export type BoolParam = ParamCommon & { kind: "bool"; default: boolean };

export type EnumParam = ParamCommon & {
  kind: "enum";
  options: readonly { value: string; label: MessageKey }[];
  default: string;
};

export type TextParam = ParamCommon & { kind: "text"; default: string; maxLength: number };

export type ParamDef = NumberParam | BoolParam | EnumParam | TextParam;

/** A sentence for the user, in their language, with its numbers. */
export type Message = { key: MessageKey; values?: Record<string, string | number> };

/** A check across several parameters. */
export type Rule = {
  /** true: all is well. */
  test: (p: ParamValues) => boolean;
  /** Names the way out. */
  message: (p: ParamValues) => Message;
  severity: "fehler" | "warnung";
  /** The fields that cause it, marked red in the panel. */
  fields: readonly string[];
};

/** How a part lies on the print bed, in its own frame (z up as it hangs). */
export type PrintOrientation =
  /** As it hangs on the wall. */
  | "upright"
  /** Laid on its left side: its width stands upright. */
  | "side";

export type PrintHint = {
  orientation: PrintOrientation;
  supports: "keine" | "baumstuetzen" | "nur-unter-clips";
  note?: Message;
};

export type PartCategory = "haken" | "behaelter" | "koecher" | "leisten" | "kalibrierung";

/** A flat face looking out of the front (+x), where a label can go. */
export type LabelFace = {
  /** The face's plane. */
  x: number;
  /** The middle of the room on it. */
  y: number;
  z: number;
  /** How much room there is. */
  width: number;
  height: number;
};

/** A floor lying flat in the print, in which magnets can be laid during a pause. */
export type MagnetFloor = {
  /** The floor's outline on the bed, in part coordinates. */
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** The floor's bottom and top. */
  z0: number;
  z1: number;
  /** The field that sets the floor's thickness, marked when it is too thin for the magnets. */
  field: string;
};

export type PartDefinition = {
  /** Stable, never translated: it is in file names and in saved settings. */
  id: string;
  name: MessageKey;
  category: PartCategory;
  summary: MessageKey;
  params: readonly ParamDef[];
  rules: readonly Rule[];
  printHint: (p: ParamValues) => PrintHint;
  /** The holder without the wall adapter, in the frame described at the top of this file. */
  build: (p: ParamValues, ctx: BuildContext) => Manifold;
  /** The back, where clips may sit (y and z in mm, from the origin). */
  mountArea: (p: ParamValues) => { width: number; height: number };
  /** Where a label can go; null where the part has no such face. */
  labelFace?: (p: ParamValues) => LabelFace | null;
  /** Where magnets can go; null where the part has no floor for them. */
  magnetFloor?: (p: ParamValues) => MagnetFloor | null;
  /** The measures in the file name and in the line under the fields, outside: width × depth × height. */
  outerSize: (p: ParamValues) => { x: number; y: number; z: number };
  /** The part does its own clips (the fit test) instead of the adapter's layout. */
  ownMount?: boolean;
  /** Mixins this part does not take. */
  noLabel?: boolean;
};

/**
 * What a build may use. Every Manifold and CrossSection made on the way goes through `keep`, so the build can free
 * them all at its end: they live in WebAssembly memory, which no garbage collector sees.
 */
export type BuildContext = {
  manifold: ManifoldToplevel;
  mount: MountAdapter;
  /** The play at each clip (section 6 of the spec), in mm. */
  fit: number;
  /** Pieces in a full circle: 24 while values change, 64 for the body that is kept. */
  quality: "entwurf" | "fein";
  keep: <T extends Manifold | CrossSection>(made: T) => T;
};
