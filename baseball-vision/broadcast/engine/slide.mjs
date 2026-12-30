import { uniformPatches } from './second.mjs'
import { width, height } from './field.mjs'
import { measure } from './actors.mjs'
export function nearby(p, b) {
  const { x, y, w, h } = b,
    u = x + 0.5 * w,
    v = y + h
  if (h < 25 || h > 182 || w > h * 0.82 || u < 165 || u > width - 165 || v < 156 || v > height * 0.83)
    return []
  const side = Math.round(Math.min(305, h * 3.82)),
    left = Math.max(0, Math.round(u - side)),
    right = Math.min(width, Math.round(u + side))
  const top = Math.round(v - 0.87 * h),
    bottom = Math.min(height, Math.round(v + 0.48 * h))
  return uniformPatches(p, left, top, right - left, bottom - top, h * 0.815).filter(
    (q) => Math.abs(q.x - u) > 0.13 * h && Math.abs(q.y - v) < 0.38 * h && q.h < h * 0.72
  )
}

// A long zoom can turn a runner into a flat pair of colour patches.
// Keep the upper jersey and trousers in that order, anchored to another
// player's observed height and feet. No region is a base by itself.
export function lowPair(p, b) {
  const { h } = b,
    x = b.x + 0.5 * b.w,
    foot = b.y + h
  const pieces = nearby(p, b),
    candidates = []
  for (const a of pieces) {
    if (a.tint !== -1 || a.h > 0.64 * h || a.w < h * 0.2 || a.w > h * 0.95) continue
    for (const l of pieces) {
      if (l.tint !== 1 || l.h > 0.62 * h || l.w < h * 0.22) continue
      const u = Math.sign(a.x - x),
        d = (l.x - a.x) * u
      if (d < h * 0.11 || d > h * 0.67 || Math.abs(a.y - l.y) > 0.21 * h || Math.abs(l.x - x) > 3.6 * h)
        continue
      const span = d + (a.w + l.w) / 2
      if (span < h * 0.53 || span > h * 1.42 || span < Math.max(a.h, l.h) * 1.24) continue
      const y = Math.round((a.y + l.y) / 2)
      if (Math.abs(y - foot) > h * 0.37) continue
      candidates.push({
        x: Math.round((a.x + l.x) * 0.5),
        y,
        w: Math.round(span),
        h: Math.max(a.h, l.h),
        dir: u,
        anchor: [Math.round(x), foot, h]
      })
    }
  }
  if (candidates.length === 1) return candidates[0]
}

export function sliding(points) {
  if (points.length < 7) return false
  const first = points[0],
    last = points.at(-1),
    duration = last.ms - first.ms
  const gap = (p) => ((p.x - p.anchor[0]) * first.dir) / p.anchor[2]
  if (
    duration < 240 ||
    duration > 1250 ||
    first.dir !== last.dir ||
    first.anchor[2] * 1.38 > last.anchor[2] ||
    gap(first) < 1.12 ||
    gap(last) > 0.99 ||
    gap(first) - gap(last) < 0.95
  )
    return false
  let reversed = 0,
    low = 0
  for (const [i, p] of points.entries()) {
    if (p.dir !== first.dir || gap(p) <= 0) return false
    if (p.w / p.h > 1.91 && p.w > p.anchor[2] * 0.62) low++
    if (!i) continue
    const a = points[i - 1]
    if (p.ms - a.ms > 131 || p.ms <= a.ms || Math.abs(p.x - a.x) > Math.max(25, p.anchor[2] * 0.48))
      return false
    reversed += Math.max(0, gap(p) - gap(a) - 0.095)
  }
  return reversed < 0.26 && low >= 3
}
export class Dive {
  tracks = new Map()
  update(frame, pixels, people) {
    const { ms } = frame
    for (const [id, t] of this.tracks) if (ms - t.low.at(-1).ms > 131) this.tracks.delete(id)
    for (const b of people) {
      if (b.role !== 'player' || !b.joints || (this.chosen && b.id !== this.chosen.id)) continue
      const patch = lowPair(pixels, b)
      if (!patch) continue
      const track = this.tracks.get(b.id) ?? { id: b.id, low: [], standing: [] }
      this.tracks.set(b.id, track)
      const [u, v, h] = patch.anchor
      const actor = measure(b, frame)
      actor.foot = v
      const [x, y] = track.low[0]?.anchor ?? patch.anchor
      // Project the gap in standing-body lengths. Keep the original screen
      // centre alongside this zoom correction. The view is still relative.
      actor.u = x
      actor.v = y
      track.standing.push(actor)
      track.low.push({
        ...patch,
        ms,
        foot: Math.round(patch.y + patch.h * 0.5),
        u: x + (32 * (patch.x - u)) / h,
        v: y + (20 * (patch.y - v)) / h
      })
    }
    if (!this.chosen) {
      const active = [...this.tracks.values()].filter((t) => sliding(t.low))
      if (active.length === 1) this.chosen = active[0]
    }
    if (this.chosen?.low.at(-1).ms === ms) return this.chosen
  }
}
