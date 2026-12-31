import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { foot } from '../tools/sources.mjs'
import { chronicle } from '../web/court-analysis.mjs'
import { perspective } from '../web/court-camera.mjs'
import { courtDemo } from '../web/court-demos.mjs'
import { located } from '../web/court-math.mjs'
import { courtPose } from '../web/court-poses.mjs'
import { renderCourt, viewAt } from '../web/court-render.mjs'
import { person, frame, record } from './court-helpers.mjs'

const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
const moving = { playback: true, playing: true, smooth: true }
const example = (name) =>
  chronicle(JSON.parse(readFileSync(new URL('../web/court-' + name + '.json', import.meta.url))))
const pose = (history, t, id, still = false) => {
  const view = viewAt(history, t, moving)
  const p = view.frame.players.find((q) => q.id === id)
  return courtPose(history, view, p, 0.65, still)
}

test('농구 · 이동 중 공 소유와 슛 자세는 해당 선수에게만 적용하고 점프는 축소 설정에서 멈춘다', () => {
  const history = chronicle(courtDemo('basketball'))
  assert.ok(pose(history, 2.5, 'A1').press > 0)
  assert.deepEqual(pose(history, 2.5, 'A2'), {})
  assert.equal(pose(history, 5.94, 'A3').jump, undefined)
  assert.ok(pose(history, 6.16, 'A3').jump > 0.3)
  assert.equal(pose(history, 6.16, 'A3', true).jump, 0)
  assert.equal(pose(history, 6.6, 'A3').extend, undefined)
  const tracked = example('teamtrack')
  assert.equal(pose(tracked, 14.014, 'P07').extend, undefined)
  assert.ok(pose(tracked, 24.024, 'P05').extend > 0)
})

test('테니스 · 단식 서브와 복식 타자 판정 시각을 지키고 제외·추정·공백을 넘지 않는다', () => {
  assert.ok(pose(chronicle(courtDemo('tennis')), 0.79, 'A1').serve)
  const history = example('davis')
  const stroke = history.events.find((e) => e.kind === 'stroke' && e.id === 'P04' && e.t === 6.9)
  assert.equal(pose(history, stroke.known - 0.01, stroke.id).swing, undefined)
  const v = viewAt(history, 7.15, moving)
  assert.equal(v.frame.players.length, 4)
  const swinging = v.frame.players.filter((p) => courtPose(history, v, p, 0, false).swing > 0)
  assert.deepEqual(
    swinging.map((p) => p.id),
    [stroke.id]
  )
  assert.deepEqual(courtPose(history, v, { ...swinging[0], estimated: true }, 0, false), {})
  const rejected = { ...history, events: [{ ...stroke, verdict: 'reject' }] }
  assert.deepEqual(pose(rejected, 7.15, stroke.id), {})
  const cut = {
    ...history,
    frames: history.frames.map((f) => (f.t === stroke.known ? { ...f, status: 'cut' } : f))
  }
  assert.deepEqual(pose(cut, 7.15, stroke.id), {})
})

for (const sport of ['basketball', 'tennis']) {
  test(sport + ' · 작은 캔버스의 관전 시점과 전술 레이어가 동일한 시각과 좌표를 사용한다', () => {
    const history = chronicle(courtDemo(sport))
    const original = JSON.stringify(history.record)
    const t = sport === 'basketball' ? 6.15 : 2.08
    const view = viewAt(history, t, moving)
    const canvas = createCanvas(228, 148)
    canvas.ownerDocument = { createElement: () => createCanvas(1, 1) }
    const plain = renderCourt(canvas, history, t, { ...moving, camera: 'flat' })
    const flat = canvas.toBuffer('image/png')
    const images = new Set()
    for (const camera of ['tilt', 'follow', 'real']) {
      const settings = { ...moving, camera, view }
      const a = renderCourt(canvas, history, t, settings)
      assert.deepEqual(a.frame, plain.frame)
      assert.equal(a.chart.mode, camera)
      images.add(canvas.toBuffer('image/png').toString('base64'))
      const calls = []
      renderCourt(canvas, history, t, {
        ...settings,
        drawTactics(ctx, project, time) {
          calls.push([project(11, 6), time])
          ctx.fillStyle = '#ff00ff'
          ctx.fillRect(0, 0, 228, 148)
          ctx.globalAlpha = 0
        }
      })
      const { x, y } = a.chart.place({ x: 11, y: 6 })
      assert.deepEqual(calls, [[[x, y], t]])
      const ctx = canvas.getContext('2d')
      const pixel = (p) => Array.from(ctx.getImageData(Math.floor(p.x), Math.floor(p.y), 1, 1).data)
      assert.deepEqual(pixel({ x: 1, y: 1 }), [255, 0, 255, 255])
      const ball = view.frame.ball
      const at = a.chart.project(ball, ball.aerial ? ball.z : 0)
      assert.notDeepEqual(pixel(at), [255, 0, 255, 255])
      assert.ok(
        view.frame.players.some((p) => {
          const q = a.chart.project(p, 1.24)
          return q.x >= 0 && q.x < 228 && q.y >= 0 && q.y < 148 && pixel(q)[1] > 0
        })
      )
    }
    assert.equal(images.size, 3)
    renderCourt(canvas, history, t, { ...moving, camera: 'flat', drawTactics: () => assert.fail() })
    assert.ok(flat.equals(canvas.toBuffer('image/png')))
    assert.equal(JSON.stringify(history.record), original)
  })
  test(sport + ' · 분석 데스크의 투영과 선수 표시 및 축소 동작의 고정 시점을 보존한다', () => {
    const history = chronicle(courtDemo(sport))
    const canvas = createCanvas(250, 162)
    const view = viewAt(history, 2.08, moving)
    const settings = { camera: 'tilt', view, bearing: 23, altitude: 36, zoom: 105, trails: false }
    renderCourt(canvas, history, view.time, settings)
    const original = canvas.toBuffer('image/png')
    renderCourt(canvas, history, view.time, { ...settings, playback: true, compare: false })
    assert.ok(original.equals(canvas.toBuffer('image/png')))
    const opts = { ...moving, camera: 'real', smooth: false }
    const a = renderCourt(canvas, history, 1.63, opts)
    const b = renderCourt(canvas, history, 4.29, { ...opts, priorCamera: a.chart })
    assert.deepEqual(a.chart.at, b.chart.at)
    assert.equal(a.chart.scale, b.chart.scale)
  })
  test(sport + ' · 리얼 시점은 장면 전환과 빈 표본에서 선수를 남기지 않는다', () => {
    const p = person('A1', 8, 5)
    const h = chronicle(
      record(
        [
          frame(0, [p], 'A1'),
          frame(0.1, [], null, null, { status: 'cut' }),
          frame(0.2, [], null, null, { scene: 2 })
        ],
        sport
      )
    )
    const canvas = createCanvas(200, 130)
    const opts = { ...moving, camera: 'real' }
    let priorCamera = renderCourt(canvas, h, 0, opts).chart
    for (const t of [0.1, 0.2]) {
      const v = renderCourt(canvas, h, t, { ...opts, priorCamera })
      assert.equal(v.frame.players.length, 0)
      assert.equal(v.frame.ball, null)
      const result = canvas.toBuffer('image/png')
      const fresh = createCanvas(200, 130)
      renderCourt(fresh, h, t, opts)
      assert.ok(result.equals(fresh.toBuffer('image/png')))
      priorCamera = v.chart
    }
  })
}

for (const id of ['teamtrack', 'overview', 'davis']) {
  test(id + ' · 200px 리얼 중계에서 관측 가능한 공의 투영 중심이 화면에 남는다', () => {
    const h = example(id)
    let priorCamera,
      selectedCamera,
      count = 0
    for (let i = 0; i / 30 < h.record.duration; i++) {
      const v = viewAt(h, i / 30, moving)
      const b = perspective(h.record.sport, 200, 130, v, { ...moving, camera: 'real', priorCamera })
      const selected = perspective(h.record.sport, 200, 130, v, {
        ...moving,
        camera: 'real',
        focus: 'P01',
        priorCamera: selectedCamera
      })
      if (selectedCamera) assert.equal(selected.scale, selectedCamera.scale)
      selectedCamera = selected
      const ball = v.frame.ball
      if (located(ball)) {
        for (const chart of [b, selected]) {
          const q = chart.project(ball, ball.aerial ? ball.z : 0)
          assert.ok(q.x >= 0 && q.x < 200 && q.y >= 0 && q.y < 130, 'time ' + v.time)
        }
        count++
      }
      if (priorCamera?.play && b.play && priorCamera.scene === b.scene) {
        assert.ok(Math.abs(b.scale / priorCamera.scale - 1) < 0.12, 'zoom jump at ' + v.time)
      }
      priorCamera = b
    }
    assert.ok(count > 300)
  })
}

test('테니스 · 공이 보이지 않는 정지 화면에서 양쪽 베이스라인의 선수가 함께 보인다', () => {
  const players = [person('A1', -1, 3), person('B1', 24, 6)]
  const history = chronicle(record([frame(0, players)], 'tennis'))
  const canvas = createCanvas(200, 130)
  const result = renderCourt(canvas, history, 0, { camera: 'follow', playback: true, smooth: false })
  assert.equal(result.frame.ball, null)
  for (const p of players) {
    for (const z of [0, 2.3]) {
      const q = result.chart.project(p, z)
      assert.ok(q.x > 0 && q.x < 200 && q.y > 0 && q.y < 130)
    }
  }
})

test('코트 보정이 없으면 리얼 모드도 화면 좌표만 쓰고 코트 전술은 생략한다', () => {
  const player = { ...person('A1', null, null), u: 0.4, v: 0.7, w: 0.05, h: 0.1 }
  const row = frame(0, [player], null, null, { status: 'unmapped', align: 0, reason: 'anchors' })
  const history = chronicle(record([row]))
  const canvas = createCanvas(228, 148)
  renderCourt(canvas, history, 0, { ...moving, camera: 'flat' })
  const plain = canvas.toBuffer('image/png')
  const v = renderCourt(canvas, history, 0, { ...moving, camera: 'real', drawTactics: () => assert.fail() })
  assert.equal(v.chart.screen, true)
  assert.equal(v.frame.ball, null)
  assert.ok(plain.equals(canvas.toBuffer('image/png')))
})
