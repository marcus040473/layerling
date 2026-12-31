# Jigsaw puzzle (branch `jigsaw-puzzle`)

## 1. Pull request

**Title:** Jigsaw puzzle: cut a flat body or a picture into pieces with tabs that hold

**Text:**

## Summary

- A new tool **Jigsaw puzzle**, beside Flexi joints in Split & shape (search words: puzzle, jigsaw, pieces …), cuts the selected body into the pieces of a jigsaw puzzle. The body can have any outline: a plate, a heart, a name sign, an extruded sketch or SVG, a mesh. The cuts show on the body and follow every setting.
- **To set:** pieces across and down (the window says how many that makes and how large each is), the play (0.2 mm, or the printer's measured play), three shapes of tabs (round, wide, angular) and their size, how irregular the pieces are, and "Another layout": every number gives another puzzle, the same number the same one.
- **The pieces hold and go together:** every head is wider than its neck, and the cuts consist of lines and arcs that run into one another, without sharp points. Where a tab would come too close to the edge, a hole or another tab, it moves aside or is made smaller. On a body that is no rectangle, a place at the edge that would be too small for a piece of its own joins a neighbour.
- **Colours stay:** a picture painted on the plate, raised or engraved letters, groups in several colours and holes. Standing, turned and tilted bodies are cut square to their flat side.
- **The result** is one bundle and one undo step, in place (the gap lets the pieces print together) or drawn apart. On request with a number engraved under every piece, and with a tray whose floor shows where each piece goes.
- **Exact CAD bodies:** the pieces of an exact body are exact bodies too, with planes and cylinders in the STEP file; so is the tray.

![A picture puzzle in its tray, five pieces beside it](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/jigsaw-puzzle/01-picture-puzzle-in-its-tray.png)

![The Jigsaw puzzle window with the cuts shown on the plate](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/jigsaw-puzzle/02-window-with-live-preview.png)

![A heart in seven pieces and its tray with the cuts in the floor](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/jigsaw-puzzle/03-heart-with-tray.png)

![A name puzzle with raised letters, one on each piece](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/jigsaw-puzzle/04-name-puzzle.png)

## Testing

- [x] `npm run typecheck`
- [x] `npm test`
- [x] Manually tested the affected workflow

- The whole unit test run: 24,242 tests passed. Three failed that belong to the shelf connector on main (#3263); they are put right on main since, and pass here after the last merge. `npm run guide` and `npm run i18n:status` (all languages 100 %) are green.
- The whole end-to-end run was green the evening before (6,073 tests). After main was merged again, the end-to-end tests of the puzzle and its neighbours (STEP, bundles, groups, Split, paint, tools) were run once more: 1,084 tests passed.
- New tests: the shapes of the tabs, and 100 puzzles of eight kinds of outline in random sizes, counts, plays and seeds (about 1,400 more were tried while building) checked for faults (number of pieces, area of the pieces plus the gaps, the play between them, no loose part, no sliver, no two tabs running into one another), the window and its limits, and with the real kernels: holes, cavities, rounded corners, raised and engraved parts, groups, bundles, paint, turned, tilted, standing and mirrored bodies, save and open, STL, 3MF and the way back from a STEP file.
- By hand in the editor, light and dark, English and German: a plate, a heart, a plate with a painted picture, name signs with raised letters, a standing plate, a turned strip, a stretched group; undo and redo, copy and paste, ungroup, and the print check on the pieces.
- **Not test printed yet.** 0.2 mm of play is what several makers of printed puzzles found to fit; the panel starts from the printer's own play where it was measured.

## New features (skip if this adds none)

- [x] New bodies are exact CAD bodies and appear in a STEP export
- [x] New functions are available over MCP
- [x] English texts and the English guide updated (other languages welcome, not required)

`layerling_jigsaw_puzzle` over MCP, with the same settings and limits as the window. Texts and guide are in all 28 languages, with a help card on every setting.

## Notes

- A tool of its own rather than a mode of Split: whoever wants a puzzle looks for "puzzle", and Split cuts along one plane. It also stays in Simple mode, as schools may like it.
- Limits: 1 to 40 pieces each way, 400 in all, no side of a piece under 8 mm. A 15 x 10 puzzle takes 8 to 10 seconds, 400 pieces 19 seconds (Chromium on four cores, exact bodies included); from 120 pieces on the window says that it takes a while. Bodies with text in them are cut on the page and not in the worker, as in the other tools, so the window stands still for some seconds there.
- The pieces of an imported mesh stay meshes, and so do those of a body that was resized with its fillets kept. The tray becomes a mesh when it has the cuts of more than 60 pieces in its floor: that would be thousands of faces.
- Where a cut runs just beside a raised letter, a thin remainder of the letter can stay on the neighbouring piece. The preview shows it beforehand, and another layout moves the cuts; the print check names it.
- **A bug of the current main is fixed along the way, in a commit of its own** (can be taken alone): in the production build a worker threw "window is not defined" when the interface is English, so the STEP export failed and the puzzle pieces came out as meshes. The split of the sentences is behind it; the development server and the tests did not show it.
- The guide says that small pieces are nothing for children under 3, and the window says so where the pieces are that small.

---

## 2. Announcement (new discussion, category "Ideas")

**Title:** Jigsaw puzzle: cut any flat body or a picture into puzzle pieces

**Text:**

Hi everyone, hi @henmedia,

I like small gifts that nobody can buy, and a puzzle with one's own picture or a child's name is one of them. So I built a **Jigsaw puzzle** tool: you take any flat body, a plate, a heart, a name sign, and layerling cuts it into puzzle pieces that really hold together.

![A picture puzzle in its tray, five pieces beside it](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/jigsaw-puzzle/01-picture-puzzle-in-its-tray.png)

## How it works

1. **Make a flat body.** A plate 3 to 4 mm thick is a good start. If you like, put a picture on it: place a reference image over the plate and click "Paint onto bodies" on its card. Or set raised letters on it.
2. **Click Jigsaw puzzle.** Select the body (with the letters, if there are any) and click the puzzle piece in "Split & shape". White lines show at once where it will be cut.
3. **Try things out.** Change the number of pieces and the tabs, or click "Another layout" until you like the lines.
4. **Make puzzle.** The pieces lie there with a small gap between them, so you can print the whole puzzle in one go.

![The Jigsaw puzzle window with the cuts shown on the plate](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/jigsaw-puzzle/02-window-with-live-preview.png)

## What you can set

- Pieces across and down; the window tells you how large each piece gets
- The play between the pieces: 0.2 mm, or what you measured for your printer with the fit test
- Three shapes of tabs (round, wide, angular) and their size
- How irregular the pieces are: 0 is easy for small children, more makes every piece fit in one place only
- Pieces in place or drawn apart
- Numbers engraved on the back
- A tray for the puzzle, if you like with the cuts drawn into its floor

The body may have any outline, and holes. On a heart or a star some places at the edge would be too small for a piece of their own, so they are joined to the piece beside them.

## Tips

- Print a small puzzle of 2 × 2 pieces first. If the pieces are too tight, take a little more play.
- If they stick together only at the bottom, the first layer has spread: switch on the elephant foot compensation in your slicer.
- For small children: few large pieces, wide tabs, and the tray with the cuts in its floor.
- **Please keep small pieces away from children under 3**, they could swallow them. What fits through the cardboard tube of a toilet roll is too small for them.

## Where to find it

In "Split & shape", next to Flexi joints, or type "puzzle" into the command search. I'm sending it to Stefan as a pull request. It's a suggestion, so Stefan, if you'd rather have it somewhere else or differently, just say so.

I haven't printed one yet, so I'm curious: what would you cut into a puzzle? If you print one, please show it here and tell me which play fitted on your printer. That would help me a lot!

---

## 3. Vorstellung auf Deutsch

**Titel:** Puzzle: jeden flachen Körper oder ein Bild in Puzzleteile schneiden

**Text:**

Hallo zusammen, hallo @henmedia,

ich mag kleine Geschenke, die man nirgends kaufen kann, und ein Puzzle mit dem eigenen Bild oder dem Namen eines Kindes gehört dazu. Deshalb habe ich ein Werkzeug **Puzzle** gebaut: Du nimmst einen beliebigen flachen Körper, eine Platte, ein Herz, ein Namensschild, und layerling schneidet ihn in Puzzleteile, die wirklich zusammenhalten.

![Ein Bilderpuzzle in seinem Rahmen, fünf Teile liegen daneben](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/jigsaw-puzzle/01-picture-puzzle-in-its-tray.png)

## So geht es

1. **Einen flachen Körper machen.** Eine 3 bis 4 mm dicke Platte ist ein guter Anfang. Wenn du magst, kommt ein Bild darauf: Lege ein Referenzbild über die Platte und klicke auf seiner Karte auf „Auf Körper malen“. Oder setze erhabene Buchstaben darauf.
2. **Auf Puzzle klicken.** Wähle den Körper aus (mit den Buchstaben, wenn es welche gibt) und klicke auf das Puzzleteil bei „Teilen & Formen“. Weiße Linien zeigen sofort, wo geschnitten wird.
3. **Ausprobieren.** Ändere die Zahl der Teile und die Zapfen, oder klicke auf „Neues Schnittmuster“, bis dir die Linien gefallen.
4. **Puzzle machen.** Die Teile liegen mit einem kleinen Spalt nebeneinander, so kannst du das ganze Puzzle auf einmal drucken.

![Das Puzzle-Fenster mit den Schnittlinien auf der Platte](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/jigsaw-puzzle/02-window-with-live-preview.png)

## Was du einstellen kannst

- Teile nebeneinander und untereinander; das Fenster sagt dir, wie groß jedes Teil wird
- Das Spiel zwischen den Teilen: 0,2 mm, oder was du mit dem Passungstest für deinen Drucker gemessen hast
- Drei Formen für die Zapfen (rund, breit, eckig) und ihre Größe
- Wie unregelmäßig die Teile sind: 0 ist leicht für kleine Kinder, mit mehr passt jedes Teil nur an eine Stelle
- Die Teile an ihrem Platz oder auseinandergezogen
- Nummern auf der Rückseite
- Ein Rahmen für das Puzzle, auf Wunsch mit den Schnitten im Boden

Der Körper darf jeden Umriss haben, auch Löcher. Bei einem Herz oder einem Stern wären manche Stellen am Rand zu klein für ein eigenes Teil, sie gehören dann zum Teil daneben.

## Tipps

- Drucke zuerst ein kleines Puzzle aus 2 × 2 Teilen. Sitzen die Teile zu fest, nimm etwas mehr Spiel.
- Kleben sie nur unten zusammen, ist die erste Schicht breitgelaufen: Schalte im Slicer den Ausgleich für den Elefantenfuß ein.
- Für kleine Kinder: wenige große Teile, breite Zapfen und der Rahmen mit den Schnitten im Boden.
- **Kleine Teile gehören bitte nicht in die Hände von Kindern unter 3 Jahren**, sie könnten sie verschlucken. Was durch die Papprolle vom Toilettenpapier passt, ist zu klein für sie.

## Wo du es findest

Bei „Teilen & Formen“, neben den Flexi-Gelenken, oder gib „Puzzle“ in die Befehlssuche ein. Ich schicke es Stefan als Vorschlag. Stefan, wenn du es lieber woanders oder anders haben möchtest, sag es einfach.

Gedruckt habe ich noch keins, deshalb bin ich neugierig: Was würdest du in ein Puzzle schneiden? Wenn du eins druckst, zeig es bitte hier und schreib dazu, welches Spiel bei deinem Drucker gepasst hat. Das würde mir sehr helfen!
