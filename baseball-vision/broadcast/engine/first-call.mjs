import { center, measure } from './actors.mjs'
import { baseSignal } from '../public/base-signal.mjs'

// A dark jersey alone is common. Sample pants independently, away from
// the waistband, and tolerate brief overlap of a hand with the shirt.
function percentile(points) {
  return points.sort((a, b) => a - b)[Math.floor(points.length / 2)] ?? 255
}
function fabric(p, pixels) {
  const v = (a, b) => {
    const pts = []
    if (!a || !b || a.c < 0.23 || b.c < 0.23) return pts
    for (let j = 0; j < 5; j++) {
      const t = 0.33 + j * 0.12
      const y = Math.round(a.y * (1 - t) + b.y * t)
      for (let r = -2; r <= 2; r++) {
        const x = Math.round(a.x * (1 - t) + b.x * t + r * p.h * 0.012)
        if (x >= 0 && x < 960 && y >= 0 && y < 540) {
          const i = 4 * (960 * y + x)
          const max = Math.max(pixels[i], pixels[i + 1], pixels[i + 2])
          pts.push(max)
        }
      }
    }
    return pts
  }
  const [l, r, , , , , hl, hr, kl, kr] = p.joints.slice(5)
  return [percentile([...v(l, hl), ...v(r, hr)]), percentile([...v(hl, kl), ...v(hr, kr)])]
}

export class FirstCall {
  constructor() {
    this.reset()
  }
  reset() {
    this.tracks = new Map()
    this.seen = false
    this.lane = null
    this.burstUntil = -Infinity
  }
  async focus(people, pixels, detail) {
    // Distant officials occupy very few cells on the global pose grid.
    // Re-read one dark figure from the source rather than enlarging joints.
    if (!detail) return people
    const p = people.find((q) => {
      if (!q.id || !q.joints || q.h < 48 || q.h >= 105) return false
      const [shirt, pants] = fabric(q, pixels)
      return shirt <= 68 && pants <= 57
    })
    if (!p) return people
    const { x, y } = center(p)
    const scale = Math.max(0.285, p.h / 198)
    const left = Math.max(2, Math.min(Math.round(x - 480 * scale), Math.floor(958 - 960 * scale)))
    const top = Math.max(2, Math.min(Math.round(y - 270 * scale), Math.floor(538 - 540 * scale)))
    const crop = await detail(pixels, { scale, left, top })
    const near = crop.filter(
      (q) =>
        q.h >= 0.76 * p.h && q.h <= 1.48 * p.h && Math.hypot(center(q).x - x, center(q).y - y) < p.h * 0.4
    )
    if (near.length !== 1) return people
    return people.map((q) => (q === p ? { ...near[0], id: p.id, detail: true } : q))
  }
  update(frame, pixels, people) {
    if (this.seen) return
    for (const [id, track] of this.tracks) if (frame.ms - track.at(-1).ms > 235) this.tracks.delete(id)
    for (const p of people) {
      if (p.h < (p.detail ? 66 : 76) || p.h > 305 || !p.id || p.y + p.h >= 540 || !p.joints) continue
      const tones = fabric(p, pixels)
      if (tones[0] > 105 || tones[1] > 76) continue
      const track = this.tracks.get(p.id) ?? []
      const point = measure(p, frame)
      point.foot = Math.round(p.y + p.h)
      track.push({ ...point, tones })
      while (track.length > 24 || frame.ms - track[0].ms > 1000) track.shift()
      this.tracks.set(p.id, track)
      const samples = track.map((q) => q.tones)
      if (
        samples.filter(([u, l]) => u <= 54 && l <= 64).length >= 2 &&
        track.some((q) => q.joints[0] - q.joints[2] > q.h * 0.08)
      )
        this.burstUntil = frame.ms + 158
      const hit = baseSignal(track, samples)
      if (!hit) continue
      this.seen = true
      return { ...hit, track, tones: samples }
    }
  }
}
