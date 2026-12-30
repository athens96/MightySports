import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { RecordBook } from '../public/record.mjs'
import { calibrateEnding, makeTemplates, readBoard } from '../public/vision.mjs'
import { finalState, scorecard } from '../public/game.mjs'
import { collection, collectionMotions } from '../public/collection.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { emptyVision } from '../public/observations.mjs'
import { JSDOM } from 'jsdom'
import { loadTool } from './dom-fixture.mjs'
import { feed, dataFor } from './game-fixture.mjs'

const rows = [
  [1, 0, 1, 0, 0, 0, 0, 0, 0, 2, 10, 1],
  [0, 0, 0, 1, 0, 0, 1, 0, 1, 3, 8, 2]
]
const value = rows.map((r) => r.join('/')).join(',')
const end = { kind: 'score', endCard: true, away: 2, home: 3, graphics: { final: true, linescore: value } }
const ball = Array.from({ length: 7 }, (_, i) => ({ ms: 2000 + i * 100, x: 375 + i * 11, y: 224 + i * 4 }))
const player = Array.from({ length: 7 }, (_, i) => ({ ms: 3700 + i * 100, x: 445 + i * 10, y: 300 + i * 2 }))

function data(anonymous = false) {
  const book = new RecordBook()
  if (anonymous) {
    const base = { bases: 4, batter: null, pitcher: null, slot: null }
    feed(book, 0, 2500, { graphics: { ...base, pitchTally: 5 } })
    feed(book, 2500, 5250, { graphics: { ...base, mph: 90, pitchType: 'FF' } })
  } else feed(book, 0, 5250, { graphics: { bases: 4 } })
  const show = (a, b, v) => {
    for (let t = a; t < b; t += 250) book.feed(t, v)
  }
  show(5250, 11000, { kind: 'absent' })
  show(11000, 14000, end)
  show(14000, 19000, { kind: 'absent' })
  show(19000, 22000, end)
  show(22000, 22500, { kind: 'absent' })
  const vision = emptyVision()
  vision.stats.frames = 675
  vision.events = [
    {
      id: 1,
      kind: 'flight',
      ms: 2000,
      startMs: 2000,
      shotStart: 1850,
      endMs: 2600,
      confirmed: 2600,
      view: 'field',
      ball,
      player: [],
      signals: ['openField']
    },
    {
      id: 2,
      kind: 'run',
      ms: 3700,
      startMs: 3700,
      shotStart: 3320,
      endMs: 4300,
      confirmed: 4300,
      view: 'field',
      player,
      ball: [],
      signals: ['bodyTravel', 'legDrive']
    }
  ]
  return dataFor(book, vision)
}

test('a 12-column closing graphic must contain every numeric cell and agree with both separately sampled totals', () => {
  const ctx = createCanvas(1280, 720).getContext('2d')
  const box = (x, y, w, h) => [x / 1280, y / 720, w / 1280, h / 720]
  const boxes = {
    anchor: box(15, 335, 150, 52),
    linescore: box(200, 335, 768, 124),
    away: box(780, 340, 48, 52),
    home: box(780, 402, 48, 52)
  }
  const tm = makeTemplates(createCanvas)
  ctx.fillStyle = '#12334f'
  ctx.fillRect(0, 0, 1280, 720)
  ctx.fillStyle = 'white'
  ctx.font = '700 28px Arial'
  ctx.textAlign = 'center'
  ctx.fillText('FINAL', 86, 376)
  rows.forEach((r, y) => r.forEach((n, x) => ctx.fillText(String(n), 232 + x * 64, 376 + y * 62)))
  const board = calibrateEnding(ctx, boxes, tm)
  assert.equal(readBoard(ctx, board, tm).graphics.linescore, value)
  // Before the caption arrives the three middle innings overlap the
  // six slots used for the compact intermission card.
  const regular = {
    aspect: 1280 / 720,
    anchor: board.anchor,
    boxes: { anchor: box(12, 4, 160, 30), rhe: box(392, 335, 192, 124) }
  }
  assert.equal(readBoard(ctx, regular, tm).rhe, '0/0/0,1/0/0')
  const blank = { ...boxes, anchor: box(12, 4, 160, 30) }
  for (const mode of [{ closingFormats: [blank] }, { ending: { ...board, boxes: blank } }]) {
    const early = readBoard(ctx, { ...regular, ...mode }, tm)
    assert.equal(early.kind, 'absent')
    assert.equal(early.rhe, undefined)
    assert.equal(early.graphics?.final, undefined)
  }
  assert.throws(() => calibrateEnding(ctx, { ...boxes, home: box(720, 402, 50, 52) }, tm), /이닝별/)
  ctx.fillStyle = '#12334f'
  ctx.fillRect(716, 398, 48, 58)
  assert.equal(readBoard(ctx, board, tm).kind, 'unreadable')
  ctx.fillStyle = 'white'
  ctx.fillText('2', 744, 438)
  assert.equal(readBoard(ctx, board, tm).kind, 'unreadable')
})

test('the final inning table adds a late score only after repeated checks, without inventing a pitch or credit', () => {
  const d = parseArchive(JSON.stringify(data()))
  assert.deepEqual(
    d.graphics.filter((g) => g.field === 'linescore').map((g) => g.value),
    [value, value]
  )
  assert.equal(d.events.length, 1)
  assert.equal(d.events[0].home, 2)
  const s = scorecard(d)
  assert.equal(s.final.status, 'caption')
  assert.equal(s.final.winner, 'home')
  assert.deepEqual(s.final.score, [2, 3])
  assert.equal(s.final.walkOff.play.batter, '한이준')
  assert.equal(s.final.walkOff.play.pitch, undefined)
  assert.equal(s.runs.reconciled.scores.home[9], 1)
  assert.equal(s.runs.reconciled.remaining.home, 0)
  assert.equal(s.provisional.pa, 0)
  assert.equal(s.confirmed.pa, 0)
  const frames = collection(d)
  const closing = frames.find((f) => f.items.some((item) => item.walkOff))
  assert.equal(closing.known, 20500)
  assert.ok(frames.filter((f) => f.known < 20500).every((f) => f.board.score?.[1] !== 3))
  assert.equal(closing.counts.pitches, 0)
  assert.deepEqual(closing.board.score, [2, 3])
  const motion = collectionMotions(d, frames)
  assert.deepEqual(
    motion.choices(closing).map((o) => o.id),
    [1, 2]
  )
  assert.deepEqual(
    motion.at(motion.source(closing, 2)).map((e) => e.id),
    [2]
  )
  d.endConfirmedByUser = true
  assert.equal(finalState(d).status, 'confirmed')
  assert.deepEqual(collection(d).at(-1).board.score, [2, 3])
})

test('without identified players, a runner at third, pitch overlays, ball and run are all required for a team-only verdict', () => {
  const d = parseArchive(JSON.stringify(data(true)))
  const s = scorecard(d)
  assert.deepEqual(s.final.score, [2, 3])
  assert.equal(s.final.walkOff.play.radar, 3000)
  assert.equal(s.final.walkOff.play.batter, undefined)
  assert.equal(s.final.walkOff.play.pitcher, undefined)
  assert.equal(s.provisional.pa, 0)
  const rows = collection(d)
  const last = rows.find((f) => f.items.some((t) => t.walkOff))
  assert.match(last.items[0].text, /타자 미확인.*구속·구종/)
  assert.equal(last.known, 20500)
  assert.ok(rows.filter((f) => f.known < last.known).every((f) => f.board.score?.[1] !== 3))
  for (const field of ['pitchTally', 'mph', 'pitchType', 'bases']) {
    const missing = structuredClone(d)
    missing.graphics = missing.graphics.filter((g) => g.field !== field)
    assert.equal(finalState(missing).status, 'open')
  }
  const second = structuredClone(d)
  second.graphics.find((g) => g.field === 'bases').value = 2
  assert.equal(finalState(second).status, 'open')
  for (const kind of ['run', 'flight']) {
    const miss = structuredClone(d)
    miss.analysis.vision.events = miss.analysis.vision.events.filter((e) => e.kind !== kind)
    assert.equal(finalState(miss).status, 'open')
  }
})

test('incomplete evidence, later pitching, changed runners, ads and disagreements each block a walk-off inference', () => {
  for (const change of [
    (d) => d.graphics.pop(),
    (d) => (d.graphics.at(-1).value = value.replace('3/8/2', '3/9/2')),
    (d) => (d.graphics.at(-1).end = 19750),
    (d) => (d.events[0].inning = 8),
    (d) => (d.events[0].home = 1),
    (d) => (d.graphics.find((g) => g.field === 'bases').value = 0),
    (d) => (d.graphics.find((g) => g.field === 'side').value = 'away'),
    (d) => (d.analysis.vision.events[0].review = 'reject'),
    (d) => (d.analysis.vision.events[1].review = 'reject'),
    (d) => d.analysis.vision.events.push({ kind: 'pitch', ms: 22220 }),
    (d) => (d.spans.find((s) => s.start === 5250).kind = 'advert'),
    (d) => (d.spans.find((s) => s.start === 14000).kind = 'manual'),
    (d) => d.spans.push({ start: 22001, end: 22250, kind: 'active', event: 0 })
  ]) {
    const d = data()
    change(d)
    assert.equal(finalState(d).status, 'open', change.toString())
  }
  const invalid = data()
  invalid.graphics.at(-1).value = value.replace('2/10', '6/10')
  assert.throws(() => parseArchive(JSON.stringify(invalid)))
})

test('review and standalone report show the closing score and open separate observed ball and running evidence', async (t) => {
  const { get, click, downloaded } = await loadTool(t)
  await click('analysisToggle')
  const d = data()
  const file = new Blob([JSON.stringify(d)])
  await get('analysisFile').onchange({ target: { files: [file] } })
  get('analysisTabs').querySelector('[data-view=report]').click()
  assert.match(get('analysisTitle').textContent, /2 – 3/)
  assert.match(get('archiveFinal').textContent, /2 대 3/)
  const panel = get('reportSheets').querySelector('.closingEvidence')
  assert.equal(panel.querySelectorAll('button').length, 4)
  assert.match(panel.textContent, /한이준/)
  await click('saveReport')
  const html = await downloaded()
  const doc = new JSDOM(html, { runScripts: 'dangerously' })
  t.after(() => doc.window.close())
  const page = doc.window.document
  assert.match(page.querySelector('h1').textContent, /2 – 3/)
  const links = page.querySelectorAll('.closingEvidence button')
  assert.equal(links.length, 4)
  links[0].click()
  assert.match(page.getElementById('board').textContent, /2 – 3/)
  assert.match(page.getElementById('trail').textContent, /종료 추정/)
  const sources = page.getElementById('clipSource')
  assert.equal(sources.options.length, 2)
  assert.equal(sources.selectedIndex, 0)
  links[1].click()
  assert.equal(sources.selectedIndex, 1)
  links[2].click()
  assert.match(page.getElementById('trail').textContent, /종료 이닝표/)
})
