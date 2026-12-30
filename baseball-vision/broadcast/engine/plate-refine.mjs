// Reinspect only a compact area around an already observed delivery.
// An image-space fit ranks nearby transient components. It never produces
// samples during occlusion or across a jump of the camera.
import { width } from './field.mjs'
import { flashes } from './release.mjs'
import { ballLight } from './zone-arc.mjs'

const frame = (p, q) => (p.ms - q.ms) * 0.03
const u = (p) => p.x - (p.pan?.[0] ?? 0)
const v = (p) => p.y - (p.pan?.[1] ?? 0)
const delta = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)

function position(frames, offset, i, x, y, limit, speed) {
  const f = frames[i]
  const left = Math.round(x + f.x) - 36,
    top = Math.round(y + f.y) - 26
  if (
    left < 22 ||
    left + 72 > width - 22 ||
    top < offset + 18 ||
    top + 52 > offset + f.pixels.length / width - 18
  )
    return
  const box = { left, top, w: 72, h: 52, offset }
  const size = box.w * box.h
  const mask = new Uint8Array(size),
    q = new Uint32Array(size)
  let best,
    score = Infinity
  for (const lag of speed < 8 ? [3, 2] : [1, 2]) {
    const a = frames[i - lag],
      b = frames[i + lag]
    if (!a || !b || frame(b, a) > 2 * lag + 0.24 || delta(f, a) + delta(f, b) > 7) continue
    for (const p of flashes(frames, i, box, mask, q, true, lag)) {
      if (
        p.area < 41 ||
        p.area > 292 ||
        p.peak < 98 ||
        p.dx < 7 ||
        p.dx > 32 ||
        p.dy < 5 ||
        p.dy > 16 ||
        p.dy > 1.52 * p.dx ||
        p.area < p.dx * p.dy * 0.42 ||
        (p.dx > 19 && p.dx < 1.43 * p.dy)
      )
        continue
      const d = Math.hypot(p.u - x, p.v - y)
      if (d > limit) continue
      const { mid, lower } = ballLight(f, p, offset, 2)
      if (mid < 166 || lower < 9) continue
      const error = d - 0.004 * p.area
      if (best && delta(best, p) > 6) return
      if (error < score) {
        best = p
        score = error
      }
    }
  }
  if (!best) return
  return { ms: f.ms, x: best.x, y: best.y, ...(f.x || f.y ? { pan: [f.x, f.y] } : {}) }
}

// A rapidly crossing ball may cover the batter's hand or lettering.
// Shorten the comparison interval when both neighbors are on this path.
export function insideFlight(frames, offset, i, a, b) {
  const span = frame(b, a)
  if (span > 3.15 || span < 1.9) return
  const dx = u(b) - u(a),
    dy = v(b) - v(a),
    speed = Math.hypot(dx, dy) / span
  if (speed < 9 || speed > 42 || Math.abs(dy) > Math.abs(dx) * 0.71) return
  const f = frames[i],
    s = frame(f, a) / span
  return position(frames, offset, i, u(a) + dx * s, v(a) + dy * s, Math.min(6.4, 2.9 + speed * 0.12), speed)
}

function curve(path) {
  const a = path[0]
  const axis = (coord) => {
    let s2 = 0,
      s3 = 0,
      s4 = 0,
      r1 = 0,
      r2 = 0
    for (const p of path) {
      const t = frame(p, a),
        d = coord(p) - coord(a)
      s2 += t * t
      s3 += t ** 3
      s4 += t ** 4
      r1 += d * t
      r2 += d * t * t
    }
    const det = s2 * s4 - s3 * s3
    const speed = (r1 * s4 - r2 * s3) / det,
      accel = (r2 * s2 - r1 * s3) / det
    return { speed, accel, at: (t) => coord(a) + t * (speed + t * accel) }
  }
  return { x: axis(u), y: axis(v) }
}

// At either end require several more observations on a common curve.
// A deflection or a contact after the last good frame must not be
// attached to the incoming delivery. Keep the release and its time.
export function edgeFlight(frames, offset, points, direction) {
  if (points.length < 6 || points.length > 11 || frame(points.at(-1), points[0]) > 11.5) return []
  const near = direction > 0 ? points.slice(-6).reverse() : points.slice(0, 6)
  const first = near[0],
    index = frames.findIndex((p) => p.ms === first.ms)
  if (index < 0 || near.some((p, j) => j && Math.abs(frame(p, near[j - 1])) > 2.1)) return []
  const { x, y } = curve(near)
  const speed = Math.hypot(x.speed, y.speed)
  if (
    speed < 2 ||
    speed > 24 ||
    y.accel < 0.04 ||
    y.accel > 1.35 ||
    Math.abs(x.accel) > 0.75 ||
    y.speed < -6 ||
    y.speed > 12 ||
    (direction === 1 && (speed < 9 || y.speed < 1.5))
  )
    return []
  const samples = []
  for (let j = 1; j <= (direction === 1 ? 4 : 6); j++) {
    const i = index + j * direction
    const f = frames[i]
    if (!f || delta(f, frames[index]) > 6 || Math.abs(frame(f, first) - j * direction) > 0.16) break
    const t = frame(f, first)
    const p = position(frames, offset, i, x.at(t), y.at(t), Math.min(11, 3.15 + 1.6 * j), speed)
    if (!p) continue
    samples.push(p)
  }
  if (samples.length < 3 || samples.some((p, i) => Math.abs(frame(p, samples[i - 1] ?? first)) > 2.1))
    return []
  const all = [...near.slice().reverse(), ...samples]
  const fit = curve(all)
  if (fit.y.accel < 0.045 || fit.y.accel > 1.38 || Math.abs(fit.x.accel) > 0.82) return []
  let err = 0
  for (const p of all) {
    const t = frame(p, all[0])
    const distance = Math.hypot(u(p) - fit.x.at(t), v(p) - fit.y.at(t))
    if (distance > 3.7) return []
    err += distance
  }
  if (err > all.length * 1.5) return []
  return samples
}
