# Notes for Claude in Marcus's fork

- Read `.github/copilot-instructions.md` (the rules) and `uebergabe/UEBERGABE.md` (what is done and open) first.
- **Review loop, always, without being asked** (Marcus's standing order, 6 December 2026): new work starts from
  Stefan's newest `upstream/main`, one topic per branch. When it is built and all checks are green, send the change to
  Google Gemini with `node uebergabe/werkzeuge/gegenlesen.mjs` (on a topic branch: take the script from
  `origin/marcus` with `git show`). Check every point it finds yourself, fix what is true, send again with
  `--antworten`, until it says OK, at most 5 rounds. Then a status report to Marcus, also as a status page with answer
  buttons; he approves by button ("An Claude senden", a comment sent to Claude). Only after his OK the proposal to
  Stefan, through the gate workflow. Finished work goes into this fork's `main` (Stefan's Layerling plus finished work, Marcus's decision of 8 December
  2026), no longer into `marcus`. The steps, the checklist (AI interface,
  limits, reset, interplay with other features, real examples) and the report are in `uebergabe/PRUEFSCHLEIFE.md`:
  **read it before you report any work as finished.**
- **Cross-check with Google AI Studio (Gemini) always through n8n first**, for code and for pictures (Marcus's standing
  order, 1 January 2027): workflow "Layerling · Gegenprobe mit Google AI Studio" (id `Z8OHag0jNxuoQ4ya`, n8n MCP tool
  `execute_workflow`, trigger node "Auftrag"). How to call it is in `uebergabe/PRUEFSCHLEIFE.md`, section "The
  cross-check through n8n". The script `gegenlesen.mjs` is only the fallback.
- **Reading GitHub:** read henmedia/layerling's discussions, issues and pull requests through Marcus's read-only n8n
  workflow "Layerling · GitHub lesen (nur lesen)" (id `3J7wrbfetyPlLkDo`, n8n MCP tool `execute_workflow`, trigger
  node "Anfrage", `body.modus` = `liste` / `diskussion` / `issues`). How to call it and read the result is in
  `uebergabe/UEBERGABE.md`, section "Reading GitHub". Image links in its result expire after about 5 minutes. Its mode
  `benachrichtigungen` reads Marcus's GitHub inbox.
- **What is new or open:** "Layerling · GitHub einordnen (KI)" (id `VxzCh4I17kOK1Xnq`) sorts his GitHub notifications
  (or his recent discussions) with Claude into answer / build / check / note / done, each with a next step.
- **Lagebericht** ("Bericht", "Status", "was ist neu/offen", "schau in GitHub"): follow the skill
  `.claude/skills/layerling-bericht/SKILL.md` (Stefan's version, Marcus' PRs, issues, discussions and mentions, status
  page: PRs and answers ready, builds asked for, failed builds, demo, daily sync). **With every report, a quick check
  against Stefan's newest version** (Marcus's decision, 6 December 2026): `main` is merged with `upstream/main`
  (seconds, no tests). Every finished branch that waits for his "PR an Stefan" button is only checked with `git
  merge-tree`; only a branch that no longer merges cleanly is merged, tested and pushed. `marcus` and the demo are left
  to the daily task in the morning. The skill's first section has the steps. Nothing is posted at Stefan's for a report.
  **Every report is written into the status page** (its head, the version tile and one card per thing, with the
  answer ready to post), as the skill's section "The report is the status page" says; in the chat only a short answer.
- Posting at Stefan's only through the gate workflow "Layerling · bei Stefan posten (Gate)", and only with Marcus's OK.
- Talk to Marcus in German, short and simple, without English technical words.
