import assert from 'node:assert/strict'
import test from 'node:test'
import { createCanvas } from '@napi-rs/canvas'
import { readStripName } from '../public/strip-name.mjs'
import { finalMark } from '../public/graphics.mjs'

// Synthetic labels use independently drawn rectangular strokes and a
// modest blur to simulate a scaled, compressed broadcast.
function caption(name = 'H. LEE', right = false) {
  const w = right ? 133 : 135
  const ctx = createCanvas(w, 23).getContext('2d')
  ctx.fillStyle = '#222'
  ctx.fillRect(0, 0, w, 23)
  let x = right ? 2 : 1
  const y = right ? 5 : 6
  ctx.fillStyle = '#bdbdbd'
  for (const letter of name) {
    const stroke = (a, b, s, h) => ctx.fillRect(x + a, y + b, s, h)
    if (letter === ' ') {
      x += 5
      continue
    }
    if (letter === '.') {
      stroke(0, 11, 2, 3)
      x += 2
      continue
    }
    stroke(0, 0, 3, 14)
    if (letter === 'H') {
      stroke(6, 0, 3, 14)
      stroke(0, 5.5, 9, 3)
      x += 11
      continue
    }
    if (letter === 'I') {
      x += 5
      continue
    }
    if (letter !== 'F') stroke(0, 11, 7, 3)
    if (letter === 'E' || letter === 'F') {
      stroke(0, 0, 7, 3)
      stroke(0, 5.5, 6, 3)
    }
    x += 9
  }
  const im = ctx.getImageData(0, 0, w, 23)
  const src = im.data.slice()
  for (let i = w + 1; i < w * 22 - 1; i++)
    for (let j = 0; j < 3; j++)
      im.data[4 * i + j] =
        0.48 * src[4 * i + j] + 0.13 * [-w, -1, 1, w].reduce((v, x) => v + src[4 * (i + x) + j], 0)
  return im
}

function finalImage() {
  const c = createCanvas(68, 26).getContext('2d')
  c.fillStyle = '#07233d'
  c.fillRect(0, 0, 68, 26)
  c.fillStyle = '#fff'
  c.translate(8, 3)
  c.scale(1, 1.25)
  const rect = (x, y, w, h) => c.fillRect(x, y, w, h)
  rect(0, 0, 3, 16)
  rect(0, 0, 8, 3)
  rect(0, 6, 7, 3)
  rect(10, 0, 3, 16)
  rect(17, 0, 3, 16)
  rect(24, 0, 3, 16)
  for (let i = 0; i < 16; i++) rect(17 + i * 0.49, i, 3, 1)
  for (let i = 0; i < 16; i++) {
    rect(33 - i * 0.25, i, 3, 1)
    rect(34 + i * 0.25, i, 3, 1)
  }
  rect(31, 10, 8, 2)
  rect(44, 0, 3, 16)
  rect(44, 13, 8, 3)
  return c
}
test('both panel positions read a surname and initial from pixels and keep the supplied spelling', () => {
  for (const right of [true, false]) {
    const panel = caption('H. LEE', right)
    assert.equal(readStripName(panel, right), 'H. LEE')
    assert.equal(readStripName(panel, right, ['Harvey Lée', 'Franco Lee', 'H. Hill']), 'Harvey Lée')
    assert.equal(readStripName(caption('F. LEE', right), right, ['Franco Lee', 'H. Lee']), 'Franco Lee')
    assert.equal(readStripName(caption('H. HILL', right), right, ['Harvey Lee', 'Hugo Hill']), 'Hugo Hill')
  }
})

test('ties, other surnames, no dot, overlays, a partial reveal and blanks are not plausible names', () => {
  const roster = ['Harvey Lee']
  const panel = caption()
  assert.equal(readStripName(panel, false, [...roster, 'Hugo Lee']), null)
  assert.equal(readStripName(panel, false, ['Hugo Hill', 'Ken Lam']), null)
  assert.equal(readStripName(caption('H LEE'), false, roster), null)
  assert.equal(readStripName(caption('LEE'), false), null)
  assert.equal(readStripName(caption('H.'), false), null)
  assert.equal(readStripName(caption(''), false), null)
  assert.equal(readStripName({ ...panel, height: 22 }, false), null)
})

test('the final caption requires all five letters, including the strokes of the narrow I and L', () => {
  const image = (ctx) => ctx.getImageData(0, 0, 68, 26)
  assert.ok(finalMark(image(finalImage())) >= 0.92)
  for (const x of [0, 10, 17, 29, 44]) {
    const c = finalImage()
    c.clearRect(x, 0, 8, 16)
    assert.equal(finalMark(image(c)), 0)
  }
  assert.equal(finalMark(caption()), 0)
})
