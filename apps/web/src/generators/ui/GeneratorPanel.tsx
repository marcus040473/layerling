"use client";

import { Download, RotateCcw, Undo2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GuideHelpLink } from "@/components/GuideHelpLink";
import { MovableToolPanel, ToolDockToggle } from "@/components/workplane/MovableToolPanel";
import { ToolAdvanced, ToolApply, ToolSection, ToolStatus } from "@/components/workplane/ToolPanelParts";
import { buildWallPartOffThread } from "@/lib/geometryWorker";
import { t } from "@/lib/i18n";
import type { MessageKey } from "@/lib/messages.en";
import { useLanguage } from "@/lib/useLanguage";
import type { IndexedMesh, WallPartResult, WallPartView } from "@/generators/engine/build";
import { downloadWallPart, wallPart3mf, wallPartFileBase, wallPartStl } from "@/generators/engine/export";
import { roundTenth } from "@/generators/engine/primitives";
import { defaultValues, hasErrors, validate, visibleParams, type Bed, type Issue } from "@/generators/engine/validate";
import { presetById, presetPart } from "@/generators/index";
import { withRoomForMagnets } from "@/generators/mixins/magnetPockets";
import { mountById } from "@/generators/mounts";
import { DEFAULT_PRESET_ID } from "@/generators/parts/presets";
import type { Message, ParamValues, PrintHint } from "@/generators/types";
import { ParamField } from "@/generators/ui/ParamField";
import { PartPicker } from "@/generators/ui/PartPicker";

/*
 * The wall part generator's window: choose a part from the catalogue, change its measures, see it in the scene as it
 * hangs on a piece of board or as it lies on the bed, and put it in the scene or save it as STL or 3MF. Every change is
 * checked at once; the body is built 150 ms after the last change, off the page, and a build that a newer change makes
 * pointless is dropped. The play of the clips is remembered in this browser.
 */

export type WallGenPreview = { mesh: IndexedMesh; board: IndexedMesh | null } | null;

const FIT_STORAGE_KEY = "layerling.wallGen.fit.skadis";
const PART_COLOR = "#4f8fd8";
const BUILD_DELAY_MS = 150;
const PROGRESS_DELAY_MS = 400;
const HISTORY_LIMIT = 50;

function storedFit(): number | null {
  try {
    const value = Number(window.localStorage.getItem(FIT_STORAGE_KEY));
    return window.localStorage.getItem(FIT_STORAGE_KEY) !== null && Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

function rememberFit(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value)) return;
  try {
    window.localStorage.setItem(FIT_STORAGE_KEY, String(value));
  } catch {
    // Private windows may refuse: the play is then only kept while the window is open.
  }
}

/** A message in the user's language; a value named `field` is a field's name and is translated too. */
export function messageText(message: Message): string {
  const values: Record<string, string | number> = { ...(message.values ?? {}) };
  if (typeof values.field === "string") values.field = t(values.field as MessageKey);
  return t(message.key, values);
}

function hintText(hint: PrintHint): string {
  const lying = hint.orientation === "side" ? t("wallGen.hint.side") : t("wallGen.hint.upright");
  const supports = hint.supports === "keine" ? t("wallGen.hint.noSupports") : hint.supports === "baumstuetzen" ? t("wallGen.hint.treeSupports") : t("wallGen.hint.clipSupports");
  return `${lying} · ${supports}`;
}

export function GeneratorPanel({ bed, onPreview, onInsert, onClose }: {
  bed: Bed;
  onPreview: (preview: WallGenPreview) => void;
  onInsert: (mesh: IndexedMesh, name: string) => void;
  onClose: () => void;
}) {
  useLanguage();
  const mount = mountById("skadis");
  const [presetId, setPresetId] = useState<string>(DEFAULT_PRESET_ID);
  const preset = presetById(presetId) ?? presetById(DEFAULT_PRESET_ID)!;
  const part = presetPart(preset);
  const startValues = useCallback((id: string) => {
    const chosen = presetById(id) ?? presetById(DEFAULT_PRESET_ID)!;
    const values = defaultValues(presetPart(chosen), mount, chosen);
    const fit = storedFit();
    return fit !== null ? { ...values, fit } : values;
  }, [mount]);
  const [values, setValues] = useState<ParamValues>(() => defaultValues(part, mount, preset));
  const [history, setHistory] = useState<ParamValues[]>([]);
  const lastPush = useRef(0);
  const [view, setView] = useState<WallPartView>("wand");
  const [picking, setPicking] = useState(false);
  const [result, setResult] = useState<WallPartResult | null>(null);
  const [building, setBuilding] = useState(false);
  const [slow, setSlow] = useState(false);
  const [busy, setBusy] = useState<"insert" | "stl" | "3mf" | null>(null);
  const [failure, setFailure] = useState("");

  // The play remembered from an earlier visit (or the fit test) comes in once the page can read it.
  useEffect(() => {
    const fit = storedFit();
    if (fit !== null) setValues((current) => ({ ...current, fit }));
  }, []);

  const stableBed = useMemo(() => ({ width: bed.width, depth: bed.depth, height: bed.height }), [bed.depth, bed.height, bed.width]);
  const issues = useMemo(() => validate(part, mount, values, { bed: stableBed }), [mount, part, stableBed, values]);
  const blocked = hasErrors(issues);
  const fieldErrors = useMemo(() => {
    const errors = new Map<string, string>();
    for (const issue of issues) {
      if (issue.severity !== "fehler") continue;
      for (const field of issue.fields) if (!errors.has(field)) errors.set(field, messageText(issue.message));
    }
    return errors;
  }, [issues]);
  const fields = visibleParams(part, mount, values);
  // A rule's error goes under the first of its fields that is shown; the others are only marked.
  const shownErrors = useMemo(() => {
    const shown = new Map<string, string>();
    const visible = new Set(fields.map((field) => field.key));
    for (const issue of issues) {
      if (issue.severity !== "fehler") continue;
      const first = issue.fields.find((key) => visible.has(key));
      if (first && !shown.has(first)) shown.set(first, messageText(issue.message));
    }
    return shown;
  }, [fields, issues]);

  // Builds 150 ms after the last change; a newer change calls the older build off.
  const onPreviewRef = useRef(onPreview);
  onPreviewRef.current = onPreview;
  useEffect(() => {
    if (blocked) {
      setResult({ ok: false, issues });
      setBuilding(false);
      onPreviewRef.current(null);
      return;
    }
    const abort = new AbortController();
    setBuilding(true);
    const slowTimer = window.setTimeout(() => setSlow(true), PROGRESS_DELAY_MS);
    const timer = window.setTimeout(() => {
      buildWallPartOffThread({ partId: part.id, values, quality: "entwurf", view, bed: stableBed }, abort.signal)
        .then((made) => {
          if (abort.signal.aborted) return;
          setResult(made);
          setFailure("");
          onPreviewRef.current(made.ok ? { mesh: made.mesh, board: made.board } : null);
        })
        .catch((reason: unknown) => {
          if (!abort.signal.aborted) setFailure(reason instanceof Error ? reason.message : String(reason));
        })
        .finally(() => {
          if (abort.signal.aborted) return;
          window.clearTimeout(slowTimer);
          setBuilding(false);
          setSlow(false);
        });
    }, BUILD_DELAY_MS);
    return () => {
      abort.abort();
      window.clearTimeout(timer);
      window.clearTimeout(slowTimer);
      setSlow(false);
    };
  }, [blocked, issues, part.id, stableBed, values, view]);

  // The preview goes when the window closes.
  useEffect(() => () => onPreviewRef.current(null), []);

  const change = (key: string, value: ParamValues[string]) => {
    const now = Date.now();
    // Typing a number is one step back, not one per key.
    if (now - lastPush.current > 600) setHistory((past) => [...past.slice(-HISTORY_LIMIT + 1), values]);
    lastPush.current = now;
    setValues((current) => {
      const next = { ...current, [key]: value };
      return key === "magnets" || key === "magnetHeight" ? withRoomForMagnets(part, next) : next;
    });
    if (key === "fit") rememberFit(value);
  };
  const undo = () => {
    const previous = history[history.length - 1];
    if (!previous) return;
    setHistory((past) => past.slice(0, -1));
    setValues(previous);
    lastPush.current = 0;
  };
  const reset = () => {
    setHistory((past) => [...past.slice(-HISTORY_LIMIT + 1), values]);
    setValues(startValues(presetId));
  };
  const pick = (id: string) => {
    setPresetId(id);
    setValues(startValues(id));
    setHistory([]);
    setPicking(false);
  };

  const name = t(preset.name);
  /** The body as it is printed, at full quality, for the scene and the files. */
  const finalBuild = async () => {
    const made = await buildWallPartOffThread({ partId: part.id, values, quality: "fein", view: "druck", bed: stableBed });
    if (!made.ok) throw new Error(made.issues.map((issue) => messageText(issue.message)).join(" "));
    return made;
  };
  const run = async (kind: "insert" | "stl" | "3mf") => {
    if (blocked || busy) return;
    setBusy(kind);
    setFailure("");
    try {
      const made = await finalBuild();
      const base = wallPartFileBase(preset.id, part, values);
      if (kind === "insert") onInsert(made.mesh, name);
      else if (kind === "stl") downloadWallPart(wallPartStl(made.mesh), `${base}.stl`);
      else downloadWallPart(await wallPart3mf(made.mesh, name, PART_COLOR), `${base}.3mf`);
    } catch (reason) {
      setFailure(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  };

  const outer = part.outerSize(values);
  const outerText = blocked ? null : t("wallGen.outerSize", { width: roundTenth(outer.y), depth: roundTenth(outer.x), height: roundTenth(outer.z) });
  const warnings = issues.filter((issue) => issue.severity === "warnung");
  const wholeErrors = issues.filter((issue) => issue.severity === "fehler" && !issue.fields.some((key) => fields.some((field) => field.key === key)));
  const basis = fields.filter((field) => field.group === "basis");
  const advanced = fields.filter((field) => field.group === "erweitert");
  const wall = fields.filter((field) => field.group === "wand");
  const fieldProps = (key: string) => ({ values, error: shownErrors.get(key) ?? (fieldErrors.has(key) ? " " : undefined), onChange: change });
  const title = t("wallGen.title");
  const ok = result?.ok ? result : null;
  const status = blocked
    ? <ToolStatus state="needed" text={t("wallGen.status.fix")} />
    : building && slow
      ? <ToolStatus state="working" text={t("wallGen.status.building")} />
      : ok
        ? <ToolStatus state="ready" text={t("wallGen.status.ready", { triangles: ok.triangles.toLocaleString() })} />
        : null;

  return (
    <MovableToolPanel className="edge-modifier-panel shell-panel wallgen-panel" ariaLabel={title} dock="alone" onClose={onClose}>
      {(handleProps) => (<>
      <div className="edge-modifier-header movable" title={t("panel.moveHint")} {...handleProps}>
        <div>
          <strong>{title}</strong>
          <span>{t("wallGen.subtitle")}</span>
        </div>
        <div className="panel-header-actions">
          <ToolDockToggle />
          <GuideHelpLink section="wallGenerator" />
          <button type="button" aria-label={t("panel.close", { title })} onClick={onClose}><X size={20} /></button>
        </div>
      </div>

      {picking ? (
        <PartPicker current={presetId} onPick={pick} onBack={() => setPicking(false)} />
      ) : (<>
        <ToolSection title={t("wallGen.section.part")}>
          <div className="wallgen-current">
            <div>
              <strong data-testid="wallgen-current-name">{name}</strong>
              <span>{t(part.summary)}</span>
            </div>
            <button type="button" className="secondary" data-testid="wallgen-change-part" onClick={() => setPicking(true)}>{t("wallGen.change")}</button>
          </div>
        </ToolSection>

        {basis.length ? (
          <ToolSection title={t("wallGen.section.measures")}>
            {basis.map((field) => <ParamField key={field.key} field={field} {...fieldProps(field.key)} />)}
            {outerText ? <span className="shell-openings-summary" data-testid="wallgen-outer-size">{outerText}</span> : null}
          </ToolSection>
        ) : null}

        {advanced.length ? (
          <ToolAdvanced tool="wallGenerator" summary="">
            {advanced.map((field) => <ParamField key={field.key} field={field} {...fieldProps(field.key)} />)}
          </ToolAdvanced>
        ) : null}

        {!part.ownMount ? (
          <ToolSection title={t("wallGen.section.wall")}>
            <div className="wallgen-wall-tile" aria-label={t("wallGen.mount.skadis")}>
              <strong>{t("wallGen.mount.skadis")}</strong>
              <span>{t("wallGen.mount.skadisGrid")}</span>
            </div>
            {wall.map((field) => <ParamField key={field.key} field={field} {...fieldProps(field.key)} />)}
            <button type="button" className="wallgen-link" onClick={() => pick("fit-test")}>{t("wallGen.printFitTest")}</button>
          </ToolSection>
        ) : null}

        <ToolSection title={t("wallGen.section.view")}>
          <div className="edge-modifier-field shell-openings" role="radiogroup" aria-label={t("wallGen.section.view")}>
            <div className="shell-opening-options">
              {(["wand", "druck"] as const).map((option) => (
                <button key={option} type="button" role="radio" aria-checked={view === option} className={view === option ? "active" : ""} data-testid={`wallgen-view-${option}`} onClick={() => setView(option)}>
                  {t(option === "wand" ? "wallGen.view.wall" : "wallGen.view.print")}
                </button>
              ))}
            </div>
          </div>
          {ok ? (
            <p className="wallgen-hints" data-testid="wallgen-hints">
              {hintText(ok.printHint)}
              {ok.notes.map((note) => <span key={note.key}>{messageText(note)}</span>)}
            </p>
          ) : null}
        </ToolSection>

        {warnings.length || wholeErrors.length ? (
          <ul className="wallgen-issues">
            {[...wholeErrors, ...warnings].map((issue: Issue, index) => (
              <li key={`${issue.message.key}-${index}`} className={issue.severity === "fehler" ? "error" : "warning"}>{messageText(issue.message)}</li>
            ))}
          </ul>
        ) : null}
        {failure ? <p className="edge-modifier-error" role="alert">{failure}</p> : null}
        {status}

        <div className="edge-modifier-footer wallgen-footer">
          <button type="button" className="secondary" onClick={reset} title={t("wallGen.reset")} aria-label={t("wallGen.reset")}><RotateCcw size={16} aria-hidden="true" /></button>
          <button type="button" className="secondary" onClick={undo} disabled={history.length === 0} title={t("wallGen.undo")} aria-label={t("wallGen.undo")}><Undo2 size={16} aria-hidden="true" /></button>
          <button type="button" className="secondary" disabled={blocked || busy !== null} data-testid="wallgen-stl" onClick={() => void run("stl")}><Download size={16} aria-hidden="true" />STL</button>
          <button type="button" className="secondary" disabled={blocked || busy !== null} data-testid="wallgen-3mf" onClick={() => void run("3mf")}><Download size={16} aria-hidden="true" />3MF</button>
          <ToolApply label={t("wallGen.insert")} busy={busy === "insert"} busyLabel={t("wallGen.status.building")} disabled={blocked || busy !== null} onClick={() => void run("insert")} />
        </div>
        <small className="wallgen-disclaimer">{t("wallGen.disclaimer")}</small>
      </>)}
      </>)}
    </MovableToolPanel>
  );
}

