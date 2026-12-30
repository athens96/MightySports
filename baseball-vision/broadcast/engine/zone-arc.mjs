import { width } from './field.mjs'

// Near the axis of the pitch, horizontal displacement can reverse.
// Fit the projected arc using actual compact highlights only. Interpolated
// coordinates gate the search and are never returned as observations.
function exiting(path, sign, z) {
  const a = path[0],
    b = path.at(-1)
  return (b.x - a.x) * sign < -0.16 * z.h && b.y - a.y < 0.24 * z.h
}
// A player in white can invert a low pitch's contrast, then briefly
// conceal it. Require a pair of compact shadows moving together over
// the hitter and an independent bright pair approaching the glove.
export function acrossJersey(cloud, z, sign, poses) {
  const scale = z.h / 53
  const shadow = (p) =>
    p.dim && p.peak >= 47 && p.light?.higher >= 10 && p.area >= 12 * scale ** 2 && p.area <= 42 * scale ** 2
  const pair = (a, b) =>
    shadow(a) &&
    b &&
    shadow(b) &&
    b.ms - a.ms <= 52 &&
    (b.u - a.u) * sign >= 2 * scale &&
    (b.u - a.u) * sign < 10 * scale &&
    Math.abs(b.v - a.v) < 6 * scale &&
    poses.some(
      (p) =>
        p.role === 'batter' &&
        Math.abs(p.ms - a.ms) <= 135 &&
        Math.abs(p.x - a.x) < p.w * 0.63 &&
        Math.abs(p.y - a.y) < p.h * 0.37
    )
  if (!cloud.some((row, i) => row.some((a) => shadow(a) && cloud[i + 1]?.some((b) => pair(a, b))))) return
  return nearArc(cloud, z, sign, pair)
}
export function nearArc(cloud, z, sign = 1, jersey) {
  const scale = z.h / 53,
    dt = 1000 / 30
  const rows = cloud.map((points) =>
    points.filter(
      (p) =>
        p.area >= 9 * scale * scale &&
        p.area <= 59 * scale * scale &&
        p.peak >= 32 &&
        (p.x - z.x) * sign > -(jersey ? 2.13 : 1.46) * z.h &&
        (p.x - z.x) * sign < 1.12 * z.h &&
        p.y - z.y > -1.58 * z.h &&
        p.y - z.y < 1.18 * z.h
    )
  )
  let best,
    smax = 0
  const fits = (a, m, b, L, k) => {
    const ex = ((b.u - a.u) * sign) / scale,
      ey = (b.v - a.v) / scale
    const ax = ((ex * k) / L - ((m.u - a.u) * sign) / scale) / (k * (L - k))
    const ay = ((ey * k) / L - (m.v - a.v) / scale) / (k * (L - k))
    const vx = ex / L - ax * L,
      vy = ey / L - ay * L
    if (
      ay < 0.13 ||
      ay > 0.85 ||
      ax < -0.37 ||
      ax > 0.53 ||
      vy > 6.1 ||
      vy < -10 ||
      vx < -9 ||
      vx > (ex > 34 ? 12 : 5.8) ||
      vy + 2 * ay * L < (ex > 35 ? 1 : 2.2) ||
      vy + 2 * ay * L > 14 ||
      Math.abs(vx + 2 * ax * L) > (ex > 34 ? 12.4 : 9)
    )
      return
    return (p, t) =>
      Math.hypot(((p.u - a.u) * sign) / scale - t * (vx + ax * t), (p.v - a.v) / scale - t * (vy + ay * t))
  }
  for (let i = 0; i < rows.length - 6; i++)
    for (const a of rows[i]) {
      if ((a.x - z.x) * sign > -0.124 * z.h || a.y > z.y + 0.16 * z.h || a.y < z.y - 1.51 * z.h) continue
      if (jersey && (a.dim || a.peak < 83 || a.light?.lower < 9 || (a.x - z.x) * sign > -1.05 * z.h)) continue
      for (let j = i + 6; j < Math.min(rows.length, i + 18); j++)
        for (const b of rows[j]) {
          const L = (b.ms - a.ms) / dt
          if (
            jersey &&
            (b.dim ||
              b.peak < 83 ||
              b.light?.lower < 10 ||
              L < 9 ||
              (b.x - a.x) * sign < 0.45 * z.h ||
              b.y - a.y < 0.58 * z.h ||
              Math.abs(b.x - z.x) > 1.15 * z.h)
          )
            continue
          if (
            L < 6.95 ||
            L > 17.1 ||
            b.y < z.y - 1.38 * z.h ||
            b.y - a.y < -0.58 * z.h ||
            Math.abs(b.x - a.x) > 1.57 * z.h
          )
            continue
          for (let h = i + 2; h < j - 1; h++)
            for (const m of rows[h]) {
              const k = (m.ms - a.ms) / dt
              if (k < 0.25 * L || k > 0.75 * L) continue
              const dist = fits(a, m, b, L, k)
              if (!dist) continue
              const path = [a]
              let err = 0
              for (let r = i + 1; r < j; r++) {
                let min = jersey ? 4.7 : 3.15,
                  chosen
                for (const p of rows[r]) {
                  const d = dist(p, (p.ms - a.ms) / dt)
                  if (d < min) {
                    min = d
                    chosen = p
                  }
                }
                if (chosen) {
                  path.push(chosen)
                  err += min
                }
              }
              path.push(b)
              if (
                jersey &&
                (path.length < 8 ||
                  b.ms - path.at(-2).ms > 52 ||
                  path.at(-2).dim ||
                  b.v - path.at(-2).v < 3 * scale ||
                  path.at(-2).light?.lower < 10 ||
                  !path.some((p, i) => p.ms < a.ms + 0.45 * (b.ms - a.ms) && jersey(p, path[i + 1])) ||
                  err > (path.length - 2) * 2.35 ||
                  path.some(
                    (p, i) =>
                      i &&
                      ((p.u - path[i - 1].u) * sign < -scale ||
                        Math.hypot(p.u - path[i - 1].u, p.v - path[i - 1].v) < 1.9 * scale)
                  ))
              )
                continue
              const rise = b.y - a.y < -0.17 * z.h || b.y < z.y - 0.72 * z.h
              const low = a.y > z.y - 0.25 * z.h
              const sharp = path.filter((p) => p.area >= 15 * scale * scale && p.peak >= 75).length
              const dim = sharp < 4 && !path.some((p) => p.dim && p.light?.higher >= 9)
              // Sparse highlights on the catcher's mask can trace a small parabola
              // as the catcher stands. Require a longer path or sustained travel.
              if (
                path.length < 6 ||
                path.length < (jersey ? 0.55 : 0.6) * L ||
                (path.length < 8 && Math.hypot(b.x - a.x, b.y - a.y) < 0.43 * z.h && !isolated(path)) ||
                (exiting(path, sign, z) && (path.length < 10 || L < 10)) ||
                ((a.x - z.x) * sign < -0.89 * z.h && (b.x - a.x) * sign < -0.08 * z.h && path.length < 10) ||
                (path.filter((p) => p.area < 15 * scale ** 2).length > path.length * 0.38 && L > 10) ||
                (low &&
                  (b.x - a.x) * sign < 0.35 * z.h &&
                  !(path.length >= 7 && b.y - a.y > 0.32 * z.h && (b.x - a.x) * sign >= -0.1 * z.h)) ||
                (rise && (path.length < 8 || L < 8.8 || (b.x - a.x) * sign < 0.2 * z.h)) ||
                (dim &&
                  (path.length < 8 ||
                    path.filter((p) => p.area >= 14 * scale * scale && p.peak >= 51).length < 6 ||
                    err > 1.51 * (path.length - 2))) ||
                path.some(
                  (p, q) =>
                    q &&
                    p.ms - path[q - 1].ms >
                      (path.length >= 8 && q >= 2 && q <= path.length - (jersey ? 2 : 3) ? 145 : 115)
                ) ||
                b.y - Math.min(...path.map((p) => p.y)) <
                  (path.length >= 9 && isolated(path) ? 0.023 : 0.055) * z.h ||
                Math.max(...path.map((p) => p.y)) - Math.min(...path.map((p) => p.y)) <
                  ((b.x - a.x) * sign > 38 ? 0.118 : 0.148) * z.h ||
                new Set(path.map((p) => Math.round(p.x / 2) + ',' + Math.round(p.y / 2))).size < 5
              )
                continue
              const score =
                path.length * 1.6 -
                err * 0.42 +
                Math.min(15, L) / 8 -
                (L - path.length + 1) * 0.63 +
                Math.min(50, b.y - a.y) * 0.023
              if (score > smax && supported(path)) {
                smax = score
                best = path
              }
            }
        }
    }
  return best
}
// A throwing arm on the far side of the mound projects a broad sweep.
// Frame repetition and the next skipped image can distort dx/dt, but
// each measured highlight still belongs to the same curve in x and y.
export function crossingArc(cloud, z, sign = 1) {
  const scale = z.h / 53,
    step = 1000 / 30
  const rows = cloud.map((points) =>
    points.filter(
      (p) =>
        p.area >= 10 * scale * scale &&
        p.area <= 71 * scale * scale &&
        p.peak >= 51 &&
        (p.x - z.x) * sign > -4 * z.h &&
        (p.x - z.x) * sign < 1.12 * z.h &&
        p.y - z.y > -1.45 * z.h &&
        p.y - z.y < 0.96 * z.h
    )
  )
  let best,
    score = 0
  for (let i = 0; i < rows.length - 5; i++)
    for (const a of rows[i]) {
      if (
        a.area < 16 * scale * scale ||
        a.peak < 69 ||
        (a.x - z.x) * sign > -1.31 * z.h ||
        a.y > z.y - 0.09 * z.h
      )
        continue
      for (let j = i + 5; j < Math.min(i + 21, rows.length); j++)
        for (const b of rows[j]) {
          const span = (b.ms - a.ms) / step
          const dx = ((b.u - a.u) * sign) / scale,
            dy = (b.v - a.v) / scale
          const speed = dx / span
          if (
            b.area < 20 * scale * scale ||
            b.peak < 83 ||
            (b.x - z.x) * sign < -1.19 * z.h ||
            span < 4.95 ||
            span > 19.1 ||
            dx < 68 ||
            speed < 5.5 ||
            speed > 22 ||
            Math.abs(dy) > dx * 0.66
          )
            continue
          for (let k = i + 2; k < j - 1; k++)
            for (const m of rows[k]) {
              const t = ((m.u - a.u) * sign) / scale / dx
              if (t < 0.2 || t > 0.8) continue
              const bend = (dy * t - (m.v - a.v) / scale) / (t * (1 - t))
              const g = bend / (span * span)
              if (
                g < 0.045 ||
                g > 1.09 ||
                (dy - bend) / span < -14 ||
                (dy - bend) / span > 5 ||
                (dy + bend) / span < -1 ||
                (dy + bend) / span > 16.5
              )
                continue
              const path = [a]
              let err = 0
              for (let l = i + 1; l < j; l++) {
                let top = 4.65,
                  pick
                for (const p of rows[l]) {
                  const u = ((p.u - a.u) * sign) / scale / dx
                  const e = (p.ms - a.ms) / step / span
                  if (
                    u < -0.005 ||
                    u > 1.005 ||
                    Math.abs(u - e - 0.31 * e * (1 - e)) * span > 1.42 ||
                    (p.u - path.at(-1).u) * sign < 0
                  )
                    continue
                  const rise = Math.abs(dy * u - bend * u * (1 - u) - (p.v - a.v) / scale)
                  const cost =
                    rise + Math.max(0, 105 - p.peak) * 0.018 + Math.abs(u - e - 0.31 * e * (1 - e)) * span
                  if (cost < top) {
                    top = cost
                    pick = p
                  }
                }
                if (pick) {
                  path.push(pick)
                  err += top
                }
              }
              path.push(b)
              const strong = path.filter((p) => p.area >= 17 * scale * scale && p.peak >= 70)
              if (
                path.length < 6 ||
                path.length < 0.59 * (j - i + 1) ||
                strong.length < 5 ||
                new Set(strong.map((p) => p.x)).size < 5 ||
                path.some(
                  (p, r) =>
                    r &&
                    (p.ms - path[r - 1].ms > (path.length >= 8 ? 172 : 115) ||
                      ((p.u - path[r - 1].u) * sign) / scale >
                        speed * ((p.ms - path[r - 1].ms) / step + 1.24) * 1.43)
                )
              )
                continue
              const median = strong.map((p) => p.area).sort((a, b) => a - b)[strong.length >> 1]
              if (
                Math.min(a.area, b.area) < 0.58 * median ||
                path.some((p, j) => j && p.ms - path[j - 1].ms > 80 && p.y > z.y + 0.14 * z.h) ||
                b.ms - path.at(-2).ms > 78 ||
                b.area < 0.64 * median ||
                (b.y > z.y + 0.12 * z.h &&
                  path.some((p, k) => k && p.ms - path[k - 1].ms > 110 && p.y > z.y - 0.45 * z.h)) ||
                path.some((p, k) => k > 1 && p.ms - path[k - 1].ms > 108 && (k < 3 || k > path.length - 4)) ||
                strong.length < path.length * 0.75
              )
                continue
              const smooth = path.slice(1).filter((p, j) => {
                const dx = ((p.u - path[j].u) * sign) / scale
                const relative = dx / speed / ((p.ms - path[j].ms) / step)
                return relative > 0.51 && relative < 1.65
              })
              if (smooth.length < Math.max(4, (path.length - 1) * 0.56)) continue
              const s = path.length + strong.length * 0.54 + dx / 83 - err * 0.25
              if (s > score && supported(path)) {
                score = s
                best = path
              }
            }
        }
    }
  return best
}
// When the release is hidden by a white shirt, retain a short clear
// approach to home. Require the compact core to move into the plate,
// without backtracking, and to maintain its size and direction.
export function plateApproach(cloud, z, sign = 1) {
  const scale = z.h / 53,
    step = 1000 / 30
  const rows = cloud.map((row) =>
    row.filter(
      (p) =>
        p.area >= 9 * scale * scale &&
        p.area <= 58 * scale * scale &&
        p.peak >= 34 &&
        (p.x - z.x) * sign >= -1.68 * z.h &&
        (p.x - z.x) * sign < 1.01 * z.h &&
        p.y > z.y - 1.06 * z.h &&
        p.y < z.y + 0.87 * z.h
    )
  )
  let best,
    score = 0
  for (let i = 0; i < rows.length - 5; i++)
    for (const a of rows[i]) {
      if ((a.x - z.x) * sign > -0.19 * z.h || a.y > z.y + 0.06 * z.h) continue
      for (let j = i + 5; j < Math.min(i + 12, rows.length); j++)
        for (const b of rows[j]) {
          const L = (b.ms - a.ms) / step
          const dx = ((b.u - a.u) * sign) / scale,
            dy = (b.v - a.v) / scale
          const range = Math.hypot(dx, dy),
            speed = range / L
          const steep =
            dy > dx * 2.5 && dy >= 21 && a.y < z.y - 0.76 * z.h && b.y <= z.y - 0.245 * z.h && L >= 6.91
          if (
            (b.x - z.x) * sign < -0.83 * z.h ||
            b.y > z.y + 0.74 * z.h ||
            b.area < (steep ? 10 : 15) * scale * scale ||
            b.peak < 65 ||
            L < 4.95 ||
            L > 11.1 ||
            dx < (steep ? 3 : 7) ||
            dy < -3 ||
            range < 21 ||
            speed < (steep ? 3 : 3.5) ||
            speed > 16 ||
            dy > 9 * L ||
            (dy < 0.2 * dx && dx < 34)
          )
            continue
          const path = [a]
          let err = 0
          for (let k = i + 1; k < j; k++) {
            let near = steep ? 5 : 4.5,
              pick
            const last = path.at(-1)
            for (const p of rows[k]) {
              const x = ((p.u - a.u) * sign) / scale,
                y = (p.v - a.v) / scale
              const r = (x * dx + y * dy) / range
              if (r < -0.5 || r > range + 0.5 || (p.u - last.u) * sign < -1 || p.v - last.v < -2) continue
              const t = (p.ms - a.ms) / step / L
              const dist = (y * dx - x * dy) / range
              const shift = Math.abs(r / speed - t * L)
              if (dist > (steep ? 3.6 : 2.55) || dist < -5.6 || shift > 1.48) continue
              const cost =
                Math.abs(dist + Math.min(dx / 43, 1) * L * 1.24 * t * (1 - t)) +
                shift * 1.35 +
                Math.max(0, 90 - p.peak) * (steep ? 0.013 : 0.025)
              if (cost < near) {
                near = cost
                pick = p
              }
            }
            if (pick) {
              path.push(pick)
              err += near
            }
          }
          path.push(b)
          if (
            path.length < 6 ||
            path.length < j - i - 0.01 ||
            err > (steep ? 2.65 : 1.92) * (path.length - 2) ||
            path.some(
              (p, r) =>
                r &&
                (p.ms - path[r - 1].ms > 76 || (p.u - path[r - 1].u) * sign < -1 || p.v - path[r - 1].v < -2)
            )
          )
            continue
          // On edge the same ball can cross the plate almost vertically.
          // Require a continuous run of isolated centers with no ascent.
          if (steep) {
            const clean = path.every(
              (p, r) =>
                !p.dim &&
                p.light?.peak >= 190 &&
                p.light.mid >= 128 &&
                p.light.lower >= 10 &&
                p.area <= 40 * scale ** 2 &&
                p.peak >= 45 &&
                (!r ||
                  (p.v >= path[r - 1].v + 1 &&
                    p.v - path[r - 1].v < scale * 9 &&
                    Math.abs(p.u - path[r - 1].u) < scale * 3.6))
            )
            if (clean && path.length >= 8 && path.length >= L + 0.9 && score < path.length) {
              score = path.length
              best = path
            }
            continue
          }
          const strong = path.filter(
            (p) =>
              (p.area >= 17 * scale * scale && p.peak >= 75) ||
              (p.light?.lower >= 9 && p.light.peak >= 191 && p.area >= 10 * scale * scale)
          )
          if (
            strong.length < Math.max(5, path.length * 0.71) ||
            new Set(strong.map((p) => p.x + ',' + p.y)).size < 5 ||
            strong.filter((p) => p.peak >= 98).length < 3
          )
            continue
          const med = strong.map((p) => p.area).sort((a, b) => a - b)[strong.length >> 1]
          if (med < 15 * scale * scale || b.area < 0.52 * med || strong.some((p) => p.area > med * 2.45))
            continue
          let aligned = 0
          for (let k = 1; k < path.length; k++) {
            const dx = (path[k].u - path[k - 1].u) * sign,
              dy = path[k].v - path[k - 1].v
            const rate = Math.hypot(dx, dy) / scale / speed / ((path[k].ms - path[k - 1].ms) / step)
            if (rate > 0.43 && rate < 1.63) aligned++
          }
          if (aligned < Math.max(4, path.length - 3)) continue
          const val = path.length + strong.length * 0.5 + range / 83 - err * 0.21
          if (val > score && supported(path)) {
            score = val
            best = path
          }
        }
    }
  return best
}
// A white jersey edge can have the same temporal contrast as the ball.
// Check for a bright core with visible fall-off on multiple sides.
export function ballLight(frame, p, offset, scale) {
  const { pixels } = frame
  const k = p.x + (p.y - offset) * width
  let peak = 0,
    sum = 0
  for (let dy = -2; dy <= 2; dy++) {
    const pos = k + dy * width
    for (let dx = -2; dx <= 2; dx++) {
      const y = pixels[pos + dx]
      peak = Math.max(peak, y)
      if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) sum += y
    }
  }
  const r = Math.max(4, Math.round(5 * scale)),
    q = Math.round(r * 0.866),
    s = Math.round(r * 0.5)
  const ring = [r, q + s * width, s + q * width, r * width, -s + q * width, -q + s * width]
  let lower = 0,
    higher = 0
  for (const d of ring) {
    if (peak - pixels[k + d] > 24) lower++
    if (peak - pixels[k - d] > 24) lower++
    if (pixels[k + d] - sum / 9 > 18) higher++
    if (pixels[k - d] - sum / 9 > 18) higher++
  }
  return { peak, mid: sum / 9, lower, higher }
}
// A camera with lower exposure can still resolve a compact ball on
// a darker background. Demand contrast on almost the entire perimeter,
// both in successive frames and in the current image.
export function isolated(path) {
  const edges = path.filter(
    (p) =>
      !p.dim &&
      p.area >= 10 &&
      p.area <= 48 &&
      p.peak >= 66 &&
      p.light?.peak >= 162 &&
      p.light.mid >= 124 &&
      p.light.lower >= 11
  )
  return edges.length >= Math.max(6, path.length * 0.78) && edges.filter((p) => p.peak >= 96).length >= 4
}
function supported(path) {
  if (path.some((p) => !p.light)) return false
  if (
    path.length >= 7 &&
    isolated(path) &&
    path.filter((p) => p.area > 13 && p.area <= 48).length >= path.length * 0.54
  )
    return true
  const sharp = path.filter((p) => !p.dim && p.light.peak >= 183 && p.light.mid >= 131 && p.light.lower >= 9)
  const solid = path.filter((p) =>
    p.dim
      ? p.light.higher >= 8 && p.peak >= 43
      : p.light.peak >= 183 && p.light.mid >= 131 && p.light.lower >= 9
  )
  const white = path.filter((p) => !p.dim && p.light.peak >= 190 && p.light.mid >= 121)
  if (
    sharp.length < 3 ||
    white.length < Math.min(4, Math.ceil(path.length * 0.41)) ||
    solid.length < path.length * 0.64
  )
    return false
  const sizeable = path.filter((p) => p.area > 14 && p.area <= 53)
  if (sizeable.length < Math.max(4, path.length * 0.54)) return false
  if (path.some((p) => p.dim)) {
    if (
      sharp.length < 3 ||
      solid.length < path.length * 0.68 ||
      path.filter((p, k) => k && !!path[k - 1].dim !== !!p.dim).length > 3
    )
      return false
  }
  return true
}

// The ball may be darker than a bright video board. Measure a local
// extremum against the same location on both sides of this frame.
// Both polarities require the rest of the pitch to be visible as well.
export function shadeSpots(frames, i, area, mask, queue, scale) {
  const { left, top, w, h, offset } = area
  const cur = frames[i],
    old = frames[i - 2],
    later = frames[i + 2]
  if (!old || !later || cur.ms - old.ms > 91 || later.ms - cur.ms > 91) return []
  const a = old.x - cur.x + (old.y - cur.y) * width,
    b = later.x - cur.x + (later.y - cur.y) * width
  const points = []
  mask.fill(0, 0, w * h)
  for (let y = 1; y < h - 1; y++) {
    let k = left + (top - offset + y) * width + 1,
      pos = y * w + 1
    for (let x = 1; x < w - 1; x++, k++, pos++) {
      const c = cur.pixels[k]
      if (c < 62) continue
      const u = old.pixels[k + a],
        v = later.pixels[k + b]
      if (c > 131 && c - Math.max(u, v) >= 13) mask[pos] = Math.min(126, c - Math.max(u, v))
      else if (u >= 137 && v >= 137 && Math.min(u, v) - c >= 15)
        mask[pos] = 128 + Math.min(126, Math.min(u, v) - c)
    }
  }
  for (let pos = w; pos < w * (h - 1); pos++) {
    if (!mask[pos]) continue
    const dim = mask[pos] & 128
    let length = 1,
      x0 = w,
      y0 = h,
      x1 = 0,
      y1 = 0,
      sx = 0,
      sy = 0,
      sum = 0,
      peak = 0
    queue[0] = pos | (mask[pos] << 20)
    mask[pos] = 0
    for (let j = 0; j < length; j++) {
      const k = queue[j] & 0xfffff,
        v = (queue[j] >>> 20) & 127
      const y = (k / w) | 0,
        x = k - y * w
      x0 = Math.min(x, x0)
      x1 = Math.max(x, x1)
      y0 = Math.min(y, y0)
      y1 = Math.max(y, y1)
      sx += v * x
      sy += v * y
      sum += v
      peak = Math.max(peak, v)
      for (let l = k - w; l <= k + w; l += w)
        for (let p = l - 1; p <= l + 1; p++) {
          if (mask[p] && (mask[p] & 128) === dim) {
            queue[length++] = p | (mask[p] << 20)
            mask[p] = 0
          }
        }
    }
    const dx = x1 - x0 + 1,
      dy = y1 - y0 + 1
    if (
      x0 <= 1 ||
      y0 <= 1 ||
      x1 >= w - 2 ||
      y1 >= h - 2 ||
      length < 7 * scale * scale ||
      length > 74 * scale * scale ||
      dx < 3 ||
      dy < 3 ||
      dx > 14 * scale ||
      dy > 12 * scale ||
      dx > dy * 2.25 ||
      dy > dx * 1.7 ||
      length < 0.43 * dx * dy ||
      peak < 24
    )
      continue
    const x = left + Math.round(sx / sum),
      y = top + Math.round(sy / sum)
    const p = { x, y, u: x - cur.x, v: y - cur.y, ms: cur.ms, peak, area: length, dim: !!dim }
    const light = ballLight(cur, p, offset, scale)
    if (
      dim
        ? light.higher < 7 || light.mid < 70 || light.mid > 185
        : light.peak < 181 || light.mid < 126 || light.lower < 6
    )
      continue
    p.light = light
    points.push(p)
  }
  return points
}
// Glare can split a single ball into overlapping components. Keep one
// center for each highlight. A weak hit needs independent neighbors.
export function addShades(primary, extra) {
  const result = primary.slice()
  for (const p of extra) {
    const index = result.findIndex((a) => Math.abs(a.x - p.x) <= 3 && Math.abs(a.y - p.y) <= 3)
    if (index < 0) result.push(p)
    else if (result[index].area < 14 && !p.dim && p.area > result[index].area) result[index] = p
  }
  return result
}
