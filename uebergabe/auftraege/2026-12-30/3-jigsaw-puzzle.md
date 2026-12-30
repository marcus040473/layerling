# Your task: puzzle (cut a flat body or picture into jigsaw pieces)
Branch: `jigsaw-puzzle`

Any flat body becomes a jigsaw puzzle: a plate, a heart, a name sign, an imported outline, a plate with a picture painted on it (the reference image tool can paint a picture onto bodies; painted colours must stay on the pieces) or with raised text.

Expected at least:
- A tool on the selected body: number of pieces across and up (and how many that makes, how large each is), play between the pieces (starting from the printer's measured play), size and shape of the tabs, how irregular they are, "another layout" (a seed) so every puzzle differs, and a live preview of the cut lines on the body before applying.
- Classic round tabs that really hold and really go together: neck narrower than head, no sharp points, no two tabs running into each other or into the border, no sliver pieces. For bodies that are not rectangles: pieces at the border that would be tiny or fall into several parts are joined to a neighbour. Test this on many shapes and seeds automatically: number of pieces, every piece one closed body, area of all pieces plus gaps equals the plate, the play is what was set, every piece can be taken out.
- Holes in the body, rounded corners, groups, a body with raised or engraved parts, painted bodies, turned bodies.
- Result: every piece its own body, together as one group or bundle, in place (the gap lets them print together at once) or spread out. One step for undo.
- Optional: a tray with a rim that the puzzle lies in (with the play), and the picture's outline in its floor as a help. Optional: numbers on the back of the pieces. Do them if they come out well.
- Exact CAD pieces with real faces in STEP where the body is exact. Reasonable time for large counts (for example 10 × 15 pieces); say from which count on it is slow or limit it sensibly.
Look at the Split tool (its interlocking and dovetail cuts, by colour), the Gridfinity plate's puzzle tabs and Cut out for what can be reused, and decide whether this is a mode of Split or a tool of its own: a user looking for "puzzle" must find it (search words, command palette).
Children: a hint in the guide that small pieces are nothing for children under 3.

Announcement: a new discussion in the category "Ideas" with a title and text in the manner of discussion #2427 ("Tool insert: a tray with a pocket for every tool, made from a photo"): what it is, a picture, how it works in a few steps, what one can set, tips, and a friendly question for feedback and printed results.
