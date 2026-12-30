import { playerStats, ongoing } from './scoring.mjs'
import { plateLog } from './plate-log.mjs'

const bases = (code) => ['1B', '2B', '3B', 'HR'].indexOf(code) + 1

// Rank only the appearances actually credited to the recorded video.
// Recaps without a matched plate appearance, unreviewed suggestions and
// the reference scorebook must never promote a player into this list.
export function gameHighlights(data, game, ledger = plateLog(data, game)) {
  const evidence = new Map()
  for (const { outcome: result, pitches } of ledger) {
    if (['review', 'caption', 'recap'].includes(result.basis) && result.known != null)
      evidence.set(result.ms, { ...result, pitch: pitches.find((p) => p.ms === result.ms) })
  }
  const records = game.combined.filter((p) => !ongoing(p.code))
  const rows = []
  for (const side of ['away', 'home']) {
    const { batters, pitchers } = playerStats(records, side, data.analysis.lineup)
    for (const pitcher of [false, true]) {
      const choices = []
      for (const player of pitcher ? pitchers : batters) {
        if (pitcher ? !player.so : !(player.hits || player.knownHits)) continue
        const plays = records.filter((p) =>
          pitcher
            ? p.side !== side && p.pitcher === player.name && (p.pitcherNo ?? '') === (player.no ?? '')
            : p.side === side && p.batter === player.name && p.no === player.no
        )
        const links = plays
          .filter((p) => (pitcher ? p.code === 'K' : bases(p.code)))
          .map((p) => ({ ...evidence.get(p.ms), inning: p.inning, side: p.side }))
          .filter((r) => r.known != null)
        if (!links.length) continue
        const rank = pitcher ? player.so : plays.reduce((n, r) => n + bases(r.code), 0)
        choices.push({
          side,
          pitcher,
          player,
          rank,
          links,
          provisional: plays.some((p) => game.auto.includes(p))
        })
      }
      // For a tie, show whoever made the first contributing play.
      choices.sort((a, b) => b.rank - a.rank || a.links[0].ms - b.links[0].ms)
      if (choices.length) rows.push(choices[0])
    }
  }
  return rows
}
