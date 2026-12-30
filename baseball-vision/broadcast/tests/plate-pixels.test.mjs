import test from 'node:test'
import assert from 'node:assert/strict'
import { PlatePixels } from '../engine/plate-pixels.mjs'
import { width, height } from '../engine/field.mjs'

const ms = (i) => Math.round((i * 1000) / 30)
const event = {
  kind: 'pitch',
  view: 'plate',
  ball: [3, 4, 6, 7].map((i) => ({ ms: ms(i), x: 410 + 9 * i, y: 218 + 3 * i, pan: [i, 0] }))
}
function shot({ mode = 'point', skip = -1, cut = -1, until = 12 } = {}) {
  const window = new PlatePixels()
  const frame = new Uint8Array(width * height)
  for (let i = 0; i <= until; i++) {
    if (i === skip) continue
    frame.fill(68)
    const dot = (u, v, r = 2, level = 224) => {
      for (let y = v - r; y <= v + r; y++) for (let x = u - r; x <= u + r; x++) frame[y * width + x] = level
    }
    const x = 410 + 9 * i,
      y = 218 + 3 * i
    if (mode === 'point' && i >= 2 && i <= 8) dot(x, y + (i === 5 ? 2 : 0))
    if (mode === 'body' && i === 5) dot(x, y, 10)
    if (mode === 'stationary') dot(450 + i, 233)
    if (mode === 'multiple' && i === 5) {
      dot(x - 3, y)
      dot(x + 3, y)
    }
    if (mode === 'noise' && i === 5) dot(x, y, 0)
    window.add({ ms: ms(i), shift: { x: i, y: 0 }, dx: 1, dy: 0, field: true, cut: i === cut }, frame)
  }
  return window
}

function overSign({
  flip = false,
  reverse = false,
  leg = false,
  large = false,
  cut = false,
  slow = false
} = {}) {
  const window = new PlatePixels()
  const frame = new Uint8Array(width * height)
  const x0 = flip ? 640 : 320,
    sign = flip ? -1 : 1
  const context = { pitcher: { x: x0, y: 361 }, home: { x: x0 + sign * 206, y: 290 }, at: ms(4) }
  for (let i = 0; i < 21; i++) {
    frame.fill(83)
    for (let y = 200; y < 252; y++)
      for (let x = 300; x < 660; x++) if (x % 49 < 11) frame[y * width + x] = 165
    const f = reverse ? 18 - i : i
    if (i >= 4 && i <= 14 && i !== 9) {
      const px = x0 + sign * (31 + (f - 4) * (slow ? 2 : 14))
      const py = leg ? 311 : Math.round(222 + 0.31 * (i - 6) ** 2)
      const r = large ? 16 : 4
      for (let y = -r; y <= r; y++)
        for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r) frame[(py + y) * width + x + px] = 213
    }
    window.add({ ms: ms(i), shift: { x: 0, y: 0 }, dx: 0, dy: 0, field: true, cut: cut && i === 10 }, frame)
  }
  return window.findDelivery(context)
}
test('a two-sided search over a sign returns measured centers on both sides of an occlusion', () => {
  for (const flip of [false, true]) {
    const result = overSign({ flip })
    assert.ok(result.length >= 8)
    assert.ok(!result.some((p) => p.ms === ms(9)))
    for (const p of result) {
      const i = Math.round((p.ms * 30) / 1000)
      assert.ok(Math.abs(p.x - ((flip ? 640 : 320) + (flip ? -1 : 1) * (31 + (i - 4) * 14))) <= 2)
      assert.ok(Math.abs(p.y - 222 - 0.31 * (i - 6) ** 2) <= 2)
    }
  }
})
test('a forward step, large sleeve, reverse motion and camera edit cannot complete a delivery', () => {
  for (const key of ['reverse', 'leg', 'large', 'cut', 'slow'])
    assert.equal(overSign({ [key]: true }), undefined, key)
})

test('remeasure the actual pixel center in a gap and adjacent frames without changing the release', () => {
  const window = shot()
  const observed = window.measure(event, ms(12))
  assert.deepEqual(
    observed.map((p) => p.ms),
    [2, 3, 4, 5, 6, 7, 8].map(ms)
  )
  assert.deepEqual(
    observed.find((p) => p.ms === ms(5)),
    { ms: ms(5), x: 455, y: 235, pan: [5, 0] }
  )
  assert.equal(event.ball.length, 4)
  const longer = [...event.ball, { ms: ms(9), x: 491, y: 245 }]
  assert.equal(window.longer(observed, longer), true)
  assert.equal(window.longer(observed, [...event.ball, observed.at(-1)]), false)
  assert.equal(window.longer(observed, longer.slice(1)), false)
  assert.equal(window.longer([...observed], longer), false)
  assert.equal(window.measure({ ...event, ball: observed }, ms(12)), undefined)
})

test('a held picture is checked against actual brightness on each frame independently', () => {
  const fill = (visible) => {
    const window = new PlatePixels()
    const frame = new Uint8Array(width * height)
    for (let i = 0; i <= 12; i++) {
      frame.fill(80)
      const n = i === 5 ? 4 : i
      if (visible || i !== 5)
        for (let y = 228; y <= 232; y++) frame.fill(230, y * width + 412 + 8 * n, y * width + 417 + 8 * n)
      window.add(
        { ms: ms(i), field: true, delta: i === 5 ? 0 : 3, dx: 0, dy: 0, shift: { x: 0, y: 0 } },
        frame
      )
    }
    const ball = [3, 4, 6, 7].map((i) => ({ ms: ms(i), x: 414 + 8 * i, y: 230 }))
    return window.measure({ ...event, ball }, ms(12))?.find((p) => p.ms === ms(5))
  }
  assert.deepEqual(fill(true), { ms: ms(5), x: 446, y: 230 })
  assert.equal(fill(false), undefined)
})

test('a cut may close a flight early, but no post-cut frame is used as a neighbor', () => {
  const cropped = shot({ until: 8 })
  assert.equal(cropped.measure(event, ms(9)), undefined)
  const result = cropped.measure(event, ms(9), true)
  assert.deepEqual(
    result.map((p) => p.ms),
    [2, 3, 4, 5, 6, 7].map(ms)
  )
  assert.equal(shot({ cut: 5, until: 8 }).measure(event, ms(9), true), undefined)
})

test('a quiet frame can still contain a moving ball, including after a held or missed picture', () => {
  for (const sequence of [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    [0, 1, 2, 3, 4, 5, 5, 6, 7, 8],
    [0, 1, 2, 3, 4, 5, 7, 8, 9, 10],
    [0, 1, 2, 3, 4, 5, null, 7, 8, 9]
  ]) {
    const window = new PlatePixels()
    const frame = new Uint8Array(width * height)
    const pos = (i) => ({ ms: ms(i), x: 422 + 11 * sequence[i], y: 211 + sequence[i] })
    for (let i = 0; i <= 10; i++) {
      frame.fill(73)
      if (sequence[i] != null) {
        const { x, y } = pos(i)
        for (let j = y - 2; j <= y + 2; j++) frame.fill(221, j * width + x - 2, j * width + x + 3)
      }
      window.add(
        { ms: ms(i), field: true, dx: 0, dy: 0, delta: i === 6 ? 0.6 : 3, shift: { x: 0, y: 0 } },
        frame
      )
    }
    const path = window.measure({ ...event, ball: [2, 3, 4, 5].map(pos) }, ms(10))
    assert.deepEqual(
      path?.find((p) => p.ms === ms(6)),
      sequence[6] == null ? undefined : pos(6)
    )
    assert.deepEqual(
      path?.find((p) => p.ms === ms(7)),
      pos(7)
    )
  }
})

test('missing frames, static marks, bright clothing, ambiguous targets and other shots add no positions', () => {
  for (const mode of ['empty', 'stationary', 'body', 'noise', 'multiple'])
    assert.equal(shot({ mode }).measure(event, ms(12)), undefined, mode)
  assert.ok(
    !shot({ skip: 5 })
      .measure(event, ms(12))
      ?.some((p) => p.ms === ms(5))
  )
  assert.equal(shot({ cut: 7 }).measure(event, ms(12)), undefined)
  assert.equal(shot().measure({ ...event, view: 'field' }, ms(12)), undefined)
  assert.equal(shot().measure({ ...event, kind: 'repeat' }, ms(12)), undefined)
  assert.equal(shot().measure(event, ms(9)), undefined)
  const short = shot()
  short.reset()
  assert.equal(short.measure(event, ms(12)), undefined)
})
