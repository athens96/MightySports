import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import {
  makeTemplates,
  readNumber,
  readLamps,
  calibrate,
  readBoard,
  exclusion,
  InputProbe
} from '../public/vision.mjs'

const templates = makeTemplates(createCanvas)

test('reads one and two digits on both light and dark backgrounds', () => {
  for (const dark of [true, false]) {
    for (const font of ['Arial', 'Helvetica Neue', 'Verdana']) {
      for (const value of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 20, 27]) {
        const ctx = createCanvas(60, 36).getContext('2d')
        ctx.fillStyle = dark ? '#071e3b' : '#f8f7e4'
        ctx.fillRect(0, 0, 60, 36)
        ctx.fillStyle = dark ? '#fff' : '#121720'
        ctx.font = 'bold 30px "' + font + '"'
        ctx.textAlign = 'center'
        ctx.fillText(String(value), 30, 28)
        assert.equal(readNumber(ctx.getImageData(0, 0, 60, 36), templates), value, font + ' ' + value)
      }
    }
  }
})

test('a blank screen or a uniform region is never a score of zero', () => {
  const ctx = createCanvas(640, 360).getContext('2d')
  ctx.fillStyle = '#0b0c01'
  ctx.fillRect(0, 0, 640, 360)
  assert.equal(readNumber(ctx.getImageData(0, 0, 48, 36), templates), null)
  assert.throws(() =>
    calibrate(
      ctx,
      { anchor: [0, 0, 0.1, 0.1], away: [0.1, 0, 0.1, 0.1], home: [0.1, 0.2, 0.1, 0.1] },
      templates
    )
  )
})

test('same numbers on an ad are ignored when the team label disappears', () => {
  const ctx = createCanvas(600, 300).getContext('2d')
  ctx.fillStyle = '#142446'
  ctx.fillRect(0, 0, 600, 300)
  ctx.fillStyle = '#fff'
  ctx.font = 'bold 25px Arial'
  ctx.fillText('LIONS', 10, 24)
  ctx.fillText('0', 142, 24)
  ctx.fillText('1', 142, 54)
  const boxes = { anchor: [0, 0, 0.2, 0.1], away: [0.2, 0, 0.1, 0.1], home: [0.2, 0.1, 0.1, 0.1] }
  const board = calibrate(ctx, boxes, templates)
  assert.equal(readBoard(ctx, board, templates).kind, 'score')
  ctx.fillText('AD', 420, 80)
  const skip = exclusion(ctx, [0.69, 0.19, 0.1, 0.1])
  const probe = new InputProbe(createCanvas)
  assert.equal(probe.read(ctx, board, templates, skip, 0).kind, 'advert')
  ctx.fillStyle = '#142446'
  ctx.fillRect(400, 50, 100, 46)
  assert.equal(probe.read(ctx, board, templates, skip, 1000).kind, 'score')
  ctx.fillStyle = '#246936'
  ctx.fillRect(0, 0, 120, 30)
  ctx.fillStyle = '#fff'
  ctx.fillText('SALE', 10, 24)
  assert.equal(readBoard(ctx, board, templates).kind, 'absent')
})

test('detects a black video center with visible controls, a paused source and resumption', () => {
  const ctx = createCanvas(640, 360).getContext('2d')
  const probe = new InputProbe(createCanvas)
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 320, 640, 30)
  assert.equal(probe.inspect(ctx, 0), 'black')
  ctx.fillStyle = '#295938'
  ctx.fillRect(0, 0, 640, 360)
  assert.equal(probe.inspect(ctx, 250), 'visible')
  assert.equal(probe.inspect(ctx, 6750), 'frozen')
  ctx.fillStyle = 'white'
  ctx.fillRect(100, 100, 50, 50)
  assert.equal(probe.inspect(ctx, 7000), 'moving')
})

test('invalid profile coordinates cannot allocate arbitrary pixel buffers', () => {
  const ctx = createCanvas(100, 100).getContext('2d')
  for (const box of [
    [-1, 0, 1, 1],
    [0, 0, 2, 0.1],
    [0, 0, 0, 0.3],
    [0, 0, 0.5, 0.5]
  ]) {
    assert.throws(() => exclusion(ctx, box), /영역/)
  }
})

test('lamp reader requires visible, contiguous lights and never converts a blank row to zero', () => {
  const ctx = createCanvas(60, 20).getContext('2d')
  const row = (colors, key) => {
    const len = key === 'balls' ? 3 : 2
    ctx.fillStyle = '#081820'
    ctx.fillRect(0, 0, 60, 20)
    for (const [i, color] of colors.entries()) {
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(10 + i * 20, 10, 7, 0, Math.PI * 2)
      ctx.fill()
    }
    return readLamps(ctx.getImageData(0, 0, len * 20, 20), key)
  }
  const dark = '#566573',
    green = '#49db89'
  assert.equal(row([], 'balls'), null)
  assert.equal(row([dark, dark, dark], 'balls'), 0)
  assert.equal(row([green, green, dark], 'balls'), 2)
  assert.equal(row([dark, green, dark], 'balls'), null)
  assert.equal(row(['#ffd932', dark], 'strikes'), 1)
  assert.equal(row(['#e84534', '#e84534'], 'outs'), 2)
  assert.equal(row(['#e84534', dark], 'strikes'), null)
})

test('out lamps may show a navy score strip through a closed bright ring, never just a blue patch', () => {
  const c = createCanvas(40, 20).getContext('2d')
  const outs = () => readLamps(c.getImageData(0, 0, 40, 20), 'outs')
  c.fillStyle = '#03253f'
  c.fillRect(0, 0, 40, 20)
  c.fillStyle = '#869199'
  c.fillRect(0, 0, 40, 2)
  assert.equal(outs(), null)
  for (const x of [10, 30]) {
    c.strokeStyle = '#82929e'
    c.lineWidth = 2
    c.beginPath()
    c.arc(x, 10, 8, 0, Math.PI * 2)
    c.stroke()
  }
  assert.equal(outs(), 0)
  c.fillStyle = '#c01e0c'
  c.beginPath()
  c.arc(10, 10, 6, 0, Math.PI * 2)
  c.fill()
  assert.equal(outs(), 1)
  c.fillStyle = '#0c48bc'
  c.beginPath()
  c.arc(30, 10, 6, 0, Math.PI * 2)
  c.fill()
  assert.equal(outs(), null)
})
