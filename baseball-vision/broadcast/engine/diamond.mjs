import { width, height } from './field.mjs'

// A wide infield often contains an isolated oval of clay surrounded by grass.
// Work on a sparse grid so looking for these landmarks does not displace the
// frame-by-frame tracking of tiny balls.
function surface(data, i) {
  const r = data[i],
    g = data[i + 1],
    b = data[i + 2]
  if (g > r + 3 && g > b + 14 && g > 44) return 1
  if (r > g + 13 && r > b + 21 && g > b - 5 && g > 40) return 2
  return 0
}
const stride = width / 4,
  rows = height / 4
export function moundOval(pixels) {
  return moundOvals(pixels, false)[0]
}
function moundOvals(pixels, wide) {
  const mask = new Uint8Array(stride * rows)
  for (let y = 18; y < rows - 18; y++)
    for (let x = 4; x < stride - 4; x++) {
      const i = 16 * (y * width + x)
      // In long shots saturated trousers can join the clay to the infield.
      mask[y * stride + x] = wide && pixels[i] - pixels[i + 1] > 58 ? 0 : surface(pixels, i)
    }
  const queue = [],
    ovals = []
  for (let k = 18 * stride; k < stride * (rows - 18); k++) {
    if (mask[k] !== 2) continue
    queue.length = 0
    queue.push(k)
    mask[k] = 3
    let left = stride,
      right = 0,
      top = rows,
      bottom = 0
    for (let i = 0; i < queue.length; i++) {
      const p = queue[i],
        col = p % stride,
        row = (p / stride) | 0
      left = Math.min(left, col)
      right = Math.max(right, col)
      top = Math.min(top, row)
      bottom = Math.max(bottom, row)
      for (let j = p - stride; j <= p + stride; j += stride)
        for (let b = j - 1; b <= j + 1; b++)
          if (mask[b] === 2) {
            queue.push(b)
            mask[b] = 3
          }
    }
    const w = right - left + 1,
      h = bottom - top + 1
    if (w < 13 || w > 75 || h < 4 || h / w < 0.14 || h / w > 0.55 || queue.length < 0.36 * w * h) continue
    const x = (left + right) * 0.5,
      y = (top + bottom) * 0.5
    if (x < 0.07 * stride || x > 0.93 * stride || y < 0.26 * rows || y > 0.77 * rows) continue
    let green = 0
    for (let i = 0; i < 32; i++) {
      const angle = (Math.PI * i) / 16
      const u = Math.round(x + w * 0.71 * Math.cos(angle)),
        v = Math.round(y + h * 0.82 * Math.sin(angle))
      if (u >= 0 && u < stride && mask[v * stride + u] === 1) green++
    }
    if (green >= 22) ovals.push({ x: x * 4, y: y * 4, w: w * 4, h: h * 4 })
  }
  return ovals.sort((a, b) => b.w - a.w)
}

function chalk(pixels, low = false) {
  const points = []
  const light = (i) => (pixels[i] + 2 * pixels[i + 1] + pixels[i + 2]) / 4
  const offset = width * 4
  const limit = low ? height * 0.88 : height * 0.8
  const spread = low ? 7 : 5
  for (let x = 10; x < width - 10; x += low ? 3 : 5) {
    for (let y = 64, k = (width * y + x) * 4; y < limit; y++, k += offset) {
      const l = light(k)
      if (l < 145 || l < light(k + offset) || l <= light(k - offset)) continue
      const a = k - spread * offset,
        b = k + spread * offset
      if (l - Math.max(light(a), light(b)) < 24 || pixels[k + 2] < Math.min(pixels[k], pixels[k + 1]) - 65)
        continue
      if (!surface(pixels, a) || !surface(pixels, b)) continue
      points.push({ x, y })
    }
  }
  return points
}

// Hough voting on peaks surrounded by the playing surface suppresses caption
// text. Fit each supported line to the pixels, not to its accumulator bin.
export function foulLines(pixels, points = chalk(pixels)) {
  if (points.length < 42 || points.length > 1200) return []
  const bins = new Uint16Array(430)
  const hits = []
  for (let n = -120; n <= 120; n++) {
    if (Math.abs(n) < 4) continue
    bins.fill(0)
    const m = n * 0.01
    for (const p of points) {
      const bucket = Math.round((p.y - m * (p.x - 480)) / 4) + 150
      if (++bins[bucket] === 18) hits.push({ m, bucket })
    }
  }
  const lines = []
  for (const { m, bucket } of hits) {
    const c = (bucket - 150) * 4 - m * 480
    let a = m,
      b = c,
      n = 0,
      span = 0
    for (const tolerance of [4, 2.5, 2]) {
      let x = 0,
        y = 0,
        xx = 0,
        xy = 0,
        min = width,
        max = 0
      n = 0
      for (const p of points) {
        if (Math.abs(a * p.x + b - p.y) > tolerance) continue
        x += p.x
        y += p.y
        xx += p.x * p.x
        xy += p.x * p.y
        min = Math.min(min, p.x)
        max = Math.max(max, p.x)
        n++
      }
      span = max - min
      if (n < 15 || span < 105) break
      a = (n * xy - x * y) / (n * xx - x * x)
      b = (y - a * x) / n
    }
    if (n >= 18 && span >= 125 && n * 5 > span * 0.29) lines.push({ a, b, n })
  }
  const result = []
  for (const l of lines.sort((a, b) => b.n - a.n)) {
    if (result.some((r) => Math.abs(r.a - l.a) < 0.055)) continue
    result.push(l)
    if (result.length === 6) break
  }
  return result
}

// The mound is on the bisector of the first- and third-base lines. Split
// home-to-mound into projected components along each. Fix orientation from
// the signed area, then check the scale against the independent mound width.
export function fitDiamond(oval, lines) {
  for (let i = 0; i < lines.length; i++)
    for (const a of lines.slice(i + 1)) {
      const b = lines[i]
      if (Math.abs(a.a - b.a) < 0.28) continue
      const hx = (b.b - a.b) / (a.a - b.a),
        hy = a.a * hx + a.b
      if (hx < -80 || hx > 1040 || hy < oval.y + 18 || hy > 630) continue
      const dx = oval.x - hx,
        dy = oval.y - hy
      const ux = (dy - dx * b.a) / (a.a - b.a),
        vx = dx - ux
      const uy = a.a * ux,
        vy = b.a * vx
      const det = ux * vy - uy * vx
      const scale = Math.hypot(ux, vx)
      const ratio = Math.abs(det) / (scale * scale)
      if (
        oval.w / scale < 0.27 ||
        oval.w / scale > 0.66 ||
        ratio < 0.14 ||
        ratio > 0.64 ||
        Math.abs(ratio - oval.h / oval.w) > 0.23 ||
        Math.min(Math.hypot(ux, uy), Math.hypot(vx, vy)) < 0.14 * scale
      )
        continue
      const axes = det < 0 ? [ux, uy, vx, vy] : [vx, vy, ux, uy]
      return [hx, hy, ...axes, oval.w].map(Math.round)
    }
}

// A lower-third can leave only the tip of the running lane exposed.
// Recheck the line at full horizontal resolution near the bag. A large
// white area alone, such as a base or jersey, cannot establish orientation.
function traceTip(pixels, a, b, x, sign, gap, size) {
  const light = (i) => (pixels[i] + 2 * pixels[i + 1] + pixels[i + 2]) / 4
  const stride = width * 4
  let longest = [],
    current = []
  for (let step = 1; step <= size * 5; step++) {
    const u = Math.round(x) + sign * step
    if (u < 10 || u >= width - 10) break
    const base = a * u + b
    let peak = 0,
      d
    for (let dy = -4; dy <= 4; dy++) {
      const y = Math.round(base + sign * gap) + dy
      if (y < 64 || y > height * 0.88) continue
      const k = (y * width + u) * 4
      const v = light(k)
      if (v < 145 || v <= peak || light(k - stride) > v || light(k + stride) > v) continue
      const upper = k - 8 * stride,
        lower = k + 8 * stride
      if (v - Math.max(light(upper), light(lower)) < 22 || !surface(pixels, upper) || !surface(pixels, lower))
        continue
      peak = v
      d = (y - base) * sign
    }
    if (!peak) continue
    if (step - current.at(-1)?.step > 3) current = []
    current.push({ step, d })
    if (current.length > longest.length) longest = current
  }
  if (longest.length < 12) return
  const span = longest.at(-1).step - longest[0].step
  const lead = longest.at(-1).step
  if (span < 13 || span > longest.length * 1.6 || lead < gap * 1.15 || lead > gap * 3.2) return
  const offset = longest.reduce((s, p) => s + p.d, 0) / longest.length
  if (longest.some((p) => Math.abs(p.d - offset) > 3.5)) return
  return offset
}

// A score graphic can hide most of the parallel lane. In that case require
// the white bag just inside the line AND a shorter parallel segment ending
// beyond the bag on the other side. A single bright line cannot give scale.
function bagAndLane(pixels, points, line, prior) {
  const { a, b } = line
  const sign = -Math.sign(a)
  const regions = []
  for (let x = 18; x < width - 18; x++) {
    const baseline = Math.round(x * a + b)
    if (baseline < 88 || baseline > 472) continue
    let white = 0
    for (let dy = 4; dy <= 20; dy++) {
      const k = ((baseline - dy * sign) * width + x) * 4
      if (pixels[k] >= 150 && pixels[k + 1] >= 150 && pixels[k + 2] >= 137) white++
    }
    if (white < 3) continue
    if (!regions.length || x - regions.at(-1).right > 3) regions.push({ left: x, right: x, area: 0 })
    const r = regions.at(-1)
    r.right = x
    r.area += white
  }
  let fit, clipped
  for (const { left, right, area } of regions) {
    const size = right - left + 1
    if (size < 10 || size > 56 || area < 48 || area < 4 * size || area > 13 * size) continue
    const x = (left + right) / 2
    const y = Math.round(x * a + b)
    let dirt = 0
    for (const dx of [-1.6, -1, 0, 1, 1.6]) {
      const u = Math.round(x + dx * size)
      if (u < 1 || u >= width - 1) continue
      for (const off of [-0.9, 0.55]) {
        const v = Math.round(a * u + b + off * size * sign)
        if (v >= 0 && v < height && surface(pixels, (v * width + u) * 4) === 2) dirt++
      }
    }
    if (dirt < 5) continue
    // If the lower lane has slipped under a score strip, the bag and
    // the longer foul line can carry forward the recently measured scale.
    if (prior && sign > 0 && y >= 419 && line.n >= 50) {
      const [bx, by] = firstPixel(prior)
      const separation = (prior[4] * (a + 0.13 / a)) / 18
      if (
        Math.abs(a - prior[3] / prior[2]) < 0.065 &&
        Math.hypot(bx - x, by - y) < 32 &&
        Math.abs(separation) > size * 0.82 &&
        Math.abs(separation) < size * 2.3
      ) {
        clipped = { x: x + size * 0.1, y: y - size * 0.27, gap: separation }
      }
    }
    const near = points.filter((p) => Math.abs(p.x - x) < size * 5)
    const offset = (p) => (p.y - a * p.x - b) * sign
    const bins = new Uint16Array(99)
    for (const p of near) {
      const d = Math.round(offset(p))
      if (d < Math.max(13, size * 0.74) || d > Math.min(90, size * 2.25)) continue
      for (let i = d - 3; i <= d + 3; i++) bins[i]++
    }
    const votes = Math.max(...bins)
    if (votes < 3) continue
    const delta = bins.indexOf(votes)
    const lane = near.filter((p) => Math.abs(offset(p) - delta) <= 3.5)
    const span = lane.at(-1).x - lane[0].x
    const lead = ((sign > 0 ? lane.at(-1) : lane[0]).x - x) * sign
    const short = votes < 9 || span < 24 || span > votes * 6.5
    if (lead < delta * 0.9 || lead > delta * 3.65) continue
    if (short && (y < 370 || size < 14 || dirt < 6 || line.n < 44)) continue
    if (!points.some((p) => (p.x - x) * sign > 3 * delta && Math.abs(offset(p)) < 3)) continue
    const gap = short
      ? traceTip(pixels, a, b, x, sign, delta, size)
      : lane.reduce((s, p) => s + offset(p), 0) / lane.length
    if (!gap) continue
    if (fit) return
    fit = { x: x + sign * size * 0.1, y: y - sign * size * 0.27, gap: gap * sign }
  }
  return fit ?? clipped
}
export function firstPixel([x, y, u, v, , r, w]) {
  const k = (2 * 19.4) / 18.45,
    t = (k * (3.85 * w - v - r)) / (3.85 * w - k * v)
  return [x + t * u, y + t * v]
}

// On a distant shot the two chalk lines can be just ten pixels apart.
// Measure the spacing along the second stripe. Its tip fades on bright
// dirt and cannot reliably locate the bag. Instead require a single
// short white patch on the infield side with dirt and chalk beyond it.
function thinLane(pixels, points, line) {
  const { a, b, n } = line
  if (a > -0.22 || a < -0.56 || n < 44) return
  const scan = points.map(({ x, y }) => ({ x, d: y - a * x - b })).filter((p) => p.d > 8 && p.d < 22)
  const median = (xs) => xs.sort((a, b) => a - b)[xs.length >> 1]
  if (scan.length < 23) return
  const rough = median(scan.map((p) => p.d)),
    hits = scan.filter((q) => Math.abs(q.d - rough) <= 2.1)
  if (hits.length < 21 || hits.length > 1.15 * n) return
  const span = hits.at(-1).x - hits[0].x
  if (span < 95 || span > hits.length * 10) return
  const end = hits.at(-3).x
  const gap = median(hits.filter((q) => q.x >= end - 135).map((q) => q.d))
  if (!gap || gap < 10 || gap > 20) return
  const regions = []

  for (let x = Math.max(25, Math.round(end - 5 * gap)); x <= Math.min(width - 25, end + 10 * gap); x++) {
    const y = Math.round(a * x + b)
    if (y < 100 || y > 441) continue
    let area = 0,
      dy = 0
    for (let k = 3; k <= Math.min(18, gap * 1.1); k++) {
      const j = 4 * (width * (y - k) + x)
      if (
        pixels[j] >= 151 &&
        pixels[j + 1] >= 148 &&
        pixels[j + 2] >= 133 &&
        pixels[j] - pixels[j + 2] < 62
      ) {
        area++
        dy += k
      }
    }
    if (area < 3) continue
    if (!regions.length || x - regions.at(-1).right > Math.min(gap * 0.48, 7))
      regions.push({ left: x, right: x, area: 0, dy: 0, count: 0 })
    const r = regions.at(-1)
    r.area += area
    r.dy += dy
    r.right = x
    r.count++
  }
  const good = []
  for (const { left, right, area, dy, count } of regions) {
    const size = right - left + 1
    if (
      size < 0.56 * gap ||
      size > gap * 2.1 ||
      count < size * 0.52 ||
      area < gap * 2.2 ||
      area > size * gap * 0.69
    )
      continue
    const x = 0.5 * (left + right)
    const y = a * x + b
    let dirt = 0
    for (let r of [-2, -1, 1, 2]) {
      const u = Math.round(x + gap * r)
      if (u < 0 || u >= width) continue
      const v = Math.round(a * u + b - gap * 0.82)
      if (surface(pixels, 4 * (v * width + u)) === 2) dirt++
    }
    const forward = points.filter((q) => Math.abs(q.y - a * q.x - b) < 2.5 && q.x > x + gap * 2.4)
    if (dirt < 2 || forward.length < 12) continue
    good.push({ x, y: y - dy / area, gap })
  }
  if (good.length === 1) return good[0]
}

// A camera tight on first base can show the running lane but no mound.
// Locate the short, parallel chalk segment outside the longer foul line.
// Its end and signed offset anchor first base and the direction to home.
export function fitLane(pixels, following = false, prior) {
  return laneMeasurement(pixels, following, prior)?.fit
}
function laneMeasurement(pixels, following, prior) {
  const points = chalk(pixels)
  const line = foulLines(pixels, points)[0]
  const valid = (l) => l && l.n >= 44 && Math.abs(l.a) >= 0.2 && Math.abs(l.a) <= 0.93
  const regular = valid(line) && longLane(points, line, false)
  if (regular && regular[6] > 330) return { fit: regular }
  const low = chalk(pixels, true)
  const baseline = foulLines(pixels, low)[0]
  if (valid(baseline)) {
    const small = thinLane(pixels, low, baseline)
    if (small) {
      const fit = laneAxes(baseline.a, small.gap, small.x, small.y)
      if (fit) return { fit, small }
    }
  }
  if (regular) return { fit: regular }
  if (valid(baseline)) {
    const bag = bagAndLane(pixels, low, baseline, prior)
    if (bag) return { fit: laneAxes(baseline.a, bag.gap, bag.x, bag.y) }
  }
  if (following && valid(line)) return { fit: longLane(points, line, true) }
}
function longLane(points, line, following) {
  const { a, b } = line
  const bins = new Uint16Array(201)
  for (const p of points) {
    const d = Math.round(p.y - a * p.x - b)
    if (Math.abs(d) < 10 || Math.abs(d) > 96) continue
    for (let i = d - 3; i <= d + 3; i++) bins[i + 100]++
  }
  const n = Math.max(...bins)
  if (n < (following ? 17 : 31) || n > line.n * 0.9) return
  const gap = bins.indexOf(n) - 100
  const support = points.filter((p) => Math.abs(p.y - a * p.x - b - gap) <= 3.5)
  const left = support[0].x,
    right = support.at(-1).x
  const span = right - left
  if (span > n * 8 || span > Math.abs(gap) * 23 || span < Math.abs(gap) * (following ? 1.5 : 4)) return
  const end = gap < 0 ? left : right
  if (
    end < 55 ||
    end > 905 ||
    !points.some((p) => Math.abs(p.y - p.x * a - b) < 2.5 && (p.x - end) * Math.sign(gap) > 70)
  )
    return
  const x = end + gap / (a + 0.13 / a)
  return laneAxes(a, gap, x, x * a + b)
}
function laneAxes(a, gap, x, y) {
  // Estimate the transverse axis for a raised camera with little roll.
  // Fit the same home/bisector representation used by the wide view.
  const transverse = -0.13 / a
  const vx = (18 * gap) / (a - transverse),
    vy = transverse * vx
  const ux = (0.36 * vx) / a,
    uy = a * ux
  const w = 0.42 * Math.hypot(ux, vx)
  if (y < 70 || y > 472 || w < 80 || w > 1100) return
  // Same perspective correction as fieldPoint in park-scene. The two
  // mound components each span half the home-to-mound distance.
  const k = 19.4 / (18.45 / 2),
    depth = 3.85 * w
  const ratio = (k * (depth - uy - vy)) / (depth - k * uy)
  if (ratio < 1 || ratio > 3.1) return
  return [x - ratio * ux, y - ratio * uy, ux, uy, vx, vy, w].map(Math.round)
}

export class DiamondTracker {
  constructor() {
    this.reset()
  }
  reset() {
    this.fit = null
    this.lane = false
    this.lastSmall = null
    this.small = false
    this.frame = null
    this.lastFit = this.checked = -Infinity
    this.history = new Map()
  }
  update(f, pixels) {
    const { ms } = f
    if (this.frame === ms) return this.fit
    if (f.cut) this.reset()
    this.frame = ms
    if (this.fit) {
      if (ms - this.lastFit > (this.lane ? 450 : 1500)) this.fit = null
      else this.fit = [this.fit[0] + f.dx, this.fit[1] + f.dy, ...this.fit.slice(2)]
    }
    if (
      ms - this.checked >= (this.lane || (f.grass + f.clay > 0.72 && f.clay > 0.15) ? 28 : 100) &&
      f.grass > 0.14 &&
      f.clay > 0.03
    ) {
      this.checked = ms
      const oval = moundOval(pixels)
      if (oval) {
        const next = fitDiamond(oval, foulLines(pixels))
        if (next) {
          this.lastFit = ms
          this.lane = false
          this.small = false
          this.lastSmall = null
          this.fit = next
        } else if (this.fit && !this.lane) {
          // During zoom one foul line may leave the frame. Stay attached
          // to the same oval for a short time, then release the estimate.
          const [x, y, u, v, r, s, w] = this.fit
          const delta = Math.hypot(oval.x - x - u - r, oval.y - y - v - s)
          if (delta < w * 0.48 && Math.abs(oval.w - w) < 0.28 * w) {
            const k = 1 + 0.58 * (oval.w / w - 1)
            this.fit = [oval.x - (u + r) * k, oval.y - (v + s) * k, u * k, v * k, r * k, s * k, w * k].map(
              Math.round
            )
            this.lastFit = ms
          }
        }
      } else if ((!this.fit || this.lane) && f.clay > 0.085) {
        const found = laneMeasurement(pixels, !!this.fit, this.lane ? this.fit : null)
        let lane = found?.fit
        // Suppress isolated white patches. During a brief occlusion,
        // carry the ordinary pan correction, without letting the end of
        // a partial stripe replace the measured centre.
        if (found?.small) {
          const prior = this.lastSmall
          const { x, y, gap } = found.small
          if (
            !prior ||
            ms - prior.ms > 210 ||
            Math.abs(gap - prior.gap) > 3 ||
            Math.hypot(x - prior.x, y - prior.y) > Math.max(35, gap * 3.8)
          )
            lane = null
          this.lastSmall = { ms, x, y, gap }
        } else if (this.small && ms - this.lastFit <= 185) lane = null
        if (lane && (!this.fit || Math.abs(lane[6] / this.fit[6] - 1) < 0.55)) {
          this.lastFit = ms
          this.lane = true
          this.small = !!found?.small
          this.fit = lane
        }
      }
    }
    if (this.fit) this.history.set(ms, this.fit)
    for (const time of this.history.keys()) {
      if (ms - time < 2850 && this.history.size <= 180) break
      this.history.delete(time)
    }
    return this.fit
  }
  attach(points) {
    for (const p of points) {
      const fit = this.history.get(p.ms)
      if (fit && !p.diamond) p.diamond = fit
    }
  }
}

// From directly behind home the strip of dirt to the plate sometimes
// joins the mound. In that view a connected-component oval is lost.
// Look for a horizontal widening between two visible grass patches,
// constrained by both foul lines, then check the usual diamond geometry.
export function backstopFit(pixels, lines = foulLines(pixels), support = 28, maxHome = 0.69) {
  for (const left of lines) {
    if (left.a < 0.15 || left.a > 0.53 || left.n < support) continue
    for (const right of lines) {
      if (right.a > -0.15 || right.a < -0.53 || right.n < support || Math.abs(left.a + right.a) > 0.14)
        continue
      const home = (right.b - left.b) / (left.a - right.a),
        yHome = left.a * home + left.b
      if (home < 0.31 * width || home > maxHome * width || yHome < 0.52 * height || yHome > 0.91 * height)
        continue
      const x = Math.round(home),
        start = Math.round(yHome - 172),
        end = Math.round(yHome - 50)
      const edges = []
      for (let y = start; y <= end; y += 2) {
        const base = y * width
        const extent = (dir) => {
          let last = 0,
            count = 0
          for (let k = 0; k <= 131 && k - last <= 12; k += 2) {
            if (surface(pixels, 4 * (base + x + k * dir)) === 2) {
              last = k
              count++
            }
          }
          return count * 2 >= last * 0.55 ? last : 0
        }
        const a = extent(-1),
          b = extent(1)
        if (Math.min(a, b) < 23 || Math.max(a, b) > 108 || Math.abs(a - b) > 36) continue
        const w = a + b
        if ((yHome - y) / w < 0.48 || (yHome - y) / w > 1.54) continue
        edges.push({ x: x + (b - a) / 2, y, w })
      }
      const top = edges.sort((a, b) => b.w - a.w)[0]
      if (!top || top.w < 64) continue
      const near = edges.filter((r) => r.w > 0.78 * top.w && Math.abs(r.y - top.y) < 0.14 * top.w)
      if (near.length < 4) continue
      const mean = (key) => Math.round(near.reduce((s, p) => s + p[key], 0) / near.length)
      const oval = { x: mean('x'), y: mean('y'), w: top.w, h: Math.round(top.w * (left.a - right.a) * 0.5) }
      const patches = []
      for (const d of [-1, 1]) {
        for (const ratio of [-0.17, 0.18]) {
          let count = 0
          for (let k = 0; k < 15; k++) {
            const u = oval.x + Math.round(d * (0.32 + 0.021 * k) * oval.w)
            const v = oval.y + Math.round(ratio * oval.w)
            if (surface(pixels, 4 * (v * width + u)) === 1) count++
          }
          patches.push(count)
        }
      }
      // Shadows and the broadcast net can dim part of the grass. Require
      // a green surround overall, with at least some on all four sides.
      if (
        Math.min(...patches) >= 2 &&
        patches.reduce((a, b) => a + b, 0) >= 38 &&
        fitDiamond(oval, [left, right])
      )
        return { home: Math.round(home), yHome: Math.round(yHome), ...oval }
    }
  }
}
export function lowerLines(pixels) {
  return foulLines(pixels, chalk(pixels, true))
}

// Both foul lines must converge below an isolated mound. From the side,
// the longer projected baseline is flatter and points away from home.
export function obliqueMound(pixels) {
  const ovals = moundOvals(pixels, true).filter((o) => o.w >= 80 && o.w <= 155 && o.h <= o.w * 0.31)
  if (!ovals.length) return
  const lines = lowerLines(pixels)
  let match
  for (const flat of lines) {
    if (flat.n < 70 || Math.abs(flat.a) < 0.04 || Math.abs(flat.a) > 0.14) continue
    for (const steep of lines) {
      if (steep.n < 32 || steep.a * flat.a >= 0 || Math.abs(steep.a) < 0.28 || Math.abs(steep.a) > 0.58)
        continue
      for (const oval of ovals) {
        const axes = fitDiamond(oval, [flat, steep])
        if (!axes) continue
        const [home, y, , , , , w] = axes
        const offset = (oval.x - home) * Math.sign(steep.a)
        if (
          home < 100 ||
          home > width - 100 ||
          y < 0.53 * height ||
          y > 0.84 * height ||
          offset < w ||
          offset > 2.2 * w ||
          y - oval.y < 0.42 * w ||
          y - oval.y > 0.9 * w
        )
          continue
        if (match && match.oval !== oval) return
        match ??= { oval, axes }
      }
    }
  }
  return match
}

// A moving leg can split the connected component. Keep a recently
// calibrated view only while both clay shoulders and grass remain visible.
export function moundSurface(pixels, { x, y, w, h }) {
  const row = y + Math.round(h / 2 - w * 0.09)
  for (const side of [-1, 1]) {
    let clay = 0,
      grass = 0
    for (let k = 0; k < 12; k++) {
      const col = x + Math.round(side * (0.18 + k * 0.018) * w)
      const i = (row * width + col) * 4
      if (surface(pixels, i) === 2) clay++
      if (surface(pixels, i + Math.round(w * 0.18) * width * 4) === 1) grass++
    }
    if (clay < 6 || grass < 8) return false
  }
  return true
}
