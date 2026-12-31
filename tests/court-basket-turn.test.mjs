import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { foot } from '../tools/sources.mjs'
import { chronicle } from '../web/court-analysis.mjs'
import { courtMiniOptions } from '../web/court-app.mjs'
import { basketballHeading } from '../web/court-arena.mjs'
import { courtDemo } from '../web/court-demos.mjs'
import { one } from '../web/court-math.mjs'
import { basketballDisplay } from '../web/court-poses.mjs'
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

test('MS-60 · 골밑 근접 표시가 한 관측 동안 끊겨도 몸은 연속해서 돌고 공은 사라진다', () => {
  const history = chronicle(JSON.parse(readFileSync(new URL('../web/court-overview.json', import.meta.url))))
  for (const smooth of [true, false]) {
    const options = { ...moving, smooth, camera: 'follow' }
    let previous
    for (let tick = 1270; tick <= 1294; tick++) {
      const t = tick / 60
      const { view } = courtMiniOptions(history, t, viewAt(history, t, options), options)
      const p = one(view.frame, 'P12')
      const display = basketballDisplay(history, view, true, !smooth)
      assert.equal(display, undefined)
      if (tick === 1282) {
        assert.equal(view.frame.ball, null)
        assert.ok(!view.frame.control && !view.frame.contact)
      }
      if (tick === 1280 || tick === 1286) assert.equal(view.frame.contact?.id, p.id)
      const heading = basketballHeading(history.frames, view, p, court, !smooth, display)
      assert.ok(Number.isFinite(heading))
      if (previous !== undefined) assert.ok(angle(previous, heading) < 10)
      previous = heading
    }
  }
})

test('MS-60 · 패스가 다가올 때만 동료가 몸을 돌리고 실제 포착 시각부터 그립이 방향을 정한다', () => {
  const history = chronicle(courtDemo('basketball'))
  for (const [id, at] of [
    ['A1', 11.1],
    ['A2', 9.9]
  ]) {
    for (const real of [false, true]) {
      const b = { ...court, real }
      const v = viewAt(history, at - 1 / 60, moving)
      const p = one(v.frame, id)
      const flight = basketballDisplay(history, v, !real, false)
      assert.ok(!flight.grip && !v.frame.contact && !v.frame.control)
      const heading = basketballHeading(history.frames, v, p, b, false, flight)
      assert.equal(heading, basketballHeading(history.frames.slice(0, v.index + 1), v, p, b, false, flight))
      const withoutWrist = history.frames.map((f) => ({ ...f, contact: null }))
      assert.equal(
        basketballHeading(withoutWrist, v, p, b, false, flight),
        basketballHeading(withoutWrist, v, p, b)
      )
      const opponent = one(v.frame, id === 'A1' ? 'B1' : 'B2')
      assert.equal(
        basketballHeading(history.frames, v, opponent, b, false, flight),
        basketballHeading(history.frames, v, opponent, b)
      )
      const contact = viewAt(history, at, moving)
      const held = basketballDisplay(history, contact, !real, false)
      assert.equal(held.grip.id, id)
      assert.ok(angle(heading, held.grip.angle) < 12)
      assert.equal(basketballHeading(history.frames, contact, one(contact.frame, id), b, false, held), undefined)
    }
  }
})

test('MS-60 · 긴 기록을 바로 탐색해도 먼 과거를 읽지 않고 재생 순서와 같은 방향을 얻는다', async () => {
  const history = chronicle(await openScene('basketball', 'fastbreak'))
  const at = (time, frames) => {
    const view = viewAt(history, time, moving)
    return basketballHeading(frames, view, one(view.frame, 'A1'), court)
  }
  const frames = history.frames.slice()
  Object.defineProperty(frames, 100, {
    get() {
      throw Error('불필요한 과거 조회')
    }
  })
  const cold = at(14.8, frames)
  assert.ok(Number.isFinite(cold))
  let prev
  for (let tick = 660; tick <= 888; tick++) {
    const heading = at(tick / 60, history.frames)
    if (prev !== undefined && heading !== undefined) assert.ok(angle(prev, heading) < 30)
    prev = heading
  }
  assert.equal(prev, cold)
  at(3, history.frames)
  assert.equal(at(14.8, history.frames), cold)
})
