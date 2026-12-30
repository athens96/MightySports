import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { ReturnFlight } from '../engine/return-flight.mjs'
import { PlayDetector } from '../engine/plays.mjs'
import { gameData } from './game-fixture.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { returnShape, returnOrigin } from '../public/return-path.mjs'
import { deriveGame, scorecard } from '../public/game.mjs'
import { measuredAt } from '../public/live.mjs'
import { replayScene } from '../public/park-scene.mjs'
import { collection, collectionStops, collectionMotions } from '../public/collection.mjs'
import { countsFor, validateVision } from '../public/observations.mjs'
import { loadTool } from './dom-fixture.mjs'

const ms = (k) => 2600 + Math.round(k / 0.03)
const toss = (k) => ({ ms: ms(k), x: 528 - 3 * k, y: Math.round(161 - 16 * k + 0.5 * k * k) })
const high = (k) => ({ ms: ms(k), x: 540 - 3 * k, y: Math.round(166 - 20 * k + 0.5 * k * k) })
const side = (k) => ({ ms: ms(k), x: 503 + 31 * k, y: Math.round(157 - 20 * k + 0.45 * k * k) })
function scenario(path = toss, n = 27) {
  const d = gameData()
  const [pitch] = d.analysis.vision.events
  const bodies = (x) =>
    pitch.ball.map(({ ms }) => ({
      ms,
      x,
      y: 244,
      joints: [
        x - 10,
        189,
        x + 10,
        190,
        ...Array(8).fill(-1),
        x - 5,
        248,
        x + 5,
        248,
        ...Array(4).fill(-1),
        x - 5,
        299,
        x + 5,
        300
      ]
    }))
  pitch.ball = Array.from({ length: 6 }, (_, k) => ({ ms: 900 + 40 * k, x: 431 + 15 * k, y: 204 + k * 3 }))
  pitch.shotStart = 300
  pitch.player = bodies(391)
  pitch.platePlayers = { batter: bodies(621), catcher: bodies(531) }
  const ball = Array.from({ length: n }, (_, k) => path(k)).filter((p) => p.y >= 11)
  const shape = returnShape(returnOrigin(pitch), ball)
  const e = {
    id: 8,
    kind: 'return',
    ms: ball[0].ms,
    startMs: ball[0].ms,
    endMs: ball.at(-1).ms,
    confirmed: ball.at(-1).ms,
    shotStart: pitch.shotStart,
    view: 'plate',
    related: pitch.id,
    player: [],
    ball,
    signals: ['fromPlate', ...(shape?.side ? ['acrossInfield'] : []), ...(shape?.gap ? ['aboveFrame'] : [])]
  }
  d.analysis.vision.events.splice(1, 0, e)
  return { d, e, pitch }
}
function pixels(p) {
  const data = new Uint8Array(960 * 540).fill(32)
  if (p)
    for (let j = -3; j <= 3; j++)
      for (let k = -3; k <= 3; k++) if (k * k + j * j <= 9) data[960 * (p.y + j) + p.x + k] = 220
  return data
}
function acquire(path, n, edit) {
  const { pitch } = scenario()
  const det = new ReturnFlight()
  let q
  for (let k = -10; k < n; k++) {
    const p = k < 0 ? null : path(k)
    const frame = { ms: ms(k), dx: 0, dy: 0, field: true }
    edit?.(pitch, frame, k)
    q = det.update(pitch, frame, pixels(p)) ?? q
  }
  return q
}

test('a second ball must depart the observed plate after the pitch and survive several real frames', () => {
  const q = acquire(toss, 27)
  assert.ok(q.points.length >= 18)
  assert.deepEqual(q.shape, { side: false, gap: false })
  const r = acquire(side, 8)
  assert.deepEqual(r.shape, { side: true, gap: false })
  for (const change of [
    (p) => delete p.platePlayers.catcher,
    (p) => (p.ball = p.ball.slice(0, 3)),
    (p) => (p.kind = 'repeat'),
    (p, f) => (f.dx = 4),
    (p, f) => (f.ms -= 720),
    (p, f) => (f.cut = true)
  ])
    assert.equal(acquire(side, 8, change), undefined)
  for (const fn of [
    (k) => side(3),
    (k) => ({ ...side(k), x: side(k).x - 270 }),
    (k) => ({ ...side(k), y: 59 + k * 7 }),
    (k) => (k % 2 ? null : side(k))
  ])
    assert.equal(acquire(fn, 8), undefined)
})
test('an off-screen lob reappears only on an independently visible descent, with no bridging trail', () => {
  const d = acquire(high, 41)
  assert.ok(d?.shape.gap)
  const { e, pitch } = scenario(high, 41)
  assert.ok(e.signals.includes('aboveFrame'))
  const group = [pitch, e]
  for (const t of [ms(16), ms(29)]) {
    assert.equal(measuredAt(group, t).ball.length, 0)
    assert.equal(replayScene(group, t).ball.length, 0)
  }
  const back = e.ball.find((p) => p.ms > ms(27))
  assert.deepEqual(measuredAt(group, back.ms).ball, [back])
  const p = replayScene(group, back.ms).ball
  assert.equal(p.length, 1)
  assert.ok(p[0].z > 11)
  const first = e.ball[0]
  assert.ok(replayScene(group, first.ms).ball[0].z < 0)
  const broken = acquire(high, 41, (p, f, k) => {
    if (k === 24) f.dx = 8
  })
  assert.equal(broken?.shape.gap, false)
})

test('a cut or tracking gap drops the rising path before re-entry', () => {
  for (const flag of ['cut', 'gap']) {
    const q = acquire(high, 41, (p, f, k) => {
      if (k === 21) f[flag] = true
    })
    assert.ok(q)
    assert.equal(q.shape.gap, false)
  }
})

test('a home return replaces a generic detection before it can count twice', () => {
  for (const guard of ['contact', 'inplay', 'field', 'edit', null]) {
    const { pitch } = scenario()
    const detector = new PlayDetector()
    detector.shotPitch = pitch
    detector.shotStart = pitch.shotStart
    detector.seq = 1
    detector.roles.view = 'plate'
    detector.changed = []
    if (guard === 'field') detector.fieldParent = pitch
    else if (guard === 'edit') detector.shotStart += 300
    else if (guard) detector.recent.set(guard, { related: pitch.id })
    let generic
    for (let k = -10; k < 27; k++) {
      detector.ms = ms(k)
      detector.sampler.previous = pixels(k < 0 ? null : toss(k))
      if (k === 3) {
        generic = detector.event('flight', ms(0), ['consistentBall'], [], { points: [0, 1, 2, 3].map(toss) })
        detector.cameraEvent = generic
      }
      detector.plateThrow({ ms: ms(k), field: true, dx: 0, dy: 0 })
    }
    assert.equal(detector.changed.length, 1)
    if (guard) {
      assert.equal(generic.kind, 'flight')
      continue
    }
    assert.equal(generic.kind, 'return')
    assert.equal(generic.id, 2)
    assert.equal(generic.related, pitch.id)
    assert.ok(generic.ball.length >= 18)
    assert.equal(detector.recent.has('flight'), false)
    assert.equal(detector.cameraEvent, null)
    assert.equal(detector.recent.get('return'), generic)
    assert.ok(validateVision({ ...scenario().d.analysis.vision, events: [pitch, generic] }))
    detector.breakShot()
    assert.equal(detector.recent.has('return'), false)
  }
})

test('return archives require an incoming path, matching roles, camera and distinct origin', () => {
  for (const [path, n] of [
    [toss, 27],
    [side, 8],
    [high, 41]
  ]) {
    const { d } = scenario(path, n)
    const v = d.analysis.vision
    assert.ok(validateVision(v))
    assert.ok(parseArchive(JSON.stringify(d)))
    for (const alter of [
      ([p]) => delete p.platePlayers.batter,
      ([p]) => p.ball.splice(4),
      ([p]) => p.player.splice(2),
      ([p, e]) => (e.shotStart += 50),
      ([p, e]) => (e.related = 2),
      ([p, e]) => (e.startMs -= 120),
      ([p, e]) => (e.view = 'wide'),
      ([p, e]) => (e.player = [{ ...p.player[0], ms: e.ms }]),
      ([p, e]) => (e.ball[0].x -= 240),
      ([p, e]) => (e.ball[3].y += 100),
      ([p, e]) => (e.ball[2].ms = e.ball[1].ms),
      ([p, e]) => e.signals.push('fromPlate'),
      ([p, e]) => (e.signals = ['aboveFrame']),
      ([p, e]) => (e.confirmed += 50),
      ([p, e]) => (e.kind = 'flight'),
      (events) => events.splice(2, 0, { ...events[1], id: 10 })
    ]) {
      const copy = structuredClone(v)
      alter(copy.events)
      assert.equal(validateVision(copy), false, alter.toString())
    }
  }
})
test('a return is an independently timed observation, never a plate outcome or another delivery', () => {
  const { d, pitch, e } = scenario()
  const base = gameData()
  const sc = scorecard(d)
  const p = deriveGame(d).groups[0].pitches[0]
  assert.equal(p.returnFlight.id, e.id)
  assert.deepEqual(
    p.actions.map((a) => a.id),
    [pitch.id]
  )
  assert.equal(countsFor(d.analysis.vision.events).pitch, 3)
  assert.deepEqual(sc.confirmed, scorecard(base).confirmed)
  assert.deepEqual(sc.plateLog[0].pitches[0].returnFlight, {
    id: e.id,
    ms: e.ms,
    known: e.confirmed,
    samples: e.ball.length,
    gap: false
  })
  const frames = collection(d)
  const { returns } = collectionStops(frames)
  assert.equal(returns.length, 1)
  const f = frames[returns[0]]
  assert.equal(f.known, e.confirmed)
  assert.ok(
    !frames.filter((r) => r.known < e.confirmed).some((r) => r.items.some((it) => it.action?.id === e.id))
  )
  e.review = 'reject'
  assert.equal(scorecard(d).plateLog[0].pitches[0].returnFlight, undefined)
  assert.deepEqual(collectionStops(collection(d)).returns, [])
})

test('the batter ledger, collection, replay and standalone report link to both halves of a lob', async (t) => {
  const { d, e } = scenario(high, 41)
  const { get, click, downloaded } = await loadTool(t)
  const frames = collection(d)
  const [at] = collectionStops(frames).returns
  const m = collectionMotions(d, frames)
  assert.deepEqual(
    m.at(frames[at]).map((a) => a.kind),
    ['pitch', 'return']
  )
  assert.ok(!m.at(frames[at - 1]).includes(e))
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(d)])] } })
  get('analysisTabs').querySelector('[data-view=players]').click()
  get('teamChoice').querySelector('[data-team=home]').click()
  const row = get('playerTables').querySelector('.plateLedger details')
  row.open = true
  const b = row.querySelector('.exitStep')
  assert.match(b.textContent, /홈 송구 후보/)
  assert.match(b.title, /화면 밖/)
  b.click()
  assert.match(get('collectParkField').getAttribute('aria-label'), /홈 송구 후보/)
  get('collectScope').value = 'returns'
  get('collectScope').onchange()
  assert.equal(get('collectCursor').max, '0')
  await click('collect3D')
  const [first, back] = get('simCues').querySelectorAll('button')
  first.click()
  assert.equal(get('simKind').value, 'ball')
  assert.equal(Number(get('simTime').value), e.ms)
  assert.match(get('simParkField').getAttribute('aria-label'), /홈 송구 후보/)
  back.click()
  assert.equal(Number(get('simTime').value), e.ball.find((p) => p.ms > ms(26)).ms)
  assert.match(get('simReading').textContent, /공 측정/)
  get('simTime').value = String(ms(24))
  get('simTime').oninput()
  assert.match(get('simParkField').getAttribute('aria-label'), /공 미확인/)
  await click('simulationClose')
  get('analysisTabs').querySelector('[data-view=report]').click()
  await click('saveReport')
  const dom = new JSDOM(await downloaded(), { runScripts: 'dangerously' })
  t.after(() => dom.window.close())
  const doc = dom.window.document
  const scope = doc.getElementById('scope')
  scope.value = 'returns'
  scope.onchange()
  assert.match(doc.getElementById('clipTime').textContent, /홈 송구 후보/)
  assert.equal(doc.querySelectorAll('#markers [data-role=ball]').length, 1)
})
