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
export function offsetInwards({ radiusAt, zs, columns, turnAt, wall, finer = 1, meshSplit = false }) {
  const step = (2 * Math.PI) / columns
  const field = new Float64Array(zs.length * columns)
  const turns = zs.map((z) => turnAt(z))
  const rowAt = new Map()
  let widest = 0, narrowest = Infinity
  zs.forEach((z, i) => {
    rowAt.set(z, i)
    const rowTurn = meshSplit ? 0 : turns[i]
    for (let j = 0; j < columns; j++) {
      const r = radiusAt((2 * Math.PI * j) / columns + rowTurn, z)
      field[i * columns + j] = r
      if (r > widest) widest = r
      if (r < narrowest) narrowest = r
    }
  })
  const dz = (zs[zs.length - 1] - zs[0]) / (zs.length - 1)
  let maxTurnRate = 0
  for (let i = 1; i < zs.length; i++) {
    const rate = Math.abs(turns[i] - turns[i - 1]) / (zs[i] - zs[i - 1])
    if (rate > maxTurnRate) maxTurnRate = rate
  }
  const cell = Math.min(Math.max(1, narrowest) * step, dz / Math.hypot(1, widest * maxTurnRate))
  const half = Math.min(LEVELS[1] >> 1, Math.max(LEVELS[0] >> 1, Math.ceil(wall / cell)))
  const angles = Array.from({ length: 2 * half + 1 }, (_, k) => (REACH * (k - half)) / half)
  const sines = angles.map(Math.sin), cosines = angles.map(Math.cos)

  // The least radius within `reachColumns` columns of each grid point: a level that cannot come further in than what was
  // found already is left out, which changes nothing but the time.
  const reachColumns = Math.min(columns >> 1, Math.ceil(wall / (Math.max(1, widest / 2) * step)) + 2)
  const least = new Float64Array(field.length)
  for (let i = 0; i < zs.length; i++) {
    const base = i * columns
    const queue = new Int32Array(columns + 2 * reachColumns + 1)
    const valueAt = (j) => field[base + ((j + columns) % columns)]
    let head = 0, tail = 0
    for (let j = -reachColumns; j < columns + reachColumns; j++) {
      const r = valueAt(j)
      while (tail > head && valueAt(queue[tail - 1]) >= r) tail--
      queue[tail++] = j
      const middle = j - reachColumns
      if (middle < 0) continue
      while (queue[head] < middle - reachColumns) head++
      least[base + middle] = valueAt(queue[head])
    }
  }
  /** The least radius round `theta` on a level, or 0 where the samples reach further than `least` was taken. */
  const leastAt = (level, theta, span) => {
    if (span / step + 1 > reachColumns) return 0
    let j = Math.floor((theta - level.turn) / step) % columns
    if (j < 0) j += columns
    return Math.min(least[level.low * columns + j], least[level.high * columns + j])
  }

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
      const turn = meshSplit ? 0 : turns[low] + (turns[high] - turns[low]) * share
      levels.push({ low, high, share, turn, reach: wall * cosines[k] })
    }
    return levels
  }
  /** The measured wall at a level, interpolated along the grid's own turn between two rows (or its actual triangles when meshSplit). */
  const outerAt = (level, theta) => {
    const x = (theta - level.turn) / step
    const whole = Math.floor(x), f = x - whole
    let j = whole % columns
    if (j < 0) j += columns
    const k = j + 1 === columns ? 0 : j + 1
    if (level.share <= 0) {
      const base = level.low * columns
      return field[base + j] + (field[base + k] - field[base + j]) * f
    }
    if (level.share >= 1) {
      const base = level.high * columns
      return field[base + j] + (field[base + k] - field[base + j]) * f
    }
    const lowBase = level.low * columns, highBase = level.high * columns
    const r00 = field[lowBase + j], r01 = field[lowBase + k]
    const r10 = field[highBase + j], r11 = field[highBase + k]
    if (meshSplit) {
      // Exact outer mesh quad split along diagonal (j, low) -> (k, high).
      const s = level.share
      return f >= s ? r00 + f * (r01 - r00) + s * (r11 - r01) : r00 + s * (r10 - r00) + f * (r11 - r10)
    }
    const low = r00 + (r01 - r00) * f
    const high = r10 + (r11 - r10) * f
    return low * (1 - level.share) + high * level.share
  }
  const atPoint = (thetaVal, zVal) => {
    let low = 0, high = zs.length - 1
    while (high - low > 1) {
      const mid = (low + high) >> 1
      if (zs[mid] <= zVal) low = mid
      else high = mid
    }
    const share = Math.min(1, Math.max(0, (zVal - zs[low]) / (zs[high] - zs[low])))
    const turn = meshSplit ? 0 : turns[low] + (turns[high] - turns[low]) * share
    return outerAt({ low, high, share, turn, reach: 0 }, thetaVal)
  }
  const at = (theta, z) => {
    const rows = levelsAt(z)
    const middle = rows.find((level) => level.reach === wall) ?? rows[0]
    const around = Math.max(1, outerAt(middle, theta))
    // Use exact cylindrical polar distance where wall is a sizeable share of the radius (narrow bowl/neck, thick wall).
    const polar = wall > 0.08 * around
    const innerRef = polar ? Math.max(1, around - wall) : around
    let inner = Infinity
    for (let n = -1; n < rows.length; n++) {
      // The level of the point itself first: it mostly decides, and the others can then be left out.
      const level = n < 0 ? middle : rows[n]
      if (n >= 0 && level === middle) continue
      const h = level.reach
      if (polar) {
        const span = Math.min(Math.PI / 2, h / innerRef)
        if (leastAt(level, theta, span) * Math.cos(span) - h >= inner) continue
        for (let k = 0; k < angles.length; k++) {
          const dtheta = span * sines[k]
          const rOut = outerAt(level, theta + dtheta)
          const s = rOut * Math.sin(dtheta)
          if (Math.abs(s) < h) {
            const r = rOut * Math.cos(dtheta) - Math.sqrt(h * h - s * s)
            if (r < inner) inner = r
          }
        }
      } else {
        if (leastAt(level, theta, h / around) - h >= inner) continue
        for (let k = 0; k < angles.length; k++) {
          const r = outerAt(level, theta + (h * sines[k]) / around) - h * cosines[k]
          if (r < inner) inner = r
        }
      }
    }
    // When the outer wall is sliced finer than the inner mesh (Voronoi, finer > 1), guard every adjacent inner mesh quad
    // against sub-grid grooves inside the quad or along its edges without thickening smooth sloped flanks.
    const meshStep = step * finer, dx = around * meshStep
    const meshDz = dz * finer
    if (finer > 1) {
      const rA = outerAt(middle, theta)
      const zMin = zs[0], zMax = zs[zs.length - 1]
      for (const su of [-1, 1]) {
        const rB = outerAt(middle, theta + su * meshStep)
        for (let a = 1; a < finer; a++) {
          const u = a / finer, tm = theta + su * u * meshStep
          const rM = outerAt(middle, tm)
          if (rM < (1 - u) * rA + u * rB - 0.01) {
            const cap = rM - wall + (0.025 * wall) / (1 - u)
            if (cap < inner) inner = cap
          }
        }
      }
      for (const sv of [-1, 1]) {
        const zEnd = z + sv * meshDz
        if (zEnd < zMin || zEnd > zMax) continue
        const rC = atPoint(theta, zEnd)
        for (let b = 1; b < finer; b++) {
          const v = b / finer, zm = z + sv * v * meshDz
          const rM = atPoint(theta, zm)
          if (rM < (1 - v) * rA + v * rC - 0.01) {
            const cap = rM - wall + (0.025 * wall) / (1 - v)
            if (cap < inner) inner = cap
          }
        }
        for (const su of [-1, 1]) {
          const rB = outerAt(middle, theta + su * meshStep)
          const rD = atPoint(theta + su * meshStep, zEnd)
          for (let a = 1; a < finer; a++) {
            const u = a / finer, tm = theta + su * u * meshStep
            for (let b = 1; b < finer; b++) {
              const v = b / finer, zm = z + sv * v * meshDz
              const rM = atPoint(tm, zm)
              const rPlane = (1 - u) * (1 - v) * rA + u * (1 - v) * rB + (1 - u) * v * rC + u * v * rD
              if (rM < rPlane - 0.01) {
                const cap = rM - wall + (0.025 * wall) / ((1 - u) * (1 - v))
                if (cap < inner) inner = cap
              }
            }
          }
        }
      }
    }
    // When a mesh column or row is wider than the wall, a straight chord between two grid points can cut across a
    // sharp concave corner at the neighbour: keep the chord away without thickening smooth flanks.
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
    if (meshDz > wall || (finer > 1 && maxTurnRate > 0 && meshDz > 0.7 * wall)) {
      const r0 = outerAt(middle, theta)
      for (const side of [-1, 1]) {
        const z1 = z + side * meshDz
        if (z1 < zs[0] || z1 > zs[zs.length - 1]) continue
        let r1 = atPoint(theta, z1)
        if (finer > 1) {
          for (let m = 1; m <= 4 * finer + 4; m++) {
            const zm = Math.min(zs[zs.length - 1], Math.max(zs[0], z + side * m * 0.25 * dz))
            r1 = Math.min(r1, atPoint(theta, zm))
          }
        }
        if (r1 >= r0) continue
        const z2 = Math.min(zs[zs.length - 1], Math.max(zs[0], z + 2 * side * meshDz))
        const r2 = atPoint(theta, z2)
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
