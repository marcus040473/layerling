# LED tube holder

## 1. Pull request

**Title:** Light letters: open channels for an LED tube, and an LED tube holder in the library (Discussion #3276)

**Branch:** `claude/eloquent-johnson-fddt9i`

---

## Summary

Asked for in Discussion #3276: an open channel with no top that a flexible LED tube (neon flex) is pressed into, for letters and for a shape such as a cat.

- **Light letters** has a new choice **Build**: a box with a cover, as before, or an **open channel for a tube**. Every word can be made either way, and a sign that is there can be switched.
- New in the library under "Lettering & signs": **LED tube holder**, found by "neon" too. It opens the same window, set up for a tube along an outline.
- **The channel runs** along the outline of a shape, along the middle of the strokes of letters, or along a line that is not closed: an SVG without a fill, or a sketch built as a stroke.
- **The tube:** its width and height, how far it stands out of the channel, and the tightest circle it can follow. In tight corners the channel is rounded for it, or the tube is cut and the corner stays sharp. Where neither helps, the picture turns red and a note says from which size on the tube fits.
- **What to cut:** the window lists the pieces of tube letter by letter, with room at the ends for cap and wires, in steps of the cut marks when the tube has any.
- A cable hole where each piece ends, screw holes or keyholes in lugs beside the channel, ribs that hold the tube, and a floor that is closed or only bars.
- The box can have no cover now ("None"), for a cover of one's own.

## Pictures

![The LED tube holder's window with the line drawing of a cat](https://raw.githubusercontent.com/marcus040473/layerling/9fe84bdcff09f5d815fe8a277a72fb91a9bb19fe/uebergabe/pr-media/led-tube-holder/window.png)

![The open channel made from it: no top, a hole for the cable](https://raw.githubusercontent.com/marcus040473/layerling/9fe84bdcff09f5d815fe8a277a72fb91a9bb19fe/uebergabe/pr-media/led-tube-holder/cat.png)

![The word OPEN as channels, down the middle of each stroke](https://raw.githubusercontent.com/marcus040473/layerling/9fe84bdcff09f5d815fe8a277a72fb91a9bb19fe/uebergabe/pr-media/led-tube-holder/open.png)

![The new tile in the library](https://raw.githubusercontent.com/marcus040473/layerling/9fe84bdcff09f5d815fe8a277a72fb91a9bb19fe/uebergabe/pr-media/led-tube-holder/library.png)

## Testing

- [x] `npm run typecheck`
- [x] `npm test` (25,908 passed)
- [x] Manually tested the affected workflow
- [x] `npm run test:e2e` (6,630 passed; after merging the newest `main`, the light letters, hollow, text and MCP files again: 461 passed), `npm run guide`, `npm run i18n:status`
- By hand in the editor: an open line drawing of a cat as SVG, and the word OPEN with round corners and with the tube cut at the corners; made, changed, undone, reloaded and ungrouped.
- New tests: `tests/unit/lightLettersTube.test.ts` (the way of the tube, bends, cuts, lengths), the window in `tests/unit/lightLettersPanel.test.ts`, and `tests/e2e/lightLettersTube.e2e.ts` (the bodies themselves, exact and closed).

## New features (skip if this adds none)

- [x] New bodies are exact CAD bodies and appear in a STEP export
- [x] New functions are available over MCP (`layerling_create_light_letters` with `form: "channel"`; `read_scene` names the settings; the three skill copies are the same)
- [x] English texts and the English guide updated, and the other 27 languages too

## Notes

- **Not test printed yet.** The guide says to print a short piece first and try it with one's own tube.
- The tightest bend starts at 10 mm. That is a usual figure for a 6 mm tube, not a measured one; the field's hint says to take it from the tube's description.
- "No floor" became "only bars": without a floor the inner and the outer wall of a closed loop are two loose parts.
- A tube has no branches. Where strokes meet, one piece goes through and the other ends beside it.
- Along an outline, letters that stand close together share a wall and become one body.
- Signs made before open as they were.
- The MCP tool list has 574,752 of the 575,000 characters its test allows, so the next addition to it will need a higher limit.
