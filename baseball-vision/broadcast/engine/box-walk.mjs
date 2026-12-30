import { boxLayout } from '../public/box-path.mjs'

// Compare the current batter's sampled top with separate blobs around
// shoulder height. In particular the nearest pose after an overlap may be
// the plate umpire. No shirt colour or video pixels leave this detector.
function reference(p, uniforms) {
  const ref = boxLayout(p)
  if (!ref) return
  const swatches = uniforms
    .samples(p.platePlayers.batter)
    .filter((q) => q.ms >= p.ms - 1300 && q.ms <= p.ms + 240)
  if (swatches.length < 4) return
  const c = [0, 1, 2].map((k) => swatches.map((q) => q.v[k]).sort((a, b) => a - b)[swatches.length >> 1])
  const u = c[0] - c[1],
    v = c[2] - c[1],
    w = Math.hypot(u, v)
  if (w < 15 || w < 0.13 * c[1]) return
  const consistent = swatches.filter(
    ({ v: [r, g, b] }) => Math.hypot(r - g - u, b - g - v) < 0.68 * w && Math.abs(g - c[1]) < 45
  )
  if (consistent.length < 4 || consistent.length < 0.55 * swatches.length) return
  return { ...ref, c }
}

function locate(pix, ref) {
  const { x0, y0, h, sign, c } = ref
  const mask = new Uint16Array(960)
  const yy = new Int32Array(960)
  const start = Math.max(0, Math.floor(Math.min(x0 - sign * 3 * h, x0 + sign * 0.55 * h)))
  const end = Math.min(959, Math.ceil(Math.max(x0 - sign * 3 * h, x0 + sign * 0.55 * h)))
  const [r, g, b] = c
  const u = r - g,
    v = b - g,
    l = 0.25 * (r + 2 * g + b)
  const w = Math.hypot(u, v)
  for (let y = Math.max(0, Math.floor(y0 - 0.43 * h)); y < Math.min(540, Math.ceil(y0 + 0.29 * h)); y++) {
    for (let x = start; x <= end; x++) {
      const i = (y * 960 + x) * 4,
        R = pix[i],
        G = pix[i + 1],
        B = pix[i + 2],
        a = R - G,
        t = B - G,
        L = 0.25 * (R + 2 * G + B)
      if (Math.abs(L - l) > Math.max(43, l * 0.34) || L < 7) continue
      const along = (u * a + v * t) / w,
        offset = Math.abs(v * a - u * t) / w
      if (along < w * 0.56 || along > w * 2.6 || offset > 0.61 * along) continue
      mask[x]++
      yy[x] += y
    }
  }
  let bins = [],
    bin
  for (let x = start; x <= end; x++) {
    if (mask[x] < h * 0.068) continue
    if (!bin || x - bin.last > h * 0.052) bins.push((bin = { first: x, last: x, sum: 0, y: 0, m: 0 }))
    bin.last = x
    bin.sum += mask[x] * x
    bin.y += yy[x]
    bin.m += mask[x]
  }
  return bins
    .filter((z) => z.last - z.first > h * 0.083 && z.last - z.first < h * 0.9 && z.m > h * h * 0.016)
    .map((z) => ({ x: Math.round(z.sum / z.m), y: Math.round(z.y / z.m), m: z.m }))
}

export class BoxWalk {
  reset() {
    this.ref = null
    this.ms = 0
    this.id = null
  }
  observe(p, ms, shift, pixels, uniforms) {
    if (p?.id !== this.id || p?.ms !== this.pitchMs) {
      this.reset()
      if (!p || p.kind !== 'pitch' || p.view !== 'plate' || p.hold) return
      this.id = p.id
      this.pitchMs = p.ms
    }
    if (!p || p.kind !== 'pitch' || ms - p.ms > 3330 || ms - p.ms < 430 || ms - this.ms < 78 || !pixels)
      return
    this.ms = ms
    if (!this.ref) {
      if (ms - p.ms > 1290 || p.ball.length < 6) return
      this.ref = reference(p, uniforms)
      this.shift = shift
    }
    const ref = this.ref
    if (!ref || Math.hypot(shift.x - this.shift.x, shift.y - this.shift.y) > ref.h * 0.095) return
    const clusters = locate(pixels, ref)
    if (!clusters.length || clusters.length > 9) return
    return { pitchId: p.id, clusters }
  }
}
