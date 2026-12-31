import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { diamondWatch } from '../public/diamond-watch.mjs'
import { recordedClips } from '../public/recorded-clips.mjs'
import { watchParkAt } from '../public/park-renderer.mjs'
import { bases } from '../public/park-scene.mjs'

function clip(index) {
  const record = recordedClips[index]
  return diamondWatch({ ...record, actions: record.analysis.vision.events })
}

const canvas = (width = 114) => createCanvas(width, Math.round(width * 444 / 684))
const play = { playing: true, smooth: true }
const pause = { playing: false, smooth: false }

function draw(c, mode, reader, t, options = play, sequence = 0) {
  let ground
  const caption = watchParkAt(c, mode, reader, {
    ...options, t,
    drawTactics(ctx, project, time) {
      assert.equal(time, Math.floor(t * 1000) / 1000)
      ground = project
    }
  }, sequence)
  assert.ok(ground)
  const marks = bases.map(([x, z]) => ground(x, z))
  const [home, first] = marks
  const span = Math.hypot(first[0] - home[0], first[1] - home[1])
  return { marks, span, caption, ground, image: Buffer.from(c.data()) }
}

function changed(a, b) {
  let n = 0
  for (let i = 0; i < a.length; i += 4) {
    if ([0, 1, 2].some((k) => Math.abs(a[i + k] - b[i + k]) >= 20)) n++
  }
  return n * 4 / a.length
}

for (const mode of ['follow', 'real', 'tilt']) {
  test(mode + ' · 수비 표본 7→5→7 동안 구도를 유지하고 사라진 선수 대신 현재 관측만 그린다', () => {
    const reader = clip(12)
    const c = canvas()
    const opening = draw(c, mode, reader, 20.93)
    let previous = opening
    for (const [t, count] of [[20.99, 5], [21.02, 4], [21.05, 4], [21.15, 5], [21.166, 5], [21.183, 6], [21.23, 6]]) {
      const now = draw(c, mode, reader, t)
      assert.deepEqual(now.marks, opening.marks)
      assert.equal(now.caption, '선수·심판 ' + count + '명 · 공 표시')
      const delta = changed(previous.image, now.image)
      assert.ok(delta > 0 && delta < 0.09, t + ' ' + delta)
      previous = now
    }
  })

  test(mode + ' · 확대 대기 중 일시정지와 재개는 연속 재생과 같고 탐색과 복기 교체는 독립적이다', () => {
    const reader = clip(12)
    const c = canvas(108), control = canvas(108)
    for (const target of [c, control]) {
      for (const t of [20.75, 20.85, 20.93, 21.02, 21.15]) draw(target, mode, reader, t)
    }
    const expected = Buffer.from(control.data())
    for (const options of [pause, pause, play]) {
      assert.ok(expected.equals(draw(c, mode, reader, 21.15, options).image))
    }
    assert.ok(draw(c, mode, reader, 21.183).image.equals(draw(control, mode, reader, 21.183).image))
    for (const [t, options, sequence] of [
      [21.149, play, 0], [21.151, pause, 0], [21.15, play, 1],
      [21.15, { ...pause, reduced: true }, 0], [21.15, { ...play, review: {} }, 0], [22.2, play, 0]
    ]) {
      const target = canvas(108)
      draw(target, mode, reader, 20.93)
      draw(target, mode, reader, 21.15)
      const actual = draw(target, mode, reader, t, options, sequence)
      assert.ok(actual.image.equals(draw(canvas(108), mode, reader, t, options, sequence).image))
    }
  })

  test(mode + ' · 외야수가 새로 잡히면 화면 안에 포함하되 한 프레임에 최종 구도로 건너뛰지 않는다', () => {
    const reader = clip(11)
    const c = canvas(245)
    const before = draw(c, mode, reader, 73.58)
    const after = draw(c, mode, reader, 73.6)
    const final = draw(canvas(245), mode, reader, 73.6)
    assert.ok(before.span > after.span && after.span > final.span)
    const frame = reader.frame(73.6, true)
    assert.ok(frame.people.some((p) => p.id === 33))
    for (const p of [...frame.people, ...frame.ball.slice(-1)]) {
      const [x, y] = after.ground(p.x, p.z)
      assert.ok(x >= 12 && x <= 428 && y >= 12 && y <= 288)
    }
  })
}

test('주루가 계속되면 근접 구도를 되찾고 새 샷에서 1루 구도를 유지한다', () => {
  const reader = clip(10)
  const c = canvas(180)
  const wide = draw(c, 'follow', reader, 69)
  for (const t of [69.2, 69.4, 69.6, 69.8, 70, 70.2]) draw(c, 'follow', reader, t)
  const close = draw(c, 'follow', reader, 70.4)
  assert.ok(close.span > 2 * wide.span)
  const first = clip(6)
  const shot = draw(c, 'follow', first, 96.65)
  assert.deepEqual(shot.marks[1], [220, 174])
  assert.ok(shot.image.equals(draw(canvas(180), 'follow', first, 96.65).image))
})

test('외야수가 들어오기 전에도 관측 중심을 따라가며 기존 선수의 화면 이동을 줄인다', () => {
  for (const [index, times, limit] of [
    [6, [96.9, 97.033, 97.083, 97.18, 97.3, 97.417, 97.433], 18],
    [11, [72.783, 72.8, 73, 73.2, 73.3, 73.433, 73.5, 73.583, 73.6], 25]
  ]) {
    const reader = clip(index)
    for (const mode of ['follow', 'real']) {
      const c = canvas()
      const views = times.map((t) => draw(c, mode, reader, t))
      const before = reader.frame(times.at(-2), true)
      const after = reader.frame(times.at(-1), true)
      const common = after.people.filter((p) => before.people.some((q) => q.id === p.id))
      assert.ok(common.length && common.length < after.people.length)
      for (const p of common) {
        // Project the same observed point twice to isolate camera motion.
        const [x, y] = views.at(-2).ground(p.x, p.z)
        const [u, v] = views.at(-1).ground(p.x, p.z)
        const shift = Math.hypot((u - x) * c.width / 440, (v - y) * c.height / 300)
        assert.ok(shift < limit, 'clip' + index + ' ' + mode + ' ' + shift)
      }
    }
  }
})
