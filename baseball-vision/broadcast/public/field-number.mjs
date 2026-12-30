// A field track can be a runner, a fielder, or a replay of either.
// A number belongs only to the observed back, never to a team by itself.
export function fieldTorso(q) {
  if (!q || [0, 1, 2, 3, 12, 13, 14, 15].some((i) => !(q[i] > 0))) return
  const x = (q[0] + q[2]) / 2,
    y = (q[1] + q[3]) / 2
  const dx = (q[12] + q[14]) / 2 - x,
    dy = (q[13] + q[15]) / 2 - y
  const size = Math.hypot(dx, dy)
  if (size < 38 || size > 120 || dy < size * 0.53 || q[2] - q[0] < size * 0.35 || q[2] - q[0] > size * 1.3)
    return
  return { x: x + dx * 0.4, y: y + dy * 0.4, size }
}

export function strongFieldReading(p, torso) {
  return (
    torso &&
    Number.isSafeInteger(p.x) &&
    p.x >= 0 &&
    p.x < 960 &&
    Number.isSafeInteger(p.y) &&
    p.y >= 0 &&
    p.y < 540 &&
    Number.isSafeInteger(p.weight) &&
    p.weight >= 1200 &&
    p.weight <= 1990 &&
    Number.isSafeInteger(p.next) &&
    p.next >= 0 &&
    p.weight - p.next >= 430 &&
    Math.hypot(p.x - torso.x, p.y - torso.y) <= torso.size * 0.45
  )
}

// Reject a stationary duplicate and a discontinuity when the tracker
// hands off to another body. Measurements can be sparse after decimation.
export function consecutiveNumbers(a, b) {
  const gap = b.ms - a.ms
  return gap >= 55 && gap <= 440 && Math.hypot(b.x - a.x, b.y - a.y) <= 29 + 0.63 * gap
}
export function enoughNumbers(points) {
  if (points.length < 4 || points.at(-1).ms - points[0].ms < 255) return false
  const first = points[0]
  return (
    points.some((p) => Math.hypot(p.x - first.x, p.y - first.y) >= 6) &&
    points.filter((p) => p.weight >= 1500).length >= 2
  )
}

// A slow walk after a cut need not be a run to a base. Require both
// stepping feet and motion relative to the background. Zoom, walking on
// the spot and one still photograph are insufficient.
export function walkingBack(path) {
  const first = path[0],
    last = path.at(-1)
  if (path.length < 5 || last.ms - first.ms < 380 || last.ms - first.ms > 900) return false
  const anchor = fieldTorso(first.joints)
  if (!anchor || anchor.size < 59) return false
  let small = Infinity,
    large = 0,
    left = false,
    right = false,
    feet = 0,
    travel = 0
  const coord = (p, k) => (p.pan ? p[k ? 'y' : 'x'] - p.pan[k] : k ? (p.v ?? p.y) : (p.u ?? p.x))
  for (const [i, p] of path.entries()) {
    const torso = fieldTorso(p.joints)
    if (
      !torso ||
      Math.abs(torso.size - anchor.size) > anchor.size * 0.23 ||
      (i && p.ms - path[i - 1].ms > 190)
    )
      return false
    const q = p.joints
    if (q[20] > 0 && q[22] > 0) {
      const spread = Math.abs(q[20] - q[22]) / torso.size
      // Widening the stance on the mound can move the torso and one
      // shoe considerably. Require alternating support as well.
      const lift = (q[21] - q[23]) / torso.size
      if (lift > 0.115) left = true
      if (lift < -0.115) right = true
      small = Math.min(small, spread)
      large = Math.max(large, spread)
      feet++
    }
    travel = Math.max(travel, Math.hypot(coord(p, 0) - coord(first, 0), coord(p, 1) - coord(first, 1)))
  }
  return left && right && feet >= 4 && large - small >= 0.29 && large >= 0.44 && travel >= anchor.size * 0.28
}

export function validFieldNumber(e) {
  const r = e.fieldNumber
  if (
    !((e.kind === 'run' && e.view === 'running') || (e.kind === 'walk' && e.view === 'field')) ||
    e.shotStart == null ||
    typeof r?.no !== 'string' ||
    !/^\d{2}$/.test(r.no) ||
    !Array.isArray(r.points) ||
    r.points.length > e.player.length
  )
    return false
  return (
    r.points.every((p, i) => {
      const body = e.player.find((q) => q.ms === p?.ms)
      return (
        body &&
        strongFieldReading(p, fieldTorso(body.joints)) &&
        (!i || consecutiveNumbers(r.points[i - 1], p))
      )
    }) && enoughNumbers(r.points)
  )
}

export function fieldNumberAt(r, ms) {
  if (!r || ms < r.points[0].ms || ms > r.points.at(-1).ms) return
  const seen = r.points.filter((p) => p.ms <= ms)
  if (ms - seen.at(-1).ms <= 130 && enoughNumbers(seen)) return r.no
}

export function fieldReading(e) {
  const r = e.fieldNumber
  if (!r) return
  const { no, points } = r
  const best = points.reduce((a, b) => (a.weight >= b.weight ? a : b))
  return {
    role: 'field',
    actionId: e.id,
    ms: e.ms,
    no,
    frames: points.length,
    best: best.ms,
    known: e.confirmed,
    points: points.map(({ ms, x, y }) => ({ ms, x, y }))
  }
}
