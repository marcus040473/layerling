"use client";

import { ArrowLeft, ArrowRight, Check, Download, LoaderCircle, Square, X } from "lucide-react";
import { GuideHelpLink } from "@/components/GuideHelpLink";
import { EdgeModifierSlider } from "@/components/workplane/EdgeModifierPanel";
import { MovableToolPanel } from "@/components/workplane/MovableToolPanel";
import { SplitConnectorSection, type SplitConnectorPreviewState } from "@/components/workplane/SplitPanel";
import {
  DECOMPOSE_MODES,
  DECOMPOSE_NAME_KEY,
  DECOMPOSE_OFFSET_MAX,
  DECOMPOSE_STEPS,
  decomposeModeReady,
  decomposeProgress,
  type DecomposeAxisPlan,
  type DecomposeLight,
  type DecomposeReport,
  type DecomposeSettings,
  type DecomposeStep,
} from "@/lib/decompose";
import { t } from "@/lib/i18n";
import type { MessageKey } from "@/lib/messages.en";
import { displayStepFromMillimeters, formatMeasurementNumber, lengthDisplayUnit, millimetersToDisplay } from "@/lib/measurementUnits";
import { MAX_SPLIT_PIECES, splitAxisLabel } from "@/lib/modelSplit";
import type { SplitConnectorOptions } from "@/lib/splitConnectors";
import { SPLIT_FIT_BED_MAX, SPLIT_FIT_BED_MIN, SPLIT_FIT_MARGIN_MAX, splitFitDirections, type SplitFitBed, type SplitFitPlan } from "@/lib/splitFit";
import { useLanguage } from "@/lib/useLanguage";
import type { AlignAxis, WorkplaneWorkspaceSettings } from "@/types/layerling";

/** The axes in the order the window names them: X, Y (the scene's z), Z (the scene's y). */
const SHOWN_AXES: ReadonlyArray<{ axis: AlignAxis; label: string }> = [
  { axis: "x", label: "X" },
  { axis: "z", label: "Y" },
  { axis: "y", label: "Z" },
];

/**
 * Decompose (decompose.ts): its own window, in four steps one after the other - cut, connect, compute, release - with
 * the planes and connectors shown in the view before anything is cut, the cut's progress with a Stop button, and the
 * release check per piece and per seam before the pieces are downloaded. Going back from the release check takes the
 * cut back (the editor undoes it), so the settings can be changed and cut again.
 */
export function DecomposePanel({
  step,
  targetCount,
  workspace,
  busy,
  error,
  settings,
  bed,
  bedSource,
  margin,
  plan,
  overhang,
  refusal,
  connectors,
  connectorPreview,
  progress,
  report,
  onStepChange,
  onSettingsChange,
  onBedChange,
  onMarginChange,
  onConnectorsChange,
  onCompute,
  onStop,
  onSelectParts,
  onDownload,
  onFinish,
  onCancel,
}: {
  step: DecomposeStep;
  targetCount: number;
  workspace: WorkplaneWorkspaceSettings;
  busy: boolean;
  error: string | null;
  settings: DecomposeSettings;
  bed: SplitFitBed;
  /** Where the plate comes from: the printer chosen or the workplane. */
  bedSource: string;
  margin: number;
  plan: SplitFitPlan | null;
  /** How far the connector chosen stands out of a piece, in mm: taken off its room by build volume. */
  overhang: number;
  /** Why it cannot cut as set, or null. */
  refusal: string | null;
  connectors: SplitConnectorOptions;
  connectorPreview: SplitConnectorPreviewState;
  /** The cut's progress while it runs: planes cut of all of them. */
  progress: { done: number; total: number } | null;
  /** The release check, once the cut is made. */
  report: DecomposeReport | null;
  onStepChange: (step: DecomposeStep) => void;
  onSettingsChange: (patch: Partial<Omit<DecomposeSettings, "offset" | "counts">> & { offset?: Partial<DecomposeSettings["offset"]>; counts?: Partial<DecomposeSettings["counts"]> }) => void;
  onBedChange: (patch: Partial<SplitFitBed>) => void;
  onMarginChange: (margin: number) => void;
  onConnectorsChange: (patch: Partial<SplitConnectorOptions>) => void;
  onCompute: () => void;
  onStop: () => void;
  /** Selects the pieces of the report (one, or all with none given). */
  onSelectParts: (ids?: string[]) => void;
  onDownload: () => void;
  onFinish: () => void;
  onCancel: () => void;
}) {
  useLanguage();
  const unit = lengthDisplayUnit(workspace).label;
  const shown = (value: number) => formatMeasurementNumber(millimetersToDisplay(value, workspace), workspace.accuracy, displayStepFromMillimeters(0.1, workspace));
  const ready = plan && plan.status === "ready" ? plan : null;
  const canCut = ready !== null && refusal === null;
  // Connect opens with a plan that cuts, and also where the connector chosen leaves no room or does not suit the
  // planes: the way out is another connector, which is chosen there.
  const canConnect = ready !== null || plan?.status === "noRoom";
  const stepIndex = DECOMPOSE_STEPS.indexOf(step);
  // A step further on opens only when the steps before it are done: a plan to connect, a plan that cuts, then the cut.
  const stepOpen = (target: DecomposeStep) => {
    if (busy) return target === step;
    if (target === "release") return report !== null;
    if (report || target === "cut") return true;
    return target === "connect" ? canConnect : canCut;
  };
  const crossed = splitFitDirections(plan) > 1;
  const count = (axis: AlignAxis) => ready?.axes.find((entry) => entry.axis === axis)?.count ?? 1;
  const uneven = ready?.axes.some((entry) => (entry as DecomposeAxisPlan).uneven) ?? false;

  return (
    <MovableToolPanel className="split-panel decompose-panel" ariaLabel={t(DECOMPOSE_NAME_KEY)} focusOnOpen>
      {(handleProps) => (<>
        <div className="split-panel-header movable" title={t("panel.moveHint")} {...handleProps}>
          <div>
            <strong id="decompose-panel-title">{t(DECOMPOSE_NAME_KEY)}</strong>
            <span>{t(`decompose.stepHint.${step}`)}</span>
          </div>
          <div className="panel-header-actions">
            <GuideHelpLink section="decompose" />
            <button type="button" aria-label={t("decompose.closeAria")} disabled={busy} onClick={report ? onFinish : onCancel}><X size={20} /></button>
          </div>
        </div>

        <ol className="decompose-steps" aria-label={t("decompose.steps")}>
          {DECOMPOSE_STEPS.map((entry, index) => (
            <li key={entry}>
              <button
                type="button"
                className={entry === step ? "active" : index < stepIndex ? "done" : ""}
                aria-current={entry === step ? "step" : undefined}
                disabled={!stepOpen(entry)}
                title={report && entry !== "release" ? t("decompose.backUndoes") : undefined}
                onClick={() => onStepChange(entry)}
              >
                <span className="decompose-step-number">{index + 1}</span>
                <span>{t(`decompose.step.${entry}`)}</span>
              </button>
            </li>
          ))}
        </ol>

        {step !== "release" ? (
          <div className="split-panel-target">
            <strong>{targetCount === 1 ? t("split.targetOne") : t("split.targetMany", { count: targetCount })}</strong>
          </div>
        ) : null}

        {step === "cut" ? (<>
          <fieldset className="split-axis-control split-mode-control" disabled={busy}>
            <legend>{t("decompose.mode")}</legend>
            <div>
              {DECOMPOSE_MODES.map((mode) => (
                <button
                  type="button"
                  key={mode}
                  className={settings.mode === mode ? "active" : ""}
                  aria-pressed={settings.mode === mode}
                  disabled={!decomposeModeReady(mode)}
                  title={t(`decompose.mode.${mode}Hint`)}
                  onClick={() => onSettingsChange({ mode })}
                >
                  {t(`decompose.mode.${mode}`)}
                </button>
              ))}
            </div>
          </fieldset>
          <p className="split-panel-help">{t("decompose.colorsLater")}</p>

          {settings.mode === "bed" ? (
            <div className="split-fit-control">
              <p className="split-panel-help">{bedSource}</p>
              <EdgeModifierSlider label={t(bed.round ? "split.fitDiameter" : "split.fitWidth")} value={bed.width} min={SPLIT_FIT_BED_MIN} max={SPLIT_FIT_BED_MAX} step={1} workspace={workspace} length disabled={busy} onChange={(value) => onBedChange(bed.round ? { width: value, depth: value } : { width: value })} />
              {bed.round ? null : (
                <EdgeModifierSlider label={t("split.fitDepth")} value={bed.depth} min={SPLIT_FIT_BED_MIN} max={SPLIT_FIT_BED_MAX} step={1} workspace={workspace} length disabled={busy} onChange={(value) => onBedChange({ depth: value })} />
              )}
              <EdgeModifierSlider label={t("split.fitHeight")} value={bed.height} min={0} max={SPLIT_FIT_BED_MAX} step={1} workspace={workspace} length disabled={busy} onChange={(value) => onBedChange({ height: value })} />
              <EdgeModifierSlider label={t("split.fitMargin")} value={margin} min={0} max={SPLIT_FIT_MARGIN_MAX} step={0.5} workspace={workspace} length disabled={busy} onChange={onMarginChange} />
              <fieldset className="split-axis-control" disabled={busy}>
                <legend>{t("decompose.distribution")}</legend>
                <div>
                  {(["even", "grid"] as const).map((distribution) => (
                    <button
                      type="button"
                      key={distribution}
                      className={settings.distribution === distribution ? "active" : ""}
                      aria-pressed={settings.distribution === distribution}
                      title={t(`decompose.distribution.${distribution}Hint`)}
                      onClick={() => onSettingsChange({ distribution })}
                    >
                      {t(`decompose.distribution.${distribution}`)}
                    </button>
                  ))}
                </div>
              </fieldset>
              {settings.distribution === "grid" ? (<>
                <label className="edge-modifier-check" title={t("decompose.centerHint")}>
                  <input type="checkbox" checked={settings.center} disabled={busy} onChange={(event) => onSettingsChange({ center: event.currentTarget.checked })} />
                  <span>{t("decompose.center")}</span>
                </label>
                {SHOWN_AXES.map(({ axis, label }) => (
                  <EdgeModifierSlider
                    key={axis}
                    label={t("decompose.offset", { axis: label })}
                    value={settings.offset[axis]}
                    min={-DECOMPOSE_OFFSET_MAX}
                    max={DECOMPOSE_OFFSET_MAX}
                    step={1}
                    workspace={workspace}
                    length
                    disabled={busy}
                    onChange={(value) => onSettingsChange({ offset: { [axis]: value } })}
                  />
                ))}
              </>) : null}
            </div>
          ) : settings.mode === "count" ? (
            <div className="split-fit-control">
              {SHOWN_AXES.map(({ axis, label }) => (
                <EdgeModifierSlider
                  key={axis}
                  label={t("decompose.count", { axis: label })}
                  value={settings.counts[axis]}
                  min={1}
                  max={MAX_SPLIT_PIECES}
                  step={1}
                  decimals={0}
                  workspace={workspace}
                  disabled={busy}
                  onChange={(value) => onSettingsChange({ counts: { [axis]: value } })}
                />
              ))}
            </div>
          ) : null}

          <div className="split-connector-summary split-fit-summary decompose-plan" role="status">
            {ready ? (
              <span>{t("split.fitPlan", {
                x: count("x"),
                y: count("z"),
                z: count("y"),
                count: ready.total,
                width: shown(ready.pieceSize.x),
                depth: shown(ready.pieceSize.y),
                height: shown(ready.pieceSize.z),
                unit,
              })}</span>
            ) : null}
            {ready?.turned ? <span>{t("split.fitTurned")}</span> : null}
            {ready && uneven ? <span>{t("decompose.uneven")}</span> : null}
            {ready && settings.mode === "bed" && overhang > 0 ? <span>{t("split.fitOverhang", { length: shown(overhang), unit })}</span> : null}
            {refusal ? <span>{refusal}</span> : null}
          </div>
          <p className="split-panel-help">{t("decompose.previewHelp")}</p>
        </>) : null}

        {step === "connect" ? (<>
          <SplitConnectorSection connectors={connectors} connectorPreview={connectorPreview} workspace={workspace} busy={busy} crossed={crossed} onConnectorsChange={onConnectorsChange} />
          {refusal ? <div className="split-connector-summary" role="status"><span>{refusal}</span></div> : null}
          <p className="split-panel-help">{t("decompose.connectHelp")}</p>
        </>) : null}

        {step === "compute" ? (<>
          <div className="split-connector-summary decompose-compute" role="status">
            {ready ? <span>{t("decompose.computeSummary", { count: ready.total, cuts: ready.planes.length })}</span> : null}
            <span>{connectors.kind === "none" ? t("decompose.computeNoConnectors") : t("decompose.computeConnectors", { kind: t(`split.connectors.${connectors.kind}`) })}</span>
            {refusal ? <span>{refusal}</span> : null}
          </div>
          {busy && progress ? (
            <div className="decompose-progress">
              <progress max={1} value={decomposeProgress(progress.done, progress.total)} aria-label={t("decompose.progressAria")} />
              <span>{t("decompose.progress", { percent: Math.round(decomposeProgress(progress.done, progress.total) * 100), done: progress.done, total: progress.total })}</span>
            </div>
          ) : null}
          <p className="split-panel-help">{t("decompose.computeHelp")}</p>
        </>) : null}

        {step === "release" && report ? (
          <DecomposeReleaseList report={report} workspace={workspace} onSelectParts={onSelectParts} />
        ) : null}

        {error ? <div className="split-panel-error" role="alert">{error}</div> : null}

        <div className="split-panel-footer">
          {step === "cut" ? (
            <button type="button" className="secondary" disabled={busy} onClick={onCancel}>{t("common.cancel")}</button>
          ) : step === "compute" && busy ? (
            <button type="button" className="secondary" onClick={onStop}><Square size={15} />{t("decompose.stop")}</button>
          ) : (
            <button type="button" className="secondary" disabled={busy} title={step === "release" ? t("decompose.backUndoes") : undefined} onClick={() => onStepChange(DECOMPOSE_STEPS[stepIndex - 1])}>
              <ArrowLeft size={16} />{t("decompose.back")}
            </button>
          )}
          {step === "cut" || step === "connect" ? (
            <button type="button" className="primary" disabled={busy || (step === "cut" ? !canConnect : !canCut)} onClick={() => onStepChange(DECOMPOSE_STEPS[stepIndex + 1])}>
              {t("decompose.next")}<ArrowRight size={16} />
            </button>
          ) : step === "compute" ? (
            <button type="button" className="primary" disabled={busy || !canCut} onClick={onCompute}>
              {busy ? <LoaderCircle className="split-panel-spinner" size={17} /> : <Check size={17} />}
              {busy ? t("decompose.computing") : t("decompose.compute")}
            </button>
          ) : (<>
            <button type="button" className="secondary" onClick={onDownload}><Download size={16} />{t("decompose.download")}</button>
            <button type="button" className="primary" onClick={onFinish}><Check size={17} />{t("decompose.finish")}</button>
          </>)}
        </div>
      </>)}
    </MovableToolPanel>
  );
}

const LIGHT_LABEL: Record<DecomposeLight, MessageKey> = {
  green: "decompose.light.green",
  yellow: "decompose.light.yellow",
  red: "decompose.light.red",
};

/** The release check: the light over all, then each piece and each seam with its light and what is not right. */
function DecomposeReleaseList({ report, workspace, onSelectParts }: {
  report: DecomposeReport;
  workspace: WorkplaneWorkspaceSettings;
  onSelectParts: (ids?: string[]) => void;
}) {
  const unit = lengthDisplayUnit(workspace).label;
  const shown = (value: number) => formatMeasurementNumber(millimetersToDisplay(value, workspace), workspace.accuracy, displayStepFromMillimeters(0.1, workspace));
  const pieces = report.parts.filter((part) => !part.dowels);
  const dowels = report.parts.filter((part) => part.dowels);
  return (
    <div className="decompose-release">
      <div className={`decompose-light decompose-light-${report.light}`} role="status">
        <span className="decompose-dot" aria-hidden="true" />
        <strong>{t(LIGHT_LABEL[report.light])}</strong>
      </div>
      <h4>{t("decompose.release.parts", { count: pieces.length })}</h4>
      <ul className="decompose-list">
        {pieces.map((part) => (
          <li key={part.id} className={`decompose-light-${part.light}`}>
            <button type="button" className="decompose-row" title={t("decompose.release.selectHint")} onClick={() => onSelectParts([part.id])}>
              <span className="decompose-dot" aria-label={t(LIGHT_LABEL[part.light])} />
              <span className="decompose-row-name">{part.name}</span>
              {part.size ? <small>{t("decompose.release.size", { width: shown(part.size.width), depth: shown(part.size.depth), height: shown(part.size.height), unit })}</small> : null}
            </button>
            {part.problems.length ? <ul className="decompose-problems">{part.problems.map((problem) => <li key={problem}>{t(problem)}</li>)}</ul> : null}
          </li>
        ))}
        {dowels.length ? (
          <li className="decompose-light-green">
            <button type="button" className="decompose-row" onClick={() => onSelectParts(dowels.map((part) => part.id))}>
              <span className="decompose-dot" aria-hidden="true" />
              <span className="decompose-row-name">{t("decompose.release.dowels", { count: dowels.length })}</span>
            </button>
          </li>
        ) : null}
      </ul>
      {report.seams.length ? (<>
        <h4>{t("decompose.release.seams", { count: report.seams.length })}</h4>
        <ul className="decompose-list">
          {report.seams.map((seam, index) => (
            <li key={`${seam.axis}:${seam.position}:${index}`} className={`decompose-light-${seam.light}`}>
              <div className="decompose-row">
                <span className="decompose-dot" aria-label={t(LIGHT_LABEL[seam.light])} />
                <span className="decompose-row-name">{t("decompose.release.seam", { axis: splitAxisLabel(seam.axis), number: index + 1 })}</span>
                {seam.tally && seam.tally.faces > 0 ? <small>{t("decompose.release.connectors", { count: seam.tally.placed })}</small> : null}
              </div>
              {seam.problems.length ? <ul className="decompose-problems">{seam.problems.map((problem) => <li key={problem}>{t(problem)}</li>)}</ul> : null}
            </li>
          ))}
        </ul>
      </>) : null}
      <p className="split-panel-help">{t("decompose.releaseHelp")}</p>
      <button type="button" className="decompose-select-all" onClick={() => onSelectParts()}>{t("decompose.release.selectAll")}</button>
    </div>
  );
}
