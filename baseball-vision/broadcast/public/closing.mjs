import { parseLineScore } from './lineup.mjs'
import { considered } from './observations.mjs'
import { indexReport } from './time-index.mjs'

// A separate FINAL table can follow a walk-off before the compact scoreboard
// catches up. Preserve that earlier observation. Do not attribute a run,
// an RBI, an error, a hit or an invisible pitch to anyone from this check.
function consistent(d, rows) {
  const totals = rows.map((row) => row.slice(0, 9).reduce((out, n) => [...out, out.at(-1) + n], [0]))
  const [away, home] = totals
  const last = d.events.at(-1)
  if (
    !last ||
    last.inning !== 9 ||
    last.away !== last.home ||
    away[9] !== last.away ||
    home[9] !== last.home + 1 ||
    home[8] > last.home
  )
    return false
  return d.events.every(
    (e) =>
      e.type !== 'corrected' &&
      e.inning >= 1 &&
      e.inning <= 9 &&
      away[e.inning - 1] <= e.away &&
      e.away <= away[e.inning] &&
      home[e.inning - 1] <= e.home &&
      e.home <= home[e.inning] &&
      (e.home === home[e.inning - 1] || e.away === away[e.inning])
  )
}

function lastPlay(d, idx, first) {
  const actions = d.analysis?.vision?.events ?? []
  const span = d.spans.findLast((s) => s.kind === 'active')
  if (!span || span.event !== d.events.length - 1 || span.end > first.at || first.at - span.end > 90000)
    return
  // The bug sometimes returns a second after the play begins. Track the
  // same baserunners throughout. Do not splice two different matchups.
  const at = Math.max(span.start, span.end - 9000)
  const stamps = new Set([
    at,
    ...(d.graphics ?? []).filter((g) => g.confirmed > at && g.confirmed < span.end).map((g) => g.confirmed)
  ])
  let scene, matchup, tally, radar
  for (const ms of stamps) {
    const b = idx.at(ms)
    if (b.side === 'away') return
    if (b.side !== 'home' || b.inning !== 9 || b.bases == null) continue
    if (!(b.bases & 6) || (scene && scene.bases !== b.bases)) return
    scene ??= { at: ms, bases: b.bases }
    for (const role of ['batter', 'pitcher']) {
      if (scene[role] && b[role] && scene[role] !== b[role]) return
      if (b[role]) scene[role] = b[role]
    }
    if (b.batter && b.pitcher) matchup = true
    if (b.counts && b.pitchTally != null) tally ??= ms
    if (b.counts && b.mph && b.pitchType && tally != null && ms > tally) radar ??= ms
  }
  if (!scene) return
  // Without both names, require third base occupied and a documented
  // change from pitcher workload to both speed and pitch type. These
  // labels support timing only, never player identities or a pitch count.
  if (!matchup && (!(scene.bases & 4) || !radar || radar - tally > 6000)) return
  const start = Math.max(span.end - 10500, at - 2200)
  const visible = actions.filter(
    (e) => e.ms >= start && e.ms < first.at && e.confirmed <= first.at && considered(e) && !idx.blocked(e)
  )
  const flights = visible.filter(
    (e) =>
      e.kind === 'flight' &&
      ['field', 'running'].includes(e.view) &&
      e.ball?.length >= 5 &&
      e.endMs - e.ms >= 130 &&
      e.ms < span.end + 750 &&
      e.endMs >= scene.at - 3000
  )
  const ball = flights[0]
  if (!ball || ball.ms > scene.at + 6500 || Math.abs(ball.ms - scene.at) > 8000) return
  if (!matchup) {
    if (ball.ms < tally - 2500 || radar < ball.ms || radar > ball.ms + 6000) return
    scene.radar = radar
  }
  const run = visible.find(
    (e) =>
      e.kind === 'run' &&
      e.player?.length >= 4 &&
      e.endMs - e.ms >= 300 &&
      e.endMs >= ball.ms &&
      e.ms <= ball.endMs + 4200
  )
  if (!run || actions.some((e) => e.ms >= ball.ms && e.kind === 'pitch' && considered(e))) return
  const pitch = visible.findLast(
    (e) => e.kind === 'pitch' && e.ms < ball.ms && ball.ms - e.ms < 3200 && e.ball?.length >= 3
  )
  if (
    !pitch &&
    (flights.every((e) => !e.signals?.some((s) => s === 'openField' || s === 'infieldBall')) ||
      !(
        scene.bases & 4 &&
        flights.some((e) => e.shotStart != null && e.shotStart === ball.shotStart && e.endMs - ball.ms >= 450)
      ))
  )
    return
  return {
    ...scene,
    ball: ball.id,
    ballMs: ball.ms,
    run: run.id,
    runMs: run.ms,
    ...(pitch ? { pitch: pitch.id } : {}),
    start: Math.min(ball.ms, run.ms, pitch?.ms ?? Infinity)
  }
}

export function walkOffEvidence(d) {
  const cards = d.graphics?.filter((g) => g.field === 'linescore')
  if (!cards?.length || !d.analysis?.vision?.events?.length) return
  const rows = parseLineScore(cards[0].value)
  if (!rows || !consistent(d, rows) || cards.some((g) => g.value !== cards[0].value)) return
  const idx = indexReport(d)
  const stable = cards.filter(
    (g) => g.end - g.at >= 1500 && idx.spanAt(g.confirmed)?.kind === 'finalMismatch'
  )
  const first = stable[0]
  if (!first) return
  const second = stable.find(
    (g) =>
      g.at - first.end >= 3000 &&
      g.at - first.end <= 120000 &&
      d.spans.some(
        (s) => s.kind === 'absent' && s.start >= first.end && s.end <= g.at && s.end - s.start >= 2500
      )
  )
  if (!second) return
  const play = lastPlay(d, idx, first)
  const known = Math.max(second.confirmed, second.at + 1500)
  if (!play || known > d.sourceMs || idx.stops.some((s) => s.end > play.start && s.start <= known)) return
  return { rows, first: first.at, second: second.at, known, play }
}
