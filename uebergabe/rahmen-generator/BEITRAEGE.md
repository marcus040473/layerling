# Beiträge: Rahmen-Generator (Anfrage an Stefan, Facebook)

Bilder: `bilder/de/` und `bilder/en/` (je 5 Bilder, 2048 × 1152), für Facebook auch im Zip
`Facebook-Bilder-Rahmen-Generator.zip`. Bilder für GitHub sind unten schon fest verlinkt.

Die Seite ist online: https://marcus040473.github.io/rahmen-generator/ (Stand 5.12.: mit Aufsteller, konischem
Schwalbenschwanz und Keil-Riegeln). Die Bilder zeigen den Stand davor; der Aufsteller ist darauf noch nicht zu sehen.

Reihenfolge: zuerst Stefan fragen (1), dann Facebook (2). Den Einbau in Layerling baue ich erst nach Stefans Antwort.

---

## 1. GitHub – English (neue Diskussion bei Stefan, Kategorie „Ideas“)

**Titel:** Picture frame generator: frames for any printer, split into pieces that fit the bed. Would you like it in Layerling?

Hi Stefan,

I'd like to ask you something before I build anything in Layerling itself: would you like a **picture frame generator** in Layerling?

I built it first as a small page of its own, so it's easy to try: https://marcus040473.github.io/rahmen-generator/ (only in German for now, sorry). You enter the size of the picture, pick a profile, an edge and a surface, choose your printer, and you get finished plates as 3MF or STL. If the frame is bigger than the bed, it's split into pieces that fit, lying diagonally where that saves pieces.

![Frames made with the generator](https://raw.githubusercontent.com/marcus040473/layerling_msto/0d6aa4e7ccc8e384b1502bee75ea031065486afe/uebergabe/rahmen-generator/bilder/en/1-titel.jpg)

What it does today:
- **Shapes:** rectangle, rounded corners, arch, oval.
- **Nine profiles** (flat, sloped, rising, cove, round, ogee, steps, beading, groove) with width, height and relief depth, and five outer edges (plain, waves, scallops, pearls, zigzag).
- **Surfaces:** wood grain, ribs, knurling, hammered, cells, honeycomb, waves, dots, or your own greyscale picture as relief, and lettering raised or engraved on the frame.
- **The rabbet** follows glass or acrylic, the picture, a mat and the backing. Backing and mat are printed too (the mat in a second colour in the 3MF), tiled if needed.
- **Pieces for any bed:** 50 × 70 cm on a 180 mm bed gives 12 pieces. They're joined with a sliding dovetail, slightly tapered so it presses tight as you push it in, with adjustable height and play, or with 1.75 mm filament as pins. Every piece carries its number on the back.
- **On the back:** slide-in clips with a small wedge press the backing in, keyholes to hang it, and two stand feet or a stand: a holder on the backing and a leg that plugs into it, with the angle you choose (8–30°). The backing is then printed upside down with the holder on top, the leg lies flat.
- **Files:** one 3MF per plate, everything in one 3MF, or STL, with assembly instructions. Filament and print time are estimated.

![A big frame split into pieces that fit](https://raw.githubusercontent.com/marcus040473/layerling_msto/0d6aa4e7ccc8e384b1502bee75ea031065486afe/uebergabe/rahmen-generator/bilder/en/2-grosser-rahmen.jpg)
![Plates laid out](https://raw.githubusercontent.com/marcus040473/layerling_msto/0d6aa4e7ccc8e384b1502bee75ea031065486afe/uebergabe/rahmen-generator/bilder/en/3-druckplatten.jpg)
![Dovetail joint and the back](https://raw.githubusercontent.com/marcus040473/layerling_msto/0d6aa4e7ccc8e384b1502bee75ea031065486afe/uebergabe/rahmen-generator/bilder/en/4-verbindung.jpg)

How I would bring it into Layerling, if you like the idea:
- A new shape **Picture frame** in the shape library, set up in the properties like the vase, with its core in its own module next to `lib/vase/`. It would use Layerling's Manifold, its printer presets and its build plates instead of the page's own.
- Texts in all languages, a chapter in the guide, an MCP tool and tests, as usual.
- In two or three PRs so it stays easy to review: first the frame itself (shapes, profiles, edges, surfaces), then splitting it for the bed with the joints, clips, backing and mat, then the plates and the instructions.

Two questions: would you rather have it as a shape in the library or as a window of its own, like a generator? And is there anything you'd leave out or do differently?

The page is my own work from scratch, under AGPL-3.0 like Layerling. I took no files, sizes or names from other frame generators. Only the printer list comes from Layerling.

Cheers,
Marcus

---

## 1. GitHub – Deutsch (Übersetzung zum Nachlesen)

**Titel:** Bilderrahmen-Generator: Rahmen für jeden Drucker, in Teile zerlegt, die aufs Bett passen. Hättest du ihn gern in Layerling?

Hallo Stefan,

ich möchte dich etwas fragen, bevor ich in Layerling selbst etwas baue: Hättest du gern einen **Bilderrahmen-Generator** in Layerling?

Ich habe ihn erst als kleine eigene Seite gebaut, damit man ihn leicht ausprobieren kann: https://marcus040473.github.io/rahmen-generator/ (vorerst nur auf Deutsch, sorry). Man gibt die Größe des Bildes ein, wählt Profil, Kante und Oberfläche, sucht seinen Drucker aus und bekommt fertige Druckplatten als 3MF oder STL. Ist der Rahmen größer als das Bett, wird er in Teile zerlegt, die passen, schräg gelegt, wo das Teile spart.

[Bild 1]

Was er heute kann:
- **Formen:** Rechteck, abgerundete Ecken, Rundbogen, Oval.
- **Neun Profile** (flach, schräg, ansteigend, Hohlkehle, Wulst, Karnies, Stufen, Perlstab, Rinne) mit Breite, Höhe und Relieftiefe, dazu fünf Außenkanten (glatt, Wellen, Bögen, Perlen, Zacken).
- **Oberflächen:** Holzmaserung, Riefen, Rändel, Hammerschlag, Zellen, Waben, Wellen, Punkte oder ein eigenes Graustufenbild als Relief, dazu Schrift erhaben oder vertieft auf dem Rahmen.
- **Der Falz** richtet sich nach Glas oder Acrylglas, Bild, Passepartout und Rückwand. Rückwand und Passepartout werden mitgedruckt (das Passepartout in zweiter Farbe im 3MF), bei Bedarf gekachelt.
- **Teile für jedes Bett:** 50 × 70 cm auf einem 180-mm-Bett ergibt 12 Teile. Sie werden mit einem Schwalbenschwanz verbunden, leicht konisch, damit er beim Eindrücken fest anpresst, mit einstellbarer Höhe und einstellbarem Spiel, oder mit 1,75-mm-Filament als Stiften. Jedes Teil trägt hinten seine Nummer.
- **Hinten:** Schieberiegel mit kleinem Keil drücken die Rückwand an, Schlüssellöcher zum Aufhängen, dazu zwei Standfüße oder ein Aufsteller: ein Halter auf der Rückwand und eine Stütze zum Einstecken, mit wählbarer Neigung (8–30°). Die Rückwand wird dann umgedreht gedruckt, mit dem Halter nach oben, die Stütze liegt flach.
- **Dateien:** ein 3MF je Platte, alles in einem 3MF oder STL, mit Aufbauanleitung. Filament und Druckzeit werden geschätzt.

[Bild 2, 3, 4]

So würde ich ihn in Layerling einbauen, wenn dir die Idee gefällt:
- Eine neue Form **Bilderrahmen** in der Formen-Bibliothek, eingestellt in den Eigenschaften wie die Vase, mit ihrem Kern in einem eigenen Modul neben `lib/vase/`. Sie würde Layerlings Manifold, seine Druckerprofile und seine Druckplatten nutzen statt der eigenen der Seite.
- Texte in allen Sprachen, ein Kapitel im Handbuch, ein MCP-Werkzeug und Tests, wie immer.
- In zwei oder drei PRs, damit es gut zu prüfen bleibt: zuerst der Rahmen selbst (Formen, Profile, Kanten, Oberflächen), dann das Zerlegen fürs Bett mit Verbindungen, Riegeln, Rückwand und Passepartout, dann die Druckplatten und die Anleitung.

Zwei Fragen: Hättest du ihn lieber als Form in der Bibliothek oder als eigenes Fenster, wie einen Generator? Und gibt es etwas, das du weglassen oder anders machen würdest?

Die Seite ist meine eigene Arbeit von Grund auf, unter AGPL-3.0 wie Layerling. Aus anderen Rahmen-Generatoren habe ich keine Dateien, Maße oder Namen übernommen. Nur die Druckerliste stammt aus Layerling.

Viele Grüße
Marcus

---

## 2. Facebook – Deutsch

Bilder: `bilder/de/1-titel.jpg` bis `5-browser.jpg`.

**Bilderrahmen für jeden 3D-Drucker, auch wenn der Rahmen größer ist als das Bett**

Hallo zusammen,

ich habe einen Bilderrahmen-Generator gebaut, und ihr könnt ihn ab sofort im Browser ausprobieren: https://marcus040473.github.io/rahmen-generator/

🖼️ Bildgröße eingeben, Form wählen (eckig, abgerundet, Rundbogen oder oval) und eines von neun Profilen, zum Beispiel Karnies, Hohlkehle oder Perlstab. Dazu eine Außenkante wie Wellen oder Perlen und eine Oberfläche: Holzmaserung, Riefen, Waben, Hammerschlag oder euer eigenes Bild als Relief. Schrift auf dem Rahmen geht auch.

📐 Der Falz passt sich an Glas oder Acrylglas, Bild, Passepartout und Rückwand an. Rückwand und Passepartout werden gleich mitgedruckt.

🧩 Euer Druckbett ist zu klein? Dann zerlegt der Generator den Rahmen in Teile, die passen. Ein 50 × 70 cm großer Rahmen wird auf einem A1 mini zu 12 Leisten. Die Teile werden mit einem leicht konischen Schwalbenschwanz zusammengesteckt, der beim Eindrücken fest anpresst. Höhe und Spiel könnt ihr einstellen. Jedes Teil hat hinten seine Nummer.

🪑 Zum Hinstellen gibt es zwei Standfüße oder einen Aufsteller: Ein Halter sitzt hinten auf der Rückwand, die Stütze wird einfach eingesteckt. Die Neigung wählt ihr selbst. Die Riegel hinten haben einen kleinen Keil und drücken die Rückwand fest an.

📦 Heraus kommen fertig gelegte Druckplatten als 3MF oder STL, mit Aufbauanleitung, Filamentmenge und Druckzeit. Über 240 Drucker sind hinterlegt, ihr könnt aber auch euer eigenes Bett eintragen.

Ich würde den Generator gern fest in Layerling einbauen und frage Stefan gerade, ob er das möchte. Bis dahin freue ich mich über eure Rückmeldungen: Was fehlt euch, welche Profile oder Muster wünscht ihr euch? Und Fotos von euren ersten gedruckten Rahmen sind sehr willkommen!

Viele Grüße
Marcus

---

## 2. Facebook – English

Bilder: `bilder/en/1-titel.jpg` bis `5-browser.jpg`.

**Picture frames for any 3D printer, even when the frame is bigger than the bed**

Hi everyone,

I've built a picture frame generator, and you can try it in your browser right now: https://marcus040473.github.io/rahmen-generator/ (the page is in German for now, but it's easy to follow).

🖼️ Enter the size of your picture, pick a shape (square, rounded, arch or oval) and one of nine profiles, like ogee, cove or beading. Add an outer edge such as waves or pearls and a surface: wood grain, ribs, honeycomb, hammered, or your own picture as relief. Lettering on the frame works too.

📐 The rabbet fits glass or acrylic, the picture, a mat and the backing. Backing and mat are printed right along with it.

🧩 Bed too small? The generator splits the frame into pieces that fit. A 50 × 70 cm frame becomes 12 pieces on an A1 mini. They slide together with a slightly tapered dovetail that presses tight as you push it in. You can set its height and play. Every piece has its number on the back.

🪑 To stand it up, there are two feet or a stand: a holder sits on the back of the backing and the leg just plugs in. You choose the angle. The clips on the back have a small wedge and press the backing in firmly.

📦 You get plates laid out and ready as 3MF or STL, with assembly instructions, filament amount and print time. Over 240 printers are in the list, or you enter your own bed.

I'd love to build it into Layerling and I'm asking Stefan whether he'd like that. Until then I'm happy about your feedback: what's missing, which profiles or patterns would you like? And photos of your first printed frames are very welcome!

Cheers,
Marcus
