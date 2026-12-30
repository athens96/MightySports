// Prefer the full delivery over a short opening teaser only when an
// extended, nearly identical sequence of pixels AND poses was measured.
// Never link the trajectories or transfer names, scores or decisions.
const gap = (p, q) => Math.hypot(p.x - q.x, p.y - q.y)
function eligible(e) {
  return (
    e.kind === 'pitch' &&
    e.view === 'plate' &&
    e.shotStart != null &&
    e.ball.length >= 8 &&
    e.player.length >= 4 &&
    e.platePlayers?.catcher?.length >= 2 &&
    e.platePlayers?.batter?.length >= 2
  )
}

function paired(a, b, by, margin) {
  let used = -1,
    matches = 0
  for (const p of a) {
    const at = b.findIndex((q, i) => i > used && Math.abs(q.ms - p.ms - by) < 42 && gap(p, q) < margin)
    if (at >= 0) {
      used = at
      matches++
    }
  }
  return matches
}
function match(early, full) {
  if (
    full.ms - early.ms < 30000 ||
    full.ms - full.player[0].ms < 900 ||
    full.ms - full.shotStart < 900 ||
    full.ms - full.player[0].ms < early.ms - early.player[0].ms + 500
  )
    return
  const b = full.ball
  let chosen
  for (const p of early.ball.slice(0, 5))
    for (const q of b.slice(0, 5)) {
      if (gap(p, q) > 2.5) continue
      const delta = q.ms - p.ms
      const aligned = []
      let difference = 0
      for (const v of early.ball) {
        const w = b.find((w) => Math.abs(w.ms - v.ms - delta) < 9)
        if (!w || gap(v, w) > 3) continue
        difference += gap(v, w)
        aligned.push(v)
      }
      if (
        aligned.length < 8 ||
        aligned.length < 0.72 * Math.min(early.ball.length, b.length) ||
        difference > 1.6 * aligned.length ||
        aligned.at(-1).ms - aligned[0].ms < 224 ||
        gap(aligned[0], aligned.at(-1)) < 58 ||
        (chosen && aligned.length <= chosen.points)
      )
        continue
      const arm = paired(early.player, full.player, delta, 15)
      const pair = (x, y) => paired(early.platePlayers[x], full.platePlayers[y], delta, 27)
      const both = (x, y) => [pair('batter', x), pair('catcher', y)]
      const [hitter, receiver] = [both('batter', 'catcher'), both('catcher', 'batter')].sort(
        ([u, v], [w, z]) => Number(w * z > 0) - Number(u * v > 0) || w + z - u - v
      )[0]
      if (arm < 2 || !hitter || !receiver || arm + hitter + receiver < 6) continue
      chosen = {
        pitchId: full.id,
        known: full.confirmed,
        ms: full.ms,
        points: aligned.length,
        poses: arm + hitter + receiver
      }
    }
  return chosen
}
export function previewMatches(events) {
  const pitches = events.filter((e) => e.kind === 'pitch')
  const result = new Map()
  for (const [i, e] of pitches.entries()) {
    if (e.ms > 45000) break
    if (!eligible(e) || e.ms - e.player[0].ms > 660) continue
    for (let j = i + 3; j < pitches.length; j++) {
      const later = pitches[j]
      if (!eligible(later)) continue
      const hit = match(e, later)
      if (hit) {
        result.set(e.id, hit)
        break
      }
    }
  }
  return result
}
export function markPreviews(events) {
  const marked = previewMatches(events)
  for (const e of events) {
    const hit = marked.get(e.id)
    if (hit) e.preview = hit
    else delete e.preview
  }
}

export function validPreviews(events) {
  if (!events.some((e) => e.preview !== undefined)) return true
  const expected = previewMatches(events)
  return events.every((e) => {
    if (e.preview === undefined) return true
    const row = expected.get(e.id)
    return row && e.preview != null && Object.keys(row).every((key) => e.preview[key] === row[key])
  })
}
