import test from 'node:test'
import assert from 'node:assert/strict'
import { viewAt, liveCourtMap } from '../web/court-render.mjs'
import { frame, record, person } from './court-helpers.mjs'
const play = { playing: true, smooth: true, playback: true }

function holder(t) {
  return [4 + 3 * t, 4 + 1.7 * t, 1.34 - 0.92 * Math.sin(2 * Math.PI * t) ** 8]
}
function lob(t) {
  return [5 + 9 * t, 5 + 1.6 * t, 1.72 + 4.905 * t * (1.4 - t)]
}
function capture(path = holder, from = [14, 37, 9.2], contact = () => true) {
  const frames = Array.from({ length: 29 }, (_, i) => {
    const t = i / 20,
      [x, y, z] = path(t)
    const q = [x - from[0], y - from[1], z - from[2]]
    const ray = [...from, ...q.map((n) => n / Math.hypot(...q))]
    const dest = q.map((n, k) => from[k] - (n * from[2]) / q[2])
    const u = 0.25 + x / 56,
      v = 0.53 - y / 82 - z / 30
    const dot = {
      x: dest[0],
      y: dest[1],
      ray,
      u,
      v,
      q: 0.86,
      w: 0.009,
      h: 0.016,
      source: 'hoop',
      projection: 'floor-ray'
    }
    const p = person(i < 14 ? 'A1' : 'A2', x - 0.3, y + 0.08)
    return frame(t, contact(t) ? [p] : [], contact(t) ? p.id : null, dot)
  })
  return { record: record(frames), frames }
}

for (const eye of [
  [14, 37, 9.2],
  [17, -27, 8]
])
  test('드리블의 높이 변화가 코트 밖으로 튀지 않는다 · 카메라 Y ' + eye[1], () => {
    const h = capture(holder, eye)
    const copy = structuredClone(h.frames)
    let prev
    for (let i = 1; i < 83; i++) {
      const t = i / 60,
        p = viewAt(h, t, play).frame.ball,
        [x, y] = holder(t)
      assert.ok(p?.estimated && p.aerial && !p.imageEstimated)
      assert.ok(Math.hypot(p.x - x, p.y - y) < 0.97, '깊이 오차 ' + JSON.stringify(p))
      if (prev) assert.ok(Math.hypot(p.x - prev.x, p.y - prev.y) < 0.3)
      prev = p
    }
    assert.deepEqual(h.frames, copy)
    assert.equal(viewAt(h, 0.45, { ...play, smooth: false }).frame.ball, h.frames[9].ball)
  })

test('높은 패스가 출발자와 도착자 사이에서 계속 보이며 이동선과 현재 위치가 일치한다', () => {
  const h = capture(lob, [14, 37, 9.2], (t) => t < 0.16 || t > 1.24)
  const cue = { sport: 'basketball', scene: 1, board: { players: [], time: 0.1, ball: null } }
  for (let i = 11; i < 74; i++) {
    const t = i / 60,
      view = viewAt(h, t, play),
      p = view.frame.ball,
      [x, y, z] = lob(t)
    assert.ok(p?.aerial)
    assert.ok(Math.hypot(p.x - x, p.y - y) < 1.3, '시각 ' + t + ' · ' + JSON.stringify(p))
    assert.ok(Math.abs(p.z - z) < 0.55)
    const m = liveCourtMap(cue, view)
    assert.deepEqual(m.ball, [p.x, p.y])
    assert.deepEqual(m.trail.at(-1), m.ball)
    assert.ok(m.trail.every(([x, y]) => x >= 0 && x < 28 && y > 0 && y < 15))
  }
})

test('광고, 카메라 전환, 잘못된 시선과 증거 없는 긴 공백을 가로지르지 않는다', () => {
  const h = capture()
  for (const at of [3, 4, 5, 6, 7, 8, 9, 13, 16]) h.frames[at].ball = h.frames[at].contact = null
  h.frames[13].status = 'off'
  h.frames[14].scene = 2
  h.frames[17].attack = -1
  h.frames[19].ball.ray = [14, 37, 9.2, 0, 1, 0]
  for (const t of [0.31, 0.65, 0.81]) {
    const b = viewAt(h, t, play).frame.ball
    assert.ok(!b || !Number.isFinite(b.x))
  }
  const b = viewAt(h, 0.95, play).frame.ball
  assert.equal(b.u, h.frames[19].ball.u)
  assert.equal(b.x, null)
  assert.equal(b.y, null)
})

test('실경기 측면의 두 패스와 마지막 바운드 패스를 잇되 드리블 교차를 별도 패스로 기록하지 않는다', async () => {
  const { readFileSync } = await import('node:fs')
  const { CourtHistory } = await import('../web/court-analysis.mjs')
  const { readCourt } = await import('../web/court-schema.mjs')
  const record = readCourt(JSON.parse(readFileSync(new URL('../web/court-teamtrack.json', import.meta.url))))
  const hist = new CourtHistory(record)
  const passes = hist.events.filter((e) => e.kind === 'pass')
  assert.equal(passes.length, 3)
  assert.ok(Math.abs(passes[0].t - 9.94) < 0.13 && Math.abs(passes[1].t - 17.62) < 0.13)
  // The inbound at the right basket bounces at about 28.5 s. Verify
  // both sides of the bounce and the catch independently of tracker IDs.
  const inbound = passes[2]
  assert.ok(Math.abs(inbound.t - 27.76) < 0.1 && Math.abs(inbound.known - 29.16) < 0.2)
  assert.notEqual(inbound.id, inbound.to)
  const ballAt = (t) => viewAt(hist, t, play).frame.ball
  assert.ok(ballAt(27.8).x > 26 && ballAt(29.1).x < 23)
  assert.ok(ballAt(28.1).z > ballAt(28.5).z + 0.45 && ballAt(28.9).z > ballAt(28.5).z + 0.45)
  assert.ok(!hist.events.some((e) => e.kind === 'extra'))
  for (const [lo, hi] of [
    [9.95, 11.06],
    [17.62, 18.87],
    [27.77, 29.16]
  ]) {
    let prev
    for (let t = lo; t <= hi; t += 1 / 60) {
      const v = viewAt(hist, t, play)
      const p = v.frame.ball
      assert.ok(p?.aerial, '높이 추정 누락 ' + t)
      assert.ok(p.x >= 0 && p.x < 28 && p.y >= 0 && p.y < 15)
      if (prev) assert.ok(Math.hypot(prev.x - p.x, prev.y - p.y) < 0.48, '표시 간격 ' + t)
      prev = p
    }
  }
  const before = hist.frames.find((f) => f.contact && f.t >= 16.3)
  const after = hist.frames.find((f) => f.contact && f.t >= 17.4)
  assert.equal(before.contact.id, after.contact.id)
})

test('같은 드리블의 짧은 가림은 양쪽에서 같은 선수에게 닿은 공만 점선으로 잇는다', () => {
  for (const top of [false, true]) {
    const h = capture()
    for (const f of h.frames) {
      if (top) {
        const [x, y] = holder(f.t)
        f.ball = { ...f.ball, x, y, source: 'overhead' }
        delete f.ball.ray
      }
    }
    for (const i of [3, 4, 5, 6]) h.frames[i].ball = h.frames[i].contact = null
    const base = structuredClone(h)
    for (let i = 8; i < 21; i++) {
      const v = viewAt(h, i / 60, play)
      assert.ok(v.frame.ball?.estimated && Number.isFinite(v.frame.ball.x))
      if (i >= 9) assert.equal(v.frame.contact, null)
      if (!top) assert.ok(v.frame.ball.imageEstimated)
    }
    assert.deepEqual(h, base)
    assert.equal(viewAt(h, 0.25).frame.ball, null)
    for (const change of [
      (f) => (f[7].contact.id = 'A2'),
      (f) => (f[7].contact.q = 0.1),
      (f) => (f[5].players = []),
      (f) => (f[6].players[0].side = 'B'),
      (f) => (f[3].players[0].unstable = true),
      (f) => (f[5].status = 'ignored'),
      (f) => (f[5].attack = -1),
      (f) => (f[4].contact = { id: 'B1', q: 0.9 }),
      (f) => (f[3].scene = 7),
      (f) => (f[2].ball.corrected = true)
    ]) {
      const copy = structuredClone(h)
      change(copy.frames)
      assert.equal(viewAt(copy, 0.25, play).frame.ball, null)
    }
  }
})

test('느린 수집 중에도 바로 이웃한 두 농구공 관측 사이에서만 진행한다', () => {
  const h = capture()
  h.frames = h.frames.filter((f, k) => k % 6 === 0)
  const p = viewAt(h, 0.464, play).frame.ball
  assert.ok(p?.aerial && p.estimated && p.imageEstimated)
  assert.ok(Math.abs(p.u - (0.25 + holder(0.464)[0] / 56)) < 1e-4)
  h.frames[1].contact = h.frames[1].ball = null
  assert.equal(viewAt(h, 0.454, play).frame.ball, null)
})

test('골대나 손목이 가려진 짧은 고공 패스는 먼 사이드라인 바깥에서 시작하지 않는다', () => {
  const high = (t) => [3.35 - 5 * t, 7.4, 4.55 - 2 * t - 4.905 * t * t]
  const stream = capture(high, [14, 37, 9.2], () => false)
  stream.frames = stream.frames.slice(0, 7).filter((f, k) => k % 3 === 0)
  for (const t of [0.025, 0.125, 0.21, 0.29]) {
    const ball = viewAt(stream, t, play).frame.ball
    assert.ok(ball?.estimated && ball.aerial)
    const [x, y] = high(t)
    assert.ok(Math.hypot(ball.x - x, ball.y - y) < 3.4, JSON.stringify(ball))
    assert.ok(ball.y > 0 && ball.y < 15)
  }
})

test('한쪽에서만 접촉이 보일 때 가까운 선수와 비행선이 한 표본을 함께 지지해야 한다', () => {
  for (const edge of [5, 7]) {
    const h = capture()
    h.frames[edge].contact = null
    h.frames[edge].ball.q = 0.14
    h.frames[6].ball = h.frames[6].contact = null
    const original = structuredClone(h)
    const mid = viewAt(h, 0.3, play).frame
    assert.ok(mid.ball?.estimated && mid.ball.aerial && mid.ball.imageEstimated)
    assert.ok(Math.hypot(mid.ball.x - holder(0.3)[0], mid.ball.y - holder(0.3)[1]) < 0.9)
    assert.equal(mid.contact, null)
    assert.equal(viewAt(h, 0.3).frame.ball, null)
    assert.deepEqual(h, original)
    for (const change of [
      (f) => (f[6].players = []),
      (f) => (f[6].players[0].side = 'B'),
      (f) => (f[6].players[0].x += 1.8),
      (f) => (f[6].players[0].unstable = true),
      (f) => f[6].scene++,
      (f) => (f[6].control = 'A7'),
      (f) => (f[6].landing = {}),
      (f) => (f[edge].ball.q = 0.03),
      (f) => (f[edge].ball.corrected = true),
      (f) => (f[edge].contact = { id: 'A2', q: 0.8 }),
      (f) => (f[12 - edge].contact.q = 0.1)
    ]) {
      const copy = structuredClone(h)
      change(copy.frames)
      assert.equal(viewAt(copy, 0.3, play).frame.ball, null, String(change))
    }
  }
})
