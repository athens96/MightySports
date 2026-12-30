// In a whip pan, a small ball can remain near one screen pixel while the
// clay moves under it. Require direct peaks, motion relative to the field
// and a changing screen location. Never output an extrapolated ball.
import { width as W } from './field.mjs'
const ring = [-6, 6, W * 6, -W * 6, W * 4 - 4, W * 4 + 4, -W * 4 + 4, -W * 4 - 4]
// A fast pan can leave a stale box over open grass. Peaks in that
// margin never seed or extend a detection. Retain them separately to
// check the start of an already verified flight on a later frame.
function grassMargin(x, y, f, gray, pixels, blockers, lift, bg) {
  if (blockers.length !== 1 || Math.abs(f.dx) < 18 || lift < 32) return
  const b = blockers[0],
    sign = -Math.sign(f.dx)
  if (b.w < 48 || b.h < 51 || y < b.y + 3 || y > b.y + b.h - 3) return
  const edge = sign > 0 ? b.x + b.w - x : x - b.x
  if (edge > Math.min(13, b.w * 0.16)) return
  for (const r of [10, 15]) {
    for (const [u, v] of [
      [r, 0],
      [-r, 0],
      [0, r],
      [0, -r],
      [r - 3, r - 3],
      [r - 3, 3 - r],
      [3 - r, 3 - r],
      [3 - r, r - 3]
    ]) {
      const k = (y + v) * W + x + u
      const j = 4 * k
      if (Math.abs(gray[k] - bg) > 14 || pixels[j + 1] - pixels[j] < 6 || pixels[j + 1] - pixels[j + 2] < 21)
        return
    }
  }
  return sign
}
function samples(f, gray, pixels, people, margin) {
  const points = []
  const floor = 109 * f.exposure
  for (let y = 80; y < 425; y++)
    for (let x = 66, k = y * W + x; x < 894; x++, k++) {
      const a = gray[k]
      if (
        a < floor ||
        a <= gray[k - 1] ||
        a < gray[k + 1] ||
        a <= gray[k - W] ||
        a < gray[k + W] ||
        a - gray[k + 5] < 8 ||
        a - gray[k - 5] < 8
      )
        continue
      let lo = 255,
        hi = 0,
        sum = 0,
        land = 0
      for (const o of ring) {
        const v = gray[k + o]
        lo = Math.min(lo, v)
        hi = Math.max(hi, v)
        sum += v
        const j = (k + o) * 4,
          r = pixels[j],
          g = pixels[j + 1],
          b = pixels[j + 2]
        if ((g > r + 2 && g > b + 14) || (r > g + 12 && r > b + 20 && g > 43)) land++
      }
      // The background ring must be relatively uniform even as the
      // ball crosses grass, bare dirt and the soft boundary between them.
      const bg = sum / 8,
        lift = (a - bg) / f.exposure
      if (land < 4 || hi - lo > 25 || lift < 11 || a - hi < 4) continue
      const blockers = people.filter(
        (b) => x >= b.x - 5 && x <= b.x + b.w + 5 && y >= b.y - 7 && y <= b.y + b.h + 8
      )
      const sign = blockers.length && grassMargin(x, y, f, gray, pixels, blockers, lift, bg)
      if (blockers.length && !sign) continue
      const threshold = 0.52 * (a - bg) + bg
      let n = 0,
        sx = 0,
        sy = 0
      for (let j = -4; j <= 4; j++)
        for (let i = -4; i <= 4; i++) {
          if (gray[k + j * W + i] <= threshold) continue
          n++
          sx += i
          sy += j
        }
      if (n < 1 || n > 27 || Math.max(Math.abs(sx), Math.abs(sy)) > n * 1.65) continue
      const tx = x + sx / n,
        ty = y + sy / n
      const p = {
        ms: f.ms,
        x: tx,
        y: ty,
        u: tx - f.shift.x,
        v: ty - f.shift.y,
        lift,
        spread: hi - lo,
        area: n
      }
      if (sign) {
        if (n >= 4 && n <= 21) margin.push({ ...p, sign })
      } else points.push(p)
      if (points.length + margin.length > 80) {
        margin.length = 0
        return []
      }
    }
  return points.sort((a, b) => b.lift - a.lift).slice(0, 18)
}
function link(t, p) {
  const a = t.points.at(-1),
    dt = p.ms - a.ms
  if (dt < 12 || dt > (t.points.length >= 4 ? 192 : 145) || p.ms - t.points[0].ms > 740) return
  const dx = p.x - a.x,
    dy = p.y - a.y
  const vx = (p.w - a.w) / dt,
    vy = (p.z - a.z) / dt
  if (
    Math.abs(vx) < 0.23 ||
    Math.abs(vx) > 2.55 ||
    Math.abs(vy) > 1.1 ||
    Math.abs(dx) > 1.48 * dt ||
    Math.abs(dy) > 0.74 * dt
  )
    return
  const lo = Math.min(t.lo, p.area),
    hi = Math.max(t.hi, p.area)
  if (hi > Math.max(5, lo * 4.5)) return
  if (t.points.length > 1) {
    if (t.vx * vx <= 0 || Math.abs(t.vx - vx) > 1.02 || Math.abs(t.vy - vy) > 0.65) return
    if (Math.abs(t.sx - dx / dt) > 1.16 || Math.abs(t.sy - dy / dt) > 0.41) return
  }
  return {
    points: [...t.points, p],
    lo,
    hi,
    vx,
    vy,
    sx: dx / dt,
    sy: dy / dt,
    rank: t.rank + 1 + Math.min(1, p.lift / 60) - 0.002 * dt
  }
}
function valid(t) {
  const a = t.points[0],
    b = t.points.at(-1),
    ps = t.points,
    n = ps.length
  const d = b.ms - a.ms,
    dist = Math.abs(b.w - a.w)
  if (n < 6 || d < 165 || d > (n - 1) * (n >= 8 ? 80 : 69) || dist < 110 || dist < 0.5 * d) return false
  if (dist < 155 && (n < 7 || ps.filter((p) => p.lift >= 38).length < 5 || ps.some((p) => p.spread > 14)))
    return false
  if (Math.abs(b.x - a.x) > dist * 0.66 || Math.hypot(b.x - a.x, b.y - a.y) < 8) return false
  if (
    ps.filter((p) => p.lift > 30).length < (dist > 220 && n >= 7 ? 3 : 4) ||
    (ps.filter((p) => p.real).length < 2 && !ps[0].pair) ||
    ps.reduce((s, p) => s + p.spread, 0) > 12 * n
  )
    return false
  return true
}
function firstSample(points, margin) {
  const [a, b] = points
  if (!a.real || a.lift < 32 || b.lift < 25 || b.ms - a.ms > 88) return
  const matches = margin.filter((p) => {
    const dt = a.ms - p.ms
    if (
      dt < 15 ||
      dt > 88 ||
      points.at(-1).ms - p.ms > 740 ||
      (a.x - p.x) * p.sign < 6 ||
      (a.w - p.w) * p.sign < 26
    )
      return false
    const first = { points: [p], lo: p.area, hi: p.area, rank: 0 }
    const step = link(first, a)
    if (!step || !link(step, b)) return false
    return (
      Math.abs(step.vx - (b.w - a.w) / (b.ms - a.ms)) < 0.52 &&
      Math.abs(step.vy - (b.z - a.z) / (b.ms - a.ms)) < 0.25
    )
  })
  return matches.length === 1 ? matches[0] : undefined
}
export class PanBall {
  constructor() {
    this.reset()
  }
  reset() {
    this.tracks = []
    this.margin = []
    this.dx = 0
    this.dy = 0
    this.shiftX = 0
    this.shiftY = 0
    this.pan = -Infinity
    this.before = -Infinity
  }
  update(f, gray, pixels, people = []) {
    if (f.cut || f.grass + f.clay < 0.62 || f.clay < 0.055) {
      this.reset()
      return
    }
    if (f.delta < 0.32) return
    const real = Math.abs(f.dx) >= 12
    if (real) {
      if (f.dx * this.dx < 0 || f.ms - this.pan > 495) this.reset()
      this.before = this.pan
      this.pan = f.ms
      this.dx = Math.sign(f.dx) * Math.min(Math.abs(f.dx), 47)
      this.dy = f.dy
    } else if (
      Math.abs(f.dx) > 2 ||
      f.ms - this.pan > (this.pan - this.before < 145 && f.delta > 1 ? 495 : 215)
    ) {
      this.reset()
      return
    }
    // Bare dirt sometimes has no landmarks to remeasure the pan. Carry
    // a bounded camera velocity for matching only during a continuous pan.
    this.shiftX += this.dx
    this.shiftY += this.dy
    const edge = []
    const now = samples(f, gray, pixels, people, edge)
    this.margin = this.margin.filter((p) => f.ms - p.ms <= 830)
    for (const p of edge) {
      p.w = p.x - this.shiftX
      p.z = p.y - this.shiftY
      this.margin.push(p)
    }
    const prior = this.tracks.filter((t) => f.ms - t.points.at(-1).ms <= 192)
    const next = []
    for (const p of now) {
      p.w = p.x - this.shiftX
      p.z = p.y - this.shiftY
      p.real = real
      p.pair = this.pan - this.before < 142 && f.ms - this.pan < 175
      const candidates = []
      for (const t of prior) {
        const q = link(t, p)
        if (q) candidates.push(q)
      }
      candidates.sort((a, b) => b.rank - a.rank)
      next.push(...candidates.slice(0, 3), { points: [p], lo: p.area, hi: p.area, rank: 0 })
    }
    this.tracks = [...next, ...prior].slice(0, 170)
    const best = next.filter(valid).sort((a, b) => b.rank - a.rank)[0]
    if (!best) return
    const points = best.points[0].lift < 20 ? best.points.slice(1) : best.points
    const extra = firstSample(points, this.margin)
    const a = extra ?? points[0],
      b = points.at(-1)
    if (points.length < 6 || b.ms - points[0].ms < 165) return
    return {
      signal: 'infieldBall',
      panning: true,
      points: extra ? [extra, ...points] : points,
      distance: Math.hypot(b.u - a.u, b.v - a.v)
    }
  }
}
