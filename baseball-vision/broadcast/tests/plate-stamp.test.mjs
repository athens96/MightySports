import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { platePixelTop } from '../engine/plate-pixels.mjs'
import { PlateStamp } from '../engine/plate-stamp.mjs'
import { plateReferences, compareWindows } from './check-plate-window.mjs'

const pitch = { kind: 'pitch', id: 1, ms: 1000, plateWindow: { x: 500, y: 233, w: 38, h: 52 } }
function image(style, caption = '88', x = 481, y = 238) {
  const c = createCanvas(960, 388).getContext('2d')
  c.fillStyle = '#333'
  c.fillRect(0, 0, 960, 388)
  if (style) {
    c.translate(x, y - platePixelTop)
    c.fillStyle = c.strokeStyle = '#e3e3e3'
    c.lineWidth = 1.65
    c.beginPath()
    c.arc(0, 0, style === 'ring' ? 4.2 : 3.4, 0, Math.PI * 2)
    if (style === 'ring') c.stroke()
    else c.fill()
    c.textAlign = 'center'
    c.font = 'bold 12px Arial'
    c.fillText(caption, 0, 16, 13)
  }
  const a = c.getImageData(0, 0, 960, 388).data
  const out = new Uint8Array(a.length / 4)
  for (let i = 0; i < out.length; i++) out[i] = a[4 * i]
  return out
}
const empty = image(),
  dot = image('dot'),
  ring = image('ring')
function read(framesFor, event = pitch, freeze = false) {
  const reader = new PlateStamp(),
    frames = [],
    found = []
  for (let ms = 620; ms < 3740; ms += 40) {
    frames.push({ ms, pixels: framesFor(ms), clock: freeze && ms > 1530 ? 1530 : ms })
    if (frames.length > 23) frames.shift()
    const result = reader.read(ms, frames, ms >= 1410 ? event : undefined)
    if (result) found.push(result)
  }
  reader.reset()
  assert.equal(reader.baseline, null)
  return found
}

test('a dot and a ring each need a new stable numeric overlay, with their own confirmation clock', () => {
  for (const [style, pixels] of [
    ['dot', dot],
    ['ring', ring]
  ]) {
    const list = read((ms) => (ms >= 1530 ? pixels : empty))
    assert.equal(list.length, 1, style)
    const [m] = list
    assert.equal(m.style, style)
    assert.equal(m.source, 'plate')
    assert.ok(Math.hypot(m.x - 481, m.y - 238) <= 2)
    assert.ok(m.at > 1530 && m.confirmed - m.at >= 90 && m.confirmed < 2700)
    assert.equal(m.speed, undefined)
  }
})

test('discard textless dots, frozen or old overlays, flashes, switches and untracked pitches', () => {
  const blank = image('dot', '')
  const prior = (ms) => (ms >= 1530 ? dot : empty)
  for (const f of [
    () => empty,
    () => ring,
    (ms) => (ms >= 1530 ? blank : empty),
    (ms) => (ms >= 1530 && ms <= 1660 ? ring : empty),
    (ms) => (ms >= 1530 && ms % 80 === 20 ? dot : empty),
    (ms) => (ms >= 3400 ? dot : empty)
  ])
    assert.deepEqual(read(f), [])
  assert.deepEqual(read(prior, pitch, true), [])
  assert.deepEqual(read(prior, { ...pitch, plateWindow: null }), [])
  assert.deepEqual(read(prior, { ...pitch, kind: 'repeat' }), [])
})

test('fixed sample counts preserve hidden graphics, wrong positions and absent ball frames as separate failures', () => {
  const list = plateReferences()
  const results = compareWindows(() => undefined, list)
  assert.equal(results.total, 31)
  assert.equal(results.marks.empty, 6)
  assert.equal(results.marks.missing, 25)
  const revised = compareWindows(() => undefined, plateReferences(true))
  assert.equal(revised.marks.missing, 26)
  assert.equal(revised.marks.empty, 5)
  assert.deepEqual(
    plateReferences(true).map((r) => r.ball),
    list.map((r) => r.ball)
  )
  assert.equal(results.boxes.missing, 28)
  assert.equal(results.ball.missing, 31)
  const result = compareWindows(
    (r) => ({
      p: { ms: r.ms, ball: [{ ...r.ball, x: r.ball.x + 6 }], plateWindow: r.box },
      m: r.mark && { ...r.mark, style: 'wrong' }
    }),
    list
  )
  assert.equal(result.marks.wrong, 25)
  assert.equal(result.ball.wrong, 31)
  assert.equal(result.boxes.match, 28)
})
