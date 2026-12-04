"use client";

import { ArrowLeft, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { t } from "@/lib/i18n";
import { CATEGORIES, PRESETS, presetPart } from "@/generators/index";
import type { PartCategory } from "@/generators/types";

/*
 * Choosing what to make: the catalogue of the wall part generator, with a search and a tab per kind (hooks, bins,
 * cups, bars, the fit test). Every entry is a preset of one of the five base parts.
 */

export function PartPicker({ current, onPick, onBack }: { current: string | null; onPick: (presetId: string) => void; onBack: () => void }) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<PartCategory | "alle">("alle");
  const shown = useMemo(() => {
    const words = search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return PRESETS.filter((preset) => {
      if (category !== "alle" && preset.category !== category) return false;
      if (!words.length) return true;
      const text = `${t(preset.name)} ${t(presetPart(preset).name)}`.toLocaleLowerCase();
      return words.every((word) => text.includes(word));
    });
  }, [category, search]);
  return (
    <div className="wallgen-picker" data-testid="wallgen-picker">
      <button type="button" className="wallgen-back" onClick={onBack}>
        <ArrowLeft size={15} aria-hidden="true" />
        {t("wallGen.picker.back")}
      </button>
      <label className="wallgen-search">
        <Search size={15} aria-hidden="true" />
        <input type="search" value={search} placeholder={t("wallGen.picker.search")} aria-label={t("wallGen.picker.search")} autoFocus onChange={(event) => setSearch(event.currentTarget.value)} />
      </label>
      <div className="shell-opening-options wallgen-tabs" role="tablist">
        {[{ id: "alle" as const, label: "wallGen.category.all" as const }, ...CATEGORIES].map((entry) => (
          <button key={entry.id} type="button" role="tab" aria-selected={category === entry.id} className={category === entry.id ? "active" : ""} onClick={() => setCategory(entry.id)}>
            {t(entry.label)}
          </button>
        ))}
      </div>
      <ul className="wallgen-list">
        {shown.map((preset) => (
          <li key={preset.id}>
            <button type="button" className={preset.id === current ? "active" : ""} aria-pressed={preset.id === current} data-testid={`wallgen-preset-${preset.id}`} onClick={() => onPick(preset.id)}>
              <strong>{t(preset.name)}</strong>
              <span>{t(presetPart(preset).name)}</span>
            </button>
          </li>
        ))}
        {shown.length === 0 ? <li className="wallgen-empty">{t("wallGen.picker.none")}</li> : null}
      </ul>
    </div>
  );
}
