// Display-only sideline reconstruction. The ball detector supplies a ray,
// not a height. Never feed these estimates to control, passes or the log.
import { clamp, connected, dist, located, one, onScreen } from './court-math.mjs'
import { currentFrame } from './court-schema.mjs'

// Only reject a floor intersection beyond the normal run-off. Coordinates,
// edits and already reconstructed heights are independent evidence.
export function distantBasketRay(b) {
  return located(b) && b.projection === 'floor-ray' && b.source !== 'coordinates' &&
    !b.aerial && !b.corrected && !b.outside && !Number.isFinite(b.z) &&
    (b.x < -1.5 || b.x > 29.5 || b.y < -1.4 || b.y > 16.4)
}

// A single image gives an offset from the rim, never depth. Check the
// mapped end against nearby players and infer horizontal orientation from
// separated player pairs, independent of possession or attack direction.
export function rimObservation(frame) {
  const { ball, rims, reason, players } = frame
  if (frame.status !== 'play' || !distantBasketRay(ball) || !onScreen(ball) ||
      ball.estimated || ball.unstable || !(ball.q >= 0.28)) return
  const candidates = rims?.filter(r => onScreen(r) && r.q >= 0.5 && r.w >= 0.008 && r.w <= 0.15 && r.h > 0)
  if (candidates?.length !== 1) return
  const rim = candidates[0]
  // Normalized 16:9 image coordinates in apparent rim diameters.
  const dx = (ball.u - rim.u) / rim.w
  const dy = (ball.v - rim.v) * 9 / (16 * rim.w)
  if (Math.hypot(dx, dy) > 2.3) return
  const x = reason === 'auto-right' ? 26.425 : reason === 'auto-left' ? 1.575 : null
  if (x == null || !(frame.align >= 0.35)) return
  const hoop = { x, y: 7.5 }
  const seen = players.filter(p => located(p) && onScreen(p) && !p.corrected && !p.estimated &&
    !p.unstable && p.q >= 0.5 && p.v > rim.v && dist(p, hoop) < 8)
  if (!seen.some(p => dist(p, hoop) < 3 && Math.abs(p.u - rim.u) < 4 * rim.w)) return
  let votes = 0, total = 0
  for (let i = 0; i < seen.length; i++) {
    for (const b of seen.slice(i + 1)) {
      const a = seen[i]
      if (Math.abs(a.x - b.x) < 1 || Math.abs(a.u - b.u) < rim.w) continue
      votes += Math.sign((a.x - b.x) * (a.u - b.u))
      total++
    }
  }
  if (total >= 2 && Math.abs(votes) >= 0.6 * total) return { hoop, dx: dx * Math.sign(votes), dy }
}

const cache = new WeakMap()
const mix = (a, b, f) => a + (b - a) * f
const position = (p, d) => p.eye.map((x, k) => x + p.dir[k] * d)
const depth = (p, x, y) => (x - p.eye[0]) * p.dir[0] + (y - p.eye[1]) * p.dir[1]

function observation(f, i) {
  const ray = f.ball?.ray
  if (f.status !== 'play' || !ray || f.ball.corrected) return
  const length = Math.hypot(ray[3], ray[4])
  if (length < 0.13 || ray[2] < 3.4) return
  const eye = ray.slice(0, 3),
    dir = ray.slice(3).map((x) => x / length)
  const box = [
    [-1.45, 29.45],
    [-1.1, 16.1],
    [0.11, 6.9]
  ]
  let low = 1,
    high = 124
  for (let k = 0; k < 3; k++) {
    const [lo, hi] = box[k]
    if (Math.abs(dir[k]) < 1e-6) {
      if (eye[k] < lo || eye[k] > hi) return
      continue
    }
    const a = (lo - eye[k]) / dir[k],
      b = (hi - eye[k]) / dir[k]
    low = Math.max(low, Math.min(a, b))
    high = Math.min(high, Math.max(a, b))
  }
  if (!(low < high)) return
  const p = { eye, dir, low, high, t: f.t, i }
  const actor = one(f, f.contact?.id)
  if (located(actor) && !actor.unstable && f.contact.q >= 0.32) {
    const d = depth(p, actor.x, actor.y)
    const [x, y, z] = position(p, d)
    const offset = Math.hypot(x - actor.x, y - actor.y)
    if (offset < 1.5 && z >= -0.32 && z < 2.97) {
      p.range = clamp(d, low, high)
      p.spread = 0.43 + 0.45 * offset + 0.42 * (1 - f.contact.q)
    }
  }
  if (p.range == null && f.rims?.length) {
    const seen = f.rims.some(
      (r) =>
        r.q >= 0.28 &&
        Math.hypot((r.u - f.ball.u) / Math.max(0.008, r.w), (r.v - f.ball.v) / Math.max(0.007, r.h)) < 2.3
    )
    if (seen)
      for (const cx of [1.575, 26.425]) {
        const d = depth(p, cx, 7.5)
        const [x, y, z] = position(p, d)
        if (Math.hypot(x - cx, y - 7.5) < 1.65 && Math.abs(z - 3.05) < 1.3) {
          p.range = clamp(d, low, high)
          p.spread = 0.68
        }
      }
  }
  return p
}

// Each measured ray has one unknown, the horizontal camera-to-ball range.
// Speed, change of speed, height and contacts constrain at most three
// successive ranges. Store only those diagonals, so a window costs O(n).
function system(rows) {
  const n = rows.length
  const anchored = rows.some((r) => r.range != null)
  // Columns are the diagonal, two right-hand neighbours and the target.
  const bands = Array.from(rows, () => [0, 0, 0, 0])
  function term(i, weights, target, sigma) {
    const scale = 1 / (sigma * sigma)
    for (let j = 0; j < weights.length; j++) {
      const r = bands[i + j],
        v = scale * weights[j]
      r[3] += v * target
      for (let k = j; k < weights.length; k++) r[k - j] += v * weights[k]
    }
  }
  for (let i = 0; i < n; i++) {
    const c = rows[i]
    // Without a rim or player constraint use the standard deviation of
    // the feasible uniform range. A weak height prior alone drives a lob
    // towards the far touchline until a new observation changes the fit.
    const uncertainty = anchored ? 18 : Math.max(1, (c.high - c.low) / Math.sqrt(12))
    term(i, [1], (c.low + c.high) * 0.5, uncertainty)
    if (c.range != null) term(i, [1], c.range, c.spread)
    // Weak height information prevents an unconstrained solution from
    // drifting to the edge of the court when the ball moves along the ray.
    term(i, [c.dir[2]], 1.28 - c.eye[2], c.range == null ? 2.65 : 1.5)
    if (!i) continue
    const b = rows[i - 1],
      dt = c.t - b.t
    for (let k = 0; k < 2; k++) term(i - 1, [-b.dir[k], c.dir[k]], b.eye[k] - c.eye[k], 0.35 + 10 * dt)
    if (i < 2) continue
    const a = rows[i - 2],
      prior = b.t - a.t,
      f = prior / (prior + dt)
    for (let k = 0; k < 3; k++) {
      const vertical = k === 2
      const gravity = vertical && a.range == null && b.range == null && c.range == null ? 4.905 * prior * dt : 0
      const sigma = (vertical ? 0.14 : 0.058) + (vertical ? 8 : 4.1) * dt * prior
      term(
        i - 2,
        [(f - 1) * a.dir[k], b.dir[k], -f * c.dir[k]],
        mix(a.eye[k], c.eye[k], f) - b.eye[k] + gravity,
        sigma
      )
    }
  }
  return bands
}

function solve(matrix) {
  const n = matrix.length
  for (let i = 0; i < n; i++) {
    const a = matrix[i]
    if (!(a[0] > 1e-12)) return
    for (let gap = 1; gap <= 2 && i + gap < n; gap++) {
      const b = matrix[i + gap],
        v = a[gap] / a[0]
      for (let k = gap; k <= 2; k++) b[k - gap] -= v * a[k]
      b[3] -= v * a[3]
    }
  }
  const x = new Float64Array(n + 2)
  for (let i = n - 1; i >= 0; i--) {
    const a = matrix[i]
    x[i] = (a[3] - a[1] * x[i + 1] - a[2] * x[i + 2]) / a[0]
    if (!Number.isFinite(x[i])) return
  }
  return x
}

function fit(rows, result) {
  if (rows.length < 2) return
  const matrix = system(rows)
  let d = solve(matrix.map((r) => r.slice()))
  if (!d) return
  // Refit against the physical boundaries rather than sliding along a
  // sideline or displaying the ray intersection behind a basket.
  for (let pass = 0; pass < 3; pass++) {
    let again = false
    const next = matrix.map((r, i) => {
      const { low, high } = rows[i],
        v = clamp(d[i], low, high)
      if (Math.abs(d[i] - v) < 0.008) return r.slice()
      again = true
      const out = r.slice()
      out[0] += 120
      out[3] += 120 * v
      return out
    })
    if (!again) break
    d = solve(next)
    if (!d) return
  }
  const points = rows.map((r, i) => {
    const [x, y, z] = position(r, clamp(d[i], r.low, r.high))
    return { x, y, z, t: r.t, i: r.i }
  })
  for (let i = 0; i < points.length; i++) {
    const p = points[i],
      a = points[i - 1],
      b = points[i + 1]
    const link = (x, y) => dist(x, y) < 0.46 + 23 * (y.t - x.t)
    if (b && link(p, b)) p.to = b.i
    if (p.to != null || a?.to === p.i) result.set(p.i, p)
  }
}

// An uninterrupted dribble can be occluded for a few frames. Require
// actual contact evidence at both ends and an observed player throughout.
// This is strictly a drawing decision and never creates a new contact.
export function sameHandler(frames, first, last) {
  const a = frames[first],
    b = frames[last]
  const id = a.contact?.id
  if (!id || b.contact?.id !== id || b.t - a.t > 0.28 || Math.min(a.contact.q, b.contact.q) < 0.48) return false
  return trackedHandler(frames, first, last, id)
}

// If one side loses the contact label, allow only a single missed
// measurement. Both measured rays must fit the same short flight and
// the ball must stay within the tracked player's reach throughout.
export function nearHandler(frames, first, last) {
  const a = frames[first],
    b = frames[last]
  if (last - first !== 2 || b.t - a.t > 0.145 || !!a.contact === !!b.contact || !a.ball?.ray || !b.ball?.ray)
    return false
  const touch = a.contact ?? b.contact
  if (!touch?.id || !(touch.q >= 0.54)) return false
  const path = lookup(frames, a.t)
  if (path.get(first)?.to !== last) return false
  return trackedHandler(frames, first, last, touch.id, true)
}

function trackedHandler(frames, first, last, id, checkReach = false) {
  const actor = one(frames[first], id)
  if (!actor || actor.side === '?') return false
  let prior
  for (let i = first; i <= last; i++) {
    const f = frames[i],
      p = one(f, id)
    if (i > first && !connected(frames[i - 1], f)) return false
    if (!located(p) || p.side !== actor.side || p.unstable || p.corrected || p.estimated) return false
    if (f.stroke || f.landing || (f.contact && f.contact.id !== id) || (f.control && f.control !== id))
      return false
    if (prior && dist(p, prior) > 0.35 + 9.5 * (f.t - frames[i - 1].t)) return false
    if (checkReach) {
      const flight = basketAt(frames, i, f.t)
      if (!flight || flight.z > 2.75 || dist(flight, p) > 1.05) return false
    }
    prior = p
    if (i === first || i === last) {
      const ball = f.ball
      if (
        !ball ||
        ball.estimated ||
        ball.corrected ||
        ball.unstable ||
        !(ball.q >= (checkReach && !f.contact ? 0.12 : 0.18))
      )
        return false
      if (!ball.ray && (!located(ball) || dist(ball, p) > 1.55)) return false
    } else if (f.ball) return false
  }
  return true
}

function bridged(frames, a, b) {
  const elapsed = b.t - a.t
  if (b.i === a.i + 1) return elapsed <= 0.34
  return elapsed <= 0.22 || sameHandler(frames, a.i, b.i)
}

function lookup(frames, t) {
  const key = Math.floor(t / 3)
  const windows = cache.get(frames) || new Map()
  const old = windows.get(key)
  if (
    old &&
    (old.length === frames.length || (old.length < frames.length && frames[old.length - 1]?.t > key * 3 + 5.5))
  )
    return old.result
  const first = Math.max(0, currentFrame(frames, key * 3 - 2.5))
  const result = new Map(),
    rows = []
  function flush() {
    fit(rows, result)
    rows.length = 0
  }
  for (let i = first; i < frames.length && frames[i].t <= key * 3 + 5.5; i++) {
    const f = frames[i]
    if (i > first && !connected(frames[i - 1], f)) flush()
    if (!f.ball) continue
    const p = observation(f, i)
    if (!p) {
      flush()
      continue
    }
    const prev = rows.at(-1)
    if (prev && (!bridged(frames, prev, p) || Math.hypot(...p.eye.map((q, j) => q - prev.eye[j])) > 0.86)) flush()
    rows.push(p)
  }
  flush()
  windows.set(key, { length: frames.length, result })
  if (windows.size > 3) windows.delete(windows.keys().next().value)
  cache.set(frames, windows)
  return result
}

export function basketAt(frames, i, t) {
  if (!(frames[i]?.status === 'play') || t - frames[i].t > 0.34) return
  let start = i
  while (start > 0 && !frames[start].ball && t - frames[start].t <= 0.34) start--
  if (!frames[start].ball?.ray || t - frames[start].t > 0.34) return
  const path = lookup(frames, t)
  const a = path.get(start)
  if (!a) return
  const b = path.get(a.to)
  if ((!b && (i !== start || t - a.t > 0.078)) || (b && t > b.t + 0.00001)) return
  const mixAt = (key) => (b ? mix(a[key], b[key], clamp((t - a.t) / (b.t - a.t), 0, 1)) : a[key])
  return { x: mixAt('x'), y: mixAt('y'), z: mixAt('z'), estimated: true, aerial: true, opacity: 0.92 }
}
