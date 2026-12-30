import { dist, width, height } from './field.mjs'

const rays = Array.from({ length: 16 }, (_, i) => [Math.cos((i * Math.PI) / 8), Math.sin((i * Math.PI) / 8)])

// At least two views of a clean outline are required before accepting
// the path. Once confirmed it may cross a jersey or a catcher's mask.
function isolated(p, light, exposure) {
  const { x, y, r } = p
  let sum = 0,
    sq = 0,
    n = 0
  for (const d of [1.5, 2, 2.5])
    for (const [dx, dy] of rays) {
      const px = Math.round(x + r * d * dx),
        py = Math.round(y + r * d * dy)
      if (px < 0 || px >= width || py < 0 || py >= height) continue
      const v = light[py * width + px]
      n++
      sum += v
      sq += v * v
    }
  return n >= 40 && sq / n - (sum / n) ** 2 < (22 * exposure) ** 2
}

// A large slow-moving ball overlaps itself in successive frames. The frame
// difference is then a thin crescent, so measure the disk in the current frame.
// Subsample rows for a diameter, then check the vertical extent and 16 rays.
function disks(f, sampler, pixels) {
  const light = sampler.previous
  const pale = 163 * f.exposure
  const spots = []
  for (let y = 18; y < height * 0.88; y += 6) {
    const line = y * width
    let left = 12
    for (let x = 12; x < width - 12; x++) {
      if (light[line + x] >= pale) continue
      const w = x - left
      const cx = (x + left - 1) >> 1
      left = x + 1
      if (w < 23 || w > 86) continue
      const r = w / 2
      if (cx < r * 1.32 || cx > width - r * 1.32) continue
      let top = y
      while (top > 0 && y - top < r * 1.5 && light[(top - 1) * width + cx] >= pale) top--
      const cy = top + Math.round(r)
      if (Math.abs(y - cy) > r * 0.46 || cy < r * 1.32 || cy > height - r * 1.32) continue
      const k = (cy * width + cx) * 4
      const red = pixels[k],
        green = pixels[k + 1],
        blue = pixels[k + 2]
      if (Math.min(red, green, blue) < pale * 0.82 || Math.max(red, green, blue) - Math.min(red, green, blue) > 52)
        continue
      let edges = 0,
        white = 0,
        sum = 0,
        contrast = 0
      for (const [dx, dy] of rays) {
        const a = light[Math.round(cy + r * 0.61 * dy) * width + Math.round(cx + r * 0.61 * dx)]
        const b = light[Math.round(cy + r * 1.24 * dy) * width + Math.round(cx + r * 1.24 * dx)]
        if (a >= pale * 0.82) white++
        if (a >= pale * 0.77 && a - b >= 46 * f.exposure) edges++
        sum += a
        contrast += a - b
      }
      if (white < 14 || edges < 14 || sum < 16 * 172 * f.exposure || contrast < 16 * 46 * f.exposure) continue
      const quality = contrast / 16 / f.exposure + edges * 10 + white * 4
      const spot = { x: cx, y: cy, r, edges, quality, ms: f.ms, u: cx - f.shift.x, v: cy - f.shift.y }
      spot.clear = isolated(spot, light, f.exposure)
      const last = spots.findIndex((p) => dist(p, spot) < r)
      if (last >= 0) {
        if (quality > spots[last].quality) spots[last] = spot
      } else if (spots.length < 16) spots.push(spot)
    }
  }
  return spots
}

function matches(ps, p) {
  const a = ps.at(-1)
  const dt = p.ms - a.ms
  if (dt <= 0 || dt > 175 || Math.abs(Math.log(p.r / a.r)) > 0.2 || dist(a, p) > Math.max(2 * p.r, dt * 0.95))
    return false
  const b = ps.at(-2)
  if (!b) return true
  const scale = dt / (a.ms - b.ms)
  return (
    Math.hypot((a.x - b.x) * scale - (p.x - a.x), (a.y - b.y) * scale - (p.y - a.y)) <
    Math.max(0.72 * p.r, Math.min(0.52 * dt, 0.006 * dt * dt))
  )
}

function moving(ps) {
  const p = ps.at(-1),
    start = ps[0]
  if (ps.length < 4 || p.ms - start.ms < 100 || ps.filter((a) => a.clear).length < 2) return false
  const motion = Math.hypot(p.u - start.u, p.v - start.v)
  if (motion < 1.2 * p.r || dist(start, p) < Math.max(p.r * 0.84, 14)) return false
  let total = 0,
    screen = 0,
    changes = 0
  for (let i = 1; i < ps.length; i++) {
    total += Math.hypot(ps[i].u - ps[i - 1].u, ps[i].v - ps[i - 1].v)
    const step = dist(ps[i], ps[i - 1])
    screen += step
    if (step >= 2) changes++
  }
  // A fast pan may be measurable on only some low-rate frames. An
  // independently travelling path must still be smooth in screen space.
  const coherent = motion > total * 0.68 || (motion > 3 * p.r && dist(start, p) > screen * 0.83)
  return changes >= 3 && coherent && ps.filter((a) => a.edges >= 15).length >= 3
}

export class ZoomBall {
  constructor() {
    this.reset()
  }
  reset() {
    this.tracks = []
  }
  update(f, sampler, pixels) {
    if (f.cut) this.reset()
    const next = []
    for (const p of disks(f, sampler, pixels)) {
      const prev = this.tracks
        .filter((ps) => matches(ps, p))
        .sort((a, b) => b.length - a.length || dist(p, a.at(-1)) - dist(p, b.at(-1)))[0]
      // A held frame does not constitute another measured displacement.
      if (prev && dist(prev.at(-1), p) === 0) next.push(prev)
      else next.push(prev ? [...prev.slice(-35), p] : [p])
    }
    this.tracks = next
    const points = next.filter((ps) => ps.at(-1).ms === f.ms && moving(ps)).sort((a, b) => b.length - a.length)[0]
    if (points) return { signal: 'roundFlight', points }
  }
}
