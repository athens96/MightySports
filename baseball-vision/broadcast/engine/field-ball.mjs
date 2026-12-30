import { GroundTrack, fieldSpot, nearChalk } from './ground-track.mjs'
import { width, height, dist, companion, rigidPair } from './field.mjs'
// A distant ball may occupy only two pixels after downscaling. Look for a
// new local peak surrounded by the playing surface. The ring rules out
// larger uniforms, foul lines and most reflections on a textured crowd.
const ring = [
  -6,
  6,
  -6 * width,
  6 * width,
  -4 * width - 5,
  -4 * width + 5,
  4 * width - 5,
  4 * width + 5,
  -2 * width - 6,
  -2 * width + 6,
  2 * width - 6,
  2 * width + 6
]
function groundAt(pixels, k) {
  const j = k * 4,
    r = pixels[j],
    g = pixels[j + 1],
    b = pixels[j + 2]
  return (g > r + 2 && g > b + 14) || (r > g + 16 && r > b + 21 && g > 48)
}
function peaks(f, sampler, pixels, spots) {
  const light = sampler.previous,
    prior = sampler.gray
  const out = []
  const pale = (spots ? 129 : 151) * f.exposure
  const motion = f.dx + f.dy * width
  const x0 = Math.max(10, f.dx),
    x1 = Math.min(width - 10, width + f.dx)
  for (let y = 58; y < height * 0.8; y++) {
    for (let x = x0, k = y * width + x; x < x1; x++, k++) {
      const a = light[k]
      if (a < pale || a <= light[k - 1] || a < light[k + 1] || a <= light[k - width] || a < light[k + width])
        continue
      if (spots && x > 48 && x < width - 48 && spots.length < 112) {
        const p = fieldSpot(f, light, pixels, k, x, y)
        if (p && !spots.some((q) => Math.abs(p.y - q.y) < 4 && Math.abs(p.x - q.x) < 4)) spots.push(p)
      }
      if (a < 151 * f.exposure || a - prior[k - motion] < 14 * f.exposure) continue
      let sum = 0,
        min = 255,
        max = 0,
        ground = 0
      for (const o of ring) {
        const v = light[k + o]
        max = Math.max(max, v)
        min = Math.min(min, v)
        sum += v
      }
      if (max - min > 23 * f.exposure) continue
      const bg = sum / ring.length,
        lift = (a - bg) / f.exposure
      if (lift < 22 || prior[k - motion] > bg + 20 * f.exposure) continue
      for (const o of ring) if (groundAt(pixels, k + o)) ground++
      if (ground < 10) continue
      let n = 0,
        sx = 0,
        sy = 0
      const threshold = bg + (a - bg) * 0.5
      for (let j = -4; j <= 4; j++)
        for (let i = -4; i <= 4; i++)
          if (light[k + j * width + i] > threshold) {
            n++
            sx += i
            sy += j
          }
      if (n > 14 || n < 2) continue
      const cx = x + sx / n,
        cy = y + sy / n
      if (Math.abs(cx - x) > 2 || Math.abs(cy - y) > 2) continue
      // A sign beyond the fence can have a small, dirt-coloured border.
      // Check a wider neighbourhood before keeping its highlight.
      let support = 0,
        count = 0
      for (let j = -36; j <= 36; j += 12)
        for (let i = -36; i <= 36; i += 12) {
          if (x + i < 0 || x + i >= width) continue
          if (groundAt(pixels, k + j * width + i)) support++
          count++
        }
      if (support < count * 0.68) continue
      const p = {
        ms: f.ms,
        x: cx,
        y: cy,
        u: cx - f.shift.x,
        v: cy - f.shift.y,
        lift,
        area: n,
        spread: (max - min) / f.exposure
      }
      const j = out.findIndex((q) => dist(p, q) < 5)
      if (j >= 0) {
        if (out[j].lift < p.lift) out[j] = p
      } else if (out.length < 48) out.push(p)
    }
  }
  return out.sort((a, b) => b.lift - a.lift).slice(0, 24)
}

// Link actual observations only. Small balls can disappear for several
// encoded frames. Compare distance per millisecond across unequal gaps.
function advance(t, p) {
  const ps = t.points,
    a = ps.at(-1),
    dt = p.ms - a.ms
  if (dt < 10 || dt > (p.slow && a.slow ? 350 : 185) || p.ms - ps[0].ms > 860 || ps.length >= 24) return
  const dx = p.u - a.u,
    dy = p.v - a.v,
    step = Math.hypot(dx, dy),
    speed = step / dt
  const lo = Math.min(t.lo, p.area),
    hi = Math.max(t.hi, p.area)
  if (step < 1.25 || speed < 0.026 || speed > 1.32 || hi > lo * 2.85) return
  if (dt > 185 && speed < 0.2) return
  let turn = 1
  if (ps.length > 1) {
    turn = (t.dx * dx + t.dy * dy) / (step * t.step)
    const ratio = Math.max(speed / t.speed, t.speed / speed)
    if (turn < 0.76 || ratio > 2.1 || (turn < 0.91 && ratio > 1.65)) return
  }
  return {
    points: [...ps, p],
    dx,
    dy,
    step,
    speed,
    lo,
    hi,
    travel: t.travel + step,
    score:
      t.score +
      turn +
      0.18 * Math.min(p.lift / 65, 1) -
      0.002 * dt -
      0.18 * Math.abs(Math.log(a.area / p.area))
  }
}
// Check speed and direction against the line between the measured endpoints.
// This test never creates points in the intervening frames.
function aligned(ps, tolerance) {
  const a = ps[0],
    b = ps.at(-1)
  return ps.every((p) => {
    const r = (p.ms - a.ms) / (b.ms - a.ms)
    return Math.hypot(p.u - a.u - (b.u - a.u) * r, p.v - a.v - (b.v - a.v) * r) < tolerance
  })
}

// A small player window can leave a soft, low-contrast spot after resampling.
// Require a smooth background, consistent size and nearly straight travel.
function faint(t, d, lift, spread, duration) {
  const ps = t.points,
    n = ps.length
  if (t.lo < 3 || d < t.travel * 0.964 || lift < 31.5) return false
  if (
    d < 30 &&
    n >= 5 &&
    duration >= 130 &&
    duration <= 62 * (n - 1) &&
    lift >= 43 &&
    spread < 13 &&
    d >= 0.983 * t.travel &&
    t.hi <= t.lo * 1.55
  )
    return true
  if (d < 60) return n >= 6 && lift >= 35 && duration <= 68 * (n - 1) && spread < 7
  return (
    spread <= 11 && duration >= 190 && d >= 85 && ps.every((p) => p.spread <= 15) && aligned(ps, d * 0.09)
  )
}

function enough(t) {
  const ps = t.points,
    n = ps.length
  if (n < 3 || t.lo > 7 || rigidPair(ps)) return false
  const a = ps[0],
    b = ps.at(-1),
    duration = b.ms - a.ms
  const d = Math.hypot(b.u - a.u, b.v - a.v)
  if (d < 18 || d < t.travel * 0.86 || dist(a, b) < 15 || d / duration < 0.063) return false
  // Isolated shoes may pass the brightness check in a distant view.
  if (ps.filter((p) => p.nearPlayer).length >= n * 0.45) return false
  const lift = ps.reduce((s, p) => s + p.lift, 0) / n
  if (n === 3) {
    // Missing frames in a slow capture can leave just three measurements.
    // Only trust a long, isolated path during independently verified running.
    return (
      b.runner &&
      ps.every((p) => p.slow && !p.nearPlayer && p.spread <= 13) &&
      d >= 95 &&
      d >= t.travel * 0.987 &&
      t.lo >= 3 &&
      lift >= 30 &&
      duration >= 380 &&
      dist(a, b) >= 76 &&
      Math.max(ps[1].ms - a.ms, b.ms - ps[1].ms) >= 240 &&
      aligned(ps, d * 0.105)
    )
  }
  const spread = ps.reduce((s, p) => s + p.spread, 0) / n
  // A short, isolated segment on uniform dirt may end at a bounce.
  if (
    t.lo >= 3 &&
    d >= 23 &&
    d < 60 &&
    lift >= 37 &&
    d > t.travel * 0.97 &&
    duration <= 110 * (n - 1) &&
    spread < 7 &&
    ps.every((p) => p.slow && p.spread <= 14)
  )
    return true
  const sharp = lift >= 50 && (lift >= 55 || spread <= 12) && ps.filter((p) => p.lift >= 41).length >= n * 0.6
  if (!sharp) return faint(t, d, lift, spread, duration)
  if (d < 53 && (n < 6 || duration > 75 * (n - 1))) return false
  if (
    n === 4 &&
    (ps.filter((p) => p.lift >= 42).length < 3 || d < 86 || d < t.travel * 0.97 || duration < 110)
  )
    return false
  return true
}
export class FieldBall {
  ground = new GroundTrack()
  constructor() {
    this.reset()
  }
  reset() {
    this.tracks = []
    this.last = null
    this.ground.reset()
    this.running = -Infinity
  }
  update(f, sampler, pixels, people = [], seed = null, playing = false) {
    if (f.cut || f.grass + f.clay < 0.42) {
      this.reset()
      this.last = f.ms
      return
    }
    const slow = this.last != null && f.ms - this.last >= 48
    this.last = f.ms
    if (people.some((p) => p.role === 'moving')) this.running = f.ms
    const active =
      playing ||
      f.warmField ||
      f.ms - this.running <= 390 ||
      (seed?.view === 'field' && f.ms - seed.endMs < 490)
    const spots = active ? [] : null
    const now = peaks(f, sampler, pixels, spots)
    if (spots?.length > 26) {
      const priority = (p) => p.lift - 2 * p.spread - 6 * p.edges
      spots.sort((a, b) => priority(b) - priority(a))
      spots.length = 26
    }
    if (spots) nearChalk(f, sampler.previous, seed, spots)
    const rolling = spots && this.ground.update(f, spots, people, seed)
    if (!active) this.ground.reset()
    for (const p of now) {
      p.companion = companion(sampler.previous, p, f.exposure)
      p.slow = slow
      p.runner = f.ms - this.running <= 250
      p.nearPlayer = people.some(
        (box) =>
          p.x >= box.x - 10 && p.x <= box.x + box.w + 10 && p.y >= box.y - 6 && p.y <= box.y + box.h + 12
      )
    }
    const prior = this.tracks.filter((t) => f.ms - t.points.at(-1).ms <= (slow ? 350 : 185))
    const next = []
    for (const p of now) {
      const branches = []
      for (const t of prior) {
        const q = advance(t, p)
        if (q) branches.push(q)
      }
      branches.sort((a, b) => b.score - a.score)
      next.push(...branches.slice(0, 4), { points: [p], score: 0, travel: 0, lo: p.area, hi: p.area })
    }
    // Limit both candidate count and history in cluttered shots.
    this.tracks = [...next, ...prior].slice(0, 230)
    const best = next.filter(enough).sort((a, b) => b.score - a.score)[0]
    if (!best || (rolling && rolling.points.length > best.points.length + 2)) return rolling || undefined
    const points = best.points,
      a = points[0],
      b = points.at(-1)
    return { signal: 'infieldBall', points, distance: Math.hypot(b.u - a.u, b.v - a.v) }
  }
}

// An approaching throw can outgrow the distant-peak filter while still
// being visible in the normal moving-object tracker. Require a common
// measured tail, including the last observation, within the same shot.
export function continueField(event, paths, frame, shotStart) {
  if (
    !event ||
    event.view !== 'field' ||
    !event.signals.includes('infieldBall') ||
    event.shotStart !== shotStart ||
    frame.cut ||
    frame.gap ||
    event.ball.length < 5
  )
    return
  const tail = event.ball.slice(-8),
    last = tail.at(-1)
  if (frame.ms <= last.ms || frame.ms - last.ms > 100) return
  for (const path of paths) {
    const ps = path.points,
      b = ps.at(-1)
    if (
      ps.length < 5 ||
      b.ms !== frame.ms ||
      b.area > 128 ||
      b.inside ||
      !b.clear ||
      b.quality < 0.64 ||
      b.lift < 40
    )
      continue
    const firstNew = ps.findIndex((p) => p.ms > last.ms)
    if (firstNew < 4 || ps[firstNew - 1].ms !== last.ms || dist(ps[firstNew - 1], last) > 2.4) continue
    let matched = 0,
      conflict = false
    for (const p of ps.slice(0, firstNew)) {
      const q = tail.find((q) => q.ms === p.ms)
      if (!q) continue
      if (dist(p, q) > 2.4) {
        conflict = true
        break
      }
      matched++
    }
    if (conflict || matched < 4) continue
    if (ps.slice(firstNew).some((p) => p.inside || !p.clear || p.lift < 40 || p.quality < 0.64)) continue
    // Only append new detections. Never import an unrelated earlier branch.
    return { signal: 'infieldBall', distance: path.distance, points: ps.slice(firstNew - 2) }
  }
}
