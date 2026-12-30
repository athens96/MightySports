// This benchmark runs only after the recording has been read. It never
// supplies a name, score or an observation time to a detector.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { parseArchive } from '../public/analysis.mjs'
import { indexReport } from '../public/time-index.mjs'
import { deriveGame } from '../public/game.mjs'
import { matchupTiming, pitchQuality } from '../public/pitch-checks.mjs'
import { expectedMatchups } from './check-jersey.mjs'
import { marinerosLabels } from './check-marineros.mjs'
import { checkBso } from './check-bso.mjs'

function labels(game) {
  if (game === 'lmbp') return expectedMatchups()
  if (game === 'marineros') return marinerosLabels('whole', 'reviewed').pitches
  throw Error('검증 기준은 lmbp 또는 marineros입니다.')
}
function abbreviation(name) {
  const [first, surname] = name.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().split(' ')
  return first[0] + '. ' + surname
}
export function checkNames(d, game, analysis = null) {
  const idx = indexReport(d)
  const roster = !!d.analysis.lineup?.length
  const pitches = labels(game)
  const stats = () => ({ exact: 0, missing: 0, late: 0, different: [] })
  const report = { roster, pitches: pitches.length, both: 0, batter: stats(), pitcher: stats() }
  for (const { ms, side, batter, pitcher } of pitches) {
    // The frame at release can be clear but not yet known to the live
    // recorder. Score only already-confirmed labels; report latency apart.
    const active = idx.at(ms)
    let hits = 0
    for (const [field, name] of Object.entries({ batter, pitcher })) {
      const goal = roster ? name : abbreviation(name)
      const score = report[field]
      if (!active[field] || !active.side) {
        score.missing++
        const late = (d.graphics ?? []).find((g) => g.field === field && g.at <= ms && ms < g.confirmed)
        if (late?.value === goal) score.late++
      } else if (active.side !== side || active[field] !== goal)
        score.different.push([ms, side, goal, active.side, active[field]])
      else {
        score.exact++
        hits++
      }
    }
    if (hits === 2) report.both++
  }
  if (d.analysis.vision?.events?.length) {
    const result = analysis ?? deriveGame(d)
    const pitchChecks = {
      fromMs: null,
      toMs: null,
      marks: pitches.map(({ ms }) => ({ ms, kind: 'pitch' }))
    }
    const quality = pitchQuality({ ...d, analysis: { ...d.analysis, pitchChecks } }, result)
    const matched = new Map(
      quality.comparison.rows.filter((r) => r.status === 'found').map((r) => [r.ms, r.pitchId])
    )
    const detected = new Map(result.groups.flatMap((g) => g.pitches.map((p) => [p.id, p])))
    const pairs = { direct: 0, linked: 0, missing: 0, undetected: 0, different: [] }
    for (const r of pitches) {
      const p = detected.get(matched.get(r.ms))
      if (!p) {
        pairs.undetected++
        continue
      }
      const stage = matchupTiming(p)
      const h = stage === 'linked' ? p.linked : p.prior
      const mismatch = ['batter', 'pitcher'].some(
        (role) => h[role] && (h[role] !== (roster ? r[role] : abbreviation(r[role])) || h.side !== r.side)
      )
      if (mismatch) pairs.different.push([r.ms, r.batter, r.pitcher, h.side, h.batter, h.pitcher])
      else pairs[stage]++
    }
    report.matchedPitches = pairs
  }
  return report
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [game, file] = process.argv.slice(2)
  if (!['lmbp', 'marineros'].includes(game))
    throw Error('node tests/check-automatic.mjs lmbp|marineros [game.json]')
  if (!file) {
    // Emit only the roster and team names. Do not copy any coordinates,
    // calibration times, sample frames or the ending layout.
    const { lineup, teams } = JSON.parse(
      readFileSync(new URL('../../docs/broadcast/' + game + '-profile.json', import.meta.url))
    )
    console.log(JSON.stringify({ autoBoard: true, teams, lineup }, null, 2))
  } else {
    const d = parseArchive(readFileSync(file, 'utf8'))
    console.log(
      JSON.stringify({
        scan: d.analysis.boardScan ?? null,
        names: checkNames(d, game),
        bso: checkBso(d, game),
        final: d.scorecard.final
      })
    )
  }
}
