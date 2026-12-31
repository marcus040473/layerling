# Thread inserts in a row and in a circle, and a drilling jig (Discussion #3241)

Branch: `thread-insert-rows` (in the fork). Nothing is posted yet. `<PR-LINK>` is filled in once the pull request is open.

---

## 1. Pull request

**Title:** Thread insert and Magnet pocket: several holes at once in a row, a circle or along the edge; new Drilling jig (Discussion #3241)

**Text:**

## Summary

- Discussion #3241 asks for three things: inserts around a ring, along a rounded box or in a line; the same on another side of the part; and a jig to drill the same holes in wood or aluminium. All three are in here.
- **Arrangement** in the Thread insert window, and the same in Magnet pocket. One spot stays what it starts with. **In a row** (spread evenly between the edges or a set distance, any direction), **In a circle** (round the spot, the middle of the face or its round edge; on a ring one click finds the middle and suggests the circle through the middle of its wall), **Along the edge** (for a box or lid with round corners), the four corners as before, and on a cylinder or tube **Round the wall** or along it.
- **The same on another side:** straight behind on the opposite side, or on any other faces you click, at the same distances from the chosen corner.
- Every spot is measured the way a single one is and shown before anything is made, green or red, with a number and the reason. One red spot stops them all, or is left out with a tick. Holes that would meet inside the part are found too. All of it is one undo step.
- **Drilling jig**, a new tool beside Thread insert: a printed plate that guides the drill. It takes the spots laid out in the Thread insert window, new ones, or the round holes a face already has (thread inserts, a hole pattern, holes set by hand, an imported part). The part itself is not cut.
  - The drill follows the screw: hole for the screw to go through, core hole for a thread cut into metal, thread insert or wood screw; M2 to M8, #4-40 to 5/16-18, or any drill of your own.
  - It finds its place by stops over one or two edges, a pin in a round opening, a rim round a disc, or engraved middle lines. On a round wall it becomes a saddle, or a sleeve where the holes go round the pipe.
  - It looks at the whole part, not only at the clicked face: stops reach below a chamfer or a rounded edge, the plate goes round a boss or the neck of a flange, stays clear of an upright and fits into a tray. Where nothing fits, the window says so.
  - **Mirrored** makes it for the side the printed part is screwed against, where its holes lie the other way round.
  - Guide holes for DIN 179 steel bushings, engraved size, two screw holes, all optional. The jig shows on the part while you set it and is laid beside it the way it prints without supports.

![Six thread inserts in a flange: one click on the flange finds the middle and suggests the diameter](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/thread-insert-rows/01-circle-on-a-flange.png)
![Three in a line, and the same three on another side](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/thread-insert-rows/02-three-in-a-row-on-two-sides.png)
![The drilling jig shown on the part while it is set up](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/thread-insert-rows/03-drilling-jig-setup.png)
![Jigs for a board, a flange and a pipe, as they print](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/thread-insert-rows/04-jigs-as-they-print.png)

## Testing

- [x] `npm run typecheck`
- [x] `npm test` (3,539 files, 24,466 tests passed, 1,197 skipped)
- [x] `npm run test:e2e` (whole run before the last merge of main: 734 files, 6,290 tests passed, 178 skipped; after it the 18 files this touches, 131 tests), `npm run guide`, `npm run i18n:status`
- [x] Manually tested the affected workflow in Chromium: rows, circles and edges on boxes, rounded boxes, rings, pipes and turned and mirrored parts, both windows and the jig, light and dark, English and German, millimetres and inches, undo, copy and paste, ungroup, print check
- New tests: `spotPattern`, `spotPatternMcp`, `spotPanels`, `drillJig` and `drillJigBody` (unit; the last lays the jig on chamfered, stepped and round parts and checks that the two share no room), `drillJig` (e2e: closed bodies, and after a trip through STEP every hole is a true cylinder on its spot)

## New features (skip if this adds none)

- [x] New bodies are exact CAD bodies and appear in a STEP export
- [x] New functions are available over MCP: `spots` on `layerling_thread_insert` and `layerling_magnet_pocket`, and `layerling_drilling_jig`; the three `SKILL.md` copies are updated
- [x] English texts and the English guide updated; the other 27 languages too

## Notes

- Not test printed yet. The room for the drill starts at 0.1 mm per side and can be changed; the guide says to try the drill in the first print.
- The tick "One in each of the four corners" is now an entry of the Arrangement list. The corners themselves work as before.
- The jig is an ordinary group of boxes, cylinders and text, so it needs no new shape kind, and ungrouped every part of it can be changed.
- The line along the edge is the one the Hole pattern's ring uses; its code moved into a function of its own, the ring's holes stay where they were.
- With several magnet pockets the part that meets the face gets none, as with the four corners so far.
- On the inside of a bore neither the holes nor the jig are offered, as for a single hole so far.
- Without the geometry kernel, or on an imported mesh that is not closed, the jig goes by the outline of the clicked face alone.
- In the view the ring of a spot behind the part is now drawn faint, so a hole on the far side is not taken for one in front.

---

## 2. Announcement: answer in Discussion #3241

Hi there,

thank you for this idea, and for writing it down so clearly. I liked it right away, so I built it, all three parts.

What you can do now, matched to your list:

- **Three in a line:** open Thread insert, click the face and choose "In a row". Three are set right away, spread evenly. You can also type the distance.
- **On the other side of the shape:** choose "Opposite side", or "Other faces" and click them. They get the same holes at the same distances. No copying needed.
- **Around a ring:** choose "In a circle" and click anywhere on the ring. The program finds the middle and the right diameter by itself.
- **Around a rounded box:** choose "Along the edge". The holes follow the round corners.
- **A jig for wood or aluminium:** there is a new tool, "Drilling jig". It makes a plate with guide holes for your drill, from the same spots or from holes the part already has. It has stops that lie against the edge of your piece, and it tells you which drill fits which screw. If you drill from the side the printed part will sit on, there is a tick to mirror it.

You see every hole before it is made, green if it fits and red if there is not enough material.

![Three in a line, and the same three on another side](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/thread-insert-rows/02-three-in-a-row-on-two-sides.png)
![The drilling jig shown on the part while it is set up](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/thread-insert-rows/03-drilling-jig-setup.png)

The Magnet pocket tool got the same rows and circles.

It is proposed to Stefan here: <PR-LINK>. If he likes it, it will come with one of the next versions. I have not printed a jig yet, so if you try one, please tell me how the drill fits.

Greetings, Marcus

---

## 3. Die Antwort auf Deutsch

Hallo,

danke für die Idee und dafür, dass du sie so klar beschrieben hast. Sie hat mir gleich gefallen, also habe ich sie gebaut, alle drei Teile.

Das geht jetzt, passend zu deiner Liste:

- **Drei in einer Reihe:** Gewindeeinsatz öffnen, die Fläche anklicken und „In einer Reihe“ wählen. Es sind gleich drei, gleichmäßig verteilt. Du kannst auch den Abstand eintippen.
- **Auf der anderen Seite:** „Gegenüber“ wählen, oder „Andere Flächen“ und sie anklicken. Sie bekommen dieselben Löcher mit denselben Abständen. Kopieren ist nicht nötig.
- **Rund um einen Ring:** „Im Kreis“ wählen und irgendwo auf den Ring klicken. Das Programm findet die Mitte und den passenden Durchmesser von selbst.
- **Rund um eine Dose mit runden Ecken:** „Am Rand entlang“ wählen. Die Löcher folgen den runden Ecken.
- **Eine Schablone für Holz oder Aluminium:** Es gibt ein neues Werkzeug, die „Bohrschablone“. Sie macht eine Platte mit Führungslöchern für deinen Bohrer, aus denselben Stellen oder aus Löchern, die das Teil schon hat. Sie hat Anschläge, die an der Kante deines Werkstücks anliegen, und sagt dir, welcher Bohrer zu welcher Schraube passt. Bohrst du von der Seite, auf der das gedruckte Teil später sitzt, gibt es einen Haken zum Spiegeln.

Du siehst jedes Loch, bevor es gemacht wird: grün, wenn es passt, rot, wenn das Material nicht reicht.

![Drei in einer Reihe und dieselben drei auf einer anderen Seite](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/thread-insert-rows/02-three-in-a-row-on-two-sides.png)
![Die Bohrschablone am Teil, während sie eingestellt wird](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/thread-insert-rows/03-drilling-jig-setup.png)

Das Werkzeug Magnet-Tasche kann die gleichen Reihen und Kreise.

Es ist hier Stefan vorgeschlagen: <PR-LINK>. Wenn es ihm gefällt, kommt es mit einer der nächsten Versionen. Eine Schablone gedruckt habe ich noch nicht. Wenn du eine ausprobierst, sag mir bitte, wie der Bohrer sitzt.

Viele Grüße, Marcus
