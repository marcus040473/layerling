**Title:** Surface texture evenly spread over a ball: cells, honeycomb, bumps, hammered and topographic as large at the top as round the middle

**Posted:** https://github.com/henmedia/layerling/pull/2529 (8 December 2026, branch `claude/wizardly-cerf-npt8p8`)

## Summary

- A user textured a ball with cells and found the pattern getting worse towards the top, with no way to keep it in proportion up there. Round an axis that cannot be helped: one turn near the pole is a fraction of the turn round the middle, so the cells are squeezed and meet at the top in a star of slivers.
- New way to lay a pattern on, beside "Around an axis", "All round" and "Flat": **Evenly spread** (`projection: "even"`). Points are spread evenly over the body's own surface and the cells, bumps or dents lie round them in space, so a cell at the top is as large as one round the middle. It is for the patterns without a direction: honeycomb, bumps, cells, hammered and topographic. Another pattern asked for with it is laid as `auto`.
- The points (`surfaceTextureSites.ts`): scattered by area, thinned so none lies close to another, the same again for the same seed. A thin wall's two sides are kept apart by the way they face. Honeycomb and bumps are relaxed to even spacing; on a ball-like body they start from a divided icosahedron, so a honeycomb comes out as on a football and bumps as on a golf ball. Contour lines need no points: they are the lines of a land in space, at the same density as in the plane.
- Cells and honeycomb are cut along their joints in space the way `sliceCells` cuts them in the pattern's plane (borders, corner lines, profile levels): the border between two cells is the plane halfway between their points, and the distance to it is linear along any edge. Bumps are refined as all round and then cut round their rims (a flat top round its border too).
- Inspector: the choice is offered only for those five patterns and hides what does not count for it (axis, bump rows, the edge to a top). Name and hint in all 27 languages, a paragraph in the guide in all 27 languages.
- MCP: `projection` takes `even`, described in the tool and in the three skill copies; the result's `texture.spacing` is the spacing as made.

![Cells on a ball seen from above: around an axis and evenly spread](https://raw.githubusercontent.com/marcus040473/layerling/7be1f0cf8a12f1b911817cb0295595f81143fe79/surface-texture-even/cells-top.png)

![Honeycomb, bumps, hammered and topographic on a ball seen from above, both ways](https://raw.githubusercontent.com/marcus040473/layerling/7be1f0cf8a12f1b911817cb0295595f81143fe79/surface-texture-even/other-patterns-top.png)

## Testing

- [x] `npm run typecheck`
- [x] `npm test`
- [x] `npm run test:e2e`, `npm run guide`, `npm run i18n:status`
- [x] Manually tested the affected workflow: a 45 mm ball in the editor, each of the five patterns laid round the axis and evenly, changed, taken off again; a ball of 120 mm at 3 mm spacing for time.
- New tests in `tests/unit/surfaceTextureEven.test.ts` (density at the top against the middle for both ways, the football, bumps, seeds, thin walls, closed meshes, joints and rims cut exactly, the tool's description) and one in `tests/e2e/surfaceTexturePanel.e2e.ts` (the card).

## Notes

- `auto` is unchanged: it never picks "even", so no existing design changes. Whether `auto` should pick it for these patterns on a ball is your call.
- "Top smooth to" still applies (30° by default), so the pattern reaches the top only with it at 0. The hint and the guide say so.
- On a ball-like body the number of honeycomb cells or bumps is one a divided icosahedron has (10f² + 2 or 30f² + 2), so the spacing as made can be up to about an eighth off what was asked; the result reports it.
- Half-ball bumps laid evenly have their rims cut exactly but their insides only refined, so the top of the steep wall shows steps of about 0.1 mm at 4 mm spacing. In the plane `sliceBumps` lays a bump's inside anew; doing that on a curved surface is a larger step I left out.
- Time on a 120 mm ball at 3 mm spacing (5,800 cells): honeycomb 21 s against 8 s round the axis, cells 18 s against 15 s, bumps 8 s against 11 s. The points are kept while spacing and seed stay.
