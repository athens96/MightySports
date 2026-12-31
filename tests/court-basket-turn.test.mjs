import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { foot } from '../tools/sources.mjs'
import { chronicle } from '../web/court-analysis.mjs'
import { courtMiniOptions } from '../web/court-app.mjs'
import { basketballHeading } from '../web/court-arena.mjs'
import { courtDemo } from '../web/court-demos.mjs'
import { one } from '../web/court-math.mjs'
import { renderCourt, viewAt } from '../web/court-render.mjs'
import { openScene } from '../web/court-scenes.mjs'
import { ball, frame, person } from './court-helpers.mjs'

const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
const court = { sport: 'basketball', playback: true, w: 28, h: 15 }
const angle = (x, y) => (Math.abs(Math.atan2(Math.sin(x - y), Math.cos(x - y))) * 180) / Math.PI
const moving = { playback: true, playing: true, smooth: true }

test('MS-60 · 훈련, 사이드라인, 속공 수비수가 시선과 이동이 반대일 때도 여러 프레임에 걸쳐 돈다', async () => {
  for (const [scene, id, tick] of [
    ['basketball', 'B2', 231],
    ['closeout', 'B4', 238],
    ['fastbreak', 'A1', 108]
  ]) {
    const history = chronicle(scene === 'basketball' ? courtDemo(scene) : await openScene('basketball', scene))
    const turns = []
    for (let i = tick - 15; i <= tick + 15; i++) {
      const view = viewAt(history, i / 60, moving)
      const p = one(view.frame, id)
      const heading = basketballHeading(history.frames, view, p, court)
      assert.ok(Number.isFinite(heading))
      if (turns.length) assert.ok(angle(heading, turns.at(-1)) < 10, scene + ' ' + i)
      turns.push(heading)
    }
    assert.ok(
      turns.some((a) => angle(a, turns[0]) > 30),
      scene
    )
    const view = viewAt(history, tick / 60, moving)
    const past = history.frames.slice(0, view.index + 1)
    assert.equal(basketballHeading(past, view, one(view.frame, id), court), turns[15])
  }
})

test('MS-60 · 역방향 전력 질주를 따라가고 장면 전환부터는 앞선 자세를 버린다', () => {
  const frames = Array.from({ length: 25 }, (_, i) =>
    frame(i / 20, [person('A1', 20 - Math.max(0, i - 5) * 0.28, 7.5)], null, ball(24, 7.5), { attack: 1 })
  )
  const at = (index) => {
    const f = frames[index]
    return basketballHeading(frames, { frame: f, index, time: f.t }, f.players[0], court)
  }
  assert.ok(angle(at(23), Math.PI) < 5)
  const last = frames[23]
  const planted = basketballHeading(frames, { frame: last, index: 23, time: last.t }, last.players[0], court, true)
  assert.ok(angle(planted, 0) < 1)
  assert.ok(angle(at(23), Math.PI) < 5)
  assert.ok(angle(at(5), 0) < 1)
  assert.ok(angle(at(10), 0) > 30 && angle(at(10), 0) < 150)
  frames.push({ ...frames[0], t: 1.25, scene: 2 })
  assert.equal(at(25), at(0))
})

test('MS-60 · 소형 캔버스에서 멈춤, 탐색, 카메라 교체와 동작 줄이기 후 같은 자세를 다시 그린다', () => {
  const history = chronicle(courtDemo('basketball'))
  const snapshot = structuredClone(history.frames)
  function draw(t, camera, playing, smooth) {
    const canvas = createCanvas(108, 70)
    const options = { ...moving, camera, playing, smooth, side: 'A' }
    const setup = courtMiniOptions(history, t, viewAt(history, t, options), options)
    renderCourt(canvas, history, t, setup)
    const pixels = canvas.toBuffer('image/png')
    const { view } = setup
    const heading = basketballHeading(history.frames, view, one(view.frame, 'B2'), court, !smooth)
    return { pixels, heading }
  }
  const first = draw(3.85, 'follow', true, true)
  for (const camera of ['real', 'tilt', 'follow']) {
    const paused = draw(3.85, camera, false, true)
    draw(6.15, 'real', true, true)
    draw(1, 'tilt', false, false)
    // Paused trails and lens framing can differ, but the body direction cannot.
    assert.equal(draw(3.85, camera, true, true).heading, paused.heading)
    assert.equal(paused.heading, first.heading)
    assert.ok(draw(3.85, camera, false, true).pixels.equals(paused.pixels))
    const reduced = draw(3.85, camera, true, false)
    assert.equal(reduced.heading, draw(3.85, camera, false, false).heading)
    assert.ok(draw(3.88, camera, true, false).pixels.equals(reduced.pixels))
  }
  assert.ok(draw(3.85, 'follow', true, true).pixels.equals(first.pixels))
  assert.deepEqual(history.frames, snapshot)
})
