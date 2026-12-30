// Both the desk and the portable command line summary use the same cutoff.
// Evidence is counted on its known time (e.g. when a pass was received).
import { chronicle, inspectCourt, planTable, rallySummary } from './court-analysis.mjs'
import { reviewDesigns } from './court-plan.mjs'
import { clamp } from './court-math.mjs'

export function buildSummary(
  data,
  history = chronicle(data),
  initial,
  { until = data.duration, confirmed = false, collecting = false } = {}
) {
  const { sport, source, config } = data
  const from = history.frames[0].t
  until = clamp(until, from, data.duration)
  const reuse =
    initial?.until === until &&
    initial.confirmed === confirmed &&
    initial.from === 0 &&
    initial.now === history.frames[initial.index]
  const stats = reuse ? initial : inspectCourt(history, until, { confirmed })
  const { events, reviewed, coverage } = stats
  const teams = data.teams.map((name, i) => {
    const id = i ? 'B' : 'A'
    const section = events.filter((e) => e.side === id)
    const kinds = {}
    for (const e of section) kinds[e.kind] = (kinds[e.kind] || 0) + 1
    const players = stats.players.filter((p) => p.side === id)
    const phases = planTable(history, id, { until, confirmed })
    const designs = reviewDesigns(history, { side: id, until, collecting })
    return {
      name,
      id,
      kinds,
      players,
      plan: phases.at(-1),
      phases,
      designs,
      kept: section.filter((e) => e.verdict === 'keep').length,
      pending: section.filter((e) => e.verdict === 'pending').length,
      ...(sport === 'tennis' ? { rally: rallySummary(stats.exchanges, id) } : {})
    }
  })
  const known = new Set(reviewed.map((e) => e.key))
  return {
    version: 1,
    sport,
    source,
    match: config.match,
    from,
    until,
    samples: coverage.samples,
    coverage,
    teams,
    unassigned: stats.players.filter((p) => p.side === '?'),
    kept: reviewed.filter((e) => e.verdict === 'keep').length,
    excluded: reviewed.filter((e) => e.verdict === 'reject').length,
    pending: reviewed.filter((e) => e.verdict === 'pending').length,
    notes: stats.notes.length,
    edits: data.edits.filter((e) => (e.type === 'verdict' ? known.has(e.key) : e.t == null || e.t <= until)).length
  }
}
