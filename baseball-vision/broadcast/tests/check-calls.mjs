// Offline evaluation only. Match a complete, independently timed appearance
// against the league's calls in order. Never slide an unmatched delivery up
// or down to find a more favorable count.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { parseArchive } from '../public/analysis.mjs'
import { deriveGame } from '../public/game.mjs'
import { ongoing } from '../public/scoring.mjs'
import { pitchQuality, parsePitchChecks } from '../public/pitch-checks.mjs'

const file = (name) => readFileSync(new URL('../../docs/broadcast/lmbp-' + name, import.meta.url), 'utf8')
const turns = JSON.parse(file('review.json')).filter((t) => !ongoing(t.code))
const calls = file('calls.csv')
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((s) => {
    const [pa, n, code, b, k] = s.split(',')
    return { pa: +pa, n: +n, code, b: +b, s: +k }
  })
const checks = parsePitchChecks(file('pitches.csv'), '215', '10128')
const continuing = new Set(['BC', 'SL', 'SW', 'FL'])
function callOrder(events) {
  let b = 0,
    s = 0
  const pitches = []
  for (const [j, e] of events.entries()) {
    assert.equal(e.n, j + 1)
    if (!continuing.has(e.code)) {
      assert.equal(j, events.length - 1)
      break
    }
    const before = [b, s]
    // A foul after strike two cannot add a strike in these appearances.
    // The source sometimes keeps a raw 3 even for a later ball.
    if (e.code === 'BC') b++
    else if (s < 2) s++
    else if (e.code !== 'FL') return
    if (e.b !== b || Math.min(e.s, 2) !== s) return
    const change = b > before[0] ? 'ball' : s > before[1] ? 'strike' : 'held'
    pitches.push({ before, after: [b, s], change, call: e.code })
  }
  return pitches
}

export function checkCalls(game, comparison) {
  const observed = new Map(game.pitchCounts.map((r) => [r.pitchId, r]))
  const rows = comparison.rows.filter((r) => r.kind === 'pitch')
  const marks = checks.marks.filter((r) => r.kind === 'pitch')
  assert.deepEqual(
    rows.map((r) => r.ms),
    marks.map((r) => r.ms)
  )
  const counts = {
    observed: observed.size,
    direct: 0,
    later: 0,
    ball: 0,
    strike: 0,
    held: 0,
    reverted: game.countCorrections.map((r) => r.ms),
    skippedTurns: [],
    eligible: 0,
    compared: 0,
    same: 0,
    missing: [],
    differences: [],
    unpaired: [],
    foul: { reference: 0, observed: 0, compared: 0, same: 0, extra: [], missed: [], unpaired: [] }
  }
  const foul = counts.foul
  for (const r of observed.values()) {
    counts[r.later ? 'later' : 'direct']++
    counts[r.change]++
    if (r.foul) foul.observed++
  }
  let i = 0
  for (const [t, turn] of turns.entries()) {
    const pa = t + 1,
      first = i
    while (i < rows.length && rows[i].ms <= turn.ms + 500) i++
    const part = rows.slice(first, i)
    assert.ok(part.every((r) => r.batter === turn.batter))
    const order = callOrder(calls.filter((e) => e.pa === pa))
    if (
      turn.releaseSeen === false ||
      !part.length ||
      Math.abs(part.at(-1).ms - turn.ms) > 500 ||
      !order ||
      order.length !== part.length - 1
    ) {
      counts.skippedTurns.push(pa)
      continue
    }
    for (const [j, expected] of order.entries()) {
      counts.eligible++
      const { ms, status, pitchId } = part[j]
      const r = status === 'found' && observed.get(pitchId)
      const isFoul = expected.call === 'FL'
      if (isFoul) foul.reference++
      if (isFoul && !r?.foul) foul.missed.push(ms)
      if (!r) {
        counts.missing.push(ms)
        continue
      }
      observed.delete(pitchId)
      counts.compared++
      const same = (a, b) => a[0] === b[0] && a[1] === b[1]
      if (r.change === expected.change && same(r.before, expected.before) && same(r.after, expected.after))
        counts.same++
      else counts.differences.push({ pa, n: j + 1, ms, expected, actual: r })
      if (r.foul) {
        foul.compared++
        if (isFoul) foul.same++
        else foul.extra.push(ms)
      }
    }
  }
  assert.equal(i, rows.length)
  for (const r of observed.values()) {
    counts.unpaired.push(r.ms)
    if (r.foul) foul.unpaired.push(r.ms)
  }
  return counts
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const d = parseArchive(readFileSync(process.argv[2], 'utf8'))
  const game = deriveGame(d)
  const q = pitchQuality({ ...d, analysis: { ...d.analysis, pitchChecks: checks } }, game)
  console.log(JSON.stringify(checkCalls(game, q.comparison)))
}
