// A two-digit readout with a dot or ring can remain on the centre-field
// shot after the catcher has moved. Measure it independently of the ball.
// All searches use the same 960 × 540 image coordinates as the outline.
import { width } from './field.mjs'
import { platePixelTop } from './plate-pixels.mjs'
import { laterWindow } from '../public/plate-window.mjs'

const size = 192
const half = size / 2
const disk = [],
  rim = [],
  outside = []
for (let y = -6; y <= 6; y++)
  for (let x = -6; x <= 6; x++) {
    const d = x * x + y * y,
      j = y * size + x
    if (d <= 5) disk.push(j)
    if (d >= 14 && d <= 22) rim.push(j)
    if (d >= 32 && d <= 42) outside.push(j)
  }
function mean(v, k, keys) {
  let sum = 0
  for (const j of keys) sum += v[k + j]
  return sum / keys.length
}

// The narrow pair of glyphs immediately below the symbol must stay
// legible against a changing background. Their unit is not inferred.
function readout(a, b, k) {
  let all = 0,
    raised = 0
  for (const side of [-1, 1]) {
    let lit = 0,
      rows = 0,
      cols = 0,
      contrast = 0
    for (let y = 7; y <= 15; y++) {
      let best = 0
      for (let x = 1; x <= 6; x++) {
        const i = k + side * x + y * size,
          c = a[i]
        if (c < 120) continue
        const base = Math.min(a[i - 3 * side], a[i + 3 * side], a[i - 3 * size], a[i + 3 * size])
        const peak = c - base
        if (peak < 22) continue
        if (c - b[i] > 24) raised++
        lit++
        cols |= 1 << x
        if (peak > best) best = peak
      }
      if (best > 0) rows++
      contrast += Math.min(145, best)
    }
    let count = 0
    for (; cols; cols &= cols - 1) count++
    if (lit < 11 || rows < 6 || count < 3 || contrast < 285) return 0
    all += contrast / 9
  }
  return raised >= 15 ? all / 2 : 0
}

function model(type) {
  const values = []
  for (let y = -6; y <= 6; y++)
    for (let x = -6; x <= 6; x++) {
      const d = Math.hypot(x, y)
      if (d > 6.25) continue
      const v = type === 'ring' ? 1.5 - Math.abs(d - 4.28) : 4 - d
      values.push([y * size + x, Math.max(0, Math.min(v, 1))])
    }
  return normalize(values)
}
function normalize(values) {
  const mean = values.reduce((a, r) => a + r[1], 0) / values.length
  const sd = Math.sqrt(values.reduce((a, r) => a + (r[1] - mean) ** 2, 0))
  return values.map(([j, v]) => [j, (v - mean) / sd])
}
const patterns = { ring: model('ring'), dot: model('dot') }
function correlation(v, k, pattern) {
  let s = 0,
    q = 0,
    dot = 0
  for (const [j, m] of pattern) {
    const c = v[k + j]
    s += c
    q += c * c
    dot += c * m
  }
  return dot / Math.sqrt(Math.max(1, q - (s * s) / pattern.length))
}
// Small screen fonts differ by broadcaster. Only test for two glyphs.
// Never treat the best-matching pattern as a measured velocity.
const glyphs = [
  '0e11111111110e',
  '040c040404040e',
  '0e11010204081f',
  '0e11010601110e',
  '02060a121f0202',
  '1f101e0101110e',
  '0e10101e11110e',
  '1f010204040808',
  '0e11110e11110e',
  '0e11110f01010e'
]
const glyph = glyphs.map((text) => {
  const rows = text.match(/../g).map((n) => parseInt(n, 16))
  const points = []
  for (let y = -5; y <= 5; y++)
    for (let x = -3; x <= 3; x++) {
      let weight = 0
      for (let v = 0; v < 7; v++)
        for (let u = 0; u < 5; u++) {
          if (rows[v] & (16 >> u))
            weight = Math.max(weight, Math.min(1, 1.48 - Math.hypot(x - 1.04 * (u - 2), y - 1.23 * (v - 3))))
        }
      points.push([y * size + x, Math.max(weight, 0)])
    }
  return normalize(points)
})
function glyphScore(a, k) {
  const rates = []
  for (const side of [-1, 1]) {
    let score = 0
    for (let y = 11; y <= 12; y++)
      for (let x = 3; x <= 4; x++) {
        const g = k + y * size + x * side
        for (let i = 0; i < glyph.length; i++) {
          const value = correlation(a, g, glyph[i])
          score = Math.max(score, value)
        }
      }
    rates.push(score)
  }
  return rates
}
function spot(a, b, k) {
  const center = mean(a, k, disk),
    edge = mean(a, k, rim)
  if (Math.max(center, edge) < 119 || Math.abs(center - edge) < 22) return
  const ring = edge > center
  const dark = mean(a, k, outside)
  const ink = ring ? edge : center
  const contrast = ink - (ring ? (center + dark) / 2 : dark)
  if (contrast < 31 || (ring ? edge - dark < 15 : center < 149)) return
  const points = ring ? rim : disk
  let uniform = 0,
    newPixels = 0
  for (const j of points) {
    if (a[k + j] > 106) uniform++
    if (a[k + j] - b[k + j] > 23) newPixels++
  }
  if (uniform < points.length * 0.8 || newPixels < points.length * 0.35) return
  const digits = readout(a, b, k)
  if (!digits) return
  const style = ring ? 'ring' : 'dot'
  const shape = correlation(a, k, patterns[style])
  if (shape < 0.67) return
  const [l, r] = glyphScore(a, k)
  if (Math.min(l, r) < 0.43 || l + r < 1.13) return
  return { style, score: shape * 60 + (l + r) * 20 }
}

export function locateStamp(now, prior) {
  let best, second
  for (let y = 17; y < size - 18; y++)
    for (let x = 16; x < size - 16; x++) {
      const k = y * size + x
      if (
        now[k] < 141 &&
        (now[k - 4] < 110 || now[k + 4] < 110 || now[k + 4 * size] < 110 || now[k - 4 * size] < 110)
      )
        continue
      const hit = spot(now, prior, k)
      if (!hit) continue
      const value = { ...hit, x: x - half, y: y - half }
      const separate = best && Math.abs(value.x - best.x) + Math.abs(value.y - best.y) > 4
      if (!best || hit.score > best.score) {
        if (separate) second = best
        best = value
      } else if (separate && (!second || value.score > second.score)) second = value
    }
  if (best && (!second || second.score < best.score * 0.82)) return best
}

// Reduce a few distinct views to their common bright pixels. This rejects
// the moving baseball, glove, shirt and bat, including during a follow-through.
function stable(frames, z, scale) {
  frames = frames.filter((f, i) => !i || f.clock == null || f.clock !== frames[i - 1].clock)
  if (frames.length < 4 || frames.at(-1).ms - frames[0].ms < 115) return
  const out = new Uint8Array(size * size).fill(255)
  const origin = z.x + (z.y - platePixelTop) * width
  const step = Math.max(1, Math.floor(frames.length / 6))
  for (let i = frames.length - 1; i >= 0; i -= step) {
    const pixels = frames[i].pixels
    let p = 0
    for (let y = -half; y < half; y++) {
      const row = origin + Math.round(y * scale) * width
      if (scale === 1) {
        for (let x = -half; x < half; x++, p++) {
          const val = pixels[row + x]
          if (val < out[p]) out[p] = val
        }
      } else {
        for (let x = -half; x < half; x++, p++) {
          const val = pixels[row + Math.round(x * scale)]
          if (val < out[p]) out[p] = val
        }
      }
    }
  }
  return out
}

export class PlateStamp {
  constructor() {
    this.reset()
  }
  reset() {
    this.baseline = null
    this.candidate = null
    this.id = null
    this.done = false
    this.next = 0
  }
  read(ms, frames, e, windows) {
    if (!e || ms - e.ms > 2350) return
    const z = e.plateWindow ?? windows?.find((w) => laterWindow(e, w))
    if (!z || e.kind !== 'pitch' || frames.at(-1)?.ms !== ms) return
    if (this.done && this.done === e.id) return
    const id = [e.id, e.ms, z.x, z.y, z.w, z.h].join('/')
    if (id !== this.id) {
      this.reset()
      this.id = id
    }
    if (this.done || ms < this.next) return
    const nominal = (z.w / 38 + z.h / 52) / 2
    const scale = Math.abs(nominal - 1) < 0.095 ? 1 : nominal
    if (scale < 0.78 || scale > 1.33 || z.y - half * scale < platePixelTop || z.y + half * scale > 440) return
    if (!this.baseline) {
      const before = frames.filter((f) => f.ms >= e.ms - 270 && f.ms <= e.ms + 145)
      this.baseline = stable(before, z, scale)
      if (!this.baseline) return
    }
    if (ms - e.ms < 500) return
    this.next = ms + 90
    const views = frames.filter((f) => f.ms >= Math.max(e.ms + 300, ms - 274))
    const now = stable(views, z, scale)
    let mark = now && locateStamp(now, this.baseline)
    if (!mark && now) {
      // The leading or trailing edge of the graphic may overlap a cut.
      // Two readings are still required, each with at least four images.
      const short = stable(
        views.filter((f) => ms - f.ms <= 215),
        z,
        scale
      )
      const compact = short && locateStamp(short, this.baseline)
      if (compact?.score >= 80) mark = compact
    }
    if (!mark) return
    const prior = this.candidate
    const clock = frames.at(-1).clock ?? ms
    if (prior?.clock === clock) return
    this.candidate = { ...mark, ms, clock }
    if (
      !prior ||
      ms - prior.ms > 420 ||
      prior.style !== mark.style ||
      Math.abs(prior.x - mark.x) + Math.abs(prior.y - mark.y) > 2
    )
      return
    const best = prior.score >= mark.score ? prior : mark
    this.done = e.id
    return {
      source: 'plate',
      style: best.style,
      ...(!e.plateWindow ? { laterWindow: { ...z } } : {}),
      at: prior.ms,
      confirmed: ms,
      x: z.x + Math.round(best.x * scale),
      y: z.y + Math.round(best.y * scale),
      left: z.x - z.w / 2,
      top: z.y - z.h / 2,
      width: z.w,
      height: z.h
    }
  }
}
