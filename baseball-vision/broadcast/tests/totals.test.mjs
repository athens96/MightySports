import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { readTotals, makeTemplates } from '../public/vision.mjs'
import { RecordBook } from '../public/record.mjs'
import { emptyVision } from '../public/observations.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { collection } from '../public/collection.mjs'
import { reconcileBatting, scorecard } from '../public/game.mjs'
import { dataFor, feed } from './game-fixture.mjs'

test('an intermission table requires all six run, hit and error cells in the configured area', () => {
  const bank = makeTemplates(createCanvas)
  const ctx = createCanvas(960, 540).getContext('2d')
  const box = [200 / 960, 185 / 540, 240 / 960, 180 / 540]
  ctx.font = 'bold 52px Arial'
  ctx.textAlign = 'center'
  ctx.fillStyle = '#153144'
  ctx.fillRect(0, 0, 960, 540)
  const values = [2, 6, 0, 5, 12, 1]
  for (let i = 0; i < 6; i++) {
    assert.equal(readTotals(ctx, box, bank), null)
    ctx.fillStyle = 'white'
    ctx.fillText(String(values[i]), 240 + (i % 3) * 80, 247 + Math.floor(i / 3) * 90)
  }
  assert.equal(readTotals(ctx, box, bank), '2/6/0,5/12/1')
})

test('hit reconciliation never distributes the remainder, waits for later recaps and separates same-slot replacements', () => {
  const make = () =>
    ['한빛', '하늘', '은수', '도현'].map((batter, i) => ({
      inning: 1,
      side: 'home',
      batter,
      slot: i + 1,
      no: String(10 + i),
      start: i * 1000,
      end: i * 1000 + 900,
      ...(i === 0
        ? { recap: { code: '2B', known: 35000 } }
        : i === 1
          ? { recap: { code: 'BB', known: 24000 } }
          : {
              transition: {
                outs: 0,
                after: { bases: 1 },
                motion: '타구 이동',
                field: true,
                ms: i * 1000 + 500,
                known: 4000
              }
            })
    }))
  const card = (hits = 1) => ({
    inning: 1,
    side: 'home',
    at: 5000,
    known: 7000,
    totals: [
      [0, 0, 0],
      [0, hits, 0]
    ]
  })
  const t = make()
  const rows = reconcileBatting(
    [...t, { ...t[0], batter: '새별', no: '27', inning: 2, recap: null }],
    [card()]
  )
  assert.equal(rows.home.length, 5)
  assert.equal(rows.home[0].hits, 1)
  assert.equal(rows.home[0].doubles, 1)
  assert.equal(rows.home[1].unknown, 1)
  assert.equal(rows.home[2].walks, 1)
  assert.equal(rows.home[3].noFurtherHit, 1)
  assert.equal(t[2].hitCheck.known, 35000)
  assert.equal(t[3].hitCheck.hit, 0)
  const mixed = make()
  const loose = reconcileBatting(mixed, [card(2)])
  assert.equal(loose.intervals[0].candidates.length, 2)
  assert.equal(loose.intervals[0].remaining, 1)
  assert.equal(mixed[2].hitCheck.hit, null)
  assert.equal(loose.home[2].unknown, 1)
  assert.equal(loose.home[2].hits, 0)
  mixed[2].transition.field = false
  mixed[3].transition.motion = '다른 표시 문구'
  const revised = reconcileBatting(mixed, [card(2)])
  assert.deepEqual(
    revised.intervals[0].candidates.map((c) => c.slot),
    [4]
  )
  assert.equal(mixed[2].hitCheck, undefined)
  assert.equal(mixed[3].hitCheck.remaining, 1)
  assert.equal(reconcileBatting(t, [card()], true).home[2].unknown, 1)
  assert.ok(t.every((row) => !row.hitCheck))
  for (const args of [
    [make(), [card(0)]],
    [make(), [card(6)]],
    [make(), [card()], true],
    [make(), [{ ...card(), conflict: true }]],
    [make().filter((t) => t.slot !== 2), [card()]]
  ]) {
    assert.deepEqual(reconcileBatting(...args).intervals, [])
  }
})
function table({ rhe = '1/2/0,0/0/0', extra, end = 1, initial = 0, skipped = false } = {}) {
  const book = new RecordBook()
  const first = { away: initial, home: 0, inning: 1, graphics: { side: 'away', batter: '이정수', slot: 1 } }
  feed(book, 0, 1500, first)
  for (let ms = 1500; ms < 2500; ms += 250) book.feed(ms, { kind: 'absent' })
  feed(book, 2500, 4000, { ...first, away: end })
  for (let ms = 4000; ms < 6500; ms += 250)
    book.feed(ms, { kind: 'absent', rhe: ms >= 5250 && extra ? extra : rhe })
  feed(book, 6500, 8000, { away: end, home: 0, inning: skipped ? 2 : 1 })
  return dataFor(book, emptyVision())
}
test('a run seen after a cut can be placed in a half using the score before and after a break, never assigned to a batter', () => {
  const d = table()
  const card = parseArchive(JSON.stringify(d)).scorecard
  assert.equal(card.runs.remaining.away, 1)
  assert.equal(card.runs.reconciled.remaining.away, 0)
  assert.deepEqual(card.runs.reconciled.recovered, [{ side: 'away', inning: 1, runs: 1 }])
  assert.equal(card.tables.length, 1)
  assert.deepEqual(card.tables[0].totals, [
    [1, 2, 0],
    [0, 0, 0]
  ])
  assert.deepEqual(card.tables[0].attributed, [0, 0])
  assert.equal(card.provisional.pa, 0)
  assert.equal(card.provisional.teams.away.namedRuns, 0)
  assert.equal(card.tables[0].known, 7000)
  assert.match(
    collection(d)
      .find((f) => f.known === 4500)
      .items.map((i) => i.text)
      .join(),
    /원정 1\/2\/0/
  )
})
test('a late start, inconsistent table, nonconsecutive half, correction or repeated graphic cannot double count runs', () => {
  for (const opts of [
    { rhe: '2/2/0,0/0/0' },
    { skipped: true },
    { rhe: '1/2/0' },
    { initial: 1 },
    { extra: '1/3/0,0/0/0' }
  ]) {
    const { runs } = scorecard(table(opts))
    assert.equal((runs.reconciled ?? runs).remaining.away, 1, JSON.stringify(opts))
  }
  const d = table()
  d.events.at(-1).type = 'corrected'
  assert.equal(scorecard(d).runs.reconciled, undefined)
  const first = d.graphics.find((g) => g.field === 'rhe')
  first.value = '1/DC/0,1/0/0'
  assert.throws(() => parseArchive(JSON.stringify(d)))
})
