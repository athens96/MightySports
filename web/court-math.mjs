export const located = (p) => Number.isFinite(p?.x) && Number.isFinite(p?.y)
export const points = (frame) => frame.players.filter(located)
export const one = (f, id) => f?.players.find((p) => p.id === id)
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
export const spot = (p) => ({ x: p.x, y: p.y })
export const other = (side) => (side === 'A' ? 'B' : side === 'B' ? 'A' : '?')
export const team = (players, side) => players.filter((p) => p.side === side && located(p))
export const meter = (x) => (Number.isFinite(x) ? x.toFixed(1) + 'm' : '–')
export const seconds = (x) => (Number.isFinite(x) ? x.toFixed(2) + '초' : '–')
export const fraction = (a, b) => (b > 0 ? a / b : null)
export const percent = (x) => (Number.isFinite(x) ? Math.round(100 * x) + '%' : '–')
export const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null)
export const clamp = (x, low, high) => Math.min(high, Math.max(low, x))
export const connected = (a, b) =>
  a &&
  b &&
  a.status === 'play' &&
  b.status === 'play' &&
  b.scene === a.scene &&
  b.t > a.t &&
  b.t - a.t <= 0.55 &&
  a.attack === b.attack
export const extent = (rows, k) =>
  rows.length ? Math.max(...rows.map((q) => q[k])) - Math.min(...rows.map((q) => q[k])) : null
export function nearest(point, items, except) {
  let who = null,
    d = Infinity
  for (const p of items)
    if (p.id !== except) {
      const m = dist(p, point)
      if (m < d) {
        d = m
        who = p
      }
    }
  return who ? { ...who, distance: d } : null
}
export function corridor(a, b, defenders) {
  let lane = null
  const x = b.x - a.x,
    y = b.y - a.y,
    len = x * x + y * y
  if (len < 0.01) return null
  for (const p of defenders) {
    const along = ((p.x - a.x) * x + (p.y - a.y) * y) / len
    if (along < 0.12 || along > 0.91) continue
    const shadow = { x: a.x + along * x, y: a.y + along * y }
    const distance = dist(p, shadow)
    if (!lane || distance < lane.distance) lane = { ...p, distance, along, shadow }
  }
  return lane
}

export function clearance(p, defenders) {
  const n = nearest(p, defenders)
  return n ? n.distance : null
}

export function movement(from, to, dt) {
  if (!located(from) || !located(to) || dt <= 0 || dt > 0.65) return null
  const d = dist(from, to)
  if (d > 0.6 + dt * 10.8) return null
  return d
}

export function signal(people) {
  const measurements = people.filter(Boolean)
  return measurements.length ? Math.min(...measurements.map((p) => p.q ?? 0.5)) : 0
}

// Screen coordinates describe a visible image sample, not a court position.
// Keep them separate even at zero, at a shot change or when only the ball remains.
export const onScreen = (p) =>
  p?.u >= 0 && p.u <= 1 && p.v >= 0 && p.v <= 1 && Number.isFinite(p.u) && Number.isFinite(p.v)
export const imagePoint = (p) => (onScreen(p) ? [16 * p.u, 9 * p.v] : null)

export function screenTrail(frames, index, now, player) {
  const find = (f) => (player ? one(f, player.id) : f.ball)
  let prior = player || now.ball
  if (!onScreen(prior)) return []
  const points = [prior]
  let time = now.t
  for (let i = index; i >= 0; i--) {
    const f = frames[i]
    if (f.t >= time) continue
    if (
      now.t - f.t > 1.05 ||
      time - f.t > 0.55 ||
      f.status !== 'unmapped' ||
      f.scene !== now.scene ||
      f.attack !== now.attack
    )
      break
    const p = find(f)
    if (
      !onScreen(p) ||
      p.unstable ||
      prior.unstable ||
      (player && p.side !== prior.side && p.side !== '?' && prior.side !== '?') ||
      Math.hypot(p.u - prior.u, p.v - prior.v) > (player?.id ? 0.22 : 0.44)
    )
      break
    points.push(p)
    prior = p
    time = f.t
  }
  return points.reverse()
}
