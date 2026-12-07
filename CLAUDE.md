# Notes for Claude on the `marcus` branch

`marcus` is Marcus's own variant of Layerling; the demo https://marcus040473.github.io is built from it. The rules for
this fork live on its `main` branch. Read them first:

```
git fetch origin main
git show origin/main:CLAUDE.md
git show origin/main:.github/copilot-instructions.md
git show origin/main:uebergabe/UEBERGABE.md
```

- **Review loop, always, without being asked** (Marcus's standing order, 6 December 2026): new work starts from
  Stefan's newest `upstream/main`, one topic per branch, never from `marcus`. When it is built and all checks are green,
  send the change to Google Gemini with `node uebergabe/werkzeuge/gegenlesen.mjs` (on a topic branch: take the script
  from `origin/marcus` with `git show`). Check every point it finds yourself, fix what is true, send again with
  `--antworten`, until it says OK, at most 5 rounds. Then a status report to Marcus, also as a status page with answer
  buttons; he approves by button ("An Claude senden", a comment sent to Claude). Only after his OK the proposal to
  Stefan, through the gate workflow "Layerling · bei Stefan posten (Gate)". Finished work also goes into `marcus`. The
  steps, the checklist (AI interface, limits, reset, interplay with other features, real examples) and the report are
  in `uebergabe/PRUEFSCHLEIFE.md`: **read it before you report any work as finished.**
- **Lagebericht** ("Bericht", "Status", "was ist neu/offen", "schau in GitHub"): follow the skill
  `.claude/skills/layerling-bericht/SKILL.md` (Stefan's version, Marcus' PRs, issues, discussions and mentions, status
  page: PRs and answers ready, builds asked for, failed builds, demo, daily sync). **With every report, a quick check
  against Stefan's newest version** (Marcus's decision, 6 December 2026): `main` is merged with `upstream/main`
  (seconds, no tests). Every finished branch that waits for his "PR an Stefan" button is only checked with `git
  merge-tree`; only a branch that no longer merges cleanly is merged, tested and pushed. `marcus` and the demo are left
  to the daily task in the morning. The skill's first section has the steps. Nothing is posted at Stefan's for a report.
  **Every report is written into the status page** (its head, the version tile and one card per thing, with the
  answer ready to post), as the skill's section "The report is the status page" says; in the chat only a short answer.
- Never base a pull request for Stefan on `marcus`. Topic branches are merged into `marcus`, never the other way round.
- Talk to Marcus in German, short and simple, without English technical words.
