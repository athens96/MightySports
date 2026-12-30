import test from 'node:test'
import assert from 'node:assert/strict'
import { neighbourPair, besideFlight, fieldRise, riseWindow } from '../engine/field-players.mjs'

const player = (x, y = 277, h = 100) => ({ x, y, w: 45, h })
const frame = (ms, x = 0, y = 0) => ({ ms, field: true, shift: { x, y } })

test('two same-depth bodies give a pan-relative crop through a short occlusion', () => {
  const people = [player(322), player(375, 270, 91)]
  const region = neighbourPair(people, frame(30, 8, 4))
  assert.ok(region)
  const moved = neighbourPair([player(385)], frame(480, 26, -5), region)
  assert.equal(moved.crop.left, region.crop.left + 18)
  assert.equal(moved.crop.top, region.crop.top - 9)
  assert.equal(moved.until, region.until)
  assert.equal(neighbourPair([], frame(800), moved), undefined)
  for (const flag of ['cut', 'gap', 'field'])
    assert.equal(neighbourPair(people, { ...frame(150), [flag]: flag !== 'field' }, region), undefined)
  assert.equal(neighbourPair([], frame(80, 800), region), undefined)
})

test('the crop requires two distinct people and stays within the input at the corners', () => {
  for (const other of [
    player(309),
    player(460),
    player(350, 220),
    player(350, 270, 162),
    player(350, 280, 65)
  ])
    assert.equal(neighbourPair([player(300), other], frame(0)), undefined)
  for (const start of [1, 850]) {
    const {
      crop: { left, top, scale }
    } = neighbourPair([player(start, 425), player(start + 62, 427)], frame(0))
    assert.ok(left >= 1 && top >= 1 && left + 960 * scale < 960 && top + 540 * scale < 540)
  }
})

import { emptyVision, validateVision } from '../public/observations.mjs'
import { compareField } from '../public/field-checks.mjs'
import { replayScene } from '../public/park-scene.mjs'

const path = Array.from({ length: 18 }, (_, i) => ({ ms: 40 * i, x: 300, y: 220, h: 48, w: 22, white: 0.45 }))
const fieldTrack = { id: 'F5', points: path }
const flight = path.slice(9).map(({ ms }, i) => ({ ms, x: 318 + i * 8, y: 213 }))
test('one stationary player seen beside a field flight is replayed and checked separately', () => {
  const body = besideFlight(flight, [fieldTrack], 0)
  assert.deepEqual(body, path)
  const e = {
    kind: 'flight',
    view: 'field',
    shotStart: 0,
    startMs: 0,
    ms: 360,
    endMs: 680,
    confirmed: 680,
    id: 1,
    player: body,
    ball: flight,
    signals: ['infieldBall', 'besideFlight']
  }
  const v = { ...emptyVision(), events: [e] }
  assert.equal(validateVision(v), true)
  const scene = replayScene([e], 600)
  assert.equal(scene.people.length, 1)
  assert.equal(scene.people[0].running, false)
  assert.ok(scene.ball.length)
  const w = {
    subject: 'defense',
    scene: 'inner',
    from: 0,
    to: 20,
    points: [{ f: 10, x: 300, y: 220, h: 48 }]
  }
  const check = compareField([w], [e])
  assert.equal(check.groups.defense.observed, 0)
  assert.equal(check.rows[0].besideBall, 1)
  assert.equal(check.rows[0].rows[0].context.actionId, 1)
  for (const patch of [
    { ball: flight.slice(1) },
    { player: body.slice(0, 7) },
    { kind: 'run' },
    { view: 'plate' },
    { shotStart: undefined }
  ]) {
    const changed = { ...e, ...patch }
    if (patch.ball) changed.player = body.filter((p) => p.ms !== patch.ball[0].ms)
    assert.equal(validateVision({ ...v, events: [changed] }), false)
  }
})
test('an approaching ball, pan, crossing, cut or existing movement supplies no additional player', () => {
  const find = (tracks, ball = flight, start = 0) => besideFlight(ball, tracks, start)
  assert.equal(find([fieldTrack, { ...fieldTrack, id: 'F2' }]), undefined)
  assert.equal(find([fieldTrack], flight, 290), undefined)
  assert.equal(find([{ ...fieldTrack, event: { id: 2 } }]), undefined)
  assert.equal(
    find(
      [fieldTrack],
      flight.map((p, i) => ({ ...p, pan: [i * 8, 0] }))
    ),
    undefined
  )
  assert.equal(
    find(
      [fieldTrack],
      flight.map((p, i) => ({ ...p, x: 315 - i * 3 }))
    ),
    undefined
  )
  assert.equal(
    find(
      [fieldTrack],
      flight.map((p, i) => ({ ...p, x: 320 + (i > 4 ? i * 8 : -i * 5) }))
    ),
    undefined
  )
})

function recover(modify = (p) => p) {
  const angles = [18, 22, 27, 41, 55, 58, 71, 84]
  return angles.map((degrees, i) => {
    const a = (degrees * Math.PI) / 180
    const w = 34 + 42 * Math.cos(a),
      h = 18 + 68 * Math.sin(a)
    const joints = new Array(24).fill(-1)
    for (const [k, f] of [
      [0, 1],
      [12, 0.54],
      [20, 0]
    ]) {
      joints[k] = Math.round(355 + 56 * (f - 0.5) * Math.cos(a))
      joints[k + 1] = Math.round(283 - 63 * (f - 0.5) * Math.sin(a))
    }
    return modify({ x: 355, y: 283, ms: 100 * i, id: 4, w, h, joints }, i)
  })
}
test('a measured turn from a low to an upright body requires visible joints with continuous identity', () => {
  const set = recover()
  assert.equal(fieldRise(set), true)
  assert.equal(fieldRise(set.slice(0, 5)), false)
  assert.equal(fieldRise(recover((p, i) => ({ ...p, id: i >= 4 ? 22 : p.id }))), false)
  assert.equal(fieldRise(recover((p, i) => ({ ...p, ms: p.ms + (i >= 4 ? 350 : 0) }))), false)
  assert.equal(fieldRise(recover((p) => ({ ...p, joints: new Array(24).fill(-1) }))), false)
  assert.equal(fieldRise(recover((p, i) => ({ ...p, x: p.x + (i >= 2 ? 160 : 0) }))), false)
})
test('a horizontal player keeps an independent field crop only within the same continuous view', () => {
  const points = recover((p) => ({ ...p, u: 320, v: 257 }))
  const tracks = [{ actor: 4, points, lowAt: 120 }]
  const crop = riseWindow(tracks, frame(800, 35, 26))
  assert.ok(crop.left < 355 && crop.left + crop.scale * 960 > 355)
  assert.ok(crop.top < 283 && crop.top + crop.scale * 540 > 283)
  assert.equal(riseWindow(tracks, frame(1050)), undefined)
  assert.equal(riseWindow(tracks, { ...frame(800), cut: true }), undefined)
  assert.equal(riseWindow(tracks, { ...frame(800), gap: true }), undefined)
  assert.equal(riseWindow([{ ...tracks[0], lowAt: -1500 }], frame(800)), undefined)
})
