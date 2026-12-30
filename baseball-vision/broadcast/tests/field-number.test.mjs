import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gameData } from './game-fixture.mjs'
import { FieldNumbers } from '../engine/field-number.mjs'
import { validateVision } from '../public/observations.mjs'
import { replayScene } from '../public/park-scene.mjs'
import { collection, collectionStops } from '../public/collection.mjs'
import { deriveGame, scorecard } from '../public/game.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { loadTool } from './dom-fixture.mjs'

async function sequence(numbers = ['13', '13', '13', '13', '13'], change = () => {}) {
  const d = gameData(),
    e = d.analysis.vision.events.at(-1)
  const detector = new FieldNumbers()
  e.view = 'running'
  e.shotStart = e.startMs
  for (const [i, no] of numbers.entries()) {
    const ms = 8000 + 100 * i,
      x = 385 + 7 * i
    const body = {
      ms,
      x,
      y: 209,
      joints: [x - 20, 180, x + 20, 180, ...Array(8).fill(-1), x - 15, 244, x + 15, 244, ...Array(8).fill(-1)]
    }
    e.endMs = e.confirmed = ms
    e.player.push(body)
    const matches = [
      { no: '76', weight: 420, x, y: 205 },
      { no, weight: i === 3 ? 1980 : 1766, x, y: 204 }
    ]
    change(body, matches)
    await detector.update([e, e], ms, null, no && (() => ({ matches })))
  }
  return { d, e, detector }
}
test('field number attaches to retained moving poses, never a roster or another participant', async () => {
  const { e, d, detector } = await sequence()
  assert.equal(e.fieldNumber.no, '13')
  assert.ok(validateVision(d.analysis.vision))
  const loaded = parseArchive(JSON.stringify(d)),
    g = deriveGame(loaded)
  assert.deepEqual(
    g.fieldJerseys.map((r) => [r.actionId, r.no, r.known, r.best, r.frames]),
    [[7, '13', 8400, 8300, 5]]
  )
  assert.equal(g.fieldJerseys[0].name, undefined)
  const clean = structuredClone(d)
  delete clean.analysis.vision.events.at(-1).fieldNumber
  const actual = scorecard(d),
    prior = scorecard(clean)
  for (const key of ['provisional', 'confirmed', 'videoBox', 'personnel', 'runs'])
    assert.deepEqual(actual[key], prior[key])
  const at = (ms) => replayScene([e], ms).people.find((p) => p.id === 7)?.number
  assert.equal(at(8200), undefined)
  assert.equal(at(8300), '13')
  assert.equal(at(8401), undefined)
  const frames = collection(d),
    stops = collectionStops(frames)
  assert.equal(stops.fieldJerseys.length, 1)
  assert.equal(stops.jerseys.length, 0)
  assert.equal(frames[stops.fieldJerseys[0]].known, 8400)
  e.player = e.player.filter((p, i) => !(i % 2))
  await detector.update([e], 8400, null, null)
  assert.equal(e.fieldNumber, undefined)
})
test('no number on conflicts, missing shoulders, frozen copies, overhead or ambiguous digit pairs', async () => {
  for (const ns of [
    ['13', '13', '13'],
    ['13', '13', '13', '13', '17', '17', '17', '17'],
    ['13', '13', null, null, null, null, null, '13', '13']
  ]) {
    const { e } = await sequence(ns)
    assert.equal(e.fieldNumber, undefined)
  }
  for (const mutate of [
    (q) => {
      q.joints[1] = -1
    },
    (q) => {
      q.joints[2] -= 30
    },
    (q, m) => {
      m[1].x = 399
    },
    (q, m) => {
      m[1].y = 142
    },
    (q, m) => {
      m[0].weight = 1655
    }
  ]) {
    const { e } = await sequence(undefined, mutate)
    assert.equal(e.fieldNumber, undefined)
  }
})
test('import rejects disconnected numbers and a jersey cannot affect play identity in an interruption', async () => {
  const { d, e } = await sequence()
  for (const edit of [
    (r) => r.points.splice(2),
    (r) => r.points[1].ms++,
    (r) => (r.points[0].x = 251),
    (r) => (r.points[0].next = 1666),
    (r) => (r.no = '017'),
    (r) => r.points.reverse(),
    (r) => (r.points[0] = null)
  ]) {
    const v = structuredClone(d.analysis.vision)
    edit(v.events.at(-1).fieldNumber)
    assert.equal(validateVision(v), false)
  }
  d.spans = [{ kind: 'channelBreak', start: 7700, end: 8700 }]
  assert.equal(deriveGame(d).fieldJerseys.length, 0)
  delete e.shotStart
  assert.equal(validateVision(d.analysis.vision), false)
})
test('field collection opens the original digit coordinates and steps between samples', async (t) => {
  const { get, click } = await loadTool(t)
  const { d } = await sequence()
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(d)])] } })
  get('analysisTabs').querySelector('[data-view=capture]').click()
  get('collectScope').value = 'fieldJerseys'
  get('collectScope').onchange()
  assert.equal(get('collectFieldJersey').hidden, false)
  assert.equal(get('collectJersey').hidden, true)
  await click('collectFieldJersey')
  assert.equal(get('simKind').value, 'jersey')
  assert.match(get('simReading').textContent, /#13.*406, 204/)
  assert.equal(get('simTime').value, '8300')
  await click('simPrev')
  assert.equal(get('simTime').value, '8200')
  assert.equal(get('simNext').disabled, false)
  get('simCues').querySelector('button').click()
  assert.equal(get('simTime').value, '8300')
})
