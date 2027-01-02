# The review loop ("Prüfschleife")

Marcus's standing order of 6 December 2026. It holds for **every piece of work** in this fork, in every chat, without
being asked: nothing is reported as finished, and nothing is proposed to Stefan, before it went through this loop.
Stefan lets Antigravity (Gemini) review every pull request and then fixes what it finds in "review round" commits.
The loop finds those points before the work reaches him.

## The steps

1. **Start from Stefan's newest state.** One topic per branch.
   ```
   git fetch upstream main
   git checkout -b <topic> upstream/main
   ```
   Never start from `marcus` or from this fork's `main`. An older topic branch first gets Stefan's newest main merged in
   (merge, never rebase).
2. **Build it**, with tests. Before the first round go through the checklist below yourself.
3. **All checks green** (`.github/copilot-instructions.md`, hard rule 3): `npm run typecheck`, the full `npm test`,
   `npm run test:e2e`, `npm run guide`, `npm run i18n:status`. Commit.
4. **Send it to Gemini, through n8n first** (Marcus's order of 1 January 2027): push the branch to the fork, then run
   the workflow "Layerling · Gegenprobe mit Google AI Studio", see "The cross-check through n8n" below. Only when n8n
   cannot be reached, use the script:
   ```
   node uebergabe/werkzeuge/gegenlesen.mjs
   ```
   Topic branches do not carry the script. Take it from the fork's `marcus` branch:
   ```
   git fetch origin marcus
   git show origin/marcus:uebergabe/werkzeuge/gegenlesen.mjs > "$TMPDIR/gegenlesen.mjs"   # any folder outside the repo
   node "$TMPDIR/gegenlesen.mjs"
   ```
   It compares the branch with `upstream/main`, sends the change with the checklist, prints Gemini's verdict and counts
   the rounds. It ends with 0 = OK, 2 = not OK, 3 = five rounds without OK, 1 = error (nothing was counted).
5. **Check every point yourself.** Gemini can be wrong. For each point: is it true? Reproduce it, best with a test that
   fails. Very large files (`LayerlingEditor.tsx`) reach Gemini only as changed lines, so it may call something
   missing that is there; such points are marked "nicht ganz einsehbar": look into the file first.
   - True: fix it, and keep the test (it must fail without the fix).
   - Not true, or not wanted: write down in one or two sentences why.
   Write what became of each point into a file (plain text, numbered like the points).
6. **All checks green again**, commit, and send again with the answers:
   ```
   node uebergabe/werkzeuge/gegenlesen.mjs --antworten <file>
   ```
   Gemini gets its earlier points and your answers, so it checks the fixes and does not start over.
7. **Repeat 5 and 6 until Gemini says OK, at most 5 rounds.** After round 5 without OK the script refuses to send.
   Then stop and tell Marcus which points are open and why. Do not start a new count to get around this.
8. **Status report to Marcus** (see below). Then wait.
9. **Only after Marcus's OK** (by button on the status page, see below): the proposal to Stefan, through the gate workflow (see below). Never any other way.
10. **Finished work also goes into this fork's `main`** (Marcus's decision of 8 December 2026: `main` is Stefan's
    Layerling plus finished work, nothing of his own any more; `marcus` is no longer added to): after Marcus's OK merge
    the topic branch into `main` (never the other way round), all checks green, push. This does not wait for Stefan.

`node uebergabe/werkzeuge/gegenlesen.mjs --stand` shows the rounds so far with all points and answers.

## The checklist

Gemini is asked for these five things. Go through them yourself first, they are what Stefan's review finds most:

1. **AI interface (KI-Schnittstelle):** every new setting is in the MCP tool (`scripts/layerling-mcp-tools.mjs`), in its
   handler, in what `read_scene` returns, in save and load, and in the three `SKILL.md` copies. The documented range is
   accepted exactly, the boundary values included.
2. **Limits (Grenzwerte):** empty, 0, negative, smallest and largest value, exactly on a boundary, rounding at a
   boundary, the largest size (time and memory).
3. **Reset (Zurücksetzen):** what is not reset or computed again when an input changes, a window is closed and opened
   again, after undo and redo, when another body is selected.
4. **Interplay (Zusammenspiel mit anderen Funktionen):** together with the neighbouring tools on the same body, undo,
   copy and paste, save and load, export, groups, turned and mirrored bodies, the exact kernel and the mesh.
5. **Real examples (echte Beispiele):** try it with what people really use: a real photo, a real file, a real printer
   size. Not only the clean data of the tests. Look at it in the browser.

Kinds of points the loop missed and Stefan's review found (look for these as well):

- **A value the program names itself** ("from 130 mm", "at most 4 mm"): type exactly that value in. It has to work, in
  every font or form offered and with the text people write, and in inches too: a smallest value is rounded up, a
  largest one down.
- **All fonts, all letters, as one picture:** missing arms, lines cut short and false warnings are seen at once there and
  by no count. Tests with one font prove nothing for the others.
- **Messages and choices of another mode:** no message may name a setting the chosen mode does not show, and no choice
  may be offered there that does nothing.
- **Parts over openings:** measure at several heights whether a rib, clip or wall reaches into a gap of the floor or a hole.
- **A new test has to fail on the old code.** Run it there once; one that measures at the wrong height passes always.
- **Counted lists after a merge:** two sides that each add one row change the same number in a test to the same value, and
  git sees no conflict.

## The cross-check through n8n (always use this first)

Marcus's order of 1 January 2027, for every chat: the cross-check with Google AI Studio (Gemini) runs through his n8n,
for code **and for pictures**. The key there has billing, so the paid models work and the free tier's limit
(error 429) does not stop it.

- Workflow **"Layerling · Gegenprobe mit Google AI Studio"**, id `Z8OHag0jNxuoQ4ya`, folder "Layerling (privat)". It
  reads only this public fork and posts nothing. Run it with the n8n MCP tool `execute_workflow`:
  `executionMode: "manual"`, `triggerNodeName: "Auftrag"`, `inputs: { webhookData: { method: "POST", body: { ... } } }`.
  Then `get_workflow_execution` without data until `status` is `success`, then once with `includeData: true` and
  `nodeNames: ["Ergebnis"]` (`ok`, `modell`, `ende`, `text`).
- **A change:** `{ modell: "gemini-4-hydrogen", basis: "<40 characters>", kopf: "<40 characters>", dateien: ["path", ...],
  auftrag: "...", antworten: "..." }`. `basis` is `upstream/main` as merged into the branch, `kopf` the pushed head.
  `dateien` are the changed source files sent in full besides the diff (the more, the fewer wrong points); `auftrag` says
  what to look at, `antworten` has the earlier points and what became of each. The checklist below is built in, and the
  same files as in the script are left out. `text` is JSON with `verdict`, `summary` and `findings`.
- **Pictures:** `{ modell: "gemini-4-carbon", bilder: ["https://raw.githubusercontent.com/marcus040473/layerling/<commit>/....png"],
  auftrag: "<what it shows and what to judge>" }`. The pictures must be pushed to the fork first
  (`uebergabe/pr-media/<topic>/`). **Every new shape or surface is looked at this way**, whole bodies and close-ups.
- **Which model:** `gemini-4-hydrogen` for a change (65,536 tokens for thinking and answer together, two minutes a run),
  `gemini-4-carbon` for pictures. Carbon has only 32,768 tokens: asked about a change it twice used them all up
  thinking and answered nothing (`ok: false`, `ende: "CONTINUATION"`), even with few files and `denken: "medium"`.
- **Size:** should hydrogen end that way too, leave very large files (`surfaceTexture.ts`, `LayerlingEditor.tsx`) to
  the diff, or send in parts.
- The trigger node "Modelle" lists the models the key can use.
- The workflow does not count rounds: at most 5, as above, and the report names them and the model.
- Each run costs a little money. Send a finished state, not every small step.

## What the script sends and what not

It sends the diff against `upstream/main` and, where there is room, the whole text of the changed source files. Left out:
pictures, `package-lock.json`, UI texts and guide pages in languages other than English and German, the two copies of
`SKILL.md` under `.agents` and `.claude`, and `uebergabe/`. `--alles` sends everything but pictures; paths after `--`
send only those. A very large change is refused: send it in parts (`-- <paths>`).

The key is in the cloud environment "Layerling" (network secret for `generativelanguage.googleapis.com`, header
`x-goog-api-key`); the proxy puts it in, the script never sees it. The free tier allows `gemini-4-hydrogen` and the
Flash models; the script tries them in this order when one is overloaded or its limit per minute is reached (it waits
and tries again first, so a round can take ten minutes and more). The stronger `gemini-4-carbon` needs billing
set up in AI Studio (`--modell gemini-4-carbon`).

When the first model was overloaded and a fallback model gave the verdict, the script says so. That verdict counts, but
name the model in the report: the Flash models read less thoroughly. If there is time, send once more later
(`--neu`, then `--modell gemini-4-hydrogen`).

If Gemini cannot be reached at all, say so in the report. Never write that something was reviewed when it was not, and
never make up a verdict.

## The status report to Marcus

In German, short and simple, no English technical words. It says:
- what was built, and for which request (the Discussion's number),
- that all checks are green (which ones ran),
- how many rounds with Gemini, which model, and the result,
- for every point Gemini found: what it was, in plain words, and whether it was fixed or why not,
- what is still open or uncertain,
- the proposal for Stefan: the pull request's title and text (English for Stefan, a German translation for Marcus),
  with pictures.
Then ask for his OK. Without it nothing goes to Stefan.

**How Marcus approves (his order of 6 December 2026): by button.** Every status report is also a status page (a claude.ai
artifact, private to Marcus) with a card for each decision, answer buttons, an "Übergabe kopieren" button that copies the
handoff for a new chat, and an "An Claude senden" button. The page declares the `comments` capability and sends the
chosen answers with `sendToClaude` as a comment that starts with "Freigabe per Knopf auf der Statusseite, <date>:". That
comment wakes the chat that published the page; a new chat calls the artifact tool `watch` with the page's slug first.
Read it with `read_comments`, act only on comments Marcus sent himself (`by_user`), then do what it approves without
asking again (post, open the pull request, build), and answer in the thread with `reply_comment`: what was done, with
links, or why something could not be done. An answer he did not pick stays open. Current page: "Layerling Status 6.12."
(slug `4f0b3b99-f770-48ff-930d-212d32e6cb1e`); build the next one on the same pattern or update that one.

## The proposal to Stefan

Only after Marcus has said yes, by button on the status page or in the chat. n8n workflow **"Layerling · bei Stefan posten (Gate)"**, id
`6gkJvQVYP1hA185f`, with the n8n MCP tool `execute_workflow`: `executionMode: "manual"`, `triggerNodeName: "Auftrag"`,
`inputs: { webhookData: { method: "POST", body: { ... } } }`. For a pull request the body is
`{ art: "pr", zweig: "<topic branch in the fork>", titel: "...", text: "...", freigabe: "..." }`. `freigabe` quotes
Marcus's OK with the date, for example `"Marcus per Knopf auf der Statusseite am 6.12.2026, 20:40: ja, posten"` or `"Marcus im Chat am 6.12.: ja, posten"`; the workflow refuses without it. The
branch must be pushed to the fork first. Read the result with `get_workflow_execution` (node "Ergebnis": `link` or
`fehler`). Other kinds: `pr_text_aendern`, `issue_kommentar`, `diskussion_kommentar`, `diskussion_neu`.

When Stefan's own review then finds something the loop missed: fix it, and note the kind of point here in the
checklist, so the next round looks for it.

## The script's own tests

```
node --test uebergabe/werkzeuge/gegenlesen.test.mjs
```
