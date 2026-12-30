import test from 'node:test'
import assert from 'node:assert/strict'
import { soccerReader, soccerMotion } from '../web/commentary.mjs'
import { empty } from '../web/match.mjs'
import { comparisonArea } from '../../web/watch-map.mjs'
import { transitionDemo } from '../web/transition-demo.mjs'

const actor=(id,side,x,y,role='player')=>[id,side,role,x*10-6,y*10-24,x*10+6,y*10,x,y]
function match({wide=false,prior=[0,0],score=[1,0],mirror=false}={}){
  const r=transitionDemo()
  r.events=[
    {type:'score',source:'caption',score:prior,t:0,known:.3,id:'c1',side:'?'},
    {type:'shot',source:'motion',side:'H',t:2.2,known:2.5,id:'q',track:1,scene:1},
    {type:'goal',source:'caption',side:'H',score,t:8.4,known:9,id:'c2'}
  ]
  for(const f of r.frames) {
    const dx=Math.max(0,2.2-f.t)
    const x=mirror?105-(10+5*dx):10+5*dx
    const y=wide?48:36
    const gx=wide?4:6
    f.p=[
      actor(1,'H',x,y),
      actor(2,'A',mirror?105-gx:gx,wide?39:34,'keeper'),
      actor(3,'A',mirror?87:18,29),
      actor(4,'H',mirror?90:15,27)
    ]
    f.owner=f.t>2.3?null:1
    f.b=f.owner?[10*x,10*y,.52,'expert',x,y]:[]
    f.scene=1
  }
  return r
}
const read=(r,t=9,focus='')=>soccerReader()(r,empty(),t,focus)

test('점수 변화는 이전 자막과 득점 팀이 맞을 때만 해설하고 이름도 판독 시각까지 기다린다',()=>{
  const r=match()
  Object.assign(r.events[2],{player:'LEE',namedAt:9.6})
  const next=soccerReader(), ed=empty()
  const before=next(r,ed,8.999)
  assert.deepEqual(before.score,[0,0])
  assert.ok(!before.leadIn)
  assert.doesNotMatch(JSON.stringify(before),/선제골|LEE/)
  const q=next(r,ed,9)
  assert.match(q.good,/그린 선제골/)
  assert.ok(q.facts.some(x=>/0 : 0 → 1 : 0/.test(x)))
  assert.doesNotMatch(JSON.stringify(q),/LEE|이름 판독/)
  assert.match(next(r,ed,9.6).good,/LEE/)
  assert.match(read(match({prior:[0,1],score:[1,1]})).good,/동점골/)
  assert.match(read(match({prior:[0,1],score:[1,1]}),9,'A').next,/동점골/)
  assert.match(read(match({prior:[1,1],score:[2,1]})).good,/앞서/)
  assert.match(read(match({prior:[1,0],score:[2,0]})).good,/추가골/)
  assert.match(read(match({prior:[0,2],score:[1,2]})).good,/한 골/)
  r.events.shift()
  assert.doesNotMatch(read(r).good,/선제|동점|역전/)
  assert.doesNotMatch(read(match({score:[2,2]})).good,/선제|동점|역전/)
})

test('골이 확인되면 그 직전 골키퍼와의 간격이 줄어든 장면을 현재 영상과 분리한다',()=>{
  for (const mirror of [false,true]){
    const r=match({mirror})
    const c=read(r), lead=c.leadIn
    assert.ok(!c.board)
    assert.equal(c.at,9)
    assert.ok(lead)
    assert.ok(lead.t<=2.3 && lead.t>=2)
    assert.equal(lead.board.time,lead.t)
    assert.equal(lead.scene,c.scene)
    assert.equal(lead.side,'H')
    assert.equal(c.start,lead.start)
    assert.ok(lead.t-lead.start>=1.1)
    assert.match(c.good,/골키퍼/)
    assert.match(c.guide,/득점자/)
    assert.deepEqual(lead.board.pins.map(p=>p.id),[1,2])
    assert.ok(lead.approach?.t<lead.t-.65)
    assert.equal(lead.approach?.board.time,lead.approach.t)
    const area=comparisonArea(lead)
    assert.ok(area?.scale>=2)
    assert.ok(mirror?area.left+105/area.scale>=104.9:area.left<.01)
    assert.ok(area.top<30 && area.top+68/area.scale>38)
    assert.ok(c.facts.some(x=>/간격.*m.*→.*m/.test(x)))
    const history=soccerMotion(r,empty(),lead)
    assert.equal(history.at(-1).t,lead.t)
    assert.ok(history.length>=10)
    assert.ok(history.every(x=>x.t<=lead.t))
    assert.ok(!read(r,13).leadIn)
  }
})

test('골키퍼가 한쪽에 있고 반대편에도 동료가 관측되면 각도를 짚되 골의 경로와 선수를 지어내지 않는다',()=>{
  const r=match({wide:true,prior:[0,1],score:[1,1]})
  const c=read(r)
  assert.match(c.good,/동점골.*반대편/)
  assert.match(c.guide,/측면/)
  assert.doesNotMatch(c.good,/헤더|어시스트|크로스|T1|T4/)
  assert.ok(c.leadIn.board.pins.some(p=>p.id===4))
  const opp=read(r,9,'A')
  assert.ok(!opp.good)
  assert.match(opp.next,/반대편/)
  for(const q of r.frames)q.p.pop()
  assert.doesNotMatch(read(r).good,/반대편/)
})

test('화면 전환과 중간 소유권 변경, 공 미관측, 신뢰하기 어려운 추적이면 골 전 움직임을 연결하지 않는다',()=>{
  for(const change of [
    r=>{r.frames[33].state='off'},
    r=>{r.frames[33].scene=2},
    r=>{r.events.splice(2,0,{id:'tr',type:'turnover',source:'motion',t:3,known:3.4,side:'A',scene:1})},
    r=>{r.events[1].track=4},
    r=>{r.frames.forEach(f=>{f.owner=null;f.b=[]})},
    r=>{r.frames.forEach(f=>{f.p[1][2]='player'})},
    r=>{r.frames.forEach(f=>{if(f.t<2.2)f.p[0][1]='A'})},
    r=>{r.events[1].correctedBall=true}
  ]){
    const r=match()
    change(r)
    const q=read(r)
    assert.ok(!q.leadIn,String(change))
    assert.match(q.good,/선제골/)
    assert.doesNotMatch(q.good,/골키퍼/)
  }
})

test('후속 점수 자막이 바로 정정되면 예전 득점 멘트를 다시 꺼내지 않는다',()=>{
  const r=match()
  r.events.push({type:'score',source:'caption',score:[0,0],t:9.1,known:9.5,id:'res',side:'?'})
  const next=soccerReader(), ed=empty()
  const old=next(r,ed,9.4)
  assert.match(old.good,/선제골/)
  const fixed=next(r,ed,9.5)
  assert.deepEqual(fixed.score,[0,0])
  assert.doesNotMatch(fixed.key||'',/^goal\//)
  assert.ok(!fixed.leadIn)
  assert.notEqual(fixed.revision,old.revision)
  assert.equal(next(r,ed,13.5).revision,fixed.revision)
})

test('동료가 잠시 사라져 두 시점을 이을 수 없어도 골대와 양쪽 선수를 함께 확대한다',()=>{
  const r=match({wide:true})
  for (const f of r.frames) if(f.t<=2.0)f.p.pop()
  const lead=read(r).leadIn
  assert.ok(!lead.approach)
  const area=comparisonArea(lead)
  assert.ok(area && area.scale>1.5)
  assert.equal(area.left,0)
  assert.ok(area.top<=27 && area.top+68/area.scale>=48)
})

function combination() {
  const r = match()
  r.events.splice(
    1,
    0,
    {
      id: 'give',
      type: 'pass',
      track: 1,
      other: 4,
      side: 'H',
      from: 0.2,
      t: 0.7,
      known: 0.8,
      source: 'motion',
      scene: 1
    },
    {
      id: 'return',
      type: 'pass',
      track: 4,
      other: 1,
      side: 'H',
      from: 1,
      t: 1.5,
      known: 1.6,
      source: 'motion',
      scene: 1
    }
  )
  for (const f of r.frames) {
    if (f.t < 0.2 || f.t > 1.5) continue
    const a = f.t <= 0.7 ? [20, 36] : [13.5, 36],
      b = [15, 27]
    const v = Math.min(1, (f.t - 0.2) / 0.5, (1.5 - f.t) / 0.5)
    const [x, y] = a.map((n, i) => n + (b[i] - n) * v)
    f.owner = f.t === 0.2 || f.t === 1.5 ? 1 : f.t >= 0.7 && f.t <= 1 ? 4 : null
    f.b = [x * 10, y * 10, 0.8, 'expert', x, y]
  }
  return r
}

test('실시간 슈팅과 뒤늦은 득점 자막에서 같은 원투패스의 효과와 수비 과제를 설명한다', () => {
  const r = combination()
  const before = read(r, 2.4)
  assert.doesNotMatch(JSON.stringify(before.playStory || {}), /슈팅|골키퍼|득점/)
  const attempt = read(r, 2.6)
  assert.match(attempt.playStory?.steps?.join(' ') || '', /원투패스.*슈팅 후보/)
  assert.doesNotMatch(JSON.stringify(attempt.playStory), /골인|득점|선제골|성공했/)
  const result = read(r)
  assert.match(result.playStory?.steps?.join(' ') || '', /원투패스.*중앙.*슈팅 후보.*득점 확인/)
  assert.match(result.good, /선제골.*(원투패스|주고).*골키퍼/)
  assert.doesNotMatch(result.good, /어시스트|결승골|T[0-9]|유도했/)
  assert.ok(result.start <= 0.2)
  assert.ok(result.playStory.good && result.playStory.caution)
  const conceded = read(r, 9, 'A')
  assert.match(conceded.next, /주고|돌려|원투패스/)
  assert.ok(!conceded.good)
  assert.equal(conceded.playStory.side, 'A')
})

test('패스 연결이 끊기면 원투패스와 득점의 인과를 만들지 않는다', () => {
  for (const change of [
    (r) => {
      r.events[2].other = 3
    },
    (r) => {
      r.frames[6].scene++
    },
    (r) => {
      r.frames[12].state = 'gap'
    },
    (r) => {
      r.frames[14].b[3] = 'air'
    },
    (r) => {
      r.events[1].known = 4
    },
    (r) => {
      r.events[1].correctedBall = true
    },
    (r) => {
      r.events[1].transferIssue = '후보 보류'
    },
    (r) => {
      r.frames[17].owner = 3
      r.frames[18].owner = 3
    },
    (r) => {
      r.settings.skip = [[0.44, 0.46]]
    }
  ]) {
    const r = combination()
    change(r)
    const cue = read(r)
    assert.doesNotMatch(JSON.stringify(cue.playStory || {}), /원투패스|주고받은 뒤/, String(change))
    assert.match(cue.good, /선제골/)
  }
})

test('카메라 전환이나 추가 행동, 잘못된 슈팅 후보를 득점 원인으로 말하지 않는다', () => {
  for (const change of [
    (r) => {
      r.frames[44].period = 'second'
    },
    (r) => {
      r.frames[37].scene++
    },
    (r) => {
      r.events[3].correctedBall = true
    },
    (r) => {
      r.events[3].side = '?'
    },
    (r) => {
      r.events.splice(-1, 0, { type: 'save', source: 'motion', scene: 1, t: 3, side: 'A', id: 'sv' })
    },
    (r) => {
      r.events.splice(-1, 0, { ...r.events[3], t: 4, known: 4.5, id: 'other' })
    }
  ]) {
    const r = combination()
    change(r)
    const cue = read(r)
    assert.match(cue.good, /선제골/)
    assert.doesNotMatch(cue.good, /원투패스|중앙|골키퍼/, String(change))
    assert.doesNotMatch(JSON.stringify(cue.playStory || {}), /원투패스|중앙 진입|골키퍼/, String(change))
  }
})

test('보정된 골문 간격과 수비 과제는 확인된 범위에서만 보여 준다', () => {
  const r = match()
  r.projection.method = 'tripod'
  const c = read(r)
  assert.match(c.good, /골키퍼.*약 .*m.*m/)
  assert.match(c.playStory.opposition, /중앙/)
  r.projection.method = 'automatic'
  assert.doesNotMatch(read(r).good, /\dm/)
  const d = read(match({ wide: true }))
  assert.match(d.playStory.opposition, /반대편/)
})

test('공이 보이지 않아도 골키퍼와 공격수의 연속된 접근을 슈팅 전에 알아본다', () => {
  const r = match()
  r.events = []
  for (const f of r.frames) {
    f.owner = null
    f.b = []
  }
  const before = read(r, 1.5)
  assert.match(before.playStory?.title || '', /중앙 침투|골문 앞 침투/)
  assert.match(before.playStory.lead, /골문|골키퍼/)
  assert.doesNotMatch(JSON.stringify(before.playStory), /슛|슈팅|득점|공을 잡|드리블|성공했/)
  assert.equal(before.playStory.side, 'H')
  const other = read(r, 1.5, 'A')
  assert.equal(other.playStory.side, 'A')
  assert.match(other.playStory.caution, /수비|뒤|막/)
  for (const f of r.frames) f.p[1][2] = 'player'
  assert.doesNotMatch(read(r, 1.5).playStory?.title || '', /침투/)
})

test('팀이 바뀌는 추적과 한 번의 좌표 도약은 골문 침투로 읽지 않는다', () => {
  for (const mutate of [
    (f) => {
      if (f.t < 1.3) f.p[0][1] = 'A'
    },
    (f) => {
      if (f.t < 1.4) f.p[0][7] = 29
    },
    (f) => {
      if (f.t < 1.2) f.scene++
    },
    (f) => {
      if (f.t > 1) f.p[1][1] = 'H'
    }
  ]) {
    const r = match()
    r.events = []
    for (const f of r.frames) {
      f.owner = null
      f.b = []
      mutate(f)
    }
    assert.doesNotMatch(read(r, 1.5).playStory?.title || '', /침투/)
  }
})

test('골키퍼의 소속이 안 보이면 접근만 짚고 어느 팀의 공격인지 단정하지 않는다', () => {
  const r = match()
  r.events = []
  for (const f of r.frames) {
    f.owner = null
    f.b = []
    f.p[1][1] = '?'
  }
  const q = read(r, 1.5)
  assert.match(q.playStory.title, /골문 앞 접근/)
  assert.match(q.playStory.lead, /골키퍼.*가까|간격/)
  assert.equal(q.playStory.side, undefined)
  assert.doesNotMatch(q.playStory.lead, /침투|공격수|드리블|슈팅|득점/)
})

test('슈팅 뒤 다른 선수의 발밑으로 공이 넘어가면 득점 기록만 남긴다', () => {
  for (const owner of [2, 3, 4]) {
    const r = match()
    for (const f of r.frames)
      if (f.t >= 3 && f.t < 4) {
        const p = f.p.find((p) => p[0] === owner)
        f.b = [p[3] + 6, p[6], 0.8, 'expert', p[7], p[8]]
        f.owner = owner
      }
    const a = read(r, 2.6)
    assert.match(a.playStory?.steps?.join(' ') || '', /슈팅 후보/)
    const goal = read(r)
    assert.match(goal.good, /선제골/)
    assert.deepEqual(goal.playStory.steps, ['득점 확인'])
    assert.ok(!goal.leadIn)
    for (const f of r.frames)
      if (f.t >= 3.1 && f.t < 4) {
        f.owner = null
        f.b = []
      }
    assert.match(read(r).good, /골키퍼/)
  }
})

test('골키퍼나 공격수가 중간에 바뀌거나 좌표가 튀면 두 시점의 거리를 득점 이유로 사용하지 않는다', () => {
  for (const change of [
    (f) => {
      f.p[0][7] = 55
    },
    (f) => {
      f.p[1][7] = 50
    },
    (f) => {
      f.p[1][1] = 'H'
    },
    (f) => {
      f.kitDoubts = [1]
    }
  ]) {
    const r = match()
    change(r.frames[17])
    const c = read(r)
    assert.match(c.good, /선제골/)
    assert.ok(!c.leadIn)
    assert.doesNotMatch(c.good, /초 만에|골키퍼와의 간격/)
  }
})

test('한 번의 득점으로 설명되지 않는 점수 자막에는 직전 슈팅을 연결하지 않는다', () => {
  for (const score of [
    [2, 2],
    [0, 1],
    [0, 0],
    [2, 0]
  ]) {
    const r = match({ score })
    const c = read(r)
    assert.ok(!c.leadIn)
    assert.doesNotMatch(c.playStory?.steps?.join(' ') || '', /슈팅 후보|득점 확인/)
    assert.doesNotMatch(c.good || '', /선제골|골키퍼|득점!/)
  }
})

test('같은 위치의 골키퍼 한 장에서만 역할 표시가 빠져도 두 시점의 간격을 비교한다', () => {
  const r = match()
  for (const f of r.frames) f.p[1][1] = '?'
  r.frames[17].p[1][2] = 'player'
  assert.match(read(r).good, /골키퍼와의 간격/)
  r.frames[18].p[1][2] = 'player'
  assert.doesNotMatch(read(r).good, /골키퍼와의 간격/)
})

test('크로스일 수도 있는 슈팅 후보는 확실한 전개나 득점 이유로 바꾸지 않는다', () => {
  const r = match()
  for (const f of r.frames) {
    f.owner = null
    f.b = []
    f.p[1][2] = 'player'
  }
  const shot = read(r, 2.6)
  assert.equal(shot.playStory?.candidate, true)
  assert.deepEqual(shot.playStory.steps, ['슈팅 후보'])
  assert.match(shot.playStory.lead, /슈팅인지|문전/)
  assert.ok(!shot.playStory.attempt)
  assert.deepEqual(read(r).playStory.steps, ['득점 확인'])
})
