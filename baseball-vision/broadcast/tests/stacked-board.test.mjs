import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { findStack, stackBoxes, stackReference, stackHalf, stackDigits } from '../public/stacked-board.mjs'
import { restoreBoard } from '../public/auto-board.mjs'

function panel(x = 63, y = 31) {
  const ctx = createCanvas(1280, 720).getContext('2d')
  const paint = (color, u, v, w, h) => {
    ctx.fillStyle = color
    ctx.fillRect(x + u, y + v, w, h)
  }
  paint('#fff', 0, 0, 178, 155)
  paint('#000', 0, 102, 22, 53)
  paint('#b80b37', 71, 20, 107, 32)
  paint('#151c3a', 71, 52, 107, 31)
  paint('#000', 32, 101, 146, 3)
  return ctx
}

test('anchor follows the whole graphic and reconstructs the same layout across placement offsets', () => {
  for (const [x, y] of [
    [63, 31],
    [57, 26],
    [99, 63]
  ]) {
    const ctx = panel(x, y)
    const b = findStack(ctx)
    assert.deepEqual(b, stackBoxes(x, y, 178, 155))
    assert.deepEqual(stackReference(JSON.parse(JSON.stringify(b))), b)
    assert.ok(b.pitchTally[2] * 1280 > 32)
  }
})

test('a blank white overlay, edge near the frame and shifted team blocks cannot locate a scoreboard', () => {
  const ctx = panel()
  ctx.fillStyle = 'white'
  ctx.fillRect(63, 31, 178, 155)
  assert.equal(findStack(ctx), undefined)
  assert.equal(findStack(panel(1, 20)), undefined)
  assert.equal(findStack(panel(67, 78)), undefined)
  ctx.fillStyle = 'black'
  ctx.fillRect(65, 50, 101, 72)
  assert.equal(findStack(ctx), undefined)
  assert.equal(stackReference({ anchor: [NaN, 1, 1, 1] }), undefined)
  assert.equal(stackReference({ anchor: [0, 0, 0, 0] }), undefined)
})

test('both inning arrows present need one dark active arrow and one pale inactive arrow', () => {
  const ctx = createCanvas(18, 55).getContext('2d')
  const arrows = (up, down) => {
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, 18, 55)
    for (const [shade, y] of [
      [up, 4],
      [down, 43]
    ]) {
      ctx.fillStyle = shade
      ctx.fillRect(3, y, 12, 9)
    }
    return stackHalf(ctx.getImageData(0, 0, 18, 55))
  }
  assert.equal(arrows('#333', '#ccc'), 'away')
  assert.equal(arrows('#dedede', '#555'), 'home')
  assert.equal(arrows('#444', '#444'), null)
  assert.equal(arrows('#333', '#888'), null)
  assert.equal(arrows('#ccc', '#fff'), null)
})

test('digit votes preserve three digits, withhold ambiguous shapes and reject invalid zeroes', () => {
  const image = createCanvas(32, 19).getContext('2d').getImageData(0, 0, 32, 19)
  const read = (field, f) => stackDigits(image, field, f)
  assert.equal(
    read('pitchTally', () => '114'),
    '114'
  )
  assert.equal(
    read('kmh', () => '143'),
    '143'
  )
  assert.equal(
    read('home', () => '0'),
    '0'
  )
  assert.equal(
    read('inning', () => '0'),
    null
  )
  assert.equal(
    read('slot', () => '0'),
    null
  )
  assert.equal(
    read('away', () => '01'),
    null
  )
  assert.equal(
    read('inning', (_, q) => (q < 0.5 ? '5' : '6')),
    null
  )
  let t = 0
  assert.equal(
    read('inning', () => (t++ === 1 ? '5' : null)),
    null
  )
  assert.equal(
    stackDigits({ width: 1280, height: 720 }, 'inning', () => {
      throw Error()
    }),
    null
  )
})

test('a stack profile rejects inconsistent geometry before reading any caption', () => {
  const ctx = panel(),
    boxes = findStack(ctx)
  boxes.home[1] += 1 / 720
  assert.throws(() => restoreBoard(ctx, { layout: 'stack', boxes }, [], createCanvas), /점수판 위치/)
})
