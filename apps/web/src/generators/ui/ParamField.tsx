"use client";

import { Minus, Plus } from "lucide-react";
import { useEffect, useState, type CSSProperties } from "react";
import { t } from "@/lib/i18n";
import { parseMeasurementInput } from "@/lib/measurementUnits";
import type { ParamDef, ParamValues } from "@/generators/types";

/*
 * One field of a wall part, made from its schema: a number with − and + and a slider, a tick, a row of choices or a
 * short text. Unlike the editor's sliders a number field does not hold the value inside its range: a value out of it
 * is kept and marked red with the sentence that says why, so the user sees what is wrong instead of a number that
 * changed by itself.
 */

const format = (value: number) => String(Math.round(value * 1000) / 1000);

function unitLabel(field: ParamDef) {
  if (field.kind !== "number") return "";
  return field.unit === "mm" ? "mm" : field.unit === "deg" ? "°" : "";
}

export function ParamField({ field, values, error, disabled = false, onChange }: {
  field: ParamDef;
  values: ParamValues;
  /** The sentence to show under the field, already in the user's language; the field is marked red with it (a blank one only marks it). */
  error?: string;
  disabled?: boolean;
  onChange: (key: string, value: ParamValues[string]) => void;
}) {
  const value = values[field.key];
  const help = field.help ? <small className="wallgen-field-help">{t(field.help)}</small> : null;
  const errorLine = error?.trim() ? <small className="wallgen-field-error" role="alert">{error}</small> : null;

  if (field.kind === "bool") {
    return (
      <div className={`wallgen-field${error ? " invalid" : ""}`}>
        <label className="edge-modifier-check">
          <input type="checkbox" checked={value === true} disabled={disabled} data-testid={`wallgen-${field.key}`} onChange={(event) => onChange(field.key, event.currentTarget.checked)} />
          <span>{t(field.label)}</span>
        </label>
        {help}
        {errorLine}
      </div>
    );
  }

  if (field.kind === "enum") {
    return (
      <div className={`wallgen-field edge-modifier-field shell-openings${error ? " invalid" : ""}`} role="radiogroup" aria-label={t(field.label)}>
        <span>{t(field.label)}</span>
        <div className="shell-opening-options">
          {field.options.map((option) => (
            <button key={option.value} type="button" role="radio" aria-checked={value === option.value} className={value === option.value ? "active" : ""} disabled={disabled} onClick={() => onChange(field.key, option.value)}>
              {t(option.label)}
            </button>
          ))}
        </div>
        {help}
        {errorLine}
      </div>
    );
  }

  if (field.kind === "text") {
    return (
      <label className={`wallgen-field edge-modifier-field wallgen-text${error ? " invalid" : ""}`}>
        <span>{t(field.label)}</span>
        <input type="text" value={typeof value === "string" ? value : ""} maxLength={field.maxLength} disabled={disabled} aria-invalid={Boolean(error)} data-testid={`wallgen-${field.key}`} onChange={(event) => onChange(field.key, event.currentTarget.value)} />
        {help}
        {errorLine}
      </label>
    );
  }

  return <NumberField field={field} value={value} error={error} help={help} errorLine={errorLine} disabled={disabled} onChange={onChange} />;
}

function NumberField({ field, value, error, help, errorLine, disabled, onChange }: {
  field: Extract<ParamDef, { kind: "number" }>;
  value: ParamValues[string];
  error?: string;
  help: React.ReactNode;
  errorLine: React.ReactNode;
  disabled: boolean;
  onChange: (key: string, value: ParamValues[string]) => void;
}) {
  const step = field.step ?? (field.unit === "mm" ? 0.5 : 1);
  const number = typeof value === "number" ? value : parseMeasurementInput(String(value ?? ""));
  const shown = typeof value === "number" ? format(value) : String(value ?? "");
  const [draft, setDraft] = useState<string | null>(null);
  useEffect(() => setDraft(null), [field.key]);
  const inRange = Number.isFinite(number) ? Math.min(field.max, Math.max(field.min, number)) : field.min;
  const position = ((inRange - field.min) / Math.max(Number.EPSILON, field.max - field.min)) * 100;
  /** A typed text: a number when it reads as one, else the text itself, so the check can say it is not a number. */
  const take = (text: string) => {
    const parsed = parseMeasurementInput(text);
    onChange(field.key, Number.isFinite(parsed) ? parsed : text);
  };
  const stepBy = (direction: 1 | -1) => {
    const base = Number.isFinite(number) ? number : field.default;
    const next = Math.round((base + direction * step) / step) * step;
    onChange(field.key, Number(next.toFixed(6)));
    setDraft(null);
  };
  const unit = unitLabel(field);
  return (
    <div className={`wallgen-field${error ? " invalid" : ""}`}>
      <label className="edge-modifier-field edge-modifier-slider range-property" style={{ "--slider-pos": `${position}%` } as CSSProperties}>
        <span className="range-property-header">
          <span className="range-property-name">{t(field.label)}</span>
          <span className="range-value-control wallgen-number">
            <button type="button" className="wallgen-step" aria-label={`${t(field.label)} −`} disabled={disabled} onClick={(event) => { event.preventDefault(); stepBy(-1); }}><Minus size={13} /></button>
            <input
              type="text"
              inputMode="decimal"
              value={draft ?? shown}
              disabled={disabled}
              aria-invalid={Boolean(error)}
              data-testid={`wallgen-${field.key}`}
              onFocus={(event) => { setDraft(shown); event.currentTarget.select(); }}
              onChange={(event) => { setDraft(event.currentTarget.value); take(event.currentTarget.value); }}
              onBlur={() => setDraft(null)}
              onKeyDown={(event) => {
                if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); event.currentTarget.blur(); }
                else if (event.key === "ArrowUp" || event.key === "ArrowDown") { event.preventDefault(); stepBy(event.key === "ArrowUp" ? 1 : -1); }
              }}
            />
            {unit ? <span className={`range-value-unit${unit === "°" ? " degree" : ""}`}>{unit}</span> : null}
            <button type="button" className="wallgen-step" aria-label={`${t(field.label)} +`} disabled={disabled} onClick={(event) => { event.preventDefault(); stepBy(1); }}><Plus size={13} /></button>
          </span>
        </span>
        <div className="range-control">
          <input type="range" min={field.min} max={field.max} step={step} value={inRange} disabled={disabled} onChange={(event) => onChange(field.key, Number(event.currentTarget.value))} />
        </div>
      </label>
      {help}
      {errorLine}
    </div>
  );
}
