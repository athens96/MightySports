import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createCanvas } from '@napi-rs/canvas'
import { DiamondTracker, firstPixel, fitLane } from '../engine/diamond.mjs'
import { approachingFirst, compactRun } from '../engine/field-players.mjs'
import { firstApproach } from '../public/park-scene.mjs'
import { checkFirstCrossing, crossingMarks } from './check-first-crossing.mjs'
import { loadTool } from './dom-fixture.mjs'
import { JSDOM } from 'jsdom'
import { RecordBook } from '../public/record.mjs'
import { action, dataFor, estimateData, feed } from './game-fixture.mjs'
import { deriveGame, scorecard } from '../public/game.mjs'
import { collection, collectionMotions, collectionStops } from '../public/collection.mjs'
import { parseArchive } from '../public/analysis.mjs'
function field(bag = 500, offset = 15, duplicate = false) {
  const c = createCanvas(960, 540).getContext('2d')
  c.fillStyle = '#4d963d'
  c.fillRect(0, 0, 960, 540)
  c.fillStyle = '#c78958'
  c.fillRect(0, 170, 960, 370)
  const y = (x) => 520 - 0.35 * x
  const line = (l, r, dy = 0) => {
    c.beginPath()
    c.moveTo(l, y(l) + dy)
    c.lineTo(r, y(r) + dy)
    c.lineWidth = 2.4
    c.strokeStyle = 'white'
    c.stroke()
  }
  line(216, 877)
  if (offset != null) line(307, 552, offset)
  c.fillStyle = '#e5e4cd'
  if (bag != null) c.fillRect(bag - 8, y(bag) - 8, 16, 6)
  if (duplicate) c.fillRect(542, y(550) - 8, 16, 6)
  return c.getImageData(0, 0, 960, 540).data
}
test('a distant bag is a separate observation from the end of chalk and resets at a cut', () => {
  const d = new DiamondTracker()
  const frame = (ms) => ({ ms, cut: false, clay: 0.45, grass: 0.3, dx: 0, dy: 0 })
  const p = field()
  assert.equal(d.update(frame(0), p), null)
  const fit = d.update(frame(100), p)
  assert.ok(d.small)
  const [x, y] = firstPixel(fit)
  assert.ok(Math.abs(x - 500) < 3 && Math.abs(y - 339) < 3)
  // When the feet obscure the short patch, a bright lane tip is farther away.
  assert.ok(firstPixel(fitLane(field(null)))[0] > 525)
  const held = d.update({ ...frame(177), dx: -6 }, field(null))
  assert.equal(held[0], fit[0] - 6)
  assert.equal(d.lastFit, 100)
  assert.equal(d.update({ ...frame(211), cut: true }, p), null)
  assert.equal(d.small, false)
  assert.equal(d.history.size, 0)
  for (const sample of [field(null), field(500, null), field(500, 15, true)]) {
    d.reset()
    d.update(frame(0), sample)
    d.update(frame(100), sample)
    assert.equal(d.small, false)
  }
})
test('a runner following the calibrated lane needs a single continuous ID; an outbound fielder cannot continue that run', () => {
  const diamond = fitLane(field())
  const [x, y] = firstPixel(diamond)
  const line = Array.from({ length: 9 }, (_, i) => ({
    ms: i * 100,
    id: 4,
    joints: Array(24).fill(3),
    x: Math.round(x - 135 + i * 11),
    foot: Math.round(y + 0.35 * (135 - i * 11)),
    diamond
  }))
  assert.ok(approachingFirst(line))
  for (const change of [{ id: 5 }, { joints: undefined }, { diamond: undefined }, { foot: 481 }]) {
    assert.ok(!approachingFirst(line.map((p, i) => (i === 4 ? { ...p, ...change } : p))))
  }
  assert.ok(!approachingFirst(line.map((p, i) => ({ ...line[8 - i], ms: p.ms }))))
  assert.ok(!approachingFirst(line.map((p) => ({ ...line[0], ms: p.ms }))))
  assert.ok(
    firstApproach([
      ...line,
      ...Array.from({ length: 5 }, (_, i) => ({
        ...line[0],
        ms: 900 + 100 * i,
        x: Math.round(x - 36 + 12 * i),
        foot: Math.round(y + 0.35 * (36 - 12 * i))
      }))
    ])
  )
})
test('long pre-roll from a pan does not halve the measured steps at the bag', () => {
  const path = Array.from({ length: 42 }, (_, i) => ({
    ms: 100 * i,
    joints: i < 8 ? null : [1],
    foot: 310,
    diamond: i >= 21 ? Array(7) : null
  }))
  let kept = []
  for (const p of path) {
    kept = compactRun(kept)
    kept.push(p)
    assert.ok(kept.length <= 36)
  }
  assert.equal(kept[0], path[0])
  assert.deepEqual(kept.slice(-21), path.slice(-21))
  assert.equal(kept.length, 36)
  assert.equal(compactRun(path.slice(0, 36).map((p) => ({ ...p, diamond: null }))).length, 18)
})
function crossing(kind = 'absent', returnCounts) {
  const book = new RecordBook()
  const board = { counts: [2, 1, 2], graphics: { bases: 0, pitchTally: 21 } }
  feed(book, 0, 1500, board)
  book.feed(1500, { kind })
  feed(book, 3000, 5750, { ...board, counts: returnCounts ?? board.counts })
  book.feed(5750, { kind: 'absent' })
  for (let ms = 6000; ms <= 7500; ms += 250) book.feed(ms, { kind: 'absent' })
  const v = estimateData({ field: true }).analysis.vision
  const [e] = v.events
  const path = (x) => Array.from({ length: 8 }, (_, i) => ({ ms: 1900 + i * 28, x: x + i * 2, y: 228 }))
  e.shotStart = 1720
  e.ball = path(456)
  e.player = path(350)
  const role = (x) => path(x).map((p) => ({ ...p, joints: Array(24).fill(3) }))
  e.platePlayers = { batter: role(502), catcher: role(461) }
  const sw = action(2, 2170, 'swing', 1)
  sw.signals = ['swingArc', 'batter']
  sw.player = path(507).map((p) => ({ ...p, ms: p.ms + 170 }))
  const cut = { ...action(3, 3210, 'inplay', 1), shotStart: 2900, view: 'field' }
  const diamond = fitLane(field()),
    [x, y] = firstPixel(diamond)
  const run = {
    ...action(4, 4900, 'run', 1),
    view: 'running',
    shotStart: 2900,
    signals: ['bodyTravel', 'firstLane'],
    startMs: 4900,
    endMs: 6200,
    confirmed: 6200,
    player: Array.from({ length: 14 }, (_, i) => {
      const t = 135 - 11 * i,
        foot = Math.round(y + 0.35 * t)
      return {
        x: Math.round(x - t),
        y: foot - 45,
        foot,
        ms: 4900 + 100 * i,
        diamond,
        joints: Array(24).fill(3)
      }
    })
  }
  const other = {
    ...run,
    id: 5,
    signals: ['bodyTravel', 'legs'],
    player: run.player.map((p) => ({ ...p, x: 355, foot: 369, diamond: undefined }))
  }
  v.events.push(sw, cut, run, other)
  return dataFor(book, v)
}
test('a missing overlay can lead to a review of first only after the route, never a putout', () => {
  const d = parseArchive(JSON.stringify(crossing()))
  const g = deriveGame(d),
    score = scorecard(d, g)
  assert.equal(g.turns[0].links[0].known, 3500)
  assert.deepEqual(g.groups[0].last.prior, {})
  assert.equal(score.confirmed.pa, 0)
  assert.equal(score.provisional.pa, 0)
  assert.equal(score.videoBox.rows[0].basis, 'unknown')
  assert.equal(score.videoBox.rows[0].code, undefined)
  const [r] = score.turnReviews
  assert.deepEqual(
    [r.type, r.pitchId, r.swingId, r.actionId, r.steps, r.at, r.known],
    ['firstApproach', 1, 2, 4, 14, 6100, 6200]
  )
  const frames = collection(d),
    stops = collectionStops(frames).turnReviews,
    m = collectionMotions(d, frames)
  assert.equal(stops.length, 1)
  const f = frames[stops[0]]
  assert.equal(f.known, 6200)
  assert.deepEqual(
    m.choices(f).map((c) => c.id),
    [4, 1, 2]
  )
  for (const c of m.choices(f)) {
    assert.ok(c.source.known <= r.known)
    assert.ok(m.at(c.source).some((e) => e.id === c.id))
    assert.ok(m.at(c.source).every((e) => e.confirmed <= c.source.known))
  }
  assert.ok(m.at(f).some((e) => e.id === 5))
  assert.ok(!frames.some((u) => u.known < r.known && u.items.some((i) => i.turnReview)))
})
test('ads, missing movement, contradictory roles or a replay cannot create a first base review', () => {
  const changed = crossing('absent', [1, 1, 1])
  assert.equal(changed.counts.length, 2)
  assert.ok(!scorecard(changed).turnReviews?.some((r) => r.type === 'firstApproach'))
  for (const kind of ['advert', 'frozen', 'review', 'channelBreak', 'black']) {
    assert.ok(!scorecard(crossing(kind)).turnReviews?.some((r) => r.type === 'firstApproach'))
  }
  for (const edit of [
    (d, v) => (v.losses = [{ start: 4000, ms: 4230, dropped: 5 }]),
    (d, v) => (v.events[3].uniform = { role: 'defense' }),
    (d, v) => (v.events[3].shotStart += 100),
    (d, v) => v.events[3].player.forEach((p) => delete p.diamond),
    (d, v) => (v.events[3].signals = ['bodyTravel']),
    (d, v) => (v.events[1].review = 'reject'),
    (d, v) => (v.events[3].review = 'reject'),
    (d, v) => v.events[0].ball.splice(0, 1),
    (d, v) => v.events.splice(3, 0, action(6, 4700, 'repeat')),
    (d, v) => (v.follow[0].fieldMs = 140),
    (d) => d.graphics.findLast((x) => x.field === 'pitchTally').value++,
    (d) => (d.graphics.findLast((x) => x.field === 'bases').value = 1)
  ]) {
    const d = crossing()
    edit(d, d.analysis.vision)
    assert.ok(!scorecard(d).turnReviews?.some((r) => r.type === 'firstApproach'), String(edit))
  }
})
test('first-base review in both reports opens the runner and offers the earlier pitch and swing', async (t) => {
  const { get, click, downloaded } = await loadTool(t)
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(crossing())])] } })
  const report = () => get('analysisTabs').querySelector('[data-view=report]').click()
  report()
  const button = get('reportSheets').querySelector('.videoBox button[data-source=unknown]')
  assert.match(button.textContent, /스윙 후 1루 접근/)
  button.click()
  assert.match(get('collectEvent').textContent, /포구와 판정 미확인/)
  assert.equal(get('collectSource').value, '4')
  assert.equal(get('collectSource').options.length, 3)
  report()
  await click('saveReport')
  const page = new JSDOM(await downloaded(), { runScripts: 'dangerously' })
  t.after(() => page.window.close())
  const doc = page.window.document
  doc.querySelector('.videoBox button[data-source=unknown]').click()
  const select = doc.getElementById('clipSource')
  assert.equal(select.value, '4')
  assert.deepEqual(
    [...select.options].map((o) => o.value),
    ['4', '1', '2']
  )
  for (const id of ['4', '1', '2']) {
    select.value = id
    select.onchange()
    assert.ok(doc.getElementById('markers').childElementCount > 0)
  }
})
test('the crossing audit cannot combine two IDs or award both people a single overlapping body', () => {
  const rows = crossingMarks()
  const raw = readFileSync(new URL('../../docs/broadcast/first-crossing.csv', import.meta.url))
  assert.equal(
    createHash('sha256').update(raw).digest('hex'),
    '19b3c2b38e8e444fd2285dc6d03e2799972bfeb1bbc3b80cb810e643bb7c0117'
  )
  const body = (id, key, subset = rows) => {
    const player = subset
      .filter((m) => m[key])
      .map((m) => ({
        x: m[key][0],
        y: m[key][1],
        ms: Math.round(m.frame / 0.03),
        joints: Array(24).fill(-1)
      }))
    return { kind: 'run', id, player, startMs: player[0].ms, endMs: player.at(-1).ms }
  }
  const a = body(1, 'runner'),
    b = body(2, 'other')
  assert.equal(checkFirstCrossing([a, b]).total, 34)
  assert.equal(checkFirstCrossing([a]).other.found, 0)
  assert.equal(
    checkFirstCrossing([body(3, 'runner', rows.slice(0, 7)), body(4, 'runner', rows.slice(7)), b]).runner
      .found,
    14
  )
  assert.equal(checkFirstCrossing([a, { ...b, id: 1 }]).total, 21)
})
