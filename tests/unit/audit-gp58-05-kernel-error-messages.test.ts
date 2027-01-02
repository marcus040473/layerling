import { afterEach, describe, expect, it } from "vitest";
import { setLanguage, t } from "@/lib/i18n";
import { localizedError, localizedErrorDetail, localizedThrownError } from "@/lib/userErrors";
import { cadModifierUserErrorMessage } from "@/lib/cadModifierRuntime";

describe("Audit gp58-05: kernel traps, stack overflows, and prefixed aborts are translated", () => {
  afterEach(async () => {
    await setLanguage("en", false);
  });

  it("translates stack overflow, prefixed Aborted(OOM), and sketch kernel fallback in German and English", async () => {
    for (const language of ["de", "en"] as const) {
      await setLanguage(language, false);
      const oom = t("error.outOfMemory");
      for (const raw of [
        "Maximum call stack size exceeded",
        "too much recursion",
        "extrude: Aborted(OOM)",
        "importSTEP: Aborted()",
        "fuse: Aborted(OOM)",
      ]) {
        expect(localizedError(raw), `${language}: ${raw}`).toBe(oom);
        expect(localizedErrorDetail(raw), `${language} detail: ${raw}`).toBe(oom);
        expect(cadModifierUserErrorMessage(raw), `${language} cad: ${raw}`).toBe(oom);
      }
      expect(localizedError("The CAD kernel could not build this sketch")).toBe(t("error.sketchNotValid"));
    }
  });

  it("wraps WASM unreachable traps in German instead of leaking raw English, while keeping English and load errors intact", async () => {
    await setLanguage("de", false);
    const unknownPrefix = t("error.unknown", { detail: "" }).trim();
    for (const raw of ["unreachable", "unreachable executed", "fuse: unreachable", "fillet: unreachable"]) {
      const shown = localizedError(raw);
      expect(shown).not.toBe(raw);
      expect(shown.startsWith(unknownPrefix)).toBe(true);
    }
    // Load failures disguised as Aborted(...) must still report programPartLoadFailed.
    expect(localizedError("Aborted(CompileError: WebAssembly.instantiate(): expected magic word)")).toBe(t("error.programPartLoadFailed"));
    expect(localizedThrownError(new WebAssembly.RuntimeError("Aborted(CompileError: WebAssembly.instantiate(): bad magic)"))).toBe(t("error.programPartLoadFailed"));

    // Existing English contract (audit-gp33-22): bare "unreachable" stays unchanged in English.
    await setLanguage("en", false);
    expect(localizedError("unreachable")).toBe("unreachable");
  });
});
