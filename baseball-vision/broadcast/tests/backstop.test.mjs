import test from 'node:test'
import assert from 'node:assert/strict'
import { backstopFit } from '../engine/diamond.mjs'
import { Backstop, backstopRelease } from '../engine/backstop.mjs'
import { LiveScene } from '../public/park-scene.mjs'

test('the mound can touch the clay lane but still needs two converging chalk lines and grass on all sides', () => {
  const data = new Uint8Array(4 * 960 * 540)
  const lines = [0.26, -0.26].map((a) => ({ a, b: 430 - 480 * a, n: 66 }))
  for (let y = 236; y < 461; y++) {
    for (let x = 300; x < 661; x++) {
      const clay = ((x - 480) / 60) ** 2 + ((y - 340) / 14) ** 2 <= 1 || (Math.abs(x - 480) < 6 && y >= 340)
      data.set(clay ? [178, 122, 85, 255] : [57, 118, 43, 255], 4 * (x + y * 960))
    }
  }
  const fit = backstopFit(data, lines)
  assert.equal(fit.x, 480)
  assert.ok(Math.abs(fit.y - 340) < 3)
  assert.equal(fit.home, 480)
  assert.equal(fit.yHome, 430)
  assert.equal(fit.w, 120)
  assert.equal(backstopFit(data, lines.slice(0, 1)), undefined)
  for (let y = 311; y < 328; y++)
    for (let x = 504; x < 590; x++) data.set([28, 28, 31, 255], 4 * (x + y * 960))
  assert.equal(backstopFit(data, lines), undefined)
})

function delivery() {
  const rows = []
  for (let ms = 0; ms < 1500; ms += 50) {
    const set = ms < 550
    const stretch = ms === 550 || ms === 600
    const lift = ms === 950
    const leg = ms > 1200
    rows.push({
      ms,
      h: set ? 37 : ms < 950 ? 33 : lift ? 31 : 26,
      top: lift ? 13 : 5,
      middle: stretch ? 23 : leg ? 19 : 9,
      feet: leg ? 5 : 12
    })
  }
  return rows
}

test('require an ordered windup, extension, rotation, arm raise, bend and plant immediately before the cut', () => {
  const rows = delivery()
  const pick = (q, cut = 1500) => backstopRelease(q, 120, cut)
  assert.equal(pick(rows), 950)
  for (const [key, v] of [
    ['middle', 10],
    ['top', 5],
    ['feet', 11],
    ['h', 37]
  ])
    assert.equal(pick(rows.map((p) => ({ ...p, [key]: v }))), undefined)
  assert.equal(pick(rows.filter((p) => p.ms < 400 || p.ms > 700)), undefined)
  assert.equal(pick(rows, 1700), undefined)
})

const nearHome = { x: 460, y: 388, w: 18, h: 54 }
const onMound = { x: 484, y: 299, w: 12, h: 39 }
function body(p) {
  const joints = Array.from({ length: 17 }, (_, i) => ({
    x: p.x + p.w / 2,
    y: p.y + (p.h * i) / 17,
    c: 0.83
  }))
  return { ...p, joints }
}
function fromBehind() {
  const b = new Backstop()
  b.fit = { home: 490, w: 120 }
  b.rows = delivery()
  for (let ms = 0; ms < 1500; ms += 100) {
    const frame = { ms, shift: { x: 0, y: 0 } }
    b.record(body(onMound), 'pitcher', frame)
    if (ms % 200 === 0) b.record(body(nearHome), 'batter', frame)
  }
  b.fitted = 1400
  return b
}
test('both players must stay on the same side throughout the reverse-angle motion', () => {
  const b = fromBehind()
  assert.equal(b.beforeCut(1500, 0).at, 950)
  assert.equal(b.beforeCut(2000, 0), undefined)
  b.bat[2].x = 510
  assert.equal(b.beforeCut(1500, 0), undefined)
  b.clearTracks()
  assert.equal(b.beforeCut(1500, 0), undefined)
  assert.deepEqual(b.display(1420, []), [])
})
test('replace partial torso boxes, retain other fielders and stop showing people after losing the detail crop', () => {
  const b = fromBehind()
  const partial = { ...nearHome, role: 'player', y: 375, h: 38 }
  const other = { ...partial, x: 298 }
  const input = [partial, other, { ...onMound, role: 'mound' }]
  const p = b.display(1400, input)
  assert.equal(input.length, 3)
  assert.deepEqual(
    p.map((p) => p.role),
    ['player', 'pitcher', 'batter']
  )
  assert.equal(p[0], other)
  assert.equal(b.display(1641, input), input)
  assert.equal(b.display(1900, input), input)
  const start = new Backstop()
  start.fit = b.fit
  start.fitted = 0
  for (const [a, r] of [
    [nearHome, 'batter'],
    [onMound, 'pitcher']
  ])
    start.record(body(a), r, { ms: 0, shift: { x: 0, y: 0 } })
  assert.deepEqual(start.display(0, []), [])
})
test('live view preserves both batting sides on a camera reversal, clearing the old bodies on the cut', () => {
  for (const side of [-1, 1]) {
    const live = new LiveScene()
    function show(start, reverse) {
      let scene
      for (let ms = start; ms <= start + 400; ms += 100) {
        const p = { id: 1, role: 'batter', x: 480 + side * (reverse ? 44 : -44), y: 313, w: 20, h: 42 }
        if (reverse) p.backstopHome = 490
        const people = reverse ? [p] : [p, { id: 2, role: 'catcher', x: 480, y: 331, w: 20, h: 34 }]
        scene = live.update({ ms, camera: { start }, view: reverse ? 'field' : 'plate', people, ball: [] })
        if (ms === start) assert.equal(scene.people.length, 0)
      }
      return scene.people.find((q) => q.role === 'batter')
    }
    assert.equal(Math.sign(show(0, true).x), side)
    assert.equal(Math.sign(show(500, false).x), side)
  }
})
