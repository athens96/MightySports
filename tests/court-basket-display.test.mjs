import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { foot } from '../tools/sources.mjs'
import { chronicle } from '../web/court-analysis.mjs'
import { courtDemo } from '../web/court-demos.mjs'
import { openScene } from '../web/court-scenes.mjs'
import { basketballCoordinateHeight, basketballDisplay, courtPose } from '../web/court-poses.mjs'
import { renderCourt, viewAt } from '../web/court-render.mjs'
import { arenaPlay } from '../web/court-arena.mjs'
import { dist } from '../web/court-math.mjs'

const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
const options = { playback: true, playing: true, smooth: true, trails: true }
const demo = chronicle(courtDemo('basketball'))
const display = (t, mini = true, still = false) =>
  basketballDisplay(demo, viewAt(demo, t, { ...options, smooth: !still }), mini, still)

test('MS-34 · 드리블, 킥아웃, 캐치, 손목 릴리스, 림 접근은 훈련 표시에서만 이어진다', () => {
  for (const mini of [true, false]) {
    const at = (t) => display(t, mini)
    assert.ok(at(2).z > 1 && at(2.25).z < 0.2 && at(2.5).z > 1)
    assert.ok(at(2).grip.press < at(2.25).grip.press)
    assert.equal(at(4.35).grip.id, 'A1')
    assert.equal(at(4.6).grip, undefined)
    assert.ok(at(4.6).z > at(4.35).z && at(4.6).z > at(4.85).z)
    assert.equal(at(4.85).grip.id, 'A3')
    assert.equal(at(4.85).grip.gather, 1)
    assert.ok(at(5.95).z < at(6.05).z && at(6.05).z < at(6.15).z)
    assert.ok(at(6.22).z > at(6.15).z && at(6.22).z < at(6.6).z)
    assert.equal(at(6.22).grip, undefined)
    assert.ok(at(7.1).z > 3.05 && at(7.1).z < 3.2 && at(7.1).z < at(6.6).z)
    assert.equal(at(7.14).z, at(7.1).z)
    assert.equal(at(7.15), undefined)
    for (const [a, end] of [
      [0, 7.1],
      [8, 15.95],
      [16, 23.95]
    ]) {
      let prev
      for (let i = Math.round(a * 60); i <= Math.round(end * 60); i++) {
        const p = at(i / 60)
        assert.ok(p?.staged)
        if (prev) assert.ok(Math.hypot(dist(p, prev), p.z - prev.z) < 0.4, 'jump at ' + i / 60)
        prev = p
      }
    }
  }
})

test('MS-34 · 피트 단위 좌표와 미터 단위 보정 결과를 구분하고 관측되지 않은 높이를 만들지 않는다', async () => {
  for (const name of ['roll', 'fastbreak', 'carrypass']) {
    const history = chronicle(await openScene('basketball', name))
    for (const frame of history.frames) {
      const point = basketballDisplay(history, { frame, time: frame.t }, true, false)
      if (frame.ball.z < 0) assert.equal(point, undefined)
      else assert.deepEqual(point, { x: frame.ball.x, y: frame.ball.y, z: frame.ball.z * 0.3048 })
    }
  }
  const v = viewAt(demo, 6.22, options)
  const at = (ball) => basketballDisplay(demo, { ...v, frame: { ...v.frame, ball } }, true, false)
  assert.deepEqual(at({ x: 4, y: 6, z: 2.7, aerial: true, estimated: true }), { x: 4, y: 6, z: 2.7 })
  for (const ball of [
    null,
    { x: null, y: 1 },
    { x: 4, y: 2, source: 'hoop' },
    { ...v.frame.ball, corrected: true },
    { ...v.frame.ball, estimated: true }
  ])
    assert.equal(at(ball), undefined)
  assert.equal(basketballDisplay({ record: { source: 'file' } }, v, true, false), undefined)
  assert.equal(basketballDisplay(demo, { ...v, decision: true }, true, false), undefined)
  assert.equal(basketballDisplay(demo, { ...v, frame: { ...v.frame, scene: 4 } }, true, false), undefined)
})

test('MS-34 · 2Hz 관측 사이에서 다음 높이나 접촉을 꺼내지 않는다', async () => {
  const record = await openScene('basketball', 'roll')
  record.fps = record.config.fps = 2
  record.frames = record.frames.filter((_, i) => i % 25 === 0 || i % 25 === 12).map((f, i) => ({ ...f, t: i / 2 }))
  const history = chronicle(record)
  const canvas = createCanvas(228, 148)
  const start = history.frames[0]
  for (const t of [0, 0.12, 0.29, 0.48]) {
    const v = renderCourt(canvas, history, t, { ...options, camera: 'follow' })
    const p = basketballDisplay(history, v, true, false)
    assert.equal(p.z, start.ball.z * 0.3048)
    assert.deepEqual(v.frame.contact, start.contact)
    assert.equal(v.frame.control, start.control)
  }
})

test('MS-34 · 228px와 근접 화면의 공 픽셀, 정지·축소 동작, 관측 종료와 원본 불변성', () => {
  const original = JSON.stringify(demo.record)
  for (const width of [228, 684]) {
    const canvas = createCanvas(width, Math.round((width * 148) / 228))
    const ctx = canvas.getContext('2d')
    const scratch = createCanvas(width, canvas.height).getContext('2d')
    for (const camera of ['tilt', 'follow', 'real']) {
      const opts = { ...options, camera }
      const view = renderCourt(canvas, demo, 6.22, opts)
      const { chart } = view
      const d = basketballDisplay(demo, view, camera !== 'real', false)
      const at = chart.project(d, d.z)
      const point = arenaPlay(scratch, chart, view, new Map(), demo, null, false)
      assert.ok(dist(at, point) < 1e-5)
      assert.ok(dist(at, chart.place(view.frame.ball)) > width * 0.037)
      const radius = Math.max(5.6, width * 0.022, point.k * 0.51) * 0.52
      const [r, g, b] = ctx.getImageData(
        Math.floor(at.x + radius * 0.55),
        Math.floor(at.y - radius * 0.15),
        1,
        1
      ).data
      assert.ok(r > g && g > b && r > 140, [width, camera, r, g, b].join(' '))
      const ended = renderCourt(canvas, demo, 7.15, opts)
      assert.equal(arenaPlay(scratch, ended.chart, ended, new Map(), demo, null, false), undefined)
      const paused = { ...opts, playing: false }
      renderCourt(canvas, demo, 6.22, paused)
      const before = canvas.toBuffer('image/png')
      renderCourt(canvas, demo, 8, opts)
      renderCourt(canvas, demo, 6.22, paused)
      assert.ok(before.equals(canvas.toBuffer('image/png')))
    }
  }
  const view = viewAt(demo, 6.22, options)
  const shooter = view.frame.players.find((p) => p.id === 'A3')
  assert.ok(courtPose(demo, view, shooter, 0, false).flick > 0)
  assert.equal(courtPose(demo, view, shooter, 0, true).flick, 0)
  assert.equal(display(2, true, true).z, display(2.25, true, true).z)
  assert.equal(JSON.stringify(demo.record), original)
})

test('MS-34 · 좌표의 피트 값만 한 번 환산하고 보정 높이와 미관측을 구별한다', () => {
  const ball = Object.freeze({ source: 'coordinates', x: 14, y: 7.5, z: 10 })
  assert.equal(basketballCoordinateHeight(ball), 3.048)
  assert.equal(basketballCoordinateHeight({ ...ball, z: 0 }), 0)
  assert.equal(basketballCoordinateHeight({ ...ball, z: 22 }), 22 * 0.3048)
  assert.equal(basketballCoordinateHeight(null), undefined)
  for (const change of [
    { source: 'hoop' },
    { source: 'synthetic' },
    { estimated: true },
    { corrected: true },
    { unstable: true },
    { aerial: true },
    { z: 23 },
    { z: '10' },
    { z: null }
  ])
    assert.equal(basketballCoordinateHeight({ ...ball, ...change }), undefined)
  const aerial = { ...ball, z: 3.17, aerial: true, estimated: true }
  const view = { frame: { status: 'play', ball: aerial } }
  assert.equal(basketballDisplay({ record: { source: 'coordinates' } }, view, true, false).z, 3.17)
})

test('MS-34 · 잘못된 z는 228px에서 원래 평면 위치로 표시하고 공 자체가 없으면 숨긴다', async () => {
  const history = chronicle(await openScene('basketball', 'fastbreak'))
  const base = viewAt(history, 6.2, options)
  const canvas = createCanvas(228, 148)
  const ctx = canvas.getContext('2d')
  const scratch = createCanvas(228, 148).getContext('2d')
  const show = (ball, camera) => {
    const view = { ...base, frame: { ...base.frame, ball } }
    const { chart, frame } = renderCourt(canvas, history, base.time, { ...options, camera, view })
    assert.equal(frame.ball, ball)
    assert.ok(chart.scale > 1)
    return { chart, point: arenaPlay(scratch, chart, view, new Map(), history, null, false) }
  }
  for (const camera of ['tilt', 'follow', 'real']) {
    const { point: raised } = show(base.frame.ball, camera)
    for (const z of [undefined, NaN, Infinity, -Infinity, -1, 1e9, Number.MAX_VALUE]) {
      const ball = Object.freeze({ ...base.frame.ball, z })
      assert.equal(basketballCoordinateHeight(ball), undefined)
      const { chart, point } = show(ball, camera)
      assert.ok(dist(point, chart.place(ball)) < 1e-6)
      assert.ok(dist(point, raised) > 1)
      const [r, g, b] = ctx.getImageData(Math.floor(point.x + 1), Math.floor(point.y - 1), 1, 1).data
      assert.ok(r > 120 && r > g && g > b, [z, r, g, b].join(' '))
    }
    assert.equal(show(null, camera).point, undefined)
    assert.deepEqual(show(base.frame.ball, camera).point, raised)
  }
})
