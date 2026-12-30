import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { RecordBook } from '../public/record.mjs'
import { emptyVision } from '../public/observations.mjs'
import { collection, collectionMenu } from '../public/collection.mjs'
import { scorecard, deriveGame } from '../public/game.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { reportPage } from '../public/report-page.mjs'
import { action, feed, dataFor, lineup } from './game-fixture.mjs'
function interruption({ duration = 39000, slot = 9, observed = true, change = 2, receiver = 4 } = {}) {
  const b = new RecordBook(),
    v = emptyVision()
  feed(b, 0, 4000, { inning: 3, graphics: { slot, batter: '조수영' } })
  const end = 4000 + duration
  for (let i = 4000; i < end; i += 250) b.feed(i, { kind: 'frozen' })
  feed(b, end, end + 4500, { inning: 4, home: 2 + change, graphics: { slot: receiver, batter: '한이준' } })
  v.stats.frames = Math.ceil((end + 4500) * 0.03)
  v.events = [...(observed ? [action(1, 1300)] : []), action(2, end + 2000)]
  const players = [...lineup, { side: 'home', no: '26', name: '조수영', slot }]
  return dataFor(b, v, players)
}
test('a full inning rotation cannot be inferred even when three consecutive lineup positions are absent', () => {
  const d = parseArchive(JSON.stringify(interruption()))
  const g = deriveGame(d),
    s = scorecard(d, g)
  assert.equal(g.orderGaps.length, 1)
  const [gap] = g.orderGaps
  assert.deepEqual(gap.slots, [1, 2, 3])
  assert.deepEqual(gap.scores, [
    [2, 2],
    [2, 4]
  ])
  assert.deepEqual([gap.at, gap.end, gap.known], [4000, 43000, 43500])
  assert.deepEqual(s.orderGaps, [gap])
  assert.equal(s.plateLog.length, 2)
  assert.equal(s.confirmed.pa, 0)
  assert.equal(s.provisional.pa, 0)
  const f = collection(d),
    { stops } = collectionMenu(d, f)
  assert.deepEqual(
    stops.orderGaps.map((i) => f[i].known),
    [43500]
  )
  assert.ok(f.filter((frame) => frame.known < 43500).every((frame) => frame.items.every((i) => !i.orderGap)))
})
test('ordinary turns, missing pitch evidence, a brief freeze and no score resync have no gap notice', () => {
  for (const change of [{ slot: 3 }, { duration: 7750 }, { observed: false }, { change: 0 }])
    assert.deepEqual(deriveGame(interruption(change)).orderGaps, [], JSON.stringify(change))
})
test('the portable report can seek directly to a batting-order warning without a scorebook', () => {
  const d = parseArchive(JSON.stringify(interruption()))
  const prev = globalThis.document,
    host = new JSDOM('')
  let report
  try {
    globalThis.document = host.window.document
    report = reportPage(d)
  } finally {
    if (prev === undefined) delete globalThis.document
    else globalThis.document = prev
    host.window.close()
  }
  const dom = new JSDOM(report, { runScripts: 'dangerously' })
  try {
    const doc = dom.window.document,
      scope = doc.getElementById('scope')
    const el = doc.querySelector('.orderGap')
    assert.match(el.textContent, /1·2·3번 타순 미관측/)
    assert.equal(el.querySelectorAll('button').length, 4)
    scope.value = 'orderGaps'
    scope.onchange()
    assert.equal(scope.value, 'orderGaps')
    assert.match(doc.getElementById('title').textContent, /타순 공백|타순 미관측/)
  } finally {
    dom.window.close()
  }
})
