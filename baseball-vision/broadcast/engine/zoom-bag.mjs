import { width, height } from './field.mjs'
import { lowerLines } from './diamond.mjs'
import { ThirdZoom } from './third.mjs'
import { secondFit } from './second.mjs'
function light(p, x, y) {
  const k = (y * width + x) * 4
  return (p[k] + 2 * p[k + 1] + p[k + 2]) * 0.25
}
function dirt(p, x, y) {
  const k = (y * width + x) * 4,
    r = p[k],
    g = p[k + 1],
    b = p[k + 2]
  return r > g + 18 && g > b + 7 && g > 64 && r - b > 52
}

export function ridge(p, prior) {
  const { x, y, w } = prior
  const left = Math.max(6, Math.floor(x - Math.max(36, 1.55 * w))),
    right = Math.min(width - 8, Math.ceil(x + Math.max(36, 1.55 * w)))
  const top = Math.max(20, Math.floor(y - Math.max(11, 0.7 * w))),
    bottom = Math.min(height - 20, Math.ceil(y + Math.max(11, 0.7 * w)))
  const samples = []
  for (let j = top; j <= bottom; j += 3)
    for (let i = left; i <= right; i += 4) if (dirt(p, i, j)) samples.push(light(p, i, j))
  if (samples.length < 18) return
  samples.sort((a, b) => a - b)
  const threshold = Math.max(139, samples[samples.length >> 1] + 13)
  let best
  const d = Math.round(Math.min(18, Math.max(4, w * 0.25)))
  for (let j = top; j <= bottom; j++) {
    let n = 0,
      sum = 0,
      sides = 0
    const spans = []
    for (let i = left; i <= right; i++) {
      const v = light(p, i, j)
      const up = light(p, i, j - d),
        down = light(p, i, j + d)
      if (i < right && v > threshold && v - Math.max(up, down) >= 9 && v - Math.min(up, down) > 17) {
        n++
        sum += Math.min(1.32, (v - threshold + 18) / 32)
        if (dirt(p, i, j - d)) sides++
        if (dirt(p, i, j + d)) sides++
        continue
      }
      if (n >= Math.max(2, w * 0.093)) spans.push({ from: i - n, to: i - 1, n, sum, sides })
      n = sum = sides = 0
    }
    for (let k = 0; k < spans.length; k++) {
      const { from } = spans[k]
      let count = 0,
        weight = 0,
        exposed = 0
      for (let m = k; m < spans.length; m++) {
        const r = spans[m],
          span = r.to - from + 1
        if (span > w * 2.01) break
        if (m > k && r.from - spans[m - 1].to > 0.65 * w) break
        count += r.n
        weight += r.sum
        exposed += r.sides
        if (count < Math.max(3, w * 0.27) || count / span < 0.42 || exposed < 0.52 * count) continue
        const px = (r.to + from) * 0.5
        const score = weight + 0.13 * exposed + span * 0.11 - 0.12 * Math.abs(px - x) - 0.44 * Math.abs(j - y)
        if (score >= count * 0.21 && (!best || score > best.score))
          best = { x: Math.round(px), y: j, w: span, score }
      }
    }
  }
  return best
}

// Estimate the height of the dirt cutout through the base. Take the
// median of multiple probes so a uniform across one column is harmless.
export function lane(p, x, y, w) {
  const bounds = [],
    tops = []
  for (let i = -7; i <= 7; i++) {
    const u = Math.round(x + Math.max(6, w * 0.31) * i)
    if (u < 20 || u > width - 20) continue
    const edge = (d) => {
      let count = 0
      for (
        let j = Math.round(y);
        j >= 58 && j < height * 0.84 && Math.abs(j - y) < Math.max(72, 3.5 * w);
        j += d
      ) {
        const k = (j * width + u) * 4,
          r = p[k],
          g = p[k + 1],
          b = p[k + 2]
        count = g > 45 && g - b > 19 && g >= r - 10 ? count + 1 : 0
        if (count >= 4) return j - 3 * d
      }
    }
    const top = edge(-1),
      bottom = edge(1)
    if (top < y - 6) tops.push(top)
    if (bottom - top >= 15 && top < y - 6 && bottom > y + 2) bounds.push([top, bottom])
  }
  if (bounds.length < 5) {
    if (tops.length < 8 || w < 26) return
    tops.sort((a, b) => a - b)
    const a = tops[tops.length >> 1]
    if (tops.filter((t) => Math.abs(t - a) < w * 0.25).length >= 8) return { a }
    return
  }
  const mid = (j) => bounds.map((a) => a[j]).sort((a, b) => a - b)[bounds.length >> 1]
  const a = mid(0),
    b = mid(1)
  if (b - a < 20) return
  return { a, b, h: b - a }
}

// Store the original backstop calibration, the current bag centre, the
// change in scale in thousandths, and whether the ridge itself was hidden.
// Never use a single white area or a stripe alone to start a track.
export class BagZoom {
  start = null
  history = new Map()
  visible = -Infinity
  samples = 0
  dx = 0
  dy = 0
  // Only use a zoom that can be tied repeatedly to this player's own
  // shot. Unmatched frames keep their original camera-relative samples.
  attach(e, tracker = this, signal = 'zoomSecond') {
    if (
      !tracker.enlarged ||
      (signal === 'zoomThird' && e.signals.some((s) => s === 'headSlide' || s === 'besideSlide')) ||
      e.view !== 'running' ||
      (e.kind !== 'run' && e.kind !== 'stance') ||
      !e.related ||
      e.shotStart == null ||
      e.signals.some((s) => ['firstLane', 'batterRun', 'basePose', 'towardSecond', 'coverSecond'].includes(s))
    )
      return
    const frames = e.player.map((p) => (p.foot == null ? undefined : tracker.history.get(p.ms)))
    const zoomed = frames.filter((q) => q && q[11] > 1270 && !q[12]).length >= 3
    if (zoomed !== e.signals.includes(signal)) {
      if (zoomed) e.signals.push(signal)
      else e.signals = e.signals.filter((s) => s !== signal)
    }
    for (const [i, p] of e.player.entries()) {
      if (zoomed && frames[i]) p.diamond = frames[i]
      else if (p.diamond?.length >= 13) delete p.diamond
    }
  }
  update(p, ms, lines) {
    this.start ??= ms
    if (this.lost || ms - this.start > 3400) return
    const last = this.q
    const dt = ms - last?.ms
    const sparse = dt > 50
    if (last && (dt <= 0 || dt > 145 || ms - this.visible > 245)) {
      this.lost = true
      return
    }
    let q,
      visible = false
    if (!this.reference) {
      if (ms - this.start > 362) return
      const init = secondFit(p, null, true, lines)
      const seed = this.seed
      if (init) {
        const { x, y } = init.bag,
          strip = lane(p, x, y, init.fit.w * 0.087)
        if (
          !strip?.h ||
          Math.abs((y - strip.a) / strip.h - 0.7) > 0.116 ||
          strip.h < 0.17 * init.fit.w ||
          strip.h > 0.34 * init.fit.w
        )
          return
        q = { x, y, w: 0.405 * strip.h }
        if (
          !seed ||
          ms - seed.ms > 140 ||
          ms <= seed.ms ||
          Math.hypot(q.x - seed.x, q.y - seed.y) > 1.14 * q.w ||
          Math.abs(q.w / seed.w - 1) > 0.31
        ) {
          this.seed = { ...q, axes: init.axes, ms }
          return
        }
      } else {
        // With sparse sampling the mound can leave the frame before
        // another wide fit. Reacquire the same ridge inside both turf
        // edges and still require four measured points before display.
        if (!seed || ms - seed.ms < 87 || ms - seed.ms > 122) return
        const strip = lane(p, seed.x, seed.y, seed.w)
        if (!strip?.h) return
        const w = strip.h * 0.405,
          y = strip.a + 0.7 * strip.h
        if (w < seed.w * 0.98 || w > seed.w * 1.45) return
        const hit = ridge(p, { x: seed.x, y, w })
        if (
          !hit ||
          hit.w < w * 0.48 ||
          hit.score < 0.54 * w ||
          Math.abs(hit.y - y) > 3.5 ||
          Math.abs(hit.x - seed.x) > 0.8 * w
        )
          return
        q = { x: hit.x, y: hit.y, w }
      }
      this.reference = seed
      this.history.set(seed.ms, [...seed.axes, seed.x, seed.y, 1000, 0])
      visible = true
    } else {
      const step = dt / last.dt
      const ahead = { x: last.x + this.dx * step, y: last.y + this.dy * step, w: last.w }
      const strip = lane(p, ahead.x, ahead.y, last.w)
      const ground =
        strip && strip.h * 0.405 > last.w * 0.73 && strip.h * 0.405 < last.w * (sparse ? 1.63 : 1.45)
      if (ground) {
        if (!sparse) ahead.x = last.x
        ahead.y = strip.a + 0.7 * strip.h
        ahead.w = 0.405 * strip.h
      }
      const hit = ridge(p, ahead)
      if (
        hit &&
        Math.abs(hit.y - ahead.y) <= Math.max(4, 0.19 * ahead.w) &&
        Math.abs(hit.x - ahead.x) < Math.max(8, ahead.w * (sparse ? 0.805 : 0.55))
      ) {
        let x = hit.x
        const margin = (ahead.w - hit.w) * 0.45
        if (ground && margin > 4 && Math.abs(last.x - x) > margin * 0.58) {
          // A shoe may divide the bag. Only correct a truncated edge if the
          // previous centre agrees with that same side.
          const center = x + Math.sign(last.x - x) * margin
          if (Math.abs(last.x - center) < margin * 0.44) x = center
        }
        // The lower grass boundary may be behind a score strip. With a
        // measured ridge and a coherent upper boundary the same ratio
        // still constrains scale without inventing a second edge.
        let w = ahead.w
        if (strip && !strip.h) {
          const measured = ((hit.y - strip.a) * 0.405) / 0.7
          if (measured > last.w * 0.86 && measured < last.w * 1.23) w = measured
        }
        q = { x: Math.round(x), y: hit.y, w: Math.max(last.w * 0.97, w) }
        visible = true
      } else if (ground && ms - this.visible <= 145) {
        q = { x: Math.round(last.x + this.dx * step), y: Math.round(ahead.y), w: ahead.w }
      } else {
        if (ms - this.visible > 145) this.lost = true
        return
      }
    }
    const k = Math.round((q.w / this.reference.w) * 1000)
    if (k < 735 || k > 9400 || q.x < 0 || q.x >= width || q.y < 0 || q.y >= height) {
      this.lost = true
      return
    }
    if (last) {
      this.dx = 0.55 * this.dx + 0.45 * (q.x - last.x)
      this.dy = 0.55 * this.dy + 0.45 * (q.y - last.y)
    }
    if (visible) {
      this.visible = ms
      this.samples++
    }
    this.q = { ...q, ms, dt: last ? dt : ms - this.reference.ms }
    const frame = [...this.reference.axes, q.x, q.y, k, Number(!visible)]
    this.history.set(ms, frame)
    if (k > 1270 && this.samples >= 4) this.enlarged = true
    if (this.enlarged) return frame
  }
}

// Share the line search during the opening shot, then keep just one
// reference per camera. No second-to-third jump within the same track.
export class ZoomBases {
  second = new BagZoom()
  third = new ThirdZoom()
  update(p, ms) {
    if (this.chosen) return this.chosen.update(p, ms)
    this.start ??= ms
    const lines = ms - this.start <= 362 ? lowerLines(p) : undefined
    this.second.update(p, ms, lines)
    this.third.update(p, ms, lines)
    if (this.second.enlarged === this.third.enlarged) return
    this.chosen = this.second.enlarged ? this.second : this.third
    this.enlarged = true
    this.history = this.chosen.history
  }
  attach(e) {
    if (this.enlarged)
      this.second.attach(e, this.chosen, this.chosen === this.third ? 'zoomThird' : 'zoomSecond')
  }
}
