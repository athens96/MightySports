import test from 'node:test'
import assert from 'node:assert/strict'
import { acrossUniform } from '../engine/camera-flights.mjs'
import { continueField } from '../engine/field-ball.mjs'
import { GroundTrack, fieldSpot, nearChalk, chalkCorner } from '../engine/ground-track.mjs'
import { width, height, inspectField } from '../engine/field.mjs'
import { fieldBallLimit } from '../public/flight-limit.mjs'
import { validateVision, emptyVision } from '../public/observations.mjs'

const ms = (i) => Math.round((i * 100) / 3)
function crossing() {
  return Array.from({ length: 9 }, (_, i) =>
    [1, 5].includes(i)
      ? []
      : [
          {
            ms: ms(i),
            x: 337 + 23 * i,
            y: 22 + 39 * i,
            area: 143 + i * 6,
            quality: 0.97,
            clean: i >= 3 && i <= 5 ? 0.15 : 0.93
          }
        ]
  )
}

test('a telephoto throw crosses a player without fabricating any occluded samples', () => {
  const seen = crossing()
  const result = acrossUniform(seen)
  assert.equal(result.signal, 'openField')
  assert.deepEqual(
    result.points.map((p) => p.ms),
    [0, 2, 3, 4, 6, 7, 8].map(ms)
  )
  for (const alter of [
    (p) => {
      p[4][0].y += 28
    },
    (p) => {
      p[2][0].area = 30
    },
    (p) => {
      p[4] = []
      p[3] = []
    },
    (p) =>
      p.flat().forEach((q) => {
        q.clean = 0.2
      }),
    (p) =>
      p.flat().forEach((q) => {
        q.clean = 1
      }),
    (p) =>
      p.flat().forEach((q) => {
        q.x = q.x * 0.25
        q.y = q.y * 0.25
      })
  ]) {
    const rows = crossing()
    alter(rows)
    assert.equal(acrossUniform(rows), undefined)
  }
})

test('larger field peaks may continue a throw only from its observed tail in that shot', () => {
  const points = Array.from({ length: 7 }, (_, i) => ({
    x: 317 + 5 * i,
    y: 211 + (i * i) / 2,
    ms: ms(i),
    clear: true,
    area: 6 + i,
    quality: 0.85,
    lift: 75
  }))
  const event = { view: 'field', shotStart: 0, signals: ['infieldBall'], ball: points.slice(0, 6) }
  function check(p = points, f = {}, shot = 0) {
    return continueField(event, [{ points: p, distance: 54 }], { ms: ms(6), ...f }, shot)
  }
  assert.deepEqual(check().points, points.slice(4))
  assert.equal(check(points.slice(-4)), undefined)
  assert.equal(check(points, { cut: true }), undefined)
  assert.equal(check(points, { gap: true }), undefined)
  assert.equal(check(points, {}, 1), undefined)
  for (const [i, patch] of [
    [4, { x: 300 }],
    [6, { inside: true }],
    [6, { clear: false }],
    [6, { area: 190 }]
  ]) {
    const p = structuredClone(points)
    Object.assign(p[i], patch)
    assert.equal(check(p), undefined)
  }
})

test('a steady yellow panel cannot substitute for olive grass, normal turf and an infield', () => {
  const pixels = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < pixels.length; i += 4) pixels.set([151, 152, 93, 255], i)
  assert.equal(inspectField(pixels).field, false)
  for (let i = 0; i < pixels.length; i += 4) {
    const y = Math.floor(i / (width * 4))
    if (y > 165 && y < 203) pixels.set([109, 154, 90, 255], i)
    if (y > 272 && y < 304) pixels.set([154, 93, 80, 255], i)
  }
  const f = inspectField(pixels)
  assert.equal(f.field, true)
  assert.equal(f.warmField, true)
})

test('line pixels and lone flashes cannot start a roller; a bright core requires a recent seed', () => {
  const pixels = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < pixels.length; i += 4) pixels.set([148, 109, 77, 255], i)
  const light = new Uint8Array(width * height).fill(108)
  const f = { exposure: 1, ms: ms(9), shift: { x: 0, y: 0 } }
  const k = width * 230 + 350
  for (let j = -1; j <= 1; j++) for (let i = -21; i <= 21; i++) light[k + j * width + i] = 232
  assert.equal(fieldSpot(f, light, pixels, k, 350, 230), undefined)
  const ball = Array.from({ length: 9 }, (_, i) => ({ ms: ms(i), x: 324 + 3 * i, y: 230 }))
  const seed = { view: 'field', signals: ['infieldBall'], ball }
  const spots = []
  nearChalk(f, light, seed, spots)
  assert.equal(spots.length, 0)
  light.fill(108)
  for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) light[k + j * width + i] = 232
  nearChalk(f, light, null, spots)
  nearChalk({ ...f, ms: ms(19) }, light, seed, spots)
  assert.equal(spots.length, 0)
  nearChalk(f, light, seed, spots)
  assert.deepEqual(
    spots.map((p) => [p.x, p.y]),
    [[351, 231]]
  )
})

test('field travel needs sustained independent motion and does not survive reset', () => {
  const sensor = new GroundTrack()
  const seen = []
  const point = (i, u = 200 + 12 * i) => ({
    ms: ms(i),
    x: 267 + 3 * i,
    y: 270,
    u,
    v: 270,
    spread: 9,
    support: 12,
    light: 225,
    lift: 111,
    edges: 0,
    area: 13
  })
  for (let i = 0; i < 18; i++) {
    const p = point(i, 200)
    assert.equal(sensor.update(p, [p], []), undefined)
  }
  sensor.reset()
  for (let i = 0; i < 18; i++) {
    const p = { ...point(i), corner: true }
    assert.equal(sensor.update(p, [p], []), undefined)
  }
  sensor.reset()
  for (let i = 0; i < 18; i++) {
    const p = { ...point(i), corner: i === 7 }
    const r = sensor.update(p, [p], [])
    if (r) seen.push(r)
  }
  assert.ok(seen.length)
  assert.equal(seen.at(-1).points.length, 18)
  sensor.reset()
  const p = point(18)
  assert.equal(sensor.update(p, [p], []), undefined)
})

test('long field trajectories survive archive validation with a bounded size', () => {
  const d = emptyVision()
  const make = (n) => Array.from({ length: n }, (_, i) => ({ ms: i * 17, x: 150 + i, y: 244 }))
  const e = {
    kind: 'flight',
    id: 1,
    ms: 0,
    startMs: 0,
    endMs: 2000,
    confirmed: 2000,
    ball: make(fieldBallLimit),
    player: [],
    signals: ['infieldBall'],
    view: 'field'
  }
  d.events = [e]
  assert.equal(validateVision(JSON.parse(JSON.stringify(d))), true)
  e.view = 'plate'
  assert.equal(validateVision(d), false)
  e.view = 'field'
  e.ball = make(fieldBallLimit + 1)
  assert.equal(validateVision(d), false)
})

test('a short white peak or a single stroke differs from the moving corner of a coach box', () => {
  const light = new Uint8Array(width * height).fill(93)
  const center = width * 304 + 442
  for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) light[center + dx + dy * width] = 226
  const line = (slope) => {
    for (let x = 2; x < 30; x++) light[center + x + Math.round(slope * x) * width] = 197
  }
  assert.equal(chalkCorner(light, center, 145), false)
  line(-0.42)
  assert.equal(chalkCorner(light, center, 145), false)
  line(0.16)
  assert.equal(chalkCorner(light, center, 145), true)
})
