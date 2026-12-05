# Handoff: state of work on 11 November 2026

For GitHub Copilot (and any other helper) continuing Marcus's Layerling work. Read `.github/copilot-instructions.md`
first: it has the rules. This file says **what is done and what is open**. Marcus's own German guide is
`uebergabe/LIESMICH-MARCUS.md`.

Stefan's newest version: **v1.156.4**.

## Overview

| # | Task | Branch | Head | State |
|---|------|--------|------|-------|
| A | Neutral hints for the slide-in lid (#1497) | `slide-lid-hints` | `e44c85ae6` | **Done**, all 5 checks green. Waits for Marcus to open the PR. Not yet in `marcus`. |
| B | Snap-on hinge (Discussion #1520) | `hinge-snap` | `0999cda97` | **Built, not fully checked.** Only `typecheck` ran green. |
| C | Texture regions on one face (Discussion #1579) | `texture-regions` | `0a866ea6a` | **Work in progress**, about half done, not checked. |
| D | Stefan's v1.156.3 and v1.156.4 into `marcus` | `marcus` | `1b3a5cc34` | `marcus` is at Stefan's **v1.156.2** (all 5501 tests green). v1.156.3/.4 are not merged yet. |
| E | Four new requests where Stefan asks Marcus | – | – | **Waiting for Marcus's decision.** Do not build before he says so. |

Branches A, B and C are based on Stefan's main at v1.156.2. Before a PR to Stefan, merge Stefan's newest tag into them.

---

## Reading GitHub: Stefan's discussions, issues and PRs (always use this, added 26 November 2026)

Claude chats cannot read henmedia/layerling's discussions through GitHub directly: GraphQL is blocked in Claude Code
sessions, and a session's GitHub access only covers the repositories it was started with. Marcus wants this to work in
every chat, so **read GitHub through his n8n workflow** whenever the n8n connector is there:

- Workflow **"Layerling · GitHub lesen (nur lesen)"**, id `3J7wrbfetyPlLkDo`, folder "Layerling (privat)". It only
  reads (GraphQL with Marcus's n8n credential "GitHub Marcus Layerling") and cannot post anything.
- Run it with the n8n MCP tool `execute_workflow`: `workflowId: "3J7wrbfetyPlLkDo"`, `executionMode: "manual"`,
  `triggerNodeName: "Anfrage"`, `inputs: { webhookData: { method: "POST", body: { ... } } }`. Then read the result with
  `get_workflow_execution` (`includeData: true`, `nodeNames: ["Ergebnis"]`). The output can be large: read it with a
  script, not in one go.
- `body.modus`:
  - `"liste"` with `anzahl` (1 to 50): discussions by latest activity, each with its last message, `marcus_beteiligt`
    and `wartet_auf_marcus` (a rule of thumb: Marcus is @-mentioned in the last message and did not write it; check
    whether it really asks him something).
  - `"diskussion"` with `nummer`: every post, comment and reply with author, date, text and `bilder` (image links).
  - `"issues"` with `anzahl`: issues and pull requests by latest activity, with state (`merged` for merged PRs).
  - `repo` is optional (default `henmedia/layerling`; only `henmedia/*` and `marcus040473/*` are allowed).
  - `"benachrichtigungen"`: Marcus's GitHub inbox (github.com/notifications) through the REST API, with `nur_ungelesen`
    (default true), `nur_beteiligt`, `seit` (a date), `anzahl` and an optional `repo`. Each entry has repo, type,
    number, title, `grund` (mention, author, comment, review_requested, ...), `ungelesen` and a link. The token needs the
    `notifications` scope; without it the result is `fehler` with GitHub's 403.
- **Sorted for Marcus by Claude:** workflow **"Layerling · GitHub einordnen (KI)"**, id `VxzCh4I17kOK1Xnq`, same folder,
  same way to run it (trigger node "Anfrage"). `body.quelle`: `"benachrichtigungen"` (default, his inbox) or
  `"diskussionen"` (the most recently active discussions he takes part in; also the fallback when the inbox cannot be
  read, with `hinweis` saying so), and `anzahl`. It fetches the thread of each entry from henmedia/layerling and lets
  Claude (n8n credential "Anthropic account") sort every entry into `antworten`, `bauen`, `pruefen`, `kenntnis` or
  `erledigt`, with `wichtig`, a German sentence `kurz`, the next step `schritt` and a `zusammenfassung`. It reads only and
  marks nothing as read. Use it to answer "what is new or open?", then check the entries that matter in the threads.
- Image links are signed and expire about **5 minutes** after the run: download them right away (for example with
  `curl` to a file, then look at the file) and run the workflow again for fresh ones. Videos cannot be viewed.
- Posting stays separate: only through the gate workflow "Layerling · bei Stefan posten (Gate)" and only after
  Marcus's OK (his status page buttons do this).
- If the n8n connector is missing in a chat: the public pages on github.com still work through a web-fetch helper
  (logged out, no "latest activity" sort, no reply dates in the list), and say in the chat that n8n was not connected.

---

## A. `slide-lid-hints`: done

With a frame above a slide-in lid, the wall it slides in through has a slot instead of being cut down. Three hints
(`lid.slideBumpHint`, `lid.handleHint.tabSlide`, `lid.handleHint.notchSlide`) still said "the cut wall". They now say
"the wall it slides in through" in all 15 languages that have them. `tests/e2e/lidPanelHinge.e2e.ts` checks the
new wording, with and without a frame.

- PR title and text: `uebergabe/pr-texte/slide-lid-hints.md`. Ready-made compare link with title and text:
  `uebergabe/pr-texte/slide-lid-hints-link.txt`. **Marcus opens this PR himself.**
- Still to do: merge `slide-lid-hints` into `marcus`. In `marcus` the hints in the Lid panel are folded, so the panel
  test there may first need to click `button.tool-hint-more[aria-expanded=false]` before it reads the hint texts.

## B. `hinge-snap`: built, checks open

Discussion https://github.com/henmedia/layerling/discussions/1520. Stefan wrote: "A hinge whose two halves snap
together over a pin is not there yet."

What is built (commit `0999cda97`, see its message for the details):
- The Hinge shape has a new style **Snap-on**. The back leaf's knuckles carry the pin, like the pin style. The front
  leaf's knuckles are open clips that snap over the pin. The clip opening is narrower than the pin by **Snap grip**
  (default 0.3 mm, 0.05 to 1.5). It has a 45° lead-in.
- Both halves print flat without supports. Separate Parts gives the two halves.
- Display mesh and exact CAD (STEP) both done. `hingeGeometry.ts`, `types/layerling.ts`, `ShapeInspector.tsx`,
  MCP field + 3× `SKILL.md`, texts in 15 languages, guide paragraph in 15 languages.
- Tests added: `tests/unit/hingeGeometry.test.ts`, `tests/e2e/hingeLeavesPanel.e2e.ts`, `tests/e2e/stepRoundTrip.e2e.ts`.
- The Lid tool's hinge was left alone on purpose. It has its own styles (outside, flush, pivot) and no choice of the
  Hinge shape's styles.

Still to do:
1. Run `npm test`, `npm run test:e2e`, `npm run guide`, `npm run i18n:status` and fix what fails.
2. Look at it in the browser (`npx next dev apps/web -p 3101`). Add Shape → Hinge → Style "Snap-on". Check it from
   several angles and in the section view, then take 2–3 pictures for the PR (into the `pr-media` branch).
3. Write the PR text: English, Stefan's template, file `uebergabe/pr-texte/hinge-snap.md`, plus a German translation for
   Marcus, `hinge-snap-de.md`.
4. Merge into `marcus`. If `ShapeInspector.tsx` conflicts, keep the `marcus` side and add the new fields by hand.

## C. `texture-regions`: work in progress

Discussion https://github.com/henmedia/layerling/discussions/1579. A user's flower keychain has one connected top face
(petals, leaves, stem). They want a closed region drawn on that face, a pattern only inside it, a second region with
another pattern, and the rest smooth. The regions must stay editable. Stefan asked Marcus to look at it. He also said
the Texture Mask stays for convex bodies only, so **do not change the mask rule**.

Design chosen: a texture layer may carry one **region**,
`SurfaceTextureRegion = { normal: [x,y,z]; points: [u,v][] }`. That is a closed outline in the face's own plane
(see `surfaceTextureRegionFrame`, `surfaceTextureRegionPoint`). The pattern goes only on surface that faces the region's
way (within 60°) and lies inside the outline, using the even-odd rule. A region takes the place of picked faces. Later
layers' regions stay smooth in earlier layers (`exceptRegions`), so where regions overlap, the later layer wins.

Done in commit `0a866ea6a` (WIP):
- `apps/web/src/lib/surfaceTexture.ts`: types, normalize, outline simplifying (max 256 points), inside test, the
  displacement limited to the region.
- `apps/web/src/lib/surfaceTextureShape.ts`: layers in order with `exceptRegions`.
- Texts in 14 languages (10 new keys each), MCP schema in `scripts/layerling-mcp-tools.mjs`, 3× `SKILL.md`.
- Started: `ShapeInspector.tsx` (region buttons), `WorkplaneViewport.tsx` (click-to-draw on the face),
  `LayerlingEditor.tsx`.

Still to do:
1. Finish the **MCP handler in `LayerlingEditor.tsx`**: an optional region polygon per layer. The helper stopped
   exactly there.
2. Finish **drawing a region in the view**: click points on the face, close the outline, store it on the layer. Also
   make it editable or removable from the inspector, and make it survive save/load and undo.
3. Guide paragraph in 15 languages, in the Surface Texture chapter.
4. Tests. `tests/unit/surfaceTextureRegions.test.ts` is a start. `tests/unit/surfaceTextureRegionsExplore.test.ts` was
   only for exploring: turn it into a real test or delete it.
5. All 5 checks, a browser check with a flat plate (two regions with two patterns, smooth rest), pictures, PR text
   (`uebergabe/pr-texte/texture-regions.md` + German).
6. Then merge into `marcus` (docked Surface Texture panel).

## D. Merging Stefan's versions into `marcus`

`marcus` is at v1.156.2. To bring it up to date:
```
git fetch upstream --tags
git checkout marcus
git merge v1.156.4
```
Conflicts in docked panels (they happened last time in `SplitPanel.tsx`, `HolePatternPanel.tsx`, `LidPanel.tsx`,
`ShapeInspector.tsx`):
- Merge each conflicted file again with the **last merged tag as the base**. This gives far fewer conflicts than git's
  own base:
  ```
  git show HEAD:<file> > /tmp/o; git show v1.156.2:<file> > /tmp/b; git show v1.156.4:<file> > /tmp/t
  git merge-file -p --diff3 -L ours -L base -L theirs /tmp/o /tmp/b /tmp/t > <file>
  ```
- Long one-line conflicts (SKILL.md, messages, tests) where both sides only add: run
  `python3 uebergabe/werkzeuge/merge3chars.py <files>`. It merges character by character and leaves real overlaps as
  conflicts.
- Then **look for doubled code**. Last time Stefan had already taken Marcus's neck-fit PR, so the same block came in
  twice: two `neckTop` declarations, a doubled import, and a sentence twice in SKILL.md. `npm run typecheck` finds some
  of these, but not all.
- New UI parts from Stefan go into the docked window by hand. Last time that was Stretch mode in Split and the hole tilt
  slider in Hole pattern.
- Commit message on `marcus` in German, like `merge: Stefans 1.156.4 – …` (see `git log marcus`).
- After pushing `marcus`, the demo is rebuilt by the workflow `layerling.yml` in **marcus040473/marcus040473.github.io**.
  Start it there with Actions → Layerling-Webseite → Run workflow (branch `main`). It also runs once a day by itself.

## E. Requests waiting for Marcus

Do not build these until Marcus says so.
- **#1594**: thread offset for the screw lid. The thread starts a set distance below the top edge, and the cap's rim
  gets that much longer. Stefan asked Marcus.
- **#1607**: Surface Texture: a "Show selected faces" button that highlights a layer's picked faces. Stefan asked Marcus.
- **#1573**: Texture Mask folded under Surface Texture, and Surface Texture/Wrap around cylinder placed lower than
  Properties/Position (this concerns Stefan's card view). Stefan asked Marcus.
  Built on branch `texture-mask-fold` in the fork; PR draft waits for Marcus' OK on the status page.
- **#1663**: shelf option in Hollow. Built on branch `shell-shelf` in the fork (commit cdc28a5e0, from Stefan's `main`
  6a5bbe318): a ledge all round the inside of the wall, only with the top as the single open side. No loose plate was
  built (open question for the author). PR draft waits for Marcus' OK on the status page. Merged into `marcus` on
  15 November 2026 (`4f0a37f3e`). The CHANGELOG entry on `shell-shelf` was moved to "Unreleased" (`636bea761`).
- **#1587**: sliding latch for boxes, print-in-place if possible, with an "OPEN" sign. Stefan asked Marcus.

## F. Stackable boxes, Gridfinity floor and dividers: what exists (checked 15 November 2026)

Marcus built these in another chat and said they are finished. Checked against `origin/marcus` at 7be830b24 and Stefan's
`main` at 1.165.2. **Do not build any of this again.**

At Stefan already (PR #1756, merged, branch `shell-stackable`):
- Hollow: a stackable box (skirt under the bottom, collar on top).

Only in Marcus's fork, no PR at Stefan yet:
- Hollow: a Gridfinity floor fitted to the grid, with dividers, for a box with the top open (Discussion #1693).
  Branch `shell-gridfinity-floor` (5 commits, `4c21aba60` to `12e0ce591`). It takes every cell that fits when the slider is
  at its end, a floor that is switched off stays off, and Apply on a hollowed body replaces the hollowing.
- Hollow: the tool opens with the settings the body was hollowed with. Cells can be set across and along; the box is made
  as large as they need.
- Hollow: stacking with a foot like Gridfinity bins, and a matching stacking lid; stacking also takes rounded corners and
  rounded top and bottom edges (`0ee0ebde2`, `fd3f2d508`). Only on `marcus` and `stack-hinge-lid`.
- Lid: a stacking top for a plug lid, hinged or not, printed upright, with a switch in the lid panel and in the MCP tool
  (`50e094d73`, `7be830b24`). Only on `marcus`.
- Lid: magnets that reach into the Gridfinity cells of the floor are reported; a body that changed after hollowing says why
  it cannot be hollowed again (`e23f832e7`).
- Surface texture: the walls of a Gridfinity socket and the ridges between sockets count as inside (`b3a44f650`); a
  textured hollow body that is resized is hollowed and textured again (`3d01e62e8`).

Checks on `marcus` at 7be830b24 (a copy checked out read-only, nothing changed on the branch):
- `npm run typecheck`: green. Unit tests: 630 files, all green.
- `npm run test:e2e`: 176 of 177 files green. One fails: `tests/e2e/printCheckPanel.e2e.ts`, "says that it only checks, and
  opens the export (Discussion #1715)". Cause: on `marcus` the Print check window is docked (`MovableToolPanel`, `ToolHint`).
  The hint now has its own "more" button, so `hint.querySelector("button")` is no longer the export button. The fix is in
  the test: pick `.print-check-export .print-check-show`. Not done yet, because another chat works on `marcus`.
- Later the same day: `marcus` got the printCheckPanel test fixed, Stefan's `main` 1.165.2 merged in, and `shell-shelf`
  merged in (`4f0a37f3e`). Typecheck, unit tests, e2e tests, `npm run guide` and `npm run i18n:status` were green.
  `docs/whatsNew-unreleased.json` on `marcus` keeps only the Gridfinity entry.

Order of the Hollow steps in `cadModifier.worker.ts` on `marcus`: shelf, then stacking, then Gridfinity floor, then
dividers. The shelf height is measured from the plain inside floor, not from the raised floor of a foot or grid.
`shellStackSolid` takes `(kernel, solid, height, wall, original, footStyle)` on `marcus`, which differs from the old
version on `shell-shelf`. Merge `shell-shelf` into `marcus`, never the other way round.

Possible PRs to Stefan, only when Marcus says so: the Gridfinity floor (`shell-gridfinity-floor`), the two newer commits
of `shell-stackable`, the stacking foot and lid, the lid stacking top.

## G. Tool insert from a photo or an SVG: built, in `marcus` (4 December 2026)

Branch `claude/youthful-ritchie-g24sk8`, Stefan's main (1.191.0, `1e5e6b4c2`) merged in. Merged into `marcus` on Marcus's
request, so it is on the demo. No PR to Stefan. **Nothing was posted at Stefan's.**

Tool insert (German "Werkzeugeinlage") is a new entry in the shape library beside Gridfinity. It opens a window that
takes a photo of tools lying on a sheet of paper, or an SVG drawing, and builds a tray with a fitted pocket for
every tool: a block for a box or drawer (free size or a set width and depth) or a filled Gridfinity bin.

- The sheet gives the scale: A3 to A6, B5, Letter, Legal, Tabloid, Half Letter, Executive or an own size. The sheet
  is found in the photo and straightened (`lib/paperPhoto.ts`); its corners can be dragged when it is not found.
- `lib/toolInsert.ts` tells the tools from the paper, grows them by the room all round and traces the pockets;
  `lib/editorToolInsert.ts` builds the group (tray, pockets as one sketch body, grip recesses as round holes);
  `components/workplane/ToolInsertPanel.tsx` is the window.
- MCP tool `layerling_create_tool_insert`, named in the three SKILL.md copies and in guide chapter 14.
- Guide: section "Tool insert" after Gridfinity in chapter 09, in every guide language. UI texts in every language;
  no native speaker has read the translations.
- Tests: `tests/unit/paperPhoto.test.ts`, `tests/unit/toolInsert.test.ts`, `tests/unit/toolInsertEditor.test.ts`,
  `tests/e2e/toolInsert.e2e.ts`.

Known limits, also said in the guide: only what lies flat on the sheet is true to scale, so a thick tool photographed
from near by comes out too large; the table must be darker than the paper; all pockets are equally deep; a Gridfinity
insert is at most 6 x 6 cells. The insert is a plain group: the window does not open again for it, a change of
clearance means making it anew.

Added 5 December 2026 on Marcus's request: a bevel on the pockets' rims (`chamfer`, 0 to 5 mm, default 0) and round
grip recesses (`gripShape` `straight` (default) or `round`: half an ellipsoid down to the pockets' floor). The kernel
(OCCT) could not chamfer or loft the traced pocket outlines reliably (invalid solids, a crash in `chamfer`), so the bevel
is its own hole body in the group ("Insert pocket bevel"), built with Manifold from the outlines grown in 0.2 mm steps
(`lib/toolInsertBevel.ts`). `toolInsertChamfer` keeps it no deeper than the pockets and never through the insert's side.
Panel, MCP parameters, texts in every language and guide bullets went with it.

The window is a card like the QR code's and the icon tag's, which stay cards in `marcus` too, so it needed no docking.
Into `marcus` it went as exactly the branch's own changes on top of `marcus` (a merge commit with both parents), not as a
plain merge: the two branches have many old merge bases between them, and a plain merge conflicts in files the tool
insert never touched.

## H. Skådis bin, round cup and pegboard: built, in `marcus` (4 December 2026)

Same branch `claude/youthful-ritchie-g24sk8`, merged into `marcus` like G. No PR to Stefan. **Nothing was posted at
Stefan's.** Marcus asked for bins like SKÅPA (skapa.build), a round holder with any diameter, and a pegboard like
Skrädda (skraedda.torminal.com), with the hooks growing with the size.

Built into Stefan's Skådis hook (`kind: "skadis"`), not as a separate generator: a new field `skadisPart`
(`hook` when unset, `bin`, `cup`, `board`) and three library entries after the hook (`skadisBin`, `skadisCup`,
`skadisBoard`, PNG icons in `shape-icons-gray`). They are live shapes: drawn bigger, a bin or cup gets another hook column
per 40 mm of width and another peg row per 40 mm of height (Stefan's `skadisLayout`), the hooks are not stretched.

- `lib/skadisGeometry.ts`: `skadisHookBoxes` (the hooks split out of Stefan's `skadisBoxes`, same body for the hook),
  the bin (front corners rounded, back flat), the cup (round or oval, on a back plate; floor 0 = open ring) and the board
  (slots 5 x 15 mm, columns 20 mm apart, every second one 20 mm higher, 40 mm apart in a column; countersunk 4 mm screw
  holes with bosses behind in the corners, where a column has no slot). Built with Manifold, drawn plain from boxes until
  it has loaded (`skadisKernel` in the viewport cache key). Depth of bin/cup = holder + hooks, of the board = board +
  bosses.
- Fields: `skadisWall`, `skadisFloor`, `skadisCornerRadius`, `skadisBoard`, `skadisScrewHoles` (types, lylProject,
  shapeDefaults, workplaneSettings, workplaneShapes equality, mcpShapeSettings, MCP tool parameters, SKILL.md x3).
- Inspector: a "Part" choice on every Skådis shape (switching starts the part in its own size), then the part's rows.
- Guide: subsection "Bin, cup and pegboard" under IKEA Skådis in chapter 09, every guide language. UI texts in every
  language; no native speaker has read the translations.
- Tests: `tests/unit/skadisGeometry.test.ts` (new describe), `tests/e2e/skadisHook.e2e.ts` (bin through the kernel),
  library count in `tests/unit/nameTag.test.ts`.

There is also a branch `skadis-generator` (another agent, 4 December) with a separate "Skådis holder" generator window.
It places a finished mesh, so its hooks stretch when the part is resized; it is not in `marcus`. Ask Marcus before doing
anything with it.

## Status page

Marcus's overview is a page on claude.ai that Copilot cannot reach. Do not try. Tell Marcus in German what you did, and
he notes it there himself.
