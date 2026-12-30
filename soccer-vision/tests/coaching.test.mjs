import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createCanvas } from '@napi-rs/canvas'
import {
  aggregate,
  checkCoaching,
  coachingLog,
  empty,
  formations,
  planAt,
  planKinds,
  resultHTML,
  validate
} from '../web/match.mjs'
import { drawPitch, drawPlan, planHit, planPoint } from '../web/pitch.mjs'
import {
  coachingMoment,
  coachingSequences,
  movementReturns,
  comparePlan,
  formationFit,
  pastParticipants,
  planDraft,
  planHistory,
  planAudit,
  playerFeatures,
  tacticSequences,
  teamMovementReview,
  tacticalComparison,
  trackIndex
} from '../web/tactics.mjs'

const data = (name) => validate(JSON.parse(readFileSync(new URL('../web/' + name + '.json', import.meta.url))))
const demo = data('demo'),
  kick = data('kick')
const watch = (t, ed = empty(), side = 'A', r = demo) => coachingMoment(r, ed, t, side)
const plan = (patch = {}) => ({ ...planDraft(watch(17.5), 'oneTwo'), ...patch })
const using = (p = plan()) => ({ ...empty(), plans: [p] })

test('원투패스의 리턴을 판독한 시각에만 3개 기준이 충족되며 되감으면 다시 보류한다', () => {
  const ed = using()
  const cases = [
    [17.5, 'wait', 0],
    [19, 'partial', 1],
    [19.5, 'partial', 1],
    [19.66, 'partial', 1],
    [19.6667, 'met', 3],
    [19.8, 'met', 3],
    [18.95, 'wait', 0]
  ]
  for (const [t, status, passed] of cases) {
    const ctx = watch(t, ed)
    assert.equal(ctx.comparison.status, status, String(t))
    assert.equal(ctx.comparison.passed, passed)
    assert.equal(ctx.phase.title === '원투패스', status === 'met')
  }
  const ctx = watch(19.8, ed)
  assert.equal(ctx.suggested, 'oneTwo')
  assert.match(ctx.comparison.checks[2].fact, /8\.9m/)
  assert.equal(ctx.shape.owner.id, 91)
  assert.equal(ctx.advice.option.to.id, 81)
  assert.ok(ctx.advice.option.clearance >= 1.6)
  const stricter = comparePlan(ctx, plan({ limit: 1 }))
  assert.equal(stricter.status, 'adjust')
  assert.equal(stricter.failed, 1)
  assert.equal(comparePlan(ctx, plan({ at: 19.8 })).status, 'wait')
  const history = planHistory(demo, ed, 'A', 20, 17.5)
  assert.deepEqual(
    history.map((p) => [p.at, p.status]),
    [
      [18, 'wait'],
      [19, 'partial'],
      [20, 'met']
    ]
  )
})

test('적용 시각과 종료 이력을 팀별로 보존하고 원래 경기 기록과 점수는 그대로 둔다', () => {
  const ed = using()
  const home = plan({ side: 'H', kind: 'press', limit: 2, at: 17.5 })
  const next = plan({ at: 19.7, kind: 'wide', limit: 42, note: '측면 <확장>' })
  ed.plans = [{ side: 'A', kind: 'stop', at: 31 }, next, home, ...ed.plans]
  assert.equal(planAt(ed, 'A', 17.4), null)
  assert.equal(planAt(ed, 'A', 19.699).kind, 'oneTwo')
  assert.equal(planAt(ed, 'A', 19.7), next)
  assert.equal(planAt(ed, 'A', 31), null)
  assert.equal(planAt(ed, 'H', 31), home)
  assert.equal(watch(19.8, ed).comparison.status, 'met')
  assert.equal(watch(19.8, ed, 'H').comparison.status, 'adjust')
  const n = { at: 19.8, side: 'A', tag: 'adjust', text: '<script>test()</script>' }
  ed.reviews = [n, { ...n, track: 91, scene: 2 }, { ...n, track: 77, scene: 2 }, { ...n, side: 'H' }]
  const reopened = validate(JSON.parse(JSON.stringify({ ...demo, edits: ed })))
  assert.deepEqual(reopened.edits, ed)
  assert.deepEqual(
    coachingLog(demo, ed, 19.75).map((q) => q.at),
    [17.5, 17.5, 19.7]
  )
  assert.deepEqual(aggregate(demo, ed).score, aggregate(demo, empty()).score)
  assert.deepEqual(aggregate(demo, ed).list, aggregate(demo, empty()).list)
  const report = resultHTML(demo, ed)
  assert.match(report, /측면 &lt;확장&gt;/)
  assert.match(report, /&lt;script&gt;test\(\)&lt;\/script&gt;/)
  assert.doesNotMatch(report, /<script>/)
})

test('잘못된 팀·경계·종류·좌표와 중복된 메모를 읽기 전에 거른다', () => {
  const goal = { scene: 2, id: 91, x: 22, y: 41 }
  const item = plan({ targets: [goal] })
  const bad = [
    { side: '?' },
    { at: -1 },
    { at: Infinity },
    { at: demo.settings.end + 0.01 },
    { kind: 'constructor' },
    { kind: '__proto__' },
    { kind: 'formation', formation: '4-4-2', direction: 0 },
    { kind: 'formation', formation: '1-2-0', direction: 1 },
    { limit: 1.1 },
    { limit: 0 },
    { radius: 16 },
    { targets: [goal, goal] },
    { targets: [{ ...goal, x: 106 }] },
    { targets: [{ ...goal, y: NaN }] },
    { targets: [{ ...goal, scene: null }] },
    { targets: [{ ...goal, id: 'x' }] },
    { note: '축'.repeat(241) }
  ]
  for (const changes of bad)
    assert.throws(() => checkCoaching(using({ ...item, ...changes }), demo.settings), /전술/)
  const memo = { side: 'H', at: 2, text: '짧은 연결', tag: 'good' }
  for (const list of [
    [memo, memo],
    [{ ...memo, text: ' ' }],
    [{ ...memo, tag: 'constructor' }],
    [{ ...memo, track: 4 }]
  ]) {
    assert.throws(() => validate({ ...demo, edits: { ...empty(), reviews: list } }), /전술/)
  }
  assert.throws(() => checkCoaching({ ...empty(), plans: [item, item] }, demo.settings), /전술/)
  assert.doesNotThrow(() => checkCoaching(empty(), demo.settings))
})

test('광고·카메라 컷·미관측·검토 제외·공 수정 뒤에는 남은 전개를 사실로 채우지 않는다', () => {
  const ed = using()
  const ctx = watch(19.8, ed)
  for (const [key, value] of [
    ['map', false],
    ['state', 'ad'],
    ['state', 'black'],
    ['state', 'close']
  ]) {
    const r = structuredClone(demo)
    r.frames.find((f) => f.t === ctx.last.t)[key] = value
    const q = watch(19.8, ed, 'A', r)
    assert.ok(q.reason)
    assert.equal(q.card, null)
    assert.equal(q.comparison.status, 'wait')
    assert.equal(q.advice.option, undefined)
  }
  for (const patch of [
    { skip: [[18.95, 19.02]] },
    { balls: { 19: [] } },
    { hidden: ['v1'] },
    { transferChecks: { v2: '불확실' } },
    { players: { 77: { side: 'H' } } }
  ]) {
    const q = watch(19.8, { ...ed, ...patch })
    assert.notEqual(q.comparison.status, 'met')
  }
  const gap = { ...demo, frames: demo.frames.filter((f) => f.t < 19 || f.t > 19.9) }
  assert.equal(watch(19.8, ed, 'A', gap).reason, '새 경기 화면 대기')
  const cut = structuredClone(demo)
  cut.frames.find((f) => f.t === ctx.last.t).scene++
  assert.equal(watch(19.8, ed, 'A', cut).card, null)
  assert.equal(watch(19.8, { ...ed, skip: [[19.79, 19.9]] }).shape.own.length, 0)
  assert.equal(watch(19.8, { ...ed, balls: { [ctx.last.t]: [400, 300] } }).shape.owner, null)
})

test('목표는 같은 팀과 같은 장면의 위치에만 적용하며 반경과 실제 거리를 분리한다', () => {
  const c = watch(19.8)
  const [x, y] = c.shape.owner.xy
  const goal = { id: 91, scene: c.last.frame.scene, x: x - 4, y }
  const test = (p) => comparePlan(c, plan({ targets: [p], radius: 4 })).checks.at(-1)
  assert.equal(test(goal).pass, true)
  assert.equal(test({ ...goal, x: x - 5 }).pass, false)
  assert.equal(test({ ...goal, id: c.shape.opponents[0].id }).pass, null)
  assert.equal(test({ ...goal, scene: 0 }).pass, null)
  assert.equal(test({ ...goal, id: 5555 }).pass, null)
  assert.equal(watch(19.8, using(plan({ targets: [goal] }))).comparison.status, 'met')
  assert.equal(watch(19.8, using(plan({ targets: [{ ...goal, x: 0 }] }))).advice.option, undefined)
})

test('포메이션은 방향을 반영하여 필드 선수 열 명을 각각 한 자리에만 연결한다', () => {
  const ctx = watch(19.8)
  const p = planDraft(ctx, 'formation')
  for (const formation of formations) {
    const choice = { ...p, formation }
    const original = formationFit(ctx.shape.out, choice)
    assert.equal(original.slots.length, 10)
    assert.equal(new Set(original.slots.map((s) => s.p.id)).size, 10)
    const exact = original.slots.map((s, i) => ({ id: i, xy: s.xy })).reverse()
    const expected = formationFit(exact, choice)
    assert.ok(expected.mean < 0.001, formation)
    const reversed = formationFit(
      exact.map((v) => ({ ...v, xy: [105 - v.xy[0], v.xy[1]] })),
      { ...choice, direction: -1 }
    )
    assert.ok(reversed.mean < 0.001, formation)
    assert.equal(comparePlan({ ...ctx, shape: { ...ctx.shape, out: exact.slice(1) } }, choice).status, 'wait')
    assert.equal(
      comparePlan({ ...ctx, shape: { ...ctx.shape, out: [...exact, exact[0]] } }, choice).status,
      'wait'
    )
  }
  assert.equal(comparePlan(ctx, p).status, 'adjust')
  assert.equal(comparePlan(ctx, { ...p, limit: 15 }).status, 'met')
  assert.match(formationFit(Array(10).fill({ id: 1, xy: [8, 8] }), p).reason, /좁아/)
})

test('프리킥 수비벽을 먼저 확인하고 슈팅이 판독되기 전까지 마무리는 보류한다', () => {
  const p = plan({ at: 2.1, kind: 'restart' })
  const ed = using(p)
  const before = watch(2.9, ed, 'A', kick)
  assert.equal(before.phase.title, '프리킥 준비')
  assert.equal(before.comparison.status, 'partial')
  assert.equal(watch(2.9, ed, 'H', kick).phase.title, '수비벽 형성')
  assert.equal(watch(3.7, ed, 'A', kick).comparison.status, 'met')
  assert.equal(watch(3.7, using({ ...p, at: 3.55 }), 'A', kick).comparison.status, 'wait')
})

test('선수의 소유·전달·받기와 이동은 그때까지 관측된 것만 남고 카메라 전환 후에도 과거 장면을 찾는다', () => {
  const index = trackIndex(),
    ed = empty()
  const past = (t) => {
    const c = watch(t)
    return pastParticipants(c, tacticSequences(demo, ed, t), index)
  }
  const f = (t) => playerFeatures(watch(t), 91, undefined, index, 2)
  const before = f(19.3)
  assert.deepEqual([before.passes, before.received, before.short], [1, 0, 1])
  const profile = f(19.8)
  assert.equal(profile.passes, 1)
  assert.equal(profile.received, 1)
  assert.deepEqual(
    profile.rows.map((q) => q.known),
    [19.6667, 19]
  )
  assert.equal(
    profile.zones.reduce((s, n) => s + n, 0),
    profile.visible
  )
  assert.ok(profile.distance > 0 && profile.tracked > 1)
  assert.ok(profile.trace.length >= 10)
  assert.equal(past(19.8).length, 0)
  const earlier = past(45).find((p) => p.id === 91)
  assert.equal(earlier.at, 42)
  assert.equal(earlier.scene, 2)
  assert.equal(f(45).onPitch, false)
  assert.deepEqual(f(45).trace, [])
  assert.equal(past(17).length, 0)
  assert.equal(f(17), null)
  assert.deepEqual(f(19.3), before)
  assert.equal(playerFeatures(watch(19.8, ed, 'H'), 91), null)
})

const actor = (id, side, x, y, role = 'player') => [id, side, role, 1, 2, 4, 6, x, y]
function record(people, owner = 1) {
  const p = people.find((v) => v[0] === owner)
  return {
    fps: 10,
    settings: { start: 0, end: 95, home: 'H', away: 'A', skip: [] },
    events: [],
    frames: Array.from({ length: 21 }, (_, i) => ({
      t: i / 10,
      scene: 0,
      state: 'play',
      map: true,
      owner,
      p: people,
      b: p ? [1, 2, 0.9, 'expert', ...p.slice(7)] : []
    }))
  }
}
const formation = [
  actor(1, 'H', 32, 15),
  actor(2, 'H', 42, 11),
  actor(3, 'H', 31, 29),
  actor(4, 'H', 38, 58),
  actor(5, 'H', 17, 12),
  actor(6, 'A', 33, 17),
  actor(7, 'A', 36, 15),
  actor(8, 'A', 48, 10),
  actor(9, 'A', 53, 42),
  actor(10, 'A', 56, 51),
  actor(11, 'A', 103, 32, 'keeper'),
  actor(12, 'A', 102, 34, 'ref')
]

test('지원, 측면, 압박과 수비 길이는 소유한 팀과 보이는 필드 선수 수를 기준으로 판정한다', () => {
  const r = record(formation)
  const home = watch(1.5, empty(), 'H', r)
  const away = watch(1.5, empty(), 'A', r)
  const grade = (ctx, kind, limit = planKinds[kind].initial) =>
    comparePlan(ctx, { ...planDraft(ctx, kind), limit })
  assert.equal(grade(home, 'support').status, 'met')
  assert.equal(grade(home, 'support', 4).status, 'adjust')
  assert.equal(grade(home, 'wide').status, 'met')
  assert.equal(grade(home, 'press').status, 'wait')
  assert.equal(grade(away, 'wide').status, 'wait')
  assert.equal(grade(away, 'press').status, 'met')
  assert.equal(grade(away, 'press', 2).status, 'adjust')
  assert.equal(away.shape.depth, 23)
  assert.equal(away.shape.out.length, 5)
  assert.equal(away.shape.own.length, 6)
  assert.equal(grade(away, 'compact').status, 'met')
  assert.equal(grade(away, 'compact', 20).status, 'adjust')
  assert.equal(away.phase.title, '협력 압박 후보')
  const partial = watch(2, empty(), 'A', record([formation[0], formation[5]]))
  assert.equal(grade(partial, 'press').status, 'wait')
  assert.equal(grade(partial, 'compact').status, 'wait')
  const hidden = watch(2, empty(), 'A', record(formation, null))
  assert.equal(grade(hidden, 'press').status, 'wait')
  assert.equal(hidden.advice.option, undefined)
  assert.equal(watch(1, empty(), 'H', record(formation.slice(0, 5))).advice.option, undefined)
})

test('반대편 바깥 구역으로의 패스와 단순 횡이동을 구분하며 계획보다 앞선 패스는 제외한다', () => {
  const r = record(formation)
  const route = { team: 'H', scene: 0, from: 1, to: 4, start: 0.4, end: 1.1, pass: true, a: [32, 15], b: [38, 58] }
  const card = { team: 'H', scene: 0, start: 0.4, known: 1.3, kind: 'switch' }
  const judge = (p, start = 0.3, limit = 32) => {
    const ctx = coachingMoment(r, empty(), 1.5, 'H', [{ ...card, flows: [p] }])
    return comparePlan(ctx, { ...planDraft(ctx, 'switch'), at: start, limit })
  }
  assert.equal(judge(route).status, 'met')
  assert.equal(judge({ ...route, b: [38, 34] }).status, 'adjust')
  assert.equal(judge(route, 0.5).status, 'wait')
  assert.equal(judge(route, 0.3, 50).status, 'adjust')
})

test('같은 등번호를 직접 연결한 경우에만 다른 장면의 관측을 합치며 중간 공백은 이동으로 세지 않는다', () => {
  const r = record(formation)
  const ed = empty()
  r.frames.push(
    ...r.frames.map((f) => ({
      ...f,
      t: f.t + 5,
      scene: 2,
      owner: 21,
      b: [1, 2, 0.9, 'expert', 80, 50],
      p: [actor(21, 'H', 80, 50)]
    }))
  )
  const link = { side: 'H', no: '9', name: '선수' }
  const feature = () => playerFeatures(watch(7, ed, 'H', r), 21)
  ed.players = { 1: link, 21: { ...link, numberAt: 8 } }
  assert.deepEqual(feature().tracks, [21])
  ed.players[21] = link
  const same = feature()
  assert.deepEqual(
    same.tracks.sort((a, b) => a - b),
    [1, 21]
  )
  assert.equal(same.visible, 42)
  assert.equal(same.distance, 0)
  assert.ok(same.tracked <= 4.01)
  ed.players[1] = { ...link, side: 'A' }
  assert.deepEqual(feature().tracks, [21])
  ed.players[1] = { ...link, name: '다른 선수' }
  assert.deepEqual(feature().tracks, [21])
})

test('평면도 사용자 좌표와 이동 목표, 3D 표시를 같은 피치 좌표로 검증하고 실제 데이터는 변경하지 않는다', () => {
  const g = { id: 91, scene: 2, x: 73, y: 27 }
  const ctx = watch(19.8, using(plan({ targets: [g] })))
  const canvas = createCanvas(10, 10)
  const before = JSON.stringify(ctx.last.frame)
  const people = drawPlan(canvas, ctx, { selected: 91, edit: true })
  const one = people.find((p) => p.id === 91)
  const rect = { left: 120, top: 83, width: 292.5, height: 194 }
  const point = [rect.left + one.x / 2, rect.top + one.y / 2]
  assert.equal(planHit(people, rect, ...point).id, 91)
  const xy = planPoint(rect, ...point)
  assert.ok(Math.hypot(xy[0] - ctx.shape.owner.xy[0], xy[1] - ctx.shape.owner.xy[1]) < 0.11)
  assert.deepEqual(planPoint(rect, 0, 0), [0, 0])
  assert.equal(planPoint({ ...rect, width: 0 }, 1, 1), null)
  const c = createCanvas(620, 400)
  const opts = {
    people: true,
    ball: true,
    tilt: true,
    viewport: { width: 620, height: 400, ratio: 1 },
    coaching: { moment: ctx, selected: 91 }
  }
  const take = (lines) => {
    const hits = drawPitch(c, demo, ctx.ed, ctx.t, ctx.last.frame, { ...opts, lines })
    assert.ok(hits.some((p) => p.idx === 91))
    return c.toBuffer('image/png')
  }
  assert.ok(!take(true).equals(take(false)))
  assert.equal(JSON.stringify(ctx.last.frame), before)
  assert.deepEqual(ctx.plan.targets, [g])
})

// Only the three local tracks and measured ball coordinates from the small
// 960 x 540 demo are needed to exercise the single-frame layoff.
const sample = JSON.parse(readFileSync(new URL('coach-return.json', import.meta.url)))
const compressed = () => ({
  ...record(formation),
  fps: sample.fps,
  frames: structuredClone(sample.frames).map((f) => ({ ...f, state: 'play', map: true, scene: 2 }))
})

test('한 장의 소유 근거로는 패스를 만들지 않고 공이 돌아오는 궤적만 검토 후보로 남긴다', () => {
  const r = compressed(),
    ed = using()
  assert.equal(tacticSequences(r, ed).length, 0)
  assert.equal(movementReturns(r, ed, 19.8).length, 0)
  const cues = movementReturns(r, ed, 19.8333)
  assert.equal(cues.length, 1)
  assert.deepEqual(cues[0].people, [74, 59])
  assert.equal(cues[0].movement.elapsed, 2)
  const q = watch(19.85, ed, 'A', r)
  assert.equal(q.card.kind, 'returnPath')
  const style = tacticalComparison(q)
  assert.match(style.reason, /왕복|돌아온 궤적/)
  assert.equal(
    style.ranked.some((m) => m.id === 'giveGo'),
    false
  )
  assert.equal(style.profiles.find((m) => m.id === 'giveGo').criteria[0].pass, null)
  assert.equal(q.comparison.status, 'partial')
  assert.deepEqual(
    q.comparison.checks.map((c) => c.pass),
    [null, null, true]
  )
  const profile = playerFeatures(q, 74)
  assert.equal(profile.passes + profile.received, 0)
  assert.equal(profile.rows[0].label, '원투 움직임 후보')
  assert.equal(r.events.length, 0)
  assert.equal(planAudit(r, ed, ed.plans[0]).pending, 1)
  assert.equal(movementReturns(demo, empty()).length, 0)
  assert.equal(coachingSequences(demo, empty()).length, tacticSequences(demo, empty()).length)
})

test('경로가 끊기거나 사람이 검토한 후보가 있으면 왕복 경로를 복원하지 않는다', () => {
  const cases = [
    (r, ed) => {
      ed.balls = { 18: [] }
    },
    (r, ed) => {
      ed.skip = [[18.1, 18.12]]
    },
    (r) => {
      r.frames[4].state = 'ad'
    },
    (r) => {
      r.frames[4].scene = 55
    },
    (r) => {
      r.frames[4].map = false
    },
    (r) => {
      r.frames[4].b[3] = 'air'
    },
    (r) => {
      r.frames[4].b[4] = 85
    },
    (r) => {
      r.frames[4].p = r.frames[4].p.filter((p) => p[0] !== 74)
    },
    (r) => {
      r.frames[5].owner = 58
    },
    (r, ed) => {
      ed.players[59] = { side: 'H' }
    },
    (r, ed) => {
      r.events = [{ id: 'rejected', type: 'pass', t: 18.8333, known: 19, from: 17.5 }]
      ed.hidden = ['rejected']
    }
  ]
  for (const amend of cases) {
    const r = compressed(),
      ed = empty()
    amend(r, ed)
    assert.deepEqual(movementReturns(r, ed), [], String(amend))
  }
})

test('작전별 이행 기록은 판독 시각과 팀별 계획 경계를 따르며 미판정을 실패로 집계하지 않는다', () => {
  const one = plan({ limit: 1 })
  const width = plan({ at: 20, kind: 'wide', limit: 42 })
  const ed = using(one)
  ed.plans.push(width, { kind: 'stop', at: 18, side: 'H' }, { kind: 'stop', at: 25, side: 'A' })
  const report = planAudit(demo, ed, one)
  assert.deepEqual(
    report.rows.map((q) => [q.at, q.status]),
    [
      [19, 'partial'],
      [19.6667, 'adjust']
    ]
  )
  assert.equal(report.end, 20)
  assert.equal(report.adjust, 1)
  assert.equal(report.pending, 1)
  assert.equal(planAudit(demo, ed, one, 19.55).adjust, 0)
  const second = planAudit(demo, ed, width)
  assert.deepEqual(
    second.rows.map((q) => q.at),
    [20, 21, 22, 23, 24]
  )
  assert.equal(second.met + second.adjust + second.pending, 5)
  const large = planAudit({ ...demo, settings: { ...demo.settings, end: 9000 } }, using(width), width)
  assert.ok(large.rows.length <= 241)
  assert.ok(large.pending > 200)
})

test('패스 지시는 대상과 발신 선수를 구분하며 관측 전에 결과를 추정하지 않는다', () => {
  const route = { scene: 2, from: 91, to: 77 }
  const ed = using(plan({ route }))
  const check = (t, edits = ed) => watch(t, edits).comparison.checks.at(-1)
  assert.equal(check(18.9).pass, null)
  assert.equal(check(19).pass, true)
  assert.equal(check(19.8).pass, true)
  assert.equal(check(19.8, using(plan({ route: { ...route, to: 81 } }))).pass, false)
  assert.equal(check(19.8, using(plan({ route: { ...route, scene: 3 } }))).pass, null)
  assert.equal(check(19.8, using(plan({ route: { ...route, from: 90 } }))).pass, null)
  assert.equal(check(19.8, using(plan({ route, at: 19 }))).pass, null)
  assert.equal(check(19.8, { ...ed, hidden: ['v1'] }).pass, null)
  assert.match(coachingLog(demo, ed)[0].title, /T91 → T77/)
  for (const patch of [{ from: 77 }, { scene: -1 }, { to: 'bad' }])
    assert.throws(() => checkCoaching(using(plan({ route: { ...route, ...patch } })), demo.settings))
  assert.throws(() => checkCoaching(using(plan({ route, kind: 'press' })), demo.settings))
})

test('소유자가 없을 때도 지속적인 팀 이동을 관측하고 팬·화면 전환·짧은 가림은 구분한다', () => {
  function motion(both = false) {
    const r = record(formation, null)
    for (const f of r.frames) {
      f.p = f.p.map((p) => {
        const out = p.slice()
        if (p[1] === 'H' || both) out[7] += f.t * 2.5
        return out
      })
    }
    return r
  }
  const ed = empty(),
    r = motion()
  const c = watch(2, ed, 'H', r)
  assert.equal(c.phase.title, '오른쪽으로 동반 이동')
  assert.equal(c.phase.label, '소유 미확인')
  assert.equal(c.trend.tracks.length, 5)
  assert.equal(c.trend.width, 0)
  assert.equal(watch(2, ed, 'H', motion(true)).trend.title, '')
  r.frames[13].p = r.frames[13].p.filter((p) => ![1, 2].includes(p[0]))
  assert.equal(watch(2, ed, 'H', r).trend, null)
  const cut = motion()
  cut.frames[15].scene++
  assert.equal(watch(2, ed, 'H', cut).trend, null)
  assert.equal(watch(2, { ...ed, skip: [[1.33, 1.35]] }, 'H', motion()).trend, null)
})

test('동반 이동과 압박은 재생 구간을 넘지 않으며 실시간 증분과 전체 검토 결과가 일치한다', () => {
  const r = { ...demo, frames: demo.frames.filter((f) => f.t <= 6.1) }
  const follow = teamMovementReview(r, empty(), 'A')
  assert.deepEqual(follow(), [])
  r.frames.push(...demo.frames.filter((f) => f.t > 6.1))
  const rows = follow()
  assert.deepEqual(
    rows.map((c) => [c.title, c.start, c.end]),
    [
      ['오른쪽으로 동반 이동', 4.5, 7],
      ['협력 압박 후보', 8, 8.5]
    ]
  )
  assert.deepEqual(follow(6.4), [])
  assert.equal(follow(6.5)[0].end, 6.5)
  assert.deepEqual(follow(), teamMovementReview(demo, empty(), 'A')())
  assert.equal(teamMovementReview(demo, { ...empty(), skip: [[6.1, 6.3]] }, 'A')().length, 1)
})

test('공 없이 벌어지고 좁아지는 움직임은 연결된 선수만 그리며 공을 누가 가졌는지 추측하지 않는다',async()=>{
  const {soccerReader}=await import('../web/commentary.mjs')
  const fill=(role, motion, opposite=false)=>{
    const r=record(formation,null)
    for (const f of r.frames) {
      f.p=structuredClone(formation)
      for (const p of f.p.filter(p=>p[2]==='player' && (p[1]===role||opposite)))motion(p,f.t)
    }
    return r
  }
  const widen=fill('H',(p,t)=>{p[8]+=p[8]>22 ? t*2 : -t*2})
  const r=soccerReader(),ed=empty()
  const x=r(widen,ed,2)
  assert.match(x.phase,/좌우 폭 확대/)
  assert.match(x.next,/반대편|사이/)
  assert.equal(x.state,'소유 미확인')
  assert.equal(x.board.ball,null)
  assert.ok(x.board.moves.length>=2)
  assert.ok(x.board.pins.some(p=>p.id===4))
  assert.equal(x.passIds,undefined)
  assert.equal(x.start,.4)
  const stretch=fill('H',(p,t)=>{p[7]+=p[7]>34 ? t*2 : -t*2})
  assert.match(r(stretch,ed,2).caution,/사이|간격/)
  const reduce=fill('H',(p,t)=>{p[7]+=p[7]>34 ? -t*2 : t*2})
  assert.match(r(reduce,ed,2).good,/좁|가까/)
  const move=fill('A',(p,t)=>{p[7]+=t*2.6})
  const active=r(move,ed,2)
  assert.equal(active.side,'A')
  assert.match(active.next,/5명/)
  assert.equal(active.board.moves.length,5)
  assert.ok(r(move,ed,2,'H').wait)
  const pan=fill('H',(p,t)=>{p[7]+=t*2.6},true)
  assert.ok(r(pan,ed,2).wait)
  const high=structuredClone(pan)
  high.frames.forEach(f=>f.overhead=true)
  const overhead=r(high,ed,2)
  assert.match(overhead.phase,/동반 이동/)
  assert.match(overhead.mapLabel,/원경/)
  assert.ok(overhead.facts.some(text=>/공.*미확인|공.*보이지|공.*구분/.test(text)))
  assert.equal(overhead.approximate,true)
  const partial=structuredClone(high)
  partial.frames.find(f=>f.t>=1.5).overhead=false
  assert.ok(r(partial,ed,2).wait)
  const skip={...ed,skip:[[1.2,1.5]]}
  assert.ok(r(move,skip,2).wait)
})
