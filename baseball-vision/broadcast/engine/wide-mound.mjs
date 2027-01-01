import { obliqueMound, moundSurface } from './diamond.mjs'
import { measure } from './actors.mjs'
import { width } from './field.mjs'
import { moundMotion } from '../public/mound-motion.mjs'

// An independent observation. Never seed pitch, ball or plate tracking.
export class WideMound {
  track = []
  fitted = -Infinity
  async observe(frame, pixels, detail) {
    const { ms } = frame
    const fit = obliqueMound(pixels)
    if (fit) {
      const { x, y, w } = fit.oval
      const old = this.fit?.oval
      if (
        !old ||
        ms - this.fitted > 650 ||
        Math.hypot(old.x - x, old.y - y) > w * 0.1 ||
        Math.abs(old.w - w) > w * 0.12 ||
        Math.abs(this.fit.axes[0] - fit.axes[0]) > w * 0.15
      ) {
        this.track = []
        this.ready = false
        this.fit = fit
        this.fitted = ms
        return
      }
      this.fitted = ms
      this.ready = true
    }
    if (!this.ready || ms - this.fitted > 650 || (!fit && !moundSurface(pixels, this.fit.oval))) {
      this.track = []
      return
    }
    const {
      oval: { x, y, w },
      axes
    } = this.fit
    // Quantize the crop, not the measured joints. The bottom edge of
    // the clay is more stable than its top under a moving silhouette.
    const crop = async (size) => {
      const people = await detail(pixels, {
        scale: size / width,
        left: Math.round(x / 8) * 8 - size / 2,
        top: Math.round(y + this.fit.oval.h / 2 - 0.3 * w - size * 0.28)
      })
      return people.filter(
        (p) => Math.abs(p.x + p.w / 2 - x) <= w * 0.24 && Math.abs(p.y + p.h - y) < w * 0.12
      )
    }
    let near = await crop(Math.round(w / 16) * 20)
    // A spread stance can disappear at the original scale. Retry only
    // the same image, never connect detections across an empty frame.
    if (!near.length && this.track.length >= 3) near = await crop(Math.round(w / 16) * 24)
    const body = near[0]
    if (near.length !== 1 || body.h < w * 0.23 || body.h > w * 0.48 || body.w > w * 0.42) {
      this.track = []
      return
    }
    const p = measure(body, frame)
    const dx = p.x - Math.round(p.u), dy = p.y - Math.round(p.v)
    if (dx || dy) p.pan = [dx, dy]
    p.diamond = axes
    p.foot = body.y + body.h
    const last = this.track.at(-1)
    if (last && (ms - last.ms > 145 || Math.hypot(p.x - last.x, p.y - last.y) > w * 0.14)) this.track = []
    this.track.push(p)
    while (this.track.length > 24 || this.track[0].ms < ms - 1400) this.track.shift()
    if (moundMotion(this.track)) return this.track
  }
}

// Compare the moving joints, not just two views of the same field.
// A different start to the edit may truncate the preparation.
export function repeatedMound(track, previous) {
  if (!previous || track.at(-1).ms - previous.ms > 45000) return false
  const prior = previous.player
  const tail = track.slice(-6)
  return [-1, 0, 1].some((offset) => {
    let error = 0,
      n = 0
    for (const [i, p] of tail.entries()) {
      const q = prior[prior.length - tail.length + i + offset]
      if (!q) continue
      if (Math.abs(p.x - q.x) > 3 || Math.abs(p.y - q.y) > 3) return false
      for (const k of [8, 9, 10, 11, 20, 21, 22, 23]) {
        if (p.joints[k] < 0 || q.joints[k] < 0) continue
        error += Math.abs(p.joints[k] - q.joints[k])
        n++
      }
    }
    return n >= 30 && error <= n
  })
}
