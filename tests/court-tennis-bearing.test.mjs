import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { foot } from '../tools/sources.mjs'
import { chronicle } from '../web/court-analysis.mjs'
import { courtMiniOptions } from '../web/court-app.mjs'
import { perspective } from '../web/court-camera.mjs'
import { openScene } from '../web/court-scenes.mjs'
import { renderCourt, viewAt } from '../web/court-render.mjs'

const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
const again = chronicle(await openScene('tennis', 'again'))
const cross = chronicle(await openScene('tennis', 'cross'))
const davis = chronicle(JSON.parse(readFileSync(new URL('../web/court-davis.json', import.meta.url))))
const cameras = ['tilt', 'follow', 'real']
const setup = (history, t, camera, change) => {
  const options = { camera, playing: true, smooth: true, playback: true, trails: true, ...change }
  return courtMiniOptions(history, t, viewAt(history, t, options), options)
}

test('MS-55 · 먼 바닥 투영은 리얼에서도 방향만 남기고 구도와 기록을 보존한다', () => {
  const canvas = createCanvas(684, 444)
  const ctx = canvas.getContext('2d')
  const arc = ctx.arc.bind(ctx)
  let circles = []
  ctx.arc = (x, y, ...rest) => {
    circles.push({ x, y })
    arc(x, y, ...rest)
  }
  for (const camera of cameras) {
    for (const [history, t] of [
      [again, 2.36],
      [again, 2.3],
      [again, 2.48],
      [again, 4.75],
      [cross, 3.72]
    ]) {
      const options = setup(history, t, camera)
      const saved = structuredClone(options.view)
      const lens = perspective('tennis', 684, 444, options.view, options)
      circles = []
      const { chart, frame } = renderCourt(canvas, history, t, options)
      assert.deepEqual(options.view, saved)
      assert.deepEqual(chart.at, lens.at)
      assert.equal(chart.scale, lens.scale)
      assert.ok(chart.ballUncertain)
      const { x, y, angle, radius } = chart.ballEdge
      const p = lens.place(frame.ball)
      assert.equal(angle, Math.atan2(p.y - 222, p.x - 342))
      assert.ok(Math.min(x, y, 684 - x, 444 - y) > radius)
      for (const q of circles) {
        assert.ok(Math.hypot(q.x - x, q.y - y) > 0.01)
        assert.ok(Math.hypot(q.x - p.x, q.y - p.y) > 0.01)
      }
    }
  }
})

test('MS-55 · 런오프 안의 공은 외곽선을 넘어도 관측점과 짧은 꼬리를 유지한다', () => {
  const canvas = createCanvas(228, 148)
  const ctx = canvas.getContext('2d')
  for (const camera of cameras) {
    for (const [history, t] of [
      [again, 19.75],
      [cross, 18.65],
      [cross, 3.983],
      [again, 2.25],
      [again, 2.6]
    ]) {
      const options = setup(history, t, camera)
      const { chart, frame } = renderCourt(canvas, history, t, options)
      assert.ok(frame.ball.x > chart.w)
      assert.equal(chart.ballUncertain, false)
      assert.equal(chart.ballEdge, null)
      const p = chart.place(frame.ball)
      const [red, green] = ctx.getImageData(Math.floor(p.x), Math.floor(p.y), 1, 1).data
      assert.ok(red > 150 && green > 170)
      const painted = ctx.getImageData(0, 0, 228, 148).data
      renderCourt(canvas, history, t, { ...options, view: { ...options.view, track: [] } })
      const plain = ctx.getImageData(0, 0, 228, 148).data
      if (t === 2.6) assert.ok(painted.every((v, i) => v === plain[i]))
      if (t === 19.75 && camera === 'follow') assert.ok(painted.some((v, i) => v !== plain[i]))
    }
  }
})

test('MS-55 · 확대해 화면 밖으로 나간 런오프 공은 거리 판정을 바꾸지 않고 방향만 보인다', () => {
  const canvas = createCanvas(684, 444)
  for (const camera of cameras) {
    const options = setup(again, 2.25, camera, { zoom: 180 })
    const lens = perspective('tennis', 684, 444, options.view, options)
    const { chart } = renderCourt(canvas, again, 2.25, options)
    assert.equal(chart.ballUncertain, false)
    assert.equal(chart.ballEdge.angle, lens.ballEdge.angle)
  }
})

test('MS-55 · 108~245px 축소 후에도 관측점은 밝고 추정 고리는 중심이 어둡고 방향은 선명하다', () => {
  const canvas = createCanvas(684, 444)
  for (const camera of cameras) {
    for (const [history, t, kind] of [
      [again, 2.1, 'dot'],
      [davis, 5.65, 'ring'],
      [cross, 3.72, 'edge']
    ]) {
      const { chart, frame } = renderCourt(canvas, history, t, setup(history, t, camera))
      const p = chart.ballEdge ?? chart.project(frame.ball, frame.ball.z ?? 0)
      for (const w of [108, 160, 228, 245]) {
        const h = Math.round((w * 444) / 684)
        const ctx = createCanvas(w, h).getContext('2d')
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(canvas, 0, 0, w, h)
        const x = Math.floor((p.x * w) / 684),
          y = Math.floor((p.y * h) / 444)
        const r = Math.floor(w * 0.03)
        const pixels = ctx.getImageData(x - r, y - r, 2 * r + 1, 2 * r + 1).data
        let bright = 0
        for (let i = 0; i < pixels.length; i += 4)
          if (pixels[i] > 155 && pixels[i + 1] > 175 && pixels[i + 2] < 155) bright++
        const label = [kind, camera, w].join(' ')
        assert.ok(bright >= 3, label + ' bright ' + bright)
        const [red, green] = ctx.getImageData(x, y, 1, 1).data
        if (kind === 'dot') assert.ok(red > 150 && green > 170, label)
        if (kind === 'ring') assert.ok(red < 125 && green < 150, label)
      }
    }
  }
})

test('MS-55 · 가림과 방향 전환 뒤 과거 경로를 연결하지 않고 짧은 꼬리만 보인다', () => {
  const canvas = createCanvas(342, 222)
  const ctx = canvas.getContext('2d')
  const pixels = () => ctx.getImageData(0, 0, 342, 222).data
  for (const camera of cameras) {
    for (const [history, t] of [
      [again, 2.3],
      [again, 2.53],
      [again, 2.58],
      [again, 2.74],
      [again, 2.88],
      [again, 4.8667],
      [again, 4.89],
      [cross, 3.72],
      [davis, 5.36],
      [davis, 5.82]
    ]) {
      const options = setup(history, t, camera)
      const { chart, frame } = renderCourt(canvas, history, t, options)
      const withTail = pixels()
      renderCourt(canvas, history, t, { ...options, view: { ...options.view, track: [] } })
      const withoutTail = pixels()
      if ([2.53, 2.58, 5.36].includes(t)) {
        assert.equal(chart.ballEdge, null)
        assert.ok(!Number.isFinite(frame.ball?.x))
      }
      if (chart.ballEdge || !Number.isFinite(frame.ball?.x) || t === 4.8667) {
        assert.ok(withTail.every((v, i) => v === withoutTail[i]))
        continue
      }
      const p = chart.project(frame.ball, frame.ball.z ?? 0)
      let changed = 0
      for (let i = 0; i < withTail.length; i += 4) {
        if (withTail[i] === withoutTail[i]) continue
        const distance = Math.hypot(((i / 4) % 342) - p.x, Math.floor(i / 4 / 342) - p.y)
        // Only the short segment since the 4.8667s return may remain.
        assert.ok(distance < (t === 4.89 ? 16 : 58))
        changed++
      }
      if (t === 2.88 || t === 5.82) assert.ok(changed > 0)
    }
  }
})

test('MS-55 · 멈춤·재탐색·감속·동작 줄이기에서도 같은 시각의 공 상태를 쓴다', () => {
  const canvas = createCanvas(228, 148)
  const draw = (camera, t, extra) => {
    const options = setup(again, t, camera, extra)
    const { frame, chart } = renderCourt(canvas, again, t, options)
    const state = chart.ballEdge ? 'edge' : !frame.ball ? 'gap' : 'dot'
    return { state, chart }
  }
  for (const camera of cameras) {
    for (const smooth of [true, false]) {
      for (const [t, expected] of [
        [2.36, 'edge'],
        [2.53, 'gap'],
        [2.58, 'gap'],
        [2.8, 'dot'],
        [4.75, 'edge']
      ]) {
        const show = (time, extra) => draw(camera, time, { smooth, replay: true, ...extra })
        const first = show(t)
        assert.equal(first.state, expected)
        const paused = show(t, { playing: false, priorCamera: first.chart })
        assert.deepEqual(paused.chart.ballEdge, first.chart.ballEdge)
        assert.equal(paused.state, expected)
        show(t + 1)
        assert.deepEqual(show(t).chart.ballEdge, first.chart.ballEdge)
        const slow = show(t, { priorCamera: show(t - 1 / 240).chart })
        assert.equal(slow.state, expected)
        if (expected === 'edge') assert.ok(Math.abs(slow.chart.ballEdge.angle - first.chart.ballEdge.angle) < 0.05)
      }
    }
  }
})
