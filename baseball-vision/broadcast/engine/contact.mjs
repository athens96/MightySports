import { flashes } from './release.mjs'
import { width } from './field.mjs'

// The batter can cover the exact impact. Look for a separate run of
// transient highlights in the same shot. Never turn the extrapolated
// crossing of two paths into a point, a time of contact or a fair call.
export function departingBall(frames, offset, pitch, swing) {
  const last = pitch.ball.at(-1)
  const hitters = pitch.platePlayers?.batter
  if (
    !last ||
    pitch.kind !== 'pitch' ||
    pitch.view !== 'plate' ||
    !swing ||
    swing.related !== pitch.id ||
    (swing.kind !== 'swing' && !(swing.kind === 'bunt' && swing.bat?.length >= 6)) ||
    Math.abs(swing.ms - last.ms) > 270 ||
    pitch.ball.length < 4 ||
    swing.player.length < 3 ||
    !hitters?.length ||
    frames.length < 8 ||
    frames[0].ms > last.ms ||
    frames.at(-1).ms - last.ms < 180
  )
    return
  const hitter = hitters[Math.floor(hitters.length * 0.7)]
  if (Math.abs(hitter.x - last.x) > 220 || Math.abs(hitter.y - last.y) > 180) return
  const left = Math.max(26, Math.round(last.x) - 325),
    right = Math.min(width - 26, Math.round(last.x) + 325)
  const top = offset + 18
  const box = { left, top, offset, w: right - left, h: frames[0].pixels.length / width - 36 }
  const mask = new Uint8Array(box.w * box.h),
    queue = new Uint32Array(mask.length)
  const cloud = []
  for (let i = 2; i < frames.length - 2; i++) {
    const f = frames[i]
    if (f.ms <= last.ms || f.ms - last.ms > 520) continue
    if (f.ms - frames[i - 2].ms > 108 || frames[i + 2].ms - f.ms > 108) return
    const hits = flashes(frames, i, box, mask, queue, true).filter(compact)
    if (hits.length > 48) return
    cloud.push(hits)
  }
  const path = exitFrom(pitch.ball, cloud, hitter)
  if (path && independent(path, frames, offset)) return path
}

// Bright jersey trim, a catcher's mask and a pair of batting gloves
// sometimes make a very straight sequence of moving highlights. Compare
// a ring outside each spot, before and after it passed. Use camera motion
// to align the background, just as in flashes(). A genuine ball can pass
// in front of a moving player without being carried by that player.
const ring = []
for (let y = -19; y <= 19; y += 2)
  for (let x = -19; x <= 19; x += 2) {
    const d = x * x + y * y
    if (d >= 129 && d <= 361) ring.push(y * width + x)
  }
function independent(path, frames, offset) {
  let background = 0,
    clear = 0,
    distinct = 0
  for (const point of path) {
    const i = frames.findIndex((f) => f.ms === point.ms)
    const f = frames[i],
      before = frames[i - 2],
      after = frames[i + 2]
    const center = (point.y - offset) * width + point.x
    const at = (other) => center + other.x - f.x + (other.y - f.y) * width
    const a = at(before),
      b = at(after)
    let count = 0,
      total = 0
    for (const k of ring) {
      if (Math.abs(before.pixels[a + k] - after.pixels[b + k]) > 30) count++
      total += f.pixels[center + k]
    }
    const ratio = count / ring.length
    background += ratio
    if (ratio < 0.2) clear++
    // Allow a long flight against the catcher when the same bright core
    // consistently separates from the surrounding uniform.
    if (path.length >= 6) {
      let peak = 0
      for (let dy = -5; dy <= 5; dy++)
        for (let dx = -5; dx <= 5; dx++)
          if (dx * dx + dy * dy <= 31) peak = Math.max(peak, f.pixels[center + dy * width + dx])
      if (peak - total / ring.length > 75) distinct++
    }
  }
  const mean = background / path.length
  return clear >= 2 && (mean < 0.25 || (mean < 0.32 && distinct === path.length))
}
const compact = (h) =>
  h.area >= 17 && h.area <= 156 && h.peak >= 36 && Math.max(h.dx, h.dy) <= 22 && h.area >= 0.3 * h.dx * h.dy

// Check departure from the last incoming points, then direction, spacing
// and shape over the outgoing segment. Only measured centers are returned.
function exitFrom(ball, cloud, batter) {
  const last = ball.at(-1)
  if (ball.length < 4 || !cloud.length) return
  const u0 = last.x - (last.pan?.[0] ?? 0),
    v0 = last.y - (last.pan?.[1] ?? 0)
  const begin = ball.find((p) => p.ms >= last.ms - 234) ?? ball[0]
  const incX = u0 - begin.x + (begin.pan?.[0] ?? 0),
    incY = v0 - begin.y + (begin.pan?.[1] ?? 0)
  const inc = Math.hypot(incX, incY)
  if (inc < 18) return
  let best,
    rank = 0,
    alternative = 0
  for (let i = 0; i < Math.min(cloud.length, 6); i++)
    for (const a of cloud[i]) {
      const adx = a.u - u0,
        ady = a.v - v0,
        d0 = Math.hypot(adx, ady)
      if (d0 > Math.min(147, 38 + 50 * (i + 1)) || d0 < 4) continue
      for (let j = i + 3; j < cloud.length; j++)
        for (const b of cloud[j]) {
          const vx = b.u - a.u,
            vy = b.v - a.v,
            span = (b.ms - a.ms) * 0.03
          const d = Math.hypot(vx, vy),
            speed = d / span
          if (d < 71 || speed < 8 || speed > 87 || Math.max(a.area, b.area) > 2.55 * Math.min(a.area, b.area))
            continue
          const cos = (vx * incX + vy * incY) / (d * inc)
          if (cos > 0.7 && speed < (inc / ((last.ms - begin.ms) * 0.03)) * 1.9) continue
          const along = (adx * vx + ady * vy) / d
          const across = Math.abs(adx * vy - ady * vx) / d
          if (along < -(13 + 12 * i) || along > speed * (1.9 + i) + 36 || across > 24) continue
          // Reject a coincidental pair unless the frames in between support it.
          const match = [a]
          for (let k = i + 1; k < j; k++) {
            let min = Infinity,
              hit
            for (const h of cloud[k]) {
              const dx = h.u - a.u,
                dy = h.v - a.v,
                pr = (dx * vx + dy * vy) / d,
                len = (h.ms - a.ms) * 0.03
              const dd = Math.abs(dx * vy - dy * vx) / d
              if (
                pr < 6 ||
                pr > d - 5 ||
                dd > Math.min(6, 2.5 + d * 0.015) ||
                Math.abs(pr - len * speed) > Math.max(8, speed * 0.88)
              )
                continue
              if (Math.max(a.area, h.area) > 3 * Math.min(a.area, h.area)) continue
              const err = dd + 0.25 * Math.abs(pr - len * speed)
              if (err < min) {
                min = err
                hit = h
              }
            }
            if (hit && Math.hypot(hit.u - match.at(-1).u, hit.v - match.at(-1).v) > 3) match.push(hit)
          }
          match.push(b)
          if (
            match.length < 4 ||
            match.length < (span + 1) * 0.58 ||
            match.some((h, k) => k && h.ms - match[k - 1].ms > 109)
          )
            continue
          const area = match.map((h) => h.area),
            min = Math.min(...area),
            max = Math.max(...area),
            peak = match.reduce((s, h) => s + h.peak, 0) / match.length
          if (peak < 70 || max > min * (match.length >= 6 ? 2.55 : 2.2)) continue
          const steps = []
          for (const [k, h] of match.entries())
            if (k) {
              const p = match[k - 1]
              steps.push(Math.hypot(h.u - p.u, h.v - p.v) / ((h.ms - p.ms) * 0.03))
            }
          if (match.length < 6 && match.some((h, k) => k && h.ms - match[k - 1].ms > 70)) continue
          // Avoid the hands or the barrel rotating around the rear shoulder.
          if (!batter || Math.hypot(b.x - batter.x, b.y - batter.y) < 88) continue
          if (
            (b.x - a.x) * (batter.x - u0) > 0 &&
            Math.abs(b.y - batter.y) < 97 &&
            Math.abs(b.x - batter.x) < 122
          )
            continue
          if (match.length < 5 && (min < 24 || across > 15)) continue
          // Longer paths can include a slower apex. Allow up to a pixel
          // of rounding at each end of a measured step.
          if (Math.max(...steps) > Math.min(...steps) * 2.6 + (match.length >= 6 ? 2 : 0)) continue
          const score =
            match.length * 5 + peak * 0.018 + d * 0.01 - across * 0.18 - 0.55 * i - (max / min - 1) * 2
          if (best && !best.some((h) => match.includes(h)))
            alternative = Math.max(alternative, Math.min(score, rank))
          if (score > rank) {
            best = match
            rank = score
          }
        }
    }
  if (rank > alternative + 2) return best
}
