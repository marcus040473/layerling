---
name: layerling-bericht
description: Marcus' Layerling-Lagebericht. Use when Marcus asks for "Bericht", "Status", "Check für Status", "was ist neu", "was ist offen", "schau in GitHub", "neue Nachrichten/Issues/Posts", or what can go to Stefan as a PR. Collects Stefan's version, Marcus' PRs, issues, discussions and mentions, the status page (PRs ready, answers ready, builds asked for, failed builds), the demo and the daily sync, and reports it in short, simple German. Report only: nothing is posted, merged or built.
---

# Layerling-Lagebericht für Marcus

Marcus (marcus040473) is not a programmer. He wants one overview, the same in every chat: what is new, what went
wrong, what can go to Stefan, what is waiting for him. **This is a report only.** Never post at Stefan's, never open a
PR, never merge, never press a build. Marcus does that himself with the buttons on his status page.

## Where things are

- Stefan's project: `henmedia/layerling` (branch `main`). Marcus' fork: `marcus040473/layerling`:
  `main` = Stefan's main + `uebergabe/`, `CLAUDE.md`, `.claude/skills/layerling-bericht`; `marcus` = his collection
  branch with extras, the demo is built from it.
- Status page: https://claude.ai/artifact/JYEnZqVZmTFAA1tNr2b55B, database collection `eintraege`
  (tool `ArtifactData`; load it with ToolSearch if it is deferred).
- Demo: https://marcus040473.github.io, built by the workflow `layerling.yml` in `marcus040473/marcus040473.github.io`.
- n8n (read only, inactive, run with `execute_workflow`, `executionMode: "manual"`, trigger node `"Anfrage"`,
  `inputs: { webhookData: { method: "POST", body: {...} } }`, result via `get_workflow_execution` with
  `includeData: true`; details in `uebergabe/UEBERGABE.md`, section "Reading GitHub"):
  - `3J7wrbfetyPlLkDo` "Layerling · GitHub lesen (nur lesen)": `modus` `liste` / `diskussion` / `issues` /
    `benachrichtigungen` (Marcus' GitHub inbox).
  - `VxzCh4I17kOK1Xnq` "Layerling · GitHub einordnen (KI)": sorts his GitHub notifications (or the discussions he takes
    part in) into antworten / bauen / pruefen / kenntnis / erledigt.
  - `8n7sIuVCSMPZ3IUn` "Postfach privat – Layerling-Mails lesen (nur lesen)": GitHub mails since yesterday from
    Marcus' mailbox. **At most once per report**, the mail provider blocks frequent logins.
  - Never run the gate workflow `6gkJvQVYP1hA185f` (posting) for a report.
- GitHub from a chat: only `gh api` REST works (no GraphQL, no `gh pr`/`gh issue`). `search/issues` works for
  henmedia/layerling (`-f q='repo:henmedia/layerling is:pr ...'`); `repos/henmedia/...` endpoints may be refused, then
  use n8n or the web-fetch helper. Discussions only through n8n or web-fetch.

## Collect (work sparingly; run independent steps in parallel)

1. **Stefan's version and the fork.** In a clone of the fork: `git fetch https://github.com/henmedia/layerling
   main:refs/remotes/upstream/main`, version from `package.json`, the last ~15 commit titles of `upstream/main` since
   the last report. `git merge-base --is-ancestor upstream/main origin/main` (and `origin/marcus`): up to date or how
   many commits behind.
2. **Marcus' PRs.** `gh api -X GET search/issues -f q='repo:henmedia/layerling is:pr author:marcus040473
   updated:>=<date 3 days ago>'`. A closed PR is merged if `git log upstream/main --grep='Merge PR #<n>'` finds it.
   Stefan's review fixes are the commits "review round ... of PR #<n>". Stefan's comment text: n8n `issues` or
   web-fetch of the PR page.
3. **Issues.** `search/issues` with `is:issue updated:>=<date>`; mark those that touch Marcus' features or mention
   him (`involves:marcus040473`).
4. **Discussions and mentions.** Preferred: n8n "GitHub einordnen (KI)" (`quelle: "benachrichtigungen"`, falls back to
   discussions by itself) plus n8n `liste` (`anzahl` 30) for `wartet_auf_marcus`. Without n8n: web-fetch helper on
   `https://github.com/henmedia/layerling/discussions?discussions_q=sort%3Adate_created`, the default list, and
   `?discussions_q=marcus040473`, and read the threads where Marcus is asked something. Check every
   "@marcus040473" in the last messages: does it really ask him something, and did he already answer?
5. **Mails (optional, once).** n8n `8n7sIuVCSMPZ3IUn`, only if steps 2 to 4 could not read the inbox.
6. **Status page.** `ArtifactData list` `eintraege` with `query.limit` 1000 and `out_dir`, follow `next_cursor`, read
   the files with a script. An entry is done when `entscheidung == "erledigt"` or `erledigt == true`. Among the open
   ones:
   - **PR ready ("PR an Stefan")**: `pr.zweig` set, no `pr.gepostet_am`. Check with `git merge-tree --write-tree
     upstream/main origin/<zweig>` that it still merges cleanly; say so if not.
   - **Answer ready ("Antwort posten" / "Beitrag posten")**: `posten.ziel` and `posten.kopien` set, no
     `posten.gepostet_am`. Watch out: a `gepostet_am` that is older than the text (from an earlier post) hides the
     button; check the thread and report it.
   - **Build asked for / running**: `bau.status` `gestartet` or `läuft` (with `bau.sitzung`).
   - **Build failed**: `bau.status == "fehler"` with `bau.grund`; `bau.patch` = built but not uploaded.
   - **Waiting for his decision**: `braucht_entscheidung` and empty `entscheidung`, no build yet.
   - **Facebook to post**: `posten.art` `facebook` (or copy texts labelled Facebook) not ticked.
7. **Demo and daily sync.** `gh api 'repos/marcus040473/marcus040473.github.io/actions/workflows/layerling.yml/runs?per_page=3'`
   (conclusion, date). Daily sync scheduled task `trig_01BgKK9KCGLb4TgRn7QvnzpK` and build button task
   `trig_0178bgtAQmJFRhaFcbSy4sHj`: `get_trigger` → `last_run.status`, if the tool is there.

## Report (German, short, simple, no English technical words; links as full URLs)

```
**Stand <Datum>** · Stefans Version <x.y.z> · dein main/marcus: aktuell | <n> Schritte zurück · Demo: läuft | Fehler

**Von Stefan übernommen** – PR #… <Titel>: was er nachgebessert hat (1 Zeile)
**Wartet auf dich (Knöpfe auf der Statusseite)**
- „PR an Stefan“: …
- „Antwort posten“ / „Beitrag posten“: …
- Entscheiden: …
- Facebook: …
**Stefan oder Nutzer fragen dich** – #… wer, was (1 Zeile), schon beantwortet? Eintrag da?
**Bauen angefragt / läuft** – …
**Fehler und Probleme** – fehlgeschlagene Bauten (Grund), Zweige mit Konflikt, Demo-Fehler, Sync-Fehler,
  neue Fehlermeldungen zu deinen Funktionen
**Sonst neu bei Stefan** – 3 bis 6 Zeilen
Statusseite: https://claude.ai/artifact/JYEnZqVZmTFAA1tNr2b55B
```

Leave out empty sections. Say plainly what could not be read (for example "n8n war nicht verbunden").

## After the report

- Save it on the status page so every chat and Marcus see the last one: `ArtifactData set` `eintraege/bericht-aktuell`
  with `{art: "bericht", titel: "Lagebericht <Datum>", kurz: <one line>, text: <the report>, erstellt: <ISO now>,
  entscheidung: "", erledigt: false}` (read it first and pass `if_version`).
- If someone asked Marcus for something and there is no entry yet, you may add one entry per request (`art` problem /
  wunsch / frage, `titel`, `kurz`, `text`, `vorschlag`, `quellen`, `braucht_entscheidung: true`, `entscheidung: ""`),
  so he can press "Bauen". Ask before changing anything else.
- Rules: no model names in anything written to GitHub or the repo; never post, open PRs, merge or press buttons for
  Marcus; nothing from CRM or other projects.
