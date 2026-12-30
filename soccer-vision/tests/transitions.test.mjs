import { test } from 'node:test'
import assert from 'node:assert/strict'
import { empty, checkCoaching } from '../web/match.mjs'
import { transitionLedger, transitionStats, transitionCSV, changeGoal, goalAt } from '../web/transitions.mjs'

const player = (id, side, x, y, role = 'player') => [id, side, role, x * 8, y * 8 - 21, x * 8 + 7, y * 8, x, y]
function drill({ recover = true, advance = false, stay = false, moveBall = false } = {}) {
  const r = {
    fps: 10,
    settings: { start: 0, end: 8, home: 'H', away: 'A', skip: [] },
    frames: [],
    events: [
      {
        type: 'turnover',
        id: 'v0',
        source: 'motion',
        side: 'A',
        from: 0.5,
        t: 1,
        known: 1.1,
        track: 51,
        other: 1,
        scene: 1
      }
    ]
  }
  if (recover)
    r.events.push({
      type: 'turnover',
      id: 'v1',
      source: 'motion',
      side: 'H',
      from: 2.5,
      t: 3.2,
      known: 3.4,
      track: 4,
      other: 51,
      scene: 1
    })
  for (let i = 0; i <= 78; i++) {
    const t = i / 10,
      dt = Math.max(0, t - 1)
    const x = 58 - (advance ? Math.min(dt, 4) * 4 : moveBall ? Math.min(6, dt * 4) : 0)
    const y = 34
    const active = stay ? 0 : Math.min(1, dt)
    const owner = t <= 0.5 ? 1 : t < 1 ? null : !recover || t <= 2.5 ? 51 : t < 3.2 ? null : 4
    const bx =
      t < 1 ? Math.min(63, 58 + 10 * (1 - t)) : recover && t > 2.5 ? 58 - 5 * Math.min(1, (t - 2.5) / 0.7) : x
    const p = [
      player(1, 'H', 63, 34),
      player(2, 'H', 51 + 5 * active, 34),
      player(3, 'H', 58, 24 + 5 * active),
      player(4, 'H', 53, 42),
      player(5, 'H', 27, 17),
      player(6, 'H', 39, 33),
      player(7, 'H', 71, 54),
      player(8, 'H', 35, 46),
      player(9, 'H', 80, 44),
      player(10, 'H', 67, 26),
      player(11, 'H', 7, 34, 'keeper'),
      player(51, 'A', x, y),
      player(52, 'A', 48, 21),
      player(53, 'A', 67, 34),
      player(54, 'A', 45, 53),
      player(55, 'A', 74, 57),
      player(56, 'A', 61, 52),
      player(57, 'A', 29, 17),
      player(58, 'A', 30, 49),
      player(59, 'A', 83, 16),
      player(60, 'A', 36, 23),
      player(61, 'A', 99, 34, 'keeper')
    ]
    const by = recover && t > 2.5 ? 34 + 8 * Math.min(1, (t - 2.5) / 0.7) : 34
    r.frames.push({
      t,
      scene: 1,
      period: '전반',
      state: 'play',
      map: true,
      p,
      owner,
      b: [bx * 8, by * 8, 1, 'observed', bx, by]
    })
  }
  return r
}

test('공을 잃은 팀만, 상대 소유 판독 후에만 전환을 열고 두 선수의 실제 접근과 회수를 기록', () => {
  const r = drill(),
    read = transitionLedger(r, empty(), 'H')
  assert.deepEqual(read(1.09), [])
  assert.deepEqual(transitionLedger(r, empty(), 'A')(3.3), [])
  const [start] = read(1.1)
  assert.equal(start.status, 'pending')
  assert.equal(start.loss, 1)
  assert.equal(start.first, null)
  const [mid] = read(2.4)
  assert.equal(mid.first.id, 2)
  assert.equal(mid.support.id, 3)
  assert.ok(mid.first.at > 1.5 && mid.first.at <= 2)
  assert.equal(mid.regain, null)
  assert.equal(mid.cover.field, 10)
  assert.equal(mid.direction, 1)
  assert.ok(mid.cover.goalside >= 4)
  assert.equal(read(3.3)[0].regain, null)
  const [done] = read(3.4)
  assert.equal(done.status, 'regained')
  assert.equal(done.regain.id, 4)
  assert.equal(done.regain.at, 3.2)
  assert.equal(done.regain.seconds, 2.2)
  assert.equal(done.marks.arrival, true)
  assert.equal(done.marks.support, true)
  assert.equal(done.marks.recovery, true)
  assert.equal(read(1.2)[0].first, null)
  assert.deepEqual(read(1.1)[0], start)
})

test('공이 다가와도 정지한 수비수를 압박으로 세지 않고 공격 방향이 없으면 전진과 커버는 비워 둔다', () => {
  const r = drill({ recover: false, moveBall: true, stay: true })
  r.frames.forEach((f) => (f.p = f.p.filter((p) => p[2] !== 'keeper')))
  const [row] = transitionLedger(r, empty(), 'H')(7)
  assert.equal(row.status, 'retained')
  assert.equal(row.first, null)
  assert.equal(row.support, null)
  assert.equal(row.cover.goalside, null)
  assert.equal(row.peak, null)
  assert.equal(row.marks.arrival, false)
  assert.equal(row.marks.depth, null)
  assert.equal(row.marks.recovery, false)
})

test('진행 방향을 뒤집으면 전진 허용 거리가 달라지며 공중볼은 전진에 넣지 않는다', () => {
  const r = drill({ recover: false, advance: true })
  let [q] = transitionLedger(r, empty(), 'H')(7)
  assert.equal(q.peak.metres, 16)
  assert.equal(q.breach.at, 3.5)
  assert.equal(q.marks.depth, false)
  q = transitionLedger(r, empty(), 'H', () => -1)(7)[0]
  assert.equal(q.peak.metres, 0)
  assert.equal(q.breach, null)
  assert.equal(q.marks.depth, true)
  for (const f of r.frames) if (f.t > 3.1 && f.t < 5.6) f.b[3] = 'air'
  q = transitionLedger(r, empty(), 'H')(7)[0]
  assert.equal(q.status, 'held')
  assert.equal(q.breach, null)
})

test('광고·점프·교정·전후반·수동 제외·관측 부족을 가로질러 회수 성공이나 실패를 만들지 않는다', () => {
  for (const why of [
    'ad',
    'scene',
    'gap',
    'skip',
    'camera',
    'period',
    'flow',
    'missing',
    'corrected',
    'players'
  ]) {
    const r = drill(),
      ed = empty()
    if (why === 'ad') r.frames[23].state = 'ad'
    if (why === 'scene') r.frames[23].scene = 3
    if (why === 'gap') r.frames.splice(23, 3)
    if (why === 'skip') ed.skip = [[2.34, 2.36]]
    if (why === 'camera') r.frames[23].map = false
    if (why === 'period') r.frames[23].period = '후반'
    if (why === 'players')
      for (const f of r.frames) if (f.t >= 2.2 && f.t <= 3.1) f.p = f.p.filter((p) => p[0] === 51)
    if (why === 'flow' || why === 'missing' || why === 'corrected')
      for (const f of r.frames.slice(19, 27)) {
        if (why === 'missing') f.b = []
        else f.b[3] = why === 'flow' ? 'flow' : 'manual'
      }
    const [row] = transitionLedger(r, ed, 'H')(7)
    assert.equal(row.status, 'held', why)
    assert.equal(row.regain, null, why)
    assert.equal(row.marks.recovery, null, why)
    assert.ok(row.reason, why)
    assert.equal(transitionStats([row]).decided, 0)
  }
})

test('숨어 있는 전환, 근거가 없는 회수, 다른 선수가 붙는 장면과 단일 프레임의 위치 오류를 경계한다', () => {
  let r = drill()
  assert.deepEqual(transitionLedger(r, { ...empty(), hidden: ['v0'] }, 'H')(7), [])
  assert.equal(transitionLedger(r, { ...empty(), hidden: ['v1'] }, 'H')(7)[0].status, 'held')
  r = drill({ recover: false, stay: true })
  r.frames[18].p.find((p) => p[0] === 2)[7] = 57
  assert.equal(transitionLedger(r, empty(), 'H')(7)[0].first, null)
  r.frames[8].b[3] = 'flow'
  r.frames[9].b[3] = 'flow'
  r.frames[7].b[3] = 'flow'
  assert.equal(transitionLedger(r, empty(), 'H')(7)[0].status, 'held')
})
test('팀·시각별 목표를 별도로 저장하고 소유 상실 당시의 목표만 평가한다', () => {
  const r = drill(),
    ed = empty()
  const target = { press: 0.5, win: 3, metres: 5 }
  changeGoal(ed, r.settings, 'H', 0.4, target)
  changeGoal(ed, r.settings, 'H', 1.1, { ...target, press: 3 })
  assert.deepEqual(goalAt(ed, 'H', 0.8), target)
  assert.equal(goalAt(ed, 'A', 2).win, 5)
  assert.equal(goalAt(ed, 'H', 0.1).win, 5)
  assert.equal(transitionLedger(r, ed, 'H')(7)[0].marks.arrival, false)
  changeGoal(ed, r.settings, 'H', 0.4, null)
  assert.equal(goalAt(ed, 'H', 0.5).win, 5)
  for (const p of [{ press: -1 }, { win: 999 }, { metres: NaN }, { metres: '10' }, { press: 4, win: 3 }]) {
    assert.throws(() => changeGoal(ed, r.settings, 'H', 0, { ...target, ...p }))
  }
  checkCoaching(ed, r.settings)
})
test('선수별 역할과 상실 위치를 분리하고 CSV에 문자로 보관하며 미결은 성공률 분모에서 제외한다', () => {
  const r = drill(),
    ed = empty()
  ed.players[2] = { name: '=IMPORT("x")' }
  const read = transitionLedger(r, ed, 'H')
  const finished = read(6),
    active = read(1.4)
  const s = transitionStats([...finished, ...active])
  assert.equal(s.decided, 1)
  assert.equal(s.pending, 1)
  assert.equal(s.regained, 1)
  assert.equal(s.zones.find((o) => o.zone === '중원').regained, 1)
  assert.equal(s.players.find((o) => o.id === 2).first, 1)
  assert.equal(s.players.find((o) => o.id === 3).support, 1)
  assert.equal(s.players.find((o) => o.id === 4).regained, 1)
  const csv = transitionCSV(finished)
  assert.match(csv, /첫 접근/)
  assert.match(csv, /"'=IMPORT/)
  assert.equal(csv.split('\r\n').length, 2)
})

test('훈련 예시는 재압박 회수와 상대 전진, 보류 장면을 포함하며 원본 프레임이 유지된다', async () => {
  const { transitionDemo } = await import('../web/transition-demo.mjs')
  const { validate } = await import('../web/match.mjs')
  const r = validate(transitionDemo())
  const original = structuredClone(r.frames)
  const result = transitionLedger(r, empty(), 'H')(r.settings.end)
  assert.equal(result.length, 3)
  assert.deepEqual(
    result.map((row) => row.status),
    ['regained', 'held', 'retained']
  )
  assert.ok(result[0].support && result[0].first)
  assert.equal(result[2].breach.id, 52)
  assert.equal(result[2].outlet.id, 52)
  assert.equal(result[2].passes.length, 1)
  assert.deepEqual(r.frames, original)
})

test('실제 수신을 보기 전에 대안 수비 위치가 계산되고 경기의 움직임과 분리돼 있다', async () => {
  const { transitionDemo } = await import('../web/transition-demo.mjs')
  const r = transitionDemo()
  const read = transitionLedger(r, empty(), 'H')
  const early = read(20.3).at(-1)
  const late = read(26).at(-1)
  assert.equal(early.outlet, null)
  assert.ok(early.proposal)
  assert.deepEqual(early.proposal, late.proposal)
  const p = early.proposal
  const a = early.lane.a,
    b = early.lane.b
  assert.ok(p.distance > 0 && p.distance < 9)
  assert.ok(Math.abs(Math.hypot(p.target[0] - a[0], p.target[1] - a[1]) - 2.8) < 0.01)
  assert.ok(Math.abs((p.target[0] - a[0]) * (b[1] - a[1]) - (p.target[1] - a[1]) * (b[0] - a[0])) < 0.00001)
  assert.equal(p.scene, 3)
  assert.equal(early.receivers.find((v) => v.id === p.id).side, 'H')
  assert.deepEqual(early.receivers.find((v) => v.id === p.id).xy, p.xy)
  assert.equal(late.outlet.id, 52)
})

test('전환 판독이 없어도 전후의 소유 근거가 있으면 시각 범위를 재검토 목록에만 두고 직접 확인한다', async () => {
  const { controlWindows, reviewWindow } = await import('../web/control-review.mjs')
  const r = drill()
  r.events.shift()
  r.frames[8].b = []
  const original = structuredClone(r),
    ed = empty()
  const read = controlWindows(r, ed)
  assert.deepEqual(read(1.05), [])
  const [q] = read(6)
  assert.ok(q.known > 1 && q.known <= 1.3)
  assert.equal(q.end, 1)
  assert.equal(q.team, 'A')
  assert.equal(q.from, 1)
  assert.equal(q.to, 51)
  assert.deepEqual(read(0.9), [])
  assert.equal(read(6).length, 1)
  assert.equal(transitionLedger(r, ed, 'H')(7).length, 0)
  reviewWindow(ed, r.settings, q, 'include')
  const rows = transitionLedger(r, ed, 'H')(7)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].status, 'regained')
  assert.equal(rows[0].manualLoss, true)
  assert.equal(rows[0].regain.id, 4)
  assert.equal(transitionLedger(r, ed, 'H')(1.05).length, 0)
  assert.throws(() => reviewWindow(ed, r.settings, q, 'oops'))
  reviewWindow(ed, r.settings, q, 'exclude')
  assert.equal(transitionLedger(r, ed, 'H')(7).length, 0)
  assert.equal(ed.controlReviews[0].review, 'exclude')
  reviewWindow(ed, r.settings, q, 'auto')
  assert.deepEqual(ed.controlReviews, [])
  assert.deepEqual(r, original)
})
test('빠른 발 옆 통과, 수동 숨김, 제외, 카메라 변경과 광고에서 검토 후보도 만들지 않는다', async () => {
  const { controlWindows } = await import('../web/control-review.mjs')
  for (const why of ['hide', 'cut', 'period', 'gap', 'skip', 'flyby', 'one', 'ad', 'teleport', 'keeper']) {
    const r = drill({ recover: false }),
      ed = empty()
    if (why === 'hide') ed.hidden = ['v0']
    else r.events = []
    if (why === 'cut') r.frames[7].scene = 2
    if (why === 'period') r.frames[7].period = '후반'
    if (why === 'gap') r.frames.splice(6, 2)
    if (why === 'skip') ed.skip = [[0.66, 0.69]]
    if (why === 'ad') r.frames[8].state = 'ad'
    if (why === 'one' || why === 'teleport' || why === 'flyby' || why === 'keeper') {
      for (const f of r.frames.slice(why === 'one' ? 11 : 13)) f.owner = null
      if (why === 'teleport') r.frames[11].p.find((p) => p[0] === 51)[7] = 75
      if (why === 'flyby') for (const f of r.frames.slice(11, 13)) f.b[4] = 58 - (f.t - 1) * 10
      if (why === 'keeper') for (const f of r.frames.slice(10, 13)) f.p.find((p) => p[0] === 51)[2] = 'ref'
    }
    assert.equal(controlWindows(r, ed)(7).length, 0, why)
  }
})

import { transitionDemo } from '../web/transition-demo.mjs'
test('전환 직전 선택지는 마지막 우리 소유까지만 쓰고, 뒤의 압박과 전혀 다른 동료 위치를 끌어오지 않는다', () => {
  const r = transitionDemo(),
    ed = empty()
  const at = () => transitionLedger(r, ed, 'H')(7)[0].prior
  const prior = at()
  assert.equal(prior.at, 1.2)
  assert.equal(prior.from, 1)
  assert.equal(prior.nearest.id, 53)
  assert.equal(prior.space, prior.options.filter((p) => p.status === 'space').length)
  assert.ok(prior.space >= 1)
  assert.ok(prior.options.length >= 3)
  assert.ok(prior.options.every((p) => p.from === 1))
  assert.equal(prior.direction, 1)
  assert.ok(prior.passage.metres > 9)
  assert.equal(prior.passage.mode, 'travel')
  assert.equal(prior.passage.path.length, 9)
  assert.equal(prior.passage.seconds, 0.8)
  for (const f of r.frames.filter((f) => f.t > 1.2)) {
    for (const p of f.p.filter((p) => p[0] !== 1 && p[0] !== 51)) p[8] = 14
  }
  assert.deepEqual(at(), prior)
  const [latest] = transitionLedger(r, ed, 'H')(2.21)
  assert.deepEqual(latest.prior, prior)
  assert.match(transitionCSV([latest]), /상실 직전 여유 경로/)
})
test('공 소실과 굴절, 소유 충돌, 지나간 한 장의 접촉을 직접 경로로 그리지 않는다', () => {
  for (const defect of ['air', 'skip', 'flow', 'missing', 'manual', 'detour', 'other', 'teleport', 'weak']) {
    const r = transitionDemo(),
      ed = empty()
    const f = r.frames[16]
    if (['air', 'flow', 'manual'].includes(defect)) f.b[3] = defect
    if (defect === 'missing') for (let i = 14; i <= 18; i++) r.frames[i].b = []
    if (defect === 'skip') ed.skip = [[1.51, 1.52]]
    if (defect === 'other') f.owner = 3
    if (defect === 'detour')
      for (let i = 13; i <= 19; i++) r.frames[i].b[5] += Math.sin((Math.PI * (i - 12)) / 8) * 6
    if (defect === 'teleport') f.b[4] = 15
    if (defect === 'weak') for (let i = 0; i < 12; i++) r.frames[i].owner = null
    const result = transitionLedger(r, ed, 'H')(7)[0]
    if (defect === 'weak') assert.equal(result.prior, null)
    else if (defect === 'skip') assert.ok(!result?.prior)
    else {
      assert.ok(result?.prior?.space > 0, defect)
      assert.equal(result.prior.passage, null, defect)
    }
  }
})
test('상실 뒤 카메라가 끊겨도 보유하던 당시 근거를 유지하고 경기 방향과 상대 선수 수가 모자라면 보류', () => {
  const r = transitionDemo()
  for (const f of r.frames) {
    if (f.t >= 2.7) f.state = 'ad'
    if (f.t <= 1.2) f.p = f.p.filter((p) => p[2] !== 'keeper' && p[0] < 54)
  }
  const q = transitionLedger(r, empty(), 'H')(7)[0]
  assert.equal(q.status, 'held')
  assert.equal(q.prior.direction, 0)
  assert.equal(q.prior.space, null)
  assert.ok(q.prior.options.every((p) => p.status !== 'space' && p.progress == null))
  assert.equal(q.prior.rivals, 3)
  assert.equal(q.prior.nearest.id, 53)
})

test('추가 검토는 공 관측 누락과 위치 급변, 다른 접촉을 나누고 두 시점과 공개 시각을 보존한다', async () => {
  const { controlWindows, controlCSV } = await import('../web/control-review.mjs')
  for (const kind of ['clear', 'missing', 'jump', 'intervening', 'estimated', 'out']) {
    const r = drill({ recover: false })
    r.events = []
    if (kind === 'missing') r.frames[8].b = []
    if (kind === 'estimated') r.frames[8].b[3] = 'flow'
    if (kind === 'jump') r.frames[8].b[4] += 13
    if (kind === 'out') r.frames[8].b[4] = 106
    if (kind === 'intervening') {
      r.frames[8].owner = 3
      r.frames[8].p.find((p) => p[0] === 3).splice(7, 2, ...r.frames[8].b.slice(4))
    }
    const read = controlWindows(r, empty())
    assert.deepEqual(read(1.09), [])
    const [q] = read(1.1)
    assert.equal(q.evidence.reason, kind === 'estimated' ? 'missing' : kind)
    assert.equal(q.evidence.total, 6)
    assert.equal(q.evidence.missing, Number(['missing', 'estimated'].includes(kind)))
    assert.equal(q.evidence.gap, ['missing', 'estimated', 'out'].includes(kind) ? 0.2 : 0.1)
    assert.equal(q.evidence.intervening, Number(kind === 'intervening'))
    assert.equal(q.evidence.jumps, kind === 'jump' ? 2 : 0)
    assert.equal(q.evidence.out, Number(kind === 'out'))
    assert.deepEqual(read(1.09), [])
    assert.deepEqual(read(6)[0], q)
    assert.match(controlCSV([q]), /판독 시각/)
    assert.match(controlCSV([q]), /"0\.5","1","1\.1"/)
  }
})
