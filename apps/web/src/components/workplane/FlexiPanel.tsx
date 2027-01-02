"use client";

import { GuideHelpLink } from "@/components/GuideHelpLink";
import { MovableToolPanel } from "@/components/workplane/MovableToolPanel";
import { Check, LoaderCircle, Plus, X } from "lucide-react";
import { EdgeModifierSlider } from "@/components/workplane/EdgeModifierPanel";
import { SettingsLengthInput } from "@/components/workplane/SettingsLengthInput";
import {
  flexiAddJointPosition,
  flexiAnySizeRange,
  flexiJointEndMargin,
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
import { t } from "@/lib/i18n";
import { lengthDisplayUnit } from "@/lib/measurementUnits";
import { settingHintProps } from "@/lib/settingHelpCard";
import { useLanguage } from "@/lib/useLanguage";
import type { WorkplaneWorkspaceSettings } from "@/types/layerling";

/** How the joints are placed along the body: evenly spaced, between start/end margins, or one by one. */
export type FlexiPlacement = "even" | "ends" | "custom";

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
};

const AXES: readonly FlexiToolSettings["axis"][] = ["auto", "x", "z"];
const BENDS: readonly FlexiBend[] = ["side", "fold", "any"];
const PLACEMENTS: readonly FlexiPlacement[] = ["even", "ends", "custom"];

/**
 * Flexi joints (Liane's mail, 29.10.2026): a flat body cut into links along its length, with a joint printed in place
 * at every cut, so the links swing to the sides - a fish, a snake or a dragon of one's own drawing; or fold up and down,
 * as the bands of a flexi keychain do (Michael's mail, 01.11.2026).
 */
export function FlexiPanel({
  targetName,
  settings,
  length,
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
  workspace: WorkplaneWorkspaceSettings;
  busy: boolean;
  error: string | null;
  /** 1-based joint number named by the last Apply error, highlighted until settings change. */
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
  const unitLabel = lengthDisplayUnit(workspace).label;
  const endMargin = flexiJointEndMargin(length);
  const minJointMm = endMargin;
  const maxJointMm = Math.max(minJointMm, length - endMargin);

  const choosePlacement = (option: FlexiPlacement) => {
    if (option === settings.placement) return;
    if (option === "custom") {
      const current = settings.placement === "ends"
        ? flexiSpreadPositions(length, settings.joints, Math.min(settings.start, endMax), Math.min(settings.end, endMax))
        : flexiSpreadPositions(length, settings.joints);
      onChange({ placement: "custom", positions: current });
      return;
    }
    if (settings.placement === "custom") {
      const count = Math.min(MAX_FLEXI_JOINTS, Math.max(1, settings.positions.length || settings.joints));
      onChange({ placement: option, joints: count });
      return;
    }
    onChange({ placement: option });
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

      {custom ? null : (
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
          {PLACEMENTS.map((option) => (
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

      {error ? <div className="edge-modifier-error" role="alert">{error}</div> : null}
      <div className="edge-modifier-footer">
        <button type="button" className="secondary" onClick={onCancel}>{t("common.cancel")}</button>
        <button type="button" className="primary" disabled={busy} onClick={onApply}>
          {busy ? <LoaderCircle className="edge-modifier-spinner" size={17} /> : <Check size={17} />}
          {busy ? t("flexi.working") : t("flexi.apply")}
        </button>
      </div>
      </>)}
    </MovableToolPanel>
  );
}
