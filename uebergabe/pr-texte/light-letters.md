# Light letters

## 1. Pull request

**Title:** Light letters: the parts of a glowing sign from a text, a body or an SVG

**Branch:** `light-letters`

---

## Summary

- New in the shape library under "Lettering & signs": **Light letters**. Type a word, and layerling makes the parts of a glowing sign: for every letter a housing with room for an LED strip, and a light cover for its front. Exact CAD bodies in one bundle that keeps its settings.
- Any font works, one's own included, with several lines, letters with dots and islands. Hebrew and Arabic lines start at their right. Instead of a text you can take the outline of a body seen from above (a heart, a sketch, an imported logo) or an SVG file.
- The window shows the sign lit while you set it up: the dots are the LEDs, the openings let the cable through, and strokes too narrow for the strip turn red. A note names these letters and says from which letter height on the strip fits. It also says how long the strip is and how many LEDs per metre look even at that depth. Wide shapes such as a heart get the strip in several rows.
- The cover lies on the wall, sits in it, or is one piece with it for printers with several colours. Its clearance starts from the printer's measured play, and small ribs hold it without glue.
- Holes for the cable, openings from letter to letter, screw holes or keyholes, a groove or low rails for the strip, and on request a bar or a plate that joins the letters.
- **You decide where the holes go:** drag the blue dots in the picture to where the cable and the holes to hang it by should be, with the mouse or the arrow keys. A cable dragged onto a wall comes out through that wall. More holes can be added, and one click leaves all to the sign again.
- **A stand for the sign:** one for each letter, one for each that lock side by side with dovetails, or one for the whole word. It is hollow and open below. The letters are pushed in from behind on a dovetail, the cable runs down through the foot of the letter and out by a notch in the lower edge, and the stand can be screwed down. A second picture shows it from above; the screws and the way out can be dragged there too.
- Laid out to print (housings open side up, covers on their faces) or put together to look at.

![A glowing OPEN sign put together](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/light-letters/sign.png)

![The window with a word, with strokes too narrow for the strip, and with a heart](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/light-letters/window.png)

![The parts of a BAR sign laid out to print](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/light-letters/parts.png)

![A look into a housing with rails and keyholes](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/light-letters/inside.png)

![A BAR sign on its stands, and the stands from below](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/light-letters/stand.png)

![The window with the dots to drag and the stand from above](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/light-letters/places.png)

## Testing

- [x] `npm run typecheck`
- [x] `npm test`
- [x] Manually tested the affected workflow

- The whole unit test run: 24,830 tests passed, none failed. The whole end-to-end run: 6,356 passed, none failed. The unit run was on the merge with main at 24deee946b, the end-to-end run on the state before it. main moved on during the runs; on the last merge (d3d8232a65) typecheck and the tests around the light letters and around what came in ran again: 1,596 unit and 126 end-to-end tests, all passed. `npm run guide` and `npm run i18n:status` (all languages 100 %) are green.
- New tests: walls as thick as asked, covers that fit with their clearance and touch with nothing but their ribs, openings, holes, dots, several lines, Hebrew and Arabic order, overlapping drawings, limits, inches, the window, saving and opening, STEP with true cylinders, and the MCP settings against the window's limits.
- The stands are tested with the real kernels: the letters slide in from behind with play, come to rest in front and cannot be lifted out; a wire gets from the letter through the foot into the hollow stand; joined stands hold together; and there is always a wall beside every slot.
- A general check with the real 3D kernel cuts every two parts of a sign with each other and looks for loose pieces and thin walls beside the slots: 2,088 signs, texts and drawings of several pieces on every stand, base and cover, at the smallest, narrowest and largest settings. What is left is rounding (0.07 mm³ at a clearance of 0). A smaller version of it is a unit test now.
- While building, 112 signs in all seven built-in fonts and several sizes were made with the real kernels: 1,496 bodies, all closed.
- By hand in the editor, light and dark, English and German: words in several fonts and scripts, a heart, a drawing, a turned and a scaled sign made anew, undo and redo, copy, reload, inches, print check, and STL, 3MF and STEP exports.

## New features (skip if this adds none)

- [x] New bodies are exact CAD bodies and appear in a STEP export
- [x] New functions are available over MCP (`layerling_create_light_letters` makes a sign and changes one that is there; `read_scene` names its settings; the three skill copies are the same)
- [x] English texts and the English guide updated, and the other 27 languages too

## Notes

- **Not test printed yet.** The fit follows the printer's play and the clearances the other tools use, and all bodies were checked for closed meshes and thin walls, but nobody has held a printed sign in their hands. That goes for the dovetails of the stand too. The hint in the guide says to print one letter first.
- The sign is a plan of straight layers: every part is the outline of the letter pulled up, moved in or out by the wall. The outlines are fitted with true lines and arcs again before the CAD kernel gets them, so a round wall is a true cylinder in the STEP file.
- If the CAD kernel cannot make one part, that part becomes a closed mesh and the rest stays exact.
- New look **Glow** among the finishes, for the covers of a sign put together. Only for the view; it does not change a print or an export.
- The list of fonts and the hint about letters a font does not have moved out of the properties panel into `textFontOptions.ts`, so both windows use the same.
- Where a letter finds no room for a foot of its own - it hangs over the others, or stands too close to the next one - it gets none; the window and the MCP answer name it. Letters whose feet stand between one another share one socket. Only the bottom line of a text has a stand; a plate behind the letters holds the lines above.
- Letters that touch, as in joined scripts, become one housing. Letters a font does not have are drawn as "?", as in a text; the window and the MCP answer name them.
- A sign that was made larger with the handles goes back to the size of its settings when it is made anew, as a tool insert does.
- A long text takes time: 60 letters with their covers were ready in about half a minute here. The button counts the parts.
- The rule for even light (the cover at least as far from the LEDs as they are from each other) is a rule of thumb from makers' guides, not a calculation of the light.
- `CHANGELOG.md` and the "what's new" cards are left to you.

## 2. Announcement (new discussion, category "Ideas")

**Title:** Light letters: a glowing sign from any word, with room for the LED strip

---

Hi everyone, hi @henmedia,

I have always liked those glowing letters in shop windows, and I wanted to make some myself. So I built a tool for it: you type a word, and layerling makes all the parts of a glowing sign for you. Every letter becomes a housing with room for an LED strip, and a light cover that goes on the front.

![A glowing OPEN sign](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/light-letters/sign.png)

## How it works

1. Choose **Light letters** in the shape library and type your word: OPEN for the café, the name of your shop, or your child's name for the wall over the bed.
2. Pick a font. Your own fonts work too.
3. Look at the picture: it shows your sign lit. The dots are the LEDs. If a stroke turns red, the strip does not fit there, and a note tells you how high the letters have to be.
4. Choose how the cover sits. Then drag the blue dots to where the cable should come out and where you want the holes for hanging.
5. Should it stand on a shelf? Give it a stand: one per letter, or one for the whole word.
6. Click **Make the light letters**. All parts lie flat on the plate, ready to print: the housings in a dark colour, the covers in a light one.

It does not have to be a word. Select a heart, a sketch or a logo, or take an SVG file, and you get a glowing heart or your own symbol.

## Pictures

The window with a word, with letters that are too thin for the strip, and with a heart:

![The light letters window](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/light-letters/window.png)

The parts, laid out to print:

![The parts of a sign on the plate](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/light-letters/parts.png)

The same idea on stands, and what they look like from below:

![A sign on its stands, and the stands from below](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/light-letters/stand.png)

## Settings

- **Letters:** height, spacing, depth, and how thick the wall and the back are.
- **Cover:** on the wall, in the wall, or in one piece with the letter for printers with several colours. Small ribs hold it without glue.
- **LED strip:** 5, 8, 10, 12 mm or your own width, lying flat or standing at the wall. A groove or small rails can show you where it goes.
- **Cable and hanging:** a hole for the cable, openings from letter to letter, screw holes or keyholes, each where you want it.
- **Stand:** one per letter, several that lock together with a dovetail, or one for the whole word. It is hollow, the cable runs down inside and out at the bottom, and you can screw it down.
- **Joining the letters:** each on its own, on a bar, or on a plate.

You can open the window again later and change everything.

A few tips: the light looks nicer when the cover is not too close to the LEDs, and the window tells you how it is for your sign. Print one letter first and try whether the cover fits. And please use only low-voltage strips (5, 12 or 24 V), never mains voltage in a printed letter.

## Where to find it

In the shape library under **Lettering & signs**, or press Ctrl+K and type "light letters".

I have not printed a whole sign yet, so I am very curious how yours turn out. Does the cover fit well on your printer? What is missing? If you build one, please show us a picture with the lights on!

Marcus

## 3. Deutsche Übersetzung der Ankündigung

**Titel:** Leuchtbuchstaben: eine Leuchtschrift aus jedem Wort, mit Platz für den LED-Streifen

---

Hallo zusammen, hallo @henmedia,

ich mag diese leuchtenden Buchstaben in Schaufenstern schon immer, und ich wollte gern selbst welche machen. Also habe ich ein Werkzeug dafür gebaut: Du tippst ein Wort ein, und layerling macht dir alle Teile einer Leuchtschrift. Jeder Buchstabe wird ein Gehäuse mit Platz für einen LED-Streifen und eine helle Abdeckung, die vorne daraufkommt.

![Eine leuchtende OPEN-Schrift](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/light-letters/sign.png)

## So geht es

1. Wähle **Leuchtbuchstaben** in der Formenbibliothek und tippe dein Wort ein: OPEN für das Café, den Namen deines Ladens oder den Namen deines Kindes für die Wand über dem Bett.
2. Such eine Schriftart aus. Deine eigenen Schriftarten gehen auch.
3. Schau dir das Bild an: Es zeigt deine Schrift beleuchtet. Die Punkte sind die LEDs. Wird ein Strich rot, passt der Streifen dort nicht hinein, und ein Hinweis sagt dir, wie hoch die Buchstaben sein müssen.
4. Wähle, wie die Abdeckung sitzt. Dann zieh die blauen Punkte dorthin, wo das Kabel herauskommen soll und wo du die Löcher zum Aufhängen haben willst.
5. Soll sie auf einem Regal stehen? Gib ihr einen Sockel: einen je Buchstabe oder einen für das ganze Wort.
6. Klicke auf **Leuchtbuchstaben machen**. Alle Teile liegen flach auf der Platte, fertig zum Drucken: die Gehäuse in einer dunklen Farbe, die Abdeckungen in einer hellen.

Es muss kein Wort sein. Wähle ein Herz, eine Skizze oder ein Logo aus, oder nimm eine SVG-Datei, und du bekommst ein leuchtendes Herz oder dein eigenes Zeichen.

## Bilder

Das Fenster mit einem Wort, mit Buchstaben, die für den Streifen zu dünn sind, und mit einem Herz:

![Das Fenster für Leuchtbuchstaben](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/light-letters/window.png)

Die Teile, zum Drucken hingelegt:

![Die Teile einer Schrift auf der Platte](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/light-letters/parts.png)

Das Ganze auf Sockeln, und wie die von unten aussehen:

![Eine Schrift auf ihren Sockeln, und die Sockel von unten](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/light-letters/stand.png)

## Einstellungen

- **Buchstaben:** Höhe, Abstand, Tiefe und wie dick Wand und Rückwand sind.
- **Abdeckung:** auf der Wand, in der Wand oder in einem Stück mit dem Buchstaben für Drucker mit mehreren Farben. Kleine Rippen halten sie ohne Kleber.
- **LED-Streifen:** 5, 8, 10, 12 mm oder eine eigene Breite, flach liegend oder an der Wand stehend. Eine Rille oder kleine Leisten zeigen dir auf Wunsch, wo er hinkommt.
- **Kabel und Aufhängen:** ein Loch für das Kabel, Öffnungen von Buchstabe zu Buchstabe, Schraublöcher oder Schlüssellöcher, jedes dort, wo du es haben willst.
- **Sockel:** einer je Buchstabe, mehrere, die mit einem Schwalbenschwanz ineinandergreifen, oder einer für das ganze Wort. Er ist hohl, das Kabel läuft innen nach unten und unten hinaus, und du kannst ihn festschrauben.
- **Die Buchstaben verbinden:** jeder für sich, auf einer Leiste oder auf einer Platte.

Du kannst das Fenster später wieder öffnen und alles ändern.

Ein paar Tipps: Das Licht sieht schöner aus, wenn die Abdeckung nicht zu nah an den LEDs ist, und das Fenster sagt dir, wie es bei deiner Schrift ist. Drucke zuerst einen Buchstaben und probiere, ob die Abdeckung passt. Und nimm bitte nur Streifen mit Kleinspannung (5, 12 oder 24 V), nie Netzspannung in einem gedruckten Buchstaben.

## Wo du es findest

In der Formenbibliothek unter **Schrift & Schilder**, oder drücke Strg+K und tippe „Leuchtbuchstaben“.

Ich habe noch keine ganze Schrift gedruckt und bin deshalb sehr gespannt, wie eure werden. Passt die Abdeckung bei eurem Drucker gut? Was fehlt euch? Wenn ihr eine baut, zeigt uns bitte ein Bild mit eingeschaltetem Licht!

Marcus


## 4. Reply to the review of the pull request (English, to be posted by the coordinator)

Thank you for the thorough review, and for fixing the six smaller things yourself. All eight points were right. They are fixed now, and each has a new test. Those for all points but 7 were also run on the old code and fail there; point 7 was checked by hand in the editor over MCP instead:

1. **"whole" on a narrow sign:** the ends of the stand only looked at the letters. They now reach past every slot, with a full wall beside it.
2. **"linked" with a clearance of 0 or 0.05:** the dovetail between two sockets always keeps at least 0.1 mm of room now, whatever play the covers have.
3. **Feet that stand between one another:** such letters share one socket now. The check also showed that a foot could run straight through a letter below or beside it. A foot now keeps clear of all other letters. A piece that finds no way down gets no foot, and the window says so.
4. **Keyholes on a plate or contour:** the whole keyhole counts now, with its slot. A place where it does not fit moves to the nearest one where it does.
5. **Cable places:** the cable only goes out through a wall where it meets no other letter. Dropped on a mounting hole, it goes beside the hole.
6. **Places on the stand:** they stay when the letters are joined on a bar or a plate. If the text gets shorter, only the places of the letters that are gone are dropped.
7. **A standing sign made from a body:** it now stands on the ground of that body, in the window and over MCP.
8. **Cover "in":** a letter without room for light gets no recess and no cover.

Your advice to cut neighbouring parts with each other was a very good one. The check now runs over texts and drawings on every stand, base and cover, at the smallest and narrowest settings, and a smaller version of it is part of the unit tests.

## 5. Comment for discussion 3276 (English, to be posted by the coordinator)

A little addition to the light letters: the sign can stand now.

![A sign on its stands, and the stands from below](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/light-letters/stand.png)

- **A stand** for every letter, several that lock together with a dovetail, or one for the whole word. It is hollow, the cable runs down inside and out at the bottom, and you can screw it down.
- **You decide where the holes go:** drag the blue dots in the picture to where the cable should come out and where the sign should hang.

![The window with the dots to drag](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/light-letters/places.png)

It has not been test printed yet, so please try one letter with its stand first.
