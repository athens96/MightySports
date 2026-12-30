// Validate against the recorded pitcher changes *after* matching releases.
// The last pitcher of a plate appearance need not have thrown its first
// pitch. In particular, the change at 1-0 in the bottom of the eighth is
// aligned to the next visible release, independently of the app's findings.
import { readFileSync, realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { opposite } from '../public/lineup.mjs'
import { deriveGame } from '../public/game.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { parsePitchChecks, pitchQuality } from '../public/pitch-checks.mjs'

const text = (name) =>
  readFileSync(new URL('../../docs/broadcast/lmbp-' + name + '.csv', import.meta.url), 'utf8')
const marks = parsePitchChecks(text('pitches'), '215', '10128')
const mound = text('mound')
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((line) => {
    const [ms, side, name, no] = line.split(',')
    return { ms: +ms, side, name, no }
  })
for (const [i, t] of mound.entries()) {
  if (
    !marks.marks.some((m) => m.ms === t.ms && m.kind === 'pitch') ||
    (i > 0 && mound[i - 1].ms >= t.ms) ||
    !opposite(t.side) ||
    !t.name ||
    !/^\d{1,3}$/.test(t.no)
  )
    throw Error('투수 교체표를 확인하세요.')
}

export function expectedMatchups() {
  return marks.marks
    .filter((m) => m.kind === 'pitch')
    .map(({ ms, batter }) => {
      const arm = mound.findLast((m) => m.ms <= ms)
      if (!arm) throw Error('해당 투구 전의 투수 기준표가 없습니다.')
      return { ms, batter, pitcher: arm.name, side: opposite(arm.side) }
    })
}

export function checkPitchers(game, comparison) {
  const rows = comparison.rows.filter((row) => row.kind === 'pitch')
  const pitches = new Map(game.groups.flatMap((g) => g.pitches).map((p) => [p.id, p]))
  const byArm = new Map(),
    seen = new Set()
  const result = {
    visible: 0,
    matched: 0,
    nameMatched: 0,
    nameMismatch: [],
    noName: 0,
    twoDigits: 0,
    jerseyMatched: 0,
    jerseyMismatch: [],
    notLinked: [],
    status: { agree: 0, candidate: 0, conflict: 0 }
  }
  for (const row of rows) {
    const expected = mound.findLast((item) => item.ms <= row.ms)
    if (!expected || !marks.marks.some((m) => m.ms === row.ms && m.kind === 'pitch'))
      throw Error('기준 투구가 아닙니다.')
    const { name, no, side } = expected
    const key = [side, no, name].join('|')
    const arm = byArm.get(key) ?? { side, name, no, visible: 0, matched: 0, caption: 0, jersey: 0 }
    byArm.set(key, arm)
    arm.visible++
    result.visible++
    if (no.length === 2) result.twoDigits++
    if (row.status !== 'found') continue
    const p = pitches.get(row.pitchId)
    if (!p || seen.has(p.id)) throw Error('중복되거나 사라진 투구입니다.')
    result.matched++
    arm.matched++
    seen.add(p.id)
    const who = p.linked ?? p.identity
    if (!who?.pitcher || who.pitcherAmbiguous || who.pitcherFromNumber) result.noName++
    else if (who.pitcher === name && who.pitcherNo === no && opposite(who.side) === side) {
      result.nameMatched++
      arm.caption++
    } else result.nameMismatch.push({ ms: row.ms, expected: name, observed: who.pitcher, no: who.pitcherNo })
    const r = p.jersey
    if (!r) continue
    result.status[r.status]++
    if (r.name === name && r.no === no && r.side === side) {
      result.jerseyMatched++
      arm.jersey++
    } else result.jerseyMismatch.push({ ms: row.ms, expected: name, observed: r.name, no: r.no })
  }
  if (rows.length)
    for (const r of game.jerseys)
      if (r.ms >= rows[0].ms - 500 && r.ms <= rows.at(-1).ms + 500 && !seen.has(r.pitchId))
        result.notLinked.push(r.ms)
  result.pitchers = [...byArm.values()]
  return result
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  if (!process.argv[2]) throw Error('node tests/check-jersey.mjs lmbp-auto.json')
  const d = parseArchive(readFileSync(process.argv[2], 'utf8'))
  const g = deriveGame(d)
  const comparison = pitchQuality({ ...d, analysis: { ...d.analysis, pitchChecks: marks } }, g).comparison
  console.log(JSON.stringify(checkPitchers(g, comparison), null, 2))
}
