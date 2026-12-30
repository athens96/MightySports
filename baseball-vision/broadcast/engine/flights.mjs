import { width, height } from './field.mjs'

// A glint on an umpire's mask can pass the geometric flight checks even
// when that person was hidden from the pose model. Compare the texture
// just outside the spot in the camera and object coordinate systems.
const offsets = [7, 9, 11, 13].flatMap((r) =>
  Array.from({ length: 24 }, (_, i) => {
    const x = Math.round(r * Math.cos((i * Math.PI) / 12))
    const y = Math.round(r * Math.sin((i * Math.PI) / 12))
    return { r, x, y, offset: y * width + x }
  })
)
const fits = (x, y) => x >= 14 && y >= 14 && x < width - 14 && y < height - 14
const centerIndex = (x, y) => Math.round(x) + width * Math.round(y)
function texture(point, light) {
  if (!light || !fits(point.x, point.y) || Math.max(point.w, point.h) > 15) return
  const start = centerIndex(point.x, point.y)
  const values = new Uint8Array(offsets.length)
  for (let i = 0; i < offsets.length; i++) values[i] = light[start + offsets[i].offset]
  return values
}
export function attachedTexture(path, light) {
  const a = path.points[0],
    b = path.points.at(-1)
  if (!a.texture || !b.texture || !light) return false
  const x = a.u + b.x - b.u,
    y = a.v + b.y - b.v
  if (!fits(x, y)) return false
  const fixed = centerIndex(x, y)
  const radius = Math.max(a.w, a.h, b.w, b.h) * 0.8
  let movedError = 0,
    fixedError = 0,
    n = 0,
    wins = 0
  for (const [i, s] of offsets.entries()) {
    if (s.r < radius || Math.hypot(x + s.x - b.x, y + s.y - b.y) < radius) continue
    const still = Math.min(60, Math.abs(a.texture[i] - light[fixed + s.offset]))
    const moved = Math.min(60, Math.abs(a.texture[i] - b.texture[i]))
    movedError += moved
    fixedError += still
    if (still - moved > 10) wins++
    n++
  }
  return n >= 40 && wins >= n * 0.2 && movedError < fixedError * 0.69 && fixedError - movedError > 4 * n
}

// Keep several short paths in contention. Every point must come from a measured
// component. Predictions are used only to decide which component to examine next.
function nextPoint(p, b, t) {
  const dt = (b.ms - p.ms) / 33.3333
  const vx = (b.u - p.u) / dt,
    vy = (b.v - p.v) / dt
  const speed = Math.hypot(vx, vy)
  if (speed < 1.35 || speed > 133 || dt > 4.8) return
  const scale = Math.abs(Math.log(b.area / p.area))
  if (scale > 1.05) return
  let error = 0
  if (t) {
    const diff = Math.hypot(vx - t.vx, vy - t.vy)
    const limit = 3.3 + Math.min(speed, t.speed) * 0.51
    const cosine = (vx * t.vx + vy * t.vy) / (speed * t.speed)
    // A 30→24 or 30→25 conversion omits every few source frames. Permit a
    // single uneven step only for a collinear set of clear, similar points.
    const skipped =
      dt >= 1.15 &&
      cosine > 0.965 &&
      Math.max(speed, t.speed) < Math.min(speed, t.speed) * 2.35 &&
      p.clear &&
      b.clear &&
      p.quality > 0.79 &&
      b.quality > 0.79 &&
      scale < 0.45
    // Captured timestamps can alternate between short and long intervals
    // while the underlying broadcast advances by one source frame each time.
    // Check the actual spacing over two consecutive steps as a second test.
    const prior = t.points.at(-2)
    const a = Math.hypot(p.u - prior.u, p.v - prior.v)
    const current = Math.hypot(b.u - p.u, b.v - p.v)
    const span = b.ms - prior.ms
    const uneven =
      span >= 40 &&
      span <= 112 &&
      cosine > 0.87 &&
      Math.max(a, current) < Math.min(a, current) * 1.72 &&
      Math.min(prior.quality, p.quality, b.quality) > 0.66 &&
      scale < 0.58 &&
      Number(prior.clear) + Number(p.clear) + Number(b.clear) >= 2
    if ((diff > limit && !skipped && !uneven) || cosine < 0.45) return
    error = diff / limit
    if (uneven) {
      const spacing = Math.hypot(b.u - 2 * p.u + prior.u, b.v - 2 * p.v + prior.v)
      error = Math.min(error, spacing / (3.3 + Math.min(a, current) * 0.51))
    }
  }
  const points = t ? [...t.points, b] : [p, b]
  const score =
    (t?.score ?? p.quality) + b.quality + 0.48 - error * 0.72 - scale * 0.42 - (b.inside ? 0.33 : 0)
  return { points, vx, vy, speed, score }
}

// A pan along a fence can make many separate letter strokes pass the
// moving-highlight test at once. A few of them can be linked in the wrong
// order by a nearest-point tracker. Require a wide row of changing spots
// across several frames before suppressing a level track on that row.
function onMovingBand(p, candidates) {
  if (candidates.length < 8) return false
  let n = 0,
    min = p.x,
    max = p.x
  for (const q of candidates)
    if (Math.abs(q.y - p.y) <= 14) {
      n++
      min = Math.min(min, q.x)
      max = Math.max(max, q.x)
    }
  return n >= 8 && max - min >= width * 0.25
}
export function followsBand(points) {
  if (points.length < 4 || points.filter((p) => p.movingBand).length < Math.ceil(points.length * 0.7))
    return false
  const dx = Math.abs(points.at(-1).x - points[0].x)
  const ys = points.map((p) => p.y)
  return dx > 20 && Math.max(...ys) - Math.min(...ys) < Math.max(14, dx * 0.125)
}

function qualify(t) {
  const ps = t.points,
    n = ps.length
  if (n < 4) return false
  const a = ps[0],
    b = ps[n - 1]
  const d = Math.hypot(b.u - a.u, b.v - a.v)
  const free = ps.filter((p) => !p.inside).length
  const clear = ps.filter((p) => p.clear).length
  const travel = Math.hypot(b.x - a.x, b.y - a.y)
  // A telephoto view often puts the ball inside a player's bounding box,
  // even if it travels over a plain patch beside their arm. Only accept
  // these overlaps with sustained contrast, speed and a consistent size.
  const crossesBox =
    n >= 5 &&
    d >= 32 &&
    free >= 2 &&
    clear >= n * 0.8 &&
    ps.every((p) => p.quality > 0.84) &&
    Math.max(...ps.map((p) => p.area)) < Math.min(...ps.map((p) => p.area)) * 1.55
  if (d < 21 || travel < 19 || (free < Math.ceil(n * 0.48) && !crossesBox) || t.score / n < 0.5) return false
  if (followsBand(ps)) return false
  if (
    clear < Math.ceil(n * 0.52) &&
    !(n >= 5 && d > 150 && clear >= n * 0.3 && free >= n * 0.75 && t.score / n > 0.86)
  )
    return false
  if (ps.filter((p) => p.y < 98).length > n * 0.38) return false
  if (n === 4) {
    // A center-field camera projects a fast pitch onto a short screen path.
    // At 15–20 fps four original detections can span the entire flight.
    const compact =
      b.ms - a.ms >= 135 &&
      clear >= 3 &&
      free >= 2 &&
      ps.every((p) => p.quality > 0.76) &&
      Math.max(...ps.map((p) => p.area)) < Math.min(...ps.map((p) => p.area)) * 1.85
    if (d < (compact ? 34 : 47) || t.score / n < 0.64) return false
  }
  if (Math.abs(b.y - a.y) < 2 && d < 56) return false
  const pxPerSecond = (d * 1000) / (b.ms - a.ms)
  if (pxPerSecond < 93) return false
  t.distance = Math.round(d)
  t.rank = Math.min(12, n) + Math.min(6, d / 32) + (t.score / n) * 2 + free / n + (clear / n) * 3
  return true
}

export class Flights {
  constructor() {
    this.reset()
  }
  reset() {
    this.prev = []
    this.tracks = []
  }
  update(frame, people, light) {
    if (frame.cut) this.reset()
    // A tab capture may deliver the same broadcast frame twice. Retain the
    // last measurement briefly, without generating a point for the held frame.
    if (
      !frame.cut &&
      !frame.candidates.length &&
      frame.delta < 0.7 &&
      this.prev.length &&
      frame.ms - this.prev[0].ms < 145
    ) {
      return { best: undefined, paths: [], short: [] }
    }
    const now = frame.candidates.map((c) => ({
      ...c,
      movingBand: onMovingBand(c, frame.candidates),
      texture: texture(c, light),
      ms: frame.ms,
      u: c.x - frame.shift.x,
      v: c.y - frame.shift.y,
      inside: people.some(
        (p) => c.x >= p.x - 4 && c.x <= p.x + p.w + 4 && c.y >= p.y - 4 && c.y <= p.y + p.h + 4
      )
    }))
    const options = []
    for (const b of now) {
      let best
      for (const t of this.tracks) {
        if (t.points.length >= 26) continue
        const branch = nextPoint(t.points.at(-1), b, t)
        if (branch && (!best || best.score < branch.score)) best = branch
      }
      if (best) options.push(best)
      // A trajectory can start in either direction. Do not require a user click
      // or a stationary scoreboard to initialize the first pair.
      for (const a of this.prev) {
        const pair = nextPoint(a, b, null)
        if (pair) options.push(pair)
      }
    }
    this.prev = now
    options.sort((a, b) => b.score - a.score)
    this.tracks = options.slice(0, 155)
    const paths = this.tracks.filter(qualify).sort((a, b) => b.rank - a.rank)
    // Short paths cannot qualify alone. The plate detector can corroborate
    // these with a delivery, a swinging batter and both anchors in one shot.
    const short = this.tracks.filter((t) => {
      const ps = t.points,
        a = ps[0],
        b = ps.at(-1)
      if (ps.length > 3 || b.ms - a.ms < 50 || (ps.length === 3 && b.ms - a.ms < 75)) return false
      if (!b.clear || ps.some((p) => p.quality < 0.79) || ps.filter((p) => p.clear).length < 2) return false
      if (ps.filter((p) => p.inside).length > 1 || Math.abs(Math.log(b.area / a.area)) > 0.53) return false
      t.distance = Math.hypot(b.u - a.u, b.v - a.v)
      return t.distance > 36 && t.speed > 9 && t.speed < 95
    })
    return { best: paths[0], paths, short }
  }
}
