// A short, separate flight leaving the home-plate end of a fixed camera.
// Neither its recipient nor the result of the pitch follows from its path.
const median = (values) => values.sort((a, b) => a - b)[values.length >> 1]
export function returnOrigin(p) {
  const c = p?.platePlayers?.catcher,
    b = p?.platePlayers?.batter
  if (
    p?.kind !== 'pitch' ||
    p.view !== 'plate' ||
    p.shotStart == null ||
    p.ball.length < 5 ||
    p.player.length < 3 ||
    !(b?.length >= 2 && c?.length >= 2)
  )
    return
  const x = median(c.map((p) => p.x)),
    y = median(c.map((p) => p.y))
  const h = median(
    b
      .map((p) => p.joints)
      .filter((q) => q && q[1] >= 0 && q[3] >= 0)
      .map((q) => Math.max(q[21], q[23]) - (q[1] + q[3]) / 2)
      .filter((h) => h > 60 && h < 196)
  )
  const z = p.ball.at(-1)
  if (!h || Math.abs(z.x - x) > 1.44 * h || Math.abs(z.y - y) > 1.28 * h) return
  return { x, y, h }
}

export const abovePlate = (origin, p) =>
  Math.abs(p.x - origin.x) < 1.3 * origin.h &&
  p.y > origin.y - 1.48 * origin.h &&
  p.y < origin.y - 0.15 * origin.h

// Compare speed and heading on both sides of an unobserved interval.
// Do not extrapolate any centre into the missing frames.
export function reentry(points, p) {
  const b = points.at(-1),
    a = points.at(-4)
  if (!a || b.y > 33 || p.y > 34) return
  const dt = (p.ms - b.ms) * 0.03,
    span = (b.ms - a.ms) * 0.03
  if (dt < 5 || dt > 22 || span <= 0) return
  const vx = (b.x - a.x) / span,
    vy = (a.y - b.y) / span
  const ratio = (p.x - b.x) / dt
  if (
    vy < 4 ||
    vy > 17 ||
    Math.abs(vx) > 9 ||
    Math.abs(ratio - vx) > 1.55 ||
    vx * ratio < 0 ||
    vy < 0.27 * dt ||
    vy > 0.84 * dt + 1.5
  )
    return
  return { ratio, vy }
}

export function descent(prev, b, p) {
  const dt = (p.ms - b.ms) * 0.03,
    vx = (p.x - b.x) / dt,
    vy = (p.y - b.y) / dt
  if (
    dt < 0.5 ||
    dt > 2.9 ||
    Math.abs(vx - prev.ratio) > 2.3 ||
    vy < prev.vy * 0.57 ||
    vy > prev.vy * 1.66 + 2
  )
    return
  return { ratio: prev.ratio, vy }
}

function slowed(points, b, peak) {
  if (b.ms <= peak.ms) return false
  const a = points.findLast((q) => q.ms <= b.ms - 90)
  if (!a || b.ms - a.ms > 145) return false
  const before = points.findLast((q) => q.ms <= a.ms - 150)
  if (!before) return false
  const dt = (b.ms - a.ms) * 0.03,
    vx = (a.x - before.x) / ((a.ms - before.ms) * 0.03)
  if (Math.abs(vx) > 2.5 && (b.x - a.x) * Math.sign(vx) < Math.abs(vx) * 0.4 * dt) return true
  const fall = (b.ms - peak.ms) * 0.03
  return fall > 13 && b.y - a.y < (fall - dt * 0.5) * 0.55 * dt
}

// The rising segment must be present even for an incomplete lob. Use
// elapsed time, keeping every supplied centre in the original clock.
export function returnShape(origin, points) {
  if (!origin || points.length < 5 || points.length > 36) return
  const a = points[0],
    b = points.at(-1)
  if (!abovePlate(origin, a) || b.ms - a.ms > 1620 || b.ms - a.ms < 125) return
  const split = points.findIndex((p, i) => i && p.ms - points[i - 1].ms > 140)
  const rise = split < 0 ? points : points.slice(0, split)
  if (split >= 0) {
    if (points.length - split < 4 || split < 6) return
    let motion = reentry(rise, points[split])
    if (!motion) return
    for (let i = split + 1; i < points.length; i++) {
      motion = descent(motion, points[i - 1], points[i])
      if (!motion) return
    }
  }
  const peak = rise.reduce((q, p) => (p.y < q.y ? p : q))
  const dt = (peak.ms - a.ms) * 0.03,
    dx = peak.x - a.x,
    dy = a.y - peak.y
  const lowArc =
    points.length >= 13 &&
    b.ms - a.ms > 470 &&
    dy >= 12 &&
    peak.y < origin.y * 0.5 &&
    b.y - peak.y >= 28 &&
    Math.abs(b.x - a.x) > 66 &&
    Math.abs(dx) > 19 &&
    dt >= 4
  if (
    dt < 3.55 ||
    (!lowArc && (dy < Math.max(36, 0.29 * origin.h) || dy < dt * 2.1)) ||
    dy > dt * 39 ||
    Math.abs(dx) > dt * 60
  )
    return
  const side = Math.abs(dx) > dt * 12
  // A lingering bat tip or a lettering edge can move along a row of
  // seats. Even a shallow lob must keep dropping after its apex.
  if (
    points.filter((p) => p.y < origin.y * 0.51).length < 3 ||
    (dy < 54 && Math.abs(dx) < 18 && dt >= 7.5 && b.y - peak.y < 14)
  )
    return
  const first = (points[1].ms - a.ms) * 0.03
  if (
    first < 0.48 ||
    first > 2.5 ||
    a.y - points[1].y < 3.35 * first ||
    a.y - points[1].y > 37 * first ||
    Math.abs(a.x - points[1].x) > 57 * first
  )
    return
  let gap = 0,
    opposite = 0,
    extent = 0
  for (let i = 1; i < points.length; i++) {
    const p = points[i],
      q = points[i - 1],
      v = (p.ms - q.ms) * 0.03
    if (v < 0.42 || v > 22 || (i === split ? v < 5 : v > 3.2 || (p.y - q.y) * (p.ms <= peak.ms ? 1 : -1) > 3))
      return
    if (q.x === p.x && q.y === p.y) return
    if (split < 0 && slowed(points, p, peak)) return
    const x = p.x - a.x
    if (Math.abs(extent) >= 15 && Math.sign(extent) * (extent - x) > 5) return
    if (Math.abs(x) > Math.abs(extent)) extent = x
    let lo = p.y,
      hi = p.y
    for (let j = i - 1; j >= 0 && j + 1 !== split; j--) {
      lo = Math.min(lo, points[j].y)
      hi = Math.max(hi, points[j].y)
      if (hi - lo > 3) break
      if (p.ms - points[j].ms > 240) return
    }
    if (v > 4.2 && (side || ++gap > 1 || Math.max(q.y, p.y) > 46 || q.ms < peak.ms)) return
    if ((p.x - q.x) * Math.sign(dx) < -2) opposite++
    if (Math.abs(p.x - q.x) > v * (side ? 74 : 16) + 4 || Math.abs(p.y - q.y) > 43 * v + 4) return
  }
  // A row of highlights on moving flags can mimic a fast lateral throw
  // if many intermediate frames are missing.
  if (
    opposite > 1 ||
    (side &&
      (Math.abs(dx) < 88 ||
        dy < 50 ||
        peak !== b ||
        points.filter((p, i) => i && p.ms - points[i - 1].ms > 53).length > 1))
  )
    return
  if (!side && points.length < 6) return
  return { side, gap: !!gap }
}

export const returnDelay = 1450

// A pitch can vanish behind a player and a catcher's toss can leave
// the frame. Field views sample sparse points at a different cadence.
export function flightGap(kind) {
  if (kind === 'pitch' || kind === 'repeat') return 105
  if (kind === 'return') return 140
  return 0
}

export function ballSegment(points, ms, kind) {
  const gap = flightGap(kind)
  if (!gap) return points.filter((p) => p.ms <= ms)
  const end = points.findLastIndex((p) => p.ms <= ms)
  if (end < 0 || ms - points[end].ms >= (kind === 'return' ? 83 : 400)) return []
  if (points[end + 1] && points[end + 1].ms - points[end].ms > gap && ms - points[end].ms >= 33) return []
  let first = end
  while (first > 0 && points[first].ms - points[first - 1].ms <= gap) first--
  return points.slice(first, end + 1)
}
export function returnSegment(points, ms) {
  return ballSegment(points, ms, 'return')
}
