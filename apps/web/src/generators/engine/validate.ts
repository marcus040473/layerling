import { LABEL_PARAMS, labelApplies, labelRules } from "@/generators/mixins/labelSlot";
import { MAGNET_PARAMS, magnetRules, magnetsApply } from "@/generators/mixins/magnetPockets";
import type { MountAdapter } from "@/generators/mounts/types";
import type { Preset } from "@/generators/parts/presets";
import type { Message, ParamDef, ParamValues, PartDefinition } from "@/generators/types";
import { roundTenth } from "@/generators/engine/primitives";

/*
 * Every value is checked before anything is built, in a fixed order: first each field on its own (a number, above 0
 * where 0 makes no sense, inside its range, whole where it counts), then, only when all fields are fine, the rules
 * across fields, the label and the magnets, and last whether the part fits on the print bed. An error stops the build;
 * a warning is shown but the part is still made.
 */

export type Issue = {
  severity: "fehler" | "warnung";
  message: Message;
  /** The fields to mark; empty for issues of the whole part. */
  fields: readonly string[];
};

/** The print bed, in mm. */
export type Bed = { width: number; depth: number; height?: number };

/** All fields of a part on a wall: its own, the label's and the magnets' where they apply, and the wall's. */
export function allParams(part: PartDefinition, mount: MountAdapter): ParamDef[] {
  const fields: ParamDef[] = [...part.params];
  if (!part.noLabel && part.labelFace) fields.push(...LABEL_PARAMS);
  if (part.magnetFloor) fields.push(...MAGNET_PARAMS);
  if (!part.ownMount) fields.push(...mount.params);
  return fields;
}

/** The values a part starts with: its defaults, the wall's, then what the preset changes. */
export function defaultValues(part: PartDefinition, mount: MountAdapter, preset?: Preset): ParamValues {
  const values: ParamValues = {};
  for (const field of [...part.params, ...LABEL_PARAMS, ...MAGNET_PARAMS, ...mount.params]) values[field.key] = field.default;
  return { ...values, ...(preset?.values ?? {}) };
}

/**
 * The fields to show now: hidden by their own `showIf`, and the label and magnet fields only where the part has room
 * for them with these values (a tilted cup has no flat front for a label).
 */
export function visibleParams(part: PartDefinition, mount: MountAdapter, values: ParamValues): ParamDef[] {
  const label = new Set(LABEL_PARAMS.map((field) => field.key));
  const magnet = new Set(MAGNET_PARAMS.map((field) => field.key));
  return allParams(part, mount).filter((field) => {
    if (label.has(field.key) && !labelApplies(part, values)) return false;
    if (magnet.has(field.key) && !magnetsApply(part, values)) return false;
    return !field.showIf || field.showIf(values);
  });
}

function unitText(field: ParamDef): string {
  return field.kind === "number" ? (field.unit === "mm" ? " mm" : field.unit === "deg" ? "°" : "") : "";
}

/** One field on its own; null when it is fine. */
function checkField(field: ParamDef, value: ParamValues[string]): Issue | null {
  const fields = [field.key];
  const error = (message: Message): Issue => ({ severity: "fehler", message, fields });
  if (field.kind === "number") {
    const number = typeof value === "number" ? value : Number(value);
    if (typeof value === "boolean" || value === "" || !Number.isFinite(number)) return error({ key: "wallGen.rule.notANumber", values: { field: field.label } });
    if (field.min > 0 && number <= 0) return error({ key: "wallGen.rule.mustBePositive", values: { field: field.label } });
    if (number < field.min - 1e-9) {
      if (field.belowMin) return error({ key: field.belowMin, values: { min: field.min } });
      return error({ key: "wallGen.rule.range", values: { field: field.label, min: field.min, max: field.max, unit: unitText(field) } });
    }
    if (number > field.max + 1e-9) {
      if (field.aboveMax) return error({ key: field.aboveMax, values: { max: field.max } });
      return error({ key: "wallGen.rule.range", values: { field: field.label, min: field.min, max: field.max, unit: unitText(field) } });
    }
    if (field.integer && Math.abs(number - Math.round(number)) > 1e-9) return error({ key: "wallGen.rule.wholeNumber", values: { field: field.label } });
    return null;
  }
  if (field.kind === "bool") return typeof value === "boolean" ? null : error({ key: "wallGen.rule.notANumber", values: { field: field.label } });
  if (field.kind === "enum") return field.options.some((option) => option.value === value) ? null : error({ key: "wallGen.rule.notANumber", values: { field: field.label } });
  const text = typeof value === "string" ? value : "";
  return text.length <= field.maxLength ? null : error({ key: "wallGen.rule.textTooLong", values: { max: field.maxLength } });
}

/** How big the part is on the bed as it is printed, clips included: x and y on the bed, z up. */
export function printSize(part: PartDefinition, mount: MountAdapter, values: ParamValues): { x: number; y: number; z: number } {
  const outer = part.outerSize(values);
  const depth = outer.x + mount.depthBehind;
  return part.printHint(values).orientation === "side" ? { x: depth, y: outer.z, z: outer.y } : { x: depth, y: outer.y, z: outer.z };
}

/** Field labels are message keys; the panel translates them before showing a message. */
export function validate(part: PartDefinition, mount: MountAdapter, values: ParamValues, options: { bed?: Bed } = {}): Issue[] {
  const issues: Issue[] = [];
  for (const field of visibleParams(part, mount, values)) {
    const issue = checkField(field, values[field.key]);
    if (issue) issues.push(issue);
  }
  // Rules work with numbers; with a field out of its range they would only add confusing follow-on messages.
  if (issues.length > 0) return issues;
  const rules = [...part.rules];
  if (labelApplies(part, values)) rules.push(...labelRules(part));
  if (magnetsApply(part, values)) rules.push(...magnetRules(part));
  for (const rule of rules) {
    if (!rule.test(values)) issues.push({ severity: rule.severity, message: rule.message(values), fields: rule.fields });
  }
  const bed = options.bed;
  if (bed && bed.width > 0 && bed.depth > 0) {
    const size = printSize(part, mount, values);
    const flat = (size.x <= bed.width && size.y <= bed.depth) || (size.x <= bed.depth && size.y <= bed.width);
    const low = bed.height !== undefined && bed.height > 0 && size.z > bed.height;
    if (!flat || low) {
      issues.push({
        severity: "warnung",
        message: { key: "wallGen.rule.bedTooSmall", values: { size: `${roundTenth(size.x)} × ${roundTenth(size.y)} × ${roundTenth(size.z)}` } },
        fields: [],
      });
    }
  }
  return issues;
}

/** Whether these issues stop the build. */
export function hasErrors(issues: readonly Issue[]): boolean {
  return issues.some((issue) => issue.severity === "fehler");
}
