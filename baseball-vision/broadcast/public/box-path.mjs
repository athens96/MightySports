// Measure the walk across the plate in a locked shot. Height here is
// shoulder-to-ankle in image pixels, never a real-world measurement.
const middle = (a) => a.sort((x, y) => x - y)[a.length >> 1]
export function boxLayout(p) {
  const away = p?.platePlayers?.batter,
    home = p?.platePlayers?.catcher
  if (!home?.length || !away?.length) return
  const before = (q) => q.ms >= p.ms - 1300 && q.ms <= p.ms + 240
  const roster = away.filter((q) => before(q) && q.joints?.length === 24)
  const targets = home.filter(before)
  if (roster.length < 4 || targets.length < 3) return
  const shoulder = [],
    lengths = [],
    chest = []
  for (const { joints: j } of roster) {
    if ([j[1], j[3], j[13], j[15]].some((v) => v < 0)) continue
    const y = (j[1] + j[3]) / 2,
      foot = Math.max(j[21], j[23])
    shoulder.push(y)
    chest.push((j[13] + j[15] + j[1] + j[3]) / 4)
    if (foot > y) lengths.push(foot - y)
  }
  if (lengths.length < 3) return
  const x0 = middle(roster.map((p) => p.x)),
    y0 = Math.round(middle(chest)),
    h = Math.round(middle(lengths))
  const target = middle(targets.map((q) => q.x))
  if (
    h < 62 ||
    h > 172 ||
    Math.abs(target - x0) < 0.3 * h ||
    Math.abs(target - x0) > h * 1.48 ||
    Math.abs(middle(shoulder) - y0) > h * 0.39
  )
    return
  return { x0, y0, h, target, sign: Math.sign(x0 - target) }
}
export function crossedBox(path, p, known) {
  if (
    !Array.isArray(path) ||
    path.length < 11 ||
    path.length > 39 ||
    !path.every((q) => Array.isArray(q) && q.length === 4 && q.every(Number.isSafeInteger))
  )
    return false
  const ref = boxLayout(p)
  if (!ref) return false
  const { x0, y0, h, sign, target } = ref
  const first = path[0],
    last = path.at(-1)
  if (
    first[0] < p.ms + 360 ||
    first[0] > p.ms + 1310 ||
    last[0] > known ||
    last[0] > p.ms + 3380 ||
    last[0] < p.ms + 2310 ||
    last[0] - first[0] < 1340 ||
    Math.abs(first[1] - x0) > 0.36 * h ||
    (target - last[1]) * sign < 0.09 * h ||
    (first[1] - last[1]) * sign < 1.04 * h
  )
    return false
  let back = 0,
    forward = 0
  const ok = path.every(([ms, x, y, strength], i) => {
    if (
      x < 0 ||
      x >= 960 ||
      y < 0 ||
      y >= 540 ||
      Math.abs(y - y0) > 0.42 * h ||
      strength < 0.016 * h * h ||
      strength > h * h * 0.68
    )
      return false
    if (!i) return true
    const [t, u, v] = path[i - 1],
      dt = ms - t,
      d = (u - x) * sign
    if (d < 0) back -= d
    else if (d > 0.044 * h) forward++
    return dt >= 68 && dt <= 245 && Math.abs(y - v) < 0.32 * h && Math.abs(d) < h * (0.125 + 0.00185 * dt)
  })
  return ok && forward >= 6 && back < 0.42 * h
}

// Choose a single consistent path through observations in chronological
// order. Ignore ambiguous merges and let the gap bound reject lost tracks.
export function boxCrossing(frames, p) {
  const candidates = frames.filter((f) => f.shirt?.pitchId === p.pitchId && f.ms >= p.ms + 360)
  if (candidates.length < 11) return
  const ref = boxLayout(p.event)
  if (!ref) return
  const { x0, y0, h } = ref,
    path = []
  let velocity = 0
  for (const f of candidates) {
    const prev = path.at(-1),
      dt = prev ? f.ms - prev[0] : 100
    if (prev && dt > 245) break
    if (dt < 68) continue
    const tx = prev ? prev[1] + velocity * dt : x0,
      ty = prev ? prev[2] : y0
    const choices = f.shirt.clusters
      .map((q) => ({ ...q, d: Math.hypot(q.x - tx, (q.y - ty) * 0.72) }))
      .filter((q) => q.d < h * (prev ? 0.085 + 0.00145 * dt : 0.36))
      .sort((a, b) => a.d - b.d)
    const [match, other] = choices
    if (!match || (other && other.d - match.d < h * 0.041)) continue
    if (prev) velocity = 0.45 * velocity + (0.55 * (match.x - prev[1])) / dt
    path.push([f.ms, match.x, match.y, match.m])
  }
  return crossedBox(path, p.event, frames.at(-1).ms) ? path : undefined
}
