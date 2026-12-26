---
name: layerling-bericht
description: Marcus' Layerling-Lagebericht, written into his status page (head, tiles, one card per thing with the answer ready). Use when Marcus asks for "Bericht", "Status", "Check für Status", "was ist neu", "was ist offen", "schau in GitHub", "neue Nachrichten/Issues/Posts", or what can go to Stefan as a PR. Collects Stefan's version, Marcus' PRs, issues, discussions and mentions, thanks and further questions from users (each with a ready answer), the status page (PRs ready, answers ready, builds asked for, failed builds), the demo and the daily sync, and reports it in short, simple German. First a quick check of the fork against Stefan's newest version: main is merged, a waiting branch only when it no longer fits. Nothing is posted at Stefan's and no build button is pressed.
---

# Layerling-Lagebericht für Marcus

Marcus (marcus040473) is not a programmer. He wants one overview, the same in every chat: what is new, what went
wrong, what can go to Stefan, what is waiting for him. **This is a report.** Never post at Stefan's, never open a
PR, never merge anything at Stefan's, never press a build. Marcus does that himself with the buttons on his status
page. The one thing a report may change is Marcus' own fork: `main`, and a waiting branch that no longer fits
(see the next section).

## Where things are

- Stefan's project: `henmedia/layerling` (branch `main`). Marcus' fork: `marcus040473/layerling`:
  `main` = Stefan's main + `uebergabe/`, `CLAUDE.md`, `.claude/skills/layerling-bericht`; `marcus` = his collection
  branch with extras, the demo is built from it.
- Status page: https://claude.ai/artifact/JYEnZqVZmTFAA1tNr2b55B (slug `8e07e8e7-776b-4e81-96fd-25ec4a80d842`),
  database: collection `eintraege` (the cards), `meta/bericht` (the head), `ideen` (Marcus' ideas). Tools `db_list`,
  `db_get`, `db_write` (load them with ToolSearch if they are deferred).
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

## First: a quick check against Stefan's newest version

Marcus's decision of 6 December 2026 (after a full alignment in one report took about an hour): with every report the
fork is checked against Stefan's newest version, but only what is cheap or really needed is changed. The report always
comes, also when a step here gets stuck; then it says what is stuck.

1. **Look.** `git fetch https://github.com/henmedia/layerling main:refs/remotes/upstream/main` and fetch `origin`.
2. **`main`.** If it does not contain `upstream/main`: merge it (never rebase, never force) and push. It carries only
   `uebergabe/`, `CLAUDE.md`, `.github/copilot-instructions.md` and this skill on top of Stefan's code, so it needs no
   test run. A merge that is not clean: leave it and report it.
3. **Finished branches that wait.** Every entry of the status page with `pr.zweig`, no `pr.gepostet_am`, and no PR of
   that branch open or merged at Stefan's: check with `git merge-tree --write-tree upstream/main origin/<zweig>`.
   - Clean: leave it as it is (Stefan can take it as it is). Report it as "passt".
   - Conflict: merge `upstream/main` into the branch in a worktree of its own, solve the conflict in the sense of the
     change (if in doubt, do not guess), then `npm ci` (or a link to an existing `node_modules` with the same
     `package-lock.json`), `npm run copy:occt`, `npm run typecheck`, the full `npm test` and the branch's own e2e tests,
     all green, push. Tell Marcus in one line that this runs and takes about 15 minutes per branch.
4. **`marcus` and the demo** are not aligned in a report: the daily task does that at 5:17 in the morning. The report
   says how many steps `marcus` is behind.
5. **Stuck?** A merge that cannot be solved safely or a check that stays red: do not push, leave the branch as it was,
   go on and name it in the report under "Fehler und Probleme" with one simple sentence.
6. Commit messages without model names (`Co-Authored-By: Claude <noreply@anthropic.com>`); never skip or switch off a
   test; nothing goes to henmedia/layerling.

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
   **Thanks and further questions (Marcus's wish of 23 December 2026).** Also read every thread Marcus has written in
   that moved since the last report (n8n `diskussion` with its number), with or without an "@", and look at what came
   **after his last message**: does someone thank him for something he built, or ask or report something more? Each of
   these gets a card with a ready answer (see "Thanks and further questions" below). Leave out quoted text and mail
   signatures. Stefan's routine "merged, thank you" does not count, unless he asks something.
5. **Mails (optional, once).** n8n `8n7sIuVCSMPZ3IUn`, only if steps 2 to 4 could not read the inbox.
6. **Status page.** `db_list` `eintraege` with `limit` 1000 and `as_file: true`, follow `nextCursor`, read the files
   with a script; also `meta/bericht` and `ideen`. An entry is done when `entscheidung == "erledigt"` or `erledigt == true`. Among the open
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

## The report is the status page (Marcus's wish of 7 December 2026)

Every report looks like the status page https://claude.ai/artifact/JYEnZqVZmTFAA1tNr2b55B (as the morning report of
7 December did): a head with a short text, three tiles, one card per thing Marcus acts on, with the answer ready to post
and its buttons, then "Zum Lesen". The page builds itself from its database (tools `db_get`, `db_list`, `db_write`,
slug `8e07e8e7-776b-4e81-96fd-25ec4a80d842`; read a document first and pass its `ifVersion`). German, short, simple,
no English technical words; the answer texts for GitHub in English, warm, in Marcus' own voice. Times in the texts in
Berlin time, the fields themselves as ISO times in UTC.

1. **Head and version tile: `meta/bericht`** (one document, `merge`):
   `zeit` (ISO, now), `kurz` (2 to 3 sentences: what is new from Stefan and what Marcus should do first; the
   cards themselves carry the details), `naechster` ("morgen, 6 Uhr" when the daily report runs, else "auf Zuruf"),
   `version: {tag: "v1.194.0", neu: <released since the last report>, datum: "2026-12-06", url: <release page>,
   kurz: <one sentence: what of Marcus' is in it, and Stefan's main things>}`.
   The tiles "Fertig gebaut" and "Noch offen" count themselves from the cards.
2. **One card per thing Marcus acts on** (collection `eintraege`, `set` for a new one). Before you write one, look for
   an entry with the same number, open or done in the last days: then update that one, or leave it, never a second
   card (only thanks and further questions get their own, see point 3). A new card:
   - id `<art>-<nummer>-<two-or-three-words>-<date>`, for example `frage-2478-nordic-board-teilen-fase-2026-12-07`;
   - `art`: `frage` (Stefan or a user asks Marcus), `problem` (a bug in one of his features), `wunsch` (a wish);
   - `titel` "#<nummer> <what it is about>", `nummer`, `kurz` (one sentence: who asks what);
   - `text` in short blocks: what is wanted (who, date), what Stefan says, "Was schon geht:", "Was fehlt:", whether
     Marcus already answered;
   - `vorschlag` (one line: "Bauen drücken, danach PR an Stefan und Antwort posten." or "Nur antworten.");
   - `quellen: [{name: "Diskussion #…", url}]`;
   - `posten: {art: "antwort", titel: "Antwort in #…", url: <thread>, ziel: {art: "diskussion_kommentar" |
     "issue_kommentar", nummer}, kopien: [{label: "Antwort (Englisch)", text: <ready answer>}], deutsch: <the same
     in German>}`: the answer that fits today (thanks, what he will do or what already works); the build chat writes
     the final one after a build;
   - `braucht_entscheidung: true`, `entscheidung: ""`, `erstellt` (ISO, now).
   - Pictures only as `bilder: [{url, label}]`; the page shows them small and opens each one large, with zoom, on a click.
3. **Thanks and further questions: one card per thread**, so that Marcus can answer with one click:
   - `art: "rueckfrage"` (someone asks or reports something more, "Bauen" is offered) or `art: "dank"` (only thanks, no
     "Bauen"); a thanks with a question in it is a `rueckfrage`. Id `rueckfrage-<nummer>-<words>-<date>` or
     `dank-<nummer>-<words>-<date>`.
   - It is a card of its own even when the thread already has one: that card's answer is posted, so its button is gone.
     Only when an open card of the thread still has an unposted answer, add the thanks or the question to that answer
     instead of writing a second card. Never two cards for the same message: look for its link in `quellen` first.
   - `kurz` says who writes and quotes the main words in German; `text` has the message in German with date and time, and
     what was checked. `quellen` and `posten.url` link the message itself (`…#discussioncomment-<id>`).
   - `posten` with the ready answer as in point 2, **always**: English in `kopien`, German in `deutsch`. Thanks: two to
     four warm sentences that take up what the person said. A question: a real answer, checked in the code or the guide
     (setting names as in the English app); what is not released yet is said to be so; never invent anything.
   - The same person thanking in several threads gets one answer, in the newest one. When Stefan has answered the thanks
     already, still show the card, with `vorschlag` "Nur antworten, wenn du magst."
   - Questions first (`rang` 1, 2, …), then thanks. `kurz` in `meta/bericht` names how many are waiting.
4. **A note card** (`art: "info"`, `braucht_entscheidung: true`, same fields without `posten`) for what Marcus has to do
   that is no build: answers still missing in threads although Stefan took the PR, buttons that would post twice, a
   branch that does not fit any more, a failed build. One card per kind of thing, with all numbers in it.
5. **"Zur Kenntnis – <TT.MM.JJJJ>"** (`id kenntnis-<date>`, `art: "info"`, `braucht_entscheidung: false`,
   `vorschlag: "Nur lesen."`): bullets with "• " for what came in Stefan's version, which of Marcus' PRs Stefan took
   (with his fixes in one line), the state of `main`, `marcus`, the waiting branches and the demo, and other news from
   Stefan in 3 to 6 lines. A second report on the same day updates this card.
6. **Facts that changed on existing cards:** when Stefan took a PR and the answer is in the thread too, tick the card
   (`entscheidung: "erledigt"`, `erledigt_am`). When only one of the two happened, leave the card and say it in the
   note card. **A thanks card (`art: "dank"`) is ticked the same way as soon as its answer is posted
   (`posten.gepostet_am` set), without asking** (Marcus's decision of 26 December 2026). This is for `dank` only: a
   `rueckfrage` or any other card is not ticked for its posted answer alone. Ask Marcus before you change anything else
   on a card.
7. **His ideas:** collection `ideen`, each with `status: "neu"`: make it a card (step 2, `art: "wunsch"` or `frage`)
   and set the idea to `status: "aufgenommen"` with `antwort` (one sentence where it is now).
8. **No other report entry:** the old entry `bericht-aktuell` is not used any more; the head of the page is the report.

## In the chat

Only a short answer, the same in every chat:

```
**Bericht <Datum, Uhrzeit>** – <kurz from meta/bericht>
Neu auf der Statusseite: #… <titel> · #… <titel> (or "nichts Neues")
Dank und Rückfragen: <who, #…, "Antwort liegt bereit"> (leave out when there are none)
Hängt: <only if something is stuck or could not be read, for example "n8n war nicht verbunden">
Statusseite: https://claude.ai/artifact/JYEnZqVZmTFAA1tNr2b55B
```

## Rules

- No model names in anything written to GitHub or the repo; never post, open PRs or merge at Stefan's, never press
  buttons for Marcus; nothing from CRM or other projects.
