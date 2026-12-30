import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { inspectField, FrameSampler, width, height } from '../engine/field.mjs'
import { Flights } from '../engine/flights.mjs'

function draw(i, { pan = 0, ball = true, change = false, farm = false } = {}) {
  const ctx = createCanvas(width, height).getContext('2d')
  ctx.fillStyle = farm ? '#494b86' : '#598539'
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = farm ? '#ae7fd9' : '#ab6940'
  ctx.fillRect(0, 285, width, 160)
  ctx.fillStyle = 'white'
  for (let j = 0; j < 12; j++) {
    const x = j * 92 + pan + 10
    ctx.fillRect(x, 100 + (j % 5) * 60, 8, 7)
    ctx.fillRect(x, 135 + (j % 4) * 45, 4, 25)
  }
  ctx.fillStyle = '#eee'
  ctx.fillRect(0, 0, 250, 55)
  ctx.fillStyle = '#040424'
  ctx.fillText('HOME ' + (change ? i : 0), 55, 30)
  if (ball) {
    ctx.fillStyle = '#faf7ee'
    ctx.beginPath()
    ctx.arc(260 + 19 * i + pan, 206 + 5 * i, 4, 0, Math.PI * 2)
    ctx.fill()
  }
  return ctx.getImageData(0, 0, width, height).data
}

test('a field is recognized from the playing surface with no scoreboard or target', () => {
  const a = inspectField(draw(0))
  assert.equal(a.field, true)
  assert.ok(a.grass > 0.2 && a.clay > 0.1)
  assert.equal(inspectField(draw(0, { farm: true })).field, false)
  assert.equal(inspectField(new Uint8Array(width * height * 4)).black, true)
})

test('turf bleached by hard sunlight counts in low strips beside soil only', () => {
  const view = (rows) => {
    const ctx = createCanvas(width, height).getContext('2d')
    ctx.fillStyle = '#35507c'
    ctx.fillRect(0, 0, width, height)
    for (const [colour, top, bottom] of rows) {
      ctx.fillStyle = colour
      ctx.fillRect(0, top, width, bottom - top)
    }
    return inspectField(ctx.getImageData(0, 0, width, height).data)
  }
  const [turf, soil] = ['rgb(210,212,126)', 'rgb(230,168,136)']
  const found = view([[turf, 440, 460], [soil, 460, 490], [turf, 490, 540]])
  assert.deepEqual([found.field, found.sunlit], [true, true])
  // A yellow banner has no soil beside it, a yellow panel also fills the top.
  assert.equal(view([[turf, 440, 540]]).field, false)
  assert.equal(view([[turf, 0, 460], [soil, 460, 490], [turf, 490, 540]]).sunlit, false)
})

test('shaded turf, infield and a sunny foreground require the field layout, not just their colors', () => {
  const c = createCanvas(width, height).getContext('2d')
  c.fillStyle = '#252646'
  c.fillRect(0, 0, width, height)
  const band = (color, y, h) => {
    c.fillStyle = color
    c.fillRect(0, y, width, h)
  }
  const scene = () => inspectField(c.getImageData(0, 0, width, height).data)
  band('#eadc83', 421, 81)
  assert.equal(scene().field, false)
  band('#334f53', 300, 43)
  assert.equal(scene().field, false)
  band('#584c5e', 346, 55)
  const frame = scene()
  assert.ok(frame.field && frame.grass > 0.1 && frame.clay > 0.07)
  band('#252646', 300, 43)
  band('#334f53', 408, 40)
  assert.equal(scene().field, false)
})

test('a warm night field needs all three bands above the caption even when grass is not green', () => {
  const c = createCanvas(width, height).getContext('2d')
  const band = (rgb, y, h) => {
    c.fillStyle = rgb
    c.fillRect(0, y, width, h)
  }
  const frame = () => inspectField(c.getImageData(0, 0, width, height).data)
  band('#242344', 0, height)
  band('#efebdc', 430, 90)
  band('#a96b52', 370, 32)
  band('#868450', 404, 25)
  assert.equal(frame().field, false)
  band('#6c6551', 342, 24)
  assert.equal(frame().field, true)
  assert.equal(frame().plateBands, true)
  band('#242344', 404, 25)
  assert.equal(frame().field, false)
})

function follow(opts) {
  const sampler = new FrameSampler(),
    tracker = new Flights()
  const paths = []
  for (let i = 0; i < 10; i++) {
    const ms = i * 33
    const f = sampler.sample(draw(i, opts(i)), ms)
    const { best } = tracker.update(f, [])
    if (best) paths.push(best)
  }
  return paths
}

test('a ball is acquired without a seed and follows the measured centers', () => {
  const paths = follow(() => ({}))
  assert.ok(paths.length >= 4)
  const last = paths.at(-1)
  assert.ok(last.points.length >= 7)
  for (const p of last.points) {
    const i = p.ms / 33
    assert.ok(Math.hypot(p.x - 260 - 19 * i, p.y - 206 - 5 * i) < 2)
  }
})

test('moving the camera or changing captions alone never creates a flight', () => {
  assert.equal(follow((i) => ({ ball: false, change: true, pan: i * 8 })).length, 0)
})

test('the local contrast gate keeps a moving ball in a dimmed player', () => {
  const sampler = new FrameSampler(),
    tracker = new Flights()
  let path
  for (let i = 0; i < 8; i++) {
    const pixels = draw(i)
    for (let j = 0; j < pixels.length; j += 4) for (let k = 0; k < 3; k++) pixels[j + k] *= 0.6
    const frame = sampler.sample(pixels, i * 33)
    const { best } = tracker.update(frame, [])
    if (best) path = best
  }
  assert.ok(path?.points.length >= 6)
  assert.ok(Math.abs(path.points.at(-1).x - (260 + 19 * 7)) < 2)
})
