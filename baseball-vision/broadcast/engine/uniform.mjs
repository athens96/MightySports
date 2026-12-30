import { width, height } from './field.mjs'

// Compare the two uniforms in one play or on return to the next batter. Take samples inside the
// shoulder/hip polygon, away from background and trouser edges. No RGB data is
// serialized, even for linked observations.
const median = (a) => {
  if (!a.length) return
  a.sort((x, y) => x - y)
  return a[a.length >> 1]
}
function extract(pixels, q, w, h) {
  if (!q || q.length !== 24 || [0, 1, 2, 3, 12, 13, 14, 15].some((j) => q[j] < 0)) return
  const x = (q[0] + q[2]) * 0.5,
    y = (q[1] + q[3]) * 0.5
  const dx = (q[12] + q[14]) * 0.5 - x,
    dy = (q[13] + q[15]) * 0.5 - y
  const len = Math.hypot(dx, dy)
  if (len < 9 || len > 150) return
  const ch = [[], [], []]
  for (let i = 1; i <= 8; i++)
    for (let j = -3; j <= 3; j++) {
      const xx = Math.round(x + i * 0.095 * dx + j * dy * 0.065)
      const yy = Math.round(y + i * 0.095 * dy - j * dx * 0.065)
      if (xx < 0 || xx >= w || yy < 0 || yy >= h) continue
      const k = (yy * w + xx) * 4
      ch.forEach((v, c) => v.push(pixels[k + c]))
    }
  if (ch[0].length < 30) return
  return { v: ch.map(median) }
}
function tint([r, g, b]) {
  const lum = (r + g * 2 + b) / 4
  return { lum, x: (r - g) / (lum + 45), y: (b - g) / (lum + 45) }
}
function center(list) {
  if (list.length < 3) return
  const color = tint([0, 1, 2].map((i) => median(list.map((s) => s.v[i]))))
  const quality = list.filter((a) => {
    const t = tint(a.v)
    return Math.hypot(t.x - color.x, t.y - color.y) < 0.23 && Math.abs(t.lum - color.lum) < 42
  }).length
  if (quality / list.length < 0.5 || quality < 3 || color.lum < 29) return
  return color
}
function compare(plate) {
  const a = center(plate.filter((s) => s.role === 'batter')),
    b = center(plate.filter((s) => s.role === 'pitcher'))
  if (!a || !b) return
  const gap = Math.hypot(a.x - b.x, a.y - b.y)
  if (gap < 0.3) return
  // The crowd, skin and trousers dilute chroma as subjects shrink on
  // the field camera. Preserve the hue of the more saturated reference.
  const max = Math.max(Math.hypot(a.x, a.y), Math.hypot(b.x, b.y))
  for (const t of [a, b]) {
    const scale = Math.hypot(t.x, t.y) < max * 0.42 ? 0.34 : 0.595
    t.x *= scale
    t.y *= scale
  }
  const d = Math.hypot(a.x - b.x, a.y - b.y)
  if (d < 0.245) return
  return { a, b, gap: d }
}
function pick({ a, b, gap }, v) {
  const c = tint(v)
  if (c.lum < 21 || c.lum < 0.45 * Math.min(a.lum, b.lum)) return 0
  const distance = (ref) => Math.hypot(c.x - ref.x, c.y - ref.y, 0.22 * Math.log(c.lum / ref.lum))
  const d = distance(a),
    e = distance(b)
  const diff = Math.abs(d - e)
  // A light number or a specular highlight can brighten a dark shirt.
  // With one near-neutral team, check the absolute colour difference
  // along the dark team's hue before rejecting the lightened patch.
  const [ink, neutral] = Math.hypot(a.x, a.y) > Math.hypot(b.x, b.y) ? [a, b] : [b, a]
  const norm = Math.hypot(ink.x, ink.y)
  if (Math.hypot(neutral.x, neutral.y) < norm * 0.24 && ink.lum + 55 < neutral.lum) {
    const along = (c.x * ink.x + c.y * ink.y) / norm
    const offset = Math.abs(c.x * ink.y - c.y * ink.x) / norm
    const bias = (along * (c.lum + 45)) / (norm * (ink.lum + 45))
    if (
      offset < 0.13 &&
      along > norm * 0.42 &&
      bias > 0.71 &&
      c.lum < neutral.lum * 1.1 &&
      c.lum > 0.62 * ink.lum
    )
      return a === ink ? 1 : -1
  }
  if (diff < gap * 0.12 || Math.min(d, e) > Math.min(0.65, gap * 1.6)) return 0
  const winner = d < e ? a : b
  if (c.lum < winner.lum * 0.48 || c.lum > winner.lum * 2.5) return 0
  return d < e ? 1 : -1
}
function matching(swatches, samples) {
  if (!swatches) return
  let current
  const spans = []
  for (const { ms, v } of samples) {
    const vote = pick(swatches, v)
    if (!vote) continue
    if (!current || vote !== current.vote || ms - current.last > 210) {
      current = { vote, first: ms, last: ms, hits: 0 }
      spans.push(current)
    }
    current.last = ms
    current.hits++
  }
  const valid = spans.filter((r) => r.hits >= 4 && r.last - r.first >= 150)
  if (!valid.length || valid.some((r) => r.vote !== valid[0].vote)) return
  const hits = valid.reduce((s, t) => s + t.hits, 0)
  if (hits < samples.length * 0.4) return
  return {
    role: valid[0].vote === 1 ? 'attack' : 'defense',
    hits,
    spans: valid.map(({ first, last, hits }) => ({ first, last, hits }))
  }
}
export class UniformTracker {
  constructor() {
    this.cut(false)
  }
  cut(keepReference) {
    this.patches = new WeakMap()
    if (!keepReference) this.reference = this.walk = null
  }
  note(pixels, joints) {
    if (!pixels || !joints) return
    const v = extract(pixels, joints, width, height)
    if (v) this.patches.set(joints, v)
  }
  samples(path, role) {
    const result = []
    for (const p of path ?? []) {
      const rgb = this.patches.get(p.joints)
      if (rgb) result.push({ ms: p.ms, role, v: rgb.v })
    }
    return result
  }
  rememberWalk(e) {
    this.walk = { id: e.id, end: e.endMs, samples: this.samples(e.player) }
  }
  learn(e) {
    const patches = [...this.samples(e.player, 'pitcher'), ...this.samples(e.platePlayers?.batter, 'batter')]
    const swatches = compare(patches.filter((p) => p.ms >= e.ms - 1600 && p.ms <= e.ms + 450))
    this.reference = swatches ? { id: e.id, ms: e.ms, swatches } : null
    // Compare independently sampled shirt colors, never pixel tracks,
    // across a shot change. Only the later pitch may expose this evidence.
    delete e.walkMatch
    const walk = this.walk
    if (!walk || e.ms <= walk.end) return
    if (e.ms - walk.end > 22500 || (walk.pitch && walk.pitch !== e.id)) {
      this.walk = null
      return
    }
    walk.pitch = e.id
    const match = matching(swatches, walk.samples)
    if (match) e.walkMatch = { id: walk.id, ...match }
  }
  update(e) {
    delete e.uniform
    const ref = this.reference
    if (!ref || ref.id !== e.related || e.ms < ref.ms || e.ms - ref.ms > 9500) return
    const tag = matching(ref.swatches, this.samples(e.player))
    if (!tag || (tag.role === 'defense' && e.signals.includes('batterRun'))) return
    e.uniform = tag
  }
}
