// Inspect a short, in-memory window around an already measured delivery.
// An estimate is a search location only. A new point must have its own
// timestamp and its own compact, transient highlight in that exact frame.
import { width, height } from './field.mjs'
import { deliveryCenters, arrivalCenters } from './release.mjs'
import { plateTint } from './bunt.mjs'
import { departingBall } from './contact.mjs'
import { insideFlight, edgeFlight } from './plate-refine.mjs'

const top = Math.floor(height * 0.1)
export { top as platePixelTop }
const bottom = Math.floor(height * 0.82)
const step = 1000 / 30
const half = 14,
  side = 2 * half + 1
const xOf = (a) => a.x - (a.pan?.[0] ?? 0)
const yOf = (a) => a.y - (a.pan?.[1] ?? 0)

export class PlatePixels {
  frames = []
  buffers = []
  tints = []
  mask = new Uint8Array(side * side)
  queue = new Uint32Array(side * side)

  reset() {
    this.frames.length = 0
    this.checked = null
    this.anchorCount = 0
    this.cursor = 0
  }
  constructor() {
    this.reset()
  }
  findDelivery({ pitcher, home, at, afterEdit }) {
    return deliveryCenters(this.frames, top, pitcher, home, at, afterEdit)
  }
  findArrival(pitcher, home) {
    return arrivalCenters(this.frames, top, pitcher, home)
  }
  // A bunt or a foul tip can turn a ball straight up in front of home.
  // The rising streak is never the incoming path. Look back within this
  // shot for a distinct approach that ends before the reversal.
  beforeRise(pitcher, first) {
    const path = deliveryCenters(this.frames, top, pitcher, first, first.ms - 360)
    if (!path || path.length < 6) return
    const a = path[0],
      b = path.at(-1)
    const sign = Math.sign(first.x - pitcher.x)
    if (
      first.ms - a.ms < 220 ||
      first.ms - a.ms > 570 ||
      first.ms - b.ms < 24 ||
      first.ms - b.ms > 185 ||
      (b.x - a.x) * sign < 70 ||
      b.y - a.y < 10 ||
      Math.hypot(first.x - b.x, first.y - b.y) > 85 ||
      !path.every((p) => p.ms < first.ms) ||
      path.filter((p) => p.area > 42 && p.peak > 112).length < 4
    )
      return
    const k = (first.ms - a.ms) / (b.ms - a.ms)
    if (Math.hypot(a.x + (b.x - a.x) * k - first.x, a.y + (b.y - a.y) * k - first.y) > 32) return
    return path
  }
  afterSwing(pitch, swing) {
    return departingBall(this.frames, top, pitch, swing)
  }
  // Points recovered after the initial flight can overlap the end of a
  // longer, later flight. Do not let these suppress its primary observations.
  longer(points, candidate) {
    return (
      candidate.length > points.length ||
      (points === this.checked &&
        candidate.length > this.anchorCount &&
        candidate.at(-1).ms > points.at(-1).ms)
    )
  }
  add(f, gray, rgba) {
    const tail = this.frames.at(-1)
    if (f.cut || !f.field || (tail && (f.ms <= tail.ms || f.ms - tail.ms > 100))) this.reset()
    if (!f.field || Math.abs(f.dx) + Math.abs(f.dy) > 6) {
      this.reset()
      return
    }
    const i = this.cursor++ % 30
    const pixels = (this.buffers[i] ??= new Uint8Array(width * (bottom - top)))
    pixels.set(gray.subarray(top * width, bottom * width))
    if (this.frames.length === 30) this.frames.shift()
    while (this.frames.length && this.frames[0].ms < f.ms - 950) this.frames.shift()
    // A 30 Hz stream may show an identical image twice. Use the interval
    // between distinct images for the search only. Each point still needs
    // a separate highlight, measured and timestamped in its own frame.
    const same = f.delta < 0.85 && !f.dx && !f.dy
    const clock = this.frames.length ? tail.clock + (same ? 0 : f.ms - tail.ms) : 0
    const tint = rgba ? (this.tints[i] = plateTint(rgba, this.tints[i])) : undefined
    this.frames.push({ pixels, tint, ms: f.ms, clock, x: f.shift.x, y: f.shift.y, exposure: f.exposure ?? 1 })
  }
  spot(i, u, v, tolerance, edge) {
    const f = this.frames[i]
    const prior = this.frames[i - 2]?.ms >= f.ms - 83 ? this.frames[i - 2] : this.frames[i - 1]
    const next = this.frames[i + 2]?.ms <= f.ms + 83 ? this.frames[i + 2] : this.frames[i + 1]
    if (!prior || !next || f.ms - prior.ms > 95 || next.ms - f.ms > 95) return
    const left = Math.round(u + f.x) - half,
      y0 = Math.round(v + f.y) - half
    if (left < 16 || left + side >= width - 16 || y0 < top + 16 || y0 + side >= bottom - 16) return
    const origin = left + (y0 - top) * width
    const prev = prior.x - f.x + (prior.y - f.y) * width
    const later = next.x - f.x + (next.y - f.y) * width
    const { mask, queue } = this
    mask.fill(0)
    const low = (edge ? 137 : 126) * f.exposure
    const diff = (edge ? 42 : 30) * f.exposure
    for (let y = 1; y < side - 1; y++) {
      let k = origin + y * width + 1
      for (let x = 1; x < side - 1; x++, k++) {
        const light = f.pixels[k]
        if (light < low) continue
        const r = light - Math.max(prior.pixels[k + prev], next.pixels[k + later])
        if (r >= diff) mask[y * side + x] = r
      }
    }
    // An attached sleeve or a moving border is much larger than the ball.
    // Reject multiple plausible blobs when their centers cannot be separated.
    let best
    for (let k = 0; k < mask.length; k++) {
      if (!mask[k]) continue
      let head = 0,
        n = 1,
        sum = 0,
        xx = 0,
        yy = 0,
        minX = side,
        maxX = 0,
        minY = side,
        maxY = 0,
        peak = 0
      queue[0] = k | (mask[k] << 16)
      mask[k] = 0
      while (head < n) {
        const item = queue[head++],
          j = item & 65535,
          value = item >>> 16
        const x = j % side,
          y = (j / side) | 0
        sum += value
        xx += x * value
        yy += y * value
        minX = Math.min(minX, x)
        minY = Math.min(minY, y)
        maxX = Math.max(maxX, x)
        maxY = Math.max(maxY, y)
        peak = Math.max(peak, f.pixels[origin + x + y * width])
        for (let dy = -side; dy <= side; dy += side)
          for (let dx = -1; dx <= 1; dx++) {
            const idx = j + dy + dx
            if (mask[idx]) {
              queue[n++] = idx | (mask[idx] << 16)
              mask[idx] = 0
            }
          }
      }
      const w = maxX - minX + 1,
        h = maxY - minY + 1
      const x = left + xx / sum,
        y = y0 + yy / sum
      const err = Math.hypot(x - (u + f.x), y - (v + f.y))
      if (
        err > tolerance ||
        n < (edge ? 10 : 7) ||
        n > 140 ||
        n < w * h * 0.36 ||
        w < 3 ||
        h < 3 ||
        w > 17 ||
        h > (edge ? 16 : 17) ||
        Math.max(w, h) > Math.min(w, h) * 2.1 ||
        minX <= 1 ||
        minY <= 1 ||
        maxX >= side - 2 ||
        maxY >= side - 2 ||
        peak < (edge ? 174 : 155) * f.exposure ||
        sum < (edge ? 500 : 330) * f.exposure
      )
        continue
      if (best) return
      best = { ms: f.ms, x: Math.round(x), y: Math.round(y) }
      if (f.x || f.y) best.pan = [f.x, f.y]
    }
    return best
  }

  measure(event, now, closing = false) {
    const points = event?.ball
    // A delayed delivery search can finish long after the ball has
    // disappeared. Only revisit interior pixels in that case.
    const late = points?.length && now - points.at(-1).ms > 245
    if (
      !points ||
      event.kind !== 'pitch' ||
      event.view !== 'plate' ||
      points.length < 4 ||
      points.length >= 32 ||
      this.checked === points ||
      now - points.at(-1).ms < (closing ? 0 : 144) ||
      (late && (!event.signals?.includes('platePixels') || now - points.at(-1).ms > 490)) ||
      points.at(-1).ms - points[0].ms > 630
    )
      return
    this.checked = points
    this.anchorCount = points.length
    if (!this.frames.length || points.at(-1).ms > this.frames.at(-1).ms) return
    const extra = []
    const times = new Map(this.frames.map((f) => [f.ms, f.clock]))
    const at = (p) => times.get(p.ms)
    const anchors = points.filter((p) => at(p) != null)
    if (anchors.length < 4) return
    const first = anchors[0],
      last = anchors.at(-1)
    for (let i = 1; i < this.frames.length - 1; i++) {
      const ms = this.frames[i].ms
      if (ms <= first.ms || ms >= last.ms) continue
      const k = anchors.findIndex((p) => p.ms >= ms)
      const a = anchors[k - 1],
        b = anchors[k]
      if (b.ms === ms || b.ms - a.ms > 143) continue
      if (at(b) === at(a)) continue
      const t = (this.frames[i].clock - at(a)) / (at(b) - at(a))
      const x = xOf(a) + (xOf(b) - xOf(a)) * t
      const y = yOf(a) + (yOf(b) - yOf(a)) * t
      let hit = this.spot(i, x, y, t === 0 || t === 1 ? 2.5 : Math.min(6, 3 + (b.ms - a.ms) / 49), false)
      // A repeated picture may be followed by a skipped one. Check both
      // uneven intervals only if the two anchors span at least 20 pixels.
      if (!hit && b.ms - a.ms <= 80 && Math.hypot(xOf(b) - xOf(a), yOf(b) - yOf(a)) >= 20) {
        const skew = (p, q) => this.spot(i, (2 * xOf(p) + xOf(q)) / 3, (2 * yOf(p) + yOf(q)) / 3, 3, true)
        const earlier = skew(a, b),
          later = skew(b, a)
        if (!earlier || !later) hit = earlier ?? later
      }
      if (!hit && anchors.length >= 6) hit = insideFlight(this.frames, top, i, a, b)
      if (hit) extra.push(hit)
    }
    for (const sign of late ? [] : [-1, 1]) {
      const end = sign === 1 ? last : first
      const inner =
        sign === 1 ? anchors.findLast((p) => p.ms <= end.ms - 56) : anchors.find((p) => p.ms >= end.ms + 56)
      if (!inner || Math.abs(end.ms - inner.ms) > 153) continue
      const span = (end.ms - inner.ms) / step
      const dx = (xOf(end) - xOf(inner)) / span,
        dy = (yOf(end) - yOf(inner)) / span
      const speed = Math.hypot(dx, dy)
      if (speed < 3 || speed > 24) continue
      const index = this.frames.findIndex((f) => f.ms === end.ms)
      if (index < 0) continue
      let previous = end,
        held = 0,
        skipped = 0,
        clockOffset = 0
      for (let j = 1; j <= 4; j++) {
        const i = index + j * sign,
          f = this.frames[i]
        if (!f || Math.abs(f.ms - end.ms) > 141) break
        if (f.clock === at(previous)) {
          const repeated = this.spot(i, xOf(previous), yOf(previous), 2.5, true)
          if (repeated) {
            held += (f.ms - this.frames[i - sign].ms) / step
            extra.push(repeated)
            continue
          }
          // A fixed camera can make the scene-wide change very small even
          // when the ball moved. Also check the moving target in this image.
        }
        const dt = (f.ms - end.ms) / step - held
        const project = (time, tolerance) =>
          this.spot(
            i,
            xOf(end) + dx * time,
            yOf(end) + dy * time + 0.37 * time * (time + span),
            tolerance,
            true
          )
        let hit = project(dt, Math.min(6, 2.3 + Math.abs(dt) * 1.5))
        // In a 30Hz stream, a missing camera image can turn an apparent
        // one-frame displacement into two. A second search is restricted
        // to the same flight direction and a compact bright center.
        let jump = 0
        if (!hit && speed > 6 && j <= 2 && Math.abs(dt) <= 2.1) {
          jump = sign
          hit = project(dt + jump, 3.5)
        }
        if (!hit) {
          if (++skipped > 1) break
          continue
        }
        const interval = dt + jump - clockOffset
        const vx = (xOf(hit) - xOf(previous)) / interval,
          vy = (yOf(hit) - yOf(previous)) / interval
        const v = Math.hypot(vx, vy)
        if (v < speed * 0.46 || v > speed * 1.65 || vx * dx + vy * dy < v * speed * 0.81) break
        extra.push(hit)
        previous = hit
        held -= jump
        clockOffset = dt + jump
      }
    }
    if (
      !late &&
      anchors.length === points.length &&
      !event.signals?.some((s) =>
        ['cutArrival', 'lateArrival', 'dissolve', 'deflection', 'risingBall'].includes(s)
      )
    ) {
      const observed = [...points, ...extra.filter((p) => p.ms > first.ms && p.ms < last.ms)].sort(
        (a, b) => a.ms - b.ms
      )
      for (const direction of [-1, 1]) {
        const found = edgeFlight(this.frames, top, observed, direction)
        if (!found.length) continue
        if (found.some((p) => extra.some((q) => q.ms === p.ms && Math.hypot(p.x - q.x, p.y - q.y) > 4)))
          continue
        extra.push(...found.filter((p) => !extra.some((q) => q.ms === p.ms)))
      }
    }
    if (!extra.length || points.length + extra.length > 36) return
    this.checked = [...points, ...extra].sort((a, b) => a.ms - b.ms)
    return this.checked
  }
}
