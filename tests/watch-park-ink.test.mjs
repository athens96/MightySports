import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { bb, foot, game, moduleAt } from './fixtures.mjs'
import { parkInk } from '../web/watch.mjs'
import { tacticInk } from '../web/watch-map.mjs'
import { observedTactic } from '../web/watch-plays.mjs'

const { createCanvas } = createRequire(foot + '/index.mjs')('@napi-rs/canvas')
const { diamondWatch } = await moduleAt(bb, 'diamond-watch.mjs')
const { recordedClips } = await moduleAt(bb, 'recorded-clips.mjs')
const { watchPark } = await moduleAt(bb, 'park-renderer.mjs')
const reader = (record) => diamondWatch({ ...record, actions: record.analysis.vision.events })
const modes = ['tilt', 'follow', 'real']

function render(mode, frame, drawTactics, smooth = true) {
  const canvas = createCanvas(684, 444)
  assert.ok(watchPark(canvas, mode, frame, null, { drawTactics, playing: smooth, smooth }))
  return canvas
}

function scaled(canvas, width) {
  const image = createCanvas(width, Math.round((width * canvas.height) / canvas.width))
  const ctx = image.getContext('2d')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(canvas, 0, 0, width, image.height)
  return image.data()
}

for (const [id, t] of [
  [2, 29.833],
  [13, 156.333],
  [10, 149.583]
]) {
  test('MS-57 clip' + id + ' · 발에 가린 출발점과 실측 동선을 축소해도 구분한다', () => {
    const read = reader(recordedClips[id])
    const cue = read(t)
    const play = observedTactic(cue)
    const draw = parkInk(tacticInk(play, 1, undefined, true), cue.board)
    const radius = cue.board.size[0] / 2
    for (const mode of modes)
      for (const smooth of [true, false]) {
        const frame = read.frame(t, smooth)
        let start
        const marked = render(
          mode,
          frame,
          (ctx, ground, time) => {
            const measured = play.moves[0].map(([x, y]) => ground(x - radius, radius - y))
            start = measured[0]
            const layer = draw(ctx, ground, time)
            if (layer.departure || smooth) assert.deepEqual(layer.departure, measured)
            return layer
          },
          smooth
        )
        const plain = render(mode, frame, undefined, smooth)
        for (const w of [108, 228, 245]) {
          const a = scaled(plain, w),
            b = scaled(marked, w)
          const x = (start[0] * w) / 440,
            y = (start[1] * Math.round((w * 444) / 684)) / 300
          let cyan = 0
          for (let i = 0; i < b.length; i += 4) {
            if (Math.abs(((i / 4) % w) - x) > 5 || Math.abs(Math.floor(i / 4 / w) - y) > 5) continue
            if (
              b[i + 1] >= 135 &&
              b[i + 2] >= 135 &&
              b[i] + 25 < b[i + 1] &&
              Math.max(...[0, 1, 2].map((k) => Math.abs(a[i + k] - b[i + k]))) >= 20
            )
              cyan++
          }
          assert.ok(cyan >= 2, [mode, smooth, w, cyan].join(' / '))
        }
      }
  })
}

test('MS-57 · 확인 전, 혼합 좌표, 2D에서는 출발 표시나 잔상 변경이 없다', () => {
  const read = reader(recordedClips[2])
  const cue = read(29.833)
  const play = observedTactic(cue)
  const ink = tacticInk(play, 1, undefined, true)
  const frame = read.frame(cue.t, true)
  const draw = parkInk(ink, cue.board)
  render('flat', frame, assert.fail)
  ink.known = cue.t + 1
  for (const mode of modes) {
    assert.ok(render(mode, frame, draw).data().equals(render(mode, frame).data()))
  }
  for (const [id, t] of [
    [7, 60.25],
    [9, 100.417],
    [11, 248.417]
  ]) {
    const mixed = reader(recordedClips[id]).frame(t, true)
    for (const mode of modes) render(mode, mixed, assert.fail)
  }
})

test('MS-57 · 직전 투구 복기에서 공과 마지막 두 구간만 지면선 위에 남는다', async () => {
  const read = reader(await game())
  const cue = read(4670.5).priorPlay
  const play = observedTactic(cue)
  const t = 4662.136
  const frame = read.frame(t, true)
  const draw = parkInk(tacticInk(play, 1, t, true), cue.board)
  const tail = { ...frame, ball: frame.ball.slice(-3) }
  const ball = { ...frame, ball: frame.ball.slice(-1) }
  for (const mode of modes) {
    const full = render(mode, frame, draw)
    assert.ok(full.data().equals(render(mode, tail, draw).data()))
    assert.ok(!full.data().equals(render(mode, ball, draw).data()))
    assert.ok(!render(mode, frame).data().equals(render(mode, tail).data()))
    const early = parkInk(tacticInk(play, 1, t + 1, true), cue.board)
    assert.ok(render(mode, frame, early).data().equals(render(mode, frame).data()))
  }
})
