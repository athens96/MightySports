import test from 'node:test'
import assert from 'node:assert/strict'
import { recapCodes } from '../public/lineup.mjs'
import { readRecap } from '../public/graphics.mjs'
import { deriveGame, scorecard } from '../public/game.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { collection, collectionStats } from '../public/collection.mjs'
import { emptyVision } from '../public/observations.mjs'
import { manualPlay } from '../public/scoring.mjs'
import { RecordBook } from '../public/record.mjs'
import { action, feed, dataFor } from './game-fixture.mjs'

function fixture({ value = '1-1|2B', switched = false, stop = '', again, missing = false } = {}) {
  const b = new RecordBook()
  const batter = { inning: 1, counts: [0, 0, 0], graphics: { bases: 0 } }
  const next = { graphics: { batter: '박건우', slot: 5, bases: 2 }, counts: [0, 0, 0], inning: 1 }
  feed(b, 0, 3000, batter)
  feed(b, 3000, 5000, next)
  feed(b, 5000, 7000, { ...batter, inning: 2 })
  function previous(offset, recap, inning) {
    for (let k = 0; k < 2000; k += 250)
      b.feed(offset + k, { kind: k === 1250 && stop ? stop : 'absent', recap })
    feed(b, offset + 2000, offset + 5000, { ...(switched ? next : batter), inning })
  }
  previous(7000, value, 2)
  if (again) {
    feed(b, 12000, 14000, { ...next, inning: 2 })
    feed(b, 14000, 16000, { ...batter, inning: 3 })
    previous(16000, again, 3)
  }
  const v = emptyVision()
  v.stats.frames = 360
  if (!missing) v.events = [action(1, 1600), action(2, 1800, 'swing', 1), action(3, 4300)]
  return dataFor(b, v)
}

test('a previous-at-bats strip must balance both totals and remain distinct from a live result', () => {
  assert.deepEqual(recapCodes('2-1|K,BB,HR'), ['K', 'BB', 'HR'])
  assert.deepEqual(recapCodes('0-0|BB'), ['BB'])
  assert.deepEqual(recapCodes('0-0|BB,BB,SF'), ['BB', 'BB', 'SF'])
  assert.deepEqual(recapCodes('3-0|PO,FO,K'), ['PO', 'FO', 'K'])
  assert.equal(recapCodes('1-0|SF'), null)
  assert.equal(recapCodes('0-0|PO'), null)
  for (const s of ['1-0|BB', '1-1|K', '1-0|1B', '3-1|1B,WP,GO', '0-0|', '1-1|AB', '1-0|GO,', 2, undefined])
    assert.equal(recapCodes(s), null)
  for (const v of [0, 50, 127, 255])
    assert.equal(readRecap({ data: new Uint8Array(504 * 19 * 4).fill(v), width: 504, height: 19 }), null)
  const d = fixture()
  const actual = d.graphics.filter((g) => g.field === 'recap')
  assert.deepEqual(actual, [{ at: 7000, confirmed: 7500, end: 9000, field: 'recap', value: '1-1|2B' }])
  assert.equal(d.spans.find((s) => s.start === 7000).kind, 'absent')
  assert.ok(!d.counts.some((c) => c.at >= 7000 && c.at < 9000))
  assert.ok(!d.events.some((e) => e.at >= 7000 && e.at < 9000))
  const saved = parseArchive(JSON.stringify(d))
  assert.equal(saved.scorecard.provisional.pa, 1)
  assert.equal(saved.scorecard.confirmed.pa, 0)
  assert.equal(saved.scorecard.provisional.home.batters[0].doubles, 1)
  assert.equal(saved.scorecard.provisional.away.pitchers[0].hits, 1)
  actual[0].value = '1-0|2B'
  assert.throws(() => parseArchive(JSON.stringify(d)))
})

test('a recap never goes back one delivery when the final pitch is on hold or obscured', () => {
  for (const patch of [{ hold: true }, { review: 'reject' }, { ball: [] }, { kind: 'repeat' }]) {
    const d = fixture()
    d.analysis.vision.events.splice(2, 0, { ...action(4, 2400), ...patch })
    const g = deriveGame(d)
    assert.equal(g.turns[0].recap.code, '2B')
    assert.equal(g.auto.length, 0)
  }
})

test('a later recap belongs to the previous visit and is disclosed only when the name returns', () => {
  const d = fixture()
  const game = deriveGame(d)
  assert.equal(game.turns[0].recap.code, '2B')
  assert.equal(game.turns[2].recap, undefined)
  assert.deepEqual(
    game.auto.map((p) => [p.ms, p.batter, p.no, p.pitcher, p.code]),
    [[1600, '한이준', '00', '김도윤', '2B']]
  )
  const events = collection(d),
    stats = collectionStats(d, events)
  const i = events.findIndex((f) => f.items.some((item) => item.automatic))
  assert.equal(events[i].known, 9500)
  assert.equal(events[i].items.find((item) => item.automatic).at, 1600)
  assert.equal(stats.at(i - 1).auto, 0)
  assert.equal(stats.at(i).auto, 1)
  assert.equal(events[i].counts.auto, 1)
  assert.equal(events[i - 1].counts.auto, 0)
  const edit = manualPlay({ ...game.auto[0], code: 'E' }, 1550)
  d.analysis.plays = [edit]
  d.analysis.revisions = [{ known: 10000, play: edit, previous: null }]
  const card = scorecard(d)
  assert.equal(card.confirmed.pa, 1)
  assert.equal(card.provisional.pa, 1)
  assert.equal(card.provisional.home.batters[0].hits, 0)
  assert.equal(card.turns[0].recap.code, '2B')
  const frames = collection(d)
  assert.equal(collectionStats(d, frames).at(frames.length - 1).auto, 0)
})

test('ads, unmatched batters, omitted turns, missing tracks and conflicting recaps never add a provisional plate appearance', () => {
  for (const options of [
    { switched: true },
    { stop: 'advert' },
    { stop: 'manual' },
    { value: '2-2|2B,1B' },
    { value: '1-0|1B' }
  ]) {
    const game = deriveGame(fixture(options))
    assert.equal(game.auto.length, 0)
    assert.equal(game.turns[0].recap, undefined)
  }
  const absent = deriveGame(fixture({ missing: true }))
  assert.equal(absent.turns[0].recap.code, '2B')
  assert.equal(absent.auto.length, 0)
  const repeated = deriveGame(fixture({ again: '2-1|2B,GO' }))
  assert.equal(repeated.auto.length, 1)
  assert.equal(repeated.turns[0].recap.known, 9500)
  const conflict = deriveGame(fixture({ again: '2-0|GO,K' }))
  assert.equal(conflict.turns[0].recap.conflict.code, 'GO')
  assert.equal(conflict.auto.length, 0)
  for (const flag of [{ hold: true }, { review: 'reject' }, { ball: [] }]) {
    const d = fixture()
    Object.assign(d.analysis.vision.events[0], flag)
    assert.equal(deriveGame(d).auto.length, 0)
  }
})
