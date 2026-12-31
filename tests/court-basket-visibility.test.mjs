import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { foot } from '../tools/sources.mjs'
import { chronicle } from '../web/court-analysis.mjs'
import { arenaPlay } from '../web/court-arena.mjs'
import { perspective } from '../web/court-camera.mjs'
import { courtDemo } from '../web/court-demos.mjs'
import { basketballDisplay } from '../web/court-poses.mjs'
import { viewAt } from '../web/court-render.mjs'
import { openScene } from '../web/court-scenes.mjs'

const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
const demo = chronicle(courtDemo('basketball'))
const options = { playback: true, playing: true, smooth: true }

function scene(history, time, camera = 'follow', width = 228) {
  const view = viewAt(history, time, options)
  const height = Math.round((width * 444) / 684)
  const chart = perspective('basketball', width, height, view, { ...options, camera })
  const player = view.frame.players.find((p) => p.id === view.frame.control)
  const paint = ({
    frame = view.frame,
    still = false,
    focus,
    lens = chart,
    change = {},
    source = history
  } = {}) => {
    const ctx = createCanvas(width, height).getContext('2d')
    ctx.lineJoin = ctx.lineCap = 'round'
    const point = arenaPlay(ctx, lens, { ...view, frame, ...change }, new Map(), source, focus, still)
    return { point, data: ctx.getImageData(0, 0, width, height).data }
  }
  // Hold every joint and the projection fixed. Only count changed team pixels
  // above the head, out of reach of the ground indicators.
  const overhead = (settings = {}) => {
    const head = chart.project(player, chart.real ? 1.8 : 2.26)
    const { data, point } = paint(settings)
    const plain = paint({ ...settings, lens: { ...chart, ballUncertain: true } })
    assert.deepEqual(point, plain.point)
    let n = 0
    for (let y = Math.floor(head.y - width * 0.1); y < head.y - head.k * (chart.real ? 0.38 : 0.66); y++) {
      for (let x = Math.floor(head.x - width * 0.05); x < head.x + width * 0.05; x++) {
        const i = (y * width + x) * 4
        const team = player.side === 'A' ? data[i + 1] - data[i] : data[i] - data[i + 1]
        if (team > 55 && Math.abs(data[i + 1] - plain.data[i + 1]) + Math.abs(data[i] - plain.data[i]) > 50) n++
      }
    }
    return n
  }
  return { view, chart, player, paint, overhead }
}

test('MS-42 · 108/228px 스크린과 골밑에서만 소유 팀을 머리 위에 표시하고 공의 투영을 보존한다', () => {
  const original = JSON.stringify(demo.record)
  for (const width of [108, 228]) {
    for (const camera of ['tilt', 'follow', 'real']) {
      for (const t of [1.49, 2.5, 4, 4.283, 18.5, 20.1]) {
        const { view, player, chart, paint, overhead } = scene(demo, t, camera, width)
        const display = basketballDisplay(demo, view, !chart.real, false)
        assert.deepEqual(paint().point, chart.project(display, display.z))
        assert.ok(overhead() >= 3, [width, camera, t].join(' '))
        assert.equal(overhead({ frame: { ...view.frame, players: [player] } }), 0)
      }
      assert.equal(scene(demo, 5.5, camera, width).overhead(), 0)
    }
  }
  assert.equal(JSON.stringify(demo.record), original)
})

test('MS-42 · 실측 양 팀의 가림, 축소 동작, 탐색과 이후 관측 제거', async () => {
  for (const [name, t] of [
    ['roll', 9.8],
    ['closeout', 10.5],
    ['openman', 9]
  ]) {
    const history = chronicle(await openScene('basketball', name))
    const { view, paint, overhead } = scene(history, t)
    assert.ok(overhead() > 0, name)
    assert.ok(overhead({ still: true }) > 0, name)
    const before = paint()
    scene(history, t + 0.25).paint()
    const source = { ...history, frames: history.frames.slice(0, view.index + 1) }
    assert.deepEqual(paint({ source }), before)
  }
})

test('MS-42 · 미확인, 가림 추정, 보정, 화면 밖, 미래 및 판독 시 소유 표시를 만들지 않는다', () => {
  const { view, chart, player, paint } = scene(demo, 2.5)
  const f = view.frame
  const absent = (frame, change) => {
    const a = paint({ frame, change })
    const b = paint({ frame, change, lens: { ...chart, ballUncertain: true } })
    assert.ok(Buffer.from(a.data).equals(Buffer.from(b.data)))
  }
  absent({ ...f, ball: null })
  absent({ ...f, control: null })
  absent({ ...f, contact: null })
  absent({ ...f, contact: { ...f.contact, id: 'A2' } })
  absent({ ...f, untouched: true })
  absent(f, { decision: true })
  absent(f, { time: f.t - 0.001 })
  for (const key of ['estimated', 'unstable', 'corrected', 'outside', 'occluded']) {
    absent({ ...f, ball: { ...f.ball, [key]: true } })
    absent({ ...f, players: f.players.map((p) => (p === player ? { ...p, [key]: true } : p)) })
  }
})

test('MS-42 · 패스와 슛 릴리즈에 접촉 샘플이 남아도 즉시 소유 표시를 지운다', () => {
  for (const t of [4.35, 4.36, 6.15, 6.16]) {
    const { chart, view, paint } = scene(demo, t)
    assert.ok(view.frame.control)
    assert.ok(basketballDisplay(demo, view, true, false).trailStart <= t)
    assert.deepEqual(paint(), paint({ lens: { ...chart, ballUncertain: true } }))
  }
})

test('MS-42 · 선택한 선수는 소유 없이도 가려진 머리만 강조하고 단독·보정 화면에서는 강조하지 않는다', () => {
  const { paint, view, chart, player } = scene(demo, 1.49)
  const focus = player.id
  const head = chart.project(player, 2.26)
  for (const players of [view.frame.players, [player]]) {
    const frame = { ...view.frame, players, contact: null, control: null, ball: null }
    const corrected = { ...frame, players: players.map((p) => (p === player ? { ...p, corrected: true } : p)) }
    const a = paint({ focus, frame }).data
    const b = paint({ focus, frame: corrected }).data
    let changes = 0
    for (let i = 0; i < a.length; i += 4) {
      if (a[i] === b[i] && a[i + 1] === b[i + 1] && a[i + 2] === b[i + 2] && a[i + 3] === b[i + 3]) continue
      const x = (i / 4) % chart.width,
        y = Math.floor(i / 4 / chart.width)
      assert.ok(Math.hypot(head.x - x, head.y - y) < head.k)
      changes++
    }
    assert.equal(changes > 0, players.length > 1)
  }
})

test('MS-42 · 새 소유 한 샘플은 번쩍이지 않고 축소 동작에서는 즉시 고정 표시한다', async () => {
  const history = chronicle(await openScene('basketball', 'roll'))
  const { overhead } = scene(history, 9.72)
  assert.equal(overhead(), 0)
  assert.ok(overhead({ still: true }) > 0)
})
