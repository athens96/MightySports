import { height, width } from './field.mjs'

// A small heatmap network looks at three consecutive pictures and marks the
// ball in the middle one. The result therefore arrives one frame later.
export const ballRows = 544
const plane = width * ballRows
const hw = width / 2,
  hh = ballRows / 2

// RGBA picture to planar BGR 0..1, padded below to a multiple of 16.
export function planes(pixels, into = new Float32Array(3 * plane)) {
  for (let k = 0, i = 0; k < width * height; k++, i += 4) {
    into[k] = pixels[i + 2] / 255
    into[k + plane] = pixels[i + 1] / 255
    into[k + 2 * plane] = pixels[i] / 255
  }
  return into
}

export function peaks(heat, least = 0.25) {
  const found = []
  for (let y = 1; y < hh - 1; y++)
    for (let x = 1; x < hw - 1; x++) {
      const k = y * hw + x,
        v = heat[k]
      if (v < least) continue
      let top = true,
        sum = 0,
        sx = 0,
        sy = 0
      for (let dy = -1; dy <= 1 && top; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const n = heat[k + dy * hw + dx]
          if (n > v || (n === v && (dy < 0 || (!dy && dx < 0)))) {
            top = false
            break
          }
          sum += n
          sx += n * dx
          sy += n * dy
        }
      const py = (y + sy / sum) * 2 + 0.5
      if (top && py < height) found.push({ x: (x + sx / sum) * 2 + 0.5, y: py, score: v })
    }
  return found.sort((a, b) => b.score - a.score).slice(0, 8)
}

// Join single-frame marks into flights. Positions are compared after removing
// the camera movement, so a white sign in a panning picture stays in place.
export class BallTracks {
  constructor() {
    this.reset()
  }
  reset() {
    this.open = []
  }
  update(ms, spots, shift = { x: 0, y: 0 }) {
    const free = spots.map((p) => ({ ...p, ms, u: p.x - shift.x, v: p.y - shift.y }))
    const pairs = []
    for (const t of this.open) {
      const a = t.points.at(-1),
        b = t.points.at(-2)
      const dt = (ms - a.ms) / 33.4
      const vx = b ? ((a.u - b.u) * 33.4) / (a.ms - b.ms) : 0,
        vy = b ? ((a.v - b.v) * 33.4) / (a.ms - b.ms) : 0
      const reach = b ? 7 + 0.35 * Math.hypot(vx, vy) * dt : 62 * dt
      for (const p of free) {
        const d = Math.hypot(p.u - a.u - vx * dt, p.v - a.v - vy * dt)
        if (d <= reach) pairs.push({ t, p, cost: d / reach - 0.2 * Math.min(4, t.points.length) })
      }
    }
    for (const { t, p } of pairs.sort((a, b) => a.cost - b.cost)) {
      if (p.used || t.points.at(-1).ms === ms) continue
      p.used = true
      t.points.push(p)
    }
    for (const p of free) if (!p.used) this.open.push({ points: [p] })
    const ended = this.open.filter((t) => ms - t.points.at(-1).ms > 70 && isFlight(t.points))
    this.open = this.open.filter((t) => ms - t.points.at(-1).ms <= 70)
    const live = this.open.filter((t) => t.points.at(-1).ms === ms && isFlight(t.points))
    return { live, ended }
  }
}

export function isFlight(points) {
  if (points.length < 4) return false
  const a = points[0],
    b = points.at(-1)
  const travelled = Math.hypot(b.u - a.u, b.v - a.v)
  let length = 0
  for (let i = 1; i < points.length; i++)
    length += Math.hypot(points[i].u - points[i - 1].u, points[i].v - points[i - 1].v)
  const mean = points.reduce((s, p) => s + p.score, 0) / points.length
  const steps = (b.ms - a.ms) / 33.4
  return mean >= 0.5 && travelled >= 22 && travelled >= length * 0.8 && travelled / steps >= 3
}

// run(three pictures) resolves to the heatmap of the middle picture.
export function ballDetector(run) {
  let before = null,
    now = null
  const spare = []
  const look = async (pixels, ms) => {
    const next = { ms, data: planes(pixels, spare.pop()) }
    // A dropped frame changes the apparent speed but not the appearance.
    const ok = before && now && ms - before.ms <= 170
    const spots = ok ? { ms: now.ms, spots: peaks(await run(before.data, now.data, next.data)) } : null
    if (before) spare.push(before.data)
    before = now
    now = next
    return spots
  }
  look.reset = () => {
    for (const f of [before, now]) if (f) spare.push(f.data)
    before = now = null
  }
  return look
}
