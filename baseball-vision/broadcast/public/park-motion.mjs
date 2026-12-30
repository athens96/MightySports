// Drawing only. All input positions are the camera projection in the
// existing reconstruction. Never feed the fitted path into the ledger.
const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
const clamp = (x, a, b) => Math.max(a, Math.min(x, b))
const keys = ['x', 'y', 'z']
const pose = ['arms', 'lift', 'lean', 'hand', 'glove', 'reach', 'raised', 'leftX', 'leftY', 'rightX', 'rightY']

// Compare changes in the image in units of the player's height. A close-up
// must not move a runner as far as a pan in a wide shot with tiny shirts.
// Retain the original anchor and never assume a particular base or route.
function relativeStep(anchor, a, b) {
  if (!(a.foot > a.y + 6 && b.foot > b.y + 6)) return null
  const height = clamp(a.foot - a.y + b.foot - b.y, 24, 340)
  const dx = b.x - a.x - (b.pan?.[0] ?? 0) + (a.pan?.[0] ?? 0)
  const dy = b.y - a.y - (b.pan?.[1] ?? 0) + (a.pan?.[1] ?? 0)
  return { x: clamp(anchor.x + (1.8 * dx) / height, -72, 72), z: clamp(anchor.z - (3.6 * dy) / height, -4, 110) }
}

function relativeSteps(path, source, start, end) {
  for (let i = start; i <= end; i++) {
    const point = source[i].anchor ?? (i > start && relativeStep(path[i - 1], source[i - 1], source[i]))
    if (point) Object.assign(path[i], point)
  }
}

// Persist a reference to each observed runner's current screen-relative
// origin. Never integrate again from the first frame of a sliding queue.
export class LiveReferences {
  tracks = new Map()
  samples = new WeakMap()

  update(frame, makePoint, project) {
    const { ms, people } = frame
    for (const [id, row] of this.tracks) if (ms - row.sample.ms > 340) this.tracks.delete(id)
    const catcher = people.find((q) => q.role === 'catcher')
    const center = catcher ? catcher.x + catcher.w / 2 : 480
    for (const p of people) {
      if (p.id == null) continue
      const id = p.id,
        sample = makePoint(p, frame),
        prior = this.tracks.get(id)
      const role = p.role === 'player' ? 'moving' : p.role
      const same = prior?.role === role && prior.sample.ms < ms
      const plate = p.backstopHome ?? center
      const side = same ? prior.side : (sample.x < plate ? 1 : -1) * (p.backstopHome != null ? -1 : 1)
      let anchor
      if (role === 'moving') {
        if (!sample.diamond && same && prior.anchor) {
          anchor = relativeStep(prior.anchor, prior.sample, sample)
          if (anchor) {
            const dx = anchor.x - prior.anchor.x,
              dz = anchor.z - prior.anchor.z
            const rate = Math.min(1, (0.0108 * (sample.ms - prior.sample.ms)) / (Math.hypot(dx, dz) || 0.01))
            anchor.x = prior.anchor.x + dx * rate
            anchor.z = prior.anchor.z + dz * rate
          }
        }
        if (!anchor) {
          const { x, z } = project(sample)
          anchor = { x, z }
        }
      }
      const since = same && !prior.sample.diamond && !sample.diamond ? prior.since : sample.ms
      const state = { sample, role, anchor, side, since }
      this.samples.set(p, state)
      this.tracks.set(id, state)
    }
  }
}

// A new field calibration can invalidate the earlier relative origin.
// When the two estimates cannot be reconciled, dissolve at the boundary
// instead of inventing a sprint across the park.
export function calibrationOpacity(points, ms, rate) {
  let alpha = 1
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i]
    if (a.layout === b.layout || b.transition || !(b.layout === 'diamond' || a.layout === 'diamond')) continue
    const gap = b.ms - a.ms
    if (gap > 200 || distance(a, b) <= gap * rate) continue
    const t = clamp((Math.abs(ms - b.ms) - 17) / 105, 0, 1)
    alpha = Math.min(alpha, t * t * (3 - 2 * t))
  }
  return alpha
}

function forwardLimit(rows, start, end, speed) {
  for (let i = start + 1; i <= end; i++) {
    const a = rows[i - 1],
      b = rows[i],
      max = (speed * (b.ms - a.ms)) / 1000
    const d = distance(a, b)
    if (d > max) for (const key of keys) b[key] = a[key] + ((b[key] - a[key]) * max) / d
  }
}

// Symmetric projection onto a speed bound. Endpoints of short tracking
// glitches move together instead of leaving a long tail behind the action.
function limit(path, start, end, speed) {
  for (let pass = 0; pass < 12; pass++) {
    let excess = 0
    for (let k = start + 1; k <= end; k++) {
      const i = pass % 2 ? end - k + start + 1 : k
      const a = path[i - 1],
        b = path[i]
      const d = distance(a, b),
        over = d - ((b.ms - a.ms) * speed) / 1000
      if (over <= 0.0005) continue
      excess = Math.max(excess, over)
      for (const key of keys) {
        const change = (0.5 * over * (b[key] - a[key])) / d
        a[key] += change
        b[key] -= change
      }
    }
    if (excess < 0.004) return
  }
  // A prolonged camera move may still have residual error. Project once
  // more in temporal order without moving the earlier frame again.
  forwardLimit(path, start, end, speed)
}

function smooth(path, start, end, span) {
  const copy = path.slice(start, end + 1)
  for (let i = start; i <= end; i++) {
    const p = copy[i - start],
      out = (path[i] = { ...p })
    let first = i,
      last = i
    while (first > start && p.ms - copy[first - 1 - start].ms < span) first--
    while (last < end && copy[last + 1 - start].ms - p.ms < span) last++
    if (first === last) continue
    const weights = copy.slice(first - start, last - start + 1).map((q) => (1 - ((q.ms - p.ms) / span) ** 2) ** 2)
    for (const key of [...keys, ...pose]) {
      if (!Number.isFinite(p[key])) continue
      let sum = 0,
        mass = 0
      for (let k = first; k <= last; k++) {
        const q = copy[k - start]
        if (!Number.isFinite(q[key])) continue
        const w = weights[k - first]
        mass += w
        sum += w * q[key]
      }
      if (mass) out[key] = sum / mass
    }
  }
}

function link(a, b, stable, p, q) {
  const dt = b.ms - a.ms
  if (!(dt > 0 && dt <= (stable ? 420 : 340)) || a.layout !== b.layout) return false
  if (stable || dt <= 127 || distance(a, b) < 1.9 + 0.014 * dt) return true
  if (a.layout !== 'relative' || !(p.foot > p.y && q.foot > q.y)) return false
  const height = Math.min(p.foot - p.y, q.foot - q.y) * 2
  const dx = q.x - p.x - (q.pan?.[0] ?? 0) + (p.pan?.[0] ?? 0)
  const dy = q.y - p.y - (q.pan?.[1] ?? 0) + (p.pan?.[1] ?? 0)
  return Math.hypot(dx, dy) < (0.55 + dt * 0.005) * height
}

export function playerPath(points, source, role) {
  const path = points.map((p) => ({ ...p }))
  const fixed = ['pitcher', 'catcher', 'umpire', 'batter', 'baseUmpire'].includes(role)
  for (let start = 0, end; start < path.length; start = end + 1) {
    end = start
    while (end + 1 < path.length && link(path[end], path[end + 1], fixed, source[end], source[end + 1])) end++
    if (start) path[start].cut = true
    if (path[start].layout === 'relative') relativeSteps(path, source, start, end)
    if (end === start) continue
    smooth(path, start, end, fixed ? 126 : 174)
    limit(path, start, end, fixed ? 6.4 : 10.8)
  }
  alignRelative(path, source)
  return path
}

// When a short run ends on the first calibrated photograph, use the
// measured change in the runner's box to anchor the screen-only part.
// Its layout stays relative. Never use it to decide if a runner touched.
function alignRelative(path, source) {
  for (let k = 1; k < path.length; k++) {
    const a = path[k - 1],
      b = path[k]
    if (a.layout === b.layout || b.ms - a.ms > 170) continue
    const arriving = b.layout === 'diamond' && a.layout === 'relative'
    if (!arriving && !(a.layout === 'diamond' && b.layout === 'relative')) continue
    const anchor = arriving ? k : k - 1,
      i = arriving ? k - 1 : k,
      step = arriving ? -1 : 1
    let end = i
    while (path[end + step]?.layout === 'relative' && !path[Math.max(end, end + step)].cut) end += step
    if (Math.abs(path[end].ms - path[anchor].ms) > 850) continue
    if (arriving && path[end]?.transition) continue
    // The display may already have advanced half the live buffer. A
    // landmark found later must never move a runner retrospectively.
    if (arriving && b.ms - source[i].since > 145) continue
    const at = relativeStep(path[anchor], source[anchor], source[i])
    if (!at) continue
    const dx = at.x - path[anchor].x,
      dz = at.z - path[anchor].z
    const distance = Math.hypot(dx, dz),
      limit = 0.0108 * (b.ms - a.ms)
    if (distance > limit) {
      // A zoom can expose the feet an instant after a smaller torso
      // observation. Check the centre against camera movement before
      // bounding the step. Never join a distant detection.
      const u = source[anchor],
        v = source[i]
      const height = Math.max(12, u.foot - u.y + v.foot - v.y)
      const move = (axis, n) => v[axis] - u[axis] - (v.pan?.[n] ?? 0) + (u.pan?.[n] ?? 0)
      if (Math.hypot(move('x', 0), move('y', 1)) > height * 0.45) continue
      at.x = path[anchor].x + (dx * limit) / distance
      at.z = path[anchor].z + (dz * limit) / distance
    }
    const x = at.x - path[i].x,
      z = at.z - path[i].z
    for (let j = i; j !== end + step; j += step) {
      path[j].x += x
      path[j].z += z
      path[j].estimated = true
    }
    b.transition = true
  }
}

// When the short buffer has no next frame, wind down at the last trustworthy
// sample. No new measurement is appended to the path.
export function presentation(path, ms) {
  const head = path.at(-1)
  const age = ms - head.ms
  if (age <= 0) return {}
  const a = path.at(-2)
  const coast = a && head.ms > a.ms ? (68 * (1 - Math.exp(-age / 68))) / (head.ms - a.ms) : 0
  return {
    x: head.x + (head.x - (a?.x ?? head.x)) * coast,
    z: head.z + (head.z - (a?.z ?? head.z)) * coast,
    estimated: true,
    opacity: 1 - clamp((age - 55) / 250, 0, 1) ** 2
  }
}

// Two references on each side of the hole must agree with the image
// displacement. Only for the inset, never the evidence overlay. A return
// over the top of the picture must keep its two separate segments.
function sameFlight(p, a, b, q) {
  if (!p || !q) return false
  const gap = b.ms - a.ms
  const rate = (u, v) => {
    const dt = v.ms - u.ms
    if (!(dt > 0 && dt <= 200)) return
    return [(v.x - u.x) / dt, (v.y - u.y) / dt]
  }
  const before = rate(p, a),
    through = rate(a, b),
    after = rate(b, q)
  if (!through || !before || !after) return false
  const speed = Math.hypot(...through)
  if (!(speed > 0.025 && speed < 1.15)) return false
  for (const v of [before, after]) {
    const velocity = Math.hypot(...v)
    if (velocity > 0.06 && v[0] * through[0] + v[1] * through[1] < 0) return false
    const error = Math.hypot(through[0] - v[0], through[1] - v[1])
    if (gap * error > 14 + gap * (speed * 0.34 + 0.036)) return false
  }
  return true
}

// A single flight can be split at a detector switch. Join only the same
// lens, parent play and a shared (or very close) image endpoint. Preserve
// the longer current track when a second candidate is inside it.
export function fieldFlights(events) {
  const joined = []
  const tracks = events.slice().sort((a, b) => a.ball[0].ms - b.ball[0].ms || b.ball.at(-1).ms - a.ball.at(-1).ms)
  for (const event of tracks) {
    const previous = joined.at(-1)
    if (
      !previous ||
      previous.view !== event.view ||
      previous.related !== event.related ||
      event.shotStart == null ||
      previous.shotStart !== event.shotStart
    ) {
      joined.push(event)
      continue
    }
    const a = previous.ball.at(-1),
      b = event.ball[0]
    const dt = b.ms - a.ms
    if (dt <= 0 && event.ball.at(-1).ms <= a.ms) continue
    const d = Math.hypot(a.x - b.x, a.y - b.y)
    const close = d <= 3 + dt * 0.7
    if (
      dt >= 0 &&
      dt <= 200 &&
      close &&
      (dt <= 83 || (dt <= 135 && d <= 8) || sameFlight(previous.ball.at(-2), a, b, event.ball[1]))
    ) {
      const more = dt === 0 ? event.ball.slice(1) : event.ball
      joined[joined.length - 1] = {
        ...previous,
        ball: [...previous.ball, ...more],
        endMs: event.endMs,
        signals: [...(previous.signals || []), ...(event.signals || [])]
      }
    } else {
      // Inconsistent overlapping candidates. Stay on the supported path,
      // release it and start the second one only on independent evidence.
      const suffix = dt < 66 ? event.ball.filter((p) => p.ms >= a.ms + 66) : event.ball
      if (suffix.length < 2) continue
      joined[joined.length - 1] = { ...previous, releaseAt: suffix[0].ms - 35 }
      joined.push({ ...event, ball: suffix })
    }
  }
  return joined
}

// Worker results revise a rolling window. Rate-limit only the last
// small correction to an already displayed, uninterrupted identity.
// An incompatible change of coordinate system is a new acquisition.
export function followDisplay(before, scene) {
  const dt = scene.ms - before?.ms
  if (!before?.smooth || !scene.smooth || scene.shot !== before.shot || !(dt > 0 && dt <= 250)) return scene
  const prior = new Map(before.people.map((p) => [p.id, p]))
  const people = []
  for (const p of scene.people) {
    const a = p.id != null && prior.get(p.id)
    if (!a || a.role !== p.role || (p.role !== 'moving' && p.role !== 'player')) {
      people.push(p)
      continue
    }
    const d = distance(p, a)
    const max = 0.0118 * dt
    if (d <= max) {
      people.push(p)
      continue
    }
    if (a.layout !== p.layout || d > max + 2.5) continue
    const next = { ...p, estimated: true }
    for (const axis of keys) next[axis] = a[axis] + ((p[axis] - a[axis]) * max) / d
    if (p.path?.at(-1)?.ms === scene.ms)
      next.path = [...p.path.slice(0, -1), { ...p.path.at(-1), x: next.x, y: next.y, z: next.z }]
    people.push(next)
  }
  return { ...scene, people }
}

// The uncalibrated field view is a diagram. Fast pans and the near edge
// of a zoom can move one image pixel over a large part of the ground.
// Bound the schematic movement, keeping measured contact times unchanged.
export function ballPath(points, kind, source, live = false) {
  if (points.length < 2 || kind === 'return') return points
  const rows = points.map((p) => ({ ...p }))
  if ((kind === 'pitch' || kind === 'repeat') && source?.length === points.length) {
    for (let i = 2; i < rows.length - 1; i++) {
      const dt = rows[i].ms - rows[i - 1].ms
      if (dt > 105 && dt <= 168 && sameFlight(source[i - 2], source[i - 1], source[i], source[i + 1]))
        rows[i].transition = true
    }
  }
  for (let start = 0, end; start < rows.length; start = end + 1) {
    end = start
    while (
      end + 1 < rows.length &&
      rows[end + 1].ms - rows[end].ms <= 200 &&
      rows[end].layout === rows[end + 1].layout
    )
      end++
    if (end > start) (live ? forwardLimit : limit)(rows, start, end, 54)
  }
  return rows
}
