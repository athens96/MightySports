import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { scene } from '../web/scene.mjs'
import { validate, empty, sample, kitSwatch } from '../web/match.mjs'
import { drawPitch, drawVideo, focusPoint, transform } from '../web/pitch.mjs'

const kick = validate(JSON.parse(readFileSync(new URL('../web/kick.json', import.meta.url))))
const options = { people: true, ball: true, tilt: true, viewport: { width: 640, height: 360, ratio: 1 } }
const current = sample(kick, empty(), 3.7)

test('근접 시점은 선택한 선수를 우선하고 좌표가 없으면 전체 보드로 돌아간다', () => {
  const frame = sample(kick, empty(), 2.9)
  assert.deepEqual(focusPoint(frame), frame.b.slice(4))
  const other = frame.p.find((p) => p[0] !== frame.owner && p.length === 9)
  assert.deepEqual(focusPoint(frame, other[0]), other.slice(7))
  assert.deepEqual(focusPoint({ ...frame, b: [] }), frame.p.find((p) => p[0] === frame.owner).slice(7))
  assert.equal(focusPoint({ ...frame, b: [], owner: null }), null)
  assert.equal(focusPoint({ ...frame, state: 'gap' }), null)
  assert.equal(focusPoint({ ...frame, map: false }), null)
  const p = transform(640, 360, true, focusPoint(frame))
  assert.deepEqual(p(...frame.b.slice(4)).slice(0, 2), [320, 360 * 0.52])
})
test('관절이 확인된 동작과 기본 표시는 다르며 화면에 있는 선수를 선택할 수 있다', () => {
  const frame = sample(kick, empty(), 2.9)
  const c = createCanvas(640, 360)
  const opts = { ...options, follow: true }
  const targets = drawPitch(c, kick, empty(), 2.9, frame, opts)
  assert.ok(targets.some((p) => p.idx === frame.owner))
  assert.ok(targets.every((p) => p.x >= 0 && p.x < 640 && p.y >= 0 && p.y < 360))
  const poses = c.toBuffer('image/png')
  drawPitch(c, kick, empty(), 2.9, frame, { ...opts, pose: false })
  assert.ok(!poses.equals(c.toBuffer('image/png')))
  assert.equal(drawPitch(c, kick, empty(), 2.9, frame, { ...opts, people: false }).length, 0)
})

test('team preview samples unmarked shirt pixels and resists a single bright numeral', () => {
  const canvas = createCanvas(1280, 720)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#221133'
  ctx.fillRect(0, 0, 1280, 720)
  ctx.fillStyle = '#e8d51d'
  ctx.fillRect(630, 355, 20, 10)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(640, 355, 1, 10)
  assert.equal(kitSwatch(canvas, 0.5, 0.5), '#e8d51d')
  assert.equal(kitSwatch(canvas, 1, 1), '#221133')
})

test('native canvas draws measured boxes and the ball where expected and can hide each layer', () => {
  const c = createCanvas(1, 1)
  let targets = drawVideo(c, kick, empty(), 3.7, current, options)
  assert.equal(targets.length, current.p.length)
  assert.equal(c.width, 640)
  const [x, y] = current.b.map((v) => v / 2)
  const colors = c.getContext('2d').getImageData(Math.round(x) - 11, Math.round(y) - 11, 23, 23).data
  let marked = 0
  for (let i = 0; i < colors.length; i += 4) {
    if (colors[i] > 190 && colors[i + 1] > 224 && colors[i + 2] < 130 && colors[i + 3] > 150) marked++
  }
  assert.ok(marked > 26)
  const hidden = { ...options, people: false, ball: false }
  targets = drawVideo(c, kick, empty(), 3.7, current, hidden)
  assert.equal(targets.length, 0)
  assert.ok(
    c
      .getContext('2d')
      .getImageData(0, 0, 640, 360)
      .data.every((a) => a === 0)
  )
  const pitchTargets = drawPitch(c, kick, empty(), 3.7, current, options)
  assert.equal(pitchTargets.length, current.p.filter((p) => p.length === 9).length)
  assert.equal(drawPitch(c, kick, empty(), 3.7, current, hidden).length, 0)
})

test('a complete scene with the tactical board encodes to PNG and time-limited data is respected', async () => {
  const future = structuredClone(kick)
  future.events[0].note = 'LATER'
  future.events[0].side = 'H'
  future.events[0].type = 'goal'
  const build = (record, t, tilt = true) =>
    scene({ record, edits: empty(), t, createCanvas, options: { tilt } }).toBuffer('image/png')
  const raw = build(kick, 3.4)
  assert.equal(raw.compare(build(future, 3.4)), 0)
  assert.notEqual(build(kick, 3.7).compare(build(future, 3.7)), 0)
  assert.notEqual(build(kick, 3.7).compare(build(kick, 3.7, false)), 0)
  const output = await loadImage(raw)
  assert.equal(output.width, 1600)
  assert.equal(output.height, 864)
})
