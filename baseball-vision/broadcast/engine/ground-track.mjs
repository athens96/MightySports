// Compare the same, isolated highlights in image coordinates as well as
// on the moving ground. A camera can overtake a roller: its screen speed
// can pass through zero while the ball keeps travelling on the field.
import { width as W, dist, rigidPair, companion, onLine } from './field.mjs'

// A chalk corner can resemble a compact moving highlight even after the
// estimated pan is removed. Its two thin rays lie on different axes and
// therefore evade the straight-line test. Use several frames of support.
const rays = Array.from({ length: 72 }, (_, i) => {
  const dx = Math.cos((i * Math.PI) / 36),
    dy = Math.sin((i * Math.PI) / 36)
  return {
    side: Math.abs(dx) >= Math.abs(dy) ? W : 1,
    samples: [8, 12, 17, 22].map((d) => Math.round(d * dx) + W * Math.round(d * dy))
  }
})
export function chalkCorner(light, k, threshold) {
  let first
  for (let i = 0; i < rays.length; i++) {
    const { samples, side } = rays[i]
    let n = 0
    for (const step of samples) {
      const pos = k + step
      if (Math.max(light[pos], light[pos - side], light[pos + side]) <= threshold) break
      n++
    }
    if (n < 4) continue
    if (first == null) first = i
    const angle = Math.min(i - first, 72 - i + first)
    if (angle >= 4 && angle <= 26) return true
  }
  return false
}
const ring = [7, -7, 7 * W, -7 * W, 5 * W + 5, 5 * W - 5, -5 * W + 5, -5 * W - 5, 10, -10, 10 * W, -10 * W]
export function fieldSpot(f, light, pixels, k, x, y) {
  const a = light[k]
  if (a < 129 * f.exposure || a - Math.max(light[k - 5], light[k + 5]) < 25 * f.exposure) return
  let lo = 255,
    hi = 0,
    sum = 0,
    support = 0
  for (const offset of ring) {
    const value = light[k + offset]
    hi = Math.max(hi, value)
    lo = Math.min(lo, value)
    if (hi - lo > 55 * f.exposure) return
    const c = (k + offset) * 4,
      r = pixels[c],
      g = pixels[c + 1],
      b = pixels[c + 2]
    if ((g > r - 7 && g > b + 16 && g >= 52) || (r > g + 13 && r > b + 21 && g >= 48)) support++
    sum += value
  }
  const bg = sum / ring.length,
    lift = (a - bg) / f.exposure
  if (lift < 34 || hi > a - 20 * f.exposure) return
  let area = 0,
    mx = 0,
    my = 0,
    left = 5,
    right = -5,
    top = 5,
    bottom = -5
  const threshold = bg + (a - bg) * 0.49
  for (let ry = -4; ry <= 4; ry++)
    for (let rx = -4; rx <= 4; rx++) {
      if (light[k + W * ry + rx] <= threshold) continue
      if (
        Math.max(Math.abs(rx), Math.abs(ry)) >= 3 &&
        light[k + W * Math.round(ry * 0.5) + Math.round(rx * 0.5)] <= threshold
      )
        continue
      area++
      mx += rx
      my += ry
      top = Math.min(top, ry)
      bottom = Math.max(bottom, ry)
      left = Math.min(left, rx)
      right = Math.max(right, rx)
    }
  const w = right - left + 1,
    h = bottom - top + 1
  if (
    w === 9 ||
    h === 9 ||
    area < 1 ||
    area > 33 ||
    area < w * h * 0.42 ||
    (area > 4 && (w > h * 2.4 || h > w * 2.4)) ||
    Math.max(Math.abs(mx), Math.abs(my)) > 2.3 * area
  )
    return
  // A white foul line can break into a chain of bright blobs during a pan.
  let edges = 0
  for (let ry = -12; ry <= 12; ry += 3)
    for (let rx = -12; rx <= 12; rx += 3) {
      if (Math.max(Math.abs(rx), Math.abs(ry)) < 8) continue
      const v = light[k + W * ry + rx]
      if (v < bg - 30 * f.exposure || v > bg + 27 * f.exposure) edges++
    }
  if (edges >= 12) return
  const cx = x + mx / area,
    cy = y + my / area
  const p = {
    x: cx,
    y: cy,
    u: cx - f.shift.x,
    v: cy - f.shift.y,
    ms: f.ms,
    edges,
    area,
    lift,
    support,
    spread: hi - lo,
    light: a
  }
  p.corner = chalkCorner(light, k, bg + Math.min((a - bg) * 0.33, 30 * f.exposure))
  p.companion = companion(light, p, f.exposure)
  if (onLine({ ...p, length: Math.max(w, h) }, light, bg + (a - bg) * 0.35)) return
  return p
}

// Near chalk or a bag the outer ring includes two very different surfaces.
// Only revisit this small neighbourhood while an earlier field flight still
// has a measured tail. Require an isolated, compact white core and never
// use the estimated location itself as a ball sample.
export function nearChalk(f, light, seed, spots) {
  if (seed?.view !== 'field' || !seed.signals.includes('infieldBall') || seed.ball.length < 7) return
  const b = seed.ball.at(-1),
    a = seed.ball.at(-4)
  const delta = f.ms - b.ms
  if (delta > 177 || delta <= 0 || b.ms - a.ms > 200 || dist(a, b) > 35) return
  const radius = delta > 100 ? 22 : 14
  for (let y = Math.max(65, b.y - radius); y <= Math.min(430, b.y + radius); y++)
    for (let x = Math.max(38, b.x - radius); x <= Math.min(W - 38, b.x + radius); x++) {
      const k = y * W + x,
        v = light[k]
      if (
        v < 205 * f.exposure ||
        v <= light[k - 1] ||
        v < light[k + 1] ||
        v <= light[k - W] ||
        v < light[k + W]
      )
        continue
      if (spots.some((p) => Math.hypot(p.x - x, p.y - y) < 3)) continue
      let area = 0,
        sx = 0,
        sy = 0,
        left = 4,
        top = 4,
        right = -4,
        bottom = -4
      const cutoff = Math.max(164 * f.exposure, v - 52 * f.exposure)
      for (let j = -4; j <= 4; j++)
        for (let i = -4; i <= 4; i++) {
          if (light[k + j * W + i] < cutoff) continue
          if (
            Math.max(Math.abs(i), Math.abs(j)) > 1 &&
            light[k + Math.round(j / 2) * W + Math.round(i / 2)] < cutoff
          )
            continue
          sx += i
          sy += j
          area++
          left = Math.min(left, i)
          right = Math.max(right, i)
          top = Math.min(top, j)
          bottom = Math.max(bottom, j)
        }
      const w = right - left + 1,
        h = bottom - top + 1
      if (
        w > 6 ||
        h > 6 ||
        w < 2 ||
        h < 2 ||
        w > h * 2 ||
        h > w * 2 ||
        area < 4 ||
        area > 22 ||
        area < w * h * 0.55
      )
        continue
      const cx = x + sx / area,
        cy = y + sy / area
      const c = Math.round(cy) * W + Math.round(cx)
      const around = ring.map((o) => light[c + o]).sort((a, b) => a - b)
      const lift = (v - around[5]) / f.exposure
      if (lift < 68 || around[8] >= cutoff || onLine({ x: cx, y: cy, length: 6 }, light, cutoff)) continue
      spots.push({
        x: cx,
        y: cy,
        u: cx - f.shift.x,
        v: cy - f.shift.y,
        light: v,
        ms: f.ms,
        lift,
        area,
        spread: around[7] - around[3],
        edges: 0,
        nearLine: true,
        support: 0
      })
    }
}

function attach(track, p) {
  const ps = track.points,
    a = ps.at(-1)
  const dt = (p.ms - a.ms) / 33.333
  if (
    dt < 0.4 ||
    dt > (p.nearLine || a.nearLine ? 5.35 : 3.35) ||
    Math.abs(Math.log(Math.max(2, p.area) / Math.max(2, a.area))) > 1.02
  )
    return
  const dx = (p.x - a.x) / dt,
    dy = (p.y - a.y) / dt
  const step = Math.hypot(dx, dy)
  if (step > 12 || Math.abs(a.light - p.light) > 90) return
  let error = 0
  if (ps.length >= 2) {
    error = Math.hypot(dx - track.dx, dy - track.dy)
    if (
      error > Math.max(3.4, step * 0.4) ||
      (step * track.speed > 15 && dx * track.dx + dy * track.dy < 0.32 * step * track.speed)
    )
      return
  }
  if (ps.length > 1 && Math.max(track.large, p.area) > Math.max(2, Math.min(track.small, p.area)) * 5) return
  return {
    points: [...ps.slice(-24), p],
    small: Math.min(track.small, p.area),
    large: Math.max(track.large, p.area),
    dx,
    dy,
    speed: step,
    rank: track.rank + 1 + 0.13 * Math.min(p.lift / 120, 1) - error * 0.1 - Math.max(0, dt - 1) * 0.15
  }
}

function qualifies(track, seed) {
  const ps = track.points,
    n = ps.length
  if (n < 8 || rigidPair(ps) || ps.filter((p) => p.corner).length >= n * 0.35) return false
  const a = ps[0],
    b = ps.at(-1)
  const dt = b.ms - a.ms
  if (dt < 200 || dt > n * 54 || ps.filter((p) => p.near).length > n * 0.24) return false
  const prior = seed?.view === 'field' && seed.ball
  const continuing = prior && ps.filter((p) => prior.some((q) => p.ms === q.ms && dist(p, q) < 2)).length >= 4
  let screen = 0,
    real = 0,
    moving = 0,
    soft = 0
  for (let i = 1; i < n; i++) {
    const p = ps[i],
      q = ps[i - 1],
      d = dist(p, q)
    screen += d
    real += Math.hypot(p.u - q.u, p.v - q.v)
    if (d > 1.1) moving++
    if (p.spread <= 27 && p.lift > 58) soft++
  }
  const gain = Math.hypot(b.u - a.u, b.v - a.v)
  const confident = ps.filter((p) => p.support >= 9).length
  if (ps.filter((p) => p.area > 1).length < n * 0.64 || ps.filter((p) => p.edges >= 5).length > n * 0.35)
    return false
  if (soft < n * 0.62 || screen < 15 || moving < 5) return false
  if (continuing) return true
  if (ps.some((p) => p.nearLine)) return false
  if (
    n < 10 ||
    moving < 0.72 * n ||
    confident < n * 0.82 ||
    gain < 27 ||
    gain < real * 0.42 ||
    dist(a, b) < 21 ||
    dist(a, b) < screen * 0.61
  )
    return false
  if (ps.reduce((s, p) => s + p.lift, 0) < n * 78 || ps.filter((p) => p.spread > 26).length > 0.16 * n)
    return false
  return true
}

export class GroundTrack {
  tracks = []
  reset() {
    this.tracks = []
  }
  update(frame, spots, people, seed) {
    const prior = this.tracks.filter((t) => frame.ms - t.points.at(-1).ms <= 178)
    const next = []
    for (const p of spots) {
      p.near = people.some(
        (a) => p.x >= a.x - 3 && p.x <= a.x + a.w + 3 && p.y >= a.y - 3 && p.y <= a.y + a.h + 5
      )
      const branches = []
      for (const t of prior) {
        const q = attach(t, p)
        if (q) branches.push(q)
      }
      branches.sort((a, b) => b.rank - a.rank)
      next.push(...branches.slice(0, 3), { points: [p], small: p.area, large: p.area, rank: 0 })
    }
    this.tracks = [...next, ...prior].slice(0, 135)
    const best = next.filter((t) => qualifies(t, seed)).sort((a, b) => b.rank - a.rank)[0]
    if (!best) return
    const { points } = best
    return { points, signal: 'infieldBall', groundTrack: true, distance: dist(points[0], points.at(-1)) }
  }
}
