# Your task: photo as a glowing picture (lithophane)
Branch: `lithophane`

From a photo, layerling makes a thin plate whose thickness follows the picture: held against light, the photo appears. Flat, curved, or closed round as a lamp. This is one of the most popular things people print, and Layerling already has a picture frame and lamp shades it should go with.

What Marcus wants people to be able to do: load a photo, see at once what it will look like lit, choose the form, print.

Expected at least:
- Load a photo (jpg, png, webp; also dropped in), crop or keep its proportions, turn it, mirror, brightness, contrast, invert (negative). The picture is kept in the design so it can be changed later, at a sensible stored size. Look at how the reference image, painting a picture onto bodies and the tool insert handle photos.
- A preview of the lit picture beside the settings: what the light will look like, worked out from the thicknesses, not only the grey plate.
- Forms: flat; curved (an arc, angle adjustable, stands by itself); round lamp (all the way round, seam handled cleanly); if it comes out well also a dome or other lamp form. Width and height in mm, thinnest and thickest spot, a border/frame, detail level. Research good defaults (thinnest about 0.6 to 0.8 mm, thickest about 2.5 to 3 mm, printed standing, white, 100 % infill) and how brightness relates to thickness (light falls off roughly exponentially with thickness, so a linear mapping makes midtones too dark): offer the mapping that looks right.
- Fits what is there: a size that goes into the Picture frame's opening with one click or a clear setting, and for the lamp a foot or ring that takes a tea light (LED) or a common lamp holder, or fits the existing lamp shade parts. A stand or feet for the flat one.
- Sensible triangle counts with large photos; computing must not freeze the page (worker or the way neighbours do it). The mesh is closed and passes the print check. A photo surface as exact CAD is not sensible; say so plainly, but make the plain parts (border, stand, ring) exact where they are separate bodies.
- Print hints: standing, white filament, layer height.
Decide whether a shape in the library, a tool, or both is the natural place, by how neighbours do it.
For test photos: make your own (rendered or drawn scenes with a real photo's tones: portrait-like shading, landscape gradients, noise), or public-domain pictures whose licence you checked; name the source in the text file.

Announcement: a new discussion in the category "Ideas" with a title and text in the manner of discussion #2427 ("Tool insert: a tray with a pocket for every tool, made from a photo"): what it is, a picture, how it works in three steps, what one can set, tips for printing, and a friendly question for feedback and printed results.
