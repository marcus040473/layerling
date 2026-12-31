# Painting, part 2: smooth colour borders and mirrored painting

Branch `paint-smooth-and-mirror` in this fork. Three texts: the pull request, the answer in Discussion #3232 in English,
and the same answer in German.

---

## 1. Pull request

**Title:** Paint: smooth the borders between the colours, and mirrored painting (Discussion #3232)

## Summary

- The second step of the wish list in Discussion #3232. It builds on the first step (the fill shows its area before the click, a colour picked off a body, one colour replaced everywhere; #3257), which is in main already.
- **Smooth borders** is a new tool in the Paint panel that paints nothing. Where the borders between the colours run in steps or waves (paint that follows the triangles of a mesh, a 3MF painted in a slicer, a line drawn with a shaky hand, a picture with large pixels), they become smooth lines. The body's surface is not touched: the new lines are laid into the mesh, the faces between the old course and the new one change colour, and the corners the mesh no longer needs are taken out again.
  - **Even out steps up to** (0.1 to 50 mm, 2 mm to begin with): steps and waves up to about this long go, longer shapes stay.
  - **Keep corners and edges from** (5° to 180°, 45° to begin with): a corner of a border that turns by this much stays sharp (a square, a star), and a border along an edge of the body that sharp stays on it.
  - A small spot or a thin line keeps its size, and where three colours meet they still meet, with no gap and no face in two colours.
  - Under the brush (only the borders it goes over, fading out at its rim) or **Smooth all borders** at once. Lines in the view show the new borders before anything is laid.
  - A border that is smooth is left alone: a stretch takes a new course only where that course is shorter than the old one by a hundredth at least, so the lines in the view go away once the borders are smooth, and another pass does not move them again.
  - Each smoothing is a stroke of its own (`mode: "smooth"`), like "Fill gaps": one step for Undo, saved with the body, stretched with it when it is resized, and part of every export. One pass adds at most as many triangles as the body has (40,000 at least); the status bar says when it stopped there.
- **Mirror** (Left–right, Top–bottom, Front–back, one or several at once) lays every stroke across the middle of the body too: fill, circle, brush, height band, lasso, the eraser and the brush that smooths. See-through planes show where the mirror stands, and a second ball shows where the brush paints on the other side. The mirror is the body's own, so it turns with a turned body. On a body that is not the same on both sides a fill, a circle or a brush line lands on the nearest surface that faces the mirrored way (within 0.05 mm plus 3 % of the body's diagonal, and 60°); where there is none, nothing is painted there. A lasso is mirrored as its view is and paints what is seen inside its mirrored outline; a band runs at the mirrored height. A stroke and its mirror images are one step for Undo. Mirrored strokes are ordinary strokes, so nothing new is stored for them.
- **MCP:** `layerling_paint` takes `mode: "smooth"` with `strength`, `angle` and an optional `path` with its `diameter`, and `mirror: ["x", "y", "z"]` on a stroke; the result says `mirrored` and `smoothLimited`. Described in the tool and in the three skill copies.
- Texts and help cards in all 28 languages, and paragraphs in the guide in all 28 languages (`03-shapes.md`, `19-features.md`, `14-ai-with-mcp.md`).

![A patch painted on the triangles of a mesh of 408,000 triangles, before and after Smooth borders](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/paint-smooth-and-mirror/01-smooth-border-before-after.png)

![Mirror left–right: eyes, ears and paws painted on one side, the plane through the middle and the second ball on the other arm](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/paint-smooth-and-mirror/02-mirror-painting.png)

![The Paint panel with Smooth borders: the lines show where the borders would run, the star keeps its corners](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/paint-smooth-and-mirror/03-smooth-borders-panel.png)

![A picture of 32 by 32 pixels painted onto a plate, before and after smoothing with 10 mm](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/paint-smooth-and-mirror/04-picture-on-plate-before-after.png)

![A name in raised letters: a shaky wave and a stripe across the letters smoothed, the four dots from the mirror](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/paint-smooth-and-mirror/05-name-plate-before-after.png)

## Testing

- [x] `npm run typecheck`
- [x] `npm test` (3,549 files, 24,574 tests passed, 1 expected fail, 1,197 skipped, none failed)
- [x] `npm run test:e2e` (738 files, 6,333 tests passed, 178 skipped, none failed), `npm run guide` (560 pages), `npm run i18n:status` (all 28 languages complete)
- [x] Manually tested the affected workflow, in the built editor with Chromium:
  - a figure of 408,000 triangles (a bear put together from balls, not a closed mesh, so paint follows its triangles): a patch smoothed, eyes, ears and paws painted with the mirror; Smooth all borders took about 2 s there;
  - a plate with a disc and a five-pointed star drawn round with a shaky hand: the disc becomes round, the star keeps its points and its inner corners;
  - a picture of 32 by 32 pixels painted onto a plate with "Paint onto bodies", smoothed with 10 mm;
  - a name in raised letters on a plate: a shaky wave on the plate and a stripe across the letters smoothed, dots in the four corners from the mirror; the print check finds no open mesh and nothing floating;
  - brush smoothing by hand, mirror with one and two axes, Undo taking a stroke with all its mirror images back in one step, a body resized one way, a hole cut into a smoothed body (group), 3MF export, German, the dark theme.
- New tests:
  - `tests/unit/paintSmooth.test.ts` (17): the smoothing itself on meshes made in the test: steps become a straight line, fine steps go at any strength, a second pass leaves a smooth border alone (flat and on a ball), a jagged disc stays a disc of its size, corners of a square kept or rounded, deep saw teeth, long waves left, small spot and thin line, three colours meeting, a closed ball in four colours, a border on an edge of the body, the brush, corners taken out again, the limit of new triangles, the preview lines, what it refuses.
  - `tests/unit/paintSmoothStroke.test.ts` (14): the stroke with the real kernel: ranges and their ends, the path, laid on paint before it and under paint after it, nothing to do, a circle on whole triangles, a star with sharp points, the count of strokes that stopped at the limit, resized evenly and one way alone, a body built anew after that, turned and mirrored bodies and the exported mesh, a colour replaced, the preview, a mesh only cut for a group.
  - `tests/unit/paintMirror.test.ts` (11): every stroke kind mirrored, combinations of axes, turned, mirrored and scaled bodies, a body that is not the same on both sides, a lasso on a ramp.
  - `tests/unit/paintSmoothMirrorEditor.test.ts` (13): through the real editor: `layerling_paint` with `mode: "smooth"` and `mirror` (ranges exactly at both ends, every refusal), the panel, the view's handlers, Undo and Redo.
  - `tests/e2e/paintPanel.e2e.ts` (5 new): the tool and its sliders, a colour of one's own after it, inches, the mirror, German.
  - `tests/e2e/paintSmoothExport.e2e.ts` (5): a ball painted on its triangles in a slicer, smoothed, written as 3MF and read again; Split by colour; a picture painted onto a plate; a hole cut into a smoothed body; an exact body in a STEP file.
  - `tests/perf/paint-smooth.perf.ts`: the times below.

## New features (skip if this adds none)

- [ ] New bodies are exact CAD bodies and appear in a STEP export: no new bodies. A painted and smoothed exact body still goes into a STEP file as the one solid it is (tested).
- [x] New functions are available over MCP
- [x] English texts and the English guide updated (other languages welcome, not required): all 28 languages

## Notes

- Times of the smoothing itself (`npm run perf`, a ball painted on whole triangles in four colours): 81,920 triangles in 0.11 s, 327,680 in 0.22 s, 1.3 million in 0.76 s; the lines of the preview take 0.05 to 0.13 s. The triangles grow by 1 to 6 %. A slicer-painted ball of 5,040 triangles (1.75 mm long) smoothed with 4 mm has some 5,470 afterwards, its border 124 mm where it was 180 mm along the triangles, the painted area the same within 2 %.
- The length counts a wave from one crest to the next. Paint in steps along triangles is a zigzag two triangles long, so for triangles of 1.75 mm the length to set is about 4 mm; at 2 mm each pass makes those steps flatter without taking them out. A stronger setting for the same number took such steps out at once but cost a small star its inner corners, so it stayed as it is.
- A picture with large pixels needs a length above its longest step. The heart in the picture has pixels of 2 mm and steps up to 8 mm long: at 5 mm it is still wavy, at 10 mm it is clean.
- The mirror stays switched on while the editor is open, as the other paint settings do; the pressed buttons and the planes in the view show it.
- A group with a smoothed part is divided along the borders of the part's own painted mesh (`cutAlongFacePaint`), since the smooth lines are no stroke's cut.
- A stroke that smooths, taken over to a body built anew (a fillet, a hollow, a group built again: `rebasePaintStrokes`), carries what leads back to the frame it was made in (`metric`, nine numbers), so its borders stay as smooth on a body that was resized one way.
- A stretch of a border whose new line cannot be laid into the mesh is left as it was, without a message of its own; the rest is smoothed.
- A corner of the mesh with more than 4,096 faces round it is left out of the tidy-up after a smoothing; I could not build a case that reaches it, so that guard has no test.
- The skill text stays under its limit of 26,000 characters (25,981 now): the sentence added for `layerling_paint` is paid for by shorter lines on units and axes and on features from the editor's own shapes, with no fact taken out.
- Not in this step, from the same list: growing or shrinking a painted area by a distance, a preview for "Fill gaps", locking a colour.
- Not test printed yet.

---

## 2. Answer in Discussion #3232 (English)

@Romeo26222 the next piece of your list is ready: jagged colour borders can be smoothed now, and painting can be mirrored.

**Smooth borders** is a new tool in the Paint panel. Paint that follows the triangles of a model, or a line drawn with a shaky hand, gets a clean border. The surface of the model stays exactly as it is. You can go over one border with the brush or smooth all of them at once, and lines on the model show the new borders before you decide. Corners that are meant, like on a square or a star, stay sharp.

![A patch painted on a figure, before and after smoothing its border](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/paint-smooth-and-mirror/01-smooth-border-before-after.png)

**Mirror** paints the other side of the model along with every stroke: left–right, top–bottom or front–back, also several at once. Two eyes, two ears or four paws are painted in one go. A see-through plane shows where the mirror stands.

![Eyes, ears and paws painted once, mirrored to the other side](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/paint-smooth-and-mirror/02-mirror-painting.png)

So this is where your list stands:

- Done with the first step: the area a fill will cover lights up before you click, and Ctrl with the mouse wheel changes how far it reaches while you look. A colour can be picked from the model, and one colour replaced everywhere.
- Done with this step: smoothing jagged and pixelated borders, independent of the model's triangles, with sharp corners kept; and mirrored painting across X, Y and Z.
- Was there before: the fill stops at sharp edges with an angle you set, "Fill gaps" removes stray specks, the brush follows curved surfaces and a pen's pressure, the magnetic lasso finds edges, Split has "By colour", and a 3MF keeps the paint for Bambu Studio, OrcaSlicer and PrusaSlicer.
- Not yet: growing or shrinking a painted area by millimetres, a preview for the clean-up, and locking a colour. I have noted them, but I can't promise a date.

I have proposed it to Stefan here: <PR-LINK>. As soon as he has taken it in, you can try it. I'd love to hear how it works on your figurines!

---

## 3. Antwort in Diskussion #3232 (Deutsch, Übersetzung)

@Romeo26222 das nächste Stück deiner Liste ist fertig: Zackige Farbränder lassen sich jetzt glätten, und man kann gespiegelt malen.

**Ränder glätten** ist ein neues Werkzeug im Fenster „Bemalen“. Farbe, die den Dreiecken eines Modells folgt, oder eine mit zittriger Hand gezogene Linie bekommt einen sauberen Rand. Die Oberfläche des Modells bleibt genau, wie sie ist. Du kannst mit dem Pinsel über einen einzelnen Rand fahren oder alle auf einmal glätten, und Linien auf dem Modell zeigen die neuen Ränder, bevor du dich entscheidest. Ecken, die so gewollt sind, wie bei einem Quadrat oder einem Stern, bleiben spitz.

![Ein aufgemalter Fleck auf einer Figur, vor und nach dem Glätten seines Rands](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/paint-smooth-and-mirror/01-smooth-border-before-after.png)

**Spiegeln** bemalt mit jedem Strich auch die andere Seite des Modells: links–rechts, oben–unten oder vorn–hinten, auch mehrere zugleich. Zwei Augen, zwei Ohren oder vier Pfoten sind so in einem Zug gemalt. Eine durchsichtige Fläche zeigt, wo der Spiegel steht.

![Augen, Ohren und Pfoten einmal gemalt und auf die andere Seite gespiegelt](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/paint-smooth-and-mirror/02-mirror-painting.png)

So steht es jetzt um deine Liste:

- Mit dem ersten Schritt erledigt: Die Fläche, die ein Füllen bedeckt, leuchtet auf, bevor du klickst, und Strg mit dem Mausrad ändert, wie weit es reicht, während du hinsiehst. Eine Farbe lässt sich vom Modell aufnehmen und eine Farbe überall ersetzen.
- Mit diesem Schritt erledigt: zackige und pixelige Ränder glätten, unabhängig von den Dreiecken des Modells, wobei spitze Ecken bleiben; und gespiegeltes Malen über X, Y und Z.
- Gab es schon: Das Füllen hält an scharfen Kanten an, mit einem Winkel, den du einstellst; „Lücken füllen“ entfernt Farbsprenkel; der Pinsel folgt gewölbten Flächen und dem Druck eines Stifts; das Magnet-Lasso findet Kanten; Teilen kann „Nach Farben“; und eine 3MF behält die Bemalung für Bambu Studio, OrcaSlicer und PrusaSlicer.
- Noch nicht: eine bemalte Fläche um Millimeter wachsen oder schrumpfen lassen, eine Vorschau für das Aufräumen und das Sperren einer Farbe. Ich habe es mir notiert, kann aber keinen Termin versprechen.

Ich habe es Stefan hier vorgeschlagen: <PR-LINK>. Sobald er es übernommen hat, kannst du es ausprobieren. Ich bin gespannt, wie es bei deinen Figuren klappt!
