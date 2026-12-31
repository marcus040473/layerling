# Lithophane: texts for the pull request and the announcement

Branch `lithophane`.

# 1. Pull request

**PR title:** New shape: Lithophane from a photo, with stands, lamp bases and a lit preview; photos in the wall of a lampshade (Discussion #2976)

**PR text:**

## Summary

- **New shape Lithophane** (library, Decorative outlines): a photo as a thin plate that shows the picture when light shines through it. Four forms: flat, curved, a round lamp and a lantern with four sides. The photo can be cropped, zoomed, turned, mirrored, made negative and set in brightness, contrast and sharpness; it stays in the design as a grey picture of at most 1024 px, stored once in the `.lyl` file.
- **A lit preview worked out from the thicknesses**, on the photo card and in the 3D view: light through plastic falls off exponentially, so the thicknesses are chosen for the lit picture to look like the photo (or evenly, as a choice). How much light the filament lets through can be set.
- **New shape Lithophane stand:** a bar with a leaning slot for a plate, a round or square base for a lamp, with room for an LED tea light, an E27 or E14 socket or a size of one's own. One click on a lithophane adds the matching stand, base or a picture frame (the existing one, without glass, with turn buttons).
- **Photos on a lampshade** (the vase used as a lampshade): one to eight photos in the shade's own wall, in frames or all round, on every form, cross-section and kind of lamp. They are laid by the real lengths of the wall, so faces keep their proportions on a cone or a bell. The relief is inside (smooth until the lamp is on) or outside, a pattern stops at the pictures, and a hanging shade gets them the way it is printed. The view shows the shade lit.
- All of it over MCP (`lithophane`, `lithophaneStand`, `vase.photoWall`), with texts and guide in all languages.

![Two lampshades with the light on](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/lithophane/lampshades.png)
![A plate in its stand, a round lamp and a lantern](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/lithophane/lit-forms-hero.png)
![The photo card and the settings](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/lithophane/panel.png)
![The same photo flat, curved, as a round lamp and as a lantern](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/lithophane/four-forms.png)
![The relief as printed, and the same plate lit](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/lithophane/relief-and-lit.png)

## Testing

- [x] `npm run typecheck`
- [x] `npm test`
- [x] Manually tested the affected workflow

24,410 unit tests and 6,313 e2e tests passed, none failed (run in parts, the unit tests with the CI's time limits). After that run `main` was merged once more (exploded view, fit piece, shape catalogue in all languages): `npm run typecheck`, the tests of this feature and those that came with the merge were run again, not the whole suite. `npm run guide` and `npm run i18n:status` are clean. New: `tests/unit/lithophane.test.ts`, `tests/unit/shadePhotos.test.ts`, `tests/e2e/lithophanePanel.e2e.ts`, `tests/e2e/cadLithophaneStand.e2e.ts` (stand and bases in the kernel, STEP round trip).

Also tried in the production build with the English interface: photo, stand, lampshade, STL and 3MF. STEP stops there with "window is not defined", which is a fault of its own in `main` in English and not part of this pull request; in the development build the stand's STEP export works.

By hand in Chromium, in light and dark theme, English and German: loading photos, cropping, undo and redo step by step, copy and paste, resizing, grouping with a hole, print check (no thin walls, no open meshes), STL and 3MF export. A second, independent look at the whole diff found 20 points; all of them are fixed, the ones that can be tested have a test. **Not test printed yet.**

## New features (skip if this adds none)

- [x] New bodies are exact CAD bodies and appear in a STEP export: the stand, the lamp base and the frame are. The lithophane itself and a lampshade with photos are meshes of several hundred thousand triangles by nature; STEP says so and leaves them out.
- [x] New functions are available over MCP
- [x] English texts and the English guide updated (other languages welcome, not required)

## Notes

- No new packages. The photo is read and worked on in the browser and goes nowhere.
- Vases without photos are built exactly as before (compared byte by byte on 221 random settings).
- There are no photos on low poly facets, on a wall with holes or on a solid body for vase mode; the card says why.
- A shade pulled out of its shape by its handles stretches the photos and the wall's thickness with it, as a vase always does; the card says so.
- Not part of this: lithophanes in colour, and a picture for the guide's chapter.

---

# 2. Announcement (English)

**Title:** Lithophane: a photo that appears when light shines through it, also on your lampshades

**Category:** Ideas

Hi everyone, hi @henmedia,

hold it up to a window and it is just a white plate with bumps. Put a light behind it, and there is your photo: your dog, your kids, your last holiday. That is a lithophane, and I have built it as a new shape for layerling. The idea came up in the wish list of Discussion #2976.

![Three lithophanes with the light on: a plate in its stand, a round lamp and a lantern](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/lithophane/lit-forms-hero.png)

You choose a photo, and the card on the right shows straight away how the print will look with the light on. layerling works that picture out from the thicknesses of the plate, so you can judge it before you print.

![A photo of a cat as a lithophane, with the photo card and the settings on the right](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/lithophane/panel.png)

## How it works

1. Open the shape library, section **Decorative outlines**, and click **Lithophane**.
2. Click **Choose a photo…** or drop a picture on the card. Turn it, mirror it, move the part you want to see and set brightness and contrast.
3. Choose a form, click **Add a stand**, **Add a lamp base** or **Add a picture frame**, and print.

It can be flat, curved so that it stands by itself, a round lamp, or a lantern with four sides:

![The same photo flat, curved, as a round lamp and as a lantern](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/lithophane/four-forms.png)

## On a lampshade, too

This is the part I like best. The lampshades that are already in layerling (**Lampshade** in the shape library) now take your photos in their own wall:

![Two lampshades with the light on: a hanging cone with the photo of a cat, and a standing drum with a mountain lake in a honeycomb pattern](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/lithophane/lampshades.png)

Open the card **Photos on the shade** and click **Put a photo on the shade…**, that is all. The photos are laid along the real wall, so faces are not squeezed on a cone or a bell. You can use up to eight different photos, in frames or all round. The bumps are on the inside, so the shade looks smooth until you switch the lamp on. A pattern such as honeycomb makes room for the pictures by itself.

## Settings

- **Photo:** crop, zoom, turn, mirror, negative, brightness, contrast, sharpness. The photo stays in the design, so you can change everything later.
- **Size:** width and height follow your photo, or you pick a usual photo size such as 10 × 15 cm.
- **Lamp:** how many photos go round it, the strip between them, and how much narrower or wider the top is.
- **Lampshade:** how many pictures go round it, their size and place, the border, the bumps inside or outside, and **As large as fits**.
- **Thickness:** the thinnest and the thickest spot, the border, and how much light your filament lets through.
- **Stand:** a bar with a slot for a plate, or a round or square base for a lamp, with room for an LED tea light, an E27 or E14 socket or a size of your own.
- **Picture frame:** the frame that is already in layerling, made to measure in one click, without glass and with turn buttons on the back.

This is what comes off the printer, with the light off and on:

![The relief as it is printed on the left, and the same plate with light behind it on the right](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/lithophane/relief-and-lit.png)

## Printing tips

- Print it **standing**, not lying. Only then do the tones come out fine.
- White filament, 100 % infill, layers of 0.12 mm or thinner, slowly and with a brim.
- Print a lampshade with photos as a normal print, **not in vase mode**: its wall is thicker in some places than in others.
- 0.8 mm for the thinnest spot and 3 mm for the thickest are a good start for white PLA.
- Use **LED light only**. A candle or a hot bulb melts the plastic.

## Good to know

The photo's surface is a mesh of many small triangles, so lithophanes and lampshades with photos go out as STL or 3MF. The stand, the lamp base and the frame are exact bodies and go to STEP as well.

A lampshade shows no photos with the low poly pattern or with holes in its wall; the card tells you so.

I have checked the bodies in the editor, but I have not printed one yet. So if you try it, I would love to see your photos: with the light off, and of course with the light on! Which filament did you use, and did the tones come out as in the preview? And tell me what you are missing.

## Where to find it

Shape library → **Decorative outlines** → **Lithophane** and **Lithophane stand**. For a lampshade: **Lampshade**, then the card **Photos on the shade**. Everything is described in the guide, in the chapter about shapes. It will be there once the pull request is merged.

Marcus

---

# 3. Ankündigung (Deutsch)

**Titel:** Lithophanie: ein Foto, das erscheint, wenn Licht hindurchscheint, auch auf deinen Lampenschirmen

**Kategorie:** Ideas

Hallo zusammen, hallo @henmedia,

ohne Licht ist es nur eine weiße Platte mit Hügeln. Stell ein Licht dahinter, und da ist dein Foto: dein Hund, deine Kinder, dein letzter Urlaub. Das ist eine Lithophanie, und ich habe sie als neue Form für layerling gebaut. Die Idee kam in der Wunschliste der Diskussion #2976 auf.

![Drei Lithophanien mit Licht: eine Platte in ihrem Ständer, eine runde Lampe und eine Laterne](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/lithophane/lit-forms-hero.png)

Du wählst ein Foto aus, und die Karte rechts zeigt sofort, wie der Druck mit Licht aussehen wird. layerling berechnet dieses Bild aus den Dicken der Platte. So kannst du es beurteilen, bevor du druckst.

![Das Foto einer Katze als Lithophanie, rechts die Foto-Karte und die Einstellungen](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/lithophane/panel.png)

## So funktioniert es

1. Öffne die Formen-Bibliothek, Abschnitt **Zierformen**, und klicke auf **Lithophanie**.
2. Klicke auf **Foto auswählen …** oder zieh ein Bild auf die Karte. Drehe und spiegele es, verschiebe den Ausschnitt und stelle Helligkeit und Kontrast ein.
3. Wähle eine Form, klicke auf **Ständer hinzufügen**, **Lampenfuß hinzufügen** oder **Bilderrahmen hinzufügen** und drucke.

Sie kann flach sein, gebogen, sodass sie von allein steht, eine runde Lampe oder eine Laterne mit vier Seiten:

![Dasselbe Foto flach, gebogen, als runde Lampe und als Laterne](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/lithophane/four-forms.png)

## Auch auf dem Lampenschirm

Das gefällt mir am besten. Die Lampenschirme, die es in layerling schon gibt (**Lampenschirm** in der Formen-Bibliothek), nehmen deine Fotos jetzt in ihre eigene Wand auf:

![Zwei leuchtende Lampenschirme: ein hängender Kegel mit dem Foto einer Katze und eine stehende Trommel mit einem Bergsee in einem Wabenmuster](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/lithophane/lampshades.png)

Öffne die Karte **Fotos auf dem Schirm** und klicke auf **Foto auf den Schirm legen …**, das ist alles. Die Fotos liegen entlang der echten Wand, deshalb werden Gesichter auf einem Kegel oder einer Glocke nicht gestaucht. Du kannst bis zu acht verschiedene Fotos nehmen, in Rahmen oder rundherum. Die Hügel sind innen, der Schirm sieht also glatt aus, bis du die Lampe einschaltest. Ein Muster wie Waben macht den Bildern von selbst Platz.

## Einstellungen

- **Foto:** Ausschnitt, Zoom, Drehen, Spiegeln, Negativ, Helligkeit, Kontrast, Schärfe. Das Foto bleibt im Entwurf, du kannst also später alles ändern.
- **Größe:** Breite und Höhe richten sich nach deinem Foto, oder du wählst eine übliche Fotogröße wie 10 × 15 cm.
- **Lampe:** wie viele Fotos rundherum stehen, der Streifen dazwischen und wie viel schmaler oder breiter die Lampe oben ist.
- **Lampenschirm:** wie viele Bilder rundherum stehen, ihre Größe und Lage, der Rand, die Hügel innen oder außen und **So groß wie möglich**.
- **Dicke:** die dünnste und die dickste Stelle, der Rand und wie viel Licht dein Filament durchlässt.
- **Ständer:** eine Leiste mit Schlitz für eine Platte oder ein runder oder eckiger Fuß für eine Lampe, mit Platz für ein LED-Teelicht, eine E27- oder E14-Fassung oder ein eigenes Maß.
- **Bilderrahmen:** der Rahmen, den es in layerling schon gibt, mit einem Klick passend gemacht, ohne Glas und mit Drehriegeln hinten.

So kommt sie aus dem Drucker, einmal ohne und einmal mit Licht:

![Links das Relief, wie es gedruckt wird, rechts dieselbe Platte mit Licht dahinter](https://raw.githubusercontent.com/marcus040473/layerling/main/uebergabe/pr-media/lithophane/relief-and-lit.png)

## Tipps zum Drucken

- Drucke sie **stehend**, nicht liegend. Nur dann werden die Töne fein.
- Weißes Filament, 100 % Füllung, Schichten von höchstens 0,12 mm, langsam und mit einem Rand (Brim).
- Drucke einen Lampenschirm mit Fotos ganz normal, **nicht im Vasenmodus**: Seine Wand ist nicht überall gleich dick.
- 0,8 mm für die dünnste und 3 mm für die dickste Stelle sind ein guter Anfang für weißes PLA.
- Benutze **nur LED-Licht**. Eine Kerze oder eine heiße Glühlampe bringt den Kunststoff zum Schmelzen.

## Gut zu wissen

Die Oberfläche des Fotos ist ein Netz aus vielen kleinen Dreiecken, deshalb werden Lithophanien und Lampenschirme mit Fotos als STL oder 3MF ausgegeben. Der Ständer, der Lampenfuß und der Rahmen sind exakte Körper und gehen auch nach STEP.

Mit dem Muster aus flachen Facetten (low poly) oder mit Löchern in der Wand zeigt ein Lampenschirm keine Fotos; die Karte sagt es dir.

Ich habe die Körper im Editor geprüft, aber noch keinen gedruckt. Wenn du es ausprobierst, würde ich mich sehr über deine Fotos freuen: ohne Licht und natürlich mit Licht! Welches Filament hast du genommen, und sind die Töne so geworden wie in der Vorschau? Und sag mir, was dir noch fehlt.

## Wo du es findest

Formen-Bibliothek → **Zierformen** → **Lithophanie** und **Lithophanie-Ständer**. Für einen Lampenschirm: **Lampenschirm**, dann die Karte **Fotos auf dem Schirm**. Alles steht in der Anleitung im Kapitel über die Formen. Es ist da, sobald der Vorschlag übernommen wurde.

Marcus
