import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { foot } from '../tools/sources.mjs'
import { chronicle } from '../web/court-analysis.mjs'
import { courtMiniOptions } from '../web/court-app.mjs'
import { perspective } from '../web/court-camera.mjs'
import { courtDemo } from '../web/court-demos.mjs'
import { renderCourt, viewAt } from '../web/court-render.mjs'
import { courtWatch } from '../web/court-watch.mjs'
import { tacticInk } from '../web/watch-map.mjs'
import { observedTactic } from '../web/watch-plays.mjs'

const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
const moving = { playback: true, playing: true, smooth: true, camera: 'follow' }
const history = chronicle(courtDemo('tennis', 'doubles'))
const setup = (time, options) => courtMiniOptions(history, time, viewAt(history, time, options), options)
const room = (b, p) => Math.min(p.x, b.width - p.x, p.y, b.height - p.y)

test('MS-70 · 108px 근접 관전에서 포치 경로와 지목 고리를 공과 함께 표시한다', () => {
  const t = 9.2
  const ink = tacticInk(observedTactic(courtWatch(history, t)), 1, undefined, true)
  const anchors = structuredClone(ink.anchors)
  for (const smooth of [true, false]) {
    const options = setup(t, { ...moving, smooth, pointed: { id: 'A1' } })
    const frame = structuredClone(options.view.frame)
    function draw(drawTactics) {
      const canvas = createCanvas(684, 444)
      const { chart } = renderCourt(canvas, history, t, { ...options, drawTactics })
      for (const [x, y] of anchors) assert.ok(room(chart, chart.place({ x, y })) > 45)
      for (const p of frame.players) assert.ok(room(chart, chart.project(p, 2)) > 30)
      assert.equal(chart.ballEdge, null)
      assert.ok(room(chart, chart.place(frame.ball)) > 30)
      const small = createCanvas(108, 70)
      const ctx = small.getContext('2d')
      ctx.imageSmoothingQuality = 'medium'
      ctx.drawImage(canvas, 0, 0, 108, 70)
      return small.data()
    }
    const plain = draw(),
      marked = draw(ink)
    let changed = 0,
      pink = 0
    for (let i = 0; i < plain.length; i += 4) {
      if (Math.abs(marked[i + 1] - plain[i + 1]) >= 20) changed++
      if (marked[i] > 200 && marked[i + 1] < 134 && marked[i + 2] > marked[i + 1] + 38) pink++
    }
    assert.ok(changed >= 8 && pink > 0, [smooth, changed, pink].join(' '))
    assert.deepEqual(ink.anchors, anchors)
    assert.deepEqual(options.view.frame, frame)
  }
})

test('MS-70 · 복식 양쪽 랠리에서 전위와 공을 유지하고 급반동이나 과한 축소를 피한다', () => {
  for (const fps of [24, 30, 60]) {
    let priorCamera, velocity
    for (let i = 0; i < fps * history.record.duration; i++) {
      const t = i / fps
      const opts = setup(t, { ...moving, priorCamera })
      const b = perspective('tennis', 228, 148, opts.view, opts)
      const { ball, players } = opts.view.frame
      assert.equal(b.ballEdge, null)
      if (ball) {
        assert.ok(room(b, b.place(ball)) > 5)
        assert.ok(b.scale > 9)
        for (const p of players.filter((p) => Math.abs(p.x - b.w / 2) < 3)) {
          assert.ok(room(b, b.project(p, 2)) > 6, t + ' ' + p.id)
        }
      }
      if (b.coasting) {
        const v = (b.at.x - priorCamera.at.x) * fps
        if (velocity != null) assert.ok(Math.abs(v - velocity) < 300 / fps, t + ' ' + v)
        velocity = v
      } else velocity = undefined
      priorCamera = b
    }
  }
})

test('MS-70 · 팀과 코트 방향을 바꿔도 관측된 복식 배치만 사용하며 자동 구도와 수동 지목을 구분한다', () => {
  const players = [
    { side: 'A', x: 7 },
    { side: 'B', x: 23 },
    { side: 'B', x: 15 },
    { side: 'A', x: 10 }
  ].map((p, i) => ({ ...p, id: String(i + 1), y: 5 }))
  const ball = { x: 23, y: 5 }
  function show(players, options = {}, time = 1, point = ball) {
    return perspective(
      'tennis',
      228,
      148,
      { time, frame: { status: 'play', players, ball: point } },
      { ...moving, ...options }
    )
  }
  const b = show(players)
  const flip = (p) => ({ ...p, x: b.w - p.x })
  const mirrored = show(players.map(flip).reverse(), {}, 1, flip(ball))
  assert.ok(Math.abs(b.at.x + mirrored.at.x - b.w) < 1e-8)
  assert.ok(b.at.x < 16 && b.at.x > 13)
  const three = players.slice(0, 3)
  for (const change of [
    { estimated: true },
    { outside: true },
    { side: '?' },
    { unstable: true },
    { side: 'B' },
    { x: 13 }
  ]) {
    assert.deepEqual(show([...three, { ...players[3], ...change }]).at, show(three).at)
  }
  for (const options of [{ focus: '2' }, { compare: false }, { camera: 'real' }, { camera: 'tilt' }]) {
    assert.deepEqual(show(players, options).at, show(three, options).at)
  }
  const next = show(players, { priorCamera: b }, 1.05, { x: 8, y: 5 })
  const paused = show(players, { priorCamera: next, playing: false }, 1.05, { x: 8, y: 5 })
  assert.deepEqual(paused.at, next.at)
  assert.equal(paused.scale, next.scale)
  assert.deepEqual(show(players, { priorCamera: next }, 1).at, b.at)
  assert.deepEqual(show(players, { priorCamera: next, smooth: false }, 1.1).at, b.at)
})
