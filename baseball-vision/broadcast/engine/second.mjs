import { validSecond } from '../public/observations.mjs'
import { width, height } from './field.mjs'
import { backstopFit, lowerLines, fitDiamond } from './diamond.mjs'
function clay(p, x, y) {
  const k = 4 * (y * width + x),
    r = p[k],
    g = p[k + 1],
    b = p[k + 2]
  return r > g + 14 && r > b + 22 && g > 64
}
function light(p, x, y) {
  const k = 4 * (y * width + x)
  return (p[k] + p[k + 1] * 2 + p[k + 2]) * 0.25
}

// A high shot behind home may contain a very small second-base bag.
// Look for a short, bright horizontal ridge surrounded by infield dirt,
// with two chalk lines and a mound already measured in the same frame.
export function secondBag(p, fit) {
  if (!fit) return
  const { x, y, w, home, yHome } = fit
  if (w < 86 || w > 180 || Math.abs(x - home) > 0.1 * w) return
  const d = yHome - y,
    start = Math.round(y - 0.83 * d),
    end = Math.round(y - 0.46 * d)
  const min = Math.round(w * 0.032),
    limit = Math.round(w * 0.116)
  const step = Math.max(3, Math.round(w * 0.022))
  const left = Math.round(x - 0.2 * w),
    right = Math.round(x + 0.2 * w)
  let best
  for (let v = start; v <= end; v++) {
    let n = 0,
      s = 0
    for (let u = left; u <= right; u++) {
      const l = light(p, u, v),
        a = v - step,
        b = v + step
      const rise = l - Math.max(light(p, u, a), light(p, u, b))
      if (l > 132 && rise >= 11 && clay(p, u, a) && clay(p, u, b)) {
        n++
        s += Math.min(rise, 54)
        continue
      }
      if (n >= min && n <= limit && s >= min * 17 && (!best || best.score < s)) {
        const bx = Math.round(u - (n + 1) / 2)
        if (
          Math.abs(bx - x) < w * 0.108 &&
          clay(p, bx, v) &&
          [-1, 1].every((dir) => clay(p, bx + dir * (n + 2), v))
        )
          best = { x: bx, y: v, score: s }
      }
      n = s = 0
    }
  }
  return best
}
export function secondFit(p, prior, wide = false, lines = lowerLines(p)) {
  const fit = backstopFit(p, lines, wide && lines.some((l) => l.n >= 36) ? 18 : 28)
  if (!fit || fit.w < 86 || fit.w > 180 || Math.abs(fit.x - fit.home) > 0.1 * fit.w) return
  const pair = lines.filter((l) => Math.abs(l.a * fit.home + l.b - fit.yHome) < 1.2)
  const axes = fitDiamond(fit, pair)
  if (!axes || Math.abs(axes[3] - axes[5]) > 0.16 * fit.w) return
  const same =
    prior &&
    Math.abs(prior.axes[6] - fit.w) < 0.07 * fit.w &&
    Math.hypot(prior.fit.x - fit.x, prior.fit.y - fit.y) < 0.16 * fit.w
  let bag = secondBag(p, fit)
  if (same) {
    const bx = prior.bag.x + fit.x - prior.fit.x,
      by = prior.bag.y + fit.y - prior.fit.y
    if (!bag || Math.hypot(bag.x - bx, bag.y - by) > fit.w * 0.039) {
      if (prior.count < 2) return
      bag = { x: bx, y: by }
    }
  }
  if (!bag) return
  const frame = [...axes, bag.x, bag.y]
  if (!validSecond(frame)) return
  return { fit, bag, axes: frame, count: (same ? prior.count : 0) + Number(bag.score > 0) }
}

export function patches(p, bx, by, w) {
  const h = Math.round(w * 0.19)
  const dx = 7 * h
  const left = Math.round(bx) - dx,
    top = Math.round(by) - Math.round(1.52 * h)
  const span = dx * 2,
    rows = Math.round(h * 2.5)
  if (left < 0 || left + span > width || top < 0 || top + rows > height) return []
  return uniformPatches(p, left, top, span, rows, h)
}
export function uniformPatches(p, left, top, span, rows, h) {
  const map = new Int8Array(span * rows)
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < span; i++) {
      const k = 4 * ((top + j) * width + left + i)
      const r = p[k],
        g = p[k + 1],
        b = p[k + 2],
        l = (r + g * 2 + b) * 0.25
      if (l < 78 && r < 134 && g < 86) map[j * span + i] = -1
      else if (((l > 152 && b + 37 >= g) || (g > 101 && b + 23 > g)) && l > 103) map[j * span + i] = 1
    }
  }
  const out = [],
    stack = []
  for (let k = 0; k < map.length; k++) {
    const tint = map[k]
    if (!tint) continue
    stack.length = 0
    stack.push(k)
    map[k] = 0
    let x1 = span,
      x2 = 0,
      y1 = rows,
      y2 = 0
    for (let n = 0; n < stack.length; n++) {
      const part = stack[n],
        x = part % span,
        y = Math.floor(part / span)
      x1 = Math.min(x, x1)
      x2 = Math.max(x, x2)
      y1 = Math.min(y, y1)
      y2 = Math.max(y, y2)
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          if (x + i < 0 || x + i >= span) continue
          const b = part + j * span + i
          if (map[b] === tint) {
            map[b] = 0
            stack.push(b)
          }
        }
    }
    const across = x2 - x1 + 1,
      high = y2 - y1 + 1
    if (
      stack.length < h * h * 0.036 ||
      Math.max(across, high) < h * 0.29 ||
      Math.max(across, high) > h * 1.5 ||
      y2 >= rows - 1 ||
      !y1
    )
      continue
    out.push({
      x: Math.round(left + 0.5 * (x1 + x2)),
      y: Math.round(top + 0.5 * (y1 + y2)),
      w: across,
      h: high,
      tint,
      n: stack.length
    })
  }
  return out
}

// Preserve the two tones as independent tracks. Neither colour identifies
// a club. In particular the runner can pass behind the base umpire.
function trackPatches(tracks, observations, ms, diamond) {
  const w = diamond[6],
    h = 0.19 * w
  const links = []
  for (const q of observations) {
    q.u = q.x - diamond[7]
    q.v = q.y - diamond[8]
    q.foot ??= q.y + Math.floor(q.h / 2)
    q.ms = ms
    q.diamond = diamond
    for (const track of tracks) {
      const a = track.points.at(-1),
        dt = (ms - a.ms) * 0.03
      if (q.tint !== a.tint || dt <= 0 || dt > 4.2) continue
      const speed = Math.abs(q.u - a.u) / dt
      if (speed > h * 0.26 + (h * 0.19) / dt || Math.abs(q.v - a.v) > h * (0.3 + 0.15 * dt)) continue
      const d = Math.hypot(q.u - a.u - track.vx * dt, (q.v - a.v) * 0.7)
      const cost = d + Math.abs(q.h - a.h) * 0.37 + Math.abs(q.w - a.w) * 0.43
      if (cost < h * (0.53 + 0.081 * dt)) links.push({ cost, q, track })
    }
  }
  const used = new Set()
  for (const { q, track } of links.sort((a, b) => a.cost - b.cost)) {
    if (used.has(q) || track.points.at(-1).ms === ms) continue
    const a = track.points.at(-1)
    track.vx = 0.6 * track.vx + (0.4 * (q.u - a.u)) / ((ms - a.ms) * 0.03)
    track.points.push(q)
    while (track.points.length > 45) track.points.shift()
    used.add(q)
  }
  for (const q of observations) if (!used.has(q)) tracks.push({ points: [q], vx: 0 })
}

function approach(track, w) {
  const { points: p } = track,
    first = p[0],
    last = p.at(-1)
  if (p.length < 6 || last.ms - first.ms < 200 || last.ms - first.ms > 1640) return
  const gain = first.u - last.u
  if (
    first.u < w * 0.12 ||
    gain < w * 0.114 ||
    last.u < -0.13 * w ||
    last.u > 0.55 * w ||
    Math.abs(last.v) > 0.26 * w
  )
    return
  let back = 0
  for (let i = 1; i < p.length; i++) back += Math.max(0, p[i].u - p[i - 1].u - w * 0.016)
  if (back > gain * 0.22) return
  return gain
}

function pairByBag(tracks, w, ms) {
  const results = []
  for (const a of tracks) {
    const start = a.points[0],
      last = a.points.at(-1),
      gain = approach(a, w)
    if (!gain || gain < 0.31 * w || start.u < 0.49 * w || ms - last.ms > 95) continue
    for (const b of tracks) {
      const other = b.points.at(-1),
        prior = b.points[0],
        moved = approach(b, w)
      if (!moved || other.tint === last.tint || ms - other.ms > 95 || Math.abs(start.ms - prior.ms) > 225)
        continue
      if (prior.u > 0.5 * w || last.u - other.u < 0.075 * w || other.u > w * 0.21 || gain < moved * 1.43)
        continue
      const close = a.points.filter((q) => b.points.some((s) => q.ms === s.ms && q.u > s.u + 0.06 * w))
      if (close.length < 6 || close.at(-1).ms - close[0].ms < 217) continue
      results.push([a, b])
    }
  }
  if (results.length === 1) return results[0]
}

export class SecondBase {
  checked = -Infinity
  observed = -Infinity
  tracks = []
  update(p, ms, shift) {
    if (ms - this.checked >= 65) {
      this.checked = ms
      const now = secondFit(p, this.fit)
      if (now) {
        if (now.count === 1 || ms - this.measured > 212) {
          this.tracks = []
          this.pair = undefined
        }
        this.fit = now
        this.measured = ms
        if (now.bag.score) this.observed = ms
        this.shift = { ...shift }
      }
    }
    if (!this.fit || ms - this.measured > 125 || ms - this.observed > 762) {
      this.pair = undefined
      this.tracks = []
      this.fit = null
      return
    }
    const { axes, bag, fit, count } = this.fit
    const w = fit.w
    const dx = Math.round(shift.x - this.shift.x),
      dy = Math.round(shift.y - this.shift.y)
    const coords = axes.map((v, i) => (i < 2 || i >= 7 ? v + (i === 0 || i === 7 ? dx : dy) : v))
    const pieces = patches(p, bag.x + dx, bag.y + dy, w).filter(
      (q) => q.w > 0.039 * w && q.h > 0.053 * w && q.n > 0.0019 * w * w
    )
    const parts = pieces.filter(
      (q) =>
        !pieces.some(
          (other) =>
            other.tint !== q.tint &&
            other.h >= q.h * 0.92 &&
            Math.abs(other.x - q.x) < Math.min(0.053 * w, 0.68 * other.w) &&
            q.y > other.y + 0.015 * w &&
            q.y - other.y < 0.128 * w &&
            other.y - other.h / 2 < q.y - q.h / 2 - 2
        )
    )
    for (const q of parts) q.foot = lowerEdge(p, q, w, pieces)
    this.tracks = this.tracks.filter((t) => ms - t.points.at(-1).ms <= 138)
    trackPatches(this.tracks, parts, ms, coords)
    if (count < 2 || !this.tracks.length) return
    if (!this.pair) this.pair = pairByBag(this.tracks, w, ms)
    if (!this.pair || this.pair.every((t) => ms - t.points.at(-1).ms > 125)) return
    return this.pair
  }
}

// Reconnect a boot or a trouser leg broken off by the clay-colour mask.
// Stop before the ground changes to grass. Never project a fixed leg length.
export function lowerEdge(p, q, w, pieces = []) {
  const h = 0.19 * w,
    reach = Math.round(h * 0.41),
    bottom = q.y + Math.floor(q.h / 2)
  let foot = bottom
  const top = q.y - Math.floor(q.h / 2),
    last = Math.round(Math.min(top + h * 1.12, bottom + h * 0.55))
  for (let y = bottom + 1; y <= last; y++) {
    const shoulder = Math.round(h * 0.55)
    const l = light(p, q.x - shoulder, y),
      r = light(p, q.x + shoulder, y)
    if (Math.max(l, r) < 112) break
    let hit = false
    for (let x = q.x - reach; x <= q.x + reach; x++) {
      if (
        pieces.some(
          (o) =>
            o !== q &&
            o.h > h * 0.86 &&
            o.tint !== q.tint &&
            Math.abs(o.x - x) < o.w / 2 + 1 &&
            y <= o.y + o.h / 2
        )
      )
        continue
      const a = light(p, x, y)
      if (a > 104 || a > Math.max(l, r) - 27 || light(p, x, y - 1) > 123 || light(p, x, y - 2) > 133) continue
      if (a > 88 && Math.min(light(p, x - 1, y), light(p, x + 1, y)) > 112) continue
      if (Math.max(light(p, x - 3, y), light(p, x + 3, y)) - a < 24) continue
      if (!clay(p, x - 4, y) && !clay(p, x + 4, y)) continue
      hit = true
      break
    }
    if (hit) foot = y
  }
  return foot
}
