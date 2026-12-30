import test from 'node:test'
import { JSDOM } from 'jsdom'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { bannerText, CallBanner } from '../engine/call-banner.mjs'
import { plateEdit } from '../engine/plays.mjs'
import { validateVision, considered, countsFor, emptyVision } from '../public/observations.mjs'
import { FollowWindow } from '../public/follow.mjs'
import { markPreviews, previewMatches } from '../public/preview.mjs'
import { RecordBook } from '../public/record.mjs'
import { collection, collectionMotions, collectionStops } from '../public/collection.mjs'
import { deriveGame, scorecard } from '../public/game.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { replayScene } from '../public/park-scene.mjs'
import { measuredAt } from '../public/live.mjs'
import { reportPage } from '../public/report-page.mjs'
import { dataFor, action } from './game-fixture.mjs'

function ticker(label = 7, color = '#ff5619') {
  const ctx = createCanvas(960, 540).getContext('2d')
  ctx.fillStyle = '#254527'
  ctx.fillRect(0, 0, 960, 540)
  ctx.transform(1, 0, -0.16, 1, 260, 399)
  ctx.lineWidth = 27
  ctx.lineJoin = 'round'
  ctx.strokeStyle = color
  ctx.beginPath()
  if (label === 7) {
    ctx.moveTo(4, 11)
    ctx.lineTo(72, 11)
    ctx.lineTo(31, 99)
  } else ctx.rect(12, 13, 44, 70)
  ctx.moveTo(109, 0)
  ctx.lineTo(109, 99)
  ctx.moveTo(171, 5)
  ctx.lineTo(111, 61)
  ctx.moveTo(130, 43)
  ctx.lineTo(169, 97)
  ctx.stroke()
  return ctx.getImageData(0, 0, 960, 540).data
}

function pitch(id, ms, prep = 400) {
  const e = action(id, ms)
  e.startMs = e.shotStart = ms - prep
  e.endMs = e.confirmed = ms + 400
  const poses = (x, y) =>
    Array.from({ length: 1 + (prep + 300) / 100 }, (_, j) => ({
      x: x + j - prep / 100,
      y,
      ms: ms - prep + j * 100,
      joints: Array.from({ length: 24 }, (_, k) => (k % 2 ? y : x + k))
    }))
  e.player = poses(215, 278)
  e.platePlayers = { batter: poses(581, 268), catcher: poses(497, 288) }
  e.ball = Array.from({ length: 11 }, (_, j) => ({ x: 315 + j * 17, y: 201 + j + j * j, ms: ms + 33 * j }))
  return e
}
function fixture() {
  const v = emptyVision()
  v.events = [pitch(1, 2300), pitch(2, 8900), pitch(3, 15700), pitch(4, 42000, 1300)]
  v.stats.frames = 1320
  const book = new RecordBook()
  for (let ms = 0; ms <= 44000; ms += 250) book.feed(ms, { kind: 'visual' })
  return dataFor(book, v)
}
test('a short exposure track and a dissolve need their own minimum evidence on archive load', () => {
  const v = fixture().analysis.vision
  const p = v.events[0]
  p.signals = ['plate', 'plateFlight', 'fastArc']
  assert.ok(validateVision(v))
  const original = p.ball
  p.ball = original.slice(0, 5)
  assert.equal(validateVision(v), false)
  p.ball = original
  p.signals = ['plate', 'plateFlight', 'cutArrival', 'fadeArc']
  assert.equal(validateVision(v), false)
  p.shotStart = p.ms - 100
  p.player = p.player.filter((q) => q.ms >= p.shotStart)
  for (const k of ['batter', 'catcher'])
    p.platePlayers[k] = p.platePlayers[k].filter((q) => q.ms >= p.shotStart)
  p.startMs = p.shotStart
  assert.ok(validateVision(v))
  p.signals.splice(2, 1)
  assert.equal(validateVision(v), false)
})
test('a repeated large K is transcribed only after a measured pitch and does not manufacture an out or player', () => {
  const pixels = ticker()
  assert.deepEqual(bannerText(pixels), { code: 'totalK', count: 7 })
  assert.equal(bannerText(ticker(7, '#19d877')), undefined)
  const r = new CallBanner(),
    d = fixture(),
    v = d.analysis.vision,
    e = v.events[0]
  assert.equal(r.read(2630, pixels, undefined, 1900), undefined)
  for (const ms of [2700, 2770]) assert.equal(r.read(ms, pixels, e, 1900), undefined)
  r.reset()
  for (const ms of [2850, 2917]) assert.equal(r.read(ms, pixels, e, 1900), undefined)
  assert.equal(r.read(2983, pixels, e, 2600), undefined)
  const first = r.read(3050, pixels, e, 1900)
  assert.deepEqual(first, { pitchId: 1, at: 2850, confirmed: 3050, readings: 3, count: 7, code: 'totalK' })
  assert.equal(r.read(3120, pixels, e, 1900), undefined)
  const follow = new FollowWindow()
  assert.equal(
    follow.observe(v, { ms: 3050, camera: { start: 1900 }, view: 'plate', events: [], banner: first }),
    true
  )
  assert.equal(validateVision(v), true)
  const sc = scorecard(d)
  assert.equal(sc.banners[0].count, 7)
  assert.deepEqual(deriveGame(d).groups[0].pitches[0].banner, sc.banners[0])
  const frames = collection(d),
    stops = collectionStops(frames).banners
  assert.equal(stops.length, 1)
  assert.equal(frames[stops[0]].known, 3050)
  const dom = new JSDOM('')
  const previous = globalThis.document
  try {
    globalThis.document = dom.window.document
    assert.match(reportPage(parseArchive(JSON.stringify(d))), /탈삼진 누계 자막/)
  } finally {
    if (previous == null) delete globalThis.document
    else globalThis.document = previous
    dom.window.close()
  }
  assert.equal(deriveGame(d).turns.length, 0)
  assert.equal(sc.final.status, 'unknown')
})
test('an editorial call rejects forged timing, missing roles, a camera mismatch and an interruption', () => {
  const d = fixture(),
    v = d.analysis.vision
  const b = { pitchId: 1, at: 2900, confirmed: 3050, readings: 3, code: 'miss' }
  v.banners = [b]
  assert.ok(validateVision(v))
  for (const change of [
    { pitchId: 3 },
    { at: 3000 },
    { code: 'out' },
    { count: 1 },
    { readings: 1 },
    { readings: 4 },
    { confirmed: 5400 }
  ]) {
    v.banners = [{ ...b, ...change }]
    assert.equal(validateVision(v), false, JSON.stringify(change))
  }
  v.banners = [b, b]
  assert.equal(validateVision(v), false)
  v.banners = [b]
  v.events[0].hold = true
  assert.equal(deriveGame(d).banners.length, 0)
  delete v.events[0].hold
  d.spans = [
    { kind: 'visual', start: 0, end: 2800 },
    { kind: 'advert', start: 2800, end: 3260 },
    { kind: 'visual', start: 3260, end: 44000 }
  ]
  assert.equal(deriveGame(d).banners.length, 0)
  delete v.events[0].platePlayers.catcher
  assert.equal(validateVision(v), false)
})

test('an identical trajectory needs a matching mound, two rear players and more preparation in the later shot', () => {
  const { events } = fixture().analysis.vision
  const match = previewMatches(events)
  assert.equal(match.size, 1)
  assert.equal(match.get(1).pitchId, 4)
  assert.equal(match.get(1).points, 11)
  for (const change of [
    (e) => e.player.forEach((p) => (p.x += 35)),
    (e) => e.ball.forEach((p) => (p.x += 8)),
    (e) => e.platePlayers.batter.forEach((p) => (p.y -= 76)),
    (e) => e.platePlayers.catcher.forEach((p) => (p.x += 77)),
    (e) => e.player.splice(0, 11),
    (e) => e.ball.splice(6)
  ]) {
    const copy = structuredClone(events)
    change(copy[3])
    assert.equal(previewMatches(copy).size, 0)
  }
  assert.equal(previewMatches(events.slice(1)).size, 0)
})
test('a later full shot corrects only the teaser and its linked actions, and retains both evidence clips', () => {
  const d = fixture(),
    events = d.analysis.vision.events
  const swing = action(5, 2780, 'swing', 1),
    contact = action(6, 3050, 'contact', 1)
  contact.ball = [
    { ms: 3020, x: 518, y: 220 },
    { ms: 3050, x: 534, y: 200 },
    { ms: 3080, x: 550, y: 180 }
  ]
  const other = action(7, 9390, 'swing', 2)
  events.splice(1, 0, swing, contact)
  events.splice(4, 0, other)
  markPreviews(events)
  const frames = collection(d),
    last = frames.at(-1),
    motions = collectionMotions(d, frames)
  assert.equal(frames.at(-2).counts.swings, 2)
  assert.equal(frames.at(-2).counts.ball, 4)
  assert.equal(last.counts.swings, 1)
  assert.equal(last.counts.ball, 3)
  assert.equal(countsFor(events).swing, last.counts.swings)
  assert.equal(countsFor(events).ball, last.counts.ball)
  assert.deepEqual(
    motions.choices(last).map((c) => c.id),
    [4, 1]
  )
  assert.equal(motions.source(last, 1).known, 2700)
  assert.equal(motions.source(last, 4).known, 42400)
  swing.review = 'accept'
  assert.equal(collection(d).at(-1).counts.swings, 2)
  assert.equal(countsFor(events).swing, 2)
  events[0].review = 'accept'
  assert.equal(collection(d).at(-1).counts.ball, 5)
})
test('keep the initial pitch visible on the collection clock until the longer shot becomes known', () => {
  const d = fixture(),
    v = d.analysis.vision
  markPreviews(v.events)
  assert.ok(validateVision(v))
  const stored = parseArchive(JSON.stringify(d))
  const frames = collection(stored),
    stops = collectionStops(frames)
  assert.deepEqual(
    frames.map((f) => f.counts.pitches),
    [1, 2, 3, 3]
  )
  assert.equal(frames.at(-1).known, 42400)
  assert.deepEqual(stops.previews, [3])
  assert.equal(frames[0].items[0].action.preview, undefined)
  assert.equal(stored.scorecard.quality.previews[0].early, 1)
  assert.equal(considered(v.events[0]), false)
  assert.equal(countsFor(v.events).pitch, 3)
  assert.equal(deriveGame(d).groups.flatMap((g) => g.pitches).length, 3)
  v.events[0].review = 'accept'
  assert.equal(collection(d).at(-1).counts.pitches, 4)
  delete v.events[0].review
  v.events[0].preview.points++
  assert.equal(validateVision(v), false)
  markPreviews(v.events)
  v.events[3].player.forEach((p) => (p.x += 57))
  assert.equal(validateVision(v), false)
  markPreviews(v.events)
  assert.equal(validateVision(v), true)
  assert.equal(countsFor(v.events).pitch, 4)
})
test('a stationary advertising panel or only one player changing does not cut the camera', () => {
  const prior = pitch(1, 1000),
    p = { x: 260, y: 360, ms: 2150 },
    home = { x: 560, y: 300, ms: 2150 }
  const f = { ms: 2200, view: 'plate', field: true, plateSetup: true, delta: 15, moving: 0.2, dx: 0, dy: 0 }
  const sampler = { gray: new Uint8Array(960 * 540).fill(104), previous: new Uint8Array(960 * 540).fill(104) }
  const check = () => plateEdit(f, prior, [4, 5, 4, 3, 5], p, home, sampler)
  function patch(x, y, w, h) {
    for (let j = y; j < y + h; j++)
      for (let i = x; i < x + w; i++) sampler.previous[960 * j + i] = i & 8 ? 225 : 20
  }
  patch(0, 35, 940, 96)
  assert.equal(check(), false)
  patch(196, 289, 122, 119)
  assert.equal(check(), false)
  patch(485, 222, 170, 130)
  assert.equal(check(), true)
  f.dx = 5
  assert.equal(check(), false)
  f.dx = 0
  f.ms = 1350
  assert.equal(check(), false)
})
test('a ball hidden for four frames cannot leave a line through the batter during a forward or reverse seek', () => {
  const p = pitch(1, 1700)
  p.ball.splice(4, 4)
  for (const k of [10, 5, 3, 6, 7, 4, 8, 0, 7, 9]) {
    const ms = 1700 + k * 33
    const expected = k < 4 ? k + 1 : k < 8 ? 0 : k - 7
    assert.equal(replayScene([p], ms).ball.length, expected, k + ' 3D')
    assert.equal(measuredAt([p], ms).ball.length, expected, k + ' 2D')
  }
})
