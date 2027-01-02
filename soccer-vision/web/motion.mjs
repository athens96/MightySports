// Virtual field only. Nothing in this module writes a position, owner, pose or
// event back to the record. Derive each pose from media time so that pausing,
// seeking, a different playback speed and video export show the same movement.
import { joint, motionInfo, sampleMotion } from '../../web/sport-motion.mjs'
import { usableContact } from './pose.mjs'
import { frameIndex } from './match.mjs'

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
const lerp = (a, b, t) => a + (b - a) * t
const ease = (v) => {
  const u = clamp(v, 0, 1)
  return u * u * (3 - 2 * u)
}
const length = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
const sameTeam = (a, b) => a.p[1] === b.p[1] || a.p[1] === '?' || b.p[1] === '?'
// The detector occasionally alternates player / keeper / referee for one
// ID. A label change alone is not a discontinuity in its foot position.
const compatible = (a, b) => sameTeam(a, b) && length(a, b) <= 1.65 + 12 * (b.t - a.t)
export const motionBreak = (ed, settings, start, end) =>
  [ed.skip, settings.skip].some((ranges) => ranges?.some(([a, b]) => a <= end && b > start))
const pitchBall = (f) => f.b?.length === 6 && f.b[3] !== 'air'
const valid = (a, b, dt, ed, settings) =>
  a &&
  b &&
  a.map &&
  b.map &&
  a.state === 'play' &&
  b.state === 'play' &&
  a.scene === b.scene &&
  a.period === b.period &&
  b.t > a.t &&
  b.t - a.t <= dt * 1.38 &&
  !motionBreak(ed, settings, a.t, b.t)
const cache = new WeakMap()
const steps = new WeakMap()
const gapLimit = (dt) => Math.max(Math.min(0.55, Math.max(0.42, dt * 3.1)), 1.2 * dt)

// Integrate cadence instead of multiplying the current speed by the whole
// match clock. An acceleration therefore never makes a foot jump backwards.
// Sparse checkpoints make a seek to a paused frame repeatable even at 0.25x.
function strideAt(r, ed, i, dt, edits) {
  const frames = r.frames
  let state = steps.get(frames)
  if (!state || state.edits !== edits) {
    state = { edits, history: new WeakMap() }
    steps.set(frames, state)
  }
  let j = i,
    prev
  while (j > 0 && valid(frames[j - 1], frames[j], dt, ed, r.settings)) {
    const prior = frames[j - 1]
    prev = state.frame === prior ? state.last : state.history.get(prior)
    if (prev) break
    j--
  }
  const gap = Math.max(supportedSpan, gapLimit(dt))
  for (; j <= i; j++) {
    const frame = frames[j],
      current = new Map()
    // Hold the phase reference while a foot is temporarily hidden. No
    // skeleton or position comes from this cache.
    if (prev) for (const [id, q] of prev) if (frame.t - q.t <= gap) current.set(id, q)
    for (const p of frame.p) {
      if (p.length !== 9) continue
      const id = p[0],
        q = current.get(id)
      const s = { t: frame.t, x: p[7], y: p[8], vx: 0, vy: 0, rate: 1.16, cycles: (id * 0.381966) % 1 }
      if (q && s.t > q.t) {
        const elapsed = s.t - q.t
        s.cycles = q.cycles + elapsed * q.rate
        const a = 1 - Math.exp(-elapsed / 0.28)
        const safe = Math.min(1, (elapsed * 11) / Math.max(0.001, length(q, s)))
        s.vx = lerp(q.vx, ((s.x - q.x) / elapsed) * safe, a)
        s.vy = lerp(q.vy, ((s.y - q.y) / elapsed) * safe, a)
        s.rate = clamp(0.73 + 0.165 * Math.hypot(s.vx, s.vy), 0.82, 2.16)
      }
      current.set(id, s)
    }
    if (j % 64 === 0) state.history.set(frame, current)
    prev = current
  }
  state.frame = frames[i]
  state.last = prev
  return prev
}

// Only inspect a bounded window of the current camera. A gap, an excluded
// interval between two timestamps, or a lost calibration is a hard cut.
function windowAt(r, ed, i, dt) {
  const frames = r.frames,
    f = frames[i]
  const tail = frames.at(-1)
  const previous = cache.get(frames)
  const edits = JSON.stringify([ed.skip, r.settings.skip])
  if (previous?.frame === f && previous.tail === tail && previous.edits === edits) return previous
  let l = i,
    h = i
  const radius = Math.max(0.95, dt * 4)
  while (l && f.t - frames[l].t < radius + 1.35 && valid(frames[l - 1], frames[l], dt, ed, r.settings)) l--
  while (
    h + 1 < frames.length &&
    frames[h].t - f.t < radius + Math.max(0.48, dt) &&
    valid(frames[h], frames[h + 1], dt, ed, r.settings)
  )
    h++
  const people = new Map()
  for (let k = l; k <= h; k++) {
    const s = frames[k]
    // Leave context on both sides for rejecting one bad foot and keeping
    // the same velocity bound throughout a short occlusion.
    if (s.t < f.t - radius - 0.62) continue
    for (const p of s.p) {
      if (p.length !== 9) continue
      const id = p[0]
      if (!people.has(id)) people.set(id, [])
      people.get(id).push({
        p,
        t: s.t,
        x: p[7],
        y: p[8],
        i: k,
        joints: s.joints?.find((j) => j[0] === id),
        owner: s.owner === id
      })
    }
  }
  // A single bad foot projection followed immediately by the original track
  // should not force two camera-sized jumps or interrupt the track.
  for (const [id, points] of people) {
    const cleaned = []
    for (let n = 0; n < points.length; n++) {
      const a = points[n - 1],
        b = points[n],
        c = points[n + 1]
      if (a && c && c.t - a.t <= Math.max(0.46, 2.1 * dt) && compatible(a, c)) {
        const u = (b.t - a.t) / (c.t - a.t)
        const expected = { x: lerp(a.x, c.x, u), y: lerp(a.y, c.y, u) }
        if (length(expected, b) > 1.3 + Math.min(b.t - a.t, c.t - b.t) * 4.5) continue
      }
      cleaned.push(b)
    }
    constrainRuns(cleaned, dt, r.info?.sampleWidth)
    people.set(id, cleaned)
  }
  const data = { frame: f, tail, edits, l, h, index: i, people, steps: strideAt(r, ed, i, dt, edits) }
  cache.set(frames, data)
  return data
}

// A longer gap needs two nearby observations on each side. A matching
// number alone is weak evidence when players cross or the camera pans.
const supportedSpan = 0.60001
const supportTail = 0.235
function supportedRun(before, a, b, after, width, image = false) {
  const span = b.t - a.t
  if (!before || !after || span > supportedSpan || a.t - before.t > supportTail || after.t - b.t > supportTail)
    return false
  const side = a.p[1],
    role = a.p[2]
  if ((side !== 'H' && side !== 'A') || (role !== 'player' && role !== 'keeper')) return false
  const around = [before, a, b, after]
  if (around.some((q) => q.p[1] !== side || q.p[2] !== role)) return false
  const heights = around.map((q) => q.p[6] - q.p[4])
  const size = Math.min(...heights)
  if (!(size > 0) || Math.max(...heights) >= 1.55 * size || !compatibleBoxes(a.p, b.p, span, width)) return false
  // Measure in pitch metres or in units of the smallest shirt on screen.
  if (length(a, b) > (image ? 2.4 * size : 0.44 + 8.9 * span)) return false
  const vx = (b.x - a.x) / span,
    vy = (b.y - a.y) / span
  function agrees(p, q) {
    const dt = q.t - p.t
    if (!compatibleBoxes(p.p, q.p, dt, width)) return false
    const err = Math.hypot(q.x - p.x - vx * dt, q.y - p.y - vy * dt)
    return err <= (image ? 1 + size * (0.12 + 0.8 * dt) : 0.55 + 4.1 * dt)
  }
  return agrees(before, a) && agrees(b, after)
}

// Solve short, inconsistent foot projections together. Splitting each
// excess equally between neighbours avoids lag on an ordinary straight run.
// The raw player array is shared read-only. Only these local x,y copies move.
function constrainRuns(rows, dt, width) {
  if (rows.length < 2) return
  const limit = gapLimit(dt)
  const connected = []
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1],
      b = rows[i]
    // If a foot is clipped immediately before or after a short gap, a
    // neighbouring observation can corroborate the run across that gap.
    const follows = (x, y) =>
      x && y && y.t - x.t <= limit + dt + 0.0001 && sameTeam(x, y) && length(x, y) < 1 + 9 * (y.t - x.t)
    const supported =
      sameTeam(a, b) &&
      length(a, b) < 2.3 + 12 * (b.t - a.t) &&
      (follows(rows[i - 2], b) || follows(a, rows[i + 1]))
    b.cut =
      b.t - a.t > limit ? !supportedRun(rows[i - 2], a, b, rows[i + 1], width) : !compatible(a, b) && !supported
    if (!b.cut) connected.push(i)
  }
  for (let n = 0; n < 14; n++) {
    let largest = 0
    for (let j = 0; j < connected.length; j++) {
      const k = connected[n % 2 ? connected.length - 1 - j : j]
      const a = rows[k - 1],
        b = rows[k]
      const d = length(a, b),
        excess = d - (b.t - a.t) * 9.85
      if (excess <= 0.002) continue
      const factor = (0.5 * excess) / d
      const dx = (b.x - a.x) * factor,
        dy = (b.y - a.y) * factor
      a.x += dx
      a.y += dy
      b.x -= dx
      b.y -= dy
      largest = Math.max(largest, excess)
    }
    if (largest < 0.008) break
  }
}

// Weighted local linear fit. A centred fit keeps constant-speed runs on
// time, unlike a trailing average which leaves the player behind the ball.
function fit(points, lo, hi, t, sigma, dt) {
  let w = 0,
    u = 0,
    u2 = 0,
    x = 0,
    y = 0,
    xu = 0,
    yu = 0
  for (let i = lo; i <= hi; i++) {
    const p = points[i],
      q = i < hi ? points[i + 1] : p
    // Equal time weights inside a short gap avoid switching from the
    // left cluster of measurements to the right one in a single frame.
    const count = Math.max(1, Math.round((q.t - p.t) / Math.max(0.095, dt)))
    for (let j = 0; j < count; j++) {
      const d = lerp(p.t, q.t, j / count) - t
      if (Math.abs(d) > sigma * 5) continue
      const k = Math.exp(-0.5 * (d / sigma) ** 2)
      const px = lerp(p.x, q.x, j / count),
        py = lerp(p.y, q.y, j / count)
      w += k
      u += k * d
      u2 += k * d * d
      x += k * px
      y += k * py
      xu += k * px * d
      yu += k * py * d
    }
  }
  const den = w * u2 - u * u
  const dx = den > 0.00001 ? (w * xu - u * x) / den : 0
  const dy = den > 0.00001 ? (w * yu - u * y) / den : 0
  const ratio = Math.min(1, 11 / Math.max(0.01, Math.hypot(dx, dy)))
  if (ratio < 1 && hi > lo && points[hi].t - points[lo].t < 0.36) {
    const a = points[lo],
      b = points[hi],
      mid = (a.t + b.t) / 2
    return {
      x: (a.x + b.x) / 2 + (t - mid) * dx * ratio,
      y: (a.y + b.y) / 2 + (t - mid) * dy * ratio,
      vx: dx * ratio,
      vy: dy * ratio
    }
  }
  return { x: (x - u * dx) / w, y: (y - u * dy) / w, vx: dx * ratio, vy: dy * ratio }
}

// Average joint offsets in body coordinates, independent of a broadcast pan
// or zoom. Confidence fades into the moving rig when a joint is occluded.
function poseAt(points, lo, hi, t, dt) {
  const pose = []
  const sigma = clamp(dt * 0.78, 0.075, 0.125)
  let total = 0
  for (let i = lo; i <= hi; i++) {
    const { p, joints: row, t: stamp } = points[i]
    const weight = Math.exp(-0.5 * ((stamp - t) / sigma) ** 2)
    total += weight
    if (!row || weight < 0.001) continue
    const height = p[6] - p[4],
      centre = (p[5] + p[3]) / 2
    if (height < 18) continue
    for (let j = 0; j < 12; j++) {
      const k = 1 + 3 * j
      if (!(row[k + 2] > 20)) continue
      const x = (row[k] - centre) / height,
        y = (p[6] - row[k + 1]) / height
      if (Math.abs(x) > 0.86 || y < -0.1 || y > 1.15) continue
      const w = weight * ease((row[k + 2] - 20) / 49)
      const joint = (pose[j] ??= [0, 0, 0])
      joint[0] += x * w
      joint[1] += y * w
      joint[2] += w
    }
  }
  for (const p of pose)
    if (p) {
      p[0] = (1.85 * p[0]) / p[2]
      p[1] = Math.max(0.06, (1.85 * p[1]) / p[2])
      p[2] = clamp(p[2] / Math.max(0.7, total), 0, 1)
    }
  return pose
}

// Only a growing watch feed supplies a history. Compare the revised fit at
// the last displayed timestamp, then retire that difference in about a sample.
// A steady run has no revision, so its feet stay in sync with the ball.
function joinRun(body, point, points, lo, hi, t, dt, sigma, history) {
  const { previous, changed, offsets } = history
  const id = point[0]
  const last = previous?.bodies.get(id)
  if (!last || last.held || last.brief || last.bridged || previous.t < points[lo].t || last.point[1] !== point[1])
    return
  let offset = previous.offsets.get(id)
  if (changed) {
    const revised = fit(points, lo, hi, previous.t, sigma, dt)
    offset = {
      at: previous.t,
      x: last.x - revised.x,
      y: last.y - revised.y,
      vx: last.vx - revised.vx,
      vy: last.vy - revised.vy
    }
  }
  if (!offset) return
  const weight = Math.max(0, 1 - (t - offset.at) / clamp(1.1 * dt, 0.1, 0.18))
  if (!weight) return
  offsets.set(id, offset)
  // Keep the displayed foot within a stride of the new evidence, and
  // respect the same running speed ceiling as the underlying fit.
  const distance = Math.hypot(offset.x, offset.y)
  // Small changes settle sooner. Allow 4 m/s for corrections that fit inside the window.
  const blend = Math.min(
    weight,
    Math.max(0, 1 - (t - offset.at) / Math.max(0.08, distance / 4)),
    1.4 / Math.max(0.001, distance)
  )
  body.x += blend * offset.x
  body.y += blend * offset.y
  body.vx += weight * offset.vx
  body.vy += weight * offset.vy
  const limit = Math.min(1, 11 / Math.max(0.01, Math.hypot(body.vx, body.vy)))
  body.vx *= limit
  body.vy *= limit
}

function player(points, view, t, dt, history) {
  const n = points.findLastIndex((p) => p.t <= t + 0.00001)
  if (n < 0) return null
  const a = points[n]
  // Test on the unmodified track. Changing a neighbour to limit speed
  // must never reconnect two independent runs of the same ID.
  const link = (a, b) => !b.cut
  let lo = n,
    hi = n
  while (lo > 0 && link(points[lo - 1], points[lo])) lo--
  while (hi + 1 < points.length && link(points[hi], points[hi + 1])) hi++
  const start = points[lo],
    end = points[hi]
  const fade = clamp(dt * 1.65, 0.18, 0.28)
  const age = t - start.t,
    behind = t - end.t
  if (behind > fade) return null
  const inView = start.i === view.l ? 1 : ease((age + 0.02) / fade)
  const out = ease(1 - Math.max(0, behind) / fade)
  const brief = hi === lo && !a.owner && view.l !== view.h
  const alpha = inView * out
  if (alpha < 0.018) return null
  const stamp = Math.min(t, end.t)
  const sigma = clamp(1.2 * dt, 0.15, 0.205)
  const body = fit(points, lo, hi, stamp, sigma, dt)
  // At the live edge the final velocity decays over a fraction of a
  // stride. A disappearing runner must not keep sprinting off the pitch.
  let phaseTime = stamp
  if (behind > 0 && hi > lo) {
    const drop = Math.exp(-behind / 0.113)
    const travel = 0.113 * (1 - drop)
    body.x += body.vx * travel
    body.y += body.vy * travel
    body.vx *= drop
    body.vy *= drop
    phaseTime += travel
  }
  const point = [...a.p]
  // A single unclassified shirt between two matching observations should
  // not blink to the neutral kit. Never substitute a different team.
  if (point[1] === '?' && n > lo && n < hi && points[n - 1].p[1] === points[n + 1].p[1])
    point[1] = points[n - 1].p[1]
  if (history && !brief && behind <= 0.0001 && a.i === view.index)
    joinRun(body, point, points, lo, hi, t, dt, sigma, history)
  point[7] = body.x
  point[8] = body.y
  const pose = poseAt(points, lo, hi, stamp, dt)
  const speed = Math.hypot(body.vx, body.vy)
  const moving = ease((speed - 0.42) / 1.5)
  const step = view.steps.get(point[0])
  const rate = step?.rate ?? 1.16
  // At midstance the foot should move back as fast as the hip advances.
  const stride = moving * clamp(speed / (Math.PI * 2 * rate), 0.12, 0.58)
  const phase =
    Math.PI * 2 * (step ? step.cycles + (phaseTime - step.t) * rate : (stamp * rate + point[0] * 0.381966) % 1)
  let ownerWeight = 0,
    sightings = 0
  const kits = new Map()
  for (let k = lo; k <= hi; k++) {
    const obs = points[k],
      elapsed = Math.abs(stamp - obs.t)
    if (obs.owner && obs.t <= t + 0.00001 && t - obs.t < 0.5) {
      ownerWeight = Math.max(ownerWeight, ease(1 - (t - obs.t) / 0.31))
      sightings++
    }
    const key = obs.p[1] + obs.p[2]
    const kit = kits.get(key) ?? { side: obs.p[1], role: obs.p[2], weight: 0 }
    kit.weight += Math.exp(-0.5 * (elapsed / 0.29) ** 2)
    kits.set(key, kit)
  }
  return {
    ...body,
    point,
    pose,
    alpha,
    phase,
    speed,
    moving,
    stride,
    brief,
    ownerWeight: sightings >= 2 ? ownerWeight : 0,
    kits: [...kits.values()],
    bridged: a.i !== view.index,
    held: behind > 0.0001
  }
}

// Reject isolated detours to a distant shirt. A return on two plausible
// feet, a reviewed ball or a touch is never replaced by the estimator.
function ballOutliers(r, ed, lo, hi) {
  const dropped = new Set(),
    recent = []
  for (let i = lo; i <= hi; i++) {
    const f = r.frames[i]
    if (ed.balls?.[f.t] || f.ballReviewed || f.contact?.state === 'touch' || (f.b.length && !pitchBall(f))) {
      recent.length = 0
      continue
    }
    if (!pitchBall(f)) continue
    const right = { i, t: f.t, x: f.b[4], y: f.b[5] }
    while (recent.length && right.t - recent[0].t > 0.421) recent.shift()
    for (let count = 1; count <= Math.min(recent.length - 1, 2); count++) {
      const left = recent.at(-count - 1),
        first = recent.at(-count),
        last = recent.at(-1)
      const gap = right.t - left.t
      if (length(left, right) > 0.82 + 35 * gap || length(first, last) > 1.35 + 24 * (last.t - first.t)) continue
      const jump = (a, b) => length(a, b) > 0.68 + 38 * (b.t - a.t)
      if (!jump(left, first) || !jump(last, right)) continue
      const spike = (p) => {
        const u = (p.t - left.t) / gap
        return Math.hypot(p.x - lerp(left.x, right.x, u), p.y - lerp(left.y, right.y, u)) > 3
      }
      if (!spike(first) || !spike(last)) continue
      for (const p of recent.splice(-count)) dropped.add(p.i)
      break
    }
    recent.push(right)
  }
  return dropped
}

// A longer gap needs two direct measurements on each side with consistent
// velocities. Do not extend a motion candidate, a touch or a manual edit.
function supportedBall(r, ed, view, left, right) {
  const gap = right.t - left.t
  if (gap > 0.56 || left.i <= view.l || right.i >= view.h || length(left, right) > 0.52 + 13 * gap) return false
  const a = r.frames[left.i - 1],
    b = r.frames[left.i],
    c = r.frames[right.i],
    d = r.frames[right.i + 1]
  if (
    [a, b, c, d].some((f) => !pitchBall(f) || f.b[3] === 'flow' || ed.balls?.[f.t] || f.ballReviewed || f.contact)
  )
    return false
  const vx = (right.x - left.x) / gap,
    vy = (right.y - left.y) / gap
  const follows = (p, q) => {
    const dt = q.t - p.t
    return Math.hypot(q.b[4] - p.b[4] - dt * vx, q.b[5] - p.b[5] - dt * vy) < 0.38 + dt * 3.4
  }
  return follows(a, b) && follows(c, d)
}

// Keep exact ball observations, particularly at touches, and use a bounded
// cubic between them. A change of direction must not overshoot an observed kick.
function ballAt(r, ed, view, t, dt) {
  const f = r.frames[view.index]
  if (ed.balls?.[f.t] || (f.b.length && !pitchBall(f))) return null
  const track = []
  const dropped = ballOutliers(r, ed, view.l, view.h)
  let restart = null,
    exit = null
  for (let n = view.l; n <= view.h; n++) {
    const q = r.frames[n]
    if (ed.balls?.[q.t] || (q.b.length && !pitchBall(q))) {
      if (n > view.index) break
      track.length = 0
      continue
    }
    if (!pitchBall(q) || dropped.has(n)) continue
    const point = { t: q.t, x: q.b[4], y: q.b[5], i: n }
    const last = track.at(-1)
    if (last) {
      const d = length(point, last),
        elapsed = point.t - last.t
      const lost = point.i !== last.i + 1
      if ((lost && elapsed > 0.43 && !supportedBall(r, ed, view, last, point)) || d > 0.68 + elapsed * 38) {
        const jump = elapsed <= 0.235
        if (n > view.index) {
          if (jump) exit = point.t
          break
        }
        restart = jump ? point.t : null
        track.length = 0
      }
    }
    track.push(point)
  }
  const index = track.findLastIndex((p) => p.t <= t + 0.00001)
  if (index < 0) return null
  const a = track[index],
    b = track[index + 1]
  const bridge = !!b && b.i > a.i + 1 && t > a.t + 0.0001
  let alpha = b ? 1 : 1 - ease((t - a.t) / clamp(1.5 * dt, 0.15, 0.24))
  if (restart != null) alpha *= ease((t - restart) / clamp(dt, 0.065, 0.135))
  if (exit != null && !b) alpha *= ease((exit - t) / clamp(dt, 0.065, 0.12))
  if (alpha < 0.01) return null
  function component(i, at, key) {
    const a = track[i],
      b = track[i + 1]
    if (!b) return a[key]
    const h = b.t - a.t,
      u = clamp((at - a.t) / h, 0, 1)
    const slope = (x, y) => (y[key] - x[key]) / (y.t - x.t)
    const secant = slope(a, b)
    const tangent = (m) => (m * secant <= 0 ? 0 : (2 * m * secant) / (m + secant))
    const m0 = i ? tangent(slope(track[i - 1], a)) : secant
    const m1 = track[i + 2] ? tangent(slope(b, track[i + 2])) : secant
    const curve = lerp(a[key], b[key], u * u * (3 - 2 * u)) + u * (1 - u) * h * ((1 - u) * m0 - u * m1)
    // Monotone cubic tangents can still accelerate a long pass in the
    // middle of a gap. Blend toward uniform speed when the secant is fast.
    const bend = clamp((45 * h) / Math.max(0.001, length(a, b)) - 1, 0, 1)
    return lerp(lerp(a[key], b[key], u), curve, bend)
  }
  const at = (i, stamp) => [component(i, stamp, 'x'), component(i, stamp, 'y')]
  const point = at(index, t)
  const trace = []
  for (let i = 0; i <= index; i++) {
    const from = track[i],
      to = track[i + 1]
    if (!to || to.t < t - 1.12) continue
    const stop = Math.min(to.t, t)
    if (stop <= from.t) continue
    const inferred = to.i > from.i + 1
    const path = []
    const start = Math.max(from.t, t - 1.12)
    for (let k = 0; k <= 4; k++) path.push(at(i, lerp(start, stop, k / 4)))
    trace.push({ path, inferred })
  }
  // Retain an isolated dot as evidence, but do not steer a close camera
  // by a single uncorroborated detection.
  const supported = track.length > 1 || !!f.ballReviewed || f.contact?.state === 'touch'
  return { point, trace, alpha, supported, bridged: bridge, held: !b && t - a.t > 0.0001 }
}

export function fieldMotion(r, ed, t, live) {
  const i = frameIndex(r.frames, t),
    f = r.frames[i]
  const dt = 1 / (r.fps || 10)
  if (
    !f ||
    !f.map ||
    f.state !== 'play' ||
    t < f.t - 0.00001 ||
    t - f.t > 1.2 * dt ||
    motionBreak(ed, r.settings, f.t, t)
  ) {
    if (live) live.last = null
    return null
  }
  const view = windowAt(r, ed, i, dt)
  let history
  if (live && r.complete === false) {
    const prev = live.last
    const continuous =
      prev &&
      prev.frames === r.frames &&
      prev.edits === view.edits &&
      t >= prev.t &&
      t - prev.t < 0.26 &&
      prev.index >= view.l &&
      r.frames[prev.index] === prev.frame &&
      r.frames[prev.count - 1] === prev.tail
    history = {
      previous: continuous ? prev : null,
      changed: continuous && prev.tail !== view.tail,
      offsets: new Map()
    }
  }
  const bodies = new Map()
  for (const [id, points] of view.people) {
    const body = player(points, view, t, dt, history)
    if (body) bodies.set(id, body)
  }
  // If two identities were seen together they can really cross one another.
  // Suppress a replacement only when its image box takes over the same path.
  for (const [id, body] of bodies) {
    if (!body.bridged) continue
    const track = view.people.get(id)
    const last = track.findLastIndex((row) => row.i < i)
    const a = track[last],
      b = track[last + 1]
    if (!a) continue
    const box = foot(a.p),
      h = a.p[6] - a.p[4]
    if (!body.held && b) {
      const next = foot(b.p),
        fraction = (f.t - a.t) / (b.t - a.t)
      for (let j = 0; j < 2; j++) box[j] = lerp(box[j], next[j], fraction)
    } else if (last > 0) {
      const before = track[last - 1],
        prev = foot(before.p)
      if (a.t - before.t <= 0.24 && compatible(before, a)) {
        const u = Math.min(1, (f.t - a.t) / (a.t - before.t))
        for (let j = 0; j < 2; j++) box[j] += u * (box[j] - prev[j])
      }
    }
    for (const [otherId, q] of bodies) {
      if (q.bridged || q.point[2] !== body.point[2]) continue
      if (!sameTeam({ p: body.point }, { p: q.point }) || length(q, body) > 0.94) continue
      const size = Math.min(h, q.point[6] - q.point[4])
      if (separation(box, foot(q.point)) > 0.31 * size) continue
      const second = view.people.get(otherId)
      const together = track.some(
        (v) =>
          Math.abs(v.t - f.t) < 0.68 &&
          second.some(
            (s) => s.i === v.i && (length(v, s) > 0.86 || separation(foot(s.p), foot(v.p)) > 0.38 * size)
          )
      )
      if (together) continue
      if (q.brief && !body.brief) bodies.delete(otherId)
      else {
        bodies.delete(id)
        break
      }
    }
  }
  if (history)
    live.last = {
      t,
      bodies,
      offsets: history.offsets,
      frames: r.frames,
      index: i,
      frame: f,
      count: r.frames.length,
      tail: view.tail,
      edits: view.edits
    }
  const ball = ballAt(r, ed, view, t, dt)
  return { bodies, ball, scene: f.scene }
}

// Only the 3D painters consume this layer. It never supplies positions to a
// camera, a hit test, the ball model or a possession/shot detector.
const bones = ['Arm', 'ForeArm', 'Hand', 'UpLeg', 'Leg', 'Foot', 'ToeBase'].flatMap((name) => [
  joint['Left' + name] * 3,
  joint['Right' + name] * 3
])

const measuredBall = (f, ed) =>
  pitchBall(f) && !['flow', 'manual'].includes(f.b[3]) && !ed.balls?.[f.t] && !f.ballReviewed

// A contact is not a departure. Recover a sharp ankle observation lost to
// temporal averaging only when the preceding sample corroborates that foot.
function observedFoot(r, ed, view, t, body) {
  const f = view.frame,
    id = body.point[0]
  if (view.index === view.l || f.owner !== id || f.contact?.state !== 'touch') return
  const prev = r.frames[view.index - 1]
  const now = usableContact(f, ed),
    prior = usableContact(prev, ed)
  if (
    !now ||
    !prior ||
    now.prior !== prev.t ||
    prev.owner !== id ||
    prior.foot !== now.foot ||
    !['single', 'touch'].includes(prior.state) ||
    !['L', 'R'].includes(now.foot) ||
    ![now, prior].every((c) => c.track === id && c.weight >= 0.75 && c.gap <= 0.14) ||
    !measuredBall(prev, ed) ||
    !measuredBall(f, ed)
  )
    return
  const foot = now.foot === 'L' ? 10 : 11
  const smooth = body.pose?.[foot]
  if (smooth?.[2] >= 0.9) return
  const track = view.people.get(id)
  const index = track.findIndex((q) => q.i === view.index)
  const row = track[index]
  const k = 1 + foot * 3
  if (
    !row ||
    row.cut ||
    track[index - 1]?.i !== view.index - 1 ||
    !(track[index - 1].joints?.[k + 2] >= 70) ||
    !(row.joints?.[k + 2] >= 70) ||
    row.joints[k + 2] / 100 <= (smooth?.[2] ?? 0)
  )
    return
  const { p, joints } = row,
    h = p[6] - p[4]
  const dx = (joints[k] - (p[3] + p[5]) / 2) / h,
    z = (p[6] - joints[k + 1]) / h
  if (
    h < 18 ||
    Math.abs(dx) > 0.86 ||
    z < -0.1 ||
    z > 1.15 ||
    Math.hypot(joints[k] - f.b[0], joints[k + 1] - f.b[1]) > 0.14 * h
  )
    return
  const fade = ease(1 - (t - f.t) / Math.min(0.15, 1 / r.fps))
  const strength = fade * now.weight * ease((0.9 - (smooth?.[2] ?? 0)) / 0.15)
  if (!strength) return
  // Replace a single pose entry. Both painters apply its confidence once.
  const pose = body.pose?.slice() ?? []
  const target = [1.85 * dx, Math.max(0.06, 1.85 * z), joints[k + 2] / 100]
  pose[foot] = target.map((v, i) => lerp(smooth?.[i] ?? (i === 2 ? 0 : v), v, strength))
  return { pose, foot, strength, angle: Math.atan2(f.b[5] - p[8], f.b[4] - p[7]) }
}

function dribbleWeight(r, ed, view, t, id) {
  const track = view.people.get(id)
  let i = track.findLastIndex((q) => q.i <= view.index)
  let first, last
  for (let n = view.index; n >= view.l && i >= 0; n--) {
    const f = r.frames[n]
    if (
      t - f.t > 0.65 ||
      f.owner !== id ||
      !measuredBall(f, ed) ||
      (f.contact && (f.contact.state === 'duel' || f.contact.track !== id || !usableContact(f, ed)))
    )
      break
    // A hidden player can retain the existing rhythm through a brief gap
    // while ownership and the ball are still observed.
    if (track[i].i !== n) continue
    const q = track[i--]
    if (Math.hypot(f.b[4] - q.x, f.b[5] - q.y) >= 1.8) break
    last ??= q.t
    first = q.t
    if (q.cut) break
  }
  return last > first
    ? ease((last - first) / 0.22) * ease((t - first) / 0.32) * ease((0.42 - (t - last)) / 0.28)
    : 0
}

// A measured departure, not a predicted event. In ordinary playback even a
// completed file must wait for the ball to leave. A confirmed route in slow
// review also admits the plant and backswing before that departure.
function departure(r, ed, view, t, anchors) {
  const frames = r.frames
  for (let i = view.l + 1; i < (anchors?.length ? view.h : view.index); i++) {
    const f = frames[i],
      before = frames[i - 1],
      next = frames[i + 1]
    const age = t - f.t
    if (age > 0.58 || age < -0.38 || (next.t > t && !anchors)) continue
    if (![before, f, next].every((q) => measuredBall(q, ed) && q.contact?.state !== 'duel')) continue
    const dx = next.b[4] - f.b[4],
      dy = next.b[5] - f.b[5]
    const review = anchors?.some(([x, y], n) => {
      const end = anchors[n + 1]
      if (!end || Math.hypot(x - f.b[4], y - f.b[5]) >= 1) return false
      const u = end[0] - x,
        v = end[1] - y
      return u * dx + v * dy > 0.7 * Math.hypot(u, v) * Math.hypot(dx, dy)
    })
    if (next.t > t && !review) continue
    const id = f.owner
    if (
      id == null ||
      before.owner !== id ||
      next.owner === id ||
      f.contact?.state === 'duel' ||
      (f.contact && f.contact.track !== id)
    )
      continue
    const track = view.people.get(id)
    const k = track?.findIndex((q) => q.i === i)
    if (!(k > 0) || track[k].cut || track[k - 1].i !== i - 1) continue
    const a = track[k],
      p = a.p
    if (p[2] !== 'player' || Math.hypot(a.x - f.b[4], a.y - f.b[5]) > 1.65) continue
    const current = track.findLastIndex((q) => q.i <= view.index)
    if (current < 0 || track.slice(Math.min(k, current) + 1, Math.max(k, current) + 1).some((q) => q.cut)) continue
    const speed = Math.hypot(dx, dy) / (next.t - f.t)
    const incoming = Math.hypot(before.b[4] - f.b[4], before.b[5] - f.b[5]) / (f.t - before.t)
    if (Math.hypot(dx, dy) < 1.45 || speed < Math.max(9, incoming + 5)) continue
    const contact = usableContact(f, ed)
    if (f.contact && !contact) continue
    const touch = contact && ['single', 'touch'].includes(contact.state)
    if (
      !touch &&
      (incoming > 7 ||
        Math.hypot(a.x - f.b[4], a.y - f.b[5]) > 1 ||
        before.owner !== frames[i - 2]?.owner ||
        i - 2 < view.l)
    )
      continue
    // Speed selects a compact or full swing. No inference about goal,
    // receiver or result, and no use of a future shot/pass classification.
    const key = speed < 21 ? 'bg_pass' : 'torschuss'
    const weight = ease(review ? (age + 0.38) / 0.23 : (t - next.t) / 0.13) * ease((0.58 - age) / 0.32)
    if (weight > 0)
      return {
        id,
        key,
        weight,
        angle: Math.atan2(dy, dx),
        age,
        ball: f.b,
        mirror: touch ? contact.foot === 'L' : (f.b[4] - a.x) * dy - (f.b[5] - a.y) * dx > 0
      }
  }
}

// An airborne detection alone cannot identify a header. Require an explicit
// reviewed description, a matching track and a ball beside that player's head.
function header(r, ed, view, t) {
  for (let i = view.index; i >= view.l; i--) {
    const f = r.frames[i],
      age = t - f.t
    if (age > 0.55) break
    if (f.b?.[3] !== 'air' || f.contact || ed.balls?.[f.t]) continue
    for (const event of [...(ed.patches ?? []), ...(r.events ?? [])]) {
      if (
        event.t !== f.t ||
        event.scene !== f.scene ||
        (event.known ?? f.t) > t ||
        !(event.reviewed || event.source === 'manual') ||
        ed.hidden?.includes(event.id) ||
        ed.patches?.some((e) => e.id === event.id && e !== event) ||
        !['shot', 'pass'].includes(event.type) ||
        !/^(헤딩( 슛| 패스)?|header)$/i.test(event.note)
      )
        continue
      const id = event.track,
        track = view.people.get(id)
      const p = track?.find((q) => q.i === i)?.p
      if (!p || p[2] !== 'player' || track.some((q) => q.i > i && q.i <= view.index && q.cut)) continue
      const h = p[6] - p[4]
      if (h < 18 || Math.hypot(f.b[0] - (p[3] + p[5]) / 2, f.b[1] - p[4] - 0.08 * h) > 0.21 * h) continue
      const weight = ease((t - (event.known ?? f.t)) / 0.09) * ease((0.55 - age) / 0.3)
      if (weight) return { id, key: 'kopfball', age, weight }
    }
  }
}

// The two renderers have different proportions, but share the anatomical
// order of the measured pose. On a y-down pitch local left is (sin,-cos).
export function playerMotions(r, ed, t, bodies, { anchors, checking, suppressActions, pose = true } = {}) {
  const view = windowAt(r, ed, frameIndex(r.frames, t), 1 / (r.fps || 10))
  const enabled =
    !checking &&
    !suppressActions &&
    !ed.balls?.[view.frame.t] &&
    !view.frame.ballReviewed &&
    view.frame.contact?.state !== 'duel'
  const action = enabled && (departure(r, ed, view, t, anchors) ?? header(r, ed, view, t))
  const result = new Map()
  for (const [id, body] of bodies) {
    const { point, moving, speed, phase } = body
    if (point[2] === 'ref' || body.brief) continue
    const strike = action?.id === id ? action : null
    const keeper = point[2] === 'keeper'
    const weight = keeper ? 1 : moving + (1 - moving) * (strike?.weight ?? 0)
    if (!weight) continue
    let angle = Math.atan2(body.vy, body.vx)
    const turn = (target, w) => (angle += w * Math.atan2(Math.sin(target - angle), Math.cos(target - angle)))
    const f = view.frame
    if (keeper) {
      const ball = !checking && measuredBall(f, ed)
      turn(ball ? Math.atan2(f.b[5] - point[8], f.b[4] - point[7]) : point[7] < 52.5 ? 0 : Math.PI, 1 - moving)
    }
    // These three clips start at right-foot support. Share the integrated
    // cycle count across speed changes and brief occlusions.
    const cycles = phase / (2 * Math.PI)
    const gait = (key, options) => sampleMotion(key, cycles * motionInfo(key).period, options)
    const run = ease((speed - 3) / 3)
    const out = gait(run === 1 ? 'la_lauf' : 'la_traben')
    if (run > 0 && run < 1) gait('la_lauf', { out, weight: run })
    if (keeper) sampleMotion('tw_bereit', t, { out, weight: 1 - moving })
    else if (enabled && f.owner === id) {
      const dribble = dribbleWeight(r, ed, view, t, id)
      if (dribble) gait('la_dribbeln', { out, weight: dribble })
    }
    const touch = enabled && pose && !keeper && !strike && observedFoot(r, ed, view, t, body)
    if (strike) {
      const { key, age, mirror, weight: w } = strike
      sampleMotion(key, motionInfo(key).contact + age, { out, mirror, weight: w / weight })
      if (strike.angle != null) turn(strike.angle, w / weight)
    }
    const c = Math.cos(angle),
      s = Math.sin(angle)
    // Pull only the striking foot toward the measured ball, bounded to keep
    // the leg within reach even when the distant character is enlarged.
    const foot = strike?.mirror ? 10 : 11
    const contact = strike?.ball ? strike.weight * ease(1 - Math.abs(strike.age) / 0.13) : 0
    result.set(id, {
      angle,
      weight,
      strike,
      pose: touch?.pose,
      project(project, scale, i, x, y) {
        const j = bones[i],
          left = out[j],
          up = out[j + 1],
          forward = out[j + 2]
        let u = c * forward + s * left,
          v = s * forward - c * left
        if (touch && i === touch.foot + 2) {
          // Only the shoe turns toward the present ball. Keep the ankle,
          // heading and gait independent of the eventual outgoing path.
          const ankle = bones[touch.foot]
          const ax = c * out[ankle + 2] + s * out[ankle],
            ay = s * out[ankle + 2] - c * out[ankle]
          const length = Math.hypot(u - ax, v - ay)
          u = lerp(u, ax + length * Math.cos(touch.angle), touch.strength)
          v = lerp(v, ay + length * Math.sin(touch.angle), touch.strength)
        }
        if (contact && (i === foot || i === foot + 2 || i === foot - 2)) {
          const ankle = bones[foot]
          const dx = (strike.ball[4] - x) / scale - (c * out[ankle + 2] + s * out[ankle])
          const dy = (strike.ball[5] - y) / scale - (s * out[ankle + 2] - c * out[ankle])
          const pull =
            contact * (i === foot - 2 ? 0.4 : 1) * Math.min(1, 0.32 / Math.max(0.001, Math.hypot(dx, dy)))
          u += pull * dx
          v += pull * dy
        }
        return project(x + scale * u, y + scale * v, scale * up)
      }
    })
  }
  return result
}

// Camera pixels remain meaningful during an uncalibrated shot. Keep these
// trajectories separate from fieldMotion: screen distances cannot establish
// speed, possession, passing lanes, contacts or who touched the ball.
const foot = (p) => [(p[3] + p[5]) * 0.5, p[6]]
const separation = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
const find = (f, id) => f?.p.find((p) => p[0] === id)

function cameraPair(a, b, dt, ed, settings) {
  return (
    a?.state === 'play' &&
    b?.state === 'play' &&
    a.scene === b.scene &&
    a.period === b.period &&
    b.t > a.t &&
    b.t - a.t <= 1.38 * dt &&
    !motionBreak(ed, settings, a.t, b.t)
  )
}

export function compatibleBoxes(p, q, elapsed, width) {
  const h = p[6] - p[4],
    j = q[6] - q[4]
  return (
    p[0] === q[0] &&
    (p[1] === q[1] || p[1] === '?' || q[1] === '?') &&
    Math.max(h, j) < Math.min(h, j) * 1.65 &&
    separation(foot(p), foot(q)) < width * (0.012 + Math.min(0.17, elapsed * 0.68)) + 0.22 * Math.min(h, j)
  )
}

function supportedBoxes(prev, last, next, following, id, width) {
  const box = (f) => {
    const p = find(f, id)
    if (!p) return null
    const [x, y] = foot(p)
    return { x, y, p, t: f.t }
  }
  return supportedRun(box(prev), box(last), box(next), box(following), width, true)
}

function imagePlayer(prev, last, next, following, p, t, width) {
  const height = p[6] - p[4]
  const age = t - last.t
  if (next) {
    const q = find(next, p[0])
    const elapsed = next.t - last.t
    if (!q || elapsed > supportedSpan || !compatibleBoxes(p, q, elapsed, width)) return
    if (elapsed > 0.44 && !supportedBoxes(prev, last, next, following, p[0], width)) return
    return {
      p: p.slice(0, 7).map((value, i) => (i < 3 ? value : lerp(value, q[i], age / elapsed))),
      alpha: 0.84 - 0.18 * Math.sin((Math.PI * age) / elapsed)
    }
  }
  const a = find(prev, p[0])
  if (!a || age >= 0.27 || !compatibleBoxes(a, p, last.t - prev.t, width)) return
  const u = (0.12 * (1 - Math.exp(-age / 0.12))) / (last.t - prev.t)
  const x = (foot(p)[0] - foot(a)[0]) * u,
    y = (p[6] - a[6]) * u
  if (Math.hypot(x, y) > height * 1.08) return
  return {
    p: [p[0], p[1], p[2], p[3] + x, p[4] + y, p[5] + x, p[6] + y],
    alpha: 1 - ease(age / 0.27)
  }
}

// Use measurements on both sides for saved footage. The live tail can
// coast only from two recent samples. A cut is a boundary in both cases.
export function pictureMotion(r, ed, t, frame) {
  if (frame?.state !== 'play') return frame
  const { frames, settings } = r
  const { sampleWidth: w, sampleHeight: h } = r.info
  const i = frameIndex(frames, t),
    dt = 1 / (r.fps || 10)
  const current = frames[i]
  if (!current || t - current.t > 1.2 * dt || motionBreak(ed, settings, current.t, t)) return frame
  const result = { ...frame, p: [...frame.p], fading: new Map() }
  let lo = i,
    hi = i
  const pair = (n) => cameraPair(frames[n], frames[n + 1], dt, ed, settings)
  while (lo > 0 && t - frames[lo - 1].t <= supportedSpan + supportTail && pair(lo - 1)) lo--
  while (hi < frames.length - 1 && frames[hi + 1].t - t <= supportedSpan + supportTail && pair(hi)) hi++
  const checked = new Set()
  for (let k = i; k >= lo && t - frames[k].t <= supportedSpan; k--) {
    const last = frames[k]
    for (const p of last.p) {
      if (checked.has(p[0])) continue
      checked.add(p[0])
      // Begin at the left observation. Waiting until the first missing
      // sample would move the box by a full 100-170 ms in one display tick.
      if (k === i && (t <= last.t + 0.00001 || hi <= i || find(frames[i + 1], p[0]))) continue
      let j = i + 1
      while (j <= hi && !find(frames[j], p[0])) j++
      if (j > hi && (k === i || hi < frames.length - 1)) continue
      // A different shirt may take over the same tracker path and the old
      // number may reappear afterwards. Do not draw two actors on that path.
      if (j <= hi) {
        if (frames[j].t - last.t > supportedSpan) continue
        const q = find(frames[j], p[0])
        const a = foot(p),
          b = foot(q)
        let blocked = false
        for (let n = k + 1; n < j && !blocked; n++) {
          const u = (frames[n].t - last.t) / (frames[j].t - last.t)
          const point = a.map((x, d) => lerp(x, b[d], u))
          blocked = frames[n].p.some((v) => separation(foot(v), point) < 0.28 * Math.min(p[6] - p[4], v[6] - v[4]))
        }
        if (blocked) continue
      }
      const item = imagePlayer(
        k > lo ? frames[k - 1] : null,
        last,
        frames[j],
        j < hi ? frames[j + 1] : null,
        p,
        t,
        w
      )
      if (!item || item.alpha < 0.05) continue
      const point = foot(item.p)
      if (point[0] <= 0 || point[0] >= w || point[1] <= 0 || point[1] >= h) continue
      if (
        result.p.some(
          (q) => q[0] !== p[0] && separation(foot(q), point) < 0.28 * Math.min(p[6] - p[4], q[6] - q[4])
        )
      )
        continue
      if (k === i) {
        const index = result.p.findIndex((q) => q[0] === p[0])
        if (index >= 0) result.p[index] = item.p
      } else {
        result.p.push(item.p)
        result.fading.set(p[0], item.alpha)
      }
    }
  }
  const enteringGap = t > current.t + 0.00001 && i < hi && !frames[i + 1].b.length
  if ((!frame.b.length || enteringGap) && !frame.ballReviewed) {
    let a = i,
      b = i + 1
    while (a > lo && !frames[a].b.length && !ed.balls?.[frames[a].t]) a--
    while (b < hi && !frames[b].b.length && !ed.balls?.[frames[b].t]) b++
    const left = frames[a],
      right = frames[b]
    if (
      b > a + 1 &&
      b <= hi &&
      left.b.length &&
      right.b.length &&
      !ed.balls?.[left.t] &&
      !ed.balls?.[right.t] &&
      !left.contact &&
      !right.contact &&
      right.t - left.t <= 0.235 &&
      separation(left.b, right.b) < w * 0.12
    ) {
      result.b = [0, 1].map((d) => lerp(left.b[d], right.b[d], (t - left.t) / (right.t - left.t)))
      result.ballAlpha = 0.62
    }
  }
  return result
}

// Use hysteresis when a calibration blinks on and off. Retain an explicitly
// labelled previous board for a short dropout, never a previous owner or shot.
export function pitchView(r, ed, t, frame, smooth) {
  if (frame?.state !== 'play') return { mode: 'off', frame }
  const direct = { mode: frame.map ? 'field' : 'screen', frame }
  if (!smooth) return direct
  const { frames, settings } = r
  const i = frameIndex(frames, t),
    dt = 1 / (r.fps || 10)
  let start = i
  while (start > 0 && frames[start].t > t - 1.1 && cameraPair(frames[start - 1], frames[start], dt, ed, settings))
    start--
  let confirmed, first
  for (let n = start; n <= i; n++) {
    const row = frames[n]
    if (!row.map) {
      first = null
      continue
    }
    first ??= row
    if (first === frames[start] || row.t - first.t >= 0.25 || (confirmed && row.t - confirmed.t <= 0.34))
      confirmed = row
  }
  if (confirmed === frames[i]) return direct
  if (confirmed && t - confirmed.t <= 0.34) return { mode: 'recent', frame: confirmed }
  return { mode: 'screen', frame }
}
