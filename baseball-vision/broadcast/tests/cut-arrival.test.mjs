import test from 'node:test'
import assert from 'node:assert/strict'
import { sideExtension, arrivalCenters } from '../engine/release.mjs'
import { PlayDetector } from '../engine/plays.mjs'
import { validateVision, emptyVision } from '../public/observations.mjs'

const setup = [
  { role: 'mound', u: 200, lean: 0.02, reach: 0.18, stride: 0.1 },
  { role: 'mound', u: 208, lean: 0.04, reach: 0.21, stride: 0.26 },
  { role: 'player', u: 230, lean: 0.07, reach: 0.52, stride: 0.67 },
  { role: 'player', u: 249, lean: 0.09, reach: 0.43, stride: 0.69 },
  { role: 'player', u: 283, lean: 0.21, reach: 0.15, stride: 0.72 },
  { role: 'player', u: 288, lean: 0.24, reach: 0.1, stride: 0.64 }
].map((p, i) => ({ ...p, h: 172, w: 180, y: 371, ms: i * 100 }))
const pc = { x: 380, y: 293 },
  home = { x: 588, y: 276 }
function board(changes = {}) {
  const list = [0, 0, 1, 2, 3, 4, null, null, null]
  return list.map((step, i) => {
    const pixels = new Uint8Array(960 * 385).fill(67)
    const spot = (x, y) => {
      for (let b = y - 2; b <= y + 2; b++)
        for (let a = x - 3; a <= x + 3; a++) pixels[(b - 54) * 960 + a] = 223
    }
    if (step != null && i !== changes.hide) {
      const x = changes.reverse ? 572 - 10 * step : 529 + 10 * step
      const y = 222 + 8 * step
      spot(x, y)
      if (changes.ambiguous) spot(x + 3, y + 34)
    }
    // A bright sponsor mark stays on the background.
    spot(555, 186)
    return {
      pixels,
      x: 0,
      y: 0,
      ms: 600 + Math.round((i * 1000) / 30),
      clock: Math.max(0, i - 1) * 33,
      exposure: 1
    }
  })
}
test('the side of the mound must show extension then follow-through on one track immediately before the edit', () => {
  const check = (p, at = 600) => sideExtension(new Map([[7, p]]), at)
  assert.equal(check(setup), true)
  assert.equal(check(setup, 890), false)
  assert.equal(check(setup.map((p) => ({ ...p, role: 'player' }))), false)
  assert.equal(check(setup.map((p) => ({ ...p, reach: 0.2 }))), false)
  assert.equal(check(setup.map((p) => ({ ...p, u: 200 }))), false)
  assert.equal(check(setup.map((p) => ({ ...p, lean: 0.1 }))), false)
  assert.equal(
    sideExtension(
      new Map([
        [1, setup.slice(0, 4)],
        [2, setup.slice(4)]
      ]),
      600
    ),
    false
  )
})
test('an edit into a short incoming flight requires distinct points wholly in the new shot', () => {
  const frames = board()
  const path = arrivalCenters(frames, 54, pc, home)
  assert.deepEqual(
    path.map((p) => p.x),
    [529, 529, 539, 549, 559, 569]
  )
  assert.deepEqual(
    path.map((p) => p.ms),
    frames.slice(0, 6).map((p) => p.ms)
  )
  assert.equal(new Set(path.map((p) => p.x)).size, 5)
  for (const f of [
    board({ hide: 3 }),
    board({ reverse: true }),
    board({ ambiguous: true }),
    frames.slice(0, 8)
  ]) {
    assert.equal(arrivalCenters(f, 54, pc, home), undefined)
  }
})
test('the arrival does not bridge an interruption or a pitch already counted before a cut', () => {
  const d = new PlayDetector()
  d.fromSide = true
  d.platePixels.frames = board()
  d.block(750, 'advert')
  assert.equal(d.fromSide, false)
  assert.equal(d.platePixels.frames.length, 0)
  d.shotPitch = { kind: 'pitch', id: 1 }
  d.checkArrival(868)
  assert.deepEqual(d.changed, [])
  const invalid = {
    kind: 'flight',
    id: 1,
    view: 'field',
    ms: 1200,
    startMs: 1200,
    endMs: 1200,
    confirmed: 1200,
    signals: ['cutArrival'],
    ball: [],
    player: []
  }
  assert.equal(validateVision({ ...emptyVision(), events: [invalid] }), false)
})
