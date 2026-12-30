import test from 'node:test'
import assert from 'node:assert/strict'
import { person as p, frame as f, ball, record } from './court-helpers.mjs'
import { chronicle, inspectCourt } from '../web/court-analysis.mjs'
import { basketOptions, hoopShape } from '../web/court-hoops.mjs'

function players(x = 16, y = 4) {
  return [
    p('A1', x, y),
    p('A2', 21, 12),
    p('A3', 23, 2),
    p('A4', 24, 7),
    p('A5', 18, 9),
    p('B1', x + 0.9, y + 0.3),
    p('B2', 22, 2.6),
    p('B3', 19, 6),
    p('B4', 23, 8.2),
    p('B5', 26, 11)
  ]
}
function basic() {
  return record([
    f(0, players(), 'A1'),
    f(0.1, players(), 'A1'),
    f(0.2, players(), 'A1'),
    f(0.3, players(), null, ball(17, 6)),
    f(0.4, players(), null, ball(19, 9)),
    f(0.5, players(), 'A2'),
    f(0.6, players(), 'A2'),
    f(0.7, players(), 'A2')
  ])
}
const of = (d, k) => chronicle(d).events.filter((a) => a.kind === k)

test('a pass is first knowable on sustained reception and points back to its actual release', () => {
  const d = basic()
  const h = chronicle(d)
  const events = of(d, 'pass')
  assert.equal(events.length, 1)
  const e = events[0]
  assert.deepEqual([e.t, e.known, e.side, e.id, e.to], [0.2, 0.6, 'A', 'A1', 'A2'])
  assert.equal(inspectCourt(h, 0.5).events.length, 0)
  assert.deepEqual(
    inspectCourt(h, 0.6).events.map((r) => r.kind),
    ['pass']
  )
  assert.ok(e.evidence.length >= 2 && e.path.length >= 2 && e.advice)
  assert.ok(!events.some((a) => a.confirmed))
  assert.equal(inspectCourt(h, 0.7).players.find((q) => q.id === 'A1').sent, 1)
})

test('one noisy handoff and a break in coverage never produce a pass or a change of control', () => {
  const d = basic()
  d.frames[5] = f(0.5, players(), 'B5')
  assert.equal(of(d, 'change').length, 0)
  for (const edit of [
    (d) => {
      d.frames[4] = f(0.4, [], null, null, { status: 'cut' })
    },
    (d) => {
      d.edits.push({ type: 'ignore', t: 0.3, end: 0.45 })
    },
    (d) => {
      for (const row of d.frames.slice(4)) row.scene = 2
    },
    (d) => {
      for (const row of d.frames.slice(4)) row.t += 1
      d.duration += 1
    },
    (d) => {
      for (const row of d.frames) row.players.find((p) => p.id === 'A2').side = '?'
    }
  ]) {
    const candidate = basic()
    edit(candidate)
    assert.ok(!of(candidate, 'pass').length, edit.toString())
  }
})

test('rejected passes leave the evidence visible without changing player totals', () => {
  let d = basic()
  const first = of(d, 'pass')[0]
  d.edits.push({ type: 'verdict', key: first.key, value: 'reject' })
  const review = inspectCourt(chronicle(d), 0.7)
  assert.equal(review.events.length, 0)
  assert.equal(review.reviewed.find((e) => e.key === first.key).verdict, 'reject')
  assert.equal(review.players.find((p) => p.id === 'A1').sent, 0)
  d.edits.push({ type: 'verdict', key: first.key, value: 'keep' })
  assert.equal(of(d, 'pass')[0].verdict, 'keep')
})

test('defensive lane proximity is evaluated at release and low coverage suppresses recommendations', () => {
  const a = players()
  const options = basketOptions(a, 'A1', 1)
  assert.equal(options.length, 4)
  const cross = options.find((o) => o.id === 'A2')
  assert.ok(cross.lane < 2)
  assert.ok(options.some((o) => o.pressure < 1.5))
  assert.equal(basketOptions(a.slice(0, 6), 'A1', 1).length, 0)
  const shape = hoopShape(a, 'A', 1)
  assert.equal(shape.width, 10)
  assert.ok(shape.minSpace > 0 && shape.front === 5)
  assert.equal(hoopShape(a.slice(0, 2), 'A', 1).width, null)
})

function drive() {
  const rows = []
  for (let i = 0; i <= 10; i++) rows.push(f(i / 10, players(19 + i * 0.52, 6.8), 'A1'))
  rows.push(f(1.1, players(24.2, 6.8), null, ball(23, 8)), f(1.2, players(24.2, 6.8), null, ball(21, 10)))
  for (let i = 13; i <= 16; i++) {
    const group = players(24.1, 6.8)
    group[1] = p('A2', 19.6, 12)
    rows.push(f(i / 10, group, 'A2'))
  }
  return record(rows)
}

test('a measured drive and outlet qualify as kick-out only after both phases, with a known attack end', () => {
  const d = drive()
  const h = chronicle(d)
  for (const k of ['drive', 'pass', 'kickout']) assert.equal(h.events.filter((q) => q.kind === k).length, 1, k)
  const kick = h.events.find((a) => a.kind === 'kickout')
  assert.equal(kick.known, 1.4)
  assert.ok(!inspectCourt(h, 1.3).events.some((e) => e.kind === 'kickout'))
  d.config.attack = 0
  assert.equal(of(d, 'kickout').length, 0)
  assert.equal(of(d, 'drive').length, 0)
  assert.equal(of(d, 'pass').length, 1)
})

test('same-team give-and-go requires a return to a runner who actually cut toward the basket', () => {
  const d = basic()
  for (let i = 8; i <= 16; i++) {
    const a = players(16 + (i - 7) * 0.65, 4 + (i - 7) * 0.18)
    d.frames.push(
      f(i / 10, a, i < 11 ? 'A2' : i >= 14 ? 'A1' : null, i >= 11 && i < 14 ? ball(20, 12 - (i - 10) * 1.6) : null)
    )
  }
  d.duration = 1.7
  assert.equal(of(d, 'givego').length, 1)
  for (const row of d.frames) row.players[0] = p('A1', 16, 4)
  assert.equal(of(d, 'givego').length, 0)
})

function pick(direction = 1, still = false) {
  const frames = []
  for (let i = 0; i <= 21; i++) {
    const now = i / 10
    const slide = Math.min(1, Math.max(0, (now - 0.4) / 0.7))
    const partner = Math.max(0, now - 1.1) * 2.8
    const x = 17.75 + slide * 2.2
    const a = p('A1', x, 6 + slide * 2.4)
    const b = p('A2', 19 + direction * partner, 7.2)
    const d = p('B1', 18.2 + slide * 0.24, 6.45 + slide * 0.28)
    frames.push(f(now, [a, b, ...players().slice(2, 5), d, p('B2', 20.6, 8.1), p('B3', 23, 4)], 'A1'))
  }
  if (still) for (const frame of frames) frame.players[0] = p('A1', 17.75, 6)
  return record(frames)
}

test('pick-and-roll and pick-and-pop require a stationary partner, nearby defender, separation then partner movement', () => {
  const d = pick()
  assert.equal(of(d, 'screen').length, 1)
  assert.equal(of(d, 'roll').length, 1)
  assert.equal(of(d, 'pop').length, 0)
  const out = pick(-1)
  assert.equal(of(out, 'pop').length, 1)
  assert.equal(of(out, 'roll').length, 0)
  assert.equal(of(pick(1, true), 'screen').length, 0)
  for (const row of d.frames) row.players = row.players.filter((p) => p.id !== 'B1')
  assert.equal(of(d, 'screen').length, 0)
})

test('a rim approach following a shooting pose stays a shot candidate without adding a score', () => {
  const d = basic()
  d.frames = d.frames.slice(0, 3)
  for (const row of d.frames) row.players[0].action = 'shot'
  for (let i = 3; i < 10; i++) {
    const r = { u: 0.8, v: 0.3, w: 0.044, h: 0.02, q: 0.9 }
    const b = { ...ball(22, 7), u: 0.54 + (i - 3) * 0.05, v: 0.3, w: 0.009, h: 0.016 }
    d.frames.push(f(i / 10, players(), null, b, { rims: [r] }))
  }
  d.duration = 1
  assert.equal(of(d, 'shot').length, 1)
  assert.ok(!chronicle(d).events.some((q) => q.kind === 'score'))
  for (const frame of d.frames) delete frame.players[0].action
  assert.equal(of(d, 'shot').length, 0)
})

test('a brief pair of weak colour hits near a defender cannot change possession during a dribble', () => {
  const frames = []
  for (let i = 0; i < 10; i++) {
    const weak = i === 4 || i === 5
    const own = weak ? 'B2' : 'A1'
    const b = weak ? { ...ball(22, 2.7, 'motion'), q: 0.17 } : null
    const a = f(i / 10, players(), own, b)
    if (weak) a.contact = { id: own, evidence: 'torso', q: 0.47 }
    frames.push(a)
  }
  assert.equal(of(record(frames), 'change').length, 0)
})

test('a kick-out shares the pass decision and separately measures closing pressure at reception', async () => {
  const d = drive()
  for (const sample of d.frames) {
    const progress = Math.max(0, Math.min(1, (sample.t - 1) / 0.3))
    sample.players[1] = p('A2', 21 - 1.4 * progress, 12)
    sample.players[9] = p('B5', 17.8 + 1.3 * progress, 12)
  }
  const h = chronicle(d)
  const pass = h.events.find((a) => a.kind === 'pass')
  const kick = h.events.find((a) => a.kind === 'kickout')
  const { viewAt } = await import('../web/court-render.mjs')
  assert.equal(kick.t, 0)
  const comparison = viewAt(h, kick.known, { event: kick, compare: true })
  assert.equal(comparison.frame.t, pass.t)
  assert.equal(comparison.frame.control, pass.id)
  assert.deepEqual(kick.pass, pass.pass)
  const v = kick.pass
  assert.deepEqual([v.release, v.received, v.from, v.to], [1, 1.3, 'A1', 'A2'])
  assert.ok(v.initialSpace > 3)
  assert.ok(Math.abs(v.moved - 1.4) < 1e-6)
  assert.ok(Math.abs(v.arrivalSpace - 0.5) < 1e-6)
  assert.ok(v.closing > 2.5)
  assert.equal(v.finalMark, 'B5')
  const report = inspectCourt(h)
  const who = report.players.find((a) => a.id === 'A2')
  assert.equal(who.pressured, 1)
  const space = report.plan.rows.find((x) => x.key === 'open')
  assert.deepEqual([space.ok, space.total, space.firstMiss], [0, 1, 1.3])
  const { eventCsv } = await import('../web/court-analysis.mjs')
  assert.match(eventCsv(report), /수신 간격/)
})

test('losing sight of the defense in flight leaves reception pressure unknown', () => {
  const d = basic()
  for (const row of d.frames.filter((f) => f.t >= 0.5)) row.players = row.players.slice(0, 7)
  const report = inspectCourt(chronicle(d))
  const e = report.events.find((a) => a.kind === 'pass')
  assert.equal(e.pass.arrivalSpace, null)
  assert.equal(e.pass.closing, null)
  assert.equal(report.players.find((a) => a.id === 'A2').pressureChecks, 0)
  const open = report.plan.rows.find((r) => r.key === 'open')
  assert.deepEqual([open.ok, open.total, open.skip], [0, 0, 1])
})

test('a give and go keeps the initial player but compares the return passer and actual finisher', async () => {
  const { courtDemo } = await import('../web/court-demos.mjs')
  const h = chronicle(courtDemo('basketball'))
  const give = h.events.find((e) => e.kind === 'givego')
  const q = give.pass
  assert.equal(q.from, give.to)
  assert.equal(q.to, give.id)
  assert.ok(q.release > give.t)
  assert.equal(h.frames.find((a) => a.t === q.release).control, q.from)
})

test('낮은 외관 점수만 반복되는 다른 선수는 드리블 중 소유나 원투패스에 넣지 않는다', () => {
  for (const id of ['B2', 'A2']) {
    const data = record(
      Array.from({ length: 13 }, (_, i) => {
        const weak = i >= 4 && i <= 7
        const a = f(i * 0.12, players(), weak ? id : 'A1')
        if (weak) {
          a.contact = { id, evidence: 'torso', q: 0.53 }
          a.ball = { ...a.ball, source: 'appearance', q: [0.24, 0.28, 0.27, 0.29][i - 4] }
        }
        return a
      })
    )
    const h = chronicle(data)
    assert.equal(h.frames.filter((f) => f.control === id).length, 0)
    assert.deepEqual(
      h.events.map((e) => e.kind),
      []
    )
  }
})
test('첫 수신은 손목, 신뢰도 높은 공 또는 명시적 보정으로 뒷받침된 시점이다', () => {
  const data = basic()
  for (const f of data.frames.slice(5)) {
    f.ball = { ...f.ball, source: 'appearance', q: f.t === 0.5 ? 0.28 : 0.56 }
    f.contact = { id: 'A2', evidence: 'torso', q: 0.61 }
  }
  const h = chronicle(data)
  const q = h.events.find((e) => e.kind === 'pass')
  assert.equal(q.received, 0.6)
  assert.equal(q.known, 0.7)
  data.frames[5].contact.evidence = 'wrist'
  assert.equal(of(data, 'pass')[0].received, 0.5)
  data.frames[5].contact.evidence = 'manual'
  assert.equal(of(data, 'pass')[0].known, 0.5)
})

function imageBall(u, q = 0.57) {
  return { u, v: 0.5, w: 0.01, h: 0.018, x: null, y: null, source: 'appearance', q }
}
test('직전 공 이동과 같은 선수의 몸통 근거가 이어지면 약한 마지막 드리블도 잡는다', () => {
  const frames = []
  for (let i = 0; i < 10; i++) {
    const id = i < 2 || i === 5 ? 'A1' : i > 7 ? 'A2' : null
    const b = i === 4 ? null : imageBall(0.3 + i * 0.013, i === 5 ? 0.29 : 0.56)
    const row = f(i / 10, players(), id, b, { ball: b })
    if (id) row.contact = { id, evidence: 'torso', q: 0.59 }
    frames.push(row)
  }
  const d = record(frames)
  assert.equal(of(d, 'pass')[0].t, 0.5)
  d.frames[5].ball.u = 0.85
  assert.equal(chronicle(d).frames[5].control, undefined)
})
test('공이 화면 반대편으로 튀거나 오래 사라지면 확신이 높아도 다음 소유로 연결하지 않는다', () => {
  for (const kind of ['jump', 'gap']) {
    const frames = Array.from({ length: 16 }, (_, i) => {
      const id = i <= 2 ? 'A1' : i >= 13 ? 'A2' : null
      const b =
        kind === 'gap' && i >= 6 && i <= 11
          ? null
          : imageBall(0.15 + (kind === 'jump' && i >= 13 ? 0.58 : 0.024 * i))
      return f(i / 10, players(), id, b, { ball: b })
    })
    assert.equal(of(record(frames), 'pass').length, 0, kind)
  }
})

test('상대의 오래된 소유 뒤에 연속 두 번과 같은 드리블을 보면 새 제어만 인정한다', () => {
  const rows = []
  for (let i = 0; i < 23; i++) {
    const t = i / 10
    const id = i <= 2 ? 'B1' : [16, 17, 21].includes(i) ? 'A1' : null
    const b = (i < 15 && i > 2) || i === 20 ? null : imageBall(0.2 + i * 0.004, i === 21 ? 0.295 : 0.57)
    const item = f(t, players(), id, b, { ball: b })
    if (id) item.contact = { id, evidence: 'torso', q: 0.6 }
    rows.push(item)
  }
  const d = record(rows)
  const h = chronicle(d)
  assert.equal(h.frames[21].control, 'A1')
  assert.ok(!h.events.some((e) => e.kind === 'change'))
  d.frames[19].ball.u = 0.86
  assert.equal(chronicle(d).frames[21].control, undefined)
})

test('화면에 함께 나타난 적 없는 새 추적 번호로 갈아탄 드리블을 패스로 집계하지 않는다', () => {
  const d = basic()
  for (const row of d.frames) row.players = row.players.filter((p) => p.id !== (row.t < 0.4 ? 'A2' : 'A1'))
  assert.equal(of(d, 'pass').length, 0)
  d.frames[5].contact.evidence = 'manual'
  d.frames[2].contact.evidence = 'manual'
  assert.equal(of(d, 'pass').length, 1)
})

function hiddenTransfer() {
  return record(
    Array.from({ length: 16 }, (_, i) => {
      const id = i <= 3 ? 'A1' : i >= 13 ? 'A2' : null
      const b = i >= 4 && i <= 9 ? null : imageBall(0.14 + 0.015 * i)
      return f(i / 10, players(), id, b, { ball: b })
    })
  )
}
test('a partly occluded handoff can be reviewed without inventing a completion, release time or route', () => {
  const d = hiddenTransfer()
  const h = chronicle(d)
  assert.equal(inspectCourt(h, 1.3).reviewed.length, 0)
  const q = inspectCourt(h, 1.4)
  assert.equal(q.events.length, 0)
  const [held] = q.reviewed
  assert.equal(held.kind, 'gap')
  assert.equal(held.id, 'A1')
  assert.equal(held.to, 'A2')
  assert.equal(held.gap.before, 0.3)
  assert.equal(held.gap.after, 1)
  assert.equal(held.known, 1.4)
  assert.equal(held.pass, undefined)
  assert.equal(q.players.find((x) => x.id === 'A1').sent, 0)
  d.edits.push({ type: 'verdict', key: held.key, value: 'keep' })
  const accepted = inspectCourt(chronicle(d), 1.4, { confirmed: true })
  assert.equal(accepted.events.length, 1)
  assert.equal(accepted.events[0].kind, 'pass')
  assert.equal(accepted.events[0].manual, true)
  assert.equal(accepted.events[0].pass, undefined)
  assert.equal(accepted.players.find((x) => x.id === 'A1').sent, 1)
  assert.equal(accepted.plan.rows[2].total, 0)
  assert.equal(accepted.plan.rows[2].skip, 1)
  assert.equal(of(d, 'kickout').length, 0)
  d.edits.push({ type: 'verdict', key: held.key, value: 'reject' })
  assert.equal(inspectCourt(chronicle(d)).events.length, 0)
  d.frames[8].scene = 2
  assert.equal(inspectCourt(chronicle(d)).reviewed.length, 0)
})

test('screen jumps and unconfirmed ID changes are not proposed as missing passes, even with a one-sided edit', () => {
  for (const edit of [
    (d) => {
      d.frames[10].ball.u = 0.96
      d.frames[11].ball.u = 0.22
    },
    (d) => {
      d.frames.forEach((r) => (r.players = r.players.filter((q) => q.id !== (r.t < 1 ? 'A2' : 'A1'))))
    },
    (d) => {
      d.frames[10].contact = { id: 'B2', evidence: 'action', q: 0.95 }
    },
    (d) => {
      for (const f of d.frames) if (f.contact?.id === 'A2') f.contact.id = 'B2'
    }
  ]) {
    const d = hiddenTransfer()
    edit(d)
    d.edits.push({ type: 'control', t: 0.3, id: 'A1' })
    assert.equal(of(d, 'gap').length, 0)
    assert.equal(of(d, 'pass').length, 0)
    assert.equal(of(d, 'change').length, 0)
  }
})

import { courtWatch } from '../web/court-watch.mjs'
import { commentaryClock } from '../web/watch.mjs'

function movingReceiver(reverse = false) {
  const d = drive()
  for (const row of d.frames) {
    const x = Math.max(0, Math.min(1, (row.t - 1) / .3))
    const mix = reverse ? 1 - x : x
    row.players[1] = p('A2', 21 - 1.4 * mix, 12)
    row.players[9] = p('B5', 17.8 + 1.3 * mix, 12)
    if (row.t >= 1.3) row.ball = ball(row.players[1].x, 12)
  }
  return d
}

test('농구 킥아웃은 출발과 수신 때의 수비 간격을 비교해 양팀 관점으로 풀어낸다', () => {
  const h = chronicle(movingReceiver())
  const a = courtWatch(h, 1.4)
  assert.equal(courtWatch(h, 1.39).receiving, undefined)
  assert.equal(a.receiving, 'closed')
  assert.equal(a.phase, '킥아웃')
  assert.ok(!a.good)
  assert.match(a.caution, /받을 때/)
  assert.ok(a.facts.some(v => /3.2m → 0.5m/.test(v)))
  assert.ok(a.facts.some(v => /1.4m/.test(v)))
  assert.doesNotMatch(a.facts.join(' '), /수비가 2.7m/)
  assert.equal(a.board.passes.length, 1)
  const b = courtWatch(h, 1.4, 'B')
  assert.equal(b.phase, '킥아웃 대응')
  assert.equal(b.receiving, 'closed')
  assert.match(b.good, /수비/)
  assert.equal(b.state, '수비')
  assert.equal(b.key, a.key)
  assert.ok(!b.caution)
  assert.equal(b.duel[0].side,'A')
  assert.equal(b.duel[1].side,'B')
  const open = chronicle(movingReceiver(true))
  const c = courtWatch(open, 1.4)
  assert.equal(c.receiving, 'freed')
  assert.ok(c.good && !c.caution)
  assert.ok(courtWatch(open, 1.4, 'B').caution)
})

test('공을 받는 동안 수비가 가려지거나 교체된 경우 벌어진 간격을 칭찬하지 않는다', () => {
  for (const partial of [true,false]) {
    const d = movingReceiver(true)
    for (const row of d.frames.filter(f => f.t >= 1.3)) {
      if(partial) row.players = row.players.slice(0,7)
      else row.players.splice(9,1)
    }
    const c = courtWatch(chronicle(d), 1.4)
    assert.equal(c.phase, '킥아웃')
    assert.equal(c.receiving, undefined)
    assert.ok(!c.good?.includes('기회'))
    assert.ok(!c.caution)
  }
})

test('소유권 전환을 새 공격 팀의 시점으로 보며, 직전 선수를 패스한 선수로 부르지 않는다', () => {
  const d = basic()
  for (let i = 5; i < 8; i++) d.frames[i] = f(i/10, players(), 'B5')
  const h = chronicle(d)
  const b = courtWatch(h, .7)
  assert.equal(b.side, 'B')
  assert.equal(b.state, '공격')
  assert.match(b.next,/첫 패스/)
  assert.doesNotMatch(JSON.stringify(b.board.pins),/보낸 선수|받은 선수/)
  const a = courtWatch(h, .7,'A')
  assert.equal(a.state,'수비')
  assert.match(a.next,/복귀|돌아|수비/)
  assert.ok(!a.good)
  assert.doesNotMatch(JSON.stringify(a),/스틸|리바운드/)
})

test('관중에게 실제로 짚어 준 농구 패스 후보만 공을 받은 뒤 다시 언급한다', () => {
  const d = basic()
  d.edits.push({type:'alias',id:'A2',name:'세준'})
  const h = chronicle(d)
  const suggestion = courtWatch(h,.1)
  assert.match(suggestion.next,/세준/)
  assert.equal(suggestion.board.players.find(p=>p.id==='A2').label,'세준')
  const see = commentaryClock()
  const prompt = see(suggestion)
  assert.equal(prompt.view.tone, 'next')
  for (const t of [.2,.3,.4,.5]) assert.ok(!see(courtWatch(h,t)).cue.reply)
  const received = courtWatch(h,.6)
  const c = see(received).cue
  assert.equal(c.reply.line,suggestion.next)
  assert.match(c.good,/세준/)
  assert.ok(c.facts.some(v=>v.includes('수신')))
  assert.ok(!commentaryClock()(received).cue.reply)
  const invisible = commentaryClock()
  invisible(suggestion,true,'all',false)
  assert.ok(!invisible(received).cue.reply)
  const late = commentaryClock()
  late({...suggestion,t:.3,at:.3})
  assert.ok(!late(received).cue.reply)
  const hidden = commentaryClock()
  hidden(suggestion)
  hidden({wait:'off',t:.3,scene:1})
  assert.ok(!hidden(received).cue.reply)
})

function swap(short = false, baseline = true) {
  const d = pick(0)
  for (const r of d.frames) {
    const early = r.t < .58, back = r.t >= 1.5 && short
    const step = Math.min(.95,Math.max(0,r.t-1.1)*4)
    r.players[0].y+=step
    r.ball.y+=step
    r.players[5] = p('B1',back ? 20 : 18.5,back ? 9 : 6.7)
    r.players[6] = p('B2',early && !baseline ? 24 : back ? 19 : 20.55,back ? 6.6 : 8.1+step)
  }
  return d
}

test('스위치를 말하려면 스크린 전후로 두 수비와 각 공격수의 관계가 함께 바뀐 상태가 이어져야 한다', () => {
  const h = chronicle(swap())
  const pick = h.events.find(e => e.kind === 'switch')
  assert.equal(pick.known,1.4)
  // The original detector retains its proposal and evidence time for manual review.
  assert.doesNotMatch(courtWatch(h,1.4).phase,/스위치/)
  const c = courtWatch(h,2.1)
  assert.match(c.phase,/스위치 가능성/)
  assert.ok(c.at > pick.known && c.at <= 2.1)
  assert.ok(c.facts.some(s => /바뀐 간격|교차 배치/.test(s)))
  assert.deepEqual(c.duel.map(d=>d.title),['스크린 전개','스위치 가능성'])
  assert.ok(c.board.pins.some(p=>p.id==='B2'))
  assert.equal(courtWatch(h,2.1,'B').state,'수비')
  assert.ok(courtWatch(h,2.1,'B').next)
  for(const sample of [swap(true),swap(false,false)]) {
    const other = chronicle(sample)
    assert.ok(other.events.some(e=>e.kind==='switch'))
    assert.doesNotMatch(courtWatch(other,2.1).phase,/스위치/)
  }
  const stopped = swap()
  stopped.frames[16].players.splice(6,1)
  assert.doesNotMatch(courtWatch(chronicle(stopped),2.1).phase,/스위치/)
  const partial = chronicle({ ...swap(),frames:swap().frames.slice(0,15) })
  assert.deepEqual(courtWatch(h,1.4),courtWatch(partial,1.4))
  const kept = swap(true)
  kept.edits.push({type:'verdict',key:pick.key,value:'keep'})
  const checked=courtWatch(chronicle(kept),1.4,'A',true)
  assert.equal(checked.phase,'수비 스위치')
  assert.equal(checked.source,'직접 확인')
})

test('머리 위 카메라의 근접만으로 한 선수를 두 번 지나가는 공을 소유로 판정하지 않는다',()=>{
  const d=basic()
  for(const shot of d.frames){
    shot.ball.source='overhead'
    if(shot.contact)shot.contact.evidence='proximity'
  }
  const h=chronicle(d)
  assert.ok(!h.frames[1].control)
  assert.equal(h.frames[2].control,'A1')
  assert.ok(!h.frames[6].control)
  assert.equal(h.frames[7].control,'A2')
  assert.equal(h.events.filter(e=>e.kind==='pass').length,1)
  d.frames[1].ball.q=.2
  assert.ok(!chronicle(d).frames[2].control)
})

test('같은 팀 선수가 겹칠 때 드리블 담당 번호가 바뀌어도 패스와 추가 패스를 만들지 않는다',()=>{
  function drive(gap){
    return record(Array.from({length:9},(_,i)=>{
      const x=5+.37*i
      const seen=[p('A1',x,5),p('A2',x+.25,5+(i<4 ? 2 : gap))]
      return f(i/10,seen,i<3?'A1':i>=5?'A2':null,
        {...ball(x,5,'hoop'),u:.25+i*.004,v:.45,w:.01,h:.017})
    }))
  }
  assert.equal(of(drive(.36),'pass').length,0)
  assert.equal(of(drive(1.95),'pass').length,1)
  const manual=drive(.36)
  for(const row of manual.frames)if(row.contact)row.contact.evidence='manual'
  assert.equal(of(manual,'pass').length,1)
})
