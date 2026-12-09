# Zerlege-Werkzeuge: Analyse von Marcus (Auszug)

Aus Marcus' Datei "zerlege-werkzeuge-diagnose 1.md" (961 Zeilen). Gerettet sind nur die Abschnitte ab "Bewertung für Layerling"; drei Lücken (Zeilen 36-431, 477-654, 761-884) fehlen. "Die neue Layerling-Funktion" ist vollständig und ist die Spezifikation.

## Bewertung für Layerling

### Was übernehmenswert ist

| Idee | Warum |
| --- | --- |
| **Prüfbericht je Naht** | Der Gedanke, beim Rechnen mitzuschreiben, wo ein Verbinder fehlt oder verkleinert wurde, ist genau das, was „sicher zusammensetzen" ausmacht. In Layerling gehört er sichtbar gemacht. |
| **Passungstest zum Ausdrucken** | Drei Paare mit 1, 2, 3 Rillen für Eng/Standard/Locker. Verlagert die Toleranzfrage vom Raten zum Messen — dieselbe Logik wie der „Clip fit test" beim Lochwand-Generator. |
| **Saubere Engine-Trennung** | Elf Funktionen, klares Modell- und Teileobjekt, Raster-IDs `"0-0-1"`. Das Datenmodell lässt sich direkt übernehmen. |
| **Manifold als Kern, BVH-CSG als Rückfall** | Bewährte Paarung mit messbar gutem Ergebnis: wasserdichte Teile, +2,2 % Dreiecke, 2,3 s für 315k Dreiecke. |
| **Materialprüfung vor dem Setzen** | `createInsideTester` verhindert Zapfen in der Luft. |
| **Verbinder als eigenes Teil** | Die Passstifte gesammelt in einer Datei — drucktechnisch richtig. |

### Was Layerling besser machen muss

**Margenrechnung, die den Verbinder kennt.** Das nutzbare Maß ist nicht das Bettmaß, sondern:

```latex
\text{nutzbar} = \text{Bett} - 2 \cdot \text{Randzone} - \text{Zapfenüberstand}
```

Randzone und Zapfenüberstand gehören in die Teilung hinein, nicht hinterher als Überraschung. Dazu ein sichtbarer Prüfpunkt „jedes Teil passt aufs Bett" nach dem Schnitt, am fertigen Begrenzungskörper gemessen — nicht an der Zelle.

**Verbinderdichte statt fester Anzahl.** Ein Raster mit Soll-Abstand (etwa alle 60 bis 80 mm ein Verbinder, mindestens zwei je Naht gegen Verdrehen, Randabstand als eigener Wert) statt der Deckelung bei 2 × 2. Bei 400 × 400 mm wären das rund 25 Verbinder statt vier.

**Inseln trennen und benennen.** Nach dem Schnitt die Zusammenhangskomponenten je Zelle bestimmen und als eigene Teile ausgeben, mit fortlaufender Kennzeichnung (`3-1-0-a`, `3-1-0-b`). Eine STL mit zwei losen Körpern darf nicht unbemerkt durchgehen.

**Freie Trennebenen.** Geneigte Ebenen, gestufte Trennflächen und Schnitte, die nur einen Bereich betreffen. Das ist die Voraussetzung dafür, Nähte tatsächlich an Kanten zu verstecken — und zugleich die Brücke zur bereits notierten Gussform-Funktion, die dieselbe Mathematik braucht.

**Teilekennzeichnung als Grundfunktion, nicht als Aufpreis.** Rasterkennung eingraviert auf einer verdeckten Schnittfläche, Teilenummer im STL-Kopf, und ein Zusammenbauplan (welches Teil an welches, in welcher Reihenfolge). Wer zwölf Teile verklebt, braucht das.

**Nebenläufig rechnen.** Web Worker statt Hauptthread, WASM beim Start vorladen, Abbruchtaste, Fortschritt in Prozent mit Phasennamen. Bei den Dateigrößen, um die es geht, ist eine einfrierende Oberfläche nicht tragbar.

**Druckbettlage mitdenken.** Teil auf die größte ebene Fläche drehen, Naht nach unten oder oben legen, Stützbedarf grob bewerten — passt zur bereits vorgesehenen Schichtvorschau mit Druckbarkeitsprüfung.

### Vorschlag für den Aufbau in Layerling

Drei getrennte Schichten, damit das zweite Werkzeug später an derselben Stelle andockt:

1. **Zerlegeplaner** — bestimmt Schnittebenen aus Bauraum, Marge und Verbinderüberstand; frei bearbeitbar, mit geneigten Ebenen; Ergebnis ist eine Liste von Trennflächen, keine fertige Geometrie.
2. **Verbinderplaner** — verteilt Verbinder nach Dichte auf jede Trennfläche, prüft Material und Wandstärke, protokolliert jede Entscheidung. Geometrie entsteht hier noch nicht.
3. **Ausführung** — schneidet und boolescht mit Manifold, prüft jedes Teil auf Geschlossenheit, Bauraumpassung und lose Inseln, erzeugt Kennzeichnung und Zusammenbauplan.

Der Nutzen der Trennung: Schritt 1 und 2 sind schnell und lassen sich live in der Vorschau zeigen, bevor überhaupt gerechnet wird. Beim Tool ist alles ein einziger Aufruf — deshalb sieht man das Ergebnis erst, wenn es zu spät ist.



Für große Bauteile ist B der verlässlichere Ausgangspunkt. Für die Frage, wie die Teile am Ende zusammenhalten, ist A der bessere Lehrmeister.

## Was Layerling aus beiden mitnimmt

Die Analyse beider Werkzeuge führt zu einem klaren Bild: Keines löst die Aufgabe ganz, aber zusammen zeigen sie, wie die Lösung aussehen muss. Der dreistufige Aufbau von oben bleibt — Zerlegeplaner, Verbinderplaner, Ausführung — und wird jetzt konkret bestückt.

### Zerlegeplaner

| Von | Was |
| --- | --- |
| B | Verschiebbares Schnittraster mit Versatz je Achse und „Überschuss zentrieren" |
| B | Geneigte Trennebenen über `getPlaneTangents` und Triangulierung in der Ebene |
| B | Zwei getrennte Modi: Raster nach Bauraum **oder** gleichmäßige N-Teilung |
| B | Skalieren vor dem Schnitt, mit Zielmaß je Achse |
| A | Das einfache, verständliche `ceil`-Verhalten als Voreinstellung |
| **neu** | Nutzbares Maß = Bett − 2 · Randzone − tatsächlicher Zapfenüberstand, nicht pauschal 10 mm |
| **neu** | Ungleiche Teilung erlauben, wenn sie die Teilezahl senkt (361 mm → 180 + 181 statt 3 × 120) |
| **neu** | Naht an einer vorhandenen Kante oder ebenen Fläche vorschlagen, nicht nur zulassen |

### Verbinderplaner

| Von | Was |
| --- | --- |
| A | Breite Typenauswahl: Zylinder, eckig, Sechskant, Kreuz, Passstift, Puzzle, Schwalbenschwanz, Magnet |
| A | **Einstellbares Spiel mit gedrucktem Passungstest** — die wichtigste Einzelidee aus beiden Werkzeugen |
| A | Materialprüfung vor dem Setzen, Verkleinern statt Weglassen, Meldung beider Fälle |
| B | Buchse/Buchse mit separatem Dübel — kein Teil mit überstehendem Zapfen |
| B | Magnettaschen mit freiem Durchmesser und wählbarer Anzahl |
| **neu** | Verbinder nach **Dichte** statt fester Anzahl: Sollabstand 60–80 mm, mindestens zwei je Naht, Randabstand als eigener Wert |
| **neu** | Verbinder auch an geneigten Nähten — beide Werkzeuge können das nicht |
| **neu** | Schwalbenschwanz mit 10–15° Flankenwinkel statt der 7,6° aus A |

### Ausführung und Prüfung

| Von | Was |
| --- | --- |
| A | Manifold als Kern — bewährt, schnell, liefert wasserdichte Teile |
| B | **Reparatur vor dem Schnitt**: Deduplizierung, T-Verbindungen, nicht-mannigfaltige Kanten |
| B | **Prüfung nach dem Schnitt** je Teil, mit Reparaturbilanz und Liste der noch offenen Teile |
| B | Komponentenanalyse zum Erkennen loser Inseln |
| B | Rechnen im Web Worker, Live-Vorschau abschaltbar |
| B | Export-Manifest mit Toleranzen, Bauraum und Plattenzählung |
| **neu** | Lose Inseln als eigene Teile ausgeben und kennzeichnen (`3-1-0-a`, `3-1-0-b`) |
| **neu** | Prüfpunkt „passt aufs Bett", **am fertigen Teil** gemessen, nicht an der Zelle |
| **neu** | Teilekennzeichnung als Grundfunktion: Gravur auf verdeckter Fläche, Nummer im STL-Kopf, Zusammenbauplan |
| **neu** | WASM beim Start vorladen, Fortschritt in Prozent, Abbruchtaste |

### Die Freigabe-Ampel

Beide Werkzeuge führen intern Qualitätsdaten mit, und beide zeigen sie kaum. Das ist die Lücke, in die Layerling stoßen kann: eine Prüfliste, die **vor** dem Export erscheint und jede Naht einzeln bewertet.

- Jedes Teil passt in den Bauraum — mit Verbindern gemessen.
- Jedes Teil ist geschlossen und mannigfaltig.
- Kein Teil besteht aus mehreren losen Körpern.
- Jede Naht hat genug Verbinder; wo verkleinert oder weggelassen wurde, steht es mit Stelle und Grund da.
- Jedes Teil trägt eine Kennung, und es gibt einen Zusammenbauplan.

Wer das hat, kann ein großes Bauteil zerlegen und sicher sein, dass es wieder zusammengeht. Genau das leistet heute keines der beiden Werkzeuge.

## Drittes Werkzeug: Split3MF

Das mit Abstand reifste der drei. Kein reiner Zerleger, sondern eine kleine 3D-Werkstatt im Browser mit vierzehn Werkzeugen, und als Einziges mit einem Thema, das die anderen gar nicht kennen: **Teilen nach Farben** und das **Wiederzusammensetzen** zerlegter Modelle.

Entwickelt von einem einzelnen Entwickler (Ko-fi-Konto `taejooum`), mit eigenem Subreddit `r/Split3MF`, öffentlichem Fehler-Tracker auf GitHub und einem Pro-Modell neben Werbung. Verarbeitung lokal im Browser, PWA-fähig (als App installierbar).

### Aufbau

| Baustein | Größe | Rolle |
| --- | --- | --- |
| `app-*.js` | 510 kB | Oberfläche |
| **`engine-worker-*.js`** | **292 kB komprimiert, 828 kB Quelltext** | Geometriekern im Web Worker |
| `lang-de-*.js` | 29 kB | Übersetzung, eine Datei je Sprache |
| `account-*.js` | 30 kB | Konto und Pro-Abwicklung |

Kein WebAssembly, kein Manifold — wie beim zweiten Werkzeug ein **eigener Kern**, aber ein erheblich größerer. Die Häufigkeiten im Quelltext zeigen, wo die Arbeit steckt: `component` 176-mal, `boundary` 98, `color` 80, `cap` 65, `winding` 55, `plate` 44, `paint` 41, `assemble` 33, `connector` 27, `interlock` 19, `manifold` 20, `tolerance` 17, `clearance` 14, `cdt` 12, `earcut` 11, `delaunay` 6.

Telemetrie: PostHog, Google Analytics und AdSense. Die Modelle selbst bleiben lokal.

### Nach Farbe teilen

Das Alleinstellungsmerkmal. Ein bemaltes oder mehrfarbiges 3MF wird entlang der **Farbgrenzen** zerlegt, sodass jede Farbe als eigenes Teil herauskommt und auf einem Drucker ohne AMS einzeln gedruckt werden kann.

Die Schnittfläche muss danach geschlossen werden, und dafür gibt es **vier Verfahren zur Wahl**:

| Verfahren | Ansatz |
| --- | --- |
| Schnittfläche | direkte Vernetzung der Randkontur |
| CDT-Kontur | eingeschränkte Delaunay-Triangulierung |
| Winding-Füllung | Füllung über die Umlaufzahl |
| Zentrum-Dreiecke | Fächer-Triangulierung vom Mittelpunkt |

Dass ein Werkzeug diese Wahl überhaupt anbietet, sagt viel: Farbgrenzen auf einem bemalten Netz sind zerklüftete, oft nicht geschlossene Linienzüge. Je nach Modell versagt mal das eine, mal das andere Verfahren. Beim ersten Werkzeug würde Manifold still etwas Falsches liefern; hier kann man durchprobieren.

Dazu kommen:

- **Schnittfläche schließen: Patch oder Verzahnung** — die Verzahnung (Pro) lässt die Farbteile formschlüssig ineinandergreifen statt stumpf aneinanderzustoßen.
- **Verbinder automatisch hinzufügen** als Schalter.
- **An Originalposition teilen** — die Teile behalten ihre Lage im Modell, statt vereinzelt zu werden.

### An Drucker anpassen

Das direkte Gegenstück zu den ersten beiden Werkzeugen — und es macht genau die drei Dinge richtig, die dort fehlen:

| Einstellung | Wert | Bedeutung |
| --- | --- | --- |
| Drucker | Profilliste in cm | A1, A1 mini, P1S, X1C, H2D, H2S, MK4S, CORE One, CORE One L, XL, K1, K2 Plus, Ender u. a. |


| Farben und Mehrfarbdruck | **C** | konkurrenzlos |
| Zusammenbau organisieren | **C** | Nummerierung beidseitig, Zusammenbauwerkzeug |
| Arbeiten ohne Einfrieren | **B und C** | Web Worker |

Keines der drei deckt mehr als die Hälfte ab. Die Verbinderauswahl von A, die Schnittmaschine von B und die Mengen-, Toleranz- und Farblogik von C ergeben zusammen das, was fehlt.

## Die neue Layerling-Funktion

Arbeitsname **Zerlegen & Zusammenbauen**. Ein Werkzeug, nicht drei, mit vier Schritten, die der Nutzer nacheinander durchläuft und jederzeit zurückspringen kann. Jeder Schritt ist schnell und zeigt sein Ergebnis in der Vorschau, bevor gerechnet wird.

### Schritt 1 — Trennen

Drei Betriebsarten in einem Werkzeug, weil die drei untersuchten Programme je eine davon können:

| Betriebsart | Vorbild | Zweck |
| --- | --- | --- |
| Nach Bauraum | A, B, C | Modell passend zum Drucker zerlegen |
| In N Teile | A, B | gleichmäßig teilen, Bauraum egal |
| **Nach Farben** | C | Mehrfarbmodell ohne AMS druckbar machen |

Dazu frei setzbare Trennebenen: achsparallel, **geneigt** und als Zugabe gegenüber allen dreien **gestuft** — eine Naht, die einem Kantenverlauf folgt statt durchzuschneiden.

Die Rasterrechnung übernimmt die Stellschrauben von B und C und ergänzt das Fehlende:

```latex
\text{nutzbar} = \text{Bett} - 2 \cdot \text{Randabstand} - \text{Zapfenüberstand}_{\text{tatsächlich}}
```

Randabstand einstellbar wie bei C (Vorgabe 5 mm), Rasterversatz und „Überschuss zentrieren" wie bei B, und der Zapfenüberstand wird aus der **tatsächlich gewählten** Verbindergeometrie genommen, nicht pauschal mit 10 mm angesetzt. Zusätzlich: ungleiche Teilung zulassen, wenn sie Teile spart, und Nahtvorschläge an vorhandenen Kanten und ebenen Flächen.

### Schritt 2 — Verbinden

| Baustein | Vorbild | Umsetzung |
| --- | --- | --- |
| Typenauswahl | A | Zylinder, Quader, Sechskant, Kreuz, Dreiecksprisma, Passstift, Puzzle, Schwalbenschwanz, Magnettasche |
| Verbindungsart | C | Zapfen/Buchse, Buchse/Buchse mit eigenem Stift, Magnet |
| **Menge** | C | **Dichte: ein Verbinder je X cm²**, Vorgabe 40, mindestens zwei je Naht |
| **Größe** | C | **relativ zur Schnittfläche in Prozent**, mit Ober- und Untergrenze in mm |
| **Passung** | A + C | **freie Toleranz, Matrix nach Düse und Material als Vorschlag, plus gedrucktes Passungsstück** |
| Platzierung | C | automatisch an den besten Stellen, von Hand nachsetzbar |
| **Randabstand der Verbinder** | **neu** | **Mindestabstand zur Nahtkante, Vorgabe 5 mm** — die Community nennt das als häufigsten Bruchgrund, und kein Werkzeug hat es |
| **Verbinder an geneigten Nähten** | **neu** | beide anderen schließen das aus |
| Materialprüfung | A | kein Zapfen in der Luft, Verkleinern statt Weglassen, jede Entscheidung protokolliert |
| Schwalbenschwanz | **neu** | 10–15° Flankenwinkel statt der 7,6° aus A |

### Schritt 3 — Rechnen und Prüfen

Manifold als Kern wie bei A, eingerahmt von dem, was B richtig macht: **Reparatur vor dem Schnitt** (Deduplizierung, T-Verbindungen, nicht-mannigfaltige Kanten) und **Prüfung nach dem Schnitt** je Teil. Rechnung im Web Worker, WASM beim Start vorgeladen, Fortschritt in Prozent, Abbruchtaste.

Falls die Schnittfläche zickt — bei Farbgrenzen die Regel — die vier Schließverfahren von C zur Wahl: Direktvernetzung, CDT, Winding-Füllung, Zentrum-Dreiecke.

### Schritt 4 — Freigabe-Ampel

Der Teil, den keines der drei Werkzeuge hat, obwohl zwei die Daten dafür erheben. Vor dem Export eine Liste, die jede Naht und jedes Teil einzeln bewertet:

- [ ] Jedes Teil passt in den Bauraum — **am fertigen Teil gemessen, mit Verbindern**
- [ ] Jedes Teil ist geschlossen und mannigfaltig
- [ ] Kein Teil besteht aus mehreren losen Körpern; wo doch, sind sie getrennt und benannt
- [ ] Jede Naht hat genug Verbinder, keiner sitzt zu nah an der Kante
- [ ] Wo verkleinert oder weggelassen wurde: Stelle, Grund, Vorschlag
- [ ] Jedes Teil trägt eine Kennung, und es gibt einen Zusammenbauplan

### Ausgabe

Teilenummer **beidseitig** auf der Naht eingraviert (von C, dort kostenlos), Kennung zusätzlich im STL-Kopf (den A leer lässt), Begleitdatei mit Bauraum, Toleranzen und Plattenzählung (von B), Plattenbelegung als 3MF, und ein **Zusammenbauplan**: welches Teil an welches, in welcher Reihenfolge, mit welchem Klebstoff fürs gewählte Material.

### Die Umkehrfunktion

Von C übernehmen, weil sie ein echtes Problem löst, an dem die Slicer scheitern: ein nach Farben zerlegtes Modell wieder zusammensetzen — automatisch nach gespeicherter Lage, und wo die fehlt, über **Flächenerkennung zusammengehörender Schnittflächen**. Dieselbe Rechnung kann Layerling auch nutzen, um selbst zerlegte Teile zu prüfen: Passen die Nahtflächen paarweise zusammen, war der Schnitt sauber.

### Was das Ganze von den drei Werkzeugen unterscheidet

Drei Dinge, die keines hat und die zusammen den Unterschied machen:

1. **Die Bauraumprüfung passiert am fertigen Teil**, nicht an der geplanten Zelle — damit ist der schwerste Fehler von A strukturell ausgeschlossen.
2. **Verbinder werden nach Dichte und mit Randabstand gesetzt**, nicht nach fester Zahl — damit skaliert die Verbindung mit der Bauteilgröße, worum es beim Zerlegen großer Teile gerade geht.
3. **Die Freigabe-Ampel steht vor dem Export**, nicht im Protokoll — der Nutzer erfährt vor dem Druck, was ihn beim Zusammenbau erwartet.
