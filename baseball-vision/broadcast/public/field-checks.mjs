import { considered } from './observations.mjs'
const frame = (p) => Math.round(p.ms * 0.03)
// Sparse, event-level checks for cropped broadcast views. A point measures
// position only and cannot grant a player identity or a baserunning result.
// Score the best *single* event for a path as well as any observed samples.
// A network of unrelated events must not pass the continuity check.
export function measurePath({ scene, subject, from, to, points }, events, context = false) {
  const ball = subject === 'ball',
    field = ball ? 'ball' : 'player'
  const paths = events
    .filter((e) =>
      ball
        ? ['flight', 'throw'].includes(e.kind) && ['field', 'running', 'detail'].includes(e.view)
        : context
          ? e.view === 'field' && e.signals?.includes('besideFlight')
          : e.kind === 'run'
    )
    .map((e) => ({ e, points: e[field].filter((p) => frame(p) >= from && frame(p) <= to) }))
    .filter((p) => p.points.length)
  const counts = new Map()
  const rows = points.map((m) => {
    const matched = [],
      wrong = [],
      closest = []
    const radius = ball ? 5 : Math.max(10, 0.23 * m.h)
    for (const t of paths) {
      const samples = t.points.filter((p) => Math.abs(frame(p) - m.f) <= (ball ? 0 : 2))
      if (!samples.length) continue
      const [best] = samples
        .map((p) => ({
          actionId: t.e.id,
          ms: p.ms,
          delta: frame(p) - m.f,
          actual: [p.x, p.y],
          error: Math.hypot(p.x - m.x, p.y - m.y)
        }))
        .sort((a, b) => a.error - b.error)
      const d = best.error
      if (ball || d <= radius) closest.push(best)
      if (d <= radius) {
        matched.push(t.e.id)
        counts.set(t.e.id, (counts.get(t.e.id) ?? 0) + 1)
      } else if (ball) wrong.push(t.e.id)
    }
    return { frame: m.f, x: m.x, y: m.y, matched, wrong, closest }
  })
  const [path = null, continuous = 0] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? []
  for (const r of rows) {
    // Never offer an unrelated player's coordinates as the selected measurement.
    const options = r.closest.sort((a, b) => a.error - b.error)
    const one = options.find((c) => c.actionId === path && r.matched.includes(c.actionId)) ?? options[0]
    if (one) Object.assign(r, one)
    delete r.closest
  }
  return {
    subject,
    scene,
    path,
    continuous,
    observed: rows.filter((r) => r.matched.length).length,
    count: points.length,
    extras: ball
      ? rows.reduce((a, r) => a + r.wrong.length + Math.max(0, r.matched.length - 1), 0)
      : undefined,
    rows
  }
}

export function compareField(windows, events) {
  const eligible = events.filter(considered)
  const rows = windows.map((w) => {
    const result = measurePath(w, eligible)
    if (w.subject !== 'ball' && result.observed < result.count) {
      // A body beside the start of a ball path is independent evidence.
      // Preserve the original movement comparison and totals verbatim.
      const context = measurePath(w, eligible, true)
      for (const [i, p] of result.rows.entries())
        if (!p.matched.length && context.rows[i].matched.length) p.context = context.rows[i]
      const found = result.rows.filter((p) => p.context).length
      if (found) result.besideBall = found
    }
    return result
  })
  const groups = {}
  for (const s of ['runner', 'defense', 'ball']) {
    const subset = rows.filter((r) => r.subject === s)
    const sum = (k) => subset.reduce((a, r) => a + r[k], 0)
    groups[s] = {
      paths: subset.length,
      count: sum('count'),
      observed: sum('observed'),
      continuous: sum('continuous'),
      all: subset.filter((r) => r.continuous === r.count).length,
      ...(s === 'ball' ? { extras: sum('extras') } : {})
    }
  }
  // Check that one player event hasn't been assigned to two simultaneous subjects.
  const collisions = rows.filter(
    (r, i) =>
      r.subject !== 'ball' &&
      r.path != null &&
      rows.some((s, j) => i < j && s.subject !== 'ball' && s.path === r.path)
  )
  return { groups, collisions: collisions.map((c) => c.path), rows }
}
