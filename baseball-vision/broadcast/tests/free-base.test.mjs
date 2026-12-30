import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { trackingStride } from '../engine/field-players.mjs'
import { deriveGame, scorecard } from '../public/game.mjs'
import { collection, collectionStops, collectionMotions } from '../public/collection.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { emptyVision } from '../public/observations.mjs'
import { RecordBook } from '../public/record.mjs'
import { action, dataFor, feed, estimateData } from './game-fixture.mjs'
import { loadTool } from './dom-fixture.mjs'

function legs(i) {
  const ms = 6800 + 100 * i,
    x = 331 + 3 * i,
    y = 284,
    stride = [5, 22, 54, 51, 12][i % 5]
  const joints = [
    x - 42,
    170,
    x + 37,
    172,
    ...Array(8).fill(-1),
    x - 20,
    282,
    x + 23,
    278,
    x - stride,
    346,
    x + stride,
    356,
    x - stride,
    437,
    x + stride,
    442
  ]
  return { ms, x, y, foot: 446, pan: [-48 * i, 0], joints }
}

function example({ gap, from = 2, to = 3, tally = 18, counts = [0, 0, 1] } = {}) {
  const book = new RecordBook()
  const base = { counts: [0, 0, 1], graphics: { pitchTally: 18, bases: from } }
  feed(book, 0, 4000, base)
  if (gap) book.feed(4000, { kind: gap })
  feed(book, gap ? 4250 : 4000, 6750, base)
  const after = { counts, graphics: { pitchTally: tally, bases: to } }
  feed(book, 6750, 9500, after)
  feed(book, 9500, 14000, { ...after, graphics: { ...after.graphics, batter: '박건우', slot: 5 } })
  const v = emptyVision()
  v.stats.frames = 420
  v.events.push({
    ...action(1, 6800, 'run'),
    view: 'running',
    shotStart: 6100,
    signals: ['bodyTravel', 'legs'],
    player: Array.from({ length: 12 }, (_, i) => legs(i)),
    startMs: 6800,
    endMs: 7900,
    confirmed: 7900
  })
  return dataFor(book, v)
}

test('a tracking shot needs background-relative travel, one identity and changing knees and feet', () => {
  const points = Array.from({ length: 8 }, (_, i) => {
    const p = legs(i)
    return { ...p, h: 334, w: 141, id: 4, u: p.x - p.pan[0], v: p.y, reach: i % 2 ? 0.32 : 0.08 }
  })
  assert.equal(trackingStride(points), true)
  for (const change of [
    (ps) => ps.forEach((p) => (p.u = p.x)),
    (ps) => ps.forEach((p) => (p.joints[20] = p.joints[22] - 91)),
    (ps) => ps.forEach((p) => (p.joints[16] = p.joints[18] - 12)),
    (ps) => ps.forEach((p) => (p.reach = 0.24)),
    (ps) => (ps[2].id = 2),
    (ps) => (ps[3].h = 240),
    (ps) => (ps[2].u += 160),
    (ps) => (ps[3].close = true),
    (ps) => ps.splice(3, 1)
  ]) {
    const ps = structuredClone(points)
    change(ps)
    assert.equal(trackingStride(ps), false, String(change))
  }
})
test('the unnamed track precedes the next caption and never awards a walk, pitch or player stat', () => {
  const d = parseArchive(JSON.stringify(example()))
  const g = deriveGame(d)
  assert.equal(g.freeBases.length, 1)
  const r = g.freeBases[0]
  assert.deepEqual(
    [r.batter, r.no, r.next, r.ms, r.at, r.known, r.runId, r.poses],
    ['한이준', '00', '박건우', 6800, 7250, 10000, 1, 12]
  )
  assert.equal(g.groups.length, 0)
  assert.equal(g.estimates.length, 0)
  const frames = collection(d)
  const stops = collectionStops(frames)
  assert.equal(stops.freeBases.length, 1)
  const f = frames[stops.freeBases[0]]
  assert.equal(f.known, 10000)
  assert.equal(f.counts.pitches, 0)
  const timeline = collectionMotions(d, frames)
  assert.equal(timeline.at(timeline.source(f, r.runId))[0].id, r.runId)
  assert.equal(
    frames.filter((t) => t.known < 10000).some((t) => t.items.some((i) => i.freeBase)),
    false
  )
  const original = scorecard(d, g)
  assert.deepEqual(
    original.turnReviews?.map((r) => [r.type, r.actionId, r.at, r.known]),
    [['freeBase', 1, 6800, 10000]]
  )
  d.analysis.vision.events = []
  const plain = scorecard(d)
  assert.equal(plain.freeBases, undefined)
  assert.equal(plain.turnReviews, undefined)
  assert.deepEqual(original.freeBases, [r])
  for (const key of ['confirmed', 'provisional', 'runs', 'final']) assert.deepEqual(original[key], plain[key])
})
test('a first-base light is insufficient across ads, delivery clues, motion loss or an inconsistent lineup', () => {
  for (const option of [
    { gap: 'advert' },
    { gap: 'black' },
    { gap: 'absent' },
    { gap: 'channelBreak' },
    { from: 1, to: 3 },
    { to: 5 },
    { tally: 19 },
    { counts: [0, 1, 1] },
    { counts: [0, 0, 2] }
  ]) {
    assert.deepEqual(deriveGame(example(option)).freeBases, [], JSON.stringify(option))
  }
  for (const change of [
    (d, e) => (e.review = 'reject'),
    (d, e) => e.player.forEach((p) => (p.pan = [0, 0])),
    (d, e) => e.player.forEach((p) => (p.joints[20] = p.joints[22] - 79)),
    (d, e) => e.player.splice(1, 6),
    (d) => (d.analysis.vision.losses = [{ start: 2400, ms: 3000, dropped: 16 }]),
    (d) => d.analysis.plays.push({ ms: 3000, play: null, previous: null, known: 5100 }),
    (d) => d.analysis.vision.events.unshift(action(2, 3500)),
    (d) => d.analysis.vision.events.unshift(action(2, 3500, 'repeat')),
    (d) => d.analysis.vision.events.unshift(action(2, 3500, 'finish')),
    (d) => d.analysis.lineup.push({ name: '한이준', slot: 4, no: '49', side: 'home' }),
    (d) => d.analysis.lineup.push({ name: '김도윤', slot: 'P', no: '54', side: 'away' }),
    (d) => (d.graphics.find((g) => g.field === 'bases').end -= 250)
  ]) {
    const d = example()
    change(d, d.analysis.vision.events[0])
    assert.deepEqual(deriveGame(d).freeBases, [], String(change))
  }
})
test('an observed bunt with an advancing runner and one more out is a question, never SH by default', () => {
  for (const [from, to, show] of [
    [1, 2, true],
    [2, 4, true],
    [3, 6, true],
    [1, 4, false],
    [2, 1, false]
  ]) {
    const d = estimateData({ field: true, from, to, outs: 1 })
    const v = d.analysis.vision
    v.events[0].shotStart = 1500
    v.events.push(
      {
        ...action(2, 2250, 'bunt', 1),
        signals: ['heldBat', 'batter'],
        shotStart: 1500,
        startMs: 2100,
        bat: Array.from({ length: 6 }, (_, i) => ({
          ms: 2114 + i * 34,
          x: 520,
          y: 235 + i,
          x2: 475,
          y2: 232 + i
        })),
        player: [0, 1, 2].map((i) => ({ ...legs(i), ms: 2114 + i * 100 }))
      },
      { ...action(3, 3100, 'inplay', 1), view: 'field' }
    )
    const { estimates } = deriveGame(parseArchive(JSON.stringify(d)))
    assert.equal(estimates[0].code, null)
    assert.equal(estimates[0].label.includes('희생번트 여부 확인'), show)
    assert.equal(scorecard(d).confirmed.pa, 0)
    v.events[1].review = 'reject'
    assert.equal(deriveGame(d).estimates[0].label.includes('번트'), false)
  }
})
test('the tool and the portable report play the movement from the no-pitch review entry', async (t) => {
  const { get, click, downloaded } = await loadTool(t)
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(example())])] } })
  const report = () => get('analysisTabs').querySelector('[data-view=report]').click()
  report()
  const link = get('reportSheets').querySelector('.videoBox button[data-source=unknown]')
  assert.match(link.textContent, /1루 점유 변화/)
  link.click()
  assert.equal(get('collectSource').value, '1')
  get('collectScope').value = 'turnReviews'
  get('collectScope').onchange()
  assert.equal(get('collectSource').value, '1')
  report()
  const panel = get('reportSheets').querySelector('.freeBaseEvidence')
  assert.match(panel.textContent, /투구 미관측 · 1루 점유 추가/)
  assert.match(panel.textContent, /2루 주자 → 1·2루 주자/)
  assert.match(panel.textContent, /이동 선수와 출루 사유 확인/)
  panel.querySelector('button').click()
  assert.equal(get('collectSource').value, '1')
  report()
  await click('saveReport')
  const page = new JSDOM(await downloaded(), { runScripts: 'dangerously' })
  t.after(() => page.window.close())
  const doc = page.window.document
  doc.querySelector('.videoBox button[data-source=unknown]').click()
  assert.match(doc.getElementById('title').textContent, /출루 사유 확인/)
  assert.ok(doc.getElementById('markers').childElementCount > 0)
  const scope = doc.getElementById('scope')
  scope.value = 'turnReviews'
  scope.onchange()
  assert.equal(doc.getElementById('position').textContent, '1 / 1')
  assert.ok(doc.getElementById('markers').childElementCount > 0)
  const buttons = doc.querySelectorAll('.freeBaseEvidence button')
  assert.equal(buttons.length, 3)
  buttons[0].click()
  assert.ok(doc.getElementById('markers').childElementCount > 0)
  buttons[1].click()
  assert.match(doc.body.textContent, /1루 점유/)
})
