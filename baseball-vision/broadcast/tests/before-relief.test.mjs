import test from 'node:test'
import assert from 'node:assert/strict'
import { RecordBook } from '../public/record.mjs'
import { emptyVision } from '../public/observations.mjs'
import { deriveGame, scorecard } from '../public/game.mjs'
import { collection } from '../public/collection.mjs'
import { action, feed, dataFor, lineup } from './game-fixture.mjs'

function game({
  tally = 0,
  change = true,
  firstPitch = false,
  breakKind = 'advert',
  counts = [0, 0, 2],
  bases = 3,
  home = 2,
  batter = '한이준',
  slot = 4
} = {}) {
  const book = new RecordBook()
  feed(book, 0, 5000, { counts: [0, 0, 2], graphics: { pitchTally: 24, bases: 3 } })
  for (let ms = 5000; ms < 18000; ms += 250) book.feed(ms, { kind: breakKind })
  feed(book, 18000, 27000, {
    home,
    counts,
    graphics: { pitcher: change ? '최현' : '김도윤', pitchTally: tally, batter, slot, bases }
  })
  const v = emptyVision()
  if (firstPitch) v.events.push(action(1, 2700))
  v.events.push(action(2, 22700))
  v.stats.frames = 810
  return dataFor(book, v, [...lineup, { side: 'away', slot: 'P', name: '최현', no: '25' }])
}
test('two identical openings across an announced pitching change form one turn and retain separate clocks', () => {
  const d = game(),
    g = deriveGame(d),
    s = scorecard(d, g)
  assert.equal(g.turns.length, 1)
  const [t] = g.turns
  assert.deepEqual(t.pitchIds, [2])
  assert.equal(t.start, 18500)
  assert.equal(t.beforeRelief.at, 500)
  assert.equal(t.beforeRelief.known, t.start)
  assert.equal(t.beforeRelief.from, '김도윤 #17')
  assert.equal(t.beforeRelief.to, '최현 #25')
  assert.deepEqual(t.pitchers, ['최현 #25'])
  assert.equal(s.plateLog.length, 1)
  assert.deepEqual(s.plateLog[0].beforeRelief, t.beforeRelief)
  assert.equal(s.provisional.pa, 0)
  const log = collection(d).flatMap((f) => f.items.filter((i) => i.kind === '투수 교체'))
  assert.equal(log.length, 1)
  assert.equal(log[0].known, t.start)
  assert.match(log[0].text, /교체 전 투구 미관측/)
})
test('an actual delivery, nonzero workload, game change or manual break prevents merging across a cut', () => {
  for (const changes of [
    { tally: 2 },
    { change: false },
    { firstPitch: true },
    { breakKind: 'manual' },
    { breakKind: 'gap' },
    { counts: [0, 1, 2] },
    { counts: [0, 0, 1] },
    { bases: 1 },
    { home: 3 },
    { batter: '박건우', slot: 5 }
  ]) {
    const g = deriveGame(game(changes))
    assert.equal(g.turns.length, 2, JSON.stringify(changes))
    assert.ok(!g.turns.some((t) => t.beforeRelief))
  }
})

test('one black frame never hides a subsequent interruption while matching introductions', () => {
  for (const kind of ['advert', 'channelBreak', 'manual', 'gap', 'review']) {
    const d = game({ breakKind: kind })
    const cut = d.spans.find((s) => s.kind === kind)
    const start = cut.start
    cut.start += 250
    d.spans.splice(d.spans.indexOf(cut), 0, { start, end: start + 250, kind: 'black' })
    const g = deriveGame(d)
    if (kind === 'advert' || kind === 'channelBreak') {
      assert.equal(g.turns.length, 1)
      assert.equal(g.turns[0].beforeRelief.at, 500)
      assert.equal(g.turns[0].start, 18500)
    } else assert.equal(g.turns.length, 2, kind)
  }
})
