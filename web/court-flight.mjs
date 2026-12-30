// Display only. The image detector observed a direction, not the ball's
// height. A short flight bracketing an apparent bounce can constrain depth.
// No fitted position enters the recording, touch detector or match report.
import { connected } from './court-math.mjs'
import { currentFrame, isTennisDetection } from './court-schema.mjs'

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const sub = (a, b) => a.map((x, j) => x - b[j])
const norm = (a) => Math.hypot(...a)
const scale = (v, n) => v.map((a) => a * n)
const unit = (v) => scale(v, 1 / norm(v))
const blend = (a, b, k) => a.map((x, i) => x + (b[i] - x) * k)
const middle = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)]
const cache = new WeakMap()
const radius = 0.035,
  gravity = 9.81

// Three by three weighted least squares with a degeneracy check. Nearly
// parallel rays cannot constrain the velocity away from the camera.
function solve(a) {
  const size = Math.max(...a.map((row, i) => Math.abs(row[i])))
  for (let i = 0; i < 3; i++) {
    let k = i
    for (let j = i + 1; j < 3; j++) if (Math.abs(a[j][i]) > Math.abs(a[k][i])) k = j
    if (!(Math.abs(a[k][i]) > Math.max(1e-9, size * 1e-4))) return
    ;[a[k], a[i]] = [a[i], a[k]]
    const pivot = a[i][i]
    for (let j = i; j < 4; j++) a[i][j] /= pivot
    for (let r = 0; r < 3; r++)
      if (r !== i) {
        const f = a[r][i]
        for (let c = i; c < 4; c++) a[r][c] -= f * a[i][c]
      }
  }
  return a.map((row) => row[3])
}
function physical(ball) {
  const [x, y, z] = ball
  return x >= -6 && x <= 29.77 && y >= -3 && y <= 13.97 && z >= -0.09 && z <= 6
}

function curve(contact, velocity, drag, t) {
  const s = t - contact.t,
    run = s * (1 - 0.5 * drag * s)
  const [x, y, z] = contact.pos
  return [x + velocity[0] * run, y + velocity[1] * run, z + velocity[2] * s - 0.5 * gravity * s * s]
}

function fit(contact, points, drag, sign) {
  const { eye, pos } = contact
  const eq = Array.from({ length: 3 }, () => [0, 0, 0, 0])
  for (const p of points) {
    const s = p.t - contact.t,
      a = s * (1 - 0.5 * drag * s),
      coeff = [a, a, s]
    // Project the ballistic position perpendicular to the measured ray.
    // Unknowns are the three velocity components at the bounce.
    const offset = sub(eye, pos)
    offset[2] += 0.5 * gravity * s * s
    const along = dot(p.ray, offset)
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) eq[i][j] += coeff[i] * coeff[j] * ((i === j ? 1 : 0) - p.ray[i] * p.ray[j])
      eq[i][3] += coeff[i] * (offset[i] - p.ray[i] * along)
    }
  }
  const v = solve(eq)
  if (!v || sign * v[2] < 0.7 || sign * v[2] > 14 || Math.hypot(v[0], v[1]) < 2.5 || norm(v) > 64) return
  const at = (t) => curve(contact, v, drag, t)
  const errors = []
  for (const p of points) {
    const ball = at(p.t)
    if (!physical(ball)) return
    const r = sub(ball, eye)
    if (norm(r) < 1.7) return
    errors.push(norm(sub(unit(r), p.ray)))
  }
  const score = middle(errors)
  if (score > 0.014 || errors.at(-1) > 0.049) return
  return { at, score: score + 0.24 * errors.at(-1) }
}

function measured(f, i) {
  const a = f.ball?.ray
  if (!a || f.status !== 'play' || a.length !== 6) return
  return { i, t: f.t, eye: a.slice(0, 3), ray: a.slice(3), direct: isTennisDetection(f.ball) }
}
function anchor(rows, i) {
  const m = rows[i]
  if (!(m.ray[2] < -0.028)) return
  const left = rows.slice(Math.max(0, i - 7), i).filter((r) => m.t - r.t <= 0.21)
  const right = rows.slice(i + 1, i + 8).filter((r) => r.t - m.t <= 0.21)
  if (!left.length || !right.length || left.at(-1).t < m.t - 0.102 || right[0].t > m.t + 0.102) return
  const above = (r) => r.ray[2] - m.ray[2]
  if ([...left, ...right].some((p) => above(p) < -1e-5)) return
  if (Math.max(...left.map(above)) < 0.012 || Math.max(...right.map(above)) < 0.012) return
  if (norm(sub(left[0].ray, right.at(-1).ray)) < 0.055) return
  // The turn can fall in between sampled images. Intersect the slopes of
  // the incoming and outgoing elevation only on a clearly bracketed turn.
  const a = left.at(-1),
    b = right[0]
  const slope = (x, y) => (x.ray[2] - y.ray[2]) / (x.t - y.t)
  const s = left.length >= 2 ? slope(a, left.at(-2)) : slope(m, a)
  const q = right.length >= 2 ? slope(right[1], b) : slope(b, m)
  let t = m.t,
    ray = m.ray
  if (s < -0.035 && q > 0.035) {
    const x = (b.ray[2] - a.ray[2] + s * a.t - q * b.t) / (s - q)
    if (x > a.t && x < b.t && Math.abs(x - m.t) > 0.003 && Math.abs(x - m.t) <= 0.045) {
      const next = x > m.t ? b : a
      const estimated = blend(m.ray, next.ray, (x - m.t) / (next.t - m.t))
      estimated[2] = Math.min(m.ray[2], a.ray[2] + s * (x - a.t))
      t = x
      ray = unit(estimated)
    }
  }
  const depth = (radius - m.eye[2]) / ray[2]
  const pos = m.eye.map((e, j) => e + depth * ray[j])
  if (!(depth > 2 && depth < 90 && physical(pos))) return
  return { t, eye: m.eye, pos }
}

function runs(rows, segments) {
  for (let i = 1; i < rows.length - 1; i++) {
    const contact = anchor(rows, i)
    if (!contact) continue
    for (const sign of [-1, 1]) {
      const points = []
      let prev = rows[i],
        heading,
        azimuth
      for (let j = i; j >= 0 && j < rows.length; j += sign) {
        const p = rows[j]
        if (Math.abs(p.t - contact.t) > 1.16) break
        const delta = sub(p.ray, prev.ray)
        if (norm(delta) > 0.065 + 4.7 * Math.abs(p.t - prev.t)) break
        if (norm(delta) > 0.009) {
          // The vertical turn at a bounce is not a racket reversal. A change
          // in horizontal bearing is, even for a high arc past the camera.
          const yaw = prev.ray[0] * p.ray[1] - prev.ray[1] * p.ray[0]
          if (Math.abs(yaw) > 0.005) {
            if (azimuth && azimuth * yaw < 0) break
            azimuth = yaw
          }
          if (heading && dot(heading, unit(delta)) < -0.41) break
          heading = unit(delta)
        }
        if ((p.t - contact.t) * sign >= -0.001) points.push(p)
        prev = p
      }
      if (points.length < 4 || !points.some((p) => p.direct) || Math.abs(points.at(-1).t - contact.t) < 0.11)
        continue
      let best = null
      // An isolated detection across a return can sit at the far end of a
      // flight. Trim the unsupported tail, never the anchor or an inner point.
      const keep = Math.max(4, Math.ceil(points.length * 0.73))
      while (!best && points.length >= keep && Math.abs(points.at(-1).t - contact.t) >= 0.11) {
        for (const drag of [0, 0.24, 0.48, 0.72]) {
          const solution = fit(contact, points, drag, sign)
          if (solution && (!best || solution.score < best.score)) best = solution
        }
        if (!best) points.pop()
      }
      if (!best) continue
      const outer = points.at(-1)
      segments.push({
        ...best,
        from: Math.min(contact.t, outer.t),
        through: Math.max(contact.t, outer.t),
        start: Math.min(rows[i].i, outer.i),
        end: Math.max(rows[i].i, outer.i)
      })
    }
  }
}

function localSegments(frames, t) {
  // Bound the search for long games. A live analysis grows the frame array
  // in place, so invalidate a cached window whenever new evidence arrives.
  const block = Math.floor(t / 3)
  const windows = cache.get(frames) || new Map()
  const old = windows.get(block)
  if (
    old &&
    (old.length === frames.length || (old.length < frames.length && frames[old.length - 1]?.t > block * 3 + 5.65))
  )
    return old.segments
  const segments = [],
    rows = []
  function flush() {
    if (rows.length >= 5) runs(rows, segments)
    rows.length = 0
  }
  const first = Math.max(0, currentFrame(frames, block * 3 - 2.65))
  for (let i = first; i < frames.length && frames[i].t <= block * 3 + 5.65; i++) {
    const f = frames[i]
    if (i > first && (!connected(frames[i - 1], f) || f.t - frames[i - 1].t > 0.24)) flush()
    const sample = measured(f, i)
    if (!sample) continue
    const prev = rows.at(-1)
    if (prev && (f.t - prev.t > 0.26 || norm(sub(prev.eye, sample.eye)) > 0.15)) flush()
    rows.push(sample)
  }
  flush()
  // A shared return observation can constrain two independent fits without
  // making them agree in depth. Leave that uncertain interval unpainted.
  segments.sort((a, b) => a.from - b.from)
  for (let k = 1; k < segments.length; k++) {
    const before = segments[k - 1],
      next = segments[k]
    const gap = next.from - before.through
    if (gap >= 0.05 || next.from < before.from) continue
    const distance = norm(sub(before.at(before.through), next.at(next.from)))
    if (distance > Math.max(0.42, Math.max(0, gap) * 36)) {
      const mid = 0.5 * (before.through + next.from)
      before.through = Math.min(before.through, mid - 0.02)
      next.from = Math.max(next.from, mid + 0.02)
    }
  }
  windows.set(block, { length: frames.length, segments })
  if (windows.size > 3) windows.delete(windows.keys().next().value)
  cache.set(frames, windows)
  return segments
}

// With sparse live pictures a single lens can establish a bearing long
// before it can establish height. Intersect the interpolated sightline
// with the playable volume. Never convert this interval into a point.
export function sightSegment(frames, i, t) {
  const a = frames[i],
    b = frames[i + 1]
  if (!connected(a, b) || b.t - a.t < 0.09 || b.t - a.t > 0.234 || t < a.t - 0.00001 || t > b.t + 0.00001) return
  const first = a.ball,
    next = b.ball
  if (!first?.ray || !next?.ray || first.corrected || next.corrected) return
  if (![first, next].some((p) => isTennisDetection(p) && p.q >= 0.25)) return
  const left = first.ray.slice(0, 3),
    right = next.ray.slice(0, 3)
  const start = first.ray.slice(3),
    end = next.ray.slice(3)
  if (
    norm(sub(left, right)) > 0.15 ||
    norm(sub(start, end)) > 0.05 + 4.3 * (b.t - a.t) ||
    Math.abs(start[2] - end[2]) > 0.013 + 1.2 * (b.t - a.t)
  )
    return
  const w = (t - a.t) / (b.t - a.t)
  const eye = blend(left, right, w)
  const ray = unit(blend(start, end, w))
  let near = 1.7,
    far = 90
  const court = [
    [-3.9, 27.67],
    [-1.9, 12.87],
    [radius, 6]
  ]
  for (let k = 0; k < 3; k++) {
    const [low, high] = court[k]
    if (Math.abs(ray[k]) < 1e-6) {
      if (eye[k] < low || eye[k] > high) return
      continue
    }
    const u = (low - eye[k]) / ray[k],
      v = (high - eye[k]) / ray[k]
    near = Math.max(near, Math.min(u, v))
    far = Math.min(far, Math.max(u, v))
  }
  if (!(far - near > 0.36)) return
  return [near, far].map((d) => ({ x: eye[0] + d * ray[0], y: eye[1] + d * ray[1] }))
}

export function flightAt(frames, i, t) {
  const f = frames[i]
  if (f?.status !== 'play') return null
  let a = i,
    b = i
  while (a >= 0 && !frames[a].ball && t - frames[a].t <= 0.145) a--
  while (b < frames.length && !frames[b].ball && frames[b].t - t <= 0.145) b++
  const left = frames[a],
    right = frames[b]
  if (
    !left?.ball?.ray ||
    !right?.ball?.ray ||
    right.t - left.t > 0.18 ||
    t - left.t > 0.145 ||
    right.t - t > 0.145 ||
    left.scene !== right.scene
  )
    return null
  let best = null
  for (const run of localSegments(frames, t)) {
    if (i < run.start - 1 || i > run.end || t < run.from - 0.0001 || t > run.through + 0.0001) continue
    if (!best || run.score < best.score) best = run
  }
  if (!best) return null
  const [x, y, z] = best.at(t)
  return { x, y, z, estimated: true, aerial: true, opacity: 0.93 }
}
