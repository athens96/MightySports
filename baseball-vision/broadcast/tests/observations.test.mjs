import test from 'node:test'
import assert from 'node:assert/strict'
import {
  actionTracks,
  afterPitch,
  countsFor,
  considered,
  contextualPitch,
  statusOf,
  emptyVision,
  pitchSequences,
  sequenceTitle,
  validateVision
} from '../public/observations.mjs'
import { parseArchive, videoFlow } from '../public/analysis.mjs'
import { RecordBook } from '../public/record.mjs'
import { PlayDetector } from '../engine/plays.mjs'
import { measuredAt } from '../public/live.mjs'
import { indexReport } from '../public/time-index.mjs'

test('a post-cut flight survives the last unsampled fraction of a blackout only for its initial pose', () => {
  const e = {
    kind: 'pitch',
    view: 'plate',
    startMs: 1133,
    ms: 1410,
    endMs: 1590,
    player: [{ ms: 1133 }, { ms: 1333 }],
    ball: [{ ms: 1410 }, { ms: 1443 }, { ms: 1477 }]
  }
  const blocked = (kind, event = e, end = 1250) =>
    indexReport({ spans: [{ start: 1000, end, kind }] }).blocked(event)
  for (const kind of ['black', 'frozen']) {
    assert.equal(blocked(kind), false)
    assert.equal(blocked(kind, { ...e, startMs: 900, player: [{ ms: 900 }, { ms: 1333 }] }), true)
    assert.equal(blocked(kind, { ...e, ms: 1180 }), true)
    assert.equal(blocked(kind, { ...e, ball: [{ ms: 1190 }, ...e.ball] }), true)
    assert.equal(blocked(kind, { ...e, ball: [] }), true)
    assert.equal(blocked(kind, e, 1400), true)
  }
  for (const kind of ['manual', 'gap', 'advert', 'review']) assert.equal(blocked(kind), true)
})

test('the simulator reveals measured points only at their timestamps and clears old traces', () => {
  const pitch = action('pitch', 1, 1000)
  pitch.ball = [
    { x: 25, y: 35, ms: 1000 },
    { x: 50, y: 55, ms: 1060 }
  ]
  assert.equal(measuredAt([pitch], 800).paths.length, 0)
  assert.equal(measuredAt([pitch], 950).paths[0].points.length, 1)
  assert.deepEqual(measuredAt([pitch], 1040).ball, [pitch.ball[0]])
  assert.deepEqual(measuredAt([pitch], 1060).ball, pitch.ball)
  assert.deepEqual(measuredAt([pitch], 1700).ball, [])
  assert.deepEqual(measuredAt([pitch], 1700).paths, [])
})

function action(kind, id, ms, related) {
  const player = [
    { x: 304, y: 285, ms: ms - 100 },
    { x: 328, y: 296, ms }
  ]
  return {
    kind,
    id,
    ms,
    startMs: ms - 100,
    endMs: ms + 120,
    confirmed: ms + 170,
    view: 'plate',
    signals: ['plate'],
    ball: [],
    player,
    related
  }
}
function report() {
  const vision = emptyVision()
  Object.assign(vision.stats, { frames: 60, fieldFrames: 47, poseFrames: 14 })
  vision.events = [action('pitch', 1, 1000), action('swing', 2, 1230, 1)]
  const book = new RecordBook()
  for (let at = 0; at <= 3000; at += 250) {
    book.feed(at, { kind: 'score', away: 0, home: 0, inning: 1, counts: [0, at < 1500 ? 0 : 1, 0] })
  }
  return { ...book.report(), analysis: { vision, plays: [], tracks: [] } }
}

test('warmups and pitching replays under a totals card stay reversible without penalizing motion-only video', () => {
  const pitch = { ...action('pitch', 1, 4200), view: 'mound', signals: ['arms', 'stride', 'followThrough'] }
  const absent = [{ kind: 'absent', start: 1000, end: 4500 }]
  const held = contextualPitch(pitch, absent)
  assert.equal(considered(held), false)
  assert.equal(statusOf(held), '투구 집계 보류')
  assert.equal(countsFor([held]).pitch, 0)
  assert.ok(validateVision({ ...emptyVision(), events: [held] }))
  assert.equal(countsFor([{ ...held, review: 'accept' }]).pitch, 1)
  assert.equal(countsFor([{ ...held, review: 'reject' }]).pitch, 0)
  assert.equal(pitch.signals.includes('isolated'), false)
  for (const span of [
    { kind: 'active', start: 0 },
    { kind: 'visual', start: 0 },
    { kind: 'absent', start: 4000 }
  ])
    assert.ok(considered(contextualPitch(held, [span])))
  const delivery = { ...pitch, view: 'plate', ball: [{ ms: 4200, x: 430, y: 230 }] }
  const card = { field: 'rhe', confirmed: 4000, end: 4600 }
  assert.ok(considered(contextualPitch(delivery, absent)))
  assert.ok(
    considered(contextualPitch({ ...delivery, ball: [], platePlayers: { batter: pitch.player } }, absent))
  )
  assert.ok(!considered(contextualPitch(delivery, absent, [card])))
  assert.ok(considered(contextualPitch(delivery, absent, [{ ...card, confirmed: 4260 }])))
  assert.ok(considered(contextualPitch(delivery, absent, [{ ...card, end: 4200 }])))
})

test('long sideways movement with a short level streak is held only while the calibrated score bug is absent', () => {
  const pts = Array.from({ length: 8 }, (_, i) => ({ ms: 3950 + i * 50, x: 140 + 23 * i, y: 310 + (i % 3) }))
  const e = {
    ...action('pitch', 1, 4200),
    view: 'plate',
    player: pts,
    signals: ['plate', 'plateFlight', 'platePixels'],
    ball: pts.map((p, i) => ({ ...p, x: 430 + 5 * i, ms: p.ms + 250, y: 156 + (i % 2) }))
  }
  const absent = [{ kind: 'absent', start: 4080, end: 5000 }]
  const held = contextualPitch(e, absent)
  assert.ok(held.signals.includes('lateral'))
  assert.equal(considered(held), false)
  assert.equal(considered({ ...held, review: 'accept' }), true)
  assert.equal(considered(contextualPitch(held, [{ kind: 'visual', start: 0 }])), true)
  assert.equal(considered(contextualPitch(held, [{ kind: 'active', start: 0 }])), true)
  for (const ball of [
    e.ball.map((p, i) => ({ ...p, y: p.y + 6 * i })),
    e.ball.map((p) => ({ ...p, x: 950 - p.x })),
    e.ball.map((p, i) => ({ ...p, x: 350 + 20 * i }))
  ])
    assert.equal(considered(contextualPitch({ ...held, ball }, absent)), true)
})

test('actions remain distinct from official records and subsequent changes to the lamps', () => {
  const d = report()
  const pitch = d.analysis.vision.events[0]
  assert.equal(afterPitch(pitch, d), '이후 점수판 · 스트라이크 증가')
  assert.equal(afterPitch(d.analysis.vision.events[1], d), '')
  const sequence = videoFlow(d).filter((e) => e.kind === 'action')
  assert.deepEqual(
    sequence.map((e) => [e.ms, e.title]),
    [
      [1000, '투구'],
      [1230, '스윙']
    ]
  )
  assert.equal(sequence[0].action.confirmed, 1170)
  assert.equal(d.analysis.plays.length, 0)
  d.counts[1].values = [1, 0, 0]
  assert.match(afterPitch(pitch, d), /볼 증가/)
  d.counts[1].values = [0, 0, 1]
  assert.match(afterPitch(pitch, d), /아웃 증가/)
  d.counts[1].values = [2, 1, 0]
  assert.equal(afterPitch(pitch, d), '')
})

test('corroborating changes never cross an ad, input gap, replay or another pitch', () => {
  for (const kind of ['advert', 'gap', 'manual', 'black', 'frozen', 'review', 'unreadable', 'absent']) {
    const d = report()
    d.spans.push({ start: 1280, end: 1480, kind })
    assert.equal(afterPitch(d.analysis.vision.events[0], d), '')
  }
  for (const kind of ['pitch', 'repeat']) {
    const d = report()
    d.analysis.vision.events.push(action(kind, 3, 1340))
    assert.equal(afterPitch(d.analysis.vision.events[0], d), '')
  }
  const d = report()
  const pitch = d.analysis.vision.events[0]
  pitch.review = 'reject'
  assert.equal(afterPitch(pitch, d), '')
  delete pitch.review
  d.counts = []
  d.events.push({ type: 'resync', at: 1690, confirmed: 2150, away: 1, home: 0 })
  assert.equal(afterPitch(pitch, d), '')
  d.events.at(-1).type = 'score'
  assert.match(afterPitch(pitch, d), /점수 1–0/)
})

test('an excluded play drops out of its sequence, automatic paths and totals, but stays reviewable', () => {
  const d = report()
  const v = d.analysis.vision
  v.events.push(
    action('contact', 3, 1370, 1),
    action('inplay', 4, 1660, 1),
    action('throw', 5, 2210, 1),
    action('repeat', 6, 2620, 1)
  )
  v.events[2].review = 'reject'
  v.events[0].review = 'accept'
  assert.equal(sequenceTitle(pitchSequences(v).get(1)), '투구 → 스윙 → 타석 밖 화면 전환 → 송구')
  assert.deepEqual(countsFor(v.events), { pitch: 1, swing: 1, bunt: 0, ball: 0, field: 2, total: 4, checked: 1 })
  assert.equal(actionTracks(v).length, 4)
  assert.equal(videoFlow(d).filter((e) => e.kind === 'action').length, 6)
  v.events[0].review = 'reject'
  assert.equal(pitchSequences(v).size, 0)
})

test('archive checks event timing, links, signal names, dimensions and joint coordinates', () => {
  const d = report(),
    v = d.analysis.vision
  v.events[0].player[0].joints = Array(24).fill(-1)
  assert.ok(validateVision(v))
  assert.deepEqual(parseArchive(JSON.stringify(d)).analysis.vision, JSON.parse(JSON.stringify(v)))
  for (const mutate of [
    (a) => (a.events[1].related = 3),
    (a) => (a.events[1].id = 1),
    (a) => (a.events[0].view = 'bad'),
    (a) => (a.events[0].player[0].joints[0] = 2),
    (a) => (a.events[0].player[0].joints[0] = 960),
    (a) => (a.events[1].signals = ['arbitrary']),
    (a) => (a.events[1].signals = []),
    (a) => (a.events[1].endMs = 6400),
    (a) => (a.events[0].player[1].ms = 900),
    (a) => (a.events[0].ball = [{ x: 960, y: 190, ms: 1000 }]),
    (a) => a.events.reverse(),
    (a) => delete a.stats.poseFrames,
    (a) => (a.stats.poseFrames = 66)
  ]) {
    const copy = structuredClone(d)
    mutate(copy.analysis.vision)
    assert.throws(() => parseArchive(JSON.stringify(copy)), /검증기/)
  }
})

test('after an interruption a similar pitch starts a new observation and keeps no trajectory', async () => {
  const detector = new PlayDetector()
  detector.ms = 500
  detector.changed = []
  detector.pitch([], ['plate'])
  assert.equal(detector.shotPitch.id, 1)
  const blocked = await detector.scan(650, null, 'advert')
  assert.deepEqual(blocked.events, [])
  assert.equal(detector.shotPitch, null)
  assert.equal(detector.lastPitch, null)
  assert.equal(detector.fieldParent, null)
  detector.ms = 900
  detector.pitch([], ['plate'])
  assert.equal(detector.shotPitch.id, 2)
  assert.ok(!detector.shotPitch.related)
})
