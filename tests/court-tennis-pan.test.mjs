import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { foot } from '../tools/sources.mjs'
import { chronicle } from '../web/court-analysis.mjs'
import { courtMiniOptions } from '../web/court-app.mjs'
import { perspective } from '../web/court-camera.mjs'
import { renderCourt, viewAt } from '../web/court-render.mjs'
import { openScene } from '../web/court-scenes.mjs'

const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
const moving = { camera: 'follow', smooth: true, playing: true, playback: true }

for (const [id, boundary] of [
  ['again', 28.817],
  ['davis', 1.667],
  ['cross', 20.5]
]) {
  test('MS-68 · ' + id + ' 관측 경계에서 구도 반동을 줄이고 공과 방향 표식을 유지한다', async () => {
    const history = chronicle(
      id === 'davis'
        ? JSON.parse(readFileSync(new URL('../web/court-davis.json', import.meta.url)))
        : await openScene('tennis', id)
    )
    for (const fps of [24, 30, 60]) {
      const canvas = createCanvas(228, 148)
      let priorCamera,
        lastShift,
        seen = 0
      for (let i = Math.max(0, Math.floor((boundary - 2) * fps)); i / fps <= boundary + 0.08; i++) {
        const t = i / fps
        const opts = courtMiniOptions(history, t, viewAt(history, t, moving), { ...moving, priorCamera })
        if (t < boundary - 0.1) {
          priorCamera = perspective('tennis', 228, 148, opts.view, opts)
          continue
        }
        const { chart, frame } = renderCourt(canvas, history, t, opts)
        const dx = chart.at.x - priorCamera.at.x
        const before = priorCamera.place(chart.at)
        const after = chart.place(chart.at)
        const shift = { x: after.x - before.x, y: after.y - before.y }
        if (lastShift) {
          const change = Math.hypot(shift.x - lastShift.x, shift.y - lastShift.y)
          assert.ok(change < (2.5 * 60) / fps, fps + 'Hz ' + t + ' ' + change + 'px')
        }
        if (id !== 'cross') assert.ok(dx < 0.02, 'reverse pan ' + t)
        if (chart.ballEdge) {
          assert.equal(id, 'cross')
          assert.ok(chart.ballUncertain && Math.cos(chart.ballEdge.angle) > 0)
          assert.ok(chart.ballEdge.x + chart.ballEdge.radius < canvas.width)
        } else if (frame.ball) {
          const p = chart.place(frame.ball)
          assert.ok(Math.min(p.x, p.y, 228 - p.x, 148 - p.y) > 4)
          seen++
        }
        if (id === 'cross' && t >= boundary) assert.ok(chart.ballEdge)
        if (!frame.ball) assert.equal(chart.ballEdge, null)
        assert.ok(chart.scale > 6)
        lastShift = shift
        priorCamera = chart
      }
      assert.ok(seen > 0)
    }
  })
}

const show = (time, x, priorCamera, options = {}, scene = 1) =>
  perspective(
    'tennis',
    108,
    70,
    { time, frame: { status: 'play', scene, players: [], ball: { x, y: 5 } } },
    { ...moving, priorCamera, ...options }
  )

test('MS-68 · 빠른 반전 타구를 놓치지 않고 0.125초 안에 방향을 돌린다', () => {
  for (const fps of [24, 30, 60]) {
    let prior,
      peak = -Infinity,
      turn
    for (let i = 0; i <= fps; i++) {
      const time = i / fps
      const x = 17 - 22 * Math.abs(time - 0.5)
      const b = show(time, x, prior)
      const p = b.place({ x, y: 5 })
      assert.equal(b.ballEdge, null)
      assert.ok(p.x > 5 && p.x < 103)
      if (b.at.x > peak) {
        peak = b.at.x
        turn = time
      }
      prior = b
    }
    assert.ok(peak > 15 && turn >= 0.5 && turn <= 0.625)
    assert.ok(prior.at.x < 9)
  }
})

test('MS-68 · 정지와 재개는 구도를 유지하고 탐색·새 컷·동작 줄이기는 이전 이동을 버린다', () => {
  const lens = ({ at, scale }) => ({ at, scale })
  const active = show(1.05, 16, show(1, 6))
  const paused = show(1.05, 16, active, { playing: false })
  assert.deepEqual(lens(paused), lens(active))
  assert.deepEqual(lens(show(1.08, 16, paused)), lens(show(1.08, 16, active)))
  for (const [time, opts, scene] of [
    [1, {}, 1],
    [2, {}, 1],
    [1.08, {}, 2],
    [1.08, { smooth: false }, 1]
  ]) {
    assert.deepEqual(lens(show(time, 13, active, opts, scene)), lens(show(time, 13, null, opts, scene)))
  }
})
