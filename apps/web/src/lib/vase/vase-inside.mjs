// @ts-check
/**
 * The inner wall of a hollow vase that carries the pattern too (setting innerShape 'muster', Discussion #3246): the
 * outer wall with its pattern, set in by the wall's thickness measured straight through the wall, whichever way the
 * pattern leans there. So the wall is equally thick on a rib, on its flank and in a groove.
 */

/** Samples up and down (and sideways) a ball of the wall's thickness is looked at with, at least and at most. */
const LEVELS = [9, 17]
/** The outermost sample, as an angle on the ball: flanks up to this steep keep their full thickness. */
const REACH = (80 * Math.PI) / 180

/**
 * The outer wall set in by `wall` mm. It is measured once on a grid - `columns` round, at the heights `zs`, each row
 * turned by `turnAt(z)` like the rows of the wall's mesh - and is straight between two grid points, as the mesh is.
 * `at(theta, z)` is the radius furthest out that a ball of the wall's thickness round it still leaves inside the wall:
 * a groove too narrow for the ball closes on the inside instead of leaving the wall too thin. `row(z)` hands back the
 * measured outer radii of a grid row, or null where there is none at that height.
 */
export function offsetInwards({ radiusAt, zs, columns, turnAt, wall }) {
  const step = (2 * Math.PI) / columns
  const field = new Float64Array(zs.length * columns)
  const turns = zs.map((z) => turnAt(z))
  const rowAt = new Map()
  let widest = 0
  zs.forEach((z, i) => {
    rowAt.set(z, i)
    for (let j = 0; j < columns; j++) {
      const r = radiusAt(step * j + turns[i], z)
      field[i * columns + j] = r
      if (r > widest) widest = r
    }
  })
  const cell = Math.min(widest * step, (zs[zs.length - 1] - zs[0]) / (zs.length - 1))
  const half = Math.min(LEVELS[1] >> 1, Math.max(LEVELS[0] >> 1, Math.ceil(wall / cell)))
  const angles = Array.from({ length: 2 * half + 1 }, (_, k) => (REACH * (k - half)) / half)
  const sines = angles.map(Math.sin), cosines = angles.map(Math.cos)

  // The rows a height looks at are the same for the whole row of the wall that is asked there.
  let lastZ = NaN
  /** @type {{ low: number, high: number, share: number, reach: number }[]} */
  let levels = []
  const levelsAt = (z) => {
    if (z === lastZ) return levels
    lastZ = z
    levels = []
    for (let k = 0; k < angles.length; k++) {
      const at = z + wall * sines[k]
      // Above the rim and below the bed there is no wall to keep away from.
      if (k !== half && (at < zs[0] || at > zs[zs.length - 1])) continue
      let low = 0, high = zs.length - 1
      while (high - low > 1) {
        const mid = (low + high) >> 1
        if (zs[mid] <= at) low = mid
        else high = mid
      }
      const share = Math.min(1, Math.max(0, (at - zs[low]) / (zs[high] - zs[low])))
      levels.push({ low, high, share, reach: wall * cosines[k] })
    }
    return levels
  }
  /** The measured wall at a grid row between two columns. */
  const between = (i, theta) => {
    const x = (theta - turns[i]) / step
    const whole = Math.floor(x), f = x - whole
    let j = whole % columns
    if (j < 0) j += columns
    const a = field[i * columns + j], b = field[i * columns + (j + 1 === columns ? 0 : j + 1)]
    return a + (b - a) * f
  }
  const outerAt = (level, theta) => {
    const low = level.share < 1 ? between(level.low, theta) : 0
    return level.share <= 0 ? low : low * (1 - level.share) + between(level.high, theta) * level.share
  }
  const at = (theta, z) => {
    const rows = levelsAt(z)
    const middle = rows.find((level) => level.reach === wall) ?? rows[0]
    const around = Math.max(1, outerAt(middle, theta))
    let inner = Infinity
    for (const level of rows) {
      for (let k = 0; k < angles.length; k++) {
        const r = outerAt(level, theta + (level.reach * sines[k]) / around) - level.reach * cosines[k]
        if (r < inner) inner = r
      }
    }
    return inner
  }
  const row = (z) => {
    const i = rowAt.get(z)
    return i === undefined ? null : field.subarray(i * columns, (i + 1) * columns)
  }
  return { at, row }
}
