import { width } from './field.mjs'
import {
  returnDelay,
  returnOrigin,
  returnShape,
  abovePlate,
  reentry,
  descent
} from '../public/return-path.mjs'

const rim = [8, 11].map((r) =>
  Array.from(
    { length: 20 },
    (_, i) =>
      Math.round(r * Math.cos((i * Math.PI) / 10)) + width * Math.round(r * Math.sin((i * Math.PI) / 10))
  )
)
const high = 332

// A plate return can cross the top border and pass in front of spectators.
// Look for isolated fresh highlights, including the area above the normal
// field-ball crop. The lagged frame rules out stationary lettering.
export function returnSpots(light, prior, ms, bottom) {
  const spots = []
  for (let y = 11; y < bottom; y++) {
    for (let x = 30, k = y * width + x; x < width - 30; x++, k++) {
      const v = light[k]
      if (
        v < 128 ||
        v - prior[k] < 43 ||
        light[k - 1] > v ||
        light[k - width] > v ||
        light[k + 1] > v ||
        light[k + width] > v
      )
        continue
      const p = spot(light, prior, k, x, y, ms)
      if (!p || spots.some((b) => Math.abs(p.x - b.x) < 7 && Math.abs(p.y - b.y) < 7)) continue
      spots.push(p)
      if (spots.length > 130) return []
    }
  }
  return spots.sort((a, b) => b.score - a.score).slice(0, 30)
}
function spot(light, prior, k, x, y, ms) {
  const v = light[k]
  let bg = 0,
    pale = 0,
    outer = 0
  for (const d of rim[0]) {
    const l = light[k + d]
    bg += l
    if (l > v - 32) pale++
  }
  bg /= rim[0].length
  if (pale > 5 || v - bg < 43) return
  for (const d of rim[1]) if (light[k + d] > v - 39) outer++
  if (outer > 6) return
  const thresh = bg + 0.38 * (v - bg)
  let n = 0,
    dx = 0,
    dy = 0,
    sum = 0,
    change = 0,
    core = 0
  for (let j = -6; j <= 6; j++)
    for (let i = -6; i <= 6; i++) {
      const z = k + j * width + i,
        w = light[z] - bg
      if (light[z] < thresh || light[z] - prior[z] < 13) continue
      n++
      sum += w
      dx += i * w
      dy += j * w
      change += light[z] - prior[z]
      if (i * i + j * j < 16) core++
    }
  if (n < 5 || n > 104 || core < 5 || change / n < 32 || Math.abs(dx) > sum * 3.3 || Math.abs(dy) > sum * 3.3)
    return
  const score = v - bg + change / n - 6 * pale - 4 * outer
  if (score < 77) return
  return { x: Math.round(x + dx / sum), y: Math.round(y + dy / sum), ms, score, n }
}

const ticks = (a, b) => (b.ms - a.ms) * 0.03
const originPair = (o, a, b) => {
  const dt = ticks(a, b),
    dx = (b.x - a.x) / dt,
    vy = (b.y - a.y) / dt
  if (
    dt < 0.48 ||
    dt > 2.5 ||
    Math.max(a.n, b.n) > Math.min(a.n, b.n) * 2.1 ||
    vy > -3.35 ||
    vy < -37 ||
    Math.abs(dx) > 57 ||
    !abovePlate(o, a) ||
    Math.abs(a.x - o.x) > 0.92 * o.h + 2 * Math.abs(dx)
  )
    return
  return { points: [a, b], rank: a.score + b.score }
}

function extend(path, p) {
  const arr = path.points,
    b = arr.at(-1),
    a = arr[Math.max(0, arr.length - 4)]
  const dt = ticks(b, p),
    span = ticks(a, b)
  if (dt < 0.42 || dt > 3.2 || arr.length >= 36 || (p.x === b.x && p.y === b.y)) return
  const vx = (b.x - a.x) / span,
    vy = (b.y - a.y) / span
  const dx = (p.x - b.x) / dt,
    dy = (p.y - b.y) / dt
  const fast = Math.abs(vx) > 12
  const ax = dx - vx,
    ay = dy - vy,
    mult = (dt + span) / 2
  // On descent, a partially hidden ball can disappear against a jersey.
  // Do not continue along a smaller stripe or a new highlight on the shirt.
  if (arr.length >= 9 && vy > 3.2 && !fast && dt > 1.5 && p.score < 193) {
    const size = arr
      .slice(-5)
      .map((q) => q.n)
      .sort((a, b) => a - b)[2]
    if (p.n < size * 0.6 || p.n > size * 1.7) return
  }
  const slope = Math.max(0.72, Math.min(1.55, (vx * dx + vy * dy) / (vx * vx + vy * vy + 0.01)))
  const miss = Math.hypot(dx - vx * slope, dy - vy * slope)
  const skip =
    dt < 1.3 &&
    Math.abs(vy) >= 10 &&
    dy * vy > 0 &&
    Math.abs(dy) < Math.abs(vy) * 2.5 &&
    Math.abs(dy) > Math.abs(vy) * 0.48 &&
    Math.abs(dy * vx - dx * vy) < Math.abs(dy) * 2.8 &&
    p.score > 195 &&
    b.score > 195
  if (
    (!skip &&
      (Math.abs(ax) > 3.25 + Math.abs(vx) * 0.4 ||
        ay < -3.0 - Math.abs(vy) * 0.23 ||
        ay > 3.9 + mult + Math.abs(vy) * 0.35 ||
        miss > 3.4 + (fast ? 1 : mult) * 0.9)) ||
    p.y - arr[0].y > 42 ||
    (fast && dy >= 0)
  )
    return
  return { points: [...arr, p], rank: path.rank + p.score - 12 * miss }
}

function trimStart(path) {
  let p = path.points
  const median = p.map((q) => q.n).sort((a, b) => a - b)[p.length >> 1]
  while (p.length >= 5) {
    const [a, b, c] = p
    const dt = ticks(a, b) / ticks(b, c)
    const err = Math.hypot(a.x - b.x - (b.x - c.x) * dt, a.y - b.y - (b.y - c.y) * dt)
    if (
      a.n < median * 1.78 &&
      a.n > median * 0.47 &&
      err < Math.max(10.5, Math.hypot(b.x - c.x, b.y - c.y) * 0.28)
    )
      break
    p = p.slice(1)
  }
  return {
    points: p,
    rank: path.rank - path.points.slice(0, path.points.length - p.length).reduce((s, q) => s + q.score, 0)
  }
}
// Accept an independently measured descending segment after the
// ball left through the top of the shot. There are no measurements in
// between. Compare heading, scale and vertical speed on both sides.
function returning(path, p) {
  const b = path.points.at(-1)
  if (p.score < 143 || p.n < 13 || p.n > b.n * 2.1 || p.n < b.n * 0.55) return
  const motion = reentry(path.points, p)
  if (motion) return { points: [p], rank: p.score, ...motion }
}

export class ReturnFlight {
  constructor() {
    this.samples = Array.from({ length: 3 }, () => new Uint8Array(width * high))
    this.reset()
  }
  reset() {
    this.paths = []
    this.start = []
    this.ready = 0
    this.head = 0
    this.falling = []
    this.lastUpdate = undefined
    this.best = null
    this.pitch = null
    this.lift = null
  }
  update(pitch, frame, light) {
    const { ms } = frame
    if (
      this.pitch &&
      (pitch !== this.pitch || frame.cut || frame.gap || this.lastUpdate + 180 < ms || ms <= this.lastUpdate)
    )
      this.reset()
    if (!pitch || ms - pitch.ms < returnDelay - 170 || ms - pitch.ms > 4600 || frame.cut || frame.gap) return
    if (Math.abs(frame.dx) + Math.abs(frame.dy) > 2) {
      this.reset()
      return
    }
    if (!this.pitch) {
      this.pitch = pitch
      this.origin = returnOrigin(pitch)
    }
    const o = this.origin
    if (!o) return
    this.lastUpdate = ms
    const prior = this.samples[this.head]
    let spots =
      this.ready >= 3 && ms - pitch.ms >= returnDelay
        ? returnSpots(light, prior, ms, Math.min(high - 12, o.y - 12))
        : []
    // A repeated video frame is not another measurement.
    spots = spots.filter(
      (p) => !this.start.some((a) => ms - a.ms < 48 && a.x === p.x && a.y === p.y && Math.abs(a.n - p.n) <= 4)
    )
    prior.set(light.subarray(0, prior.length))
    this.head = (this.head + 1) % this.samples.length
    this.ready++
    const active = this.paths.filter((p) => ms - p.points.at(-1).ms < 100)
    const prev = this.start.filter((p) => ms - p.ms < 78)
    const added = []
    for (const p of spots) {
      let first
      for (const path of active) {
        const q = extend(path, p)
        if (q && (!first || q.rank > first.rank)) first = q
      }
      if (first) added.push(first)
      for (const a of prev) {
        const q = originPair(o, a, p)
        if (q) added.push(q)
      }
    }
    this.paths = active
      .concat(added)
      .sort((a, b) => b.rank - a.rank)
      .slice(0, 55)
    this.start = prev.concat(spots)
    const last = this.best
    for (const path of added) {
      if (path.points.length < 5) continue
      const { points, rank } = trimStart(path)
      if (
        points.length < 5 ||
        rank < points.length * 120 ||
        rank <= (this.best?.rank ?? 0) ||
        (last && points[0] !== last.points[0])
      )
        continue
      if (points.filter((p) => p.y < o.y * 0.51 && p.score >= 118).length < 3) continue
      const shape = returnShape(o, points)
      if (!shape || (!shape.side && points.filter((p) => p.n > 46).length > points.length * 0.5)) continue
      const n = points.length,
        mean = points.reduce((s, p) => s + p.n, 0) / n
      if (
        points.reduce((s, p) => s + Math.abs(p.n - mean), 0) > mean * n * 0.225 ||
        (points.at(-1).y > o.y && !shape.side)
      )
        continue
      this.best = { points, rank, shape }
    }
    if (this.best && !this.best.shape.side) {
      if (this.best !== last) {
        this.falling = []
        this.lift = this.best
      }
      const continuing = this.falling.filter((q) => ms - q.points.at(-1).ms < 95)
      for (const p of spots) {
        if (p.score < 142 || p.n < 13 || p.y > o.y || p.n > 67) continue
        for (const path of this.falling) {
          const motion = descent(path, path.points.at(-1), p)
          if (!motion) continue
          const q = { points: [...path.points, p], rank: path.rank + p.score, ...motion }
          continuing.push(q)
          if (q.points.length < 4 || q.rank + this.lift.rank <= (this.best?.rank ?? 0)) continue
          const points = [...this.lift.points, ...q.points]
          const shape = returnShape(o, points)
          if (shape?.gap) this.best = { points, shape, rank: this.lift.rank + q.rank }
        }
        const next = returning(this.lift, p)
        if (next) continuing.push(next)
      }
      this.falling = continuing.sort((a, b) => b.rank - a.rank).slice(0, 12)
    }
    if (this.best !== last) return this.best
  }
}
