# export-colours-loose-hole

## 1. Pull request

**Title:** 3MF and OBJ: a hole that is not grouped leaves the parts' colours and the paint where they were

**Branch:** `export-colours-loose-hole`

---

## Summary

- **The bug:** a group in its parts' colours with a hole cut in it already, and a second hole standing in it that is not grouped. The view is right, the exported 3MF was not: long triangles in the wrong colour beside the hole, on the front as well. The export cuts the loose hole out of the body, and the kernel lays new triangles over the coloured faces, as long as the flat side they lie in. Each of them got the one colour found at its middle.
- **The fix, at the cause:** a body that goes into the file in several colours goes through that cut with a run of its own for each colour, as a split already does it (`pieceOfPaintedBody.ts`). The kernel lays no triangle across the border of two runs, and each new face says itself which colour it came from. Nothing is guessed from the middle of a triangle any more.
- **The walls of the hole** have the colour of the part behind them, divided where one part ends and the next begins, as PR #3242 does it for a grouped hole. A painted body has its own colour there. A hole that only touches a painted face leaves it its paint (a hole is a thousandth of a millimetre wider than typed and took that much off the face, paint and all).
- **The same cause on other ways, fixed with it:**
  - a body of another colour standing in such a group or in a painted body (the pocket it cuts did the same as the hole),
  - a painted body, one with a picture painted on, a two-coloured group merged into one body, two groups with one hole through both, turned, mirrored and stretched ones, 3MF and OBJ,
  - a group **without any hole** whose parts lie flush in each other, for example a sign with a star let in flush: joining the parts, the kernel kept the plate's top and the star was gone from the file. The first part in the Objects list has the ground two parts share, as in the view.
- The new code is in `colorsThroughCuts.ts`. The export window, "One file per plate" and the bridge's `export_mesh` all make their file with the same function, so all of them have it.

![The exported 3MF read back, before and after: a front of boards in two colours with a loose round window and a loose slot](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/export-colours-loose-hole/01-loose-window-before-after.png)

![The exported 3MF read back, before and after: star, heart and dot let in flush with a plate](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/export-colours-loose-hole/02-flush-inlays-before-after.png)

## Testing

- [x] `npm run typecheck`
- [x] `npm test`
- [x] `npm run test:e2e`, `npm run guide`, `npm run i18n:status`
- [x] Manually tested the affected workflow: in the running editor a front of eleven boards and a sill, grouped with a door in the parts' colours, with a loose slot and a loose round window: 3MF, OBJ and STL exported without a failed cut, the 3MF with its three colours, the print check finds no open mesh
- New: `tests/unit/exportColoursLooseHole.test.ts` with `tests/unit/helpers/fileColours.ts`. The helper reads the exported file back from its bytes, takes points all over its surface and compares the colour of each with the one the view's own objects show there; on the wall of a loose hole with the part behind it. It also checks that what a slicer reads from `paint_color` is the triangle's colour, that the bodies are closed and that the volume is that of the STL. All of the comparisons fail without the change.
- Beyond the tests, several hundred random designs (cut and plain groups, groups in groups, painted parts, one to three loose holes, turned and mirrored) went through the same comparison.

## Notes

- No new texts and no new setting.
- STL files and files of bodies in one colour are byte for byte what they were (compared on 40 designs, before and after). A 3MF or OBJ of a body in several colours that is cut has a few more triangles than before, those along the borders.
- Time, before and after: a cut group of 105,000 triangles with a hole 3.2 s and 3.0 s, a painted mesh of 126,000 triangles 1.6 s and 1.2 s (the colours come out of the cut and are not looked for again), 200 flush inlays in a plate 0.7 s and 2.6 s (they were missing from the file before), a relief of 97,000 triangles on a plate with 81 loose holes 2.8 s and 4.4 s, with 150 tiles of other colours in it and 25 holes 2.0 s and 5.1 s.
- Where the kernel does not take a body with its colours, it is cut without them as before.
- A plain group with painted parts that lie in each other could lose up to 1.6 % of its volume in the coloured file when the paint was cut in (not in the STL). Found by the comparison with the STL and fixed (`cutMeshAlongPaint`).
- Not part of this: the **view** can lose flush inlays. Two round ones in one plate, grouped in their own colours, are already gone from the plate's top there, because one triangle of the top is divided along 256 lines at most (`PART_COLOR_LINE_LIMIT` in `partColorFaces.ts`). A plain group has them in the file now all the same; a group with a hole in it goes into the file as the view shows it, so there they are still missing.
- Not part of this: the **STL** of a tilted group whose parts touch can lose some of its volume to a loose hole (a floor of twelve tiles: in 13 of 120 turns and tilts, up to 4.5 %), as it did before. The coloured file of the same group is right now.
- A part that is itself a plain group of crossing bodies: the place where they cross counted as outside, in the export and in the view of a cut group. It is told by which way a ray passes the faces now (`startsInside` in `partColorCover.ts`).
- A bundle inside a group in its parts' colours follows the order of the plain group in the file.
- Not test printed. Checked in the files themselves, not in every slicer.

---

## 2. Announcement: comment in the thread of PR #2758 (French)

Bonjour @Tournesol01, encore merci pour ton signalement ! En regardant de près les couleurs qui débordaient, j'ai trouvé un deuxième défaut, cette fois dans le fichier exporté : quand un trou qui n'est pas groupé traversait un objet de plusieurs couleurs, l'écran montrait les bonnes couleurs, mais le fichier 3MF en avait de fausses à côté du trou. C'est corrigé aussi, et je viens de le proposer à Stefan : <PR-LINK>

![Le fichier 3MF exporté, avant et après](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/export-colours-loose-hole/01-loose-window-before-after.png)

### English translation

Hello @Tournesol01, thanks again for your report! While looking closely at the colours that ran over, I found a second fault, this time in the exported file: when a hole that is not grouped went through an object of several colours, the screen showed the right colours, but the 3MF file had wrong ones beside the hole. That is fixed too now, and I have just proposed it to Stefan: <PR-LINK>

---

## 3. Deutsche Übersetzung der Ankündigung

Hallo @Tournesol01, nochmals danke für deine Meldung! Als ich mir die ineinanderlaufenden Farben genau angesehen habe, ist mir ein zweiter Fehler aufgefallen, diesmal in der exportierten Datei: Ging ein nicht gruppiertes Loch durch ein Objekt mit mehreren Farben, zeigte der Bildschirm die richtigen Farben, die 3MF-Datei hatte neben dem Loch aber falsche. Auch das ist jetzt behoben, und ich habe es Stefan gerade vorgeschlagen: <PR-LINK>
