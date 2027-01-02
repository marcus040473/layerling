"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { GuideHelpLink } from "@/components/GuideHelpLink";
import { MovableToolPanel } from "@/components/workplane/MovableToolPanel";
import { AlertTriangle, Check, Copy, FlipHorizontal2, LoaderCircle, Pencil, Plus, X } from "lucide-react";
import { EdgeModifierSlider } from "@/components/workplane/EdgeModifierPanel";
import { SettingsLengthInput } from "@/components/workplane/SettingsLengthInput";
import { markEscapeHandled } from "@/lib/escapeHandled";
import { selectWholeValue } from "@/lib/numberField";
import { steppedFieldText } from "@/lib/wheelAnyField";
import {
  flexiAddJointPosition,
  flexiAnySizeRange,
  flexiJointEndMargin,
  flexiLineIssueMessage,
  flexiSetJointPosition,
  flexiSpreadPositions,
  MAX_FLEXI_ANY_SWING,
  MAX_FLEXI_CLEARANCE,
  MAX_FLEXI_FOLD,
  MAX_FLEXI_JOINTS,
  MAX_FLEXI_SWING,
  MIN_FLEXI_ANY_SWING,
  MIN_FLEXI_CLEARANCE,
  MIN_FLEXI_SWING,
  type FlexiBend,
} from "@/lib/flexiJoints";
import {
  addDefaultFlexiLine,
  duplicateFlexiLine,
  FLEXI_LINE_SIZES,
  flexiLineAngleDeg,
  flexiLineCenter,
  flexiLineWithCenterAndAngle,
  MAX_FLEXI_LINE_HINGES,
  MAX_FLEXI_LINES,
  mirrorFlexiLine,
  type FlexiLineDraft,
  type FlexiLineSize,
  type FlexiOutline,
  type ResolvedFlexiLine,
} from "@/lib/flexiLines";
import { createLocalId } from "@/lib/localIds";
import { t } from "@/lib/i18n";
import { lengthDisplayUnit } from "@/lib/measurementUnits";
import { settingHintProps } from "@/lib/settingHelpCard";
import { useLanguage } from "@/lib/useLanguage";
import type { WorkplaneWorkspaceSettings } from "@/types/layerling";

/** How the joints are placed along the body: evenly spaced, between start/end margins, one by one, or on user-drawn lines (fold only). */
export type FlexiPlacement = "even" | "ends" | "custom" | "lines";

/** What the panel edits: the axis ("auto" is the body's longer side), the joints, and the knuckle's size and placement. */
export type FlexiToolSettings = {
  axis: "auto" | "x" | "z";
  bend: FlexiBend;
  joints: number;
  clearance: number;
  swing: number;
  autoSize: boolean;
  size: number;
  placement: FlexiPlacement;
  start: number;
  end: number;
  positions: number[];
  lines?: FlexiLineDraft[];
  drawingLine?: boolean;
};

const AXES: readonly FlexiToolSettings["axis"][] = ["auto", "x", "z"];
const BENDS: readonly FlexiBend[] = ["side", "fold", "any"];
const PLACEMENTS: readonly FlexiPlacement[] = ["even", "ends", "custom"];
const FOLD_PLACEMENTS: readonly FlexiPlacement[] = ["even", "ends", "custom", "lines"];

/**
 * Commit-on-Enter/blur numeric input for angle and hinge count fields in the Flexi lines list.
 * Allows clearing or typing "-" without jumping; ArrowUp/ArrowDown commit at once; Escape restores old value;
 * wheel-safe via `data-wheel-step` / `data-wheel-min` / `data-wheel-max`.
 */
function FlexiNumberInput({
  value,
  min,
  max,
  step = 1,
  integer = false,
  ariaLabel,
  disabled,
  onCommit,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  integer?: boolean;
  ariaLabel: string;
  disabled?: boolean;
  onCommit: (next: number) => void;
}) {
  const shown = Number.isFinite(value) ? String(Object.is(value, -0) ? 0 : value) : "0";
  const [draft, setDraftState] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);
  const setDraft = (next: string | null) => {
    draftRef.current = next;
    setDraftState(next);
  };
  const editedRef = useRef(false);
  const cancelledRef = useRef(false);
  const openedWithRef = useRef<string | null>(null);

  const parseAndClamp = (raw: string): number | null => {
    const cleaned = raw.trim().replace(",", ".");
    if (cleaned === "" || cleaned === "-" || cleaned === "+" || cleaned === "." || cleaned === "-.") return null;
    const parsed = Number(cleaned);
    if (!Number.isFinite(parsed)) return null;
    const clamped = Math.min(max, Math.max(min, parsed));
    const finalVal = integer ? Math.round(clamped) : Math.round(clamped * 100) / 100;
    return Object.is(finalVal, -0) ? 0 : finalVal;
  };

  const commit = (domValue: string) => {
    if (cancelledRef.current) {
      cancelledRef.current = false;
      editedRef.current = false;
      openedWithRef.current = null;
      setDraft(null);
      return;
    }
    const currentText = editedRef.current ? (draftRef.current ?? domValue) : domValue;
    const openedWith = openedWithRef.current;
    const unchanged = openedWith !== null && currentText === openedWith;
    const wasEdited = !unchanged && (editedRef.current || openedWith !== null);
    editedRef.current = false;
    openedWithRef.current = null;
    setDraft(null);
    if (!wasEdited) return;
    const parsed = parseAndClamp(currentText);
    if (parsed === null) return;
    onCommit(parsed);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") {
      event.currentTarget.blur();
    } else if (event.key === "Escape" && draftRef.current !== null && editedRef.current) {
      event.preventDefault();
      event.stopPropagation();
      markEscapeHandled(event.nativeEvent);
      cancelledRef.current = true;
      editedRef.current = false;
      openedWithRef.current = null;
      setDraft(null);
      event.currentTarget.blur();
    } else if ((event.key === "ArrowUp" || event.key === "ArrowDown") && !disabled && !event.metaKey) {
      const currentText = draftRef.current ?? event.currentTarget.value;
      const next = steppedFieldText(
        currentText,
        event.key === "ArrowUp" ? 1 : -1,
        step,
        { shift: event.shiftKey, ctrl: event.ctrlKey, alt: event.altKey },
        min,
        max,
      );
      if (next !== null) {
        event.preventDefault();
        cancelledRef.current = false;
        const parsed = parseAndClamp(next);
        if (parsed !== null) {
          const formatted = String(parsed);
          openedWithRef.current = formatted;
          editedRef.current = false;
          setDraft(formatted);
          onCommit(parsed);
        }
        const input = event.currentTarget;
        window.requestAnimationFrame(() => {
          if (input.ownerDocument.activeElement === input) selectWholeValue(input);
        });
      }
    }
  };

  return (
    <input
      type="text"
      dir="ltr"
      inputMode={min < 0 ? "text" : (integer ? "numeric" : "decimal")}
      className="flexi-position-input"
      aria-label={ariaLabel}
      data-wheel-step={String(step)}
      data-wheel-min={min}
      data-wheel-max={max}
      disabled={disabled}
      value={draft ?? shown}
      onFocus={(event) => {
        cancelledRef.current = false;
        editedRef.current = false;
        openedWithRef.current = shown;
        setDraft(shown);
        selectWholeValue(event.currentTarget);
      }}
      onChange={(event) => {
        cancelledRef.current = false;
        editedRef.current = true;
        setDraft(event.currentTarget.value);
      }}
      onBlur={(event) => commit(event.currentTarget.value)}
      onKeyDown={onKeyDown}
    />
  );
}

/**
 * Flexi joints (Liane's mail, 29.10.2026): a flat body cut into links along its length, with a joint printed in place
 * at every cut, so the links swing to the sides - a fish, a snake or a dragon of one's own drawing; or fold up and down,
 * as the bands of a flexi keychain do (Michael's mail, 01.11.2026).
 */
export function FlexiPanel({
  targetName,
  settings,
  length,
  outline = null,
  resolvedLines = [],
  workspace,
  busy,
  error,
  errorJoint = null,
  onChange,
  onApply,
  onCancel,
}: {
  targetName: string;
  settings: FlexiToolSettings;
  /** The body's length along the chosen axis, in mm: as far as the first and the last joint can lie from its ends. */
  length: number;
  /** Mid-height body outline for Own lines mode (loaded once off-thread). */
  outline?: FlexiOutline | null;
  /** Live evaluation results for each custom hinge line. */
  resolvedLines?: readonly ResolvedFlexiLine[];
  workspace: WorkplaneWorkspaceSettings;
  busy: boolean;
  error: string | null;
  /** 1-based joint or line number named by the last Apply error, highlighted until settings change. */
  errorJoint?: number | null;
  onChange: (patch: Partial<FlexiToolSettings>) => void;
  onApply: () => void;
  onCancel: () => void;
}) {
  useLanguage();
  const title = t("flexi.title");
  const endMax = Math.max(1, Math.floor(length / 2));
  const fold = settings.bend === "fold";
  const any = settings.bend === "any";
  const anyRange = any ? flexiAnySizeRange(settings.clearance, settings.swing) : null;
  const sizeMin = anyRange ? Math.ceil(anyRange.min * 10) / 10 : 4;
  const sizeMax = anyRange ? Math.floor(anyRange.max * 10) / 10 : 30;
  const custom = settings.placement === "custom";
  const linesMode = fold && settings.placement === "lines";
  const lines = settings.lines ?? [];
  const placements = fold ? FOLD_PLACEMENTS : PLACEMENTS;
  const unitLabel = lengthDisplayUnit(workspace).label;
  const endMargin = flexiJointEndMargin(length);
  const minJointMm = endMargin;
  const maxJointMm = Math.max(minJointMm, length - endMargin);
  const firstLineIssue = linesMode ? (resolvedLines.find((entry) => entry.issue)?.issue ?? null) : null;
  const linesBlockReason = linesMode
    ? (lines.length === 0
      ? t("flexi.linesEmpty")
      : firstLineIssue
        ? flexiLineIssueMessage(firstLineIssue, workspace)
        : null)
    : null;
  const applyDisabled = busy || Boolean(linesBlockReason);

  const linesListRef = useRef<HTMLDivElement | null>(null);
  const [errorRowOutOfSight, setErrorRowOutOfSight] = useState(false);
  const checkErrorRowVisibility = useCallback(() => {
    const listEl = linesListRef.current;
    if (!listEl || !firstLineIssue) {
      setErrorRowOutOfSight(false);
      return;
    }
    if (listEl.scrollHeight <= listEl.clientHeight + 1) {
      setErrorRowOutOfSight(false);
      return;
    }
    const errEl = listEl.querySelector<HTMLElement>(`.flexi-line-card[data-line-number="${firstLineIssue.line}"] .flexi-line-error`);
    if (!errEl) {
      setErrorRowOutOfSight(false);
      return;
    }
    const listRect = listEl.getBoundingClientRect();
    const errRect = errEl.getBoundingClientRect();
    const hidden = errRect.bottom <= listRect.top + 4 || errRect.top >= listRect.bottom - 4;
    setErrorRowOutOfSight(hidden);
  }, [firstLineIssue]);

  useEffect(() => {
    checkErrorRowVisibility();
  }, [checkErrorRowVisibility, lines.length]);

  const choosePlacement = (option: FlexiPlacement) => {
    if (option === settings.placement) return;
    if (option === "lines") {
      onChange({ placement: "lines", drawingLine: false });
      return;
    }
    if (option === "custom") {
      const current = settings.placement === "ends"
        ? flexiSpreadPositions(length, settings.joints, Math.min(settings.start, endMax), Math.min(settings.end, endMax))
        : flexiSpreadPositions(length, settings.joints);
      onChange({ placement: "custom", positions: current, drawingLine: false });
      return;
    }
    if (settings.placement === "custom") {
      const count = Math.min(MAX_FLEXI_JOINTS, Math.max(1, settings.positions.length || settings.joints));
      onChange({ placement: option, joints: count, drawingLine: false });
      return;
    }
    onChange({ placement: option, drawingLine: false });
  };

  const updateLine = (index: number, updater: (line: FlexiLineDraft) => FlexiLineDraft) => {
    const next = lines.map((item, i) => (i === index ? updater(item) : item));
    onChange({ lines: next });
  };

  const addLine = () => {
    if (lines.length >= MAX_FLEXI_LINES) return;
    const width = outline?.width ?? Math.max(20, length);
    const depth = outline?.depth ?? Math.max(20, length);
    const created = addDefaultFlexiLine({ width, depth }, lines);
    onChange({ lines: [...lines, { ...created, id: createLocalId("flexi-line") }], drawingLine: false });
  };
  return (
    <MovableToolPanel className="edge-modifier-panel shell-panel offset-panel flexi-panel" ariaLabel={title}>
      {(handleProps) => (<>
      <div className="edge-modifier-header movable" title={t("panel.moveHint")} {...handleProps}>
        <div>
          <strong>{title}</strong>
          <span>{t("flexi.subtitle")}</span>
        </div>
        <div className="panel-header-actions">
          <GuideHelpLink section="flexi" />
          <button type="button" aria-label={t("flexi.cancel")} onClick={onCancel}><X size={20} /></button>
        </div>
      </div>

      <div className="edge-modifier-target">
        <strong>{targetName}</strong>
        <span>{t(fold ? "flexi.helpFold" : any ? "flexi.helpAny" : "flexi.help")}</span>
      </div>

      {linesMode ? null : (
        <div className="edge-modifier-field shell-openings" role="radiogroup" aria-label={t("flexi.axis")}>
          <span {...settingHintProps(t("flexi.axis"), t("flexi.axisHint"))}>{t("flexi.axis")}</span>
          <div className="shell-opening-options">
            {AXES.map((option) => (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={settings.axis === option}
                className={settings.axis === option ? "active" : ""}
                disabled={busy}
                onClick={() => onChange({ axis: option })}
              >
                {t(`flexi.axis.${option}`)}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="edge-modifier-field shell-openings" role="radiogroup" aria-label={t("flexi.bend")}>
        <span {...settingHintProps(t("flexi.bend"), t(fold ? "flexi.helpFold" : any ? "flexi.helpAny" : "flexi.help"))}>{t("flexi.bend")}</span>
        <div className="shell-opening-options">
          {BENDS.map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={settings.bend === option}
              className={settings.bend === option ? "active" : ""}
              disabled={busy}
              onClick={() => onChange({ bend: option })}
            >
              {t(`flexi.bend.${option}`)}
            </button>
          ))}
        </div>
      </div>

      {custom || linesMode ? null : (
        <EdgeModifierSlider
          label={t("flexi.joints")}
          hint={t("flexi.jointsHint")}
          value={settings.joints}
          min={1}
          max={MAX_FLEXI_JOINTS}
          step={1}
          workspace={workspace}
          disabled={busy}
          onChange={(value) => onChange({ joints: Math.round(value) })}
        />
      )}

      <EdgeModifierSlider
        label={t("flexi.clearance")}
        hint={t("flexi.clearanceHint")}
        picture="clearance"
        value={settings.clearance}
        min={MIN_FLEXI_CLEARANCE}
        max={MAX_FLEXI_CLEARANCE}
        step={0.05}
        workspace={workspace}
        length
        disabled={busy}
        onChange={(value) => onChange({ clearance: value })}
      />
      <span className="shell-openings-summary">{t("flexi.clearanceHint")}</span>

      <EdgeModifierSlider
        label={t(fold ? "flexi.fold" : any ? "flexi.swingAny" : "flexi.swing")}
        hint={t(fold ? "flexi.foldHint" : any ? "flexi.swingAnyHint" : "flexi.swingHint")}
        value={settings.swing}
        min={any ? MIN_FLEXI_ANY_SWING : MIN_FLEXI_SWING}
        max={fold ? MAX_FLEXI_FOLD : any ? MAX_FLEXI_ANY_SWING : MAX_FLEXI_SWING}
        step={1}
        unit="°"
        workspace={workspace}
        disabled={busy}
        onChange={(value) => onChange({ swing: value })}
      />

      {fold ? null : (
        <label className="edge-modifier-field offset-copy">
          <input type="checkbox" checked={settings.autoSize} disabled={busy} onChange={(event) => onChange({ autoSize: event.target.checked })} />
          <span {...settingHintProps(t("flexi.autoSize"), t(any ? "flexi.autoSizeAnyHint" : "flexi.autoSizeHint"))}>{t("flexi.autoSize")}</span>
        </label>
      )}
      {fold || settings.autoSize ? null : (
        <EdgeModifierSlider
          label={t(any ? "flexi.sizeAny" : "flexi.size")}
          hint={t(any ? "flexi.sizeAnyHint" : "flexi.sizeHint")}
          value={Math.min(sizeMax, Math.max(sizeMin, settings.size))}
          min={sizeMin}
          max={sizeMax}
          step={0.5}
          workspace={workspace}
          length
          disabled={busy}
          onChange={(value) => onChange({ size: value })}
        />
      )}

      <div className="edge-modifier-field shell-openings" role="radiogroup" aria-label={t("flexi.placement")}>
        <span {...settingHintProps(t("flexi.placement"), t("flexi.placementHint"))}>{t("flexi.placement")}</span>
        <div className="shell-opening-options flexi-placement-options">
          {placements.map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={settings.placement === option}
              className={settings.placement === option ? "active" : ""}
              disabled={busy}
              {...settingHintProps(t(`flexi.placement.${option}`), t(`flexi.placement.${option}Hint`))}
              onClick={() => choosePlacement(option)}
            >
              {t(`flexi.placement.${option}`)}
            </button>
          ))}
        </div>
      </div>

      {settings.placement === "ends" ? (<>
        <EdgeModifierSlider
          label={t("flexi.start")}
          hint={t("flexi.startHint")}
          value={Math.min(settings.start, endMax)}
          min={1}
          max={endMax}
          step={0.5}
          workspace={workspace}
          length
          disabled={busy}
          onChange={(value) => onChange({ start: value })}
        />
        <EdgeModifierSlider
          label={t("flexi.end")}
          hint={t("flexi.endHint")}
          value={Math.min(settings.end, endMax)}
          min={1}
          max={endMax}
          step={0.5}
          workspace={workspace}
          length
          disabled={busy}
          onChange={(value) => onChange({ end: value })}
        />
      </>) : null}

      {custom ? (
        <div className="edge-modifier-field flexi-positions-field">
          <span {...settingHintProps(t("flexi.positions"), t("flexi.positionsHint"))}>{t("flexi.positions")}</span>
          <div className="flexi-positions-list">
            {settings.positions.map((pos, index) => {
              const jointNumber = index + 1;
              const isError = errorJoint === jointNumber;
              return (
                <div key={index} className={`flexi-position-row${isError ? " is-error" : ""}`}>
                  <span className="flexi-position-badge" aria-hidden="true">{jointNumber}</span>
                  <div className="flexi-position-input-wrap">
                    <SettingsLengthInput
                      className="flexi-position-input"
                      valueMm={pos}
                      workspace={workspace}
                      minMm={minJointMm}
                      maxMm={maxJointMm}
                      trimTrailingZeros
                      ariaLabel={t("flexi.jointPositionAria", { number: jointNumber })}
                      disabled={busy}
                      onCommitMm={(mm) => {
                        if (mm === null || !Number.isFinite(mm)) return;
                        onChange({ positions: flexiSetJointPosition(settings.positions, index, mm, length) });
                      }}
                    />
                    <span className="flexi-position-unit">{unitLabel}</span>
                  </div>
                  <button
                    type="button"
                    className="flexi-position-remove"
                    aria-label={t("flexi.removeJoint", { number: jointNumber })}
                    title={t("flexi.removeJoint", { number: jointNumber })}
                    disabled={busy || settings.positions.length <= 1}
                    onClick={() => {
                      if (settings.positions.length <= 1) return;
                      onChange({ positions: settings.positions.filter((_, i) => i !== index) });
                    }}
                  >
                    <X size={15} />
                  </button>
                </div>
              );
            })}
          </div>
          <div className="flexi-positions-actions">
            <button
              type="button"
              className="secondary"
              disabled={busy || settings.positions.length >= MAX_FLEXI_JOINTS}
              {...settingHintProps(t("flexi.addJoint"), t("flexi.addJointHint"))}
              onClick={() => {
                const next = flexiAddJointPosition(settings.positions, length);
                if (next) onChange({ positions: next });
              }}
            >
              <Plus size={15} />
              {t("flexi.addJoint")}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy || settings.positions.length === 0}
              {...settingHintProps(t("flexi.spreadEvenly"), t("flexi.spreadEvenlyHint"))}
              onClick={() => onChange({ positions: flexiSpreadPositions(length, settings.positions.length) })}
            >
              {t("flexi.spreadEvenly")}
            </button>
          </div>
        </div>
      ) : null}

      {linesMode ? (
        <div className="edge-modifier-field flexi-lines-field">
          <div className="flexi-positions-actions flexi-lines-actions">
            <button
              type="button"
              className={`secondary${settings.drawingLine ? " active" : ""}`}
              aria-pressed={Boolean(settings.drawingLine)}
              disabled={busy || lines.length >= MAX_FLEXI_LINES}
              {...settingHintProps(t("flexi.drawLine"), t("flexi.drawLineHint"))}
              onClick={() => onChange({ drawingLine: !settings.drawingLine })}
            >
              <Pencil size={15} />
              {t("flexi.drawLine")}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy || lines.length >= MAX_FLEXI_LINES}
              {...settingHintProps(t("flexi.addLine"), t("flexi.addLineHint"))}
              onClick={addLine}
            >
              <Plus size={15} />
              {t("flexi.addLine")}
            </button>
          </div>
          {lines.length === 0 ? (
            <p className="flexi-lines-empty">{t("flexi.linesEmpty")}</p>
          ) : (
            <div className="flexi-lines-list" ref={linesListRef} onScroll={checkErrorRowVisibility}>
              {lines.map((line, index) => {
                const lineNumber = index + 1;
                const resolved = resolvedLines[index];
                const issue = resolved?.issue ?? null;
                const isError = Boolean(issue) || errorJoint === lineNumber;
                const center = flexiLineCenter(line);
                const angle = flexiLineAngleDeg(line);
                const hingeCount = resolved ? resolved.hinges.length : (typeof line.hinges === "number" ? line.hinges : Array.isArray(line.hinges) ? line.hinges.length : 1);
                const bodyWidth = outline?.width ?? Math.max(20, length);
                return (
                  <div key={line.id} data-line-number={lineNumber} className={`flexi-line-card${isError ? " is-error" : ""}`}>
                    <div className="flexi-line-header">
                      <span className="flexi-position-badge" aria-label={t("flexi.lineNumber", { number: lineNumber })}>
                        {isError ? <AlertTriangle size={11} aria-hidden="true" /> : null}
                        {lineNumber}
                      </span>
                      <div className="flexi-line-row-actions">
                        <button
                          type="button"
                          className="flexi-line-icon-btn"
                          aria-label={t("flexi.duplicateLine", { number: lineNumber })}
                          disabled={busy || lines.length >= MAX_FLEXI_LINES}
                          {...settingHintProps(t("flexi.duplicateLine", { number: lineNumber }), t("flexi.duplicateLineHint"))}
                          onClick={() => {
                            if (lines.length >= MAX_FLEXI_LINES) return;
                            const shifted = duplicateFlexiLine(line, outline, lines, settings.clearance, settings.swing);
                            const copy: FlexiLineDraft = {
                              ...shifted,
                              id: createLocalId("flexi-line"),
                            };
                            onChange({ lines: [...lines.slice(0, index + 1), copy, ...lines.slice(index + 1)] });
                          }}
                        >
                          <Copy size={14} />
                        </button>
                        <button
                          type="button"
                          className="flexi-line-icon-btn"
                          aria-label={t("flexi.mirrorLine", { number: lineNumber })}
                          disabled={busy || lines.length >= MAX_FLEXI_LINES}
                          {...settingHintProps(t("flexi.mirrorLine", { number: lineNumber }), t("flexi.mirrorLineHint"))}
                          onClick={() => {
                            if (lines.length >= MAX_FLEXI_LINES) return;
                            const mirrored = mirrorFlexiLine(line, bodyWidth);
                            const copy: FlexiLineDraft = {
                              ...mirrored,
                              id: createLocalId("flexi-line"),
                              hinges: Array.isArray(line.hinges) ? [...line.hinges] : line.hinges,
                            };
                            onChange({ lines: [...lines.slice(0, index + 1), copy, ...lines.slice(index + 1)] });
                          }}
                        >
                          <FlipHorizontal2 size={14} />
                        </button>
                        <button
                          type="button"
                          className="flexi-position-remove"
                          aria-label={t("flexi.removeLine", { number: lineNumber })}
                          title={t("flexi.removeLine", { number: lineNumber })}
                          disabled={busy}
                          onClick={() => onChange({ lines: lines.filter((_, i) => i !== index) })}
                        >
                          <X size={14} />
                        </button>
                      </div>
                    </div>

                    <div className="flexi-line-grid">
                      <label className="flexi-line-field">
                        <span>{t("flexi.lineAngle")}</span>
                        <div className="flexi-position-input-wrap">
                          <FlexiNumberInput
                            value={Number.isFinite(angle) ? angle : 0}
                            min={-180}
                            max={180}
                            step={1}
                            ariaLabel={t("flexi.lineAngleAria", { number: lineNumber })}
                            disabled={busy}
                            onCommit={(parsed) => {
                              updateLine(index, (current) => flexiLineWithCenterAndAngle(current, center[0], center[1], parsed));
                            }}
                          />
                          <span className="flexi-position-unit">°</span>
                        </div>
                      </label>
                      <label className="flexi-line-field">
                        <span>X</span>
                        <div className="flexi-position-input-wrap">
                          <SettingsLengthInput
                            className="flexi-position-input"
                            valueMm={center[0]}
                            workspace={workspace}
                            trimTrailingZeros
                            ariaLabel={t("flexi.lineXAria", { number: lineNumber })}
                            disabled={busy}
                            onCommitMm={(mm) => {
                              if (mm === null || !Number.isFinite(mm)) return;
                              updateLine(index, (current) => flexiLineWithCenterAndAngle(current, mm, center[1], angle));
                            }}
                          />
                          <span className="flexi-position-unit">{unitLabel}</span>
                        </div>
                      </label>
                      <label className="flexi-line-field">
                        <span>Y</span>
                        <div className="flexi-position-input-wrap">
                          <SettingsLengthInput
                            className="flexi-position-input"
                            valueMm={center[1]}
                            workspace={workspace}
                            trimTrailingZeros
                            ariaLabel={t("flexi.lineYAria", { number: lineNumber })}
                            disabled={busy}
                            onCommitMm={(mm) => {
                              if (mm === null || !Number.isFinite(mm)) return;
                              updateLine(index, (current) => flexiLineWithCenterAndAngle(current, center[0], mm, angle));
                            }}
                          />
                          <span className="flexi-position-unit">{unitLabel}</span>
                        </div>
                      </label>
                    </div>

                    <div className="flexi-line-controls">
                      <label className="flexi-line-field">
                        <span {...settingHintProps(t("flexi.lineSize"), t("flexi.lineSizeHint"))}>{t("flexi.lineSize")}</span>
                        <select
                          className="flexi-line-select"
                          aria-label={t("flexi.lineSizeAria", { number: lineNumber })}
                          value={line.size ?? "auto"}
                          disabled={busy}
                          onChange={(event) => {
                            const val = event.target.value;
                            updateLine(index, (current) => ({
                              ...current,
                              size: val === "auto" ? undefined : (val as FlexiLineSize),
                            }));
                          }}
                        >
                          <option value="auto">{t("flexi.lineSize.auto")}</option>
                          {FLEXI_LINE_SIZES.map((s) => (
                            <option key={s} value={s}>{t(`flexi.lineSize.${s}`)}</option>
                          ))}
                        </select>
                      </label>
                      <label className="flexi-line-field">
                        <span {...settingHintProps(t("flexi.lineHinges"), t("flexi.lineHingesHint"))}>{t("flexi.lineHinges")}</span>
                        <div className="flexi-position-input-wrap">
                          <FlexiNumberInput
                            value={hingeCount}
                            min={1}
                            max={MAX_FLEXI_LINE_HINGES}
                            step={1}
                            integer
                            ariaLabel={t("flexi.lineHingesAria", { number: lineNumber })}
                            disabled={busy}
                            onCommit={(parsed) => {
                              updateLine(index, (current) => ({
                                ...current,
                                hinges: Math.min(MAX_FLEXI_LINE_HINGES, Math.max(1, parsed)),
                              }));
                            }}
                          />
                        </div>
                      </label>
                    </div>

                    {issue ? (
                      <div className="flexi-line-error" role="alert">
                        <AlertTriangle size={13} aria-hidden="true" />
                        <span>{flexiLineIssueMessage(issue, workspace)}</span>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : null}

      {error ? <div className="edge-modifier-error" role="alert">{error}</div> : null}
      {!error && linesBlockReason && lines.length > 0 && errorRowOutOfSight ? (
        <div className="edge-modifier-error" role="alert">{linesBlockReason}</div>
      ) : null}
      <div className="edge-modifier-footer">
        <button type="button" className="secondary" onClick={onCancel}>{t("common.cancel")}</button>
        <button
          type="button"
          className="primary"
          disabled={applyDisabled}
          title={linesBlockReason ?? undefined}
          onClick={onApply}
        >
          {busy ? <LoaderCircle className="edge-modifier-spinner" size={17} /> : <Check size={17} />}
          {busy ? t("flexi.working") : t("flexi.apply")}
        </button>
      </div>
      </>)}
    </MovableToolPanel>
  );
}
