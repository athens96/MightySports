import test from 'node:test'
import assert from 'node:assert/strict'
import { collection, collectionStats } from '../public/collection.mjs'
import { deriveGame, scorecard } from '../public/game.mjs'
import { manualPlay } from '../public/scoring.mjs'
import { RecordBook } from '../public/record.mjs'
import { action, dataFor, feed } from './game-fixture.mjs'

function compare({
  balls = 1,
  strikes = 1,
  before = 0,
  outs = 0,
  from = 0,
  to = 1,
  runs = 0,
  field = true,
  swing = true,
  gap,
  skip = false,
  repeat = false,
  missed = false,
  held = false,
  newCount = 0
} = {}) {
  const book = new RecordBook()
  feed(book, 0, 3000, { counts: [balls, strikes, before], graphics: { bases: from } })
  if (gap) book.feed(3000, { kind: gap })
  feed(book, gap ? 3500 : 3000, 6500, {
    home: 2 + runs,
    counts: [newCount, 0, before + outs],
    graphics: { bases: to, slot: skip ? 6 : 5, batter: '박건우' }
  })
  const pitch = action(1, 2000)
  if (held) pitch.hold = true
  const events = [pitch]
  if (swing) events.push(action(2, 2300, 'swing', 1))
  if (field) events.push(action(3, 2550, 'inplay', 1))
  if (repeat || missed) events.push(action(4, 3250, repeat ? 'repeat' : 'pitch'))
  const d = dataFor(book, { events })
  if (skip) d.analysis.lineup[3].slot = 6
  return d
}
const hint = (d) => deriveGame(d).turns[0]?.transition
test('an out followed by a delayed count reset requires a new named hitter and the same outs', () => {
  for (const variant of ['next', 'same', 'extra out', 'new count']) {
    const book = new RecordBook()
    feed(book, 0, 3000, { counts: [1, 2, 0] })
    feed(book, 3000, 5000, { counts: [1, 2, 1] })
    feed(book, 5000, 8000, {
      counts: variant === 'new count' ? [1, 0, 1] : [0, 0, variant === 'extra out' ? 2 : 1],
      graphics: variant === 'same' ? {} : { batter: '박건우', slot: 5 }
    })
    const d = dataFor(book, { events: [action(1, 2100), action(2, 2350, 'swing', 1)] })
    const g = deriveGame(d)
    assert.equal(g.groups[0].last.conflicts.length === 0, variant === 'next', variant)
    assert.equal(g.auto.length, 0)
    if (variant === 'next') {
      assert.deepEqual(g.groups[0].last.after.counts, [0, 0, 1])
      assert.equal(g.turns[0].transition.code, 'K')
    }
  }
})
test('the next batter can corroborate a turn only when pitch evidence agrees with runner and out changes', () => {
  const single = compare()
  const h = hint(single)
  assert.equal(h.title, '타구 후 1루 출루 가능')
  assert.equal(h.code, null)
  assert.equal(h.known, 3500)
  assert.equal(h.before.bases, 0)
  assert.equal(h.after.batter, '박건우')
  assert.equal(hint(compare({ from: 1, outs: 2, to: 0 })).code, 'DP')
  assert.equal(hint(compare({ from: 5, runs: 3, to: 0 })).code, 'HR')
  assert.equal(hint(compare({ from: 4, runs: 1, to: 0, outs: 1 })).code, null)
  assert.equal(hint(compare({ field: false, strikes: 2, outs: 1, to: 0 })).code, 'K')
  assert.equal(hint(compare({ field: false, strikes: 2, outs: 1, to: 0, swing: false })).code, null)
  for (let from = 0; from < 8; from++) {
    const to = [1, 3, 3, 7, 5, 7, 7, 7][from]
    assert.equal(
      hint(compare({ balls: 3, field: false, swing: false, from, to, runs: from === 7 ? 1 : 0 })).code,
      'BB'
    )
  }
  assert.equal(hint(compare({ from: 2, balls: 3, field: false, swing: false, to: 5 })), undefined)
})
test('comparisons stop at intermissions, repeats, other pitches, unsupported movement and inconsistent transitions', () => {
  for (const patch of [
    { gap: 'advert' },
    { gap: 'manual' },
    { gap: 'black' },
    { gap: 'gap' },
    { gap: 'frozen' },
    { skip: true },
    { repeat: true },
    { missed: true },
    { held: true },
    { newCount: 1 },
    { to: 3 },
    { to: 1, outs: 1 },
    { field: false, swing: false },
    { field: false, balls: 3, swing: true }
  ])
    assert.equal(hint(compare(patch)), undefined, JSON.stringify(patch))
  const d = compare()
  d.analysis.vision.events = []
  assert.equal(hint(d), undefined)
  const empty = compare({ swing: false })
  empty.analysis.vision.events[0].ball = []
  assert.equal(hint(empty), undefined)
  const rejected = compare()
  rejected.analysis.vision.events[0].review = 'reject'
  assert.equal(hint(rejected), undefined)
})
test('a transition appears only after the second observation and cannot credit runs or inflate official or provisional totals', () => {
  const d = compare({ from: 1, to: 0, runs: 2 })
  const turn = deriveGame(d).turns[0]
  const frames = collection(d)
  const index = frames.findIndex((f) => f.items.some((i) => i.kind === '타석 비교'))
  assert.ok(index > 0)
  assert.equal(frames[index].known, turn.transition.known)
  assert.match(frames[index].items.find((i) => i.kind === '타석 비교').text, /홈런 가능/)
  assert.equal(scorecard(d).provisional.pa, 0)
  assert.equal(scorecard(d).confirmed.pa, 0)
  assert.deepEqual(collectionStats(d, frames).at(frames.length - 1).rows, [])
  d.analysis.plays = [manualPlay({ ...turn, code: 'HR' }, turn.lastPitchMs)]
  const reviewed = scorecard(d)
  assert.equal(reviewed.confirmed.pa, 1)
  assert.equal(reviewed.provisional.pa, 1)
  assert.equal(reviewed.turns[0].transition.code, 'HR')
  assert.equal(reviewed.turns[0].code, 'HR')
})
