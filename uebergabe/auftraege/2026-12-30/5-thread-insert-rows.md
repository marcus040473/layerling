# Your task: thread inserts in a row and in a circle, and a drilling jig (Discussion #3241)
Branch: `thread-insert-rows`

Discussion #3241 at henmedia/layerling, by uninteressant2026, 30 December: "You can already place them in the corners, but you can't place them around a ring or a rounded box, or in a line. In my case I'd need three in a line and then I'd like to copy them to another side of the shape, and I also would like to have a jig to drill the holes in a piece of wood or aluminium."

The tool is Thread insert (`ThreadInsertPanel.tsx`, `threadInsert.ts`, `threadInsertGeometry.ts`, `layerling_thread_insert`), with one spot or one in each of the four corners (`SpotCornerFields.tsx`, shared with the Magnet pocket tool).

Expected:
- **In a row**: number, distance (or spread evenly between two margins), direction along or across the face or at an angle, centred or from the picked spot. Three in a line must be a matter of seconds.
- **In a circle**: number, diameter, start angle, part of a circle; centre on the picked spot or, with one click, on the middle of the face or of a round hole or outer edge (a ring, a flange, the rim of a tube: suggest the diameter in the middle of the ring's wall).
- **Along the edge**, for a rounded box: a set distance from the outer edge, evenly spread, going round the corners. The Hole pattern tool has "Along the edge" already: reuse its code.
- **The same on another side**: also on the opposite face, or on another face clicked, with the same distances. Row and circle also on the outside wall of a cylinder or tube, where single spots are already possible (round the wall, along the axis).
- The marks for all spots are shown in the view before applying, green or red each, with the reason; spots that do not fit can be left out or block, as the tool does for the corners now. One undo step for all.
- **The Magnet pocket tool gets the same** row, circle and edge, since it shares the fields, if this stays clean.
- **Drilling jig**: from the same spots a separate plate: guide holes for the drill (diameter chosen; for wood or metal screws, with a table of the usual core and clearance holes for M2 to M8 and inch), plate thickness, a stop edge on one or two sides so it lies against the workpiece's edge in the right place, marks for the middle, an optional larger hole for a metal drill bushing, size and drill engraved, holes to clamp or screw it on. For spots on a round wall or a flat ring, a plate with a centring pin or edge, if it comes out well. It must be possible to make the jig without cutting holes into the body, and from spots made earlier if the program can know them. Consider whether holes made with Hole pattern should be able to get a jig too; do it if it is small.
- Jig and holes are exact CAD, in STEP. All of it over MCP.
- What was possible before works unchanged, the panel stays easy: one spot remains the default.

Announcement: an answer in Discussion #3241 to @uninteressant2026: thanks, what works now, matched to the three wishes (row, other side, jig; and circle and rounded box), a picture, that it is proposed to Stefan (placeholder `<PR-LINK>`).
