import test from 'node:test'
import assert from 'node:assert/strict'
import { gameData } from './game-fixture.mjs'
import { continuePitcher } from '../engine/jersey.mjs'
import { checkJersey } from '../public/jersey-check.mjs'
import { validateVision } from '../public/observations.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { deriveGame, scorecard } from '../public/game.mjs'
import { collection, collectionMotions } from '../public/collection.mjs'
import { sampleMoments } from '../public/sim-source.mjs'
import { replayScene } from '../public/park-scene.mjs'
import { measuredAt } from '../public/live.mjs'
const pose = (ms) => ({
  ms,
  x: 450,
  y: 224,
  h: 110,
  u: 440,
  v: 224,
  role: 'pitcher',
  joints: [432, 187, 464, 187, ...Array(8).fill(-1), 432, 248, 464, 248, ...Array(8).fill(-1)]
})
function example() {
  const d = gameData(),
    e = d.analysis.vision.events[1]
  e.shotStart = 3800
  e.player = [3900, 4000, 4100].map(pose)
  e.ball.splice(1, 0, { ms: 3940, x: 441, y: 233 })
  const readings = new Map()
  for (const ms of [4300, 4500, 4700, 4900, 5100, 5300]) {
    const p = pose(ms)
    if (ms >= 4900)
      readings.set(ms, { joints: p.joints, turn: 0.6, matches: [{ no: '17', weight: 1020, x: 449, y: 215 }] })
    assert.equal(continuePitcher(e, p, readings), true)
  }
  return { d, e }
}

test('a pitcher can turn after the pitch alert, with a separate clock for a later number', () => {
  const { d, e } = example()
  assert.equal(e.endMs, 4100)
  assert.equal(e.confirmed, 4200)
  assert.equal(validateVision(d.analysis.vision), true)
  const copy = parseArchive(JSON.stringify(d))
  const g = deriveGame(copy)
  const r = g.jerseys.find((r) => r.pitchId === 2)
  assert.equal(r.no, '17')
  assert.equal(r.frames, 3)
  assert.equal(r.known, 5300)
  assert.equal(r.followThrough, true)
  assert.equal(r.status, 'agree')
  const frames = collection(copy)
  const alert = frames.find((f) => f.items.some((i) => i.action?.id === 2))
  const stage = frames.find((f) => f.items.some((i) => i.tailPitch?.id === 2))
  assert.equal(alert.known, 4200)
  assert.equal(stage.known, 5300)
  const replay = collectionMotions(copy, frames)
  const early = replay.at(alert)
  assert.equal(early[0].pitcherTail, undefined)
  assert.equal(sampleMoments(early, [], r).jersey.length, 0)
  const late = replay.at(stage)
  assert.equal(late[0].pitcherTail.length, 6)
  assert.deepEqual(
    sampleMoments(late, [], r).jersey.map((p) => p.ms),
    [4900, 5100, 5300]
  )
  assert.equal(replayScene(late, 5100).people.find((p) => p.role === 'pitcher').ms, 5100)
  assert.equal(measuredAt(late, 5100).paths.length, 1)
  assert.equal(scorecard(copy).provisional.pa, scorecard(gameData()).provisional.pa)
})

test('a candidate at the side change is never credited early or based on a single glimpse', () => {
  const { d, e } = example()
  const p = { actions: [e], identity: {}, prior: {} }
  const read = (blocked = () => false) =>
    checkJersey(p, d.analysis.lineup, { blocked }, { side: 'home', known: 6500 })
  assert.equal(checkJersey(p, d.analysis.lineup, { blocked: () => false }), undefined)
  assert.equal(read().status, 'candidate')
  assert.equal(read().known, 6500)
  assert.equal(read().atChange, true)
  assert.equal(
    read((x) => x.startMs === 4100),
    undefined
  )
  assert.equal(
    read((x) => x.ms === 5100),
    undefined
  )
  e.tailJerseys.push({ ...e.tailJerseys[0], no: '47' })
  assert.equal(read(), undefined)
})
test('reject stale tails, missing pose support, missing observations, and altered evidence times', () => {
  for (const alter of [
    (e) => {
      e.pitcherTail[0].ms = 4100
    },
    (e) => {
      e.pitcherTail.at(-1).ms = 5501
    },
    (e) => {
      e.pitcherTail.splice(2, 2)
    },
    (e) => {
      e.pitcherTail[2].joints = null
    },
    (e) => {
      e.tailJerseys[0].points[0].ms = 4800
    },
    (e) => {
      e.kind = 'run'
    },
    (e) => {
      delete e.pitcherTail
    }
  ]) {
    const { d, e } = example()
    alter(e)
    assert.equal(validateVision(d.analysis.vision), false)
  }
  for (const patch of [{ role: 'batter' }, { close: true }, { x: 19 }, { ms: 5700 }, { ms: 5300 }]) {
    const { e } = example()
    assert.equal(continuePitcher(e, { ...pose(5400), ...patch }, new Map()), false)
    assert.equal(e.pitcherTail.length, 6)
  }
})
