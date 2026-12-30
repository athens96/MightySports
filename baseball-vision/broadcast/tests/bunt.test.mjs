import { JSDOM } from 'jsdom'
import test from 'node:test'
import assert from 'node:assert/strict'
import { heldBat, plateTint } from '../engine/bunt.mjs'
import { gameData } from './game-fixture.mjs'
import { countsFor, validateVision, visibleEvents } from '../public/observations.mjs'
import { collection, collectionStops } from '../public/collection.mjs'
import { scorecard } from '../public/game.mjs'
import { replayScene, LiveScene } from '../public/park-scene.mjs'
import { measuredAt } from '../public/live.mjs'
import { sampleMoments } from '../public/sim-source.mjs'
import { loadTool } from './dom-fixture.mjs'

function posture(dir = -1, mode = 'move') {
  const d = gameData()
  const events = d.analysis.vision.events
  const p = events[0],
    x = 480 - 100 * dir,
    y = 244
  const pose = (ms, x) => ({
    ms,
    x,
    y,
    joints: [
      x - 8,
      200,
      x + 8,
      200,
      x - 16,
      211,
      x + 16,
      211,
      x - 20,
      222,
      x + 20,
      222,
      x - 9,
      247,
      x + 9,
      247,
      x - 11,
      276,
      x + 11,
      276,
      x - 13,
      320,
      x + 13,
      320
    ]
  })
  p.shotStart = 500
  p.platePlayers = {
    batter: [900, 1000, 1100].map((t) => pose(t, x)),
    catcher: [pose(900, 480), pose(1000, 480)]
  }
  const frames = []
  for (let i = -9; i <= 15; i++) {
    const ms = 1000 + Math.round((i * 1000) / 30)
    const pixels = new Uint8Array(960 * 280).fill(57)
    if (mode !== 'flash' || i === 3) {
      const y = mode === 'fixed' ? 213 : 209 + i * 2
      for (let dx = 23; dx < 83; dx++) {
        const row = y - Math.round(dx * 0.14)
        for (let yy = row - 2; yy <= row + 2; yy++) pixels[(yy - 80) * 960 + x + dir * dx] = 209
      }
    }
    if (mode === 'screen')
      for (let yy = 139; yy < 274; yy++)
        for (let xx = 89; xx < 175; xx++) pixels[(yy - 80) * 960 + x + dir * xx] = i % 2 ? 220 : 50
    frames.push({ ms, x: 0, y: 0, pixels })
  }
  const res = heldBat(p, frames, 80)
  if (res)
    events.splice(1, 0, {
      id: 8,
      kind: 'bunt',
      ms: res.ms,
      shotStart: p.shotStart,
      startMs: 900,
      endMs: 1500,
      confirmed: 1500,
      view: 'plate',
      signals: ['batter', 'heldBat'],
      related: p.id,
      player: res.track,
      ball: [],
      bat: res.bat
    })
  return { d, res, events, p, frames }
}

test('a bunt needs the bat over time, the visible pair and an incoming ball on either side', () => {
  for (const dir of [-1, 1]) {
    const { res, p, frames } = posture(dir)
    assert.ok(res.bat.length >= 6)
    assert.ok(res.bat.every((q) => Math.sign(q.x2 - q.x) === dir && frames.some((f) => f.ms === q.ms)))
    assert.ok(res.bat.some((q) => q.ms === res.ms))
    assert.equal(heldBat({ ...p, ball: p.ball.slice(1) }, frames, 80), undefined)
    assert.equal(heldBat({ ...p, platePlayers: { batter: p.platePlayers.batter } }, frames, 80), undefined)
    assert.equal(
      heldBat(
        p,
        frames.map((f) => ({ ...f, clock: 0 })),
        80
      ),
      undefined
    )
    for (const mode of ['fixed', 'screen', 'flash']) assert.equal(posture(dir, mode).res, undefined, mode)
  }
})
test('a plate crop keeps red contrast without a copy of the source color image', () => {
  const frame = new Uint8ClampedArray(960 * 540 * 4)
  const set = (x, y, r, g, b) => frame.set([r, g, b, 255], (x + 960 * y) * 4)
  set(413, 217, 135, 55, 39)
  set(414, 217, 80, 80, 80)
  const a = plateTint(frame)
  assert.equal(Math.max(...a.subarray(81100, 86000)), 188)
  assert.equal(a[(217 - 84) * 624 + 414 - 168], 100)
  frame.fill(0)
  assert.equal(a[(217 - 84) * 624 + 413 - 168], 188)
  assert.equal(plateTint(frame, a), a)
  assert.equal(a[(217 - 84) * 624 + 413 - 168], 100)
})

test('a stripe above the visible grip is not a held bat', () => {
  for (const dir of [-1, 1]) {
    const { p, res, frames } = posture(dir)
    assert.ok(res)
    for (const pose of p.platePlayers.batter) {
      pose.joints[8] = res.bat[0].x
      pose.joints[9] = 259
      pose.joints[10] = pose.joints[11] = -1
    }
    assert.equal(heldBat(p, frames, 80), undefined)
  }
})
test('an archive cannot credit a second swing or inject an unrelated bat', () => {
  const { d, events } = posture()
  assert.ok(validateVision(d.analysis.vision))
  for (const alter of [
    (e) => delete e[1].bat,
    (e) => e[1].bat.splice(5),
    (e) => (e[1].bat[2].ms = e[1].bat[1].ms),
    (e) => (e[1].bat[2].x = 960),
    (e) => (e[1].bat[2].y2 = 500),
    (e) => (e[1].bat[0].x2 = e[1].bat[0].x),
    (e) => (e[1].bat[2] = null),
    (e) => (e[1].player = []),
    (e) => (e[1].related = 2),
    (e) => (e[1].shotStart = 100),
    (e) => (e[0].bat = e[1].bat),
    (e) => (e[0].platePlayers.catcher = undefined),
    (e) => (e[1].signals = ['batter']),
    (e) => (e[3].related = 1),
    (e) => (e[1].kind = 'swing')
  ]) {
    const v = structuredClone(d.analysis.vision)
    alter(v.events)
    assert.equal(validateVision(v), false, alter.toString())
  }
  const c = countsFor(events)
  assert.equal(c.bunt, 1)
  assert.equal(c.swing, 2)
})
test('a measured bat changes the replay pose only during the same shot and stays separate from the ball', () => {
  const { events, res } = posture(),
    [p, b] = events,
    at = res.ms
  const track = sampleMoments([p, b])
  assert.deepEqual(
    track.bat.map((r) => r.ms),
    b.bat.map((r) => r.ms)
  )
  assert.equal(track.ball.length, p.ball.length)
  assert.equal(sampleMoments([b], [{ start: 1000, end: 1300, kind: 'advert' }]).bat.length, 0)
  const pose = (at, all = [p, b]) => replayScene(all, at).people.find((q) => q.role === 'batter')
  assert.equal(pose(at).bunt.ms, at)
  assert.ok(pose(at).bunt.tilt > 0)
  assert.equal(pose(b.bat[0].ms - 1)?.bunt, undefined)
  assert.equal(pose(b.bat.at(-1).ms + 34)?.bunt, undefined)
  assert.equal(pose(at, [p, { ...b, review: 'reject' }])?.bunt, undefined)
  assert.equal(pose(at, visibleEvents([p, b], [{ start: 1033, end: 1200, kind: 'advert' }], at)), undefined)
  assert.equal(measuredAt([p, b], at).bat.ms, at)
  assert.equal(
    measuredAt(
      [p, b, { shotStart: at, startMs: at, ms: at, endMs: at, kind: 'inplay', ball: [], player: [] }],
      at
    ).bat,
    undefined
  )
  const live = new LiveScene()
  const frame = (ms, announced) =>
    live.update({
      ms,
      view: 'plate',
      camera: { start: 500 },
      people: [{ id: 3, role: 'batter', x: 540, y: 168, w: 80, h: 151 }],
      ball: [],
      events: announced ? [b] : []
    })
  for (let i = 900; i < 1500; i += 100) assert.ok(!frame(i, false).people.some((q) => q.bunt))
  assert.equal(frame(1500, true).people[0].bunt.ms, 1200)
  assert.deepEqual(live.update({ ms: 1533, view: 'blocked' }).people, [])
})
test('only confirmed bat samples enter the ledger, never a second pitch or a sacrifice hit', () => {
  const { d, events, res } = posture()
  const sc = scorecard(d)
  const first = sc.plateLog[0].pitches[0]
  assert.equal(first.swing, undefined)
  assert.deepEqual(first.bunt, { ms: res.ms, known: 1500, samples: res.bat.length })
  const row = sc.movements.home.find((q) => q.name === '한이준')
  assert.deepEqual([row.pitches, row.swings, row.bunts, row.contact], [2, 1, 1, 0])
  assert.equal(sc.confirmed.pa, 0)
  assert.ok(sc.plateLog.every((r) => r.outcome.code !== 'SH'))
  const frames = collection(d)
  const s = collectionStops(frames)
  assert.equal(s.bunts.length, 1)
  assert.equal(frames[s.bunts[0]].known, 1500)
  assert.equal(frames[s.bunts[0] - 1].counts.bunts, 0)
  assert.equal(frames[s.bunts[0]].counts.bunts, 1)
  assert.equal(frames[s.bunts[0]].counts.swings, 0)
  events[1].review = 'reject'
  assert.equal(collectionStops(collection(d)).bunts.length, 0)
  assert.equal(scorecard(d).plateLog[0].pitches[0].bunt, undefined)
})

test('the ledger, collection, simulator and portable report reach the same measured bunt', async (t) => {
  const { get, click, downloaded } = await loadTool(t)
  const { d, res } = posture()
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(d)])] } })
  get('analysisTabs').querySelector('[data-view=players]').click()
  get('teamChoice').querySelector('[data-team=home]').click()
  const row = get('playerTables').querySelector('.plateLedger details')
  row.open = true
  assert.match(row.textContent, /한이준 #00.*스윙 1.*번트 자세 1/)
  const btn = [...row.querySelectorAll('.swingStep')].find((b) => b.textContent.includes('번트 자세'))
  btn.click()
  assert.match(get('collectTime').textContent, /01\.500/)
  assert.match(get('collectTotals').textContent, /스윙 0 · 번트 자세 1/)
  assert.match(get('collectParkField').getAttribute('aria-label'), /번트 자세/)
  get('collectScope').value = 'bunts'
  get('collectScope').onchange()
  assert.equal(get('collectCursor').max, '0')
  await click('collect3D')
  get('simCues').querySelector('button').click()
  assert.equal(get('simKind').value, 'bat')
  assert.equal(Number(get('simTime').value), res.bat[0].ms)
  assert.match(get('simReading').textContent, /배트 측정 1 .*관측 구간/)
  await click('simNext')
  assert.equal(Number(get('simTime').value), res.bat[1].ms)
  assert.match(get('simParkField').getAttribute('aria-label'), /번트 자세/)
  await click('simulationClose')
  get('analysisTabs').querySelector('[data-view=report]').click()
  await click('saveReport')
  const dom = new JSDOM(await downloaded(), { runScripts: 'dangerously' })
  t.after(() => dom.window.close())
  const doc = dom.window.document
  const scope = doc.getElementById('scope')
  scope.value = 'bunts'
  scope.onchange()
  assert.ok(doc.querySelector('#markers [data-role=bat]'))
  assert.match(doc.getElementById('clipTime').textContent, /01\.100/)
})
