import { width } from './field.mjs'
import { lowerLines, fitDiamond, backstopFit } from './diamond.mjs'
import { validThird } from '../public/observations.mjs'

// Measure the two edges of the dirt across the third-base line. Probes
// look beyond the bag along the line, away from the arriving runner.
function turf(p, x, y) {
  const k = (y * width + x) * 4,
    r = p[k],
    g = p[k + 1],
    b = p[k + 2]
  return g > r - 12 && g - b > 20 && g > 42
}
function chalkEdge(p, l, u, dir, range = 280) {
  const v = Math.round(l.a * u + l.b)
  let streak = 0
  for (let j = 4; j < range; j++) {
    const y = v + dir * j
    if (y < 70 || y >= 452) return
    streak = turf(p, u, y) ? streak + 1 : 0
    if (streak === 3) return j - 2
  }
}
function slopeScale(p, l, x, s) {
  const samples = [],
    low = [],
    min = 6 * s
  for (let a = 0; a < 14; a++) {
    const dx = (a * 4 - 70) * s,
      u = Math.round(x + dx)
    if (u < 22 || u > width - 20) continue
    const v = chalkEdge(p, l, u, -1, Math.ceil(75 * s)),
      w = chalkEdge(p, l, u, +1, Math.ceil(33 * s))
    if (v >= min) samples.push(v - dx * (l.a + 0.119))
    if (w >= min) low.push(w)
  }
  const med = (t) => t.sort((a, b) => a - b)[t.length >> 1]
  const up = med(samples),
    dn = med(low)
  return { up, dn, n: samples.length, m: low.length }
}

// A bag forms a short, nearly horizontal ridge on the infield side of
// sloping chalk. Sample the ridge and both margins at the current scale.
function thirdRidge(p, l, prior, span, s) {
  let best
  const light = (x, y) => {
    const k = 4 * (y * width + x)
    return (p[k] + 2 * p[k + 1] + p[k + 2]) / 4
  }
  const band = Math.max(1, Math.round(s * 0.52))
  for (
    let x = Math.max(60, Math.round(prior - span));
    x <= Math.min(900, Math.round(prior + span));
    x += Math.max(1, Math.round(s * 0.28))
  ) {
    const baseline = l.a * x + l.b
    for (let off = Math.round(1.3 * s); off <= Math.round(3.6 * s); off += band) {
      const y = Math.round(baseline - off)
      if (y < 100 || y > 452) continue
      let score = 0,
        n = 0,
        bias = 0
      for (let d = -5; d <= 5; d += 0.5) {
        let u = Math.round(x + s * d),
          v = Math.round(y - d * s * 0.06)
        let value = light(u, v)
        const floor = light(u, v - Math.round(2.1 * s)),
          edge = light(u, v + Math.round(s * 2))
        let delta = value - 0.5 * (floor + edge)
        if (value > 137 && delta > 6) {
          score += Math.min(33, Math.min((value - 137) * 0.7, delta))
          n++
          bias += d
        } else if (value < 109 || delta < -7) score -= 8
      }
      score -= 1.2 * Math.abs(bias) + (Math.abs(x - prior) * 0.9) / s + Math.abs(off / s - 2.4) * 12
      if (n >= 9 && score > 75 && (!best || score > best.score)) best = { x, y, n, score: Math.round(score) }
    }
  }
  return best
}
// Two independent wide fits set the reference. Follow the same bag only
// while both the line and the surrounding field support the camera motion.
export class ThirdZoom {
  start = null
  history = new Map()
  visible = -Infinity
  samples = 0
  dx = 0
  update(p, ms, candidates) {
    const prev = this.prev
    this.start ??= ms
    if (prev && ms - prev.ms > 110) return
    if (ms - this.start > 3250 || (!this.ref && ms - this.start > 360) || (prev && ms - this.visible > 245))
      return
    const lines = candidates ?? lowerLines(p),
      line = lines.find(
        (l) => l.n >= 43 && l.a > 0.19 && l.a < 0.48 && (!prev || Math.abs(l.a - prev.a) < 0.05)
      )
    if (!line) return
    let r,
      s,
      hit,
      hidden = false
    if (!this.ref) {
      const fit = backstopFit(p, lines, 18, 0.81)
      if (!fit || fit.w < 90 || fit.w > 179 || Math.abs(line.a * fit.home + line.b - fit.yHome) > 2) return
      const axes = fitDiamond(
        fit,
        lines.filter((l) => Math.abs(l.a * fit.home + l.b - fit.yHome) < 2)
      )
      if (!axes) return
      const [x, y, u, v, a, d, w] = axes,
        k = (2 * 19.4) / 18.45,
        t = (k * (3.85 * w - v - d)) / (3.85 * w - k * d)
      if (u < 0.98 * w || a > -0.98 * w || x + t * a < 80 || x + t * a > 490) return
      s = w / 125
      hit = thirdRidge(p, line, x + t * a, Math.ceil(0.19 * w), s)
      // A long painted stripe can also win the brightness search. The
      // centre of a bag must sit appreciably on the infield side.
      if (!hit || hit.n < 14 || hit.score < 260 || line.a * hit.x + line.b - hit.y < 1.28 * s) return
      const e = slopeScale(p, line, hit.x, s)
      if (e.n < 9 || e.m < 9 || Math.abs(e.up / w - 0.36) > 0.09 || Math.abs(e.dn / w - 0.16) > 0.05) return
      if (!validThird([...axes, hit.x, hit.y])) return
      r = { ms, x: hit.x, y: hit.y, a: line.a, w, up: e.up, dn: e.dn, axes: [...axes, hit.x, hit.y] }
      const seed = this.seed
      if (
        !seed ||
        ms - seed.ms > 140 ||
        Math.abs(r.x - seed.x) > w * 0.425 ||
        Math.abs(r.w / seed.w - 1) > 0.215 ||
        Math.abs(r.a - seed.a) > 0.045
      ) {
        this.seed = r
        return
      }
      this.ref = seed
      this.history.set(seed.ms, [...seed.axes, seed.x, seed.y, 1000, 0, Math.round(seed.a * 1000)])
      this.dx = (r.x - seed.x) / 0.03 / (ms - seed.ms)
      s = w / seed.w
    } else {
      const { ref } = this
      const step = (ms - prev.ms) * 0.03
      if (step <= 0) return
      let guess = prev.x + this.dx * step
      const scale = prev.s * (ref.w / 125)
      const edges = slopeScale(p, line, guess, scale)
      // A player or graphic can temporarily hide one turf boundary.
      // The opposite boundary must still agree with the preceding scale.
      let sizes = []
      if (edges.n >= 6) sizes.push(edges.up / ref.up)
      if (edges.m >= 5) sizes.push(edges.dn / ref.dn)
      sizes = sizes.filter((v) => v / prev.s > 0.84 && v / prev.s < Math.min(1.75, 1.04 + 0.22 * step))
      if (!sizes.length) return
      s = sizes.reduce((a, b) => a + b) / sizes.length
      const unit = (s * ref.w) / 125
      const tol = Math.min(90, Math.max(15, unit * (4 + 4 * step)))
      hit = thirdRidge(p, line, guess, tol, unit)
      // At sparse sampling rates a weak ridge easily drifts to a shoe
      // or the white line itself. Do not carry those observations forward.
      if (step > 2.6 && hit && hit.n < 12) hit = null
      if (
        !hit ||
        hit.n < 10 ||
        (hit.n === 10 && Math.abs(hit.x - guess) > unit * 4.65) ||
        (hit.score < 160 && (hit.n < 13 || hit.score < 80 || Math.abs(hit.x - guess) > unit * 5.8))
      ) {
        if (ms - this.visible > 145) return
        guess -= this.dx * Math.max(0, step - 1) * 0.34
        hidden = true
        hit = { x: Math.round(guess), y: Math.round(line.a * guess + line.b - 2.35 * unit) }
      }
      if (hit.x < 54 || hit.x > 920 || hit.y < 100 || hit.y > 452) return
      const dx = (hit.x - prev.x) / step
      this.dx = this.dx * 0.31 + 0.69 * dx
      if (hidden) this.dx *= 0.58
      r = { ms, x: hit.x, y: hit.y, a: line.a }
    }
    if (s < 0.735 || s > 9.4) return
    if (!hidden) {
      this.visible = ms
      this.samples++
    }
    this.prev = { ...r, s }
    // The last component is the slope in thousandths. This is different
    // from a high camera calibrated with the mound-to-second distance.
    const vec = [...this.ref.axes, r.x, r.y, Math.round(s * 1000), Number(hidden), Math.round(line.a * 1000)]
    this.history.set(ms, vec)
    if (s > 1.27 && this.samples >= 4) this.enlarged = true
    if (this.enlarged) return vec
  }
}
