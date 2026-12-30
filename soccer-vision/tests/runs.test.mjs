import { test } from 'node:test'
import assert from 'node:assert/strict'
import { empty, checkCoaching } from '../web/match.mjs'
import { matchLedger } from '../web/progression.mjs'
import { wingIndex, markRun, runCSV, runSummary } from '../web/runs.mjs'

function wide({ outside = true, flipX = false, flipY = false, pass = true, keeper = true, fps = 10 } = {}) {
  const x = (v) => (flipX ? 105 - v : v),
    y = (v) => (flipY ? 68 - v : v)
  const player = (id, u, v, role = 'player') => [id, id < 50 ? 'H' : 'A', role, 0, 0, 9, 16, x(u), y(v)]
  const r = {
    fps,
    settings: { home: 'A', away: 'B', start: 0, end: 5, skip: [] },
    frames: [],
    events: [],
    projection: { method: 'coordinates' }
  }
  const ry = outside ? 7 : 18
  if (pass)
    r.events.push({
      id: 'v1',
      t: 3.4,
      known: 3.6,
      type: 'pass',
      source: 'motion',
      from: 2.6,
      side: 'H',
      track: 1,
      other: 2,
      scene: 1
    })
  for (let i = 0; i <= 5 * fps; i++) {
    const t = i / fps
    const rx = 48 + 5 * Math.min(t, 3.6)
    const cx = 55 + Math.min(t, 2.7)
    const own = [
      player(1, cx, 12),
      player(2, rx, ry),
      player(3, 51, 28),
      player(4, 28, 37),
      player(5, 64, 25),
      player(6, 59, 45),
      player(7, 33, 47),
      player(8, 24, 54)
    ]
    const opponents = [
      player(51, 56 + Math.min(t, 2.5), 13 + t),
      player(52, 66, 7),
      player(53, 41, 30),
      player(54, 64, 39),
      player(55, 84, 24),
      player(56, 62, 54),
      player(57, 84, 61),
      player(58, 44, 51)
    ]
    if (keeper) own.push(player(10, 7, 34, 'keeper'))
    const fraction = pass ? (t >= 3.4 ? 1 : Math.max(0, (t - 2.6) / 0.8)) : 0
    const u = cx + (rx - cx) * fraction,
      v = 12 + (ry - 12) * fraction
    r.frames.push({
      t,
      p: [...own, ...opponents],
      state: 'play',
      scene: 1,
      period: '전반',
      map: true,
      owner: fraction === 1 ? 2 : fraction === 0 ? 1 : null,
      b: [90, 110, 0.9, 'expert', x(u), y(v)]
    })
  }
  return r
}
function all(r, ed = empty(), sign = 0, until = 5) {
  const direction = () => sign
  const passes = matchLedger(r, ed, 'H', direction)(until)
  return wingIndex(r, ed, 'H', direction)(until, passes)
}

test('동료 안쪽과 바깥쪽으로 추월한 움직임, 반대 방향, 표본 속도를 구분한다', () => {
  for (const fps of [5, 10, 25])
    for (const flipX of [false, true])
      for (const flipY of [false, true])
        for (const outside of [false, true]) {
          const r = wide({ outside, flipX, flipY, fps })
          const runs = all(r)
          assert.equal(runs.length, 1, JSON.stringify({ fps, flipX, flipY, outside }))
          const q = runs[0]
          assert.equal(q.kind, outside ? 'overlap' : 'underlap')
          assert.equal(q.flank, flipX === flipY ? 'left' : 'right')
          assert.ok(Math.abs(q.crossing - 1.75) < 0.01)
          assert.equal(q.carrier.id, 1)
          assert.equal(q.runner.id, 2)
          assert.ok(q.advance >= 5)
          assert.ok(q.known > q.crossing && q.known <= 2.7)
          assert.ok(q.width >= 4)
          assert.ok(q.corridor)
          assert.equal(q.link?.kind, 'served')
        }
})

test('움직임을 먼저 관측하고, 연결은 패스 판독 후에만 인정한다', () => {
  const r = wide(),
    ed = empty()
  const inspect = wingIndex(r, ed, 'H')
  const passes = matchLedger(r, ed, 'H')()
  const row = inspect(5, passes)[0]
  assert.equal(inspect(row.known - 0.01, passes).length, 0)
  assert.equal(inspect(row.known, passes)[0].link, null)
  assert.equal(inspect(3.5, passes)[0].link, null)
  assert.equal(inspect(3.6, passes)[0].link.kind, 'served')
  assert.equal(inspect(3.6, passes)[0].link.at, 3.4)
  assert.equal(
    inspect(
      4,
      passes.map((p) => ({ ...p, supported: false }))
    )[0].link,
    null
  )
  assert.equal(
    inspect(
      4,
      passes.map((p) => ({ ...p, to: 3 }))
    )[0].link?.kind,
    'other'
  )
  const copy = structuredClone(row)
  inspect(0)
  inspect(5, [])
  assert.deepEqual(row, copy)
  assert.equal(all(wide({ pass: false }))[0].link, null)
  assert.equal(wingIndex(r, ed, 'A')(5, passes).length, 0)
})

test('패스 없이 보이는 측면 지원과 수신 경로가 열렸다는 판단은 별개다', () => {
  const r = wide({ pass: false })
  for (const f of r.frames) f.p = f.p.filter((p) => p[0] < 53)
  const [move] = all(r)
  assert.equal(move.link, null)
  assert.notEqual(move.corridor?.status, 'space')
  assert.equal(move.defense, null)
  assert.equal(runSummary([move]).served, 0)
  assert.equal(runSummary([move]).observedLinks, 0)
})

test('공격 방향, 소유 근거, 선수 또는 화면이 끊어지면 침투 후보를 생성하지 않는다', () => {
  assert.equal(all(wide({ keeper: false })).length, 0)
  assert.equal(all(wide({ keeper: false }), empty(), 1).length, 1)
  for (const [key, transform] of Object.entries({
    flicker: (f) => (f.p[1][8] = 10.9),
    stationary: (f) => {
      f.p[1][7] = 56
      f.p[0][7] = 64 - 4 * f.t
      f.b[4] = f.p[0][7]
    },
    fallen: (f) => (f.p[1][7] = 58),
    ghost: (f) => (f.b[3] = 'flow'),
    high: (f) => (f.b[3] = 'air'),
    absent: (f) => (f.owner = null),
    middle: (f) => {
      f.p[0][8] = f.b[5] = 34
    },
    crossTeam: (f) => (f.p[1][1] = 'A'),
    cut: (f) => {
      if (f.t > 1.6) f.scene = 2
    },
    period: (f) => {
      if (f.t > 1.6) f.period = '후반'
    },
    playerMissing: (f) => {
      if (f.t === 1.7) f.p.splice(1, 1)
    },
    jump: (f) => {
      if (f.t === 1.7) f.p[1][7] += 12
    },
    missing: (f) => {
      if (f.t === 1.7) f.map = false
    },
    context: (f) => {
      if (f.t === 1.6) f.state = 'off'
    },
    challenge: (f) => {
      if (f.t === 1.7) {
        f.owner = 51
        f.b.splice(4, 2, ...f.p.find((p) => p[0] === 51).slice(7))
      }
    }
  })) {
    const r = wide()
    for (const f of r.frames) transform(f)
    assert.equal(all(r).length, 0, key)
  }
  const ed = empty()
  ed.skip = [[1.66, 1.675]]
  assert.equal(all(wide(), ed).length, 0)
})

test('실시간 추가와 파일 복기가 일치하며, 검토 보류는 원본과 상대 기록을 바꾸지 않는다', () => {
  const r = wide(),
    ed = empty()
  const expected = all(r, ed)
  const stream = { ...r, frames: [] }
  const inspect = wingIndex(stream, ed, 'H')
  for (const f of r.frames) {
    stream.frames.push(f)
    assert.deepEqual(inspect(f.t), all({ ...stream, events: [] }, ed, 0, f.t))
  }
  assert.equal(inspect(5)[0].id, expected[0].id)
  markRun(ed, r.settings, expected[0], 'hold', ' =검토')
  const held = all(r, ed)
  assert.equal(held[0].review, 'hold')
  assert.equal(runSummary(held).total, 0)
  assert.ok(runCSV(held).includes("' =검토"))
  assert.equal(r.events.length, 1)
  assert.throws(() => checkCoaching({ ...ed, wingReviews: [...ed.wingReviews, ...ed.wingReviews] }, r.settings))
  markRun(ed, r.settings, expected[0], 'keep', '다시 봄')
  assert.equal(runSummary(all(r, ed)).served, 1)
  markRun(ed, r.settings, expected[0], 'auto')
  assert.deepEqual(all(r, ed), expected)
})

test('판정 가능 범위가 현재 시간과 함께 바뀌고 방향 부족과 동료 추적 부족이 구분된다', () => {
  const r = wide({ keeper: false }),
    ed = empty()
  const scan = wingIndex(r, ed, 'H')
  scan(5)
  const insufficient = scan.coverage(5)
  assert.ok(insufficient.wide > 20)
  assert.equal(insufficient.directed, 0)
  assert.ok(insufficient.paired > 0)
  assert.equal(scan.coverage(0.1).wide, 2)
  assert.equal(scan.coverage(0.1).paired, 0)
  assert.ok(scan.coverage(0.1).latest <= 0.1)
  assert.ok(scan.coverage(5, 2).wide < insufficient.wide)
  ed.directions = [{ at: 2.2, side: 'H', scene: 1, period: '전반', direction: 1 }]
  assert.equal(scan(5).length, 1)
  assert.equal(scan.coverage(5).directed, insufficient.wide)
  const partial = wide()
  for (const f of partial.frames) f.p = f.p.filter((p) => p[0] !== 2)
  const few = wingIndex(partial, empty(), 'H')
  few(5)
  assert.equal(few.coverage(5).paired, 0)
  assert.ok(few.coverage(5).directed)
})

test('첫 패스 앞에서 카메라가 끊기거나 제어가 바뀌면 침투와 패스를 무리하게 연결하지 않는다', () => {
  for (const mutate of [
    (r) => {
      r.frames[24].owner = 51
    },
    (r) => {
      r.frames[24].state = 'off'
    },
    (r) => {
      r.frames[24].period = '후반'
    },
    (r) => {
      r.frames[24].scene = 3
    },
    (r) => {
      r.settings.skip = [[2.32, 2.36]]
    }
  ]) {
    const r = wide(),
      ed = empty()
    const passes = matchLedger(r, ed, 'H')()
    mutate(r)
    const row = wingIndex(r, ed, 'H')(5, passes)[0]
    assert.ok(row)
    assert.equal(row.link, null)
  }
})

test('측면 훈련은 바깥 침투 패스, 안쪽 침투 후 다른 선택, 연결 미확인을 재현한다', async () => {
  const { wingDemo } = await import('../web/transition-demo.mjs')
  const { validate } = await import('../web/match.mjs')
  const r = validate(wingDemo())
  const rows = all(r, empty(), 0, 24)
  assert.deepEqual(
    rows.map((q) => q.kind),
    ['overlap', 'underlap', 'overlap']
  )
  assert.deepEqual(
    rows.map((q) => q.link?.kind),
    ['served', 'other', undefined]
  )
  assert.ok(rows.every((q) => q.defense && q.corridor))
  assert.deepEqual(
    rows.map((q) => q.flank),
    ['left', 'right', 'left']
  )
})
