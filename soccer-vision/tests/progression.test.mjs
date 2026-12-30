import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { validate, empty, events, checkCoaching } from '../web/match.mjs'
import { coachingMoment, coachingSequences, tacticSequences } from '../web/tactics.mjs'
import {
  gameLens,
  routeInsight,
  laneOptions,
  matchLedger,
  segmentComparison,
  ledgerCSV,
  markDecision,
  setDirection,
  savedDirection,
  supportRun
} from '../web/progression.mjs'

const player = (id, x, y, role = 'player') => [
  id,
  id < 50 ? 'H' : 'A',
  role,
  x * 9,
  y * 9 - 16,
  x * 9 + 7,
  y * 9 + 4,
  x,
  y
]
function game() {
  const r = {
    fps: 10,
    settings: { start: 0, end: 5, home: 'H', away: 'A', skip: [] },
    frames: [],
    projection: { method: 'tripod' },
    events: [
      {
        type: 'pass',
        source: 'motion',
        side: 'H',
        id: 'v0',
        scene: 1,
        track: 1,
        other: 2,
        from: 1,
        t: 2.5,
        known: 2.6
      },
      {
        type: 'pass',
        source: 'motion',
        side: 'H',
        id: 'v1',
        scene: 1,
        track: 2,
        other: 3,
        from: 3,
        t: 4,
        known: 4.1
      }
    ]
  }
  for (let i = 0; i <= 50; i++) {
    const t = i / 10
    const first = Math.max(0, Math.min(1, (t - 1) / 1.5))
    const next = Math.max(0, Math.min(1, t - 3))
    const x = 28 + 28 * first + 18 * next,
      y = 34 + next * 6
    const owner = i <= 10 ? 1 : i >= 25 && i <= 30 ? 2 : i >= 40 ? 3 : null
    const own = [
      player(1, 28, 34),
      player(2, 56, 34),
      player(3, 64 + Math.min(4, t) * 2.5, 40),
      player(4, 38, 48),
      player(5, 35, 14),
      player(6, 17, 24),
      player(7, 23, 47),
      player(8, 52, 64)
    ]
    const rivals = [
      player(51, 41, 24),
      player(52, 43, 40),
      player(53, 42, 53),
      player(54, 67, 28),
      player(55, 68, 47),
      player(56, 15, 14),
      player(57, 15, 48),
      player(58, 79, 19)
    ]
    r.frames.push({
      scene: 1,
      period: '전반',
      map: true,
      state: 'play',
      owner,
      p: [...own, ...rivals],
      t,
      b: [x * 9, y * 9, 0.7, 'expert', x, y]
    })
  }
  return r
}
function inspect(r, t, team = 'H', dir = 1, ed = empty()) {
  const cards = coachingSequences(r, ed, t)
  const ctx = coachingMoment(r, ed, t, team, cards)
  return gameLens(ctx, cards, dir)
}
const demo = () => validate(JSON.parse(readFileSync(new URL('../web/demo.json', import.meta.url))))
const mirror = (r) => {
  for (const f of r.frames) {
    f.b[4] = 105 - f.b[4]
    for (const p of f.p) p[7] = 105 - p[7]
  }
  return r
}

test('전개 분석은 패스 판독 시각이 지나야 수비열·전진 거리를 제시한다', () => {
  const r = game()
  assert.equal(inspect(r, 2.59).latest, null)
  const now = inspect(r, 2.6)
  const q = now.latest
  assert.equal(q.progress, 28)
  assert.equal(q.direction, 1)
  assert.equal(q.enteredThird, false)
  assert.equal(q.supported, true)
  assert.deepEqual(q.bypassed, [51, 52, 53])
  assert.equal(q.breaks.length, 1)
  assert.equal(q.breaks[0].type, 'through')
  assert.ok(q.breaks[0].at > 1 && q.breaks[0].at < 2.5)
  assert.deepEqual(q.breaks[0].members, [51, 52, 53])
  assert.equal(q.samples, 16)
  assert.equal(q.observed, 16)
  assert.equal(inspect(r, 2.6, 'A', -1).latest, null)
  const flipped = inspect(mirror(game()), 2.6, 'H', -1).latest
  assert.equal(flipped.progress, 28)
  assert.deepEqual(flipped.bypassed, q.bypassed)
  assert.equal(flipped.breaks[0].type, 'through')
  const unknown = inspect(r, 2.6, 'H', 0).latest
  assert.equal(unknown.progress, null)
  assert.equal(unknown.bypassed, null)
  assert.equal(unknown.breaks, null)
  assert.equal(unknown.enteredThird, null)
  assert.equal(unknown.length, q.length)
})

test('스치거나 시야가 잘린 수비열은 돌파 횟수로 바꾸지 않는다', () => {
  const partial = game()
  for (const f of partial.frames) f.p = f.p.filter((q) => q[0] < 55)
  let leg = inspect(partial, 2.6).latest
  assert.equal(leg.bypassed, null)
  assert.equal(leg.breaks, null)
  assert.equal(leg.progress, 28)
  const jumped = game()
  for (const f of jumped.frames) if (f.t === 1.7) for (const p of f.p) if (p[0] >= 51 && p[0] <= 53) p[7] += 16
  leg = inspect(jumped, 2.6).latest
  assert.equal(leg.breaks, null)
  const moved = game()
  for (const f of moved.frames) for (const p of f.p) if (p[0] >= 51 && p[0] <= 53) p[8] -= 22
  leg = inspect(moved, 2.6).latest
  assert.equal(
    leg.breaks.some((b) => b.type === 'through'),
    false
  )
})

test('가림·추정 궤적·직접 제외·광고를 지나간 공은 전진 거리 집계에서 제외한다', () => {
  for (const kind of ['missing', 'air', 'flow', 'manual', 'ad', 'skip', 'jump']) {
    const r = game(),
      ed = empty()
    for (const f of r.frames)
      if (f.t > 1.3 && f.t < 2.2) {
        if (kind === 'missing') f.b = []
        if (['air', 'flow'].includes(kind)) f.b[3] = kind
        if (kind === 'ad') f.state = 'ad'
        if (kind === 'jump') f.b[4] += 32
      }
    if (kind === 'manual') ed.balls = { 1.5: [12, 10] }
    if (kind === 'skip') ed.skip = [[1.32, 1.33]]
    const now = inspect(r, 2.6, 'H', 1, ed)
    assert.ok(!now.latest || !now.latest.supported, kind)
    const list = matchLedger(r, ed, 'H', () => 1)(2.6)
    assert.equal(list.filter((q) => q.supported).length, 0, kind)
  }
})

test('3인 연계는 다른 세 번째 선수의 실제 침투와 시간·방향을 구분한다', () => {
  const r = game()
  const now = inspect(r, 4.1)
  assert.equal(now.latest.enteredThird, true)
  assert.deepEqual(now.thirdMan.ids, [1, 2, 3])
  assert.ok(now.thirdMan.advance >= 7)
  assert.equal(inspect(r, 4.05).thirdMan, null)
  assert.equal(inspect(r, 4.1, 'H', 0).thirdMan, null)
  const staticRun = game()
  for (const row of staticRun.frames) row.p.find((q) => q[0] === 3)[7] = 74
  assert.equal(inspect(staticRun, 4.1).thirdMan, null)
  const ed = empty()
  ed.skip = [[2.75, 2.76]]
  assert.equal(inspect(r, 4.1, 'H', 1, ed).thirdMan, null)
  const demoNow = inspect(demo(), 19.8, 'A', 1)
  assert.equal(demoNow.thirdMan, null)
  assert.ok(demoNow.latest?.supported)
})

test('다른 패스 길은 당시에 관측된 선수로만 비교하고 수비가 가까운 경로와 자료 부족을 표시한다', () => {
  const r = game()
  for (const f of r.frames) {
    const blocker = f.p.find((q) => q[0] === 56)
    blocker[7] = 35
    blocker[8] = 34.55
  }
  const now = inspect(r, 1)
  const a = now.options.find((q) => q.to === 2)
  assert.equal(a.blocker.id, 56)
  assert.equal(a.status, 'blocked')
  assert.equal(now.options[0].status, 'space')
  assert.equal(
    now.options.some((p) => p.from === p.to),
    false
  )
  const before = structuredClone(now.options)
  for (const f of r.frames) if (f.t > 1) f.p = f.p.filter((p) => p[0] !== 5)
  assert.deepEqual(inspect(r, 1).options, before)
  assert.ok(inspect(r, 2.6).latest.options.some((p) => p.to === 5))
  const partial = game()
  for (const f of partial.frames) f.p = f.p.filter((p) => p[0] < 53)
  assert.ok(!inspect(partial, 1).options.some((p) => p.status === 'space'))
  assert.deepEqual(inspect(r, 1.7).options, [])
})

test('직선상의 수비 간격이 넓어도 다가오는 수비수와 수신 지점의 압박을 구별한다', () => {
  const r = game()
  for (const f of r.frames) {
    f.p.find((q) => q[0] === 51)[8] = 25 + Math.min(f.t, 1) * 5
    f.p.find((q) => q[0] === 53)[7] = 37.8
    f.p.find((q) => q[0] === 53)[8] = 49.6
  }
  const m = inspect(r, 1)
  const moving = m.options.find((q) => q.to === 2)
  assert.equal(moving.status, 'closing')
  assert.equal(moving.closer.id, 51)
  assert.equal(m.options.find((q) => q.to === 4).status, 'tight')
})

test('이전 구간과의 비교는 판독 시각을 기준으로 한 패스를 중복 집계하지 않는다', () => {
  const r = game(),
    ed = empty()
  const run = matchLedger(r, ed, 'H', () => 1)
  assert.equal(run(2.59).length, 0)
  const rows = run(4.1)
  assert.equal(rows.length, 2)
  assert.equal(run(4.1).length, 2)
  assert.equal(run(2.6).length, 1)
  const cmp = segmentComparison(rows, 0, 4.1, 1.5)
  assert.equal(cmp.now.count, 1)
  assert.equal(cmp.before.count, 1)
  assert.equal(cmp.before.progress, 28)
  assert.equal(cmp.now.progress, 18)
  assert.equal(cmp.now.entries, 1)
  assert.equal(cmp.now.thirdMan, 1)
  assert.deepEqual(cmp.now.players.map((p) => p.id).sort(), [2, 3])
  assert.ok(ledgerCSV(rows).includes('판독'))
  assert.equal(ledgerCSV(rows).trim().split(/\r?\n/).length, 3)
  const without = segmentComparison(matchLedger(r, ed, 'H')(), 0, 4.1, 1.5)
  assert.equal(without.now.progress, null)
  assert.equal(without.now.entries, null)
  assert.equal(without.now.lineBreaks, null)
})

test('판정 보류는 원본 경기 기록을 남기고 관련 전술·다음 패스 연결에서만 제외한다', () => {
  const r = game(),
    ed = empty()
  const run = () => matchLedger(r, ed, 'H', () => 1)(5)
  const row = run()[0]
  const before = events(r, ed)
  markDecision(ed, r.settings, row, 'hold', '가림 구간')
  assert.deepEqual(events(r, ed), before)
  assert.equal(run()[0].review, 'hold')
  assert.equal(run()[0].supported, false)
  assert.equal(run()[1].thirdMan, null)
  assert.equal(tacticSequences(r, ed, 5).flatMap((c) => c.flows).length, 1)
  markDecision(ed, r.settings, row, 'keep', '재생 확인')
  assert.equal(run()[0].review, 'keep')
  assert.equal(run()[0].supported, true)
  markDecision(ed, r.settings, row, 'auto')
  assert.equal(ed.tacticalReviews.length, 0)
  assert.throws(() => markDecision(ed, r.settings, row, 'keep', 'x'.repeat(241)))
  assert.throws(() => checkCoaching({ ...ed, tacticalReviews: [null] }, r.settings))
})

test('공격 방향은 현재 팀·카메라·전후반에 한정해 직접 저장하고 자동으로 돌릴 수 있다', () => {
  const r = game(),
    f = r.frames[10],
    ed = empty()
  setDirection(ed, r.settings, f, 'H', 1)
  assert.equal(savedDirection(ed, 'H', f), 1)
  assert.equal(savedDirection(ed, 'A', f), 0)
  assert.equal(savedDirection(ed, 'H', { ...f, period: '후반' }), 0)
  assert.equal(savedDirection(ed, 'H', { ...f, scene: 2 }), 0)
  assert.throws(() => setDirection(ed, r.settings, f, 'H', 5))
  assert.equal(savedDirection(ed, 'H', f), 1)
  setDirection(ed, r.settings, f, 'H', 0)
  assert.equal(savedDirection(ed, 'H', f), 0)
})

test('실제 패스의 수신자 이동과 제자리에 머문 경우의 수비 간격을 따로 계산한다', () => {
  const r = game()
  for (const f of r.frames) {
    const p = f.p.find((x) => x[0] === 55)
    p[7] = 70
    p[8] = 40
  }
  const early = inspect(r, 3)
  const original = early.options.find((q) => q.to === 3)
  assert.equal(original.progress, 15.5)
  assert.equal(early.latest.to, 2)
  const q = inspect(r, 4.1).latest
  assert.equal(q.progress, 18)
  const m = q.reception
  assert.equal(m.progress, 2.5)
  assert.equal(m.displacement, 2.5)
  assert.deepEqual(m.start, [71.5, 40])
  assert.deepEqual(m.end, [74, 40])
  assert.equal(m.pressure.initial.metres, 1.5)
  assert.equal(m.pressure.arrival.metres, 4)
  assert.equal(m.pressure.fixed.metres, 1.5)
  assert.equal(m.pressure.gain, 2.5)
  assert.equal(m.pressure.arrival.id, 55)
  assert.equal(inspect(mirror(r), 4.1, 'H', -1).latest.reception.progress, 2.5)
})

test('움직임은 연속 관측, 공간 비교는 수신자와 상대 양쪽의 근거가 있어야 제공한다', () => {
  const absent = game()
  absent.frames[35].p = absent.frames[35].p.filter((p) => p[0] !== 3)
  assert.equal(inspect(absent, 4.1).latest.reception, null)
  const jump = game()
  jump.frames[36].p.find((p) => p[0] === 3)[7] += 11
  assert.equal(inspect(jump, 4.1).latest.reception, null)
  const limited = game()
  for (const f of limited.frames) f.p = f.p.filter((p) => p[0] < 55)
  const q = inspect(limited, 4.1, 'H', 0).latest
  assert.equal(q.reception.progress, null)
  assert.equal(q.reception.pressure, null)
  assert.equal(q.reception.displacement, 2.5)
  const r = game()
  const pass = inspect(r, 4.1).latest
  const ed = empty()
  markDecision(ed, r.settings, pass, 'hold', '거리 검토 중')
  const ledger = matchLedger(r, ed, 'H', () => 1)()
  assert.equal(ledger.at(-1).reception, null)
})

test('패스 별 검토와 선수별 수신 집계는 시야가 충분한 움직임만 포함한다', () => {
  const rows = matchLedger(game(), empty(), 'H', () => 1)()
  const q = segmentComparison(rows, 0, 4.1).now
  const p = q.players.find((p) => p.id === 3)
  assert.equal(p.receivingSamples, 1)
  assert.equal(p.receivingDistance, 2.5)
  assert.equal(p.pressureSamples, 1)
  assert.match(ledgerCSV(rows), /수신자 변위/)
  assert.match(ledgerCSV(rows), /제자리 가정/)
})

test('수신자의 출발 위치가 가려져도 수신 순간의 관측을 구분하고 이동 지표에는 넣지 않는다', () => {
  const r = game()
  for (const f of r.frames.filter((q) => q.t >= 3 && q.t < 3.6)) f.p = f.p.filter((p) => p[0] !== 3)
  const marker = r.frames[40].p.find((q) => q[0] === 55)
  marker[7] = 70
  marker[8] = 40
  const ledger = matchLedger(r, empty(), 'H', () => 1)
  assert.equal(ledger(4).length, 1)
  const rows = ledger(4.1)
  const leg = rows.at(-1)
  assert.equal(leg.reception, null)
  assert.equal(leg.receipt.seen, 5)
  assert.equal(leg.receipt.atStart, false)
  assert.equal(leg.receipt.nearest.id, 55)
  assert.equal(leg.receipt.nearest.metres, 4)
  const [header, line] = ledgerCSV([leg])
    .trim()
    .split('\r\n')
    .map((s) => s.slice(1, -1).split('","'))
  const column = (field) => line[header.indexOf(field)]
  assert.equal(header.length, line.length)
  assert.equal(column('수신자 관측 표본'), '5')
  assert.equal(column('출발 때 수신자 관측'), '아니요')
  assert.equal(column('수신 때 받은 선수의 최근접 상대 ID'), '55')
  assert.equal(column('수신자 변위 m'), '')
  assert.equal(column('제자리 가정 간격 m'), '')
  assert.equal(segmentComparison(rows, 0, 4.1).now.players.find((p) => p.id === 3).receivingSamples, 0)
  const ed = empty()
  markDecision(ed, r.settings, leg, 'hold', '보류')
  assert.equal(matchLedger(r, ed, 'H')().at(-1).receipt, null)
  const f = r.frames[40]
  f.p = f.p.filter((p) => p[0] !== 55)
  assert.equal(inspect(r, 4.1).latest.receipt.nearest, null)
})

test('관전 해설 · 방향과 경로가 보일 때만 라인 돌파와 제3자 침투를 말한다', async () => {
  const {soccerReader}=await import('../web/commentary.mjs')
  const r=game(),ed=empty(), read=soccerReader()
  assert.doesNotMatch(JSON.stringify(read(r,ed,2.6)),/라인 돌파|제3자 침투|28\.0m 전진/)
  setDirection(ed,r.settings,r.frames[0],'H',1)
  const live=soccerReader()
  assert.doesNotMatch(JSON.stringify(live(r,ed,2.5)),/라인 돌파/)
  const pass=live(r,ed,2.6)
  assert.match(pass.phase,/라인 돌파/)
  assert.match(pass.good,/사이|가른|가로/)
  assert.ok(pass.facts.some(s=>s.includes('28.0m')&&s.includes('3명')))
  assert.doesNotMatch(JSON.stringify(live(r,ed,4)),/제3자 침투/)
  const third=live(r,ed,4.1)
  assert.match(third.phase,/제3자 침투/)
  assert.ok(third.board.moves?.length)
})

function series(flank = false) {
  const r = game()
  const copy = structuredClone(r)
  r.settings.end = 28
  for (const f of copy.frames.slice(1)) r.frames.push({...f,t:f.t+5})
  for (const e of copy.events) r.events.push({...e,id:e.id+'n',from:e.from+5,t:e.t+5,known:e.known+5})
  for (let i=101;i<=280;i++) r.frames.push({...structuredClone(r.frames[100]),t:i/10})
  if(flank) {
    for(const f of r.frames) {
      for(const p of f.p.slice(0,3)) p[8]-=27
      f.b[5]-=27
    }
  }
  return r
}

test('최근 공격은 마지막 패스를 확인한 다음에만 보이고 보류·제외·되감기·상대 관점에는 섞이지 않는다',async()=>{
  const {soccerReader}=await import('../web/commentary.mjs')
  const r=series(),ed=empty(),read=soccerReader()
  setDirection(ed,r.settings,r.frames[0],'H',1)
  assert.equal(read(r,ed,9.09999).flow,undefined)
  const current=read(r,ed,9.1)
  assert.match(current.flow.title,/전진/)
  assert.equal(current.flow.at,9.1)
  assert.deepEqual(current.flow.ids,['v0','v1','v0n','v1n'])
  assert.match(current.flow.caption,/4개 중 4개/)
  assert.ok(current.facts.some(f=>f.includes('패스')&&f.includes('4개')))
  assert.equal(read(r,ed,9.1,'A').flow,undefined)
  assert.deepEqual(read(r,ed,9.1,'H').flow,current.flow)
  assert.equal(read(r,ed,26).flow,undefined)
  assert.equal(read(r,ed,9).flow,undefined)
  const delayed=structuredClone(ed)
  delayed.hidden=['v0']
  assert.equal(read(r,delayed,9.1).flow,undefined)
  const checked=structuredClone(ed)
  markDecision(checked,r.settings,matchLedger(r,ed,'H')(10)[0],'hold','판독 중')
  assert.equal(read(r,checked,9.1).flow,undefined)
  for(const reason of ['off','repeat','scene','skip','half','gap','missing']){
    const s=structuredClone(r), edit=structuredClone(ed)
    const f=s.frames[50]
    if(reason==='scene') f.scene=4
    else if(reason==='skip') edit.skip=[[4.83,4.85]]
    else if(reason==='half') for (const row of s.frames.slice(50)) row.period='후반'
    else if(reason==='gap') s.frames.splice(49,4)
    else if(reason==='missing') s.frames[14].b=[0,0,0,'air']
    else f.state=reason
    assert.equal(read(s,edit,9.1).flow,undefined,reason)
  }
})

test('우리 팀 공격 방향으로 본 측면만 이름 붙인다. 한 방향으로 쏠리면 다음에 볼 곳도 준다',async()=>{
  const {soccerReader}=await import('../web/commentary.mjs')
  const r=series(true), read=soccerReader()
  assert.equal(read(r,empty(),9.1).flow,undefined)
  for(const [direction,side] of [[1,'왼쪽'],[-1,'오른쪽']]){
    const ed=empty()
    setDirection(ed,r.settings,r.frames[0],'H',direction)
    const c=read(r,ed,9.1)
    assert.ok(c.flow.title.includes(side))
    assert.match(c.flow.next,/반대편/)
    assert.match(c.flow.caption,/4개 중 4개/)
  }
})

test('공이 두 선수 사이를 돌아가거나 발 근처에서 오래 머문 구간은 직접 패스라고 칭찬하거나 누적하지 않는다',async()=>{
  const {soccerReader}=await import('../web/commentary.mjs')
  for(const why of ['detour','hold','release']) {
    const r=series(),ed=empty()
    setDirection(ed,r.settings,r.frames[0],'H',1)
    for(const f of r.frames.slice(10,26)) {
      const s=f.t-1
      if(why==='detour') f.b[5] += 8*Math.sin(s*Math.PI/1.5)
      if(why==='hold') f.b[4] = s<.7 ? 28+s*26.8/.7 : 54.8+(s-.7)*1.5
      if(why==='release') f.b[4] = s<.8 ? 28+s*1.5 : 29.2+(s-.8)*26.8/.7
    }
    const src=structuredClone(r)
    const read=soccerReader(), con=read(r,ed,2.6)
    assert.equal(con.inconclusive,true,why)
    assert.equal(con.good,undefined)
    assert.ok(!con.passIds?.length && !con.board.passes.length)
    assert.doesNotMatch(con.phase,/라인|돌파/)
    assert.match(con.next,/공/)
    assert.ok(con.facts.some(q=>q.includes(why==='detour'?'경로':'초')))
    const later=read(r,ed,4.1)
    assert.doesNotMatch(later.phase,/제3자/)
    assert.equal(read(r,ed,9.1).flow,undefined)
    const row=matchLedger(r,ed,'H')(10)[0]
    assert.equal(row.supported,true)
    const verified=structuredClone(ed)
    markDecision(verified,r.settings,row,'keep','다시 보고 확인')
    assert.match(read(r,verified,2.6).phase,/라인 돌파/)
    assert.ok(read(r,verified,9.1).flow)
    assert.deepEqual(r,src)
  }
})

function alongLine(reverse = false) {
  const r = game()
  r.events = []
  for(const f of r.frames){
    const x = 45 + (reverse ? -1:1) * (f.t - .8) * 4
    f.p = [player(1,x,34),player(2,38,34),player(3,55,34),player(4,71,42),
      player(51,32,17),player(52,37,18),player(53,45,18),player(54,57,17),player(55,64,18)]
    f.owner=1
    f.b=[x*9,34*9,.8,'expert',x,34]
  }
  return r
}
async function suggestion(r, dir=0) {
  const {spectatorOutlet}=await import('../web/progression.mjs')
  const {samples}=coachingMoment(r,empty(),.8,'H',[])
  const options=laneOptions(samples,'H',dir)
  return spectatorOutlet(samples,options,dir)
}

test('공을 몰고 가는 쪽에 여유가 있으면 더 가까운 뒤쪽 동료보다 먼저 짚는다',async()=>{
 const r=alongLine()
 const q=await suggestion(r)
 assert.equal(q.option.to,3)
 assert.ok(q.aligned)
 assert.equal((await suggestion(mirror(alongLine()))).option.to,3)
 assert.equal((await suggestion(alongLine(true))).option.to,2)
 for(const f of r.frames) if(f.t>.8)f.p=[]
 assert.deepEqual(await suggestion(r),q)
})

test('후보 판단은 상대가 길목을 막거나 일시적으로 공이 스치면 추천을 거둔다',async()=>{
 const r=alongLine()
 for (const f of r.frames) f.p.push(player(56,50,34))
 assert.equal((await suggestion(r)).option.to,2)
 r.frames[7].b[4]=43
 assert.equal(await suggestion(r),undefined)
})

test('최종 수비 위치를 팀 전체에서 확인할 때만 수비 전원 뒤의 전방 후보를 제외한다',async()=>{
 const r=alongLine()
 for(const f of r.frames) {
    f.p=f.p.filter(p=>p[0]<51)
    for(let j=0;j<10;j++)f.p.push(player(51+j,50-j,14+j))
    f.p.push(player(61,80,34,'keeper'))
 }
 assert.equal((await suggestion(r,1)).option.to,2)
 for(const f of r.frames)f.p.pop()
 assert.equal((await suggestion(r,1)).option.to,3)
})

test('해설은 공을 몰던 방향과 같은 길을 고른 단서를 보여주고 점선에 그 동료를 표시한다',async()=>{
 const {soccerReader}=await import('../web/commentary.mjs')
 const r=alongLine()
 r.info={sampleWidth:1050,sampleHeight:680}
 const c=soccerReader()(r,empty(),.8,'H')
 assert.equal(c.board.pins.find(p=>p.kind==='option')?.id,3)
 assert.match(c.facts.join(' '),/이동 방향.*T3/)
 assert.match(c.next,/몰고|가는 쪽|이동 방향/)
 assert.deepEqual(c.board.option,[[45,34],[55,34]])
})


function spaceSeries(last=1.8) {
  const r=series(true)
  for(const f of r.frames) {
    const at=f.t%5
    const gap=f.t<5 ? 6 : last
    const x=64+Math.min(4,at)*2.5
    f.p.push(player(63,x+gap,13))
    f.p.push(player(64,61,7))
  }
  return r
}

test('같은 측면으로 건넨 패스마다 수신 당시 수비 간격을 보여 주고 달라진 마지막 상황을 짚는다',async()=>{
  const {soccerReader}=await import('../web/commentary.mjs')
  const r=spaceSeries(),ed=empty()
  setDirection(ed,r.settings,r.frames[0],'H',1)
  for(const f of r.frames)if(f.t>9)f.p=f.p.filter(p=>p[0]!==63)
  const read=soccerReader()
  assert.ok(!read(r,ed,9.09999).flow)
  const c=read(r,ed,9.1)
  const {samples,space}=c.flow
  assert.deepEqual(samples.map(s=>s.receipt?.at),[2.5,4,7.5,9])
  assert.deepEqual(samples.map(s=>s.receipt?.gap.toFixed(1)),['5.0','6.0','5.0','1.8'])
  assert.equal(samples.at(-1).receipt.marker,63)
  assert.equal(space.kind,'closed')
  assert.equal(space.room,3)
  assert.equal(space.near,1)
  assert.equal(space.covered,4)
  assert.match(space.short,/이번엔.*1\.8m/)
  assert.match(space.explanation,/받을 때.*4m.*3.*2.5m.*1/)
  assert.match(c.flow.next,/왼쪽.*이번엔.*1\.8m.*반대편/)
  assert.ok(!read(r,ed,9).flow)
  assert.ok(!read(r,ed,9.1,'A').flow)
})

test('수비 간격을 지어내지 않고 마지막 수신 또는 과거 관측의 공백을 남긴다',async()=>{
  const {soccerReader}=await import('../web/commentary.mjs')
  for(const skip of ['latest','middle','many','camera']){
    const r=spaceSeries(), ed=empty()
    setDirection(ed,r.settings,r.frames[0],'H',1)
    if(skip==='camera')delete r.projection
    if(skip==='latest')r.frames[90].kitDoubts=[63]
    if(skip==='middle'||skip==='many')r.frames[75].kitDoubts=[64]
    if(skip==='many')r.frames[40].kitDoubts=[63]
    const {flow}=soccerReader()(r,ed,9.1)
    assert.ok(flow)
    if(skip==='latest')assert.ok(!flow.samples.at(-1).receipt)
    if(skip==='middle'){
      assert.ok(!flow.samples[2].receipt)
      assert.equal(flow.space.covered,3)
      assert.notEqual(flow.space.kind,'closed')
      assert.doesNotMatch(flow.next,/앞선 두/)
    }else assert.ok(!flow.space,skip)
  }
})

test('여유 있는 연결이 반복돼도 수신 간격과 작전 성공을 구분한다',async()=>{
  const {soccerReader}=await import('../web/commentary.mjs')
  const r=spaceSeries(6.2), ed=empty()
  setDirection(ed,r.settings,r.frames[0],'H',1)
  const {flow}=soccerReader()(r,ed,9.1)
  assert.equal(flow.space.kind,'room')
  assert.equal(flow.space.room,4)
  assert.match(flow.space.short,/4m.*4회/)
  assert.doesNotMatch(flow.space.explanation+flow.next,/성공|점유율|완벽|정답/)
})

test('반대편에서 받은 두 순간은 실제 수신 위치를 쓰고 중간에 공을 놓치거나 빼앗긴 기록을 남긴다',async()=>{
  const {soccerReader}=await import('../web/commentary.mjs')
  for(const change of ['none','lost','rival','unknown','skip','doubt','cut','gap','reverse']) {
    const ed=empty(),r=spaceSeries()
    setDirection(ed,r.settings,r.frames[0],'H',change==='reverse'?-1:1)
    r.projection={method:'coordinates'}
    r.events.push({...r.events[1],id:'v5',track:3,other:8,from:15.4,t:17.2,known:17.3})
    for(const f of r.frames)if(f.t>=10) {
      const step=Math.max(0,Math.min(1,(f.t-15.4)/1.8))
      f.b[4]=74-22*step
      f.b[5]=13+51*step
      f.owner=f.t<=15.4?3:f.t>=17.2?8:null
    }
    const broken=r.frames[105]
    if(change==='lost')broken.b=[]
    if(change==='rival')broken.owner=63
    if(change==='unknown')broken.owner=900
    if(change==='doubt')broken.kitDoubts=[3]
    if(change==='skip')ed.skip=[[10.4,10.45]]
    if(change==='cut')broken.scene=2
    if(change==='gap')r.frames.splice(105,1)
    const read=soccerReader()
    assert.ok(!read(r,ed,9.099).flank)
    const before=read(r,ed,9.2).flank
    assert.equal(before.name,change==='reverse'?'오른쪽':'왼쪽')
    assert.equal(before.board.time,9)
    assert.equal(before.board.owner,3)
    assert.equal(before.board.pins[1].id,63)
    assert.equal(before.gap.toFixed(1),'1.8')
    assert.deepEqual(before.board.passes,[])
    assert.ok(!read(r,ed,17.2999).flank)
    const after=read(r,ed,17.3).flank
    if (change==='none'||change==='reverse') {
      assert.equal(after.name,change==='reverse'?'왼쪽':'오른쪽')
      assert.equal(after.board.time,17.2)
      assert.equal(after.board.owner,8)
      assert.equal(after.gap.toFixed(1),'14.9')
      assert.ok(after.since<=before.board.time)
    } else assert.ok(!after || after.since>before.board.time,change)
  }
})
