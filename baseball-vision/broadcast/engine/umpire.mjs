// In the center-field view an umpire stepping out with both hands raised
// can briefly take the hitter's place in a height-based role assignment.
// Require three other tracked bodies and a stable hitter on the other side.
const center = (p) => p.x + p.w / 2
function spread(p) {
  const [l, r, a, b, u, v] = p.joints.slice(5, 11)
  if ([l, r, a, b, u, v].some((j) => !j || j.c < 0.22)) return false
  const h = p.h
  return (
    h >= 125 &&
    p.w >= 0.49 * h &&
    Math.abs(l.y - r.y) < 0.1 * h &&
    l.x - r.x > 0.1 * h &&
    a.x > l.x + 0.05 * h &&
    b.x < r.x - 0.05 * h &&
    u.x > a.x &&
    v.x < b.x &&
    u.x - v.x > 0.46 * h &&
    u.y < l.y &&
    v.y < r.y &&
    u.y < a.y - 0.025 * h &&
    v.y < b.y - 0.025 * h &&
    Math.abs(u.y - v.y) < 0.16 * h
  )
}

export function umpirePose(roles, ms, history) {
  const { pitcher, catcher, people } = roles
  if (roles.view !== 'plate' || !pitcher || !catcher || people.length < 4) return
  const x = center(catcher)
  for (const p of people) {
    if (
      p === pitcher ||
      p === catcher ||
      !spread(p) ||
      p.h < catcher.h * 1.15 ||
      Math.abs(center(p) - x) > 0.62 * p.h ||
      Math.abs(p.y + p.h - catcher.y - catcher.h) > 0.26 * p.h
    )
      continue
    const bat = people.find(
      (q) =>
        q !== p &&
        q !== pitcher &&
        q !== catcher &&
        q.h > 0.72 * p.h &&
        q.h < 1.4 * p.h &&
        (center(q) - x) * (center(p) - x) < 0 &&
        Math.abs(center(q) - x) < 0.83 * p.h &&
        Math.abs(q.y + q.h - catcher.y - catcher.h) < 0.34 * p.h &&
        history.filter((m) => m.role === 'batter' && m.id === q.id && ms - m.ms <= 720).length >= 2
    )
    if (!bat || (roles.batter && roles.batter !== bat && roles.batter !== p)) continue
    p.role = 'umpire'
    roles.umpire = p
    roles.batter = bat
    bat.role = 'batter'
    return
  }
}

// The signal must already be visible before release. A later safe,
// strike or foul signal must not erase a live pitch. Store real points
// only through the last observation used for the delivery.
export function timeSignal(event, history) {
  if (
    event.kind !== 'pitch' ||
    event.view !== 'plate' ||
    event.ball.length < 3 ||
    !event.platePlayers?.batter ||
    !event.platePlayers.catcher ||
    event.shotStart == null
  )
    return
  for (const body of history.values()) {
    const points = body.filter(
      (p) =>
        p.role === 'umpire' &&
        p.ms >= event.shotStart &&
        p.ms >= event.ms - 480 &&
        p.ms <= event.ms + 310 &&
        p.ms <= event.endMs
    )
    if (
      points.length < 3 ||
      points[0].ms > event.ms - 45 ||
      points.at(-1).ms < event.ms ||
      points.at(-1).ms - points[0].ms < 150
    )
      continue
    if (
      points.some(
        (p, i) => i && (p.ms - points[i - 1].ms > 180 || Math.abs(p.x - points[i - 1].x) > 0.26 * p.h)
      )
    )
      continue
    return points
  }
}
