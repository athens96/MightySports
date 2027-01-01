import { identify, occupied } from './lineup.mjs'
import { indexReport, upper } from './time-index.mjs'

// A label follows only the player role shown on this frame. An inferred
// batting slot, a later name or a base occupancy icon cannot identify a body.
export function roleNames(lineup, board) {
  if (!board?.side || !lineup?.length || (!board.batter && !board.pitcher)) return
  const p = identify(lineup, board)
  const labels = {}
  if (board.batter && !p.ambiguous)
    labels.batter = [p.slot && p.slot + '번', p.batter, p.no && '#' + p.no].filter(Boolean).join(' ')
  if (board.pitcher && !p.pitcherAmbiguous)
    labels.pitcher = ['투수', p.pitcher, p.pitcherNo && '#' + p.pitcherNo].filter(Boolean).join(' ')
  return labels
}

// Keep the base lights separate from the people layer. A lit base says
// nothing about the identity, position or trajectory of the runner.
export function parkReading(lineup, board) {
  if (!board?.score) return
  const end = board.side === 'away' ? '초' : board.side === 'home' ? '말' : ''
  const bases = board.bases ?? null
  const text = [
    board.inning && board.inning + '회' + end,
    board.score.join('–'),
    board.counts && board.counts.map((v, i) => 'BSO'[i] + v).join(' '),
    bases === 7 ? '만루' : occupied(bases)
  ]
    .filter(Boolean)
    .join('  ·  ')
  return { bases, text, names: roleNames(lineup, board) }
}

export function parkForRecording(d) {
  if (!d?.events?.length || !d.spans?.length) return () => undefined
  const { at } = indexReport(d)
  return (ms) => parkReading(d.analysis?.lineup, at(ms))
}

export function namesForRecording(d) {
  const read = parkForRecording(d)
  return (ms) => read(ms)?.names
}

// A report can replay an earlier action at a later confirmation step.
// Save the small set of display changes on the action's own clock.
export function parkTimeline(d) {
  if (!d.events?.length || !d.spans?.length) return () => undefined
  const { at } = indexReport(d)
  const ticks = new Set(d.spans.map((s) => s.start))
  ticks.add(d.spans.at(-1).end + 1)
  for (const g of d.graphics ?? []) {
    if (g.field !== 'bases' && g.field !== 'side') continue
    ticks.add(g.confirmed)
    ticks.add(g.end)
  }
  const edges = [...ticks].sort((a, b) => a - b).map((ms) => ({ ms }))
  return (start, end) => {
    const rows = []
    function add(ms) {
      const value = parkReading(null, at(ms))
      const label = value?.text ?? ''
      if (rows.at(-1)?.[1] !== label) rows.push([ms - start, label, value?.bases ?? null])
    }
    add(start)
    for (let i = upper(edges, 'ms', start); i < edges.length && edges[i].ms <= end; i++) add(edges[i].ms)
    if (rows.some((row) => row[1])) return rows
  }
}

export function actorNames(scene, at) {
  const roles = ['pitcher', 'batter'].filter(
    (role) => scene.people.filter((p) => p.role === role && p.moundStep == null).length === 1
  )
  if (!roles.length || !at) return
  const names = at(scene.ms)
  if (!names) return
  const visible = roles.filter((role) => names[role])
  if (visible.length) return Object.fromEntries(visible.map((role) => [role, names[role]]))
}
