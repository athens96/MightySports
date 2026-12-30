import test from 'node:test'
import assert from 'node:assert/strict'
import { width, height } from '../engine/field.mjs'
import { edgeFlight, insideFlight } from '../engine/plate-refine.mjs'
import { editedArc } from '../engine/edited-arc.mjs'
import { PlatePixels, platePixelTop } from '../engine/plate-pixels.mjs'
import { hiddenCatcher, crouchingBetween } from '../engine/actors.mjs'

const at = (i) => Math.round((i * 1000) / 30)
function broadcast({
  mode = 'arch',
  flip = false,
  pause = false,
  cut = false,
  omit = -1,
  staticBall = false,
  large = false
} = {}) {
  const wide = mode === 'wide'
  const mirror = (x) => (flip ? width - x : x)
  const poses = []
  for (let k = 0; k < 8; k++) {
    const ms = at(k * 3)
    const x = mirror((wide ? 200 : 340) + (pause ? 0 : k * 5))
    poses.push(
      {
        ms,
        id: 8,
        role: 'pitcher',
        h: 232,
        x,
        u: x,
        y: 327,
        v: 327,
        neck: -78,
        reach: 0.47,
        stride: 0.51,
        lean: pause ? 0.21 : 0.03 + 0.026 * k
      },
      { ms, id: 9, role: 'catcher', h: 143, x: mirror(wide ? 579 : 485), y: 255 },
      { ms, id: 10, role: 'batter', h: 220, x: mirror(wide ? 461 : 596), y: 226 }
    )
  }
  const window = new PlatePixels()
  const frame = new Uint8Array(width * height)
  const seen = new Map()
  for (let i = 0; i < 24; i++) {
    frame.fill(73)
    const t = staticBall ? 3 : i - 5
    const draw = (x, y, rx, ry) => {
      x = mirror(Math.round(x))
      y = Math.round(y)
      seen.set(at(i), [x, y])
      for (let j = -ry; j <= ry; j++)
        for (let k = -rx; k <= rx; k++)
          if ((k / rx) ** 2 + (j / ry) ** 2 <= 1) frame[(y + j) * width + x + k] = 231
    }
    if (i !== omit && i >= 5 && i <= (wide ? 16 : 18)) {
      if (wide) draw(240 + 36 * t - 0.5 * t * t, 215 + 0.46 * (t - 3) ** 2, 12, 5)
      else if (mode === 'approach') draw(355 + 13 * t, 217 + 0.29 * (t - 3) ** 2, 5, 5)
      else draw(430 + 2 * t, 180 + 0.67 * (t - 6) ** 2, large ? 19 : 6, large ? 19 : 6)
    }
    window.add({ ms: at(i), shift: { x: 0, y: 0 }, dx: 0, dy: 0, field: true, cut: cut && i === 12 }, frame)
  }
  return {
    poses,
    window,
    seen,
    detect: (p = poses, f = window.frames) => editedArc(f, platePixelTop, p, 8, at(23))
  }
}

test('a shot cut into the release can retain a small arch or a fast streak in either direction', () => {
  for (const mode of ['wide', 'arch'])
    for (const flip of [false, true]) {
      const { detect, seen } = broadcast({ mode, flip, omit: 11 })
      const { points, track } = detect()
      assert.ok(track.every((p) => p.id === 8 && p.role === 'pitcher'))
      assert.ok(points.length >= 10)
      assert.ok(points[0].ms < at(11) && points.at(-1).ms > at(11))
      for (const p of points) {
        assert.ok(seen.has(p.ms))
        const [x, y] = seen.get(p.ms)
        assert.ok(Math.hypot(p.x - x, p.y - y) < 3)
      }
    }
})
test('no incoming arch through an edit, gap, missing role, frozen stance, large sleeve, still ball or camera movement', () => {
  for (const mode of ['wide', 'arch']) {
    for (const key of ['pause', 'cut', 'staticBall'])
      assert.equal(broadcast({ mode, [key]: true }).detect(), undefined, mode + ' ' + key)
    const { detect, window, poses } = broadcast({ mode })
    for (const role of ['pitcher', 'batter', 'catcher'])
      assert.equal(detect(poses.filter((p) => p.role !== role)), undefined)
    assert.equal(
      detect(
        poses,
        window.frames.filter((f) => f.ms !== at(8))
      ),
      undefined
    )
    window.frames[11].y += 9
    assert.equal(detect(), undefined)
  }
  assert.equal(broadcast({ large: true }).detect(), undefined)
})
test('a rising ball must have a separate approach finishing at the same place just before it', () => {
  for (const flip of [false, true]) {
    const first = { ms: at(20), x: flip ? 410 : 550, y: 259 }
    const pitcher = { x: flip ? 640 : 320, y: 361 }
    const { window, seen } = broadcast({ mode: 'approach', flip, omit: 11 })
    const path = window.beforeRise(pitcher, first)
    assert.ok(path.length > 10)
    for (const p of path) {
      assert.ok(p.ms < first.ms)
      assert.deepEqual([p.x, p.y], seen.get(p.ms))
    }
    for (const change of [{ ms: at(17) }, { ms: at(25) }, { y: 329 }])
      assert.equal(window.beforeRise(pitcher, { ...first, ...change }), undefined)
    for (const key of ['cut', 'staticBall'])
      assert.equal(
        broadcast({ mode: 'approach', flip, [key]: true }).window.beforeRise(pitcher, first),
        undefined
      )
  }
})
test('separate the one low pose between a batter with raised hands and an upright umpire', () => {
  const person = (x, y, h, w, shoulders, hands) => {
    const joints = []
    for (const i of [-1, 1]) {
      joints[i === -1 ? 5 : 6] = { x: x + (i * shoulders) / 2, y: y + 0.24 * h, c: 0.7 }
      joints[i === -1 ? 9 : 10] = { x: x + i * 9, y: y + hands * h, c: 0.7 }
    }
    return { x: x - w / 2, y, w, h, joints }
  }
  const batter = person(411, 125, 224, 91, 30, 0.23)
  const ump = person(541, 131, 217, 110, 54, 0.49)
  const low = person(483, 211, 139, 100, 47, 0.5)
  const view = { view: 'plate', batter: ump, catcher: batter }
  const pair = hiddenCatcher(view)
  assert.equal(pair.hitter, batter)
  assert.equal(pair.ump, ump)
  assert.equal(crouchingBetween(pair, [ump, batter, low]), low)
  assert.equal(crouchingBetween(pair, [low, { ...low, x: low.x + 14 }]), undefined)
  for (const change of [{ w: 34 }, { x: 128 }, { y: 272 }, { joints: [] }])
    assert.equal(crouchingBetween(pair, [{ ...low, ...change }]), undefined)
  for (const change of [
    { view: 'field' },
    { compressed: true },
    { catcher: low },
    { batter: { ...ump, joints: [] } }
  ])
    assert.equal(hiddenCatcher({ ...view, ...change }), undefined)
})

test('recover a cluster before a visually foreshortened arch, never its covered apex or a switched shot', () => {
  const { window, seen } = broadcast({ omit: 9 })
  const tracked = [11, 12, 13, 14, 15, 16, 17, 18].map((i) => {
    const ms = at(i),
      [x, y] = seen.get(ms)
    return { ms, x, y }
  })
  const restored = edgeFlight(window.frames, platePixelTop, tracked, -1)
  assert.ok(restored.length >= 3)
  for (const p of restored) {
    const [x, y] = seen.get(p.ms)
    assert.ok(p.ms < tracked[0].ms)
    assert.ok(Math.hypot(x - p.x, y - p.y) < 4)
  }
  const still = broadcast({ staticBall: true })
  assert.equal(edgeFlight(still.window.frames, platePixelTop, tracked, -1).length, 0)
  const broke = broadcast({ cut: true })
  assert.equal(edgeFlight(broke.window.frames, platePixelTop, tracked, -1).length, 0)
})
test('a wide blur needs a compact moving component between anchors and is never interpolated', () => {
  const { window, seen } = broadcast({ mode: 'wide' })
  const get = (i) => {
    const ms = at(i),
      [x, y] = seen.get(ms)
    return { ms, x, y }
  }
  const gap = (w) => insideFlight(w.frames, platePixelTop, 10, get(9), get(11))
  assert.deepEqual(gap(window), get(10))
  for (const extra of [{ omit: 10 }, { staticBall: true }]) {
    const other = broadcast({ mode: 'wide', ...extra })
    assert.equal(gap(other.window), undefined)
  }
  const points = [6, 7, 8, 9, 11, 12, 13].map(get)
  const event = { kind: 'pitch', view: 'plate', signals: ['platePixels'], ball: points }
  const measured = window.measure(event, at(23))
  assert.deepEqual(
    measured.find((p) => p.ms === at(10)),
    get(10)
  )
  assert.equal(measured[0].ms, points[0].ms)
  assert.equal(measured.at(-1).ms, points.at(-1).ms)
})
