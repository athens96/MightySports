import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { watchParkAt } from '../public/park-renderer.mjs'
import { diamondWatch } from '../public/diamond-watch.mjs'
import { watchExamples } from '../public/watch-examples.mjs'

const canvas = (width = 228) => createCanvas(width, Math.round(width * 444 / 684))
const play = { playing: true, smooth: true }
const pause = { playing: false, smooth: false }
function draw(c, mode, read, t, options, sequence = 0) {
  watchParkAt(c, mode, read, { t, ...options }, sequence)
  return Buffer.from(c.data())
}

for (const mode of ['tilt', 'follow', 'real']) {
  test(mode + ' · 실습과 실제 영상의 일시정지·재개 및 다음 프레임은 연속 관전과 같다', () => {
    for (const [name, t] of [['practice', 5.1], ['batting', 4.01], ['pitching', 3.35]]) {
      const read = diamondWatch(watchExamples[name])
      const c = canvas(108), control = canvas(108)
      for (let i = 7; i >= 0; i--) {
        for (const target of [c, control]) draw(target, mode, read, t - i / 30, play)
      }
      const moving = Buffer.from(control.data())
      assert.ok(moving.equals(draw(c, mode, read, t, pause)), name)
      assert.ok(moving.equals(draw(c, mode, read, t, pause)), name)
      assert.ok(moving.equals(draw(c, mode, read, t, play)), name)
      const next = t + 1 / 30
      assert.ok(draw(c, mode, read, next, play).equals(draw(control, mode, read, next, play)), name)
    }
  })
}

test('탐색·판독본 교체·복기 전환·동작 축소·크기 변경·가림 뒤에는 새 시야로 그린다', () => {
  const read = diamondWatch(watchExamples.practice)
  for (const change of [
    { sequence: 1 }, { reader: diamondWatch(watchExamples.practice) },
    { options: { replay: true, review: {} } }, { options: { reduced: true } },
    { width: 108 }, { gap: true }, { t: 5.099 }, { t: 5.101 }, { mode: 'real' }, { mode: 'flat' }
  ]) {
    const { reader = read, sequence, options, width, gap, t = 5.1, mode = 'follow' } = change
    const c = canvas()
    for (const at of [4.99, 5.04, 5.1]) draw(c, 'follow', read, at, play)
    if (gap) assert.ok(draw(c, 'follow', null, t, pause).every((v) => v === 0))
    if (width) {
      c.width = width
      c.height = canvas(width).height
    }
    const still = { ...pause, ...options }
    const expected = draw(canvas(width), mode, reader, t, still, sequence)
    assert.ok(expected.equals(draw(c, mode, reader, t, still, sequence)), JSON.stringify(change))
  }
})

test('같은 시각의 정정과 전술 강조·선택은 즉시 다시 읽고 그린다', () => {
  const c = canvas()
  const read = diamondWatch(watchExamples.batting)
  const t = 4.01
  const paint = (options) => draw(c, 'follow', read, t, options)
  const original = paint(play)
  const pointed = { role: 'pitcher' }
  assert.ok(!original.equals(paint({ ...pause, pointed })))
  let calls = 0
  const drawTactics = (ctx) => {
    calls++
    ctx.fillStyle = '#ff0077'
    ctx.fillRect(5, 5, 24, 24)
  }
  assert.ok(!original.equals(paint({ ...pause, drawTactics })))
  assert.equal(calls, 1)
  assert.ok(original.equals(paint(pause)))
  const sample = read.frame
  read.frame = (...args) => {
    const frame = sample(...args)
    frame.ball = []
    return frame
  }
  assert.ok(!original.equals(paint(pause)))
  read.frame = () => null
  assert.ok(paint(pause).every((v) => v === 0))
})

test('관전 중 완전히 사라진 주자는 같은 순간에 멈춰도 다시 나타나지 않는다', () => {
  const read = diamondWatch(watchExamples.practice)
  const c = canvas()
  for (const t of [7.092, 8.515]) {
    for (const options of [play, pause, pause, play]) {
      assert.ok(draw(c, 'follow', read, t, options).every((v) => v === 0))
    }
  }
})

test('복기는 자체 시야를 유지하고 같은 시각의 다른 복기나 원본으로 넘기지 않는다', () => {
  const read = diamondWatch(watchExamples.practice)
  const review = { replay: true, review: {} }
  const t = 5.1
  for (const next of [{}, { replay: true, review: {} }]) {
    const c = canvas()
    for (const at of [4.99, 5.04]) draw(c, 'follow', read, at, { ...play, ...review })
    const moving = draw(c, 'follow', read, t, { ...play, ...review })
    assert.ok(moving.equals(draw(c, 'follow', read, t, { ...pause, ...review })))
    const still = draw(c, 'follow', read, t, { ...pause, ...next })
    assert.ok(!moving.equals(still))
    assert.ok(still.equals(draw(canvas(), 'follow', read, t, { ...pause, ...next })))
  }
})
