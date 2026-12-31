import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { foot } from '../tools/sources.mjs'
import { chronicle } from '../web/court-analysis.mjs'
import { courtMiniOptions } from '../web/court-app.mjs'
import { perspective } from '../web/court-camera.mjs'
import { renderCourt, viewAt } from '../web/court-render.mjs'
import { openScene } from '../web/court-scenes.mjs'

const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
const moving = { playback: true, playing: true, smooth: true }
const mini = (history, t, options) => courtMiniOptions(history, t, viewAt(history, t, options), options)
const lens = ({ at, scale, ballEdge }) => ({ at, scale, ballEdge })

test('MS-44 · 속공과 골밑 장면에서 피트와 미터 입력이 같은 구도와 공을 그린다', async () => {
  for (const [id, t] of [
    ['fastbreak', 9.033],
    ['closeout', 12.833],
    ['openman', 11.95]
  ]) {
    const history = chronicle(await openScene('basketball', id))
    for (const camera of ['follow', 'real']) {
      const opts = mini(history, t, { ...moving, camera })
      const { frame } = opts.view
      const before = structuredClone(frame.ball)
      assert.ok(before.z > 10)
      const metric = { ...before, aerial: true, z: before.z * 0.3048 }
      for (const width of [108, 228]) {
        const canvas = createCanvas(width, Math.round((width * 444) / 684))
        const { chart } = renderCourt(canvas, history, t, opts)
        const metres = perspective(
          'basketball',
          width,
          canvas.height,
          { ...opts.view, frame: { ...frame, ball: metric } },
          opts
        )
        assert.deepEqual(lens(chart), lens(metres))
        assert.ok(chart.scale >= width / 20)
        const point = chart.project(before, metric.z)
        assert.ok(point.x > 3 && point.x < width - 3 && point.y > 3 && point.y < canvas.height - 3)
        assert.equal(chart.ballEdge, null)
        assert.deepEqual(frame.ball, before)
      }
    }
  }
})

test('MS-44 · 높이 오류와 검출 누락은 확대를 바꾸지 않고 가장자리 표시는 실제 투영 방향을 따른다', () => {
  const ball = { x: 14, y: 7.5, source: 'coordinates', z: 22 }
  const show = (ball, options = {}) =>
    perspective(
      'basketball',
      228,
      148,
      { time: 1, frame: { status: 'play', players: [], ball } },
      { ...moving, camera: 'follow', zoom: 180, ...options }
    )
  const floor = show({ ...ball, z: 0 })
  for (const change of [
    { z: NaN },
    { z: Infinity },
    { z: -1 },
    { z: 9999 },
    { estimated: true },
    { corrected: true },
    { unstable: true }
  ]) {
    assert.deepEqual(lens(show(Object.freeze({ ...ball, ...change }))), lens(floor))
  }
  const high = show(ball)
  assert.deepEqual(lens(high), lens(show({ ...ball, z: 22 * 0.3048, aerial: true })))
  assert.ok(high.ballEdge.y < 12)
  assert.equal(floor.ballEdge, null)
  assert.equal(show(null).ballEdge, null)
  assert.equal(show({ ...ball, source: 'synthetic', estimated: true, x: 35 }).ballEdge, null)
  assert.equal(show({ ...ball, aerial: true, z: 9999 }).scale, floor.scale)
  assert.equal(show(ball, { compare: false }).playback, false)
})

test('MS-44 · 관측 재개와 빠른 높이 변화에도 시간에 따라 줌을 제한하고 정지와 탐색을 구분한다', () => {
  for (const camera of ['follow', 'real']) {
    const show = (time, ball, priorCamera, playing = true) =>
      perspective(
        'basketball',
        228,
        148,
        { time, frame: { status: 'play', players: [], ball } },
        { ...moving, camera, playing, priorCamera }
      )
    const near = { x: 3, y: 2, source: 'coordinates', z: 1 }
    const far = { ...near, x: 25, y: 13, z: 21 }
    let prior = show(0, near)
    for (let i = 1; i <= 60; i++) {
      const t = i / 60
      const ball = i < 5 ? null : { ...far, z: i % 2 ? 21 : 1 }
      const chart = show(t, ball, prior)
      assert.ok(Math.abs(chart.scale / prior.scale - 1) < 0.032)
      assert.ok(Math.hypot(chart.at.x - prior.at.x, chart.at.y - prior.at.y) <= 0.301)
      if (!ball) assert.equal(chart.ballEdge, null)
      const paused = show(t, ball, chart, false)
      assert.deepEqual(lens(paused), lens(chart))
      assert.deepEqual(lens(show(t, ball, paused)), lens(chart))
      prior = chart
    }
    assert.deepEqual(lens(show(0, near, prior)), lens(show(0, near)))
  }
})

test('MS-44 · 복귀 랠리에서 확인된 두 선수의 타점과 검출 공백 양쪽에 여백을 둔다', async () => {
  const history = chronicle(await openScene('tennis', 'again'))
  let priorCamera,
    checks = 0
  for (let i = 0; i <= 1660; i++) {
    const t = i / 60
    const opts = mini(history, t, { ...moving, camera: 'follow', priorCamera })
    if (!opts) {
      priorCamera = null
      continue
    }
    const chart = perspective('tennis', 228, 148, opts.view, opts)
    priorCamera = chart
    if (!((t >= 1.45 && t <= 1.68) || (t >= 27.5 && t <= 27.65) || i === 867 || i === 1352)) continue
    const { players, ball } = opts.view.frame
    const seen = players.filter((p) => !p.estimated && !p.outside)
    assert.ok(seen.length)
    if (!ball) assert.equal(chart.ballEdge, null)
    for (const player of seen) {
      const head = chart.project(player, 2.55)
      assert.ok(head.x > 5 && head.x < 223 && head.y > 5 && head.y < 143, t + ' ' + player.id)
    }
    assert.ok(chart.scale > 6)
    checks++
  }
  assert.ok(checks >= 25)
})

test('MS-44 · 테니스 선수 고정과 동작 축소에서 추정 선수를 따라가지 않는다', () => {
  const player = { id: 'A1', side: 'A', x: 1, y: 4 }
  const other = { id: 'B1', side: 'B', x: 24, y: 7 }
  const show = (players, options = {}) =>
    perspective(
      'tennis',
      108,
      70,
      { time: 1, frame: { status: 'play', players, ball: null } },
      { ...moving, camera: 'follow', ...options }
    )
  const both = [player, other]
  const focused = show(both, { focus: player.id })
  assert.equal(focused.tracking, player.id)
  assert.ok(focused.at.x < 6)
  assert.deepEqual(lens(show([player, { ...other, estimated: true }])), lens(show([player])))
  const still = show(both, { smooth: false })
  assert.deepEqual(lens(show(both, { smooth: false, priorCamera: focused })), lens(still))
  for (const p of both) {
    const head = still.project(p, 2.3)
    assert.ok(head.x > 3 && head.x < 105)
    const floor = still.unproject(still.place(p))
    assert.ok(Math.hypot(p.x - floor.x, p.y - floor.y) < 1e-6)
  }
})
