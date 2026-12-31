import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { foot } from '../tools/sources.mjs'
import { chronicle } from '../web/court-analysis.mjs'
import { courtMiniOptions } from '../web/court-app.mjs'
import { courtDemo } from '../web/court-demos.mjs'
import { renderCourt, viewAt } from '../web/court-render.mjs'
import { openScene } from '../web/court-scenes.mjs'
import { courtWatch } from '../web/court-watch.mjs'
import { tacticInk } from '../web/watch-map.mjs'
import { observedTactic } from '../web/watch-plays.mjs'

const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
const paper = (width) => createCanvas(width, Math.round((width * 444) / 684))

function pixels(canvas, width) {
  const small = paper(width)
  const ctx = small.getContext('2d')
  ctx.imageSmoothingQuality = 'medium'
  ctx.drawImage(canvas, 0, 0, width, small.height)
  return small.data()
}

function contrast(image, plain, width) {
  const a = pixels(image, width)
  const b = pixels(plain, width)
  let total = 0,
    pink = 0
  for (let i = 0; i < a.length; i += 4) {
    const delta = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]))
    if (delta >= 20) total += delta
    if (a[i] > 200 && a[i + 1] < 134 && a[i + 2] >= 128 && a[i + 2] > a[i + 1] + 38) pink++
  }
  return { total, pink }
}

test('MS-69 · 발밑의 짧은 패스와 포치는 축소 후에도 선명해지고 지목 고리가 남는다', async () => {
  for (const [record, t, pointed] of [
    [courtDemo('tennis', 'doubles'), 9.2, { id: 'A1' }],
    [await openScene('basketball', 'openman'), 10.2]
  ]) {
    const history = chronicle(record)
    const ink = tacticInk(observedTactic(courtWatch(history, t)), 1, undefined, true)
    for (const smooth of [true, false]) {
      const moving = { camera: 'tilt', playback: true, playing: true, trails: true, smooth, pointed }
      const options = courtMiniOptions(history, t, viewAt(history, t, moving), moving)
      const draw = (drawTactics) => {
        const canvas = paper(684)
        renderCourt(canvas, history, t, { ...options, drawTactics })
        return canvas
      }
      const plain = draw()
      const regular = draw((ctx, project, time) => ink(ctx, project, time))
      const marked = draw(ink)
      for (const width of [108, 228, 684]) {
        const before = contrast(regular, plain, width)
        const after = contrast(marked, plain, width)
        const note = [t, smooth, width].join(' ')
        assert.ok(after.total > before.total * 1.25, note)
        if (pointed) assert.ok(after.pink > 0, note)
      }
    }
  }
})

test('MS-69 · 관전 패스의 확인 시각과 복기 도중의 끝점, 방향과 앵커가 그대로다', async () => {
  const history = chronicle(await openScene('basketball', 'openman'))
  const play = observedTactic(courtWatch(history, 10.2))
  const [[start, end]] = play.passTimes
  const project = (x, y) => [20 * x, 20 * y]
  const path = (ink, time, court) => {
    const ctx = paper(684).getContext('2d')
    const calls = []
    for (const method of ['moveTo', 'lineTo', 'arc']) {
      const draw = ctx[method].bind(ctx)
      ctx[method] = (...args) => {
        calls.push([method, ...args])
        draw(...args)
      }
    }
    ink(ctx, project, time, { court })
    return calls
  }
  const live = tacticInk(play, 1, undefined, true)
  live.known = play.at + 0.1
  assert.deepEqual(live.anchors, play.passes.flat())
  assert.deepEqual(path(live, play.at, true), [])
  assert.ok(path(live, live.known, true).length > 0)
  for (const time of [start, (start + end) / 2, end]) {
    const ink = tacticInk(play, 1, time, true)
    const calls = path(ink, time, true)
    assert.deepEqual(calls, path(ink, time, false))
    if (time === start) assert.deepEqual(calls, [])
    else {
      const [a, b] = play.passes[0].map((p) => project(...p))
      assert.deepEqual(calls[0], ['moveTo', ...a])
      for (const i of [0, 1]) {
        const expected = a[i] + (b[i] - a[i]) * ((time - start) / (end - start))
        assert.ok(Math.abs(calls[1][i + 1] - expected) < 1e-8)
      }
    }
  }
})
