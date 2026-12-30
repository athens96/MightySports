// Reuse the browser modules as-is. The producer supplies only teams, events,
// a period clock and an optional lineup. No result or list of expected goals.
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { strict as assert } from 'node:assert'
const moduleAt = (name) => import(pathToFileURL(join(process.argv[2], name + '.mjs')))
const { events, aggregate, scoreState, tally, empty, csv, types } = await moduleAt('match')
const { checkLineup } = await moduleAt('lineup')

function run(item) {
  const { teams, events: facts, ends, key, lineup } = item
  assert.deepEqual(Object.keys(item).sort(), ['ends', 'events', 'key', 'lineup', 'teams'])
  const end = Math.max(...Object.values(ends)) + 1
  const r = {
    settings: { start: 0, end, home: teams[0], away: teams[1] },
    frames: [],
    fps: 1,
    complete: false,
    events: facts.map(([t, period, minute, side, type, player], i) => {
      if (!(type in types) || !['H', 'A'].includes(side) || type === 'score' || type === 'check')
        throw Error('unexpected event')
      return { id: 'e' + i, t, period, minute, side, type, player, source: 'manual', reviewed: true }
    })
  }
  const ed = empty()
  if (lineup.length) {
    ed.lineup = lineup.map(([side, name, no]) => ({ side, name, no }))
    checkLineup(ed.lineup)
  }
  const final = aggregate(r, ed)
  assert.equal(final.list.length, r.events.length)
  assert.equal(final.pending, 0)
  assert.equal(final.final, null)
  assert.equal(final.winner, '종료 미확인')
  assert.deepEqual(tally(final.list), final.score)
  const zero = { id: 'start', t: 0, type: 'score', side: '?', score: [0, 0], source: 'manual', reviewed: true }
  const baseline = { ...r, events: [zero, ...r.events] }
  const phases = {}
  for (const [p, t] of Object.entries(ends)) {
    const raw = events(r, ed, { until: t })
    const fromStart = events(baseline, ed, { until: t })
    assert.equal(fromStart.length, 1 + raw.length)
    const score = tally(raw)
    const known = tally(fromStart)
    assert.deepEqual(known, score ?? [0, 0])
    phases[p] = { raw: score, known }
  }
  const normalized = tally(events(baseline, ed))
  assert.deepEqual(normalized, final.score ?? [0, 0])
  const checkpoints = []
  for (const when of new Set(r.events.filter((e) => e.type === 'goal').map((e) => e.t))) {
    const before = events(r, ed, { until: when - 0.0002 })
    const after = events(r, ed, { until: when })
    checkpoints.push([when, tally(before), tally(after)])
  }
  const accepted = { ...ed, final: normalized }
  const finish = scoreState(baseline, accepted, final.list, end)
  const early = scoreState(baseline, accepted, final.list, end - 0.001)
  assert.equal(early.final, null)
  assert.equal(early.winner, '종료 미확인')
  assert.deepEqual(finish.final, normalized)
  const win =
    finish.winner === '무승부'
      ? 'D'
      : finish.winner === teams[0] + ' 승리'
        ? 'H'
        : finish.winner === teams[1] + ' 승리'
          ? 'A'
          : null
  assert.ok(win)
  const list = final.list.map((e) => [e.id, e.no || '', e.numberSource || ''])
  return {
    key,
    phases,
    checkpoints,
    raw: final.score,
    known: normalized,
    winner: win,
    teams: final.teams,
    players: final.players,
    types,
    list,
    csv: csv(r, ed)
  }
}
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  process.stdout.write(JSON.stringify(run(JSON.parse(line))) + '\n')
}
