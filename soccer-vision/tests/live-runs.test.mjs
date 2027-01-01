import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { empty } from '../web/match.mjs'
import { fieldMotion } from '../web/motion.mjs'
import { watchPitch } from '../web/pitch.mjs'

function frame(i, noise = 0) {
  return {
    t: i / 6,
    state: 'play',
    map: true,
    scene: 1,
    period: 1,
    p: [[7, 'A', 'player', 50 + i, 10, 70 + i, 75, 40 + i * 0.65, 32 + noise]],
    b: [100, 30, 0.9, 'expert', 45 + i, 30]
  }
}
const feed = () => ({
  complete: false,
  fps: 6,
  settings: { start: 0, end: 5, skip: [] },
  info: { source: 'screen', sampleWidth: 1280, sampleHeight: 720 },
  frames: Array.from({ length: 7 }, (_, i) => frame(i))
})
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
const runner = (motion) => motion.bodies.get(7)

for (const batch of [1, 2])
  test(`6Hz 관측 ${batch}장 추가 시 방향과 위치를 잇고 공과 보폭 위상을 유지한다`, () => {
    const r = feed(),
      ed = empty(),
      history = {}
    let last,
      revision = 0
    for (let k = 0; k <= 120; k++) {
      const t = 1 + k / 60
      if (t > r.frames.at(-1).t)
        for (let j = 0; j < batch; j++) {
          const i = r.frames.length
          r.frames.push(frame(i, Math.sin(i * 1.5) * 0.85))
        }
      const raw = fieldMotion(r, ed, t)
      const live = fieldMotion(r, ed, t, history)
      const b = runner(live)
      assert.deepEqual(live.ball, raw.ball)
      assert.equal(b.phase, runner(raw).phase)
      assert.deepEqual(b.point.slice(7), [b.x, b.y])
      assert.deepEqual(fieldMotion(r, ed, t, history), live)
      assert.ok(distance(b, runner(raw)) <= 1.4)
      if (last) {
        revision = Math.max(revision, distance(last, runner(raw)))
        assert.ok(distance(last, b) < 0.25)
        assert.ok((last.vx * b.vx + last.vy * b.vy) / (last.speed * b.speed) > Math.cos((40 * Math.PI) / 180))
      }
      last = b
    }
    assert.ok(revision > 0.25)
  })

test('등속 이동은 지연 없이 표시하고 새 관측의 위치 보정은 180ms 안에 끝난다', () => {
  const r = feed(),
    ed = empty(),
    history = {}
  fieldMotion(r, ed, 1, history)
  r.frames.push(frame(7), frame(8))
  for (let k = 1; k <= 20; k++) {
    const t = 1 + k / 60
    assert.ok(Math.abs(runner(fieldMotion(r, ed, t, history)).x - (40 + t * 3.9)) < 1e-8)
  }
  r.frames.push(frame(9, 1.5), frame(10, 1.5))
  const before = structuredClone(r)
  const at = (t) => runner(fieldMotion(r, ed, t, history))
  assert.ok(distance(at(1.35), runner(fieldMotion(r, ed, 1.35))) > 0.1)
  assert.deepEqual(at(1.52), runner(fieldMotion(r, ed, 1.52)))
  assert.deepEqual(r, before)
})

test('정지·탐색·장면·팀·누락·완료 경계에서 이전 선수의 보정을 이어받지 않는다', () => {
  for (const change of ['seek', 'cut', 'team', 'missing', 'skip', 'complete', 'restart']) {
    const r = feed(),
      ed = empty(),
      history = {}
    fieldMotion(r, ed, 1, history)
    r.frames.push(frame(7, 1.5), frame(8, 1.5), frame(9, 1.5))
    if (change === 'cut') r.frames[7].scene = 2
    if (change === 'team') r.frames[7].p[0][1] = 'H'
    if (change === 'missing') r.frames[7].p = []
    if (change === 'skip') ed.skip = [[1.01, 1.04]]
    if (change === 'complete') r.complete = true
    if (change === 'restart') r.frames = structuredClone(r.frames)
    const t = change === 'seek' ? 0.98 : change === 'complete' || change === 'restart' ? 1.02 : 7 / 6
    assert.deepEqual(fieldMotion(r, ed, t, history), fieldMotion(r, ed, t), change)
  }
})

test('관전 화면별 연속 3D 재생에서만 적용하고 정지·동작 줄이기·다시보기 때 초기화한다', () => {
  const canvas = () => createCanvas(684, 444)
  for (const mode of ['tilt', 'follow', 'real']) {
    const r = feed(),
      ed = empty(),
      screen = canvas(),
      control = canvas()
    const paint = (target, t, options = {}) => {
      assert.ok(
        watchPitch(target, r, ed, mode, {
          t,
          smooth: true,
          playing: true,
          receivedAt: r.frames.at(-1).t,
          ...options
        })
      )
      return target.data()
    }
    paint(screen, 1)
    paint(control, 1, { replay: true })
    r.frames.push(frame(7, 1.5), frame(8, 1.5))
    assert.ok(!paint(screen, 1.02).equals(paint(control, 1.02)))
  }
  for (const option of [
    { playing: false, smooth: false },
    { reduced: true },
    { replay: true },
    { cue: { gapped: true } }
  ]) {
    const r = feed(),
      ed = empty(),
      screen = canvas()
    const paint = (target, t, options = {}) => {
      watchPitch(target, r, ed, 'tilt', { t, smooth: true, receivedAt: r.frames.at(-1).t, ...options })
      return target.data()
    }
    paint(screen, 1)
    r.frames.push(frame(7, 1.5), frame(8, 1.5))
    paint(screen, 1.01, option)
    assert.ok(paint(screen, 1.02).equals(paint(canvas(), 1.02)))
  }
})

test('같은 시각에 관측이 늘어도 다시 그릴 때마다 보정이 진행되지 않는다', () => {
  const r = feed(),
    ed = empty(),
    history = {}
  const at = (t) => runner(fieldMotion(r, ed, t, history))
  const first = at(1)
  r.frames.push(frame(7, 1.5), frame(8, 1.5))
  const fixed = at(1)
  assert.ok(distance(first, fixed) < 1e-9)
  assert.ok(Math.hypot(first.vx - fixed.vx, first.vy - fixed.vy) < 1e-9)
  assert.deepEqual(at(1), fixed)
  assert.ok(distance(at(1.02), runner(fieldMotion(r, ed, 1.02))) > 0.1)
  assert.deepEqual(at(1), runner(fieldMotion(r, ed, 1)))
})
