import { width } from './field.mjs'
import { flashes } from './release.mjs'
import { ballLight } from './zone-arc.mjs'

// A cut directly into the delivery can omit the lift. The same centre-field
// camera may show a small arch above the receiver, or a long motion blur
// across the screen. Check the observed motion of the throwing body first.
const median = (values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]
const framesBetween = (a, b) => (b.ms - a.ms) * 0.03

function mound(poses, id, ms) {
  const track = poses.filter((p) => p.id === id && p.role === 'pitcher' && ms - p.ms <= 1140)
  const receivers = poses.filter((p) => p.role === 'catcher' && ms - p.ms <= 1140)
  if (
    track.length < 5 ||
    receivers.length < 3 ||
    track.at(-1).ms - track[0].ms < 320 ||
    !poses.some((p) => p.role === 'batter' && ms - p.ms < 410)
  )
    return
  const height = median(track.map((p) => p.h)),
    x = median(track.map((p) => p.x))
  const home = { x: median(receivers.map((p) => p.x)), y: median(receivers.map((p) => p.y)) }
  const gap = Math.abs(x - home.x)
  if (
    height < 153 ||
    height > 333 ||
    gap < 68 ||
    gap > 410 ||
    Math.abs(home.x - width / 2) > width * 0.2 ||
    !track.some((p) => p.reach > 0.33 || p.stride > 0.39)
  )
    return
  const ranges = (fn) => Math.max(...track.map(fn)) - Math.min(...track.map(fn))
  const crossing = gap > 240 && ranges((p) => p.u) > height * 0.22 && track.some((p) => p.stride > 0.52)
  if (
    !crossing &&
    (!track.some((p) => p.lean > 0.118) ||
      ranges((p) => p.lean) < 0.066 ||
      (ranges((p) => p.u) < height * 0.087 && ranges((p) => p.neck + p.v - p.y) < height * 0.093))
  )
    return
  return { track, x, home, height, sign: Math.sign(home.x - x), wide: gap > 224 }
}

// Search short stable shots only. Retain points that brighten, darken
// again and have a visible local boundary. Motion-blurred balls can be
// wider than the normal tracker permits. A nearly head-on ball needs
// a longer comparison interval near the top of the arc.
function spots(frames, offset, scene) {
  const { home, x, wide } = scene
  const left = Math.max(32, Math.floor(Math.min(x, home.x) - 44))
  const top = Math.max(offset + 25, Math.floor(home.y - 148))
  const right = Math.min(width - 32, Math.ceil(Math.max(x, home.x) + 85))
  const bottom = Math.min(offset + frames[0].pixels.length / width - 25, Math.ceil(home.y + 52))
  const box = { left, top, w: right - left, h: bottom - top, offset }
  if (box.h < 78) return []
  const size = box.w * box.h,
    mask = new Uint8Array(size),
    queue = new Uint32Array(size)
  const cloud = []
  for (let i = 2; i < frames.length - 2; i++) {
    const f = frames[i],
      row = []
    for (const lag of wide ? [2] : [2, 3]) {
      if (!frames[i - lag] || !frames[i + lag] || frames[i + lag].ms - frames[i - lag].ms > lag * 77) continue
      for (const p of flashes(frames, i, box, mask, queue, true, lag)) {
        if (
          p.peak < 78 ||
          p.area < 22 ||
          p.area > (wide ? 315 : 203) ||
          p.dx < (wide ? 12 : 5) ||
          p.dy < 5 ||
          p.dy > 18 ||
          p.dx > (wide ? 33 : 19) ||
          (!wide && p.dx > 2 * p.dy) ||
          p.dy > p.dx * 2 ||
          row.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 4)
        )
          continue
        const { mid, lower } = ballLight(f, p, offset, wide ? 2.3 : 1.8)
        if (mid < (wide ? 136 : 155) || lower < (wide ? 7 : 9)) continue
        row.push(p)
      }
    }
    cloud.push(row.length <= 9 ? row : [])
  }
  return cloud
}

// Three observed samples define a short quadratic in image time. Score
// only the OTHER observed components near that curve. Never output an
// extrapolation or carry a point over an edit.
function fit(cloud, i, j, a, b, m, wide, sign) {
  const t = framesBetween(a, m),
    L = framesBetween(a, b)
  if (t < L * 0.28 || t > L * 0.72) return
  const dx = b.u - a.u,
    dy = b.v - a.v,
    s = t * (L - t)
  const ax = ((dx * t) / L - m.u + a.u) / s,
    ay = ((dy * t) / L - m.v + a.v) / s
  const vx = dx / L - ax * L,
    vy = dy / L - ay * L
  if (ay < (wide ? 0.14 : 0.31) || ay > 1.38 || vy < -19 || vy + 2 * ay * L > 22) return
  if (wide) {
    if (vx * sign < 22 || vx * sign > 47 || ax * sign > 0.26 || ax * sign < -1.85 || vy > 6) return
  } else if (Math.abs(ax) > 0.77 || Math.abs(vx) > 12 || vy > -2.8 || vy + 2 * ay * L < 4.8) return
  const points = [a]
  let error = 0
  for (let k = i + 1; k < j; k++) {
    let min = wide ? 5.25 : 3.82,
      chosen
    for (const p of cloud[k]) {
      const f = framesBetween(a, p)
      const d = Math.hypot(p.u - a.u - f * (vx + ax * f), p.v - a.v - f * (vy + ay * f))
      if (d >= min) continue
      min = d
      chosen = p
    }
    if (chosen) {
      error += min
      points.push(chosen)
    }
  }
  points.push(b)
  const n = points.length
  if (
    n < 7 ||
    n < L * 0.66 ||
    error > (n - 3) * (wide ? 2.8 : 2.07) ||
    points.some((p, k) => k && p.ms - points[k - 1].ms > (wide ? 103 : 140))
  )
    return
  if (wide) {
    if (points.filter((p) => p.dx >= 18 && p.dx >= p.dy * 1.55 && p.area > 110).length < 5) return
  } else {
    const low = Math.min(...points.map((p) => p.v))
    if (
      a.v - low < 8 ||
      b.v - low < 10 ||
      points.filter((p) => p.peak >= 118 && p.area >= 54).length < 5 ||
      points.filter((p) => Math.abs(p.v - low) < 7).length < 2
    )
      return
  }
  return { points, score: n * 3 - error * 0.47 - L * 0.16 }
}
export function editedArc(frames, offset, poses, id, ms) {
  if (
    frames.length < 13 ||
    frames.some(
      (f, k) =>
        k && (f.ms - frames[k - 1].ms > 50 || Math.abs(f.x - frames[0].x) + Math.abs(f.y - frames[0].y) > 7)
    )
  )
    return
  const scene = mound(poses, id, ms)
  if (!scene) return
  const { track, x, home, sign, height, wide } = scene
  const cloud = spots(frames, offset, scene)
  let best
  for (let i = 0; i < cloud.length - 6; i++)
    for (const a of cloud[i]) {
      if (
        Math.abs(a.x - x) > height * 0.72 ||
        a.y > home.y + 18 ||
        (a.x - x) * sign < (wide ? -26 : 18) ||
        !track.some((p) => Math.abs(p.ms - a.ms) < 235 && (p.reach > (wide ? 0.25 : 0.33) || p.stride > 0.39))
      )
        continue
      for (let j = i + 6; j < Math.min(i + 18, cloud.length); j++)
        for (const b of cloud[j]) {
          const span = framesBetween(a, b),
            dx = (b.u - a.u) * sign
          if (
            span > 17.1 ||
            span < 6.8 ||
            Math.hypot(b.x - home.x, b.y - home.y) > height * 0.51 ||
            (wide ? dx / span < 21 || dx / span > 42 : Math.abs(dx) > 90 || Math.abs(b.v - a.v) > 97) ||
            (!wide && b.x * sign > home.x * sign + 29)
          )
            continue
          for (let k = i + 2; k < j - 1; k++)
            for (const m of cloud[k]) {
              const r = fit(cloud, i, j, a, b, m, wide, sign)
              if (r && (!best || r.score > best.score)) best = r
            }
        }
    }
  if (best) return { track, points: best.points }
}
