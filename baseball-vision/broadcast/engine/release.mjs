// A second look at a measured delivery when the one-frame detector lost
// the ball on a jersey or a sign. Work in the same shot's luminance buffer.
// Interior samples must appear and disappear in this same shot.
import { width } from './field.mjs'

const tick = 1000 / 30
export function flashes(frames, i, box, mask, queue, outgoing = false, lag = 2) {
  const { left, top, w, h, offset } = box
  const current = frames[i],
    before = frames[i - lag] ?? frames[i + 3],
    after = frames[i + lag]
  const align = (f) => f.x - current.x + (f.y - current.y) * width
  const a = align(before),
    b = align(after)
  const light = current.pixels,
    { exposure } = current
  mask.fill(0)
  const low = (outgoing ? 92 : 110) * exposure,
    delta = (outgoing ? 20 : 25) * exposure
  for (let y = 1; y < h - 1; y++) {
    let k = left + 1 + (top - offset + y) * width,
      pos = y * w + 1
    for (let x = 1; x < w - 1; x++, k++, pos++) {
      const l = light[k]
      if (l < low) continue
      const change = l - Math.max(before.pixels[k + a], after.pixels[k + b])
      if (change >= delta) mask[pos] = change
    }
  }
  return flashComponents(current, box, mask, queue, outgoing ? 'outgoing' : 'normal')
}

export function flashComponents(current, box, mask, queue, mode) {
  const { left, top, w, h } = box
  const { ms, exposure } = current
  const outgoing = mode === 'outgoing',
    fragment = mode === 'fragment'
  const hits = []
  for (let start = w; start < w * (h - 1); start++) {
    if (!mask[start]) continue
    let n = 1,
      head = 0,
      minX = w,
      maxX = 0,
      minY = h,
      maxY = 0,
      xx = 0,
      yy = 0,
      weight = 0,
      peak = 0
    queue[0] = start | (mask[start] << 20)
    mask[start] = 0
    while (head < n) {
      const item = queue[head++],
        p = item & 0xfffff,
        v = item >>> 20
      const x = p % w,
        y = Math.floor(p / w)
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
      weight += v
      xx += x * v
      yy += y * v
      peak = Math.max(v, peak)
      for (let j = p - w; j <= p + w; j += w) {
        for (let adj = j - 1; adj <= j + 1; adj++) {
          if (mask[adj]) {
            queue[n++] = adj | (mask[adj] << 20)
            mask[adj] = 0
          }
        }
      }
    }
    const dx = maxX - minX + 1,
      dy = maxY - minY + 1
    if (
      n < (fragment ? 5 : 9) ||
      n > (outgoing ? 340 : 212) ||
      dx < (fragment ? 2 : 4) ||
      dx > (outgoing ? 34 : 24) ||
      dy < (fragment ? 2 : 3) ||
      dy > (outgoing ? 29 : 19) ||
      dx > dy * (outgoing ? 4.3 : 2.9) ||
      dy > dx * (outgoing || fragment ? 3 : 1.65) ||
      n < dx * dy * (outgoing ? 0.29 : 0.37) ||
      peak < 36 * exposure ||
      minX <= 1 ||
      maxX >= w - 2 ||
      minY <= 1 ||
      maxY >= h - 2
    )
      continue
    const x = left + Math.round(xx / weight),
      y = top + Math.round(yy / weight)
    hits.push({
      ms,
      x,
      y,
      u: x - current.x,
      v: y - current.y,
      area: n,
      peak,
      ...(outgoing ? { dx, dy } : {})
    })
  }
  return hits
}

// Fit only the short projected segment of an incoming pitch. Pixel-space
// curvature helps select observations; it never supplies an unobserved point.
function segment(cloud, sign, home, loose, streak = false) {
  let best,
    bestScore = 0
  for (let i = 0; i < cloud.length - 4; i++)
    for (const a of cloud[i]) {
      const startGap = (home.x - a.x) * sign
      if (startGap < 4 || a.y > home.y + 34) continue
      for (let j = i + 4; j < cloud.length; j++)
        for (const b of cloud[j]) {
          const span = (b.ms - a.ms) / tick,
            dx = b.u - a.u,
            dy = b.v - a.v
          const speed = (dx * sign) / span
          if (streak && (speed < 15 || span < 4.85 || dx * sign < 104)) continue
          const deltaX = Math.abs(b.x - a.x - dx),
            deltaY = Math.abs(b.y - a.y - dy)
          // A white shin guard moving with the batter's forward step can
          // trace a short level line just below the catcher before release.
          if (a.y >= home.y - 4 && startGap > 45 && dy < 7) continue
          if (
            (span > 8 && b.area < 12) ||
            span > 15.5 ||
            dx * sign < 34 ||
            speed < 3.3 ||
            speed > 34 ||
            deltaX + deltaY > 9 ||
            Math.abs(dy) > Math.abs(dx) * 0.73 ||
            Math.hypot(home.x - b.x, home.y - b.y) > Math.min(190, 70 + speed * 5.6) ||
            (b.x - home.x) * sign > 44 ||
            b.y > home.y + 74
          )
            continue
          const through = (b.x - home.x) * sign > 5
          if (through && (loose || speed > 10 || span < 6.9 || startGap > 45)) continue
          for (const bend of streak
            ? [speed * 0.018, speed * 0.026]
            : speed > 10
              ? [0, speed * 0.021]
              : [0, -0.19])
            for (const curve of streak ? [0.24, 0.42, 0.57] : [0.32, 0.08, 0.6]) {
              const path = [a]
              let gap = 0,
                error = 0
              for (let k = i + 1; k < j; k++) {
                let bestHit,
                  distance = 4.25
                for (const p of cloud[k]) {
                  const t = (p.ms - a.ms) / tick
                  const d = Math.hypot(
                    p.u - a.u - (dx * t) / span - sign * bend * t * (span - t),
                    p.v - a.v - (dy * t) / span + curve * t * (span - t)
                  )
                  if (d < distance) {
                    distance = d
                    bestHit = p
                  }
                }
                if (bestHit) {
                  if (bestHit.ms - path.at(-1).ms > (streak ? 174 : 105)) {
                    gap = 1
                    break
                  }
                  path.push(bestHit)
                  error += distance
                }
              }
              if (gap || b.ms - path.at(-1).ms > 105) continue
              path.push(b)
              const n = path.length
              // A batter can cover a whole section of the trajectory.
              // Require independently observed motion on both sides of
              // one gap. Keep those times empty, including in playback.
              if (streak) {
                const split = path.findIndex((p, k) => k > 0 && p.ms - path[k - 1].ms > 105)
                if (
                  split > 0 &&
                  (split < 4 ||
                    n - split < 3 ||
                    n < 9 ||
                    path.slice(split).some((p, k) => k > 0 && p.ms - path[split + k - 1].ms > 71))
                )
                  continue
              }
              if (streak) {
                const long = path.filter(
                  (p) => p.area >= 70 && p.dx >= 14 && p.dx > p.dy * 1.4 && p.peak >= 51
                )
                // A low pitch accelerates down in the image, shortening
                // the horizontal smear. Demand a longer, compact path in
                // that case, with a verified drop and bright leading edge.
                const low =
                  n >= 7 &&
                  dx * sign >= 116 &&
                  dy >= 35 &&
                  b.y >= home.y + 8 &&
                  path.slice(0, 4).every((p) => p.dx >= 12 && p.dy >= 7 && p.area >= 83 && p.peak >= 86) &&
                  path.filter((p) => p.dx >= 10 && p.dx >= 1.18 * p.dy && p.area >= 44 && p.peak >= 61)
                    .length >= 6
                if (n < 6 || (long.length < 4 && !low)) continue
              }
              const median = path.map((p) => p.area).sort((x, y) => x - y)[Math.floor(n / 2)]
              if (
                b.area < median * 0.21 ||
                a.area < median * 0.21 ||
                b.area > median * 4 ||
                a.area > median * 4 ||
                n < (through || speed < 6 ? 7 : loose ? 6 : 5) ||
                n < (j - i + 1) * 0.59 ||
                path.filter((p) => p.area >= 18 && p.peak >= 62).length < 3 ||
                path.filter((p) => p.area < 14).length > n * 0.35 ||
                path.some((p, k) => k && (p.u - path[k - 1].u) * sign < 1)
              )
                continue
              const score =
                n +
                Math.abs(dx) / 80 -
                error / n +
                path.reduce((val, p) => val + Math.min(96, p.peak), 0) / (n * 55)
              if (score > bestScore) {
                best = path
                bestScore = score
              }
            }
        }
    }
  return best
}

export function deliveryCenters(frames, offset, pc, home, at, loose = false, streak = false) {
  if (!pc || !home || frames.length < 10 || Math.abs(pc.x - home.x) < 60 || Math.abs(pc.x - home.x) > 440)
    return
  const left = Math.max(26, Math.floor(Math.min(pc.x, home.x) - 85))
  const right = Math.min(width - 26, Math.ceil(Math.max(pc.x, home.x) + 85))
  const top = Math.max(offset + 26, Math.floor(home.y - 147))
  const bottom = Math.min(offset + frames[0].pixels.length / width - 26, Math.ceil(home.y + 88))
  const box = { left, top, w: right - left, h: bottom - top, offset }
  if (box.h < 60) return
  const count = box.w * box.h,
    mask = new Uint8Array(count),
    queue = new Uint32Array(count)
  const cloud = []
  for (let i = 2; i < frames.length - 2; i++) {
    const f = frames[i]
    if (f.ms < at - 395 || f.ms > at + 965 || f.ms - frames[i - 2].ms > 105 || frames[i + 2].ms - f.ms > 105)
      continue
    if ([frames[i - 2], frames[i + 2]].some((p) => Math.abs(p.x - f.x) + Math.abs(p.y - f.y) > 15)) return
    const row = streak
      ? flashes(frames, i, box, mask, queue, true, 1).filter(
          (p) =>
            p.dx >= 6 &&
            p.dy >= 4 &&
            p.dy <= 19 &&
            p.dx >= p.dy * 0.94 &&
            p.area >= 25 &&
            (p.peak >= 44 || (p.peak >= 39 && p.dx >= 14 && p.dx >= 2 * p.dy && p.area >= 60))
        )
      : flashes(frames, i, box, mask, queue)
    if (row.length > 32) row.length = 0
    cloud.push(row)
  }
  const path = segment(cloud, Math.sign(home.x - pc.x), home, loose, streak)
  if (path && Math.abs(path[0].ms - at) <= 600) return path
}

// A broadcast can switch to home while the ball is in the air. Only a
// short-lived boolean crosses this cut. Coordinates and tracks start anew.
export function sideExtension(tracks, ms) {
  for (const history of tracks.values()) {
    const track = history.filter((p) => ms - p.ms <= 830 && p.h > 120 && p.y > 285 && !p.close)
    if (track.length < 5 || !track.some((a) => a.role === 'mound')) continue
    for (const p of track.slice(-3)) {
      if (ms - p.ms > 230 || p.lean < 0.15 || p.stride < 0.38 || p.w < p.h * 0.65) continue
      if (
        track.some(
          (a) =>
            p.ms - a.ms >= 130 &&
            p.ms - a.ms <= 460 &&
            a.reach > 0.36 &&
            a.stride > 0.34 &&
            Math.abs(p.u - a.u) > p.h * 0.18 &&
            p.lean > a.lean + 0.05
        )
      )
        return true
    }
  }
  return false
}

// At the beginning of a shot there is no earlier image to subtract.
// For the two boundary frames use two later images. Interior points
// must pass normal bidirectional subtraction. Require a unique family
// of bright compact components approaching the catcher's glove.
export function arrivalCenters(frames, offset, pc, home) {
  if (!pc || !home || frames.length < 9 || Math.abs(home.x - pc.x) < 86) return
  const start = frames[0]
  const sign = Math.sign(home.x - pc.x)
  const left = Math.max(26, Math.floor(home.x - (sign > 0 ? 175 : 62)))
  const right = Math.min(width - 26, Math.ceil(home.x + (sign > 0 ? 62 : 175)))
  const top = Math.max(offset + 26, Math.floor(home.y - 142))
  const bottom = Math.min(offset + start.pixels.length / width - 26, Math.ceil(home.y + 65))
  const box = { left, top, w: right - left, h: bottom - top, offset }
  if (box.h < 70 || box.w < 128) return
  const size = box.w * box.h,
    mask = new Uint8Array(size),
    queue = new Uint32Array(size)
  const rows = []
  let prev
  for (let i = 0; i < Math.min(frames.length - 2, 9); i++) {
    const f = frames[i]
    if (f.ms - start.ms > 285) break
    if (
      Math.abs(f.x - start.x) + Math.abs(f.y - start.y) > 8 ||
      frames[i + 2].ms - f.ms > 100 ||
      (i >= 2 && f.ms - frames[i - 2].ms > 100)
    )
      return
    const points = flashes(frames, i, box, mask, queue).filter(
      (p) => p.area >= 15 && p.area <= 130 && p.peak >= 45 * f.exposure
    )
    if (points.length > 16) return
    const same = f.clock === prev
    rows.push({ points, same, ms: f.ms })
    prev = f.clock
  }
  const paths = []
  for (const a of rows[0].points) {
    if ((home.x - a.x) * sign < 24 || a.y > home.y + 15) continue
    const path = [a]
    let speed = 0,
      dx,
      dy,
      count = 1
    for (const row of rows.slice(1)) {
      const b = path.at(-1)
      const adjacent = row.points.filter((p) => {
        if (row.same) return Math.hypot(p.u - b.u, p.v - b.v) <= 2
        const x = p.u - b.u,
          y = p.v - b.v,
          d = Math.hypot(x, y)
        if (
          x * sign < 3 ||
          y < -4 ||
          Math.abs(y) > Math.abs(x) * 1.35 ||
          d < 4 ||
          d > 38 ||
          p.area > a.area * 2.4 ||
          p.area < a.area * 0.38 ||
          Math.hypot(home.x - p.x, home.y - p.y) > Math.hypot(home.x - b.x, home.y - b.y) - 2
        )
          return false
        if (speed > 0 && (d > speed * 2.65 || d < speed * 0.36 || dx * x + dy * y < 0.91 * d * speed))
          return false
        return true
      })
      if (adjacent.length !== 1) break
      const next = adjacent[0]
      path.push(next)
      if (!row.same) {
        dx = next.u - b.u
        dy = next.v - b.v
        speed = Math.hypot(dx, dy)
        count++
      }
    }
    const end = path.at(-1)
    if (
      count >= 5 &&
      end.ms - a.ms >= 100 &&
      Math.hypot(a.x - end.x, a.y - end.y) >= 34 &&
      Math.hypot(end.x - home.x, end.y - home.y) <= 63 &&
      path.slice(2).filter((p) => p.area >= 18 && p.peak >= 64).length >= 3
    )
      paths.push(path)
  }
  if (paths.length === 1) return paths[0]
}
