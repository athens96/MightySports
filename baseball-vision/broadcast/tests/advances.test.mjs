import test from 'node:test'
import assert from 'node:assert/strict'
import { RecordBook } from '../public/record.mjs'
import { action, dataFor, feed, estimateData } from './game-fixture.mjs'
import { deriveGame, scorecard } from '../public/game.mjs'
import { parseArchive, manualPlay } from '../public/analysis.mjs'
import { collection, collectionMenu, collectionStats } from '../public/collection.mjs'
import { loadTool } from './dom-fixture.mjs'

function advance({
  from = 4,
  to = 0,
  score = 1,
  stop,
  delay = 0,
  out = 1,
  batter = '한이준',
  pitcher = '김도윤',
  run = false,
  field = true,
  intervening,
  count = 2
} = {}) {
  const book = new RecordBook()
  const fixed = { counts: [2, 1, 1], graphics: { bases: from } }
  feed(book, 0, 4000, { counts: [1, 1, 1], graphics: { bases: from } })
  feed(book, 4000, 7500, fixed)
  if (stop) book.feed(7500, { kind: stop })
  feed(book, stop ? 7750 : 7500, 10500 + delay, fixed)
  feed(book, 10500 + delay, 14000 + delay, {
    counts: [count, 1, out],
    home: 2 + score,
    graphics: { bases: to, batter, pitcher }
  })
  const { vision } = estimateData().analysis
  if (field) vision.events.push({ ...action(2, 3050, 'inplay', 1), view: 'field' })
  if (run)
    vision.events.push({
      ...action(3, 3750, 'run', 1),
      view: 'running',
      player: [3640, 3700, 3750, 3800].map((ms, i) => ({ ms, x: 530 + i, y: 322 }))
    })
  if (intervening) vision.events.push(action(4, 9350, intervening))
  delete vision.follow
  return dataFor(book, vision)
}

test('a score with the same batter and a single new ball is a runner change, with no automatic credit', () => {
  const d = parseArchive(JSON.stringify(advance()))
  const [a] = d.scorecard.advances
  assert.deepEqual([a.from, a.to, a.runs, a.delayed, a.ms, a.known], [3, 4, 1, false, 2000, 11000])
  assert.equal(a.code, undefined)
  assert.equal(a.no, '00')
  assert.equal(a.pitcherNo, '17')
  assert.equal(d.scorecard.provisional.pa, 0)
  assert.equal(d.scorecard.confirmed.pa, 0)
  const frames = collection(d)
  const i = frames.findIndex((f) => f.items.some((x) => x.kind === '주자 변화'))
  assert.equal(frames[i].known, 11000)
  assert.equal(frames[i].counts.pitches, 1)
  assert.deepEqual(collectionStats(d, frames).at(i).rows, [])
  assert.ok(collectionMenu(d, frames).stops.field.includes(i))
  d.analysis.plays = [manualPlay({ ...a, code: 'WP', runners: '이정수 #0' }, 2010)]
  const updated = scorecard(d)
  assert.equal(updated.advances[0].code, 'WP')
  assert.equal(updated.confirmed.pa, 0)
  assert.equal(updated.confirmed.away.pitchers[0].wp, 1)
})
test('the interval remains unassigned after a short blackout or long absence and requires player movement', () => {
  const opt = { from: 2, to: 4, score: 0, stop: 'black', delay: 85000 }
  assert.deepEqual(deriveGame(advance(opt)).advances, [])
  const d = advance({ ...opt, run: true })
  const [a] = deriveGame(d).advances
  assert.equal(a.delayed, true)
  assert.equal(a.known, 96000)
  const step = collection(d)
    .flatMap((f) => f.items)
    .find((x) => x.kind === '주자 변화')
  assert.match(step.text, /2루 → 3루.*시점 미확인/)
  assert.equal(step.at, a.known)
  assert.equal(step.evidenceId, undefined)
})
test('no advance is inferred across ads, tracking gaps, conflicting readings or missing motion', () => {
  for (const opt of [
    ...['gap', 'frozen', 'advert', 'manual', 'review'].map((stop) => ({ stop, run: true })),
    { from: 2, to: 1, score: 0 },
    { from: 6 },
    { score: 0 },
    { out: 2 },
    { count: 3 },
    { batter: '박건우' },
    { pitcher: '이정수' },
    { field: false },
    { intervening: 'repeat' },
    { intervening: 'pitch' }
  ])
    assert.deepEqual(deriveGame(advance(opt)).advances, [], JSON.stringify(opt))
  for (const change of [
    (p) => p.ball.pop(),
    (p) => (p.player = []),
    (p) => (p.hold = true),
    (p) => (p.review = 'reject')
  ]) {
    const d = advance()
    change(d.analysis.vision.events[0])
    assert.deepEqual(deriveGame(d).advances, [])
  }
})
test('the review form keeps the ongoing batter and a separate event without creating an at-bat', async (t) => {
  const { get } = await loadTool(t)
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(advance())])] } })
  get('analysisTabs').querySelector('[data-view=atBats]').click()
  const review = get('advanceReview')
  assert.match(review.textContent, /3루 → 홈 · 득점/)
  review.querySelector('tbody tr td:last-child button').click()
  const form = get('playForm')
  assert.equal(form.hidden, false)
  const code = form.elements.namedItem('code')
  assert.equal(code.value, 'ADV')
  assert.equal(form.elements.namedItem('batter').value, '한이준')
  code.value = '1B'
  form.requestSubmit()
  assert.equal(form.hidden, false)
  code.value = 'WP'
  form.requestSubmit()
  assert.equal(form.hidden, true)
  assert.match(review.textContent, /폭투/)
})
