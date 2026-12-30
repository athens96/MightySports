// The inset is an independent broadcast graphic. It can corroborate a
// pitch already detected from motion, never trigger or extend a ball path.
// All coordinates here are on the 960 × 540 motion frame.
import { width } from './field.mjs'

const cellsWide = 40,
  cellsHigh = 48
function separations(light, x, y, dark) {
  let edges = 0,
    n = 0
  // Require both outer sides of the translucent broadcast panel as well
  // as the central grid. Reject partial coverage by another video inset.
  for (let j = -21; j < 39; j += 4) {
    const k = (y + j) * width + x
    if (light[k - 42] - light[k - 34] > 16) edges++
    if (light[k + 81] - light[k + 74] > 16) edges++
    if (j < 0) continue
    const left = light[k + 3] - light[k - 5]
    const right = light[k + 36] - light[k + 44]
    if (dark ? left < -8 && right < -8 : left > 26 && right > 26) n++
  }
  if (edges < 15 || n < 7) return false
  if (dark) {
    // The dark design has a fine crosshair, not a solid black mask.
    for (const line of [16, 32]) {
      let lines = 0
      for (let i = 3; i < 38; i += 3) {
        const k = (y + line) * width + x + i
        if (
          Math.max(light[k - width], light[k], light[k + width]) -
            (light[k - 4 * width] + light[k + 4 * width]) / 2 >
          14
        )
          lines++
      }
      if (lines < 8) return false
    }
  }
  return true
}

export function zoneLayout(light) {
  // Look for a registered pair of vertical edges in the lower right,
  // independent of individual ball or player detections.
  let best = 0,
    left,
    dark
  for (let x = 802; x <= 846; x++) {
    let delta = 0,
      good = 0,
      low = 0
    for (let y = 381; y <= 407; y += 3) {
      const k = y * width + x
      const l = light[k + 1] - light[k - 2],
        r = light[k + 38] - light[k + 41]
      if (l > 25 && r > 25) good++
      if (l < -8 && r < -8) low++
      delta += l + r + light[k] - light[k - 1] + light[k + 39] - light[k + 40]
    }
    if ((good < 6 && low < 6) || Math.abs(delta) <= best) continue
    left = x
    best = Math.abs(delta)
    dark = delta < 0
  }
  if (left == null) return
  best = 0
  let top
  for (let y = 353; y <= 391; y++) {
    let delta = 0,
      good = 0
    for (let x = left + 2; x < left + 40; x += 3) {
      const k = y * width + x,
        b = k + 48 * width
      const u = light[k + width] - light[k - 2 * width],
        v = light[b - 2 * width] - light[b + width]
      if (dark ? u < -9 && v < -9 : u > 22 && v > 22) good++
      delta += u + v + light[k] - light[k - width] + light[b - width] - light[b]
    }
    const score = dark ? -delta : delta
    if (good < 8 || score <= best) continue
    best = score
    top = y
  }
  if (top != null && separations(light, left, top, dark))
    return { left, top, width: cellsWide, height: cellsHigh, dark }
}

// Compare a small patch with its own recent history. The graphic flashes,
// contracts and then stays in one place while play continues behind it.
const size = 118
const radius = 37
function sample(light, grid) {
  const image = new Uint8Array(size * size)
  for (let i = 0, k = (grid.top - radius) * width + grid.left - radius; i < size; i++, k += width)
    image.set(light.subarray(k, k + size), i * size)
  return image
}
function change(a, b) {
  const dx = b.left - a.left,
    dy = b.top - a.top,
    offset = dy * size + dx
  const points = []
  let changed = 0
  for (let y = 2; y < size - 2; y++) {
    const start = points.length
    for (let x = 3, k = y * size + x; x < size - 6; x++, k++) {
      const strength = Math.abs(b.image[k] - a.image[k + offset])
      if (strength < 27) continue
      changed++
      points.push({ x, y, strength })
    }
    // Tickers entering from below can sweep the whole row in a frame.
    if (points.length - start > 20) points.length = start
  }
  if (changed > 3800 || points.length < 7 || points.length > 360) return
  const peaks = points.filter((e) => e.strength > 60).sort((a, b) => b.strength - a.strength)
  let result
  for (const peak of peaks.slice(0, 5)) {
    let sum = 0,
      x = 0,
      y = 0,
      count = 0
    for (const q of points) {
      if (Math.abs(q.x - peak.x) > 12 || Math.abs(q.y - peak.y) > 12) continue
      sum += q.strength
      x += q.x * q.strength
      y += q.y * q.strength
      count++
    }
    if (count < 7 || sum < 600 || sum <= (result?.sum ?? 0)) continue
    x /= sum
    y /= sum
    let scatter = 0,
      near = 0,
      wx = 0,
      wy = 0
    for (const q of points) {
      const rx = q.x - x,
        ry = q.y - y,
        r = rx * rx + ry * ry
      if (r <= 64) {
        wx += rx * rx * q.strength
        wy += ry * ry * q.strength
        near += q.strength
      } else if (r <= 400) scatter += q.strength
    }
    if (
      near < sum * 0.8 ||
      scatter > near * 0.45 ||
      Math.min(wx, wy) < near * 0.65 ||
      Math.min(wx, wy) < Math.max(wx, wy) * 0.13
    )
      continue
    // A disappearing marker (often the first frame of a new batter)
    // makes the same compact difference, but removes edge detail.
    const cx = Math.round(x),
      cy = Math.round(y)
    if (!addsDetail(a.image, b.image, cx, cy, offset)) continue
    result = { x: x + b.left - radius, y: y + b.top - radius, sum }
  }
  return result
}

function addsDetail(a, b, x, y, offset) {
  let prior = 0,
    current = 0,
    pixels = 0
  for (let row = Math.max(2, y - 6); row <= Math.min(y + 6, size - 2); row++) {
    for (let col = Math.max(2, x - 6); col <= Math.min(x + 6, size - 2); col++) {
      const k = row * size + col,
        j = k + offset
      prior += Math.abs(a[j] - a[j - size]) + Math.abs(a[j] - a[j - 1])
      current += Math.abs(b[k] - b[k - size]) + Math.abs(b[k] - b[k - 1])
      pixels++
    }
  }
  return current > prior * 1.04 + pixels
}

// On the translucent panel a player can move behind the marker and
// dominate the difference image. Outside the bright box, also look for
// a stationary flash that shrinks to a compact, persistent light dot.
// Require the same registered panel throughout and two frames per phase.
function contracted(frames) {
  if (frames.length < 7) return
  const [before, pre, , one, two, a, b] = frames.slice(-7)
  if (
    b.dark ||
    b.ms - two.ms > 110 ||
    b.ms - two.ms < 48 ||
    [a, two, one, pre, before].some((q) => q.left !== b.left || q.top !== b.top)
  )
    return
  const img = b.image
  let best
  for (let y = 5; y < size - 5; y++) {
    for (let x = 5, k = y * size + x; x < size - 6; x++, k++) {
      const c = img[k]
      if (
        c < 124 ||
        c < img[k - 1] ||
        c < img[k + 1] ||
        c < img[k - size] ||
        c < img[k + size] ||
        (x >= radius - 3 && x <= radius + cellsWide + 2 && y >= radius - 3 && y <= radius + cellsHigh + 2)
      )
        continue
      if (
        Math.abs(c - a.image[k]) > 14 ||
        Math.min(one.image[k], two.image[k]) < c + 13 ||
        pre.image[k] > c - 10 ||
        before.image[k] > c - 26
      )
        continue
      const area = (q) => {
        const data = q.image
        let central = 0,
          edge = 0,
          lit = 0
        for (let v = -3; v <= 3; v++)
          for (let u = -3; u <= 3; u++) {
            const z = data[k + v * size + u]
            if (Math.abs(v) <= 1 && Math.abs(u) <= 1) central += z
            else edge += z
            if (z > c - 30) lit++
          }
        return { center: central / 9, edge: edge / 40, lit }
      }
      const final = area(b)
      if (c - final.edge < 38 || final.center - final.edge < 15 || final.lit < 2 || final.lit > 11) continue
      const small = area(a)
      if (
        small.center - small.edge < 15 ||
        Math.abs(final.edge - small.edge) > 12 ||
        small.lit > 11 ||
        small.lit < 2
      )
        continue
      if (
        [one, two].some((q) => {
          const large = area(q)
          return (
            large.center < final.center + 15 ||
            large.edge < final.edge + 12 ||
            large.center - large.edge < 12 ||
            large.lit < Math.max(17, final.lit * 2)
          )
        })
      )
        continue
      if (best && Math.hypot(x - best.x, y - best.y) > 3) return
      const score = c + final.center - final.edge
      if (!best || score > best.score) best = { x, y, score }
    }
  }
  if (best) return { x: b.left + best.x - radius, y: b.top + best.y - radius, at: two.ms, confirmed: b.ms }
}

// Some broadcasts draw a large, hollow ring before it contracts. The
// ring itself can cover the corner used to register the box. Require a
// previously registered box and visible portions of all four sides.
// Never feed an inferred grid into the pose or pitch search.
function remainingGrid(light, { left, top }) {
  let l = 0,
    r = 0,
    u = 0,
    b = 0
  for (let x = 2; x < 39; x += 2) {
    const k = top * width + left + x
    if (light[k + 3 * width] - light[k - 4 * width] > 20) u++
    if (light[k + 44 * width] - light[k + 51 * width] > 20) b++
  }
  for (let y = 2; y < 47; y += 2) {
    const k = (top + y) * width + left
    if (light[k + 3] - light[k - 4] > 20) l++
    if (light[k + 36] - light[k + 43] > 20) r++
  }
  return l >= 11 && r >= 11 && u >= 9 && b >= 9
}
const ringOffsets = (stride) =>
  Array.from({ length: 24 }, (_, i) => {
    const angle = (i * Math.PI) / 12
    return [7, 8, 9, 3, 12].map(
      (r) => Math.round(Math.sin(angle) * r) * stride + Math.round(Math.cos(angle) * r)
    )
  })
const directions = ringOffsets(width),
  samples = ringOffsets(size)
function ring(light, base, prior) {
  const x0 = base.left - radius,
    y0 = base.top - radius
  let best
  for (let y = 12; y < size - 12; y++)
    for (let x = 12; x < size - 12; x++) {
      if (prior && (Math.abs(x + x0 - prior.x) > 2 || Math.abs(y + y0 - prior.y) > 2)) continue
      const k = (y + y0) * width + x + x0,
        h = y * size + x
      if (
        light[k - 8] - base.image[h - 8] < 27 ||
        light[k + 8] - base.image[h + 8] < 27 ||
        light[k - 8 * width] - base.image[h - 8 * size] < 27 ||
        light[k + 8 * width] - base.image[h + 8 * size] < 27
      )
        continue
      let strong = 0,
        score = 0
      for (let d = 0; d < directions.length; d++) {
        const delta = (i) => light[k + directions[d][i]] - base.image[h + samples[d][i]]
        const band = Math.max(delta(0), delta(1), delta(2))
        const contrast = band - Math.max(delta(3), delta(4))
        if (band >= 30 && contrast >= 24) strong++
        score += Math.min(128, contrast)
      }
      if (strong < 20 || score < 24 * 42) continue
      if (best && Math.hypot(best.x - x - x0, best.y - y - y0) > 4) return
      if (!best || score > best.score) best = { x: x + x0, y: y + y0, score }
    }
  return best
}

export class ZonePanel {
  constructor() {
    this.reset()
  }
  reset() {
    this.frames = []
    this.previous = null
    this.last = -Infinity
    this.annulus = null
  }
  flash(ms, light, grid) {
    const prev = this.annulus
    this.annulus = null
    const base = prev?.base ?? this.frames[0]
    if (
      !base ||
      base.dark ||
      ms - this.last < 750 ||
      ms - base.ms < 95 ||
      ms - base.ms > 360 ||
      (prev
        ? ms <= prev.ms || ms - prev.ms > 110
        : this.frames.length < 3 || ms - this.frames.at(-1).ms > 100) ||
      (grid && (grid.dark || Math.abs(grid.top - base.top) > 1 || Math.abs(grid.left - base.left) > 1)) ||
      (!grid && !remainingGrid(light, base))
    )
      return
    const spot = ring(light, base, prev)
    if (!spot) return
    const { x, y } = spot
    if (!prev) {
      this.annulus = { base, x, y, ms }
      return
    }
    return {
      left: base.left,
      top: base.top,
      width: cellsWide,
      height: cellsHigh,
      dark: false,
      x: Math.round((prev.x + x) / 2),
      y: Math.round((prev.y + y) / 2),
      at: prev.ms,
      confirmed: ms
    }
  }
  read(ms, light) {
    const grid = zoneLayout(light)
    const halo = this.flash(ms, light, grid)
    if (!grid) {
      this.previous = null
      this.frames = []
      if (halo) this.last = ms
      return halo
    }
    const prior = this.frames.at(-1)
    if (
      prior &&
      (prior.dark !== grid.dark ||
        Math.abs(prior.left - grid.left) > 1 ||
        Math.abs(prior.top - grid.top) > 1 ||
        ms <= prior.ms ||
        ms - prior.ms > 140)
    )
      this.reset()
    const current = { ...grid, ms, image: sample(light, grid) }
    this.frames.push(current)
    while (this.frames.length > 13 || ms - this.frames[0].ms > 230) this.frames.shift()
    if (halo) {
      this.last = ms
      this.previous = null
      return halo
    }
    if (ms - this.last < 750 || ms - this.frames[0].ms < 95) return
    const spot = change(this.frames[0], current)
    const prev = this.previous
    if (spot) this.previous = { ...spot, ms }
    const stable = spot && prev && ms - prev.ms <= 110 && Math.hypot(prev.x - spot.x, prev.y - spot.y) <= 3.4
    const mark = stable
      ? {
          x: Math.round((prev.x + spot.x) / 2),
          y: Math.round((prev.y + spot.y) / 2),
          at: prev.ms,
          confirmed: ms
        }
      : contracted(this.frames)
    if (!mark) return
    this.last = ms
    this.previous = null
    return { ...grid, ...mark }
  }
}
