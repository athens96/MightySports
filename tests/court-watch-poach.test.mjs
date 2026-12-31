import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { foot } from '../tools/sources.mjs'
import { chronicle } from '../web/court-analysis.mjs'
import { courtMiniOptions } from '../web/court-app.mjs'
import { courtDemo } from '../web/court-demos.mjs'
import { renderCourt, viewAt } from '../web/court-render.mjs'
import { courtWatch } from '../web/court-watch.mjs'
import { tacticInk } from '../web/watch-map.mjs'
import { observedTactic } from '../web/watch-plays.mjs'

const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
const history = chronicle(courtDemo('tennis', 'doubles', { miniGame: true }))
const play = observedTactic(courtWatch(history, 10.35))
const paper = (width) => createCanvas(width, Math.round((width * 444) / 684))

function scaled(image, width) {
  const small = paper(width)
  const ctx = small.getContext('2d')
  ctx.imageSmoothingQuality = 'medium'
  ctx.drawImage(image, 0, 0, width, small.height)
  return small.data()
}

test('MS-72 · 포치 복기의 첫발이 신발 뒤에 있어도 출발점 근처에 청록색이 남는다', () => {
  const time = 9.05
  const ink = tacticInk(play, (time - 9) / (play.at - 9), time, true)
  const [x, y] = play.moves[0][0]
  for (const camera of ['follow', 'tilt', 'real']) {
    const moving = { camera, playback: true, playing: true, replay: true, smooth: true, trails: true }
    const options = courtMiniOptions(history, time, viewAt(history, time, moving), moving)
    const plain = paper(684),
      marked = paper(684)
    renderCourt(plain, history, time, options)
    const { chart } = renderCourt(marked, history, time, { ...options, drawTactics: ink })
    const at = chart.place({ x, y })
    for (const width of [108, 160, 228]) {
      const a = scaled(marked, width),
        b = scaled(plain, width)
      let visible = 0,
        cyan = 0
      for (let i = 0; i < a.length; i += 4) {
        if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) < 20)
          continue
        const dx = ((i / 4) % width) + 0.5 - (at.x * width) / marked.width
        const dy = Math.floor(i / 4 / width) + 0.5 - (at.y * Math.round((width * 444) / 684)) / marked.height
        assert.ok(Math.hypot(dx, dy) < (3.5 * width) / 108)
        visible++
        if (a[i + 1] > 145 && a[i + 2] > 145 && a[i] + 20 < a[i + 1]) cyan++
      }
      assert.ok(visible >= 8 && cyan >= 3, [camera, width, visible, cyan].join(' '))
    }
  }
})

test('MS-72 · 진행 전은 비워 두고 진행점과 화살표를 유지하며 완성된 포치로 이어진다', () => {
  const time = 9.05
  const project = (x, y) => [x * 20, y * 20]
  function draw(progress, tennisReplay, clock = time) {
    const ctx = paper(684).getContext('2d')
    const lines = [],
      arcs = []
    for (const [method, calls] of [
      ['lineTo', lines],
      ['arc', arcs]
    ]) {
      const paint = ctx[method].bind(ctx)
      ctx[method] = (...args) => {
        calls.push(args)
        paint(...args)
      }
    }
    tacticInk(play, progress, time, true)(ctx, project, clock, { court: true, tennisReplay })
    return { lines, arcs, image: ctx.canvas.data() }
  }
  const blank = paper(684).data()
  assert.deepEqual(draw(0, true).image, blank)
  assert.deepEqual(draw(0.1, true, time - 0.001).image, blank)
  const first = draw(0.1, true)
  const [a, b] = play.moves[0].map((p) => project(...p))
  assert.deepEqual(first.arcs[0].slice(0, 2), a)
  assert.deepEqual(first.lines, [a.map((x, i) => x + (b[i] - x) * 0.5)])
  for (const progress of [0.1, 0.6, 0.9, 1]) {
    const replay = draw(progress, true),
      regular = draw(progress, false)
    assert.deepEqual(replay.lines, regular.lines)
    assert.deepEqual(
      replay.arcs.map((p) => p.slice(0, 2)),
      regular.arcs.map((p) => p.slice(0, 2))
    )
    if (progress === 1) assert.deepEqual(replay.image, regular.image)
  }
  assert.ok(first.arcs[0][2] > draw(0.9, true).arcs[0][2])
})

test('MS-72 · 타구에 딸린 이동과 일반 재생, 정지, 동작 줄이기는 기존 전술선과 같다', () => {
  const singles = chronicle(courtDemo('tennis', 'singles', { miniGame: true }))
  const shot = observedTactic(courtWatch(singles, 10.35))
  assert.ok(shot.moves.length && shot.passes.length)
  for (const [source, tactic, flags] of [
    [singles, shot, {}],
    [history, play, { replay: false }],
    [history, play, { playing: false }],
    [history, play, { smooth: false }]
  ]) {
    const t = 9.65
    const ink = tacticInk(tactic, 0.5, t, true)
    const moving = { camera: 'follow', playback: true, playing: true, replay: true, smooth: true, ...flags }
    const options = courtMiniOptions(source, t, viewAt(source, t, moving), moving)
    const render = (drawTactics) => {
      const image = paper(684)
      renderCourt(image, source, t, { ...options, drawTactics })
      return image.data()
    }
    const regular = render((ctx, project, time) => ink(ctx, project, time, { court: true }))
    assert.ok(!regular.equals(render()))
    assert.ok(regular.equals(render(ink)))
  }
})
