// When a batter blocks the release, a sleeve near the upper corner can
// move like a short descending pitch. Look for a stronger, simultaneous
// descent below it. An unconfirmed hand motion never triggers this pass.
import { width } from './field.mjs'
import { platePixelTop } from './plate-pixels.mjs'

function localSpot(frames, j, u, v, scale) {
  const now = frames[j],
    before = frames[j - 2],
    after = frames[j + 2]
  if (!before || !after || after.ms - before.ms > 190) return
  const px = Math.round(u + now.x),
    py = Math.round(v + now.y)
  const k0 = px + width * (py - platePixelTop)
  const pre = before.x - now.x + width * (before.y - now.y)
  const post = after.x - now.x + width * (after.y - now.y)
  let sum = 0,
    xx = 0,
    yy = 0,
    n = 0,
    peak = 0,
    bright = 0
  const r = Math.round(4 * scale)
  for (let y = -r; y <= r; y++)
    for (let x = -r; x <= r; x++) {
      if (x * x + y * y > r * r) continue
      const k = k0 + y * width + x,
        light = now.pixels[k]
      const diff = light - Math.max(before.pixels[k + pre], after.pixels[k + post])
      if (light < 124 || diff < 52) continue
      n++
      sum += diff
      peak = Math.max(peak, diff)
      bright = Math.max(bright, light)
      xx += diff * x
      yy += diff * y
    }
  if (n < 12 * scale ** 2 || peak < 106 || bright < 175 || Math.hypot(xx, yy) > 1.75 * scale * sum) return
  const x = px + Math.round(xx / sum),
    y = py + Math.round(yy / sum)
  return { x, y, u: x - now.x, v: y - now.y, ms: now.ms, peak, area: n }
}

// Work in stabilised image coordinates. Four or more independent
// compact highlights must form the same short arc on both sides of
// any merged highlight. A gated search never fills a blank frame.
export function lowApproach(rows, z, sign, frames, prior) {
  const start = prior[0],
    end = prior.at(-1),
    scale = z.h / 53,
    step = 1000 / 30
  if (
    prior.length > 10 ||
    end.y > z.y - 0.2 * z.h ||
    end.y - start.y < 0.31 * z.h ||
    Math.abs(end.u - start.u) > 0.38 * z.h ||
    prior.some((p) => p.peak >= 110)
  )
    return
  const low = rows.map((r) =>
    r.filter(
      (p) =>
        !p.dim &&
        p.ms >= start.ms - 155 &&
        p.ms <= end.ms + 130 &&
        Math.abs(p.x - z.x) < 1.46 * z.h &&
        p.y > z.y - 0.18 * z.h &&
        p.y < z.y + 1.35 * z.h &&
        p.light?.lower >= 9 &&
        p.light.mid >= 127 &&
        p.light.peak >= 173 &&
        p.area >= 8 * scale ** 2 &&
        p.area <= 50 * scale ** 2 &&
        p.peak >= 46
    )
  )
  let best
  for (let i = 0; i < low.length - 5; i++)
    for (const a of low[i]) {
      if (a.y > z.y + 0.5 * z.h || a.ms > start.ms + 105) continue
      for (let j = i + 5; j <= Math.min(low.length - 1, i + 10); j++)
        for (const b of low[j]) {
          const len = (b.ms - a.ms) / step,
            vx = (b.u - a.u) / len,
            vy = (b.v - a.v) / len
          if (
            len < 4.93 ||
            len > 10.2 ||
            b.y < z.y + 0.74 * z.h ||
            vy < 4.3 * scale ||
            vy > 9.6 * scale ||
            vx * sign < 0.18 * scale ||
            vx * sign > 4.75 * scale ||
            b.y - a.y < 0.51 * z.h
          )
            continue
          const path = [a]
          let gap
          for (let m = i + 1; m < j; m++) {
            const ms = frames[m + 2].ms,
              k = (ms - a.ms) / step
            const u = a.u + vx * k,
              v = a.v + vy * k
            const hit = low[m].find((p) => Math.hypot(p.u - u, p.v - v) < 1.96 * scale)
            if (hit) path.push(hit)
            else if (gap) break
            else gap = { m, u, v }
          }
          path.push(b)
          if (
            path.length < 5 ||
            path.length + (gap ? 1 : 0) !== j - i + 1 ||
            path.filter((p) => p.peak >= 112).length < 3
          )
            continue
          if (gap) {
            const observed = localSpot(frames, gap.m + 2, gap.u, gap.v, scale)
            if (!observed) continue
            path.splice(gap.m - i, 0, observed)
          }
          if (path.some((p, j) => j && (p.ms - path[j - 1].ms > 61 || p.v - path[j - 1].v <= 1.6 * scale)))
            continue
          if (!best || path.length > best.length) best = path
        }
    }
  return best
}
