import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { foot } from '../tools/sources.mjs'
import { chronicle } from '../web/court-analysis.mjs'
import { perspective } from '../web/court-camera.mjs'
import { located } from '../web/court-math.mjs'
import { renderCourt, viewAt } from '../web/court-render.mjs'
import { openScene } from '../web/court-scenes.mjs'

const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
const moving = { playback: true, playing: true, smooth: true }
const recording = (id) =>
  chronicle(JSON.parse(readFileSync(new URL('../web/court-' + id + '.json', import.meta.url))))
const inside = (p) => p.x >= 5 && p.x <= 679 && p.y >= 5 && p.y <= 439

for (const id of ['cross', 'again', 'davis', 'teamtrack', 'overview']) {
  test(id + ' · 60Hz 근접 중계에서 줌과 이동을 제한하고 공과 선수를 함께 표시한다', async () => {
    const singles = id === 'cross' || id === 'again'
    const h = singles ? chronicle(await openScene('tennis', id)) : recording(id)
    const previous = new Map()
    const modes = singles ? ['follow', 'tilt'] : ['follow']
    let beyond = 0
    for (let i = 0; i / 60 < h.record.duration; i++) {
      const view = viewAt(h, i / 60, moving)
      const players = view.frame.players.filter((p) => located(p) && !p.outside)
      for (const camera of modes) {
        const last = previous.get(camera)
        const b = perspective(h.record.sport, 684, 444, view, { ...moving, camera, priorCamera: last })
        if (last?.play && b.play && b.scene === last.scene) {
          const centre = { x: b.w / 2, y: b.h / 2 }
          const p = last.place(centre),
            q = b.place(centre)
          assert.ok(Math.abs(b.scale / last.scale - 1) < 0.04, 'zoom ' + view.time)
          assert.ok(Math.hypot(p.x - q.x, p.y - q.y) / 3 < 8, 'centre ' + view.time)
        }
        if (players.length)
          assert.ok(
            players.some((p) => inside(b.project(p, 1))),
            'players ' + view.time
          )
        const ball = view.frame.ball
        if (located(ball)) {
          const q = b.project(ball, ball.aerial ? ball.z : 0)
          if (!inside(q) && camera === 'tilt') beyond++
          if (b.ballEdge) {
            assert.ok(inside(b.ballEdge))
            assert.ok(b.ballUncertain && ball.projection === 'floor-ray' && !ball.aerial)
            assert.ok(ball.x > 29.42 || ball.x < -5.65 || ball.y > 13.87 || ball.y < -2.9)
          } else assert.ok(inside(q), 'ball ' + view.time)
        } else assert.equal(b.ballEdge, null)
        previous.set(camera, b)
      }
    }
    if (singles) {
      assert.ok(beyond > 0)
      assert.ok(previous.get('tilt').scale > 17, 'keep court size')
    }
  })
}

test('단식 · 먼 바닥 투영은 가장자리 방향으로만 표시하고 원래 좌표와 카메라를 바꾸지 않는다', async () => {
  const history = chronicle(await openScene('tennis', 'again'))
  const canvas = createCanvas(684, 444)
  const t = 4.75
  const view = viewAt(history, t, moving)
  const saved = structuredClone(view.frame.ball)
  assert.ok(saved.x > 36)
  const settings = { ...moving, view, camera: 'tilt', trails: false }
  const { chart } = renderCourt(canvas, history, t, settings)
  assert.deepEqual(view.frame.ball, saved)
  assert.ok(chart.project(saved).x > 684)
  const { x, y, angle, radius } = chart.ballEdge
  assert.ok(x > 640 && x + radius < 684 && Math.cos(angle) > 0)
  const ctx = canvas.getContext('2d')
  const pixels = () =>
    ctx.getImageData(Math.floor(x - radius), Math.floor(y - radius), Math.ceil(2 * radius), Math.ceil(2 * radius))
      .data
  const marker = pixels()
  const without = { ...view, frame: { ...view.frame, ball: null } }
  const empty = renderCourt(canvas, history, t, { ...settings, view: without })
  assert.equal(empty.chart.ballEdge, null)
  assert.equal(empty.chart.scale, chart.scale)
  assert.notDeepEqual(pixels(), marker)
})

test('리얼 · 동일 재생 시각의 일시정지와 재개 시 추적 중인 구도를 유지한다', () => {
  const history = recording('overview')
  let priorCamera
  for (let i = 0; i <= 420; i++) {
    const view = viewAt(history, i / 60, moving)
    const show = (priorCamera, playing) =>
      perspective('basketball', 684, 444, view, { ...moving, camera: 'real', playing, priorCamera })
    const active = show(priorCamera, true)
    const paused = show(active, false)
    const resumed = show(paused, true)
    for (const chart of [paused, resumed]) {
      assert.deepEqual(chart.at, active.at)
      assert.equal(chart.scale, active.scale)
    }
    priorCamera = active
  }
})
