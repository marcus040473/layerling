**Titel:** Muster gleichmäßig über eine Kugel verteilt: Zellen, Waben, Noppen, Hammerschlag und Topografie oben so groß wie in der Mitte

**Gepostet:** https://github.com/henmedia/layerling/pull/2529 (8.12.2026)

## Zusammenfassung

- Ein Nutzer hat eine Kugel mit Zellen belegt: Nach oben wird das Muster schlechter, und es gab keine Möglichkeit, es dort in gleicher Größe zu halten. Um eine Achse geht das nicht anders: Eine Runde nahe der Spitze ist nur ein Bruchteil der Runde in der Mitte, die Zellen werden zusammengedrückt und treffen sich oben in einem Stern.
- Neue Art, ein Muster aufzulegen, neben „Um eine Achse“, „Rundum“ und „Flach“: **Gleichmäßig verteilt** (`projection: "even"`). Punkte werden gleichmäßig über die Oberfläche selbst verteilt, Zellen, Noppen oder Dellen liegen um sie herum. Eine Zelle oben ist so groß wie eine in der Mitte. Für Muster ohne Richtung: Waben, Noppen, Zellen, Hammerschlag, Topografie. Ein anderes Muster wird damit wie „Automatisch“ gelegt.
- Die Punkte: nach Fläche gestreut, ausgedünnt, sodass keiner zu nah am anderen liegt; gleicher Startwert, gleiche Punkte. Die zwei Seiten einer dünnen Wand bleiben getrennt. Waben und Noppen werden gleichmäßig ausgerichtet; auf kugelähnlichen Körpern starten sie von einem unterteilten Zwanzigflächner – Waben wie auf einem Fußball, Noppen wie auf einem Golfball. Höhenlinien brauchen keine Punkte.
- Zellen und Waben werden entlang ihrer Fugen sauber geschnitten, so wie es in der Ebene schon geschieht, nur im Raum. Noppen werden verfeinert und dann rund um ihren Rand geschnitten.
- Bedienfeld: Die Auswahl gibt es nur bei den fünf Mustern; was dann nicht zählt (Achse, Noppen-Reihen, Kante zur Deckfläche), ist ausgeblendet. Name und Erklärung in allen 27 Sprachen, ein Absatz im Handbuch in allen 27 Sprachen.
- KI-Schnittstelle: `projection` nimmt `even`, beschrieben im Werkzeug und in den drei Kopien der Anleitung.

## Geprüft

- Alle fünf Prüfungen grün (Typen, alle Tests, Bedien-Tests, Handbuch, Sprachen).
- Von Hand im Programm: Kugel 45 mm, jedes der fünf Muster um die Achse und gleichmäßig, geändert, wieder entfernt; Kugel 120 mm mit 3 mm Abstand für die Zeit.
- Neue Tests: 20 in einer eigenen Datei und einer für das Bedienfeld.

## Hinweise

- „Automatisch“ bleibt, wie es ist, und wählt nie „Gleichmäßig verteilt“ – kein bestehender Entwurf ändert sich. Ob „Automatisch“ das auf einer Kugel wählen soll, entscheidet Stefan.
- „Oben glatt bis“ gilt weiter (Vorgabe 30°): Bis ganz nach oben reicht das Muster nur mit 0. Erklärung und Handbuch sagen das.
- Auf kugelähnlichen Körpern passt die Zahl der Waben oder Noppen zu einem unterteilten Zwanzigflächner; der Abstand kann dadurch bis etwa ein Achtel vom Gewünschten abweichen. Das Ergebnis nennt den Abstand.
- Halbkugel-Noppen: Rand genau geschnitten, das Innere nur verfeinert – oben an der steilen Wand kleine Stufen von etwa 0,1 mm.
- Zeit auf einer Kugel 120 mm mit 3 mm Abstand: Waben 21 s statt 8 s, Zellen 18 s statt 15 s, Noppen 8 s statt 11 s.
