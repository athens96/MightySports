import test from 'node:test'
import assert from 'node:assert/strict'
import { umpirePose, timeSignal } from '../engine/umpire.mjs'
import { includedEvents, countsFor, validateVision, contextHeld } from '../public/observations.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { deriveGame } from '../public/game.mjs'
import { collection, collectionStops, collectionMotions } from '../public/collection.mjs'
import { replayScene } from '../public/park-scene.mjs'
import { gameData } from './game-fixture.mjs'

function bodies() {
  const joints = Array(17).fill(null)
  ;[
    [575, 206],
    [545, 206],
    [595, 201],
    [525, 201],
    [612, 178],
    [508, 178]
  ].forEach(([x, y], i) => (joints[i + 5] = { x, y, c: 0.77 }))
  const ump = { id: 4, role: 'batter', x: 500, y: 163, w: 120, h: 170, joints }
  const hitter = { id: 3, role: 'player', x: 380, y: 158, w: 80, h: 180, joints: Array(17).fill(null) }
  const pitcher = { id: 1, x: 260, y: 135, w: 130, h: 300 }
  const catcher = { id: 2, x: 452, y: 220, w: 72, h: 109 }
  const roles = { view: 'plate', people: [pitcher, catcher, ump, hitter], pitcher, catcher, batter: ump }
  const history = [3600, 3680, 3790].map((ms) => ({ id: 3, ms, role: 'batter' }))
  return { roles, history, hitter, ump }
}
function col() {
  const d = gameData(),
    e = d.analysis.vision.events[1]
  const path = (x) =>
    [3900, 4000, 4100].map((ms) => ({
      x,
      y: 240,
      ms,
      joints: [
        x + 15,
        206,
        x - 15,
        206,
        x + 35,
        201,
        x - 35,
        201,
        x + 52,
        178,
        x - 52,
        178,
        x + 8,
        254,
        x - 8,
        254,
        ...Array(8).fill(-1)
      ]
    }))
  e.player = path(325)
  e.shotStart = 3600
  e.signals.push('timeSignal')
  e.platePlayers = { batter: path(420), catcher: path(488), umpire: path(560) }
  return { d, e }
}
test('two wrists overhead require four distinct bodies and a stable hitter in the plate view', () => {
  const { roles, history, hitter, ump } = bodies()
  umpirePose(roles, 3860, history)
  assert.equal(roles.umpire, ump)
  assert.equal(roles.batter, hitter)
  assert.equal(hitter.role, 'batter')
  assert.equal(ump.role, 'umpire')
  for (const change of [
    (r) => r.roles.people.pop(),
    (r) => r.history.splice(1),
    (r) => (r.ump.joints[9].y = 232),
    (r) => (r.ump.joints[10].c = 0.11),
    (r) => (r.roles.view = 'field'),
    (r) => (r.hitter.x = 595)
  ]) {
    const r = bodies()
    change(r)
    umpirePose(r.roles, 3860, r.history)
    assert.equal(r.roles.umpire, undefined)
  }
})
test('a late ruling, a single flash, a camera cut or disconnected arms cannot cancel a pitch', () => {
  const { e } = col()
  const history = (times) => new Map([[4, times.map((ms) => ({ ms, x: 550, h: 170, role: 'umpire' }))]])
  assert.equal(timeSignal(e, history([3840, 3940, 4040])).length, 3)
  for (const t of [
    [4000, 4060, 4100],
    [3650, 3960, 4060],
    [3860, 4060],
    [3810, 3900, 3980],
    [3450, 3650, 3780],
    [3930, 3980, 4040]
  ]) {
    assert.equal(timeSignal(e, history(t)), undefined)
  }
  const jump = history([3850, 3940, 4040])
  jump.get(4)[1].x += 85
  assert.equal(timeSignal(e, jump), undefined)
  assert.equal(timeSignal({ ...e, shotStart: 3950 }, history([3840, 3940, 4040])), undefined)
  assert.equal(timeSignal({ ...e, ball: e.ball.slice(1) }, history([3840, 3940, 4040])), undefined)
})
test('a held throw is replayable with all four people, never credited with a swing until reviewed', () => {
  const { d, e } = col(),
    v = d.analysis.vision
  assert.equal(validateVision(v), true)
  assert.equal(contextHeld(e), true)
  const copy = parseArchive(JSON.stringify(d))
  const frames = collection(copy)
  const stops = collectionStops(frames)
  assert.equal(stops.timeSignals.length, 1)
  assert.equal(stops.pitches.length, 2)
  assert.equal(stops.swings.length, 1)
  assert.equal(frames.at(-1).counts.pitches, 2)
  assert.equal(frames.at(-1).counts.swings, 1)
  const step = frames[stops.timeSignals[0]]
  const motions = collectionMotions(copy, frames)
  assert.deepEqual(motions.at({ ...step, known: e.confirmed - 1 }), [])
  const scene = replayScene(motions.at(step), e.ms)
  assert.equal(scene.people.length, 4)
  assert.ok(scene.people.find((p) => p.role === 'umpire')?.raised > 0)
  assert.equal(scene.ball.at(-1).ms, e.ms)
  assert.equal(countsFor(v.events).pitch, 2)
  assert.equal(countsFor(v.events).swing, 1)
  assert.equal(includedEvents(v.events, true).includes(e), true)
  assert.equal(
    deriveGame(copy).groups.some((g) => g.pitches.some((p) => p.id === 2)),
    false
  )
  e.review = 'reject'
  assert.equal(includedEvents(v.events, true).includes(e), false)
  assert.equal(countsFor(v.events).swing, 1)
  e.review = 'accept'
  assert.equal(countsFor(v.events).pitch, 3)
  assert.equal(countsFor(v.events).swing, 2)
  assert.equal(collection(d).at(-1).counts.pitches, 3)
  assert.equal(
    deriveGame(d).groups.some((g) => g.pitches.some((p) => p.id === 2)),
    true
  )
})
test('a saved signal and the corresponding same-shot pose sequence must travel together', () => {
  for (const change of [
    (e) => e.signals.pop(),
    (e) => delete e.platePlayers.umpire,
    (e) => delete e.platePlayers.catcher,
    (e) => e.platePlayers.umpire.shift(),
    (e) => e.ball.shift(),
    (e) => (e.platePlayers.umpire[0].ms = 3999),
    (e) => (e.platePlayers.umpire[1].ms = 3901),
    (e) => (e.shotStart = 3960)
  ]) {
    const { d, e } = col()
    change(e)
    assert.equal(validateVision(d.analysis.vision), false)
  }
})
