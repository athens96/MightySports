import test from 'node:test'
import assert from 'node:assert/strict'
import { viewAt } from '../web/court-render.mjs'
import { validateFrame } from '../web/court-schema.mjs'
import { frame } from './court-helpers.mjs'

function direct(t) {
  const s = t - 0.8
  return s <= 0
    ? [18 + 20 * s, 6 + 4 * s, 0.035 - 6.1 * s - 4.905 * s * s]
    : [18 + 15 * s, 6 + 2 * s, 0.035 + 4.4 * s - 4.905 * s * s]
}
function sample(t, withBall = true) {
  const [x, y, z] = direct(t)
  const eye = [4, 19, 5],
    r = [x - 4, y - 19, z - 5]
  const d = Math.hypot(...r)
  const ray = [...eye, ...r.map((a) => a / d)]
  return frame(
    t,
    [],
    null,
    !withBall
      ? null
      : {
          x: 4 - (r[0] * 5) / r[2],
          y: 19 - (r[1] * 5) / r[2],
          u: 0.17 + 0.61 * t,
          v: 0.28 + (0.8 - z * 0.12) * 0.33,
          w: 0.005,
          h: 0.009,
          source: 'tennis',
          q: 0.82,
          projection: 'floor-ray',
          ray
        }
  )
}
const play = { playing: true, smooth: true, playback: true }
const recording = () => ({
  record: { sport: 'tennis', config: { match: 'doubles', fps: 25, camera: 'pan' } },
  frames: Array.from({ length: 30 }, (_, i) => sample(i / 25))
})
test('카메라 광선은 단위 방향과 양수 높이가 맞을 때만 불러온다', () => {
  const f = sample(0.4)
  assert.doesNotThrow(() => validateFrame(f))
  for (const ray of [
    false,
    [1, 2, 3, 4, 5],
    ['4', 19, 5, 0, 0, -1],
    [4, 19, -5, 0, 0, -1],
    [4, 19, 5, 0, 0.3, 0.5],
    [4, 19, 5, 0, 0, NaN]
  ]) {
    assert.throws(() => validateFrame({ ...f, ball: { ...f.ball, ray } }))
  }
})
test('높이가 있는 타구를 화면 밖 바닥으로 보내지 않고 관측으로 지지된 비행을 전술판에 표시한다', () => {
  const h = recording()
  const original = structuredClone(h)
  for (const t of [0.08, 0.27, 0.62, 0.8, 0.96, 1.12]) {
    const raw = h.frames[Math.floor(t * 25 + 1e-6)].ball
    const measured = viewAt(h, t, { playing: false }).frame.ball
    assert.equal(measured, raw)
    const b = viewAt(h, t, play).frame.ball
    assert.ok(b?.aerial && b.estimated)
    const [x, y, z] = direct(t)
    assert.ok(Math.hypot(x - b.x, y - b.y) < 0.19, '시각 ' + t + ' 추정 위치 ' + [b.x, b.y])
    assert.ok(Math.abs(z - b.z) < 0.12)
    assert.ok(Math.abs(b.u - (0.17 + 0.61 * t)) < 0.001)
  }
  assert.deepEqual(h, original)
})
test('높이 추정은 끊긴 장면, 평평한 시선, 긴 공 유실을 넘지 않는다', () => {
  for (const change of [{ scene: 2 }, { status: 'off' }, { status: 'ignored' }, { attack: -1 }]) {
    const h = recording()
    Object.assign(h.frames[13], change)
    assert.ok(!viewAt(h, 0.35, play).frame.ball?.aerial)
  }
  const h = recording()
  for (const f of h.frames) f.ball.ray = [4, 19, 5, 1, 0, 0]
  assert.ok(!viewAt(h, 0.44, play).frame.ball?.aerial)
  const g = recording()
  for (let i = 2; i < 17; i++) g.frames[i].ball = null
  assert.equal(viewAt(g, 0.4, play).frame.ball, null)
})
test('시각화가 표본 사이를 연결해도 기록의 타점이나 접촉은 바뀌지 않는다', () => {
  const h = recording()
  h.frames[8] = sample(0.32, false)
  const p = viewAt(h, 0.32, play).frame
  assert.ok(p.ball?.aerial && p.ball.estimated)
  assert.equal(p.contact, null)
  assert.equal(h.frames[8].ball, null)
  assert.equal(viewAt(h, 0.32, { ...play, smooth: false }).frame.ball, null)
})

function volley(t) {
  const [x, y, z] =
    t <= 1.04
      ? direct(t)
      : [
          21.6 - 22 * (t - 1.04),
          6.48 - 2 * (t - 1.04),
          direct(1.04)[2] + 3.1 * (t - 1.04) - 4.905 * (t - 1.04) ** 2
        ]
  const raw = sample(t)
  const r = [x - 4, y - 19, z - 5],
    d = Math.hypot(...r)
  raw.ball = {
    ...raw.ball,
    ray: [4, 19, 5, ...r.map((c) => c / d)],
    x: 4 - (r[0] * 5) / r[2],
    y: 19 - (r[1] * 5) / r[2]
  }
  return raw
}
test('공의 진행 방향이 바뀌면 그 직전의 짧은 바운드 구간을 보존한다', () => {
  const h = recording()
  h.frames = Array.from({ length: 42 }, (_, i) => volley(i / 25))
  for (const t of [0.9, 0.98, 1.01]) {
    const b = viewAt(h, t, play).frame.ball
    const [x, y] = direct(t)
    assert.ok(b?.aerial && Math.hypot(b.x - x, b.y - y) < 0.23)
  }
})

import { readFileSync } from 'node:fs'

test('복식 원본의 연속 비행 표시가 타구와 다음 타구 사이에서 순간 이동하지 않는다', () => {
  const h = {
    ...recording(),
    frames: JSON.parse(readFileSync(new URL('../web/court-davis.json', import.meta.url))).frames
  }
  let before,
    shown = 0
  for (let i = 0; i < h.frames.length * 2; i++) {
    const p = viewAt(h, i / 60, play).frame.ball
    if (p?.aerial) {
      shown++
      if (before?.aerial) {
        const step = Math.hypot(p.x - before.x, p.y - before.y)
        assert.ok(step < 1.08, '표시 간격 ' + step + 'm · 시각 ' + i / 60)
      }
    }
    before = p
  }
  assert.ok(shown > 380)
})

test('전술판의 추정 이동선과 작은 경기장의 공이 같은 시점에서 끝나고 원본 좌표는 보존된다', async () => {
  const { liveCourtMap } = await import('../web/court-render.mjs')
  const h = recording(),
    sample = h.frames[10],
    raw = structuredClone(h)
  const v = viewAt(h, 0.414, play)
  assert.ok(v.track.length > 4)
  const last = v.track.at(-1)
  assert.equal(last.x, v.frame.ball.x)
  assert.equal(last.y, v.frame.ball.y)
  assert.ok(v.track.every((p) => p.aerial && p.t <= v.time))
  const cue = {
    sport: 'tennis',
    scene: 1,
    board: { time: 0.4, players: [], ball: [sample.ball.x, sample.ball.y], trail: [] }
  }
  const m = liveCourtMap(cue, v)
  assert.deepEqual(m.ball, [v.frame.ball.x, v.frame.ball.y])
  assert.deepEqual(m.trail.at(-1), m.ball)
  assert.equal(m.time, 0.414)
  assert.equal(m.observedBoard, cue.board)
  assert.equal(m.observedBoard.time, 0.4)
  assert.equal(m.observedBoard.aerial, undefined)
  assert.ok(m.aerial)
  assert.notDeepEqual(m.ball, cue.board.ball)
  assert.equal(liveCourtMap({ ...cue, scene: 2 }, v), null)
  assert.deepEqual(h, raw)
})

test('높이를 판단할 수 없을 때 원본 위 고리는 남고 멀리 벗어난 바닥 위치로 공이 튀지 않는다', () => {
  const h = recording()
  h.frames = h.frames.slice(0, 7)
  const b = viewAt(h, 0.12, play).frame.ball
  assert.equal(b.u, h.frames[3].ball.u)
  assert.equal(b.x, null)
  assert.equal(b.y, null)
  assert.equal(viewAt(h, 0.12).frame.ball, h.frames[3].ball)
})

test('두 시선만으로 높이를 정할 수 없으면 공을 찍지 않고 가능한 방향만 표시한다', async () => {
  const { liveCourtMap } = await import('../web/court-render.mjs')
  const h = recording()
  h.frames = [sample(0.1), sample(0.24)]
  const origin = structuredClone(h)
  const v = viewAt(h, 0.164, play)
  assert.equal(v.frame.ball.x, null)
  assert.ok(v.sight?.length === 2)
  const [x, y] = direct(0.164)
  const [a, b] = v.sight
  const error = Math.abs((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x)) / Math.hypot(b.x - a.x, b.y - a.y)
  assert.ok(error < 0.36)
  assert.ok(v.sight.every((p) => p.x >= -4 && p.x < 28 && p.y >= -2 && p.y < 13))
  const m = liveCourtMap({ scene: 1, board: { time: 0.1, players: [], ball: [2, 4] } }, v)
  assert.equal(m.ball, null)
  assert.deepEqual(m.sight, [
    [a.x, a.y],
    [b.x, b.y]
  ])
  assert.deepEqual(h, origin)
  for (const options of [{ guide: false }, { smooth: false }, { playing: false }]) {
    assert.ok(!viewAt(h, 0.164, { ...play, ...options }).sight)
  }
  for (const alter of [
    (f) => (f[1].scene = 5),
    (f) => (f[0].status = 'cut'),
    (f) => (f[1].ball = null),
    (f) => (f[1].ball.ray[0] += 6),
    (f) => (f[0].ball.corrected = true),
    (f) => (f[1].t = 0.61),
    (f) => f.forEach((g) => (g.ball.q = 0.02)),
    (f) => f.forEach((g) => (g.ball.source = 'motion'))
  ]) {
    const changed = structuredClone(h)
    alter(changed.frames)
    assert.ok(!viewAt(changed, 0.164, play).sight)
  }
  assert.ok(!viewAt(recording(), 0.164, play).sight)
})

test('촘촘한 녹화에서 높이가 몇 장만 모호해져도 긴 방향 띠를 번쩍이지 않는다', () => {
  const h = recording()
  h.frames = h.frames.slice(0, 6)
  assert.ok(!viewAt(h, 0.115, play).sight)
  const pair = [sample(0.1), sample(0.24)]
  h.frames = pair
  const mid = viewAt(h, 0.17, play)
  const edge = viewAt(h, 0.105, play)
  assert.ok(mid.sight && edge.sight && mid.sightOpacity > edge.sightOpacity && edge.sightOpacity < 0.25)
})
