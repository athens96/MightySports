// Display-only local linear fit. Ground-plane noise is strongly amplified by
// perspective. Never use its filtered coordinates as a fresh image observation.
import { connected, dist, located, one } from './court-math.mjs'

function line(rows, x, y, width, limit = Infinity, initial = null) {
  let sw = 0,
    st = 0,
    stt = 0,
    sx = 0,
    sy = 0,
    sxt = 0,
    syt = 0
  for (const { dt, p, trust } of rows) {
    const u = p[x],
      v = p[y]
    let w = trust * Math.exp(-0.5 * (dt / width) ** 2)
    if (initial) {
      const du = u - initial[0] - initial[2] * dt,
        dv = v - initial[1] - initial[3] * dt
      w /= (1 + (du * du + dv * dv) / 0.16) ** 1.5
    }
    sw += w
    st += w * dt
    stt += w * dt * dt
    sx += w * u
    sy += w * v
    sxt += w * u * dt
    syt += w * v * dt
  }
  const scale = sw * stt - st * st
  if (!(scale > 1e-10)) return null
  const dx = (sw * sxt - st * sx) / scale,
    dy = (sw * syt - st * sy) / scale
  const factor = Math.min(1, limit / Math.max(1e-8, Math.hypot(dx, dy)))
  return [(sx - factor * dx * st) / sw, (sy - factor * dy * st) / sw, dx * factor, dy * factor]
}

function trusted(p) {
  return (
    Number.isFinite(p?.u) &&
    Number.isFinite(p?.v) &&
    p.h > 0 &&
    p.w > 0 &&
    !p.corrected &&
    !p.estimated &&
    !p.unstable
  )
}
function pair(a, b, dt, pan) {
  if (!(dt > 0 && dt < 0.21) || !trusted(b) || located(a) !== located(b)) return false
  if (Math.max(a.h, b.h) > Math.min(a.h, b.h) * 1.65) return false
  if (Math.hypot(a.u - b.u, (a.v - b.v) * 0.5625) > 0.031 + (pan ? 4.35 : 1.9) * dt) return false
  return !located(a) || dist(a, b) < 1.94 + dt * 11
}

// Centre the window on the observation, independently of monitor refresh
// rate and the direction of a seek. No averaging across an edit or camera cut.
export function steadyPlayers(samples, sport, connected) {
  const tennis = sport === 'tennis'
  const memo = new Map()
  return (k, p, coasting = false) => {
    if (!trusted(p)) return p
    if (memo.has(p)) return memo.get(p)
    const time = samples[k].t
    const rows = []
    let known = p.side
    function add(dt, q) {
      const edge = q.u <= q.w * 0.51 || q.u >= 1 - q.w * 0.51
      rows.push({ dt, p: q, trust: (edge ? 0.35 : 1) * (0.4 + 0.6 * (q.q ?? 1)) })
    }
    add(0, p)
    for (const step of [-1, 1]) {
      let last = p,
        when = time
      for (let j = k + step; j >= 0 && j < samples.length; j += step) {
        const row = samples[j]
        if (
          Math.abs(row.t - time) > 0.245 ||
          !(step > 0 ? connected(samples[j - 1], row) : connected(row, samples[j + 1]))
        )
          break
        const q = one(row, p.id)
        if (!q) continue
        if (known !== '?' && q.side !== '?' && q.side !== known) break
        if (!pair(last, q, (row.t - when) * step, tennis)) break
        if (known === '?') known = q.side
        add(row.t - time, q)
        last = q
        when = row.t
      }
    }
    // Two sightings cannot establish a robust trend. Only correct an
    // isolated pair when the upper box stays put as the feet move.
    if (!coasting && sport === 'basketball' && rows.length === 2 && located(p) && p.side !== '?') {
      const { dt, p: q } = rows[1]
      const step = Math.sign(dt)
      const j = k + step
      // Check both ends even if a third sighting falls outside the
      // current window but inside the other endpoint's fit.
      function isolated(i, direction) {
        for (let n = i + direction; samples[n]; n += direction) {
          const left = Math.min(n, n - direction)
          if (Math.abs(samples[n].t - samples[i].t) >= 0.21 || !connected(samples[left], samples[left + 1])) break
          if (one(samples[n], p.id)) return false
        }
        return true
      }
      const distance = dist(p, q)
      const excess = distance - 9.6 * Math.abs(dt)
      if (
        one(samples[j], p.id) === q &&
        isolated(k, -step) &&
        isolated(j, step) &&
        p.side === q.side &&
        Math.max(p.h, q.h) <= 1.2 * Math.min(p.h, q.h) &&
        Math.min(p.q, q.q) >= 0.5 &&
        Math.abs(p.u - q.u) < Math.min(p.w, q.w) / 2 &&
        Math.abs(p.v - p.h - (q.v - q.h)) < 0.075 * Math.min(p.h, q.h) &&
        distance > 0.55 + 11 * Math.abs(dt) &&
        excess <= 2 * 0.55
      ) {
        // Split the residual equally, within the normal position
        // tolerance per endpoint. Leave both video boxes untouched.
        const f = excess / (2 * distance)
        return { ...p, x: p.x + f * (q.x - p.x), y: p.y + f * (q.y - p.y) }
      }
    }
    if (rows.length < 3) return p
    const copy = { ...p }
    if (located(p)) {
      const width = tennis ? 0.106 : 0.087
      const rough = line(rows, 'x', 'y', width, 9.6)
      const smoothed = rough && line(rows, 'x', 'y', width, 9.6, rough)
      if (smoothed) {
        copy.x = smoothed[0]
        copy.y = smoothed[1]
      }
    }
    const screen = line(rows, 'u', 'v', 0.055)
    const box = line(rows, 'w', 'h', 0.084)
    if (screen) {
      const u = screen[0] - p.u,
        v = screen[1] - p.v
      const weight = Math.min(1, (0.075 * p.h) / Math.max(0.00001, Math.hypot(u / 0.5625, v)))
      copy.u = p.u + u * weight
      copy.v = p.v + v * weight
    }
    if (box) {
      copy.w = Math.max(0.76 * p.w, Math.min(1.32 * p.w, box[0]))
      copy.h = Math.max(0.88 * p.h, Math.min(1.16 * p.h, box[1]))
    }
    for (const k of ['x', 'y', 'u', 'v', 'w', 'h']) if (Math.abs(copy[k] - p[k]) < 1e-10) copy[k] = p[k]
    memo.set(p, copy)
    return copy
  }
}

// A camera panning over a tennis court repeatedly loses a player at
// one edge. For recorded play only, connect two verified sightings with
// a hollow court marker. No image box, actor event or ball is inferred.
export function panPositions(samples, index, t, steady, limit) {
  const current = samples[index]
  const step = (a, b) => connected(a, b) && b.t - a.t <= 0.235 && a.align >= 0.15 && b.align >= 0.15
  const seen = new Set(current.players.map((p) => p.id))
  const result = []
  for (let j = index - 1; j >= 0; j--) {
    const row = samples[j]
    if (t - row.t > 2.25 || !step(row, samples[j + 1])) break
    for (const p of row.players) {
      if (seen.has(p.id)) continue
      seen.add(p.id)
      if (p.side === '?' || !trusted(p) || !located(p) || !(p.q >= 0.25)) continue
      const left = p.u < 0.11
      if (!left && p.u < 0.89) continue
      const player = bridge(j, p, left)
      if (player) result.push(player)
    }
  }
  return result

  function bridge(first, p, left) {
    const a = samples[first]
    const other = new Set()
    const inside = (q) =>
      q &&
      q.side === p.side &&
      trusted(q) &&
      located(q) &&
      q.q >= 0.25 &&
      (p.side === 'A' ? q.x < 11.885 : q.x > 11.885)
    if (!inside(p)) return
    // A clipped border box alone cannot establish either endpoint.
    function support(j, direction, edge) {
      for (let k = j + direction; k >= 0 && k < samples.length; k += direction) {
        const row = samples[k]
        if (
          Math.abs(row.t - samples[j].t) > 0.22 ||
          !(direction < 0 ? step(row, samples[k + 1]) : step(samples[k - 1], row))
        )
          break
        const q = one(row, p.id)
        if (!q) continue
        return (
          inside(q) &&
          dist(q, edge) < 0.8 + 10 * Math.abs(row.t - samples[j].t) &&
          (left ? q.u >= edge.u - 0.02 : q.u <= edge.u + 0.02)
        )
      }
      return false
    }
    if (!support(first, -1, p)) return
    for (let j = first + 1; j < samples.length; j++) {
      const b = samples[j],
        dt = b.t - a.t
      if (dt > 2.25 || !step(samples[j - 1], b)) return
      const q = one(b, p.id)
      if (!q) {
        for (const r of b.players) if (r.side === p.side || r.side === '?') other.add(r.id)
        if (other.size >= limit) return
        continue
      }
      if (j <= index || dt <= 0.34 || !inside(q) || !(left ? q.u < 0.11 : q.u > 0.89) || !support(j, 1, q)) return
      const start = steady(first, p),
        end = steady(j, q)
      if (dist(start, end) > Math.min(5.8, 0.48 + 5 * dt)) return
      const f = (t - a.t) / dt
      if (!(f > 0 && f < 1)) return
      return {
        id: p.id,
        side: p.side,
        x: start.x + f * (end.x - start.x),
        y: start.y + f * (end.y - start.y),
        outside: true,
        estimated: true,
        opacity: 0.86 - 0.21 * Math.sin(Math.PI * f)
      }
    }
  }
}
