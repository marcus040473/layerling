# Tyres and rims: two shapes that fit each other (Discussion #2875)

Branch: `tyres-and-rims` (in the fork), head `ed12003d4e`, merged with upstream main `622dc40262` (six merges of main on the way). Posted on 1 January 2027: https://github.com/henmedia/layerling/pull/3302 and the answer https://github.com/henmedia/layerling/discussions/2875#discussioncomment-20966999

---

## 1. Pull request

**Title:** New shapes: Tyre and Rim that fit each other, from a real tyre size and a model scale (Discussion #2875)

**Text:**

## Summary

- A user asked for a tyre generator that makes any tyre shape with any tread, and the same for rims (Discussion #2875). This adds two shapes under Mechanics, **Tyre** and **Rim**. They share their size settings and so fit each other: the tyre's bore is the rim's seat plus the play, its beads lie between the rim's edges. "Add matching rim" on a tyre (and "Add matching tyre" on a rim) lays the other part in place in one undo step, also when the part is turned, mirrored, stands or is stretched. A play below zero lets the two overlap for one grouped piece.
- **Sizes:** in millimetres, or from the size written on a real tyre and a model scale: `205/55 R16`, `P205/55R16 91V`, `335/80 R20`, `300/680 R18`, `31x10.5 R15`, `1300x530-533`, `7.50-16`, `16.9 R34` (the last two have no height in them, a usual one is taken and the panel says so). Scales from 1:1 and 1:5 to 1:160, or any other. Scales at which the wheel would fall under the smallest size that is built (6 mm across) are not offered, and the AI bridge refuses them with the largest scale that works. When the size or the scale changes, the details (tread depth, groove, letters, hub, bolts ...) grow and shrink with the wheel, and the writing on the sidewall follows the size as long as it is the size.
- **Seven ready wheels**, tyre and rim each: car, off-road, tractor, military truck, balloon tyre, RC buggy (hollow, 12 mm hexagon) and racing slick. No maker's name anywhere; the writing on a preset tyre is its size.
- **Tyre:** cross-section from a flat car tyre to a round balloon tyre (tread width, roundness of tread, shoulder and sidewall), solid or hollow with a wall thickness. Eight treads: road, ribs, slick, all-terrain blocks, mud and military blocks over the shoulder, blocks in a V, tractor lugs, knobs, with repeats, depth, groove width, rows, slant, reach over the shoulder and a flip for the wheel of the other side. Sidewall: raised rings, a ring of ribs, raised writing of one's own set round the tyre.
- **Rim:** spokes (number, width, taper, twist, split like a Y) or a disc with round holes or slots, dish depth, hub forward or back, one or two edges, a ring on the front edge with bolts (beadlock ring, a truck rim's locking ring), hub, centre hole, bolt circle as bolt heads or holes, hub cap, and a seat for a round, D-shaped, square or hexagon axle with its own play.
- **Printing:** the rim's edges and the tyre's beads slope at 45°. A switch (on by default) slopes the underside of every tread block at 45° and cuts the blocks off level with the sidewall, so the tread needs no supports and the tyre rests on its sidewall; rings and writing stay off the inner sidewall unless asked for. Under the settings the panel says how the part prints and when it needs supports. What cannot be built as asked is said at its row, and the folded group of that row opens: a rim too large, a wall too thick for a hollow, a sidewall with no room for all its rings and writing, bolts that would stand in a window, an axle or centre hole too large for the hub. What stands on the sidewall keeps clear of the rim's edge: a ring that would reach into it goes to the next place with room.
- **Exact bodies:** the rim always (planes, cylinders, cones, a sphere for the cap). The tyre up to 600 tread blocks and 16 letters; beyond that it stays a fine mesh, and the panel and the AI bridge say so. Both go through STEP and back.
- Everything else a shape has: panel with folded groups and help texts, reset arrows that go back to the part's own preset at its own scale, undo, `.lyl`, copy and paste, resize, groups and holes, STL/3MF/STEP, shape icon, search words, MCP (`kind` tyre and rim, 58 settings with limits and defaults, `wheelCompanion` on `create_shape` to get both in one step, `wheelNotes` in `read_scene` for what was built differently), the three skill copies, the shape catalogue's two lines, texts and guide in all 28 languages.

![A truck wheel 335/80 R20 at 1:16: tyre with blocks over the shoulder on a red rim with ten bolts](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/tyres-and-rims/01-truck-wheel.png)

![The seven ready wheels: tractor, off-road, RC buggy, racing slick, car, balloon tyre, military truck](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/tyres-and-rims/02-seven-ready-wheels.png)

![A tyre, its rim, and the two together](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/tyres-and-rims/03-tyre-rim-and-both.png)

![The editor with an off-road tyre on its rim and the tread settings in the panel](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/tyres-and-rims/04-editor-with-tread-settings.png)

![Two balloon tyres with blocks in a V and writing of one's own on truck rims](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/tyres-and-rims/05-balloon-tyres.png)

## Testing

- [x] `npm run typecheck`
- [x] `npm test` (the whole run on the head: 3,582 files, 25,002 tests passed, 1,190 skipped; one test from main, the 200 random sequences of audit-gp51-15, went over its 20 s limit on this loaded machine and passes when its file is run alone)
- [x] `npm run test:e2e` (the whole run on the head, in four shards: 746 files, 6,407 tests passed, 178 skipped); `npm run guide` (560 pages), `npm run i18n:status` (27 languages at 100 %)
- [x] Manually tested the affected workflow in the real editor (production build, Chromium): all seven presets from several sides; a tyre with its rim in one step, undo and redo as one step, copy and paste, a new scale and undo, group and ungroup, a rim as a hole in a block, STL (closed: 35,056 triangles, no open edge) and 3MF, STEP of a truck tyre with its rim (2 bodies, 24 s, 28 MB) and of a car tyre at 1:43 (12 s, 19 MB), save as `.lyl` and open again (same shapes and settings), the editor's print check on every preset (no open mesh; overhangs and thin letters reported as expected), the panel in light, dark and German, a scale too small refused with its reason.
- New tests, each seen to fail without its change: `tests/unit/modelWheel.test.ts` (55: designations, limits, presets, cross-sections, closed one-piece meshes that fill their box, the sloped tread, the fit of every preset's tyre on its rim with and without play, the smallest and the largest wheel, hollow walls, rims at the limits of their settings, what follows a new size or scale, the largest scale, panel and AI changes, `.lyl`, the MCP schema against the code's limits), `tests/unit/tyreTextWorker.test.ts` (a tyre with writing is worked out where the fonts are), `tests/e2e/cadTyreRim.e2e.ts` (12, real OCCT kernel: one valid solid for every preset's rim and for tyres of every kind, face kinds, small scales and the smallest size, a wide tyre, rims and a tyre at the limits of their settings, turned, mirrored and stretched, STEP and back), `tests/e2e/tyreRimPanel.e2e.ts` (10: rows, presets, sizes, scales, warnings and their groups, reset arrows, the button, German, inches).
- A run of random settings, every one within its limits, the tyre and its rim with the same sizes and the rim laid into the tyre (the way the glowing letters were checked), repeated with fresh starting values after every fix. The last round, on the final code: 468 pairs and 1,158 single rims. Every rim is closed, in one piece and as high as its box, and no tyre shares room with its rim except where the panel says that the rim is too large for the tyre. What the runs found is fixed, with a test each: a rim in two pieces (split spokes without windows, windows of wide twisted spokes, a few large holes, a centre hole or a seat under a high cap), bolt heads far outside a rim with a steep cone or cut away inside a seat, sidewall rings that reached into the rim's edge, tyre and rim running through each other without play, a tyre that stood above the floor of its box, and a mud tread whose blocks crossed themselves and fell to crumbs. Left in that last round, and so before these fixes too: one tyre 1.5 mm lower than its box (a ribbed ring over a sharp corner of the sidewall) and two tyres with one loose crumb or block of at most 0.22 mm³ (the finest all-terrain treads).
- Besides the tests: the exact body of every preset's tyre at 18 scales from 1:5 to 1:100 (126 builds) is one valid solid within 0.3 % of its mesh's volume (run before the fixes of the random settings; what the ready wheels are built from is the same at every one of 18 scales since).
- Not test printed yet.

## New features

- [x] New bodies are exact CAD bodies and appear in a STEP export (the tyre up to 600 blocks and 16 letters, a fine mesh beyond)
- [x] New functions are available over MCP
- [x] English texts and the English guide updated, and the other 27 languages

## Notes

- **Not built: a tread of one's own from a sketch.** The eight patterns have enough settings for the tyres asked about; a drawn tread needs a way to say how a flat drawing repeats and bends over the shoulder, which is a feature of its own.
- **Not test printed.** The fit (play 0.15 mm, 45° on beads and edges) and the print tips come from the geometry and the editor's print check, not from a print. The sizes of real tyres are worked out from the designation by the usual rule (width, height as a share of it, rim in inches); rim widths and edge heights are plausible shares of those, not taken from a standard.
- A tyre with round sidewalls rests on a narrow ring and its lower sidewall hangs over; the panel says so and asks for supports. A rim prints without supports only front down with a flat face (dish 0, hub neither forward nor back, no bolt heads, cap or ring); the panel says which it is. A rib tread's lower side slopes at 45° to the tyre's surface, which over the shoulder can still hang over.
- An exact tyre is slow and large: 4 to 20 s in the kernel and 10 to 40 MB of STEP for the presets, because every block keeps its own faces (merging them left the kernel an invalid body). Where a tyre has blocks, ribs or writing its round outline is drawn in straight pieces no more than 0.02 mm off, so those faces are cones; a smooth tyre keeps true tori. A tread far deeper than any preset's on a tight shoulder was only checked as a mesh.
- A hollow tyre's wall is either as thick as asked or the tyre stays solid and says so: on the RC buggy that is from a wall of about 5.5 mm, where moving the outline in no longer leaves a true wall.
- Sizes typed by hand follow a new scale by the scales' ratio and are rounded to a hundredth, so there and back can differ by 0.01 mm. A wheel that follows its designation or its preset comes back exactly.
- Tyre and rim have no saved default ("save as default"): what a new one starts with is its preset, and the reset arrows go back to it.
- The mesh of a preset tyre is rebuilt in about 0.3 to 0.45 s after a change (measured in the real editor while other work ran on the machine).
- The texts in the 27 other languages were translated with care for the words each language's car and RC people use, but not read by native speakers.
- Across, a tyre's box is the circle over the tops of its blocks, which is the diameter asked for. The mesh can be narrower than that where a groove lies on the axis the box is measured on, where the tread has only a few blocks, and where a block that is narrower than the tread is deep ends in a ridge under its print slope. Along the axle the box is exact, but for a ribbed ring over a sharp corner of the sidewall, which can end up to 1.5 mm short of it.
- On a tyre with the finest all-terrain tread (blocks of a few tenths of a millimetre) a single block or a crumb can stand loose (2 of 468 random tyres, at most 0.22 mm³).
- No Gemini review took place (not available in this session). Instead two reviewers that had not seen the work went through the diff with the review checklist, one before and one after the fixes of the first, and the run of random settings above. What they found is fixed with a test each, or listed above. Left as it is: the bead slopes have 1.41 times the play (the play is measured across and along the axle), and a reset arrow is missing for rows a preset does not show.
- No pictures added to the guide.

---

## 2. Announcement: answer in Discussion #2875, to @thomas-lub

Hi @thomas-lub,

thank you for the idea and for the pictures, they helped me a lot. And sorry that it took a while.

I have built it: there are two new shapes now, **Tyre** and **Rim**, and they fit each other. You type the size that is written on a real tyre, for example `335/80 R20`, pick the scale of your model (1:16, 1:35 ...), and Layerling works out the millimetres. One click on a tyre gives you the matching rim, and the other way round.

![A truck wheel 335/80 R20 at 1:16: tyre with blocks over the shoulder on a red rim with ten bolts](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/tyres-and-rims/01-truck-wheel.png)

What you can make with it:

- tyres from a flat car tyre to a round balloon tyre, solid or hollow
- eight treads: road, ribs, slick, all-terrain blocks, big blocks over the shoulder like on the truck tyre in your picture, blocks in a V, tractor lugs and knobs, each with its own number, depth and groove width, and flipped for the wheel on the other side
- rings, a ribbed ring and your own raised text on the sidewall
- rims with spokes or as a disc with holes, deep or flat, with a ring of bolts on the edge, a hub with bolt heads or holes, a hub cap, and a hole for a round, D-shaped, square or hexagon axle (12 mm hexagon for RC cars)
- seven ready wheels to start from: car, off-road, tractor, truck, balloon tyre, RC buggy and racing slick

![The seven ready wheels](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/tyres-and-rims/02-seven-ready-wheels.png)

What is not there: you cannot draw a tread pattern of your own as a sketch yet, the eight patterns with their settings have to do for now. And I have not test printed the wheels yet, so I would be glad to hear how they come out for you.

I have proposed it to Stefan here: https://github.com/henmedia/layerling/pull/3302. Once he has taken it in, you can try it.

One question: which vehicle are the wheels for? Then I can check that the size and the tread you need come out well.

Best regards
Marcus

---

## 3. Die Antwort auf Deutsch

Hallo @thomas-lub,

danke für die Idee und für die Bilder, die haben mir sehr geholfen. Und entschuldige, dass es etwas gedauert hat.

Ich habe es gebaut: Es gibt jetzt zwei neue Formen, **Reifen** und **Felge**, und die beiden passen zueinander. Du tippst die Größe ein, die auf einem echten Reifen steht, zum Beispiel `335/80 R20`, wählst den Maßstab deines Modells (1:16, 1:35 ...), und Layerling rechnet die Millimeter aus. Ein Klick am Reifen gibt dir die passende Felge, und umgekehrt.

![Ein Lkw-Rad 335/80 R20 im Maßstab 1:16: Reifen mit Stollen über die Schulter auf einer roten Felge mit zehn Schrauben](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/tyres-and-rims/01-truck-wheel.png)

Was du damit machen kannst:

- Reifen vom flachen Autoreifen bis zum runden Ballonreifen, massiv oder hohl
- acht Profile: Straße, Rillen, Slick, Geländeblöcke, grobe Stollen über die Schulter wie beim Lkw-Reifen auf deinem Bild, Blöcke in V-Form, Traktorstollen und Noppen, jeweils mit eigener Anzahl, Tiefe und Rillenbreite, und gespiegelt für das Rad auf der anderen Seite
- Ringe, ein Rippenring und eigene erhabene Schrift auf der Seitenwand
- Felgen mit Speichen oder als Scheibe mit Löchern, tief oder flach, mit einem Schraubenring am Rand, einer Nabe mit Schraubenköpfen oder Löchern, einer Nabenkappe und einem Loch für eine runde, D-förmige, vierkantige oder sechskantige Achse (12-mm-Sechskant für RC-Autos)
- sieben fertige Räder als Start: Auto, Geländewagen, Traktor, Lkw, Ballonreifen, RC-Buggy und Rennslick

![Die sieben fertigen Räder](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/tyres-and-rims/02-seven-ready-wheels.png)

Was es noch nicht gibt: Ein eigenes Profil als Skizze zeichnen geht noch nicht, vorerst müssen die acht Profile mit ihren Einstellungen reichen. Und ich habe die Räder noch nicht zur Probe gedruckt. Ich würde mich deshalb freuen zu hören, wie sie bei dir aus dem Drucker kommen.

Ich habe es Stefan hier vorgeschlagen: https://github.com/henmedia/layerling/pull/3302. Sobald er es übernommen hat, kannst du es ausprobieren.

Eine Frage: Für welches Fahrzeug sind die Räder gedacht? Dann kann ich prüfen, ob die Größe und das Profil, die du brauchst, gut herauskommen.

Viele Grüße
Marcus
