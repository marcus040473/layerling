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
export function offsetInwards({ radiusAt, zs, columns, turnAt, wall, finer = 1 }) {
  const step = (2 * Math.PI) / columns
  const field = new Float64Array(zs.length * columns)
  const turns = zs.map((z) => turnAt(z))
  const rowAt = new Map()
  let widest = 0
  zs.forEach((z, i) => {
    rowAt.set(z, i)
    for (let j = 0; j < columns; j++) {
      const r = radiusAt((2 * Math.PI * j) / columns + turns[i], z)
      field[i * columns + j] = r
      if (r > widest) widest = r
    }
  })
  const dz = (zs[zs.length - 1] - zs[0]) / (zs.length - 1)
  let maxTurnRate = 0
  for (let i = 1; i < zs.length; i++) {
    const rate = Math.abs(turns[i] - turns[i - 1]) / (zs[i] - zs[i - 1])
    if (rate > maxTurnRate) maxTurnRate = rate
  }
  const cell = Math.min(widest * step, dz / Math.hypot(1, widest * maxTurnRate))
  const half = Math.min(LEVELS[1] >> 1, Math.max(LEVELS[0] >> 1, Math.ceil(wall / cell)))
  const angles = Array.from({ length: 2 * half + 1 }, (_, k) => (REACH * (k - half)) / half)
  const sines = angles.map(Math.sin), cosines = angles.map(Math.cos)

  // The rows a height looks at are the same for the whole row of the wall that is asked there.
  let lastZ = NaN
  /** @type {{ low: number, high: number, share: number, turn: number, reach: number }[]} */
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
      const turn = turns[low] + (turns[high] - turns[low]) * share
      levels.push({ low, high, share, turn, reach: wall * cosines[k] })
    }
    return levels
  }
  /** The measured wall at a level, interpolated along the grid's own turn between two rows. */
  const outerAt = (level, theta) => {
    const x = (theta - level.turn) / step
    const whole = Math.floor(x), f = x - whole
    let j = whole % columns
    if (j < 0) j += columns
    const k = j + 1 === columns ? 0 : j + 1
    let low = 0
    if (level.share < 1) {
      const base = level.low * columns
      low = field[base + j] + (field[base + k] - field[base + j]) * f
    }
    if (level.share <= 0) return low
    const base = level.high * columns
    const high = field[base + j] + (field[base + k] - field[base + j]) * f
    return low * (1 - level.share) + high * level.share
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
    // When a mesh column or row is wider than the wall, a straight chord between two grid points can cut across a
    // sharp concave corner at the neighbour: keep the chord away without thickening smooth flanks.
    const meshStep = step * finer, dx = around * meshStep
    if (dx > wall) {
      const r0 = outerAt(middle, theta)
      for (const side of [-1, 1]) {
        const r1 = outerAt(middle, theta + side * meshStep)
        if (r1 >= r0) continue
        const r2 = outerAt(middle, theta + 2 * side * meshStep)
        const s2 = Math.max(0, (r1 - r2) / dx)
        const g = Math.hypot(1, s2)
        const cap = r1 - wall * g + dx * Math.sqrt((g / 0.85) ** 2 - 1)
        if (cap < inner) inner = cap
      }
    }
    const meshDz = dz * finer
    if (meshDz > wall || (finer > 1 && maxTurnRate > 0 && meshDz > 0.7 * wall)) {
      const atZ = (zVal) => {
        let low = 0, high = zs.length - 1
        while (high - low > 1) {
          const mid = (low + high) >> 1
          if (zs[mid] <= zVal) low = mid
          else high = mid
        }
        const share = Math.min(1, Math.max(0, (zVal - zs[low]) / (zs[high] - zs[low])))
        const turn = turns[low] + (turns[high] - turns[low]) * share
        return outerAt({ low, high, share, turn, reach: 0 }, theta)
      }
      const r0 = outerAt(middle, theta)
      for (const side of [-1, 1]) {
        const z1 = z + side * meshDz
        if (z1 < zs[0] || z1 > zs[zs.length - 1]) continue
        let r1 = atZ(z1)
        if (finer > 1) {
          for (let m = 1; m <= 4 * finer + 4; m++) {
            const zm = Math.min(zs[zs.length - 1], Math.max(zs[0], z + side * m * 0.25 * dz))
            r1 = Math.min(r1, atZ(zm))
          }
        }
        if (r1 >= r0) continue
        const z2 = Math.min(zs[zs.length - 1], Math.max(zs[0], z + 2 * side * meshDz))
        const r2 = atZ(z2)
        const s2 = Math.max(0, (r1 - r2) / meshDz)
        const cap = r1 - wall * Math.hypot(1, s2) + meshDz * s2
        if (cap < inner) inner = cap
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
