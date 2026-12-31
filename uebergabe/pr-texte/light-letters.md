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
- Laid out to print (housings open side up, covers on their faces) or put together to look at.

![A glowing OPEN sign put together](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/light-letters/sign.png)

![The window with a word, with strokes too narrow for the strip, and with a heart](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/light-letters/window.png)

![The parts of a BAR sign laid out to print](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/light-letters/parts.png)

![A look into a housing with rails and keyholes](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/light-letters/inside.png)

## Testing

- [x] `npm run typecheck`
- [x] `npm test`
- [x] Manually tested the affected workflow

- The whole unit test run: 24,393 tests passed, none failed. The whole end-to-end run: 6,263 passed, none failed. Main moved on several times since; after the last merge (exploded view, fit piece, shape catalogue in all languages) the tests that touch this change were run once more: about 1,900 unit tests and 491 end-to-end tests passed. `npm run guide` and `npm run i18n:status` (all languages 100 %) are green, and the English shape catalogue was built once.
- New tests: walls as thick as asked, covers that fit with their clearance and touch with nothing but their ribs, openings, holes, dots, several lines, Hebrew and Arabic order, overlapping drawings, limits, inches, the window, saving and opening, STEP with true cylinders, and the MCP settings against the window's limits.
- While building, 112 signs in all seven built-in fonts and several sizes were made with the real kernels: 1,496 bodies, all closed.
- By hand in the editor, light and dark, English and German: words in several fonts and scripts, a heart, a drawing, a turned and a scaled sign made anew, undo and redo, copy, reload, inches, print check, and STL, 3MF and STEP exports.

## New features (skip if this adds none)

- [x] New bodies are exact CAD bodies and appear in a STEP export
- [x] New functions are available over MCP (`layerling_create_light_letters` makes a sign and changes one that is there; `read_scene` names its settings; the three skill copies are the same)
- [x] English texts and the English guide updated, and the other 27 languages too

## Notes

- **Not test printed yet.** The fit follows the printer's play and the clearances the other tools use, and all bodies were checked for closed meshes and thin walls, but nobody has held a printed sign in their hands. The hint in the guide says to print one letter first.
- The sign is a plan of straight layers: every part is the outline of the letter pulled up, moved in or out by the wall. The outlines are fitted with true lines and arcs again before the CAD kernel gets them, so a round wall is a true cylinder in the STEP file.
- If the CAD kernel cannot make one part, that part becomes a closed mesh and the rest stays exact.
- New look **Glow** among the finishes, for the covers of a sign put together. Only for the view; it does not change a print or an export.
- The list of fonts and the hint about letters a font does not have moved out of the properties panel into `textFontOptions.ts`, so both windows use the same.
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
4. Choose how the cover sits, where the cable goes and how you want to hang the sign.
5. Click **Make the light letters**. All parts lie flat on the plate, ready to print: the housings in a dark colour, the covers in a light one.

It does not have to be a word. Select a heart, a sketch or a logo, or take an SVG file, and you get a glowing heart or your own symbol.

## Pictures

The window with a word, with letters that are too thin for the strip, and with a heart:

![The light letters window](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/light-letters/window.png)

The parts, laid out to print:

![The parts of a sign on the plate](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/light-letters/parts.png)

## Settings

- **Letters:** height, spacing, depth, and how thick the wall and the back are.
- **Cover:** on the wall, in the wall, or in one piece with the letter for printers with several colours. Small ribs hold it without glue.
- **LED strip:** 5, 8, 10, 12 mm or your own width, lying flat or standing at the wall. A groove or small rails can show you where it goes.
- **Cable and hanging:** a hole for the cable, openings from letter to letter, screw holes or keyholes.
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
4. Wähle, wie die Abdeckung sitzt, wo das Kabel hinausgeht und wie du die Schrift aufhängen willst.
5. Klicke auf **Leuchtbuchstaben machen**. Alle Teile liegen flach auf der Platte, fertig zum Drucken: die Gehäuse in einer dunklen Farbe, die Abdeckungen in einer hellen.

Es muss kein Wort sein. Wähle ein Herz, eine Skizze oder ein Logo aus, oder nimm eine SVG-Datei, und du bekommst ein leuchtendes Herz oder dein eigenes Zeichen.

## Bilder

Das Fenster mit einem Wort, mit Buchstaben, die für den Streifen zu dünn sind, und mit einem Herz:

![Das Fenster für Leuchtbuchstaben](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/light-letters/window.png)

Die Teile, zum Drucken hingelegt:

![Die Teile einer Schrift auf der Platte](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/light-letters/parts.png)

## Einstellungen

- **Buchstaben:** Höhe, Abstand, Tiefe und wie dick Wand und Rückwand sind.
- **Abdeckung:** auf der Wand, in der Wand oder in einem Stück mit dem Buchstaben für Drucker mit mehreren Farben. Kleine Rippen halten sie ohne Kleber.
- **LED-Streifen:** 5, 8, 10, 12 mm oder eine eigene Breite, flach liegend oder an der Wand stehend. Eine Rille oder kleine Leisten zeigen dir auf Wunsch, wo er hinkommt.
- **Kabel und Aufhängen:** ein Loch für das Kabel, Öffnungen von Buchstabe zu Buchstabe, Schraublöcher oder Schlüssellöcher.
- **Die Buchstaben verbinden:** jeder für sich, auf einer Leiste oder auf einer Platte.

Du kannst das Fenster später wieder öffnen und alles ändern.

Ein paar Tipps: Das Licht sieht schöner aus, wenn die Abdeckung nicht zu nah an den LEDs ist, und das Fenster sagt dir, wie es bei deiner Schrift ist. Drucke zuerst einen Buchstaben und probiere, ob die Abdeckung passt. Und nimm bitte nur Streifen mit Kleinspannung (5, 12 oder 24 V), nie Netzspannung in einem gedruckten Buchstaben.

## Wo du es findest

In der Formenbibliothek unter **Schrift & Schilder**, oder drücke Strg+K und tippe „Leuchtbuchstaben“.

Ich habe noch keine ganze Schrift gedruckt und bin deshalb sehr gespannt, wie eure werden. Passt die Abdeckung bei eurem Drucker gut? Was fehlt euch? Wenn ihr eine baut, zeigt uns bitte ein Bild mit eingeschaltetem Licht!

Marcus
