# Your task: wrong colours in the 3MF file (bug)
Branch: `export-colours-loose-hole`

Found on 30 December while fixing something else (open PR #3242 of Marcus, branch `group-colours-merged-bodies` in the fork), and there before it. From its notes: "a loose hole, not in the group, through a Multicolor group that is already cut still gives wrong colours in the 3MF, on the front as well. The boolean of the export lays new triangles over the painted faces. The view is not affected."

So: a multicolour group (its parts keep their own colours), already with a hole of its own in it; then a further hole body that is not grouped, standing in it. When exporting, layerling cuts the loose hole out of each body; the exported 3MF then shows wrong colours, although the view is right.

What to do:
1. Reproduce it with a test on the exported file itself: read the 3MF back, and for sample points all over the surface compare the colour with the one the view shows. Build this check generally, it is the most useful part.
2. Find the cause and fix it at the root: the colour of every new or re-divided triangle comes from the surface it lies on, and walls of the loose hole get a defined colour (as the view shows; for groups, as PR #3242 does it).
3. Look for the same fault on neighbouring paths, and check each with the same comparison: a painted body with a loose hole; a body with a picture painted on; a merged two-colour body; a surface texture with colours; several loose holes, also touching a face or running along a colour border; two groups with one loose hole; turned, mirrored and scaled bodies; OBJ with colours; the slicer-specific paint data in the 3MF; "print directly"/send to slicer; build plates; Merge into one body and Split with a loose hole there; and grouping the loose hole after all (view and file should agree). Fix what has the same cause; report what is a different matter.
4. The exported meshes stay closed, sizes stay the same, files without colours stay byte for byte what they were or it is explained, and the export does not get noticeably slower (measure on large groups).
Start from the newest `upstream/main`. PR #3242 touches the same area (`group-colours-merged-bodies`): if it has been taken upstream, it is in your base; otherwise check that your branch and it merge cleanly and that the tests of both are green together, and say so in the PR text. Do not include its commits unless your fix really needs them.
There is no new interface here, so languages and guide are needed only if you add a text. It is a smaller task than a new feature, but do steps 1 and 3 thoroughly.
Pictures: a before/after of the exported file's colours, rendered from the 3MF, two are enough.

Announcement: a short, warm comment for the thread of PR #2758 (the user Tournesol01 writes French there and reported colours running into each other): in French, two or three sentences, that a second colour fault in the exported file was found while looking at their report and is now fixed too, proposed to Stefan (placeholder `<PR-LINK>`); with English and German translations in the text file. The coordinator decides whether it is posted.
