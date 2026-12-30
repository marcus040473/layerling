# Your task: painting, part 2: smooth colour borders and mirrored painting (Discussion #3232)
Branch: `paint-smooth-and-mirror`

Discussion #3232 at henmedia/layerling is a long wish list for painting; Stefan passed it to Marcus. Part 1 (preview of a fill before the click, picking a colour from the model, replacing a colour everywhere) is being finished in another session on the fork's branch `paint-fill-preview`. Marcus told the author smoothing the borders comes next. Read the discussion and the whole thread first.

**Base:** start from the newest `upstream/main` and merge `origin/paint-fill-preview` into your branch, because both change the paint tool. Before you finish, fetch again and merge the newest `origin/paint-fill-preview` (or upstream, if part 1 has been taken there). Do not push to `paint-fill-preview`. Say in the PR text that it builds on part 1.

Expected:
- **Smooth the colour borders**: jagged, stair-stepped or pixelated borders between painted colours become smooth lines, without changing the body's surface. Strength adjustable; corners that are meant (a painted square, a star) stay sharp, with an adjustable angle; borders that run along a real edge of the body stay on it; thin lines and small spots do not vanish or shrink visibly; places where three colours meet stay together; no gaps and no overlaps. For the whole body, or only where one clicks or brushes. A preview before it is applied, one undo step. A sensible number of triangles afterwards: do not make the mesh much finer than needed, and say so if a limit is reached.
- **Mirrored painting**: brush, line, fill and the eraser also paint on the other side of the body, across the body's middle in X, Y or Z, one or several at once (as in Bambu Studio, Blender and others); a faint plane or second pointer shows where. Works on turned, scaled and mirrored bodies in the body's own axes; what happens on bodies that are not symmetrical is defined and sensible (the nearest surface with a matching direction within a tolerance, otherwise nothing) and explained.
- From the author's list, if they fit well and stay clean, in this order: grow or shrink a painted area by a distance in mm; removing small stray spots of colour with an adjustable size and a preview (there is "Fill gaps": extend it rather than adding a second thing); locking a colour so painting does not cover it. Do not start a separate painting workspace. Better two things excellent than five half done.
- Painted 3MF for slicers, Split by colour, and the reference image painted on bodies must work with the smoothed result; check that the slicer paint export keeps the smooth borders as fine as the format allows.
- Fast on real meshes (300,000 triangles and more) and without freezing the page.
- Both over MCP (`layerling_paint`).
Try it on real cases: a figure-like organic mesh, a low-polygon box with hand-painted shapes, a picture painted onto a plate, a name in raised letters.

Announcement: an answer in Discussion #3232 to @Romeo26222: what of the list is done now with part 1 and part 2, a before/after picture of a smoothed border and one of mirrored painting, what comes later or what already existed, proposed to Stefan (placeholder `<PR-LINK>`).
