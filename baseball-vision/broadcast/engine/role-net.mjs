// A small attention network over the people in view. It names the pitcher, the
// batter and the catcher, or nobody when no battery is in the picture. Trained
// by scripts/roles; without its file the hand-written layout rules decide.
const people = 16,
  heads = 4
// The file is a JSON list of names and shapes, then all numbers as float32.
function weights(file) {
  // A copy, because a Buffer may sit anywhere inside a shared pool.
  const bytes = new Uint8Array(file),
    size = new DataView(bytes.buffer).getUint32(0, true)
  const out = {}
  let at = 4 + size
  for (const [name, s] of JSON.parse(new TextDecoder().decode(bytes.subarray(4, at)))) {
    const n = s.reduce((a, b) => a * b, 1)
    out[name] = { s, d: new Float32Array(bytes.buffer.slice(at, at + n * 4)) }
    at += n * 4
  }
  return out
}
export function roleNet(file) {
  const w = weights(file)
  const dense = (x, n, name) => {
    const { s, d } = w[name + '.weight'],
      b = w[name + '.bias'].d,
      [o, m] = s,
      y = new Float32Array(n * o)
    for (let i = 0; i < n; i++)
      for (let k = 0; k < o; k++) {
        let v = b[k]
        for (let j = 0, a = k * m, c = i * m; j < m; j++) v += d[a + j] * x[c + j]
        y[i * o + k] = v
      }
    return y
  }
  const norm = (x, n, name) => {
    const g = w[name + '.weight'].d,
      b = w[name + '.bias'].d,
      m = g.length,
      y = new Float32Array(x.length)
    for (let i = 0; i < n; i++) {
      let mean = 0,
        sq = 0
      for (let j = 0; j < m; j++) mean += x[i * m + j] / m
      for (let j = 0; j < m; j++) sq += (x[i * m + j] - mean) ** 2 / m
      const r = 1 / Math.sqrt(sq + 1e-5)
      for (let j = 0; j < m; j++) y[i * m + j] = (x[i * m + j] - mean) * r * g[j] + b[j]
    }
    return y
  }
  const relu = (x) => x.map((v) => (v > 0 ? v : 0))
  const add = (x, y) => x.map((v, i) => v + y[i])
  const d = w.none.d.length,
    layers = Object.keys(w).filter((k) => /^L\.\d+\.q\.weight$/.test(k)).length
  // How far apart two people stand, measured with their own size.
  const bias = (seen, n) => {
    const m = seen.length,
      rel = new Float32Array(m * m * 5),
      out = new Float32Array(n * n * heads * layers)
    const clip = (v, k) => Math.max(-k, Math.min(k, v))
    seen.forEach((p, i) =>
      seen.forEach((q, j) => {
        const g = Math.sqrt(Math.max(8, p.h) * Math.max(8, q.h)),
          dx = clip((q.x + q.w / 2 - p.x - p.w / 2) / g, 6) / 3,
          dy = clip((q.y + q.h - p.y - p.h) / g, 3)
        rel.set([dx, Math.abs(dx), dy, Math.abs(dy), Math.log(Math.max(8, q.h) / Math.max(8, p.h))], (i * m + j) * 5)
      })
    )
    const v = dense(relu(dense(rel, m * m, 'r1')), m * m, 'r2'),
      k = heads * layers
    for (let i = 0; i < m; i++)
      for (let j = 0; j < m; j++) out.set(v.subarray((i * m + j) * k, (i * m + j + 1) * k), ((i + 1) * n + j + 1) * k)
    return out
  }
  return (all) => {
    const seen = [...all].sort((a, b) => b.h - a.h).slice(0, people)
    if (!seen.length) return null
    const f = features(seen),
      n = seen.length + 1
    let z = new Float32Array(n * d)
    z.set(w.none.d)
    z.set(relu(dense(f, seen.length, 'inp')), d)
    const near = bias(seen, n)
    for (let l = 0; l < layers; l++) {
      const at = `L.${l}.`,
        q = dense(norm(z, n, at + 'n1'), n, at + 'q'),
        e = d / heads,
        y = new Float32Array(n * d)
      for (let h = 0; h < heads; h++)
        for (let i = 0; i < n; i++) {
          const a = new Float32Array(n)
          let top = -Infinity
          for (let j = 0; j < n; j++) {
            for (let k = 0; k < e; k++) a[j] += q[i * 3 * d + h * e + k] * q[j * 3 * d + d + h * e + k]
            a[j] = a[j] / Math.sqrt(e) + near[(i * n + j) * heads * layers + l * heads + h]
            if (a[j] > top) top = a[j]
          }
          let sum = 0
          for (let j = 0; j < n; j++) sum += a[j] = Math.exp(a[j] - top)
          for (let j = 0; j < n; j++)
            for (let k = 0; k < e; k++) y[i * d + h * e + k] += (a[j] / sum) * q[j * 3 * d + 2 * d + h * e + k]
        }
      z = add(z, dense(y, n, at + 'o'))
      z = add(z, dense(relu(dense(norm(z, n, at + 'n2'), n, at + 'a')), n, at + 'b'))
    }
    const o = dense(norm(z, n, 'n'), n, 'out')
    return ['pitcher', 'batter', 'catcher'].map((_, k) => {
      const v = Array.from({ length: n }, (_, i) => Math.exp(o[i * 3 + k])),
        sum = v.reduce((a, b) => a + b),
        best = v.indexOf(Math.max(...v))
      return { who: seen[best - 1] ?? null, p: v[best] / sum, all: v.map((x) => x / sum), seen }
    })
  }
}
export function features(seen) {
  const top = seen[0].h,
    out = new Float32Array(seen.length * 59)
  seen.forEach((p, i) => {
    const cx = p.x + p.w / 2,
      foot = p.y + p.h,
      at = i * 59
    out.set([cx / 960 - 0.5, foot / 540 - 0.7, p.y / 540 - 0.4, p.h / 540, Math.min(p.w / p.h, 2), Math.log(p.h / top), +(foot > 531), 0], at)
    for (let k = 0; k < 17; k++) {
      const j = p.joints?.[k]
      if (!(j?.c > 0.14)) continue
      out[at + 8 + k] = (j.x - cx) / p.h
      out[at + 25 + k] = (j.y - p.y) / p.h
      out[at + 42 + k] = 1
    }
  })
  return out
}

// One picture can mislead: a runner in the foreground while the pitcher is
// hidden. Average what was said about the same person in this shot.
export class RoleVotes {
  constructor() {
    this.start(null, 0)
  }
  start(shot, ms) {
    this.shot = shot
    this.started = ms
    this.said = new Map()
    this.pitched = this.flat = -Infinity
  }
  vote(got, ms, shot) {
    if (shot !== this.shot) this.start(shot, ms)
    const seen = got[0].seen
    const mean = (id, now) => {
      const old = this.said.get(id),
        keep = old ? Math.exp((old.ms - ms) / 250) * old.n : 0
      // Someone new in the shot starts from "not one of the three".
      const n = keep + 1 + (!old && id !== 'none' && ms - this.started > 300 ? 1 : 0)
      const v = now.map((x, k) => ((old ? old.v[k] * keep : 0) + x) / n)
      this.said.set(id, { v, n, ms })
      return v
    }
    mean(
      'none',
      got.map((g) => g.all[0])
    )
    const said = seen.map((p, i) =>
      mean(
        p.id,
        got.map((g) => g.all[i + 1])
      )
    )
    for (const [id, o] of this.said) if (ms - o.ms > 700) this.said.delete(id)
    return got.map((_, k) => {
      let who = null,
        p = 0
      said.forEach((v, i) => {
        if (v[k] > p) [p, who] = [v[k], seen[i]]
      })
      return { who, p }
    })
  }
}
