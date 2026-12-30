import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { parseArchive } from '../public/analysis.mjs'
import { emptyVision, validateVision, countsFor } from '../public/observations.mjs'
import { collection, collectionStops, collectionMotions } from '../public/collection.mjs'
import { RecordBook } from '../public/record.mjs'
import { deriveGame } from '../public/game.mjs'
import { reportPage } from '../public/report-page.mjs'
import { replayScene } from '../public/park-scene.mjs'
import { finishPose } from '../engine/finish.mjs'
import { PlayDetector } from '../engine/plays.mjs'
import { action, dataFor, feed } from './game-fixture.mjs'
import { loadTool } from './dom-fixture.mjs'

const z = { x: 537, y: 229, h: 52, w: 38 }
function poses(mode = 'leg') {
  const rows = []
  for (let i = 0; i < 7; i++) {
    const ms = 1500 + i * 100,
      joints = Array(24).fill(-1)
    const leg = mode === 'leg'
    rows.push(
      {
        ms,
        id: 1,
        role: 'pitcher',
        x: leg ? 440 - i * 9 : 440 + Math.min(20, 10 * i),
        y: 291,
        w: i ? 65 : leg ? 145 : 95,
        h: leg || !i ? 164 : 187,
        joints,
        lean: i ? 0.04 : leg ? 0.2 : 0.11,
        head: 234 - i * 5,
        lift: leg ? 0.11 : 0.02,
        stride: 0.04,
        reach: 0.08
      },
      { ms, id: 2, role: 'catcher', x: 550, y: 243, h: 95, w: 90, joints },
      {
        ms,
        id: 3,
        role: 'batter',
        x: leg ? 610 : 610 - i * 5,
        y: 224,
        h: 135,
        w: 60,
        joints: joints.with(8, 599).with(9, leg ? 213 : i ? 223 : 180)
      }
    )
  }
  return rows
}
function detect(mode = 'leg', wideDelivery) {
  const d = new PlayDetector()
  d.shotStart = 1500
  d.ms = 2167
  Object.assign(d.outline, { zone: z, time: d.ms, known: d.ms })
  d.roles = { view: 'plate' }
  d.platePixels.frames = [{ ms: 1500 }]
  d.platePoses = poses(mode)
  d.changed = []
  d.wideDelivery = wideDelivery
  d.finishAfterCut(d.ms)
  d.finishAfterCut(d.ms + 33)
  return d.changed
}
function fixture() {
  const book = new RecordBook()
  feed(book, 0, 4750, { graphics: { pitchTally: 9 } })
  feed(book, 4750, 6750, { graphics: { mph: 84, pitchTally: undefined, pitcher: undefined } })
  feed(book, 6750, 11000, { graphics: { pitchTally: 10 } })
  const vision = emptyVision()
  vision.stats.frames = 330
  vision.events = detect()
  return dataFor(book, vision)
}

test('the three returning poses need a single track each and neither a pose nor radar can become a pitch', () => {
  for (const [mode, signal] of [
    ['leg', 'legRecovery'],
    ['hand', 'handRecovery']
  ]) {
    const input = poses(mode)
    const see = (p) => finishPose(p, z, 1500, 2167)
    assert.equal(see(input).signal, signal)
    for (const role of ['pitcher', 'batter', 'catcher']) {
      assert.equal(see(input.filter((p) => p.role !== role)), undefined)
      assert.equal(see(input.map((p, i) => (p.role !== role ? p : { ...p, id: i + 5 }))), undefined)
    }
    assert.equal(see(input.map((p) => ({ ...p, lean: 0 }))), undefined)
    const events = detect(mode)
    assert.equal(events.length, 1)
    const [e] = events
    assert.equal(e.kind, 'finish')
    assert.equal(e.ms, 1500)
    assert.equal(e.confirmed, 2167)
    assert.ok(validateVision({ ...emptyVision(), events }))
    const counts = countsFor(events)
    for (const k of ['pitch', 'swing', 'ball', 'field']) assert.equal(counts[k], 0)
    const shot = replayScene(events, 1900)
    assert.deepEqual(shot.people.map((p) => p.role).sort(), ['batter', 'catcher', 'pitcher'])
    assert.deepEqual(shot.ball, [])
    for (const patch of [
      { kind: 'pitch' },
      { platePlayers: undefined },
      { ball: [{ ms: 1500, x: 2, y: 2 }] },
      { shotStart: 1450 },
      { signals: ['plateReturn'] },
      { signals: ['plateReturn', signal, signal] }
    ])
      assert.ok(!validateVision({ ...emptyVision(), events: [{ ...e, ...patch }] }))
  }
})
test('post-cut check links speed and a later tally only at their own times, preserving empty pitch and speed totals', () => {
  const d = parseArchive(JSON.stringify(fixture()))
  const game = deriveGame(d)
  assert.equal(game.groups.length, 0)
  assert.equal(game.speeds.length, 0)
  assert.equal(game.auto.length, 0)
  const [r] = game.finishes
  assert.deepEqual([r.ms, r.confirmed, r.known, r.tally.known], [1500, 2167, 5250, 7250])
  assert.deepEqual(
    [r.value, r.tally.from, r.tally.value, r.pitcher, r.batter],
    [84, 9, 10, '김도윤', '한이준']
  )
  assert.deepEqual(d.scorecard.finishes, game.finishes)
  const frames = collection(d),
    s = collectionStops(frames),
    m = collectionMotions(d, frames)
  assert.deepEqual(
    s.finishes.map((i) => frames[i].known),
    [2167, 5250, 7250]
  )
  assert.equal(s.speeds.length, 0)
  for (const i of s.finishes) {
    const f = frames[i]
    assert.equal(m.source(f, r.id).known, 2167)
    assert.equal(f.counts.pitches, 0)
    assert.equal(f.counts.ball, 0)
    if (f.known < 7250) assert.doesNotMatch(JSON.stringify(f.items), /9 → 10/)
  }
})
test('review rejection, barriers, competing pitches, competing radar and changed half prevent matching', () => {
  for (const edit of [
    (d) => (d.analysis.vision.events[0].review = 'reject'),
    (d) => d.analysis.vision.events.push(action(2, 2600)),
    (d) => d.analysis.vision.events.push(action(3, 4000, 'repeat')),
    (d) => d.spans.push({ kind: 'advert', start: 2625, end: 3000 }),
    (d) => (d.graphics = d.graphics.filter((x) => x.field !== 'mph')),
    (d) =>
      d.graphics.push({ ...d.graphics.find((x) => x.field === 'mph'), at: 5300, confirmed: 5800, value: 79 }),
    (d) => d.graphics.push({ field: 'side', value: 'away', at: 4800, confirmed: 5200, end: 7050 })
  ]) {
    const d = fixture()
    edit(d)
    d.graphics.sort((a, b) => a.confirmed - b.confirmed)
    d.spans.sort((a, b) => a.start - b.start)
    assert.equal(deriveGame(d).finishes.length, 0)
  }
  const d = fixture()
  d.analysis.vision.events.push(action(3, 6250))
  assert.equal(deriveGame(d).finishes[0].tally, undefined)
})
test('the team panel, collection filter and downloaded report open the pose without a made-up flight', async (t) => {
  const { get } = await loadTool(t)
  const d = fixture()
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(d)])] } })
  get('analysisTabs').querySelector('[data-view=players]').click()
  get('teamChoice').querySelector('[data-team=home]').click()
  const b = get('playerTables').querySelector('.finishEvidence')
  assert.match(b.textContent, /84 mph/)
  b.querySelectorAll('button')[2].click()
  assert.match(get('collectTime').textContent, /07\.250/)
  assert.match(get('collectParkTime').textContent, /마무리 자세/)
  assert.match(get('collectEvent').textContent, /9 → 10/)
  get('collectScope').value = 'finishes'
  get('collectScope').onchange()
  assert.match(get('collectTotals').textContent, /누적 투구 0/)
  globalThis.document = b.ownerDocument
  t.after(() => {
    delete globalThis.document
  })
  const report = new JSDOM(reportPage(d), { runScripts: 'dangerously', url: 'file:///finish.html' })
  t.after(() => report.window.close())
  const doc = report.window.document
  doc.querySelectorAll('.finishEvidence button[data-evidence]')[1].click()
  assert.match(doc.getElementById('time').textContent, /05\.250/)
  assert.match(doc.getElementById('clipTime').textContent, /마무리 자세/)
  const filter = doc.getElementById('scope')
  filter.value = 'finishes'
  filter.onchange()
  assert.equal(filter.value, 'finishes')
})

test('two complementary angles describe one throw, with no fabricated flight or double credit for the finish', () => {
  const path = (x, y, step) =>
    Array.from({ length: Math.floor(1400 / step) + 1 }, (_, i) => ({
      x,
      y,
      ms: i * step,
      joints: Array(24).fill(-1)
    }))
  const shot = {
    pitch: path(481, 317, 100),
    batter: path(465, 413, 200),
    home: 486,
    at: 950,
    shotStart: 0,
    end: 1467
  }
  const events = detect('leg', shot)
  assert.deepEqual(
    events.map((e) => e.kind),
    ['pitch', 'finish']
  )
  const [p, f] = events
  assert.equal(f.related, p.id)
  assert.equal(p.confirmed, f.confirmed)
  assert.equal(countsFor(events).pitch, 1)
  assert.equal(countsFor(events).ball, 0)
  const check = (events) => validateVision({ ...emptyVision(), events })
  assert.ok(check(events))
  assert.ok(!check([p]))
  assert.ok(!check([p, { ...f, related: undefined }]))
  assert.ok(!check([{ ...p, backstopHome: 442 }, f]))
  assert.ok(!check([{ ...p, endMs: 1400 }, f]))
  assert.ok(!check([{ ...p, ball: [{ ms: 960, x: 471, y: 319 }] }, f]))
  for (const e of [detect('leg', { ...shot, home: 442 }), detect('hand', shot)]) {
    assert.deepEqual(
      e.map((a) => a.kind),
      ['finish']
    )
    assert.equal(countsFor(e).pitch, 0)
  }
  for (const at of [1050, 1600]) {
    const scene = replayScene(events, at)
    assert.ok(scene.people.find((b) => b.role === 'batter').x < 0)
    assert.equal(scene.people.filter((b) => b.role === 'pitcher').length, 1)
    assert.deepEqual(scene.ball, [])
  }
})
