import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { foot } from '../tools/sources.mjs'
import { chronicle } from '../web/court-analysis.mjs'
import { arenaPlay } from '../web/court-arena.mjs'
import { courtDemo } from '../web/court-demos.mjs'
import { dist, one } from '../web/court-math.mjs'
import { basketballDisplay, courtPose } from '../web/court-poses.mjs'
import { renderCourt, viewAt } from '../web/court-render.mjs'
import { tennisDisplay } from '../web/court-tennis-display.mjs'

const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
const moving = { playback: true, playing: true, smooth: true }
const hoops = chronicle(courtDemo('basketball'))
const doubles = chronicle(courtDemo('tennis', 'doubles'))
function shot(time, mini = true, still = false) {
  const v = viewAt(hoops, time, moving)
  return courtPose(hoops, v, one(v.frame, 'A3'), 0, still, basketballDisplay(hoops, v, mini, still), mini)
}

test('MS-56 · 슛 준비, 손목, 착지와 복귀가 한 번씩 이어지고 리얼·축소 동작에 추가되지 않는다', () => {
  assert.ok(shot(6.015).bend > 0.18 && shot(6.015).jump < 0.01)
  assert.ok(shot(6.15).jump > 0.3 && shot(6.15).extend === 1)
  assert.ok(shot(6.24).flick > 0.99 && shot(6.24).gather < 1)
  assert.equal(shot(6.42).jump, 0)
  assert.ok(shot(6.47).bend > 0.15)
  assert.equal(shot(6.58).bend, undefined)
  assert.equal(shot(6.15, false).gather, undefined)
  assert.equal(shot(6.15, true, true).gather, undefined)
  let previous = shot(5.94)
  for (let ms = 5950; ms <= 6600; ms += 10) {
    const current = shot(ms / 1000)
    for (const key of ['jump', 'bend', 'extend', 'gather', 'flick']) {
      assert.ok(Math.abs((current[key] ?? 0) - (previous[key] ?? 0)) < 0.18, key + ' ' + ms)
    }
    previous = current
  }
})

test('MS-56 · 작은 화면의 손끝이 공과 만나고 릴리스 뒤에는 분리된다', () => {
  for (const width of [108, 228, 245]) {
    const canvas = createCanvas(width, Math.round(width * 0.65))
    const ctx = canvas.getContext('2d')
    const line = ctx.lineTo.bind(ctx)
    const ends = []
    ctx.lineTo = (x, y) => {
      ends.push({ x, y })
      line(x, y)
    }
    for (const camera of ['tilt', 'follow', 'real']) {
      for (const time of [6.05, 6.1, 6.15, 6.25]) {
        const view = renderCourt(canvas, hoops, time, { ...moving, camera })
        ends.length = 0
        const ball = arenaPlay(ctx, view.chart, view, new Map(), hoops, null, false)
        const gap = Math.min(...ends.map((p) => dist(p, ball)))
        assert.ok(time <= 6.15 ? gap < 1e-5 : gap > 0.1, [width, camera, time, gap].join(' '))
      }
    }
  }
})

test('MS-56 · 서브 착지, 양쪽 스트로크와 포치의 짧은 디딤은 미니 훈련에서만 보인다', () => {
  const at = (time, mini = true, still = false) =>
    tennisDisplay(doubles, viewAt(doubles, time, moving), mini, still).pose
  assert.ok(at(0.45).bend > 0.1)
  assert.ok(at(0.92).bend > 0.16 && at(0.92).jump === 0)
  assert.equal(at(3.1).poach, true)
  assert.equal(at(3.3).drive, 0)
  assert.ok(at(2).drive > 0)
  for (const time of [0.65, 1.8, 3.1, 4.4, 15.1]) {
    assert.equal(at(time).drive, 1)
    assert.equal(at(time).release, 1)
    assert.ok(at(time + 0.049).release < 0.01)
    assert.equal(at(time + 0.51).drive, 0)
    assert.equal(at(time, false).drive, undefined)
    assert.equal(at(time, true, true).drive, undefined)
  }
})

test('MS-56 · 복기 시각의 반올림 때문에 포치 준비나 복귀가 한 프레임 풀리지 않는다', () => {
  for (const time of [2.65 + 36 / 120, 2.65 + 84 / 120]) {
    const v = viewAt(doubles, time, moving)
    const display = tennisDisplay(doubles, v, true, false)
    const player = one(v.frame, 'A2')
    assert.ok(v.frame.t > time)
    assert.ok(courtPose(doubles, v, player, 0, false, display, true).swing > 0.6)
    assert.deepEqual(courtPose(doubles, { ...v, time: time - 0.001 }, player, 0, false, display, true), {})
  }
})
