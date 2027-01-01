import assert from 'node:assert/strict'
import { test } from 'node:test'
import { animated, nearestDot, chart } from '../web/court-render.mjs'
import { frame, person } from './court-helpers.mjs'

function row(t, x, extras = {}) {
  return frame(
    t,
    [
      { ...person('B2', 16, 8), u: 0.62, v: 0.4, w: 0.025, h: 0.08 },
      ...(x == null ? [] : [{ ...person('A3', x, 4), u: x / 28, v: 0.43, w: 0.025, h: 0.09 }])
    ],
    x == null ? null : 'A3',
    null,
    extras
  )
}

test('재생 중 한 선수가 가려지면 이동 방향을 잠시 유지하고 멈추면 관측값만 남는다', () => {
  const f = [row(0, 2), row(0.1, 2.5), row(0.2, null), row(0.3, 3.5)]
  const initial = structuredClone(f)
  const player = (t) => animated(f, t, 0.1).players.find((p) => p.id === 'A3')
  const mid = player(0.25)
  assert.ok(mid, '중간 표본에서 선수가 바로 사라졌어요')
  assert.ok(mid.x > 2.5 && mid.x < 3.2)
  assert.ok(mid.u > 2.5 / 28 && mid.u < 3.2 / 28)
  assert.ok(mid.estimated && mid.opacity > 0 && mid.opacity < 1)
  const next = player(0.35)
  assert.ok(next.x > mid.x && next.x < 3.5)
  assert.ok(Math.abs(player(0.299).x - player(0.301).x) < 0.07)
  assert.equal(animated(f, 0.25, 0), f[2])
  assert.deepEqual(f, initial)
  const c = chart('basketball', 960, 540)
  assert.equal(nearestDot(c, c.place(mid), [mid]), null)
  f[3] = row(0.3, 21)
  assert.deepEqual(player(0.25), mid, '아직 보지 않은 장면을 참조할 수 없습니다')
})

test('화면 전환, 제외 구간, 공격 방향 변경, 순간 이동은 관성으로 넘지 않는다', () => {
  for (const change of [
    { status: 'cut' },
    { status: 'off' },
    { status: 'ignored' },
    { scene: 2 },
    { attack: -1 }
  ]) {
    const frames = [row(0, 2), row(0.1, 2.5), row(0.2, null, change), row(0.3, 3.5)]
    assert.ok(!animated(frames, 0.25, 0.1).players.some((q) => q.id === 'A3'))
    assert.equal(animated(frames, 0.35, 0.1).players.find((q) => q.id === 'A3').x, 3.5)
  }
  const frames = [row(0, 2), row(0.1, 14), row(0.2, null)]
  assert.ok(!animated(frames, 0.28, 0.1).players.some((q) => q.id === 'A3'))
  const crowded = [row(0, 2), row(0.1, 2.5), row(0.2, null)]
  crowded.at(-1).players.push(person('A9', 2.65, 4))
  assert.deepEqual(
    animated(crowded, 0.26, 0.1).players.map((q) => q.id),
    ['B2', 'A9']
  )
})

test('긴 가림과 코트 밖으로 나간 선수는 지우고 한 번만 보인 선수는 추정하지 않는다', () => {
  const f = [row(0, 2), row(0.1, 2.5), row(0.2, null), row(0.3, null), row(0.4, null), row(0.5, null)]
  assert.equal(animated(f, 0.59, 0.1).players.length, 1)
  const flash = [row(0, null), row(0.1, 2), row(0.2, null)]
  assert.equal(animated(flash, 0.22, 0.1).players.length, 1)
  const exit = [row(0, 27), row(0.1, 27.95), row(0.2, null)]
  assert.equal(animated(exit, 0.26, 0.1).players.length, 1)
})

test('같은 번호의 다른 팀은 선을 잇지 않고, 재생 중 상자도 코트 점처럼 이동한다', () => {
  const f = [row(0, 2), row(0.1, 2.5), row(0.2, 3)]
  f[2].players[1].w = 0.04
  const mid = animated(f, 0.25, 0.1).players.find((q) => q.id === 'A3')
  assert.ok(Math.abs(mid.u - 2.75 / 28) < 1e-7)
  assert.ok(Math.abs(mid.w - 0.0325) < 1e-7)
  f[2].players[1].side = 'B'
  assert.equal(animated(f, 0.25, 0.1).players[1].x, 3)
})

test('코트 보정 없이 동영상만 분석해도 화면의 선수와 공은 표본 사이를 이동한다', () => {
  const f = [row(0, 2), row(0.1, 2.5), row(0.2, 3)]
  for (const [i, v] of f.entries()) {
    v.status = 'unmapped'
    v.players = v.players.map((p) => ({ ...p, x: null, y: null }))
    v.ball = { u: 0.1 + i * 0.018, v: 0.31, w: 0.01, h: 0.02, x: null, y: null, q: 0.7, source: 'tennis' }
  }
  const m = animated(f, 0.25, 0.1, 'tennis')
  assert.equal(m.players[1].x, null)
  assert.ok(Math.abs(m.players[1].u - 2.75 / 28) < 1e-7)
  assert.ok(Math.abs(m.ball.u - 0.127) < 1e-7)
  assert.equal(m.ball.x, null)
})

test('공을 놓치면 빠르게 희미해지고 부드럽게 이어져도 접촉과 소유권은 만들지 않는다', () => {
  const f = Array.from({ length: 9 }, (_, i) => row(i * 0.04, 4 + i * 0.1))
  for (const [i, v] of f.entries()) {
    v.contact = null
    v.ball =
      i < 3
        ? { u: 0.1 + i * 0.018, v: 0.31, w: 0.01, h: 0.02, x: 2 + i * 0.4, y: 1, q: 0.7, source: 'tennis' }
        : null
  }
  const a = animated(f, 0.14, 0.04, 'tennis')
  assert.ok(a.ball && a.ball.estimated && a.ball.opacity < 1)
  assert.ok(a.ball.x >= 2.8 && a.ball.x < 3.22)
  assert.equal(a.contact, null)
  assert.equal(animated(f, 0.24, 0.04, 'tennis').ball, null)
  assert.equal(animated(f, 0.14, 0, 'tennis').ball, null)
  assert.equal(f[3].ball, null)
})

import { viewAt } from '../web/court-render.mjs'

const showing = (frames, time, opts = {}, sport = 'basketball') =>
  viewAt({ frames, record: { sport, config: { fps: 10 } } }, time, { playing: true, playback: true, ...opts })
    .frame

test('영상 재생 표시는 현재 시각에 맞추고 다음 판단과 새 선수는 미리 보여주지 않는다', () => {
  const samples = [row(0, 2), row(0.1, 2.5), row(0.2, 3), row(0.3, 3.5)]
  for (const [i, v] of samples.entries()) {
    v.ball = { u: 0.1 + i * 0.01, v: 0.3, w: 0.01, h: 0.01, x: 2 + i * 0.4, y: 2, q: 0.95, source: 'hoop' }
    v.contact = null
  }
  samples[2].players.push(person('A8', 5, 7))
  samples[2].contact = { id: 'A8', q: 0.93 }
  const original = structuredClone(samples)
  const f = showing(samples, 0.15)
  assert.equal(f.t, 0.1)
  assert.ok(Math.abs(f.players.find((p) => p.id === 'A3').x - 2.75) < 0.001)
  assert.ok(Math.abs(f.players.find((p) => p.id === 'A3').u - 2.75 / 28) < 0.0001)
  assert.ok(Math.abs(f.ball.u - 0.115) < 0.0001)
  assert.equal(f.contact, null)
  assert.ok(!f.players.some((p) => p.id === 'A8'))
  assert.deepEqual(samples, original)
  for (const opts of [{ playing: false }, { smooth: false }]) {
    assert.equal(showing(samples, 0.15, opts), samples[1])
  }
})

test('가려진 구간은 같은 선수가 다시 확인된 위치에 맞춰 움직인다', () => {
  const f = [row(0, 2), row(0.1, 2.5), row(0.2, null), row(0.3, null), row(0.4, 4), row(0.5, 4.5)]
  const tracked = (t) => showing(f, t).players.find((p) => p.id === 'A3')
  for (const t of [0.17, 0.206, 0.245, 0.3, 0.36, 0.398]) {
    const a = tracked(t)
    assert.ok(a?.estimated && a.opacity > 0.55)
    assert.ok(Math.abs(a.x - 2 - 5 * t) < 0.012)
    assert.ok(Math.abs(a.u - a.x / 28) < 0.001)
  }
  assert.ok(!tracked(0.4).estimated)
  assert.deepEqual(showing(f, 0.3, { playing: false }).players, f[3].players)
  f[4].players[1].side = 'B'
  assert.ok(!(tracked(0.365)?.opacity > 0.52))
})

test('영상 장면 전환·교정·제외·역방향 공격·순간 이동은 잇지 않는다', () => {
  for (const change of [
    { scene: 4 },
    { status: 'ignored' },
    { status: 'cut' },
    { attack: -1 },
    { status: 'off' },
    { status: 'unmapped' }
  ]) {
    const f = [row(0, 2), row(0.1, 2.5), row(0.2, 3, change)]
    assert.equal(showing(f, 0.19).players[1].x, 2.5)
    assert.deepEqual(showing(f, 0.2).players, f[2].players)
  }
  for (const change of [{ corrected: true }, { x: 20 }, { side: 'B' }, { h: 0.32 }, { u: 0.8 }]) {
    const f = [row(0, 2), row(0.1, 2.5), row(0.2, 3)]
    Object.assign(f[2].players[1], change)
    assert.equal(showing(f, 0.17).players[1].x, 2.5)
  }
})

test('두 관측 사이 짧은 공 유실은 보간하되 접촉·다른 장면·장시간 유실을 건너지 않는다', () => {
  const f = Array.from({ length: 13 }, (_, i) => row(i * 0.04, 4 + 0.1 * i))
  for (const [i, v] of f.entries()) {
    v.contact = null
    v.ball =
      i !== 3
        ? { u: 0.1 + i * 0.01, v: 0.31, w: 0.01, h: 0.02, x: 2 + i * 0.4, y: 1, q: 0.71, source: 'tennis' }
        : null
  }
  const view = (t) => showing(f, t, {}, 'tennis')
  const a = view(0.13)
  assert.ok(a.ball?.estimated && a.ball.opacity > 0.5)
  assert.ok(Math.abs(a.ball.u - 0.1325) < 0.0001)
  assert.equal(a.contact, null)
  f[2].contact = { id: 'A3' }
  assert.equal(view(0.13).ball, null)
  f[2].contact = null
  f[3].scene = 2
  assert.equal(view(0.13).ball, null)
  f[3].scene = 1
  for (const v of f.slice(3, 10)) v.ball = null
  assert.equal(view(0.33).ball, null)
})

test('관전석은 실제 영상과 맞는 직접 검출에만 공 찾기를 제공한다', async () => {
  const { courtLight } = await import('../web/court-watch.mjs')
  const video = { currentTime: 0.1, readyState: 3, seeking: false }
  for (const sport of ['basketball', 'tennis']) {
    const frames = [0, 0.05, 0.1, 0.15].map((t, i) =>
      row(t, 2 + t, {
        ball: {
          u: 0.32 + 0.015 * i,
          v: 0.32,
          w: 0.014,
          h: 0.024,
          q: 0.83,
          source: sport === 'basketball' ? 'hoop' : 'tennis'
        }
      })
    )
    const history = { frames, record: { sport, config: { fps: 20 } } }
    const see = (media = video) => courtLight(history, 0.1, true, media)
    assert.deepEqual(see().point, [0.35, 0.32])
    assert.equal(see().time, 0.1)
    for (const changes of [{ seeking: true }, { currentTime: 0.4 }, { readyState: 1 }]) {
      assert.equal(see({ ...video, ...changes }), null)
    }
    for (const changes of [{ u: 1.2 }, { q: 0.04 }, { source: 'motion' }, { estimated: true }, { u: 0.84 }]) {
      const first = frames[2].ball
      frames[2].ball = { ...first, ...changes }
      assert.equal(see(), null)
      frames[2].ball = first
    }
    frames[1].scene = 4
    assert.equal(see(), null)
    frames[2].status = 'ignored'
    assert.equal(courtLight(history, 0.1, false, video), null)
  }
})

test('5대5 팀 인원과 단·복식 인원이 차 있으면 추정으로 빈자리를 만들지 않는다', () => {
  const group = (side, start, n) =>
    Array.from({ length: n }, (_, i) => person(side + (start + i), i * 3 + 2, side === 'A' ? 5 : 12, side))
  const first = [...group('A', 1, 5), ...group('B', 1, 5)]
  const next = [...group('A', 2, 4), person('A6', 24, 4, 'A'), ...group('B', 1, 5)]
  first[0].x = 18
  const f = [frame(0, first), frame(0.1, first), frame(0.2, next), frame(0.3, first)]
  for (const sport of ['basketball', 'tennis']) {
    const q = sport === 'basketball' ? f : f.map((r) => ({ ...r, players: [r.players[0], r.players[5]] }))
    const at = showing(q, 0.23, {}, sport)
    assert.equal(at.players.length, sport === 'basketball' ? 10 : 2)
    assert.deepEqual(
      at.players.map((p) => p.id),
      q[2].players.map((p) => p.id)
    )
    assert.ok(!at.players.some((p) => p.id === 'A1'))
  }
})

test('같은 화면 위치의 새 추적 번호와 잠깐 끊긴 관측을 겹쳐 그리지 않는다', () => {
  const f = [row(0, 2), row(0.1, 2.5), row(0.2, null), row(0.3, 3.5)]
  f[2].players.push({ ...person('A9', 4.5, 4.5), u: 3 / 28, v: 0.43, w: 0.025, h: 0.09 })
  assert.equal(showing(f, 0.2).players.length, 2)
})

test('재생 중 이어진 선수도 선수 번호와 점선 상자를 유지한다', async () => {
  const { renderOriginal } = await import('../web/court-render.mjs')
  const boxes = [],
    labels = []
  const ctx = new Proxy(
    {
      canvas: { width: 1280, height: 720 },
      strokeRect(...a) {
        boxes.push(a)
      },
      fillText(t) {
        labels.push(t)
      },
      measureText: () => ({ width: 25 })
    },
    { get: (o, k) => o[k] || (() => {}) }
  )
  const samples = [row(0, 2), row(0.1, 2.5), row(0.2, null), row(0.3, 3.5)]
  renderOriginal({ ...ctx.canvas, getContext: () => ctx }, { frame: showing(samples, 0.22), show: true })
  assert.equal(boxes.length, 2)
  assert.ok(labels.includes('A3'))
})

test('흔들리는 발 위치를 코트에서 안정시키되 원본·수정·정지 화면에는 손대지 않는다', () => {
  const f = Array.from({ length: 21 }, (_, i) => {
    const t = i / 30
    const v = row(t, 3 + 4 * t)
    const p = v.players[1]
    p.y += i === 10 ? 1.54 : i % 2 ? 0.18 : -0.18
    p.v += (p.y - 4) * 0.008
    p.w = i % 2 ? 0.033 : 0.022
    return v
  })
  const initial = structuredClone(f)
  const displayed = (t) => showing(f, t, {}, 'tennis').players.find((p) => p.id === 'A3')
  const centre = displayed(10 / 30)
  assert.ok(Math.abs(centre.y - 4) < 0.24, `한순간의 검출 오차 ${centre.y}`)
  assert.ok(Math.abs(centre.x - 4.333) < 0.04)
  assert.ok(Math.abs(centre.w - 0.0275) < 0.003)
  let last = displayed(0.1)
  for (let i = 7; i <= 33; i++) {
    const p = displayed(i / 60)
    assert.ok(Math.hypot(p.x - last.x, p.y - last.y) * 60 < 8, `${i} ${p.x} ${p.y}`)
    last = p
  }
  assert.deepEqual(f, initial)
  assert.equal(showing(f, 10 / 30, { playing: false }), f[10])
  assert.equal(showing(f, 10 / 30, { smooth: false }), f[10])
  f[10].players[1].corrected = true
  assert.deepEqual(displayed(10 / 30), f[10].players[1])
})

test('카메라 팬은 원래 영상에서 뒤처지지 않으며 가상 코트는 일정한 속도를 유지한다', () => {
  const f = Array.from({ length: 10 }, (_, i) => {
    const frame = row(i / 30, 4 + i * 0.1)
    const p = frame.players[1]
    p.u = 0.91 - 0.083 * i
    p.v = 0.65 + i * 0.002
    return frame
  })
  for (let i = 1; i < 8; i++) {
    const p = showing(f, (i + 0.5) / 30, {}, 'tennis').players.find((p) => p.id === 'A3')
    assert.ok(Math.abs(p.x - (4 + (i + 0.5) * 0.1)) < 0.001)
    assert.ok(Math.abs(p.u - (0.91 - 0.083 * (i + 0.5))) < 0.001)
  }
})

test('끊긴 화면이나 다른 팀의 위치를 측정 흔들림 보정에 섞지 않는다', () => {
  for (const change of [
    { scene: 4 },
    { status: 'ignored' },
    { status: 'cut' },
    { attack: -1 },
    { status: 'off' },
    { status: 'unmapped' },
    { side: 'B' }
  ]) {
    const f = Array.from({ length: 10 }, (_, i) => row(i / 30, 5 + (i >= 5 ? 0.64 : 0)))
    for (const a of f.slice(5)) {
      if (change.side) a.players[1].side = change.side
      else Object.assign(a, change)
    }
    const p = showing(f, 4 / 30).players[1]
    assert.equal(p.x, 5)
  }
})

test('같은 번호의 팀 미분류가 풀려도 위치만 잇고 다음 소속은 미리 공개하지 않는다', () => {
  const f = Array.from({ length: 10 }, (_, i) => {
    const a = row(i / 15, 10 + i * 0.2)
    if (i < 5) a.players[1].side = '?'
    return a
  })
  const p = showing(f, 4.5 / 15).players[1]
  assert.ok(Math.abs(p.x - 10.9) < 0.002)
  assert.equal(p.side, '?')
  assert.equal(showing(f, 5 / 15).players[1].side, 'A')
  f[4].players[1].side = 'B'
  assert.equal(showing(f, 4.5 / 15).players[1].x, 10.8)
})

test('가림 중 사라지던 이동선이 화면의 선수까지 이어지며 추정 구간만 구분한다', async () => {
  const { playerTrail } = await import('../web/court-render.mjs')
  const frames = [row(0, 2), row(0.1, 2.5), row(0.2, null), row(0.3, null), row(0.4, 4), row(0.5, 4.5)]
  const run = (t, i) =>
    playerTrail(
      frames,
      i,
      t,
      showing(frames, t).players.find((p) => p.id === 'A3'),
      1.05,
      'basketball'
    )
  const before = structuredClone(frames)
  const middle = run(0.276, 2)
  assert.equal(middle[0].t, 0)
  assert.ok(middle.at(-1).estimated)
  assert.ok(Math.abs(middle.at(-1).x - 3.38) < 0.015)
  assert.ok(middle.every((p) => p.t <= 0.276))
  const after = run(0.475, 4)
  assert.deepEqual(
    after.map((p) => p.t),
    [0, 0.1, 0.4, 0.475]
  )
  assert.ok(after[2].estimated && !after[3].estimated)
  assert.deepEqual(frames, before)
  frames[2].scene = 2
  assert.deepEqual(
    run(0.475, 4).map((p) => p.t),
    [0.4, 0.475]
  )
  frames[2].scene = 1
  frames[1].players[1].side = 'B'
  assert.deepEqual(
    run(0.475, 4).map((p) => p.t),
    [0.4, 0.475]
  )
})
test('움직임 보정 중 영상이 오래 멈추면 이전 위치를 새 장면에 남기지 않는다', () => {
  const frames = [row(0, 2), row(0.1, 2.5), row(0.2, 3), row(1.6, 7)]
  const preview = showing(frames, 1.1)
  assert.equal(preview.players.length, 0)
  assert.equal(preview.ball, null)
  assert.equal(preview.contact, null)
  assert.equal(showing(frames, 0.2, { playing: false }), frames[2])
  assert.equal(showing(frames, 1.6).players[1].x, 7)
})

test('초당 두 장을 분석해도 같은 선수는 두 관측 사이를 이동하고 긴 유실은 비워둔다', () => {
  const f = [row(0, 2), row(0.5, 4), row(1, 6)]
  for (let i = 0; i < 3; i++) {
    f[i].ball = { x: 2 + i * 5, y: 2, q: 0.85 }
    f[i].contact = null
  }
  const show = (t) => showing(f, t)
  const base = structuredClone(f)
  for (let i = 0; i < 60; i++) {
    const p = show(i / 60).players[1]
    assert.ok(Math.abs(p.x - 2 - (4 * i) / 60) < 1e-6)
    assert.ok(Math.abs(p.u - p.x / 28) < 1e-6)
  }
  assert.ok(!show(0.25).ball || show(0.25).ball.x === 2)
  assert.deepEqual(f, base)
  for (const edit of [{ attack: -1 }, { scene: 8 }, { status: 'ignored' }]) {
    Object.assign(f[1], edit)
    assert.equal(show(0.41).players[1].x, 2)
    f[1] = structuredClone(base[1])
  }
  f[1].players = f[1].players.slice(0, 1)
  assert.equal(show(0.41).players[1].x, 2)
  assert.equal(show(0.9).players.length, 1)
})

test('중간 관측이 빠지거나 반대 팀으로 바뀌면 느린 표본끼리 이어서 그리지 않는다', () => {
  for (const mid of [row(0.2, null), row(0.2, null, { status: 'off' })]) {
    const f = [row(0, 2), mid, row(0.44, 4)]
    assert.equal(showing(f, 0.16).players[1].x, 2)
    assert.equal(showing(f, 0.41).players.length, 1)
  }
  const start = row(0, 1),
    end = row(0.45, 2.2)
  for (const change of [{ side: 'B' }, { corrected: true }, { unstable: true }, { x: 16 }, { h: 0.27 }]) {
    const next = structuredClone(end)
    Object.assign(next.players[1], change)
    assert.equal(showing([start, next], 0.345).players[1].x, 1)
  }
})

test('가려지기 시작할 때 표본 경계에서 한 번에 뛰지 않고 표시 시각에 따라 감속한다', () => {
  const f = [row(0, 3), row(0.12, 3.9), row(0.24, null), row(0.36, null), row(0.48, null)]
  for (const sample of f) sample.contact = sample.ball = null
  const raw = structuredClone(f)
  const point = (t) => showing(f, t).players.find((p) => p.id === 'A3')
  const a = point(0.122),
    b = point(0.19),
    c = point(0.235),
    d = point(0.245)
  assert.ok(a.estimated && b.estimated && c.estimated && d.estimated)
  assert.ok(3.9 < a.x && a.x < b.x && b.x < c.x && c.x <= d.x)
  assert.ok(d.x - c.x < 0.09)
  assert.ok(a.opacity > b.opacity && b.opacity > c.opacity && c.opacity > d.opacity)
  assert.ok(!point(0.474))
  assert.deepEqual(f, raw)
})

test('분석이 진행 중일 때 새로 추정한 깊이와 선수 위치를 현재 화면에서 부드럽게 따라간다', () => {
  const samples = [row(0, 2), row(0.14, 2.6), row(0.28, 3.2), row(0.42, 3.8)]
  const start = showing(samples, 0.2)
  const near = showing(samples, 0.21)
  const previous = { time: 0.2, index: 1, frame: structuredClone(start) }
  previous.frame.players[1].x -= 0.85
  previous.frame.ball = { ...previous.frame.ball, x: 1.6, y: 4 }
  const base = structuredClone({ samples, previous })
  const v = showing(samples, 0.21, { previous })
  assert.ok(v.players[1].x > previous.frame.players[1].x && v.players[1].x < previous.frame.players[1].x + 0.13)
  assert.ok(v.players[1].estimated)
  assert.equal(v.players[1].u, near.players[1].u)
  assert.ok(v.ball.estimated && v.ball.x > 1.6 && v.ball.x <= 1.92)
  assert.equal(v.contact, near.contact)
  assert.deepEqual({ samples, previous }, base)
  for (const extra of [{ playing: false }, { smooth: false }]) {
    assert.equal(showing(samples, 0.21, { previous, ...extra }), samples[1])
  }
  for (const edit of [
    { time: 0.3 },
    { time: -0.01 },
    { decision: true },
    { frame: { ...previous.frame, scene: 2 } },
    { frame: { ...previous.frame, attack: 1 } }
  ]) {
    const prior = { ...previous, ...edit }
    if (edit.frame?.attack === 1) prior.frame.attack = previous.frame.attack === 1 ? -1 : 1
    assert.deepEqual(showing(samples, 0.21, { previous: prior }), near)
  }
  previous.frame.players[1].side = 'B'
  assert.deepEqual(showing(samples, 0.21, { previous }).players, near.players)
})

function marking() {
  return [row(0, 3), row(0.08, 3.4), row(0.16, null), row(0.24, 4.2), row(0.32, 4.6)].map((f) => {
    Object.assign(f.players[0], { x: 3.85, y: 4.27, u: 3.85 / 28, v: 0.437 })
    return f
  })
}

test('수비수와 겹쳐도 전후에 따로 보인 두 팀의 선수는 계속 이동한다', () => {
  const frames = marking()
  const saved = structuredClone(frames)
  for (let j = 9; j < 15; j++) {
    const time = j / 60
    const f = showing(frames, time)
    assert.equal(f.players.length, 2)
    const p = f.players.find((p) => p.id === 'A3')
    assert.ok(Math.abs(p.x - (3 + 5 * time)) < 1e-5)
    if (time > 0.16 && time < 0.24) assert.ok(p.estimated)
  }
  assert.equal(showing(frames, 0.18, { playing: false }).players.length, 1)
  assert.deepEqual(frames, saved)
})

test('새 추적 번호, 불분명한 팀, 가림 전후에 서로 겹친 중복 상자는 별개 선수로 가정하지 않는다', () => {
  for (const change of [
    (f) => {
      for (const r of f.slice(0, 2)) r.players[0].id = 'B5'
    },
    (f) => {
      for (const r of f.slice(3)) r.players[0].side = '?'
    },
    (f) => {
      for (const r of f) r.players[0].side = 'A'
    },
    (f) => {
      for (const r of f)
        if (r.players[1]) Object.assign(r.players[0], { x: r.players[1].x, y: 4, u: r.players[1].u, v: 0.43 })
    },
    (f) => {
      for (const r of f.slice(0, 2)) r.players[0].corrected = true
    },
    (f) => {
      f[3].status = 'cut'
    }
  ]) {
    const f = marking()
    change(f)
    assert.equal(showing(f, 0.185).players.length, 1)
  }
})

function panGame() {
  const frames = Array.from({ length: 22 }, (_, i) => {
    const near = [0.23, 0.1, 0.024][i] ?? { 18: 0.038, 19: 0.11, 20: 0.165, 21: 0.205 }[i]
    const players = near == null ? [] : [{ ...person('A1', 1 + i / 14, 6), u: near, v: 0.6, w: 0.04, h: 0.16 }]
    players.push({ ...person('B1', 19, 6), u: 0.5, v: 0.5, w: 0.03, h: 0.13 })
    return frame(i * 0.1, players)
  })
  return {
    frames,
    record: { sport: 'tennis', source: 'file', config: { camera: 'pan', fps: 10, match: 'singles' } }
  }
}

function panView(h, t, opts = {}) {
  return viewAt(h, t, { playing: true, playback: true, ...opts })
}

test('실제 녹화에서 같은 쪽 가장자리를 드나든 선수는 코트 위 빈 원으로만 이어진다', async () => {
  const h = panGame()
  const snapshot = structuredClone(h)
  for (const t of [0.36, 0.65, 1, 1.29, 1.7]) {
    const v = panView(h, t)
    const p = v.frame.players.find((p) => p.id === 'A1')
    assert.ok(p?.outside && p.estimated && p.opacity < 1)
    assert.ok(Math.abs(p.x - (1 + t / 0.1 / 14)) < 1e-6)
    assert.equal(p.u, undefined)
    assert.equal(v.frame.contact, null)
    assert.equal(nearestDot(chart('tennis', 960, 540), { x: 0, y: 0 }, [p]), null)
  }
  const { liveCourtMap } = await import('../web/court-render.mjs')
  const board = liveCourtMap({ scene: 1, board: { players: [] } }, panView(h, 1))
  assert.ok(board.players.find((p) => p.id === 'A1')?.outside)
  assert.deepEqual(h, snapshot)
  assert.equal(panView(h, 1, { playing: false }).frame, h.frames[10])
  assert.equal(panView(h, 1, { smooth: false }).frame, h.frames[10])
  assert.equal(panView(h, 1, { analyzing: true }).frame.players.length, 1)
})

test('가장자리 이동도 팀 변경, 교체, 화면 전환, 보정 유실, 긴 이탈, 정정이나 생중계에서는 연결하지 않는다', () => {
  for (const edit of [
    (h) => {
      h.frames[18].players[0].u = 0.92
    },
    (h) => {
      h.frames[18].players[0].u = 0.43
    },
    (h) => {
      h.frames[18].players[0].side = 'B'
    },
    (h) => {
      h.frames[18].players[0].x = 14
    },
    (h) => {
      h.frames[18].players[0].q = 0.1
    },
    (h) => {
      h.frames[11].players.push(person('A2', 7, 8))
    },
    (h) => {
      h.frames[12].scene++
    },
    (h) => {
      h.frames[10].align = 0.04
    },
    (h) => {
      h.frames[8].status = 'ignored'
    },
    (h) => {
      h.frames[2].players[0].corrected = true
    },
    (h) => {
      h.frames[18].players[0].unstable = true
    },
    (h) => {
      h.frames.forEach((f) => (f.t *= 1.5))
    },
    (h) => {
      h.record.config.camera = 'fixed'
    },
    (h) => {
      h.frames.splice(15)
    }
  ]) {
    const h = panGame()
    edit(h)
    assert.ok(!panView(h, 0.92).frame.players.some((p) => p.id === 'A1'))
  }
})

test('경합하는 두 선수의 검출 점수가 뒤집혀도 번호 표시 순서는 유지한다', async () => {
  const { renderOriginal } = await import('../web/court-render.mjs')
  function paint(pairs) {
    const labels = []
    const ctx = new Proxy(
      {
        canvas: { width: 1280, height: 720 },
        measureText: () => ({ width: 24 }),
        fillText(t) {
          labels.push(t)
        }
      },
      { get: (o, k) => o[k] || (() => {}) }
    )
    renderOriginal({ ...ctx.canvas, getContext: () => ctx }, { frame: frame(0, pairs), show: true })
    return labels
  }
  const pairs = marking()[1].players
  const order = structuredClone(pairs)
  assert.deepEqual(paint(pairs), paint(pairs.slice().reverse()))
  assert.deepEqual(pairs, order)
})

test('공유 테니스 공은 현재 시각의 직접 관측 또는 같은 장면의 인접한 두 검출 사이에서만 강조한다', async () => {
  const { liveTennisBall } = await import('../web/court-live-ball.mjs')
  const seen = (t, u, q = 0.83) =>
    row(t, 2, {
      ball: { u, v: 0.3, w: 0.005, h: 0.009, q, source: 'racket' }
    })
  const frames = [seen(0, 0.31), seen(0.2, 0.45), row(0.4, null), seen(0.6, 0.68)]
  const saved = structuredClone(frames)
  const exact = liveTennisBall(frames, 0.2)
  assert.equal(exact.u, 0.45)
  assert.ok(!exact.estimated)
  const halfway = liveTennisBall(frames, 0.1)
  assert.ok(halfway.estimated && Math.abs(halfway.u - 0.38) < 0.0001)
  assert.deepEqual(frames, saved)
  for (const t of [-0.01, 0.3, 0.42, 0.52, 0.71]) assert.equal(liveTennisBall(frames, t), null)
  for (const change of [{ scene: 2 }, { status: 'off' }, { t: 0.32 }, { ball: null }]) {
    assert.equal(liveTennisBall([frames[0], { ...frames[1], ...change }], 0.1), null)
  }
  for (const change of [{ q: 0.05 }, { u: 2 }, { estimated: true }, { source: 'motion' }]) {
    const changed = { ...frames[0], ball: { ...frames[0].ball, ...change } }
    assert.equal(liveTennisBall([changed], 0), null)
  }
  for (const r of frames) r.status = 'unmapped'
  assert.ok(liveTennisBall(frames, 0.12).estimated)
  assert.equal(liveTennisBall([seen(0, 0.19), seen(0.04, 0.8)], 0.02), null)
})

test('보간 원은 표시 중인 장면 안의 공 중심을 다시 찾고 코트 선과 먼 점은 따르지 않는다', async () => {
  const { liveTennisBall } = await import('../web/court-live-ball.mjs')
  const frames = [0.2, 0.4].map((t, i) =>
    row(t, 2, { ball: { u: i ? 0.6 : 0.4, v: 0.5, w: 0.005, h: 0.009, q: 0.82, source: 'racket' } })
  )
  const saved = structuredClone(frames)
  const shown = { width: 880, height: 495, hidden: false }
  let dot = true,
    reads = 0
  const probe = {
    getContext: () => ({
      drawImage(source) {
        assert.equal(source, shown)
      },
      getImageData(_, __, width, height) {
        reads++
        const data = new Uint8ClampedArray(width * height * 4)
        const mx = width >> 1,
          my = height >> 1
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const color =
              x === mx - 1 || (x === mx - 16 && y === my)
                ? [255, 255, 255]
                : dot && x === mx + 6 && y === my - 3
                  ? [205, 226, 86]
                  : [60, 110, 175]
            data.set([...color, 255], (y * width + x) * 4)
          }
        }
        return { data, width, height }
      }
    })
  }
  const read = (t) => liveTennisBall(frames, t, shown, probe)
  const centered = read(0.3)
  assert.ok(centered.estimated)
  assert.ok(Math.abs(centered.u * 880 - 446) < 0.6 && Math.abs(centered.v * 495 - 244.5) < 0.6)
  const slow = [frames[0], { ...frames[1], t: 0.46 }]
  assert.ok(liveTennisBall(slow, 0.33, shown, probe)?.estimated)
  dot = false
  assert.equal(liveTennisBall(slow, 0.33, shown, probe), null)
  assert.ok(Math.abs(read(0.3).u - 0.5) < 0.0001)
  assert.deepEqual(read(0.2), frames[0].ball)
  shown.hidden = true
  assert.ok(Math.abs(read(0.3).u - 0.5) < 0.0001)
  assert.equal(reads, 4)
  assert.deepEqual(frames, saved)
})

test('공의 큰 도약이나 급격한 반전은 빈 공간에 직선 궤적으로 표시하지 않는다', async () => {
  const { liveTennisBall } = await import('../web/court-live-ball.mjs')
  const hit = (t, u) =>
    row(t, 2, {
      ball: { u, v: 0.5, w: 0.004, h: 0.008, q: 0.84, source: 'racket' }
    })
  assert.equal(liveTennisBall([hit(0, 0.12), hit(0.2, 0.48)], 0.1), null)
  const reverse = [hit(0, 0.32), hit(0.2, 0.47), hit(0.4, 0.34)]
  assert.equal(liveTennisBall(reverse, 0.3), null)
  assert.equal(liveTennisBall(reverse, 0.4), reverse[2].ball)
  assert.ok(liveTennisBall([hit(0, 0.4), hit(0.2, 0.42), hit(0.4, 0.41)], 0.3).estimated)
})

test('농구에서 두 번만 보이고 발끝이 흔들린 선수는 영상 상자를 지키며 두 관측 사이만 이동한다', () => {
  const a = { ...person('A5', 6, 7), u: 0.41, v: 0.48, w: 0.07, h: 0.26 }
  const b = { ...a, x: 4.3, u: 0.415, v: 0.45, h: 0.235 }
  const frames = [frame(0, [a]), frame(0.1, [b]), frame(0.2), frame(0.3)]
  const saved = structuredClone(frames)
  const at = (t) => showing(frames, t).players[0]
  const end = at(0.1)
  assert.equal(end.v, b.v)
  assert.equal(at(0).v, a.v)
  assert.ok(at(0).x < a.x && end.x > b.x)
  for (let n = 1; n <= 6; n++) {
    const dx = at((n - 1) / 60).x - at(n / 60).x
    assert.ok(dx > 0 && dx <= 9.6 / 60 + 1e-8)
  }
  assert.deepEqual(at(0.1), end)
  assert.equal(at(0.2), undefined)
  assert.deepEqual(showing(frames, 0.1, { smooth: false }).players[0], b)
  assert.deepEqual(showing(frames, 0.05, {}, 'tennis').players[0], a)
  assert.deepEqual(frames, saved)

  for (const change of [
    { id: 'A9' }, { side: 'B' }, { side: '?' }, { corrected: true }, { unstable: true },
    { estimated: true }, { x: 1 }, { u: 0.6 }, { h: 0.16, v: 0.38 }
  ]) {
    assert.deepEqual(showing([frames[0], frame(0.1, [{ ...b, ...change }])], 0.05).players[0], a)
  }
  for (const change of [{ scene: 2 }, { attack: -1 }, { status: 'cut' }])
    assert.deepEqual(showing([frames[0], { ...frames[1], ...change }], 0.05).players[0], a)
})

test('농구에서 관성 예측이 옆줄을 넘으면 마지막 관측점으로 튕기거나 교체 선수까지 이어지지 않는다', () => {
  const a = { ...person('B7', 14, 13.8), u: 0.5, v: 0.56, w: 0.03, h: 0.1 }
  const b = { ...a, y: 14.72, v: 0.58 }
  const replacement = { ...a, id: 'B8' }
  const frames = [frame(0, [a]), frame(0.1, [b]), frame(0.2, [replacement])]
  const saved = structuredClone(frames)
  const at = (t) => showing(frames, t).players
  assert.deepEqual(at(0.2), [replacement])
  const edge = at(0.19)[0]
  assert.ok(edge.estimated && edge.id === b.id)
  assert.equal(edge.y, 15)
  assert.ok(at(0.13)[0].y > b.y && at(0.13)[0].y <= edge.y)
  assert.deepEqual(showing(frames, 0.19, { smooth: false }).players, [b])
  assert.deepEqual(frames, saved)
})
