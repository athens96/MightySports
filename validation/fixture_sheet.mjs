// Recreate the game's score sheet workflow without attaching the reference.
import { createInterface } from 'node:readline'
import { strict as assert } from 'node:assert'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const { checkReference, compareReference } = await import(pathToFileURL(join(process.argv[2], 'match.mjs')))
function run({ key, teams, subject, targets }) {
  const [home, away] = teams
  const game = {
    settings: { home, away },
    frames: [],
    events: subject.map(([t, side, minute, player], i) => ({
      t,
      side,
      minute,
      player,
      type: 'goal',
      id: 'e' + i,
      source: 'manual'
    }))
  }
  const prev = JSON.stringify(game)
  const sheets = {}
  for (const [k, ref] of Object.entries(targets)) {
    const sheet = { home, away, format: 'pitchlog-reference-1', title: k, score: ref.score, goals: ref.goals }
    try {
      checkReference(sheet)
    } catch {
      sheets[k] = { invalid: 1, n: ref.goals.length }
      continue
    }
    const c = compareReference(game, sheet)
    const matched = c.matches.map((x) => x.actual?.id).filter(Boolean)
    assert.equal(new Set(matched).size, matched.length)
    assert.equal(c.extra.length + matched.length, subject.length)
    const count = (name) => c.matches.filter((x) => x.status === name).length
    sheets[k] = {
      n: c.matches.length,
      reported: subject.length,
      exact: c.exact,
      minute: count('득점자 확인'),
      name: count('시각 확인'),
      miss: count('미관측'),
      extra: c.extra.length,
      correct: c.sameScore === true ? 1 : 0,
      unknown: c.sameScore == null ? 1 : 0,
      full: !c.extra.length && c.matches.length === c.exact && c.sameScore === true ? 1 : 0
    }
    assert.equal(c.exact + sheets[k].minute + sheets[k].name + sheets[k].miss, c.matches.length)
  }
  assert.equal(JSON.stringify(game), prev)
  return { key, sheets }
}
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  process.stdout.write(JSON.stringify(run(JSON.parse(line))) + '\n')
}
