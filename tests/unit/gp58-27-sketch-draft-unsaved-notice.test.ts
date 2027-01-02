// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { horizontalPlacementWorkplane } from "@/lib/placementWorkplane";
import { LANGUAGES, setLanguage, t } from "@/lib/i18n";
import * as drafts from "@/lib/sketchDraftStore";
import type { SketchDraft } from "@/lib/sketchDraftStore";
import { editorSource } from "./editorPiece";

const stored = new Map<string, SketchDraft>();
let mode: "ok" | "full" | "blocked" = "ok";

beforeEach(() => {
  stored.clear();
  mode = "ok";
  const database = () => ({
    close() {},
    transaction() {
      const transaction: { error?: unknown; oncomplete?: () => void; onabort?: () => void; objectStore: () => unknown } = {
        objectStore: () => ({
          put: (draft: SketchDraft) => { if (mode === "ok") stored.set(draft.id, draft); else refused = true; },
          delete: (id: string) => void stored.delete(id),
          get: (id: string) => {
            const request: { result?: SketchDraft; onsuccess?: () => void } = { result: stored.get(id) };
            queueMicrotask(() => request.onsuccess?.());
            return request;
          },
        }),
      };
      let refused = false;
      setTimeout(() => {
        if (!refused) return transaction.oncomplete?.();
        transaction.error = new DOMException("full", "QuotaExceededError");
        transaction.onabort?.();
      }, 0);
      return transaction;
    },
  });
  Object.defineProperty(globalThis, "indexedDB", {
    configurable: true,
    value: {
      open: () => {
        const request: { result?: unknown; error?: unknown; onsuccess?: () => void; onblocked?: () => void } = { result: database() };
        setTimeout(() => {
          if (mode === "blocked") request.onblocked?.();
          else request.onsuccess?.();
        }, 0);
        return request;
      },
    },
  });
});

afterEach(async () => {
  mode = "ok";
  setLanguage("en", false);
  await drafts.deleteSketchDraft("p1");
  await drafts.deleteSketchDraft("p2");
  delete (globalThis as { indexedDB?: unknown }).indexedDB;
});

const draft = (id: string, height: number) => ({
  id,
  operation: "extrude",
  profile: { points: [{ id: "a", x: 0, z: 0 }], segments: [] },
  workplane: horizontalPlacementWorkplane(),
  editingId: null,
  extrudeHeight: height,
  turn: null,
  anchor: null,
  savedAt: height,
}) as unknown as SketchDraft;

describe("GP58-27 Task 2: quiet sketch draft save-failure notice", () => {
  it("notifies once on failure (full or blocked), stays quiet across further strokes, and clears when saving works again", async () => {
    const events: Array<[string, boolean]> = [];
    const unsubscribe = drafts.onSketchDraftUnstoredChange((id, isUnstored) => events.push([id, isUnstored]));
    try {
      // Initial normal save: no failure notice
      await drafts.saveSketchDraft(draft("p1", 1));
      expect(events).toEqual([]);
      expect(drafts.hasUnstoredSketchDrafts("p1")).toBe(false);

      // Storage becomes full: notifies once
      mode = "full";
      await drafts.saveSketchDraft(draft("p1", 2));
      expect(events).toEqual([["p1", true]]);
      expect(drafts.hasUnstoredSketchDrafts("p1")).toBe(true);

      // Subsequent strokes while still full or blocked: no repeated notifications
      await drafts.saveSketchDraft(draft("p1", 3));
      mode = "blocked";
      await drafts.saveSketchDraft(draft("p1", 4));
      expect(events).toEqual([["p1", true]]);

      // Another design stays unaffected
      expect(drafts.hasUnstoredSketchDrafts("p2")).toBe(false);

      // Storage works again: clears automatically
      mode = "ok";
      await drafts.saveSketchDraft(draft("p1", 5));
      expect(events).toEqual([["p1", true], ["p1", false]]);
      expect(drafts.hasUnstoredSketchDrafts("p1")).toBe(false);

      // Blocked IndexedDB also triggers once and clears on delete (Finish / Cancel)
      mode = "blocked";
      await drafts.saveSketchDraft(draft("p1", 6));
      expect(events).toEqual([["p1", true], ["p1", false], ["p1", true]]);
      mode = "ok";
      await drafts.deleteSketchDraft("p1");
      expect(events).toEqual([["p1", true], ["p1", false], ["p1", true], ["p1", false]]);
    } finally {
      unsubscribe();
    }
  });

  it("does not emit unstored when a failed save was already overtaken by deletion", async () => {
    const events: Array<[string, boolean]> = [];
    const unsubscribe = drafts.onSketchDraftUnstoredChange((id, isUnstored) => events.push([id, isUnstored]));
    try {
      mode = "full";
      const failed = drafts.saveSketchDraft(draft("p1", 1));
      await drafts.deleteSketchDraft("p1");
      await failed;
      expect(drafts.hasUnstoredSketchDrafts("p1")).toBe(false);
      expect(events).toEqual([]);
    } finally {
      unsubscribe();
    }
  });

  it("wires the quiet once-per-sketch notice in LayerlingEditor and suppresses it when the sketch is safe on another path", () => {
    const stateSrc = editorSource(
      "const [sketchDraftUnstored, setSketchDraftUnstored] = useState(false);",
      "/**\n   * What the open sketch becomes",
    );
    expect(stateSrc).toContain("onSketchDraftUnstoredChange");
    expect(stateSrc).toContain("dismissedSketchDraftSession === sketchSessionRef.current");
    expect(stateSrc).toContain('sketchEditChange(openedSketchRef.current, editedBody');
    expect(stateSrc).toContain('=== "none"');
    expect(stateSrc).toContain('visibilityState === "visible"');

    const jsxSrc = editorSource(
      "{sketchDraftUnsavedNoticeShown ? (",
      "{overhangWarning ? (",
    );
    expect(jsxSrc).toContain('className="sketch-draft-unsaved-notice"');
    expect(jsxSrc).toContain('role="status"');
    expect(jsxSrc).toContain('t("status.sketchDraftNotSaved")');
    expect(jsxSrc).toContain("setDismissedSketchDraftSession(sketchSessionRef.current)");
  });

  it("provides status.sketchDraftNotSaved in all 28 languages with du in German and vous in French", async () => {
    expect(LANGUAGES).toHaveLength(28);
    await setLanguage("de", false);
    const de = t("status.sketchDraftNotSaved");
    expect(de).toContain("Übernimm");
    expect(de).toContain("speichere");
    expect(de).toContain("Datei");
    expect(de).toContain("Platz");
    expect(de).not.toMatch(/\bSie\b|\bIhr/);

    await setLanguage("fr", false);
    const fr = t("status.sketchDraftNotSaved");
    expect(fr).toContain("Terminez");
    expect(fr).toContain("enregistrez");
    expect(fr).toContain("fichier");
    expect(fr).toContain("libérez");
    expect(fr).not.toMatch(/\bTu\b|\btu\b|\bTermine\b|\bEnregistre\b/);

    setLanguage("en", false);
    const en = t("status.sketchDraftNotSaved");
    expect(en).toContain("Finish the sketch");
    expect(en).toContain("file");
    expect(en).toContain("storage");
  });
});
