import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { soccerReader } from '../web/commentary.mjs'
import { empty } from '../web/match.mjs'
import { wingDemo,transitionDemo } from '../web/transition-demo.mjs'

const demo = JSON.parse(readFileSync(new URL('../web/demo.json',import.meta.url),'utf8'))
const view=(r,side='')=>{
  const read=soccerReader(),ed=empty()
  return t=>read(r,ed,t,side)
}

test('공 없는 선수의 오버래핑·언더래핑을 지나치기 전에 노출하지 않고 과거 판독과 구분한다',()=>{
  const v=view(wingDemo())
  assert.doesNotMatch(JSON.stringify(v(2.1)),/오버래핑/)
  const outside=v(2.2)
  assert.match(outside.phase,/오버래핑/)
  assert.match(outside.guide,/바깥/)
  assert.match(v(10.2).guide,/안쪽/)
  assert.match(outside.good,/바깥|옆|돌/)
  assert.ok(outside.facts.some(x=>x.includes('11.0m')))
  assert.match(v(10.2).phase,/언더래핑/)
  assert.doesNotMatch(JSON.stringify(v(2.1)),/언더래핑|오버래핑/)
})

test('수비 전환 · 도움 압박, 회수 공개 시각, 역습 허용을 구분한다',()=>{
  const v=view(transitionDemo(),'H')
  assert.doesNotMatch(JSON.stringify(v(2.6)),/동반 압박|회수 성공/)
  assert.match(v(2.9).phase,/압박/)
  assert.doesNotMatch(JSON.stringify(v(4.5)),/회수 성공|되찾았/)
  const recovery=v(4.7)
  assert.match(recovery.phase,/공 회수/)
  assert.match(recovery.good,/2\.4초/)
  const exposed=v(25.2)
  assert.match(exposed.phase,/수비 전환/)
  assert.match(exposed.caution,/역습|전진|나갔|내줬/)
  assert.ok(exposed.facts.some(f=>f.includes('19.0m')))
})

test('한 번 확인한 자막 점수는 확인 전으로 되감으면 지우고 나중 패스는 미리 알려주지 않는다',()=>{
  const v=view(demo)
  assert.equal(v(13.1).score, null)
  assert.deepEqual(v(13.2).score, [1,0])
  assert.equal(v(13.1).score, null)
  assert.doesNotMatch(JSON.stringify(v(19.5)),/원투패스/)
  const oneTwo=v(19.8)
  assert.match(oneTwo.phase,/원투패스/)
  assert.match(oneTwo.good,/주고|돌려/)
  assert.doesNotMatch(oneTwo.good,/\dm/)
  assert.match(oneTwo.source,/추정/)
  assert.match(oneTwo.mapLabel,/자동 투영/)
  assert.ok(oneTwo.facts.some(f=>f.includes('오차')))
  assert.ok(oneTwo.facts.some(f=>f.includes('1.3m')&&f.includes('4.1m')))
  assert.ok(oneTwo.board.option)
  assert.equal(oneTwo.board.passes.length,2)
})

test('사용자가 제외한 장면과 반복 화면에서 작전, 조언, 전술판이 남지 않는다',()=>{
  const edits=empty(), r=structuredClone(demo),read=soccerReader()
  edits.skip=[[19.6,19.9]]
  assert.equal(read(r,edits,19.8).wait,'직접 제외한 구간')
  const index=r.frames.findIndex(f=>f.t>=19.66)
  r.frames[index].state='repeat'
  const blocked=read(r,empty(),19.7)
  assert.equal(blocked.wait,'반복 화면')
  for (const key of ['phase','good','caution','next','board']) assert.equal(blocked[key],undefined)
})

test('득점자는 중계 자막이 확인된 뒤에만 소개하며 슈팅 후보와 등번호를 임의로 잇지 않는다',()=>{
  const r=structuredClone(demo), ed=empty(), read=soccerReader()
  for (const g of r.events.filter(e=>e.type==='goal')) {
    const early=read(r,ed,g.known-.01)
    assert.doesNotMatch(JSON.stringify(early),new RegExp(g.player))
    const cue=read(r,ed,g.known)
    assert.equal(cue.priority,3)
    assert.match(cue.phase,/득점/)
    assert.equal(cue.source,'중계 자막')
    assert.match(cue.good,new RegExp(g.player))
    assert.ok(cue.start < g.t)
    assert.ok(cue.facts.some(x=>x.includes('슈팅 후보')))
    assert.deepEqual(cue.score,g.score)
    const other=read(r,ed,g.known,'A')
    assert.ok(other.next)
    assert.ok(!other.good)
    assert.match(other.phase,/실점/)
  }
  const one = r.events.find(e=>e.type==='goal')
  const amended={...ed,hidden:[one.id]}
  assert.doesNotMatch(JSON.stringify(read(r,amended,one.known+.1)),/KELLY/)
})

test('축구 시각을 건너뛰어도 이미 지나간 작전을 지금 장면처럼 끌어오지 않는다',()=>{
  const r=structuredClone(demo)
  const v=view(r)
  assert.match(v(19.8).phase,/원투패스/)
  const later=v(40.5)
  assert.doesNotMatch(JSON.stringify(later),/원투패스|CHLOE KELLY/)
  const early=v(12.6)
  assert.ok(!early.score)
  assert.doesNotMatch(JSON.stringify(early),/CHLOE KELLY/)
})

test('주체를 못 가린 슈팅으로 넘어가도 예시 전 구간의 해설과 전술판은 계속 동작한다',()=>{
  const v=view(demo)
  for (const frame of demo.frames) {
    const c=v(frame.t)
    if(c.side) assert.match(c.side,/^[HA]$/)
    if(c.at!=null) assert.ok(c.at<=frame.t)
    if(c.point) assert.ok(c.point.every(x=>Number.isFinite(x)&&x>=0&&x<=1))
  }
  const shot=v(35.4)
  assert.doesNotMatch(shot.phase || '',/슈팅/)
  assert.ok(view(demo)(19.8).point)
})

test('득점 자막의 바로 앞 순간까지는 점수도 이름도 보이지 않으며 정시에는 바로 나온다',()=>{
  const goal=demo.events.find(e=>e.type==='goal'),v=view(demo)
  assert.equal(v(goal.known-.00001).score,null)
  assert.deepEqual(v(goal.known).score,goal.score)
  assert.match(v(goal.known).good,new RegExp(goal.player))
})

test('같은 중계 화면의 팀 구분 실패나 좌표 유실은 읽던 문장만 살리고 새 전술은 만들지 않는다',()=>{
  const r=structuredClone(demo)
  const i=r.frames.findIndex(f=>f.t>=19.8)
  const first=r.frames[i]
  const current=view(r)(first.t)
  assert.equal(current.phase,'원투패스')
  const field=first.p.find(p=>p[1]==='A'&&p[2]==='player')
  for (let j=0;j<12;j++)first.p.push([1000+j,...field.slice(1)])
  const overloaded=view(r)(first.t)
  assert.equal(overloaded.wait,'팀 구분 확인 중')
  assert.equal(overloaded.scene,current.scene)
  assert.equal(overloaded.soft,true)
  assert.ok(!overloaded.board && !overloaded.phase)
  first.map=false
  const uncalibrated=view(r)(first.t)
  assert.equal(uncalibrated.soft,true)
  assert.equal(uncalibrated.scene,current.scene)
  first.state='off'
  assert.ok(!view(r)(first.t).soft)
  first.state='play'
  const ed=empty()
  ed.skip=[[19.7,21]]
  assert.ok(!soccerReader()(r,ed,first.t).soft)
})

test('공격 전개를 근거로 한 해설은 그때 확인한 패스만 추적할 수 있다',()=>{
 const c=view(demo)(19.8)
 const known=demo.events.filter(e=>e.known<=c.at && e.type==='pass').map(e=>e.id)
 assert.equal(c.passIds.length,2)
 assert.ok(c.passIds.every(id=>known.includes(id)))
 assert.equal(view(demo)(19.31).passIds?.includes(c.passIds[1]),false)
})

test('저장된 원투패스도 두 구간 중 하나의 관측이 끊기면 단정하거나 선수를 지목하지 않는다',()=>{
 for (const [lo,hi] of [[17.52,18.78],[19.1,19.45]]) {
  const copy=structuredClone(demo)
  for (const f of copy.frames) if (f.t>lo && f.t<hi) { f.b=[]; f.owner=null }
  const c=view(copy)(19.8)
  assert.doesNotMatch(JSON.stringify(c),/원투패스|주고 뛰|받은 선수|보낸 선수|되돌릴 패스/)
  assert.ok(!c.passIds && !c.good && !c.caution && !c.answers)
  assert.deepEqual(c.board?.passes,[])
  assert.match(c.wait,/패스/)
 }
 const c=view(demo)(19.8)
 assert.match(c.phase,/원투패스/)
 assert.ok(c.facts.some(f=>f.includes('2개 구간')&&f.includes('13/13')))
})

test('수비 진영의 추월과 느려진 발걸음은 움직임만 보여주고 침투 전술로 칭찬하지 않는다',()=>{
 for (const slow of [true,false]) {
  const w=wingDemo()
  for(const f of w.frames) if(f.scene===1){
    if(slow) f.p[1][7]=51.8+3*f.t
    else { f.p[1][7]-=15; f.p[0][7]-=15; f.b[4]-=15 }
  }
  const c=view(w)(2.5)
  assert.equal(c.phase,'바깥쪽 추월')
  assert.equal(c.runner,undefined)
  assert.ok(!c.good && !c.caution && c.next)
  assert.ok(c.facts.some(f=>slow?f.includes('3.0m/s'):f.includes('하프라인')))
  assert.ok(!c.board.option)
  assert.deepEqual(c.board.pins.map(p=>p.id),[2,1])
  assert.equal(c.priority,0)
 }
 const fast=view(wingDemo())(2.2)
 assert.equal(fast.phase,'오버래핑')
 assert.ok(fast.facts.some(f=>f.includes('5.0m/s')))
 assert.equal(fast.runner.track,2)
})

test('자동 투영이면 숫자는 기본 모드의 추정 근거에만 두고, 보정 자료에는 관측 거리도 설명한다',()=>{
 const read=view(demo)
 for(const f of demo.frames) {
   const c=read(f.t)
   for(const s of [c.good,c.caution,c.next,...(c.answers || []).map(a=>a.line)])assert.doesNotMatch(s||'',/\d(?:\.\d)?m/)
 }
 const option=read(19)
 assert.match(option.next,/화면|줄 수|보세요/)
 const verified=structuredClone(demo)
 for(const f of verified.frames)f.calibrated=true
 const current=view(verified)(19.8)
 assert.match(current.good,/4\.1m/)
 assert.doesNotMatch(current.mapLabel||'',/자동 투영/)
 const missing=verified.frames.find(f=>f.t===18)
 delete missing.calibrated
 assert.doesNotMatch(view(verified)(19.8).good,/4\.1m/)
})

test('프레임 바로 앞에서도 관전 시각을 넘는 좌표를 쓰지 않고 동작 복기를 같은 시각에서 끊는다',async()=>{
 const {soccerMotion}=await import('../web/commentary.mjs')
 const ed=empty()
 for(const next of [12.5,13.1667,17.5,19,19.6667,20.8333]) {
   const stamp=demo.frames.find(f=>f.t>=next).t
   const t=stamp-.000001
   const clip={...demo,frames:demo.frames.filter(f=>f.t<t),events:demo.events.filter(e=>(e.known??e.t)<=t)}
   const current=soccerReader()(demo,ed,t)
   const streamed=soccerReader()(clip,ed,t)
   assert.equal(current.t,t)
   if(current.at!=null)assert.ok(current.at<=t)
   if(current.board)assert.ok(current.board.time<=t,'전술판 '+t)
   assert.equal(current.board?.time,streamed.board?.time)
   assert.equal(current.phase,streamed.phase)
   assert.deepEqual(current.score,streamed.score)
   if(!current.wait)assert.equal(soccerMotion(demo,ed,current).at(-1)?.t,soccerMotion(clip,ed,streamed).at(-1)?.t)
 }
})

test('맞대결은 같은 순간의 두 팀을 지목하고 공과 팀이 불명확하면 비워 둔다',()=>{
  const v=view(demo)
  const duo=v(19.8).duel
  assert.deepEqual(duo.map(row=>row.side),['A','H'])
  assert.match(duo[0].title,/원투패스/)
  assert.match(duo[1].why,/수비|가까운 상대/)
  const kick=JSON.parse(readFileSync(new URL('../web/kick.json',import.meta.url)))
  const wall=view(kick)(2.9).duel
  assert.match(wall[1].title,/수비벽/)
  assert.match(wall[1].why,/3명/)
  assert.deepEqual(view(kick,'H')(2.9).duel,wall)
  assert.equal(v(7).duel,undefined)
  assert.equal(v(2).duel,undefined)
  const press=view(transitionDemo())(2.9)
  assert.equal(press.duel[1].side,press.side)
  assert.match(press.duel[1].title,/압박/)
})

test('자동 투영이 가까워도 같은 시점 원화면에서 멀리 떨어진 상대를 밀착 수비로 평가하지 않는다',()=>{
  const shifted=structuredClone(demo)
  const touch=shifted.frames.find(f=>f.t===18.8333)
  const rival=touch.p.find(p=>p[0]===78)
  rival[3]-=320
  rival[5]-=320
  const normal=view(demo)(19)
  const suspect=view(shifted)(19)
  assert.match(normal.caution,/가까/)
  assert.equal(normal.watchFor.topic,'되돌릴 패스')
  assert.ok(!suspect.caution?.includes('가까'))
  assert.notEqual(suspect.watchFor?.topic,'되돌릴 패스')
  assert.match(suspect.phase,/패스/)
  assert.ok(suspect.facts.some(f=>/거리 판단/.test(f)))
  shifted.projection={method:'tripod'}
  assert.match(view(shifted)(19).caution,/마주/)
})

test('카운트다운을 재생 시각으로 업데이트하지 않고 같은 장면의 실제 중계 시계만 표시한다',()=>{
  const r=structuredClone(demo)
  for(const f of r.frames.filter(f=>18<=f.t && f.t<22.5))Object.assign(f,{clockAt:18,clock:'09:03',period:'후반'})
  const v=view(r)
  assert.equal(v(17.999999).clock,undefined)
  assert.equal(v(18).clock,'후반 09:03')
  assert.equal(v(19.7).clock,'후반 09:03')
  assert.equal(v(19.7).clockAt,18)
  assert.equal(v(22.3).clock,undefined)
  const ed={...empty(),skip:[[18.9,18.95]]}
  assert.equal(soccerReader()(r,ed,19).clock,undefined)
  const changed=structuredClone(r)
  changed.frames.find(f=>f.t===18).scene++
  assert.equal(view(changed)(19.7).clock,undefined)
  const wrong=structuredClone(r)
  wrong.frames.find(f=>f.t===18).clock='10:03'
  assert.equal(view(wrong)(19.7).clock,undefined)
})

test('공을 되찾은 시점에는 첫 패스를 지켜보고, 같은 회수 뒤 연결된 패스만 결과로 설명한다',()=>{
  const v=view(transitionDemo(),'A')
  const turn=v(20.2)
  assert.equal(turn.watchFor?.topic,'첫 패스')
  assert.equal(turn.watchFor.tone,'next')
  assert.ok(!turn.good)
  assert.match(turn.next,/첫 패스/)
  assert.ok(!v(22.799999).passIds)
  const outcome=v(22.8)
  const answer=outcome.answers.find(a=>a.key===turn.watchFor.key)
  assert.equal(answer.start,21.3)
  assert.equal(answer.tone,'good')
  assert.match(answer.line,/측면|바깥/)
  assert.ok(outcome.facts.some(s=>/첫 패스.*2\.6초/.test(s)))
  const other=v(11.3)
  assert.notEqual(other.watchFor?.key,turn.watchFor.key)
})

function shortCombination(out=[40,29]) {
  const r=transitionDemo()
  const first=[30,18],middle=[40,18]
  const points=[first,middle,out,[32,35],[20,42],[74,12],[70,36],[77,45],[74,34]]
  const move=(a,b,x)=>a.map((v,i)=>v+(b[i]-v)*Math.max(0,Math.min(1,x)))
  const pass=(id,from,t,track,other)=>({type:'pass',side:'H',scene:1,id,track,other,source:'motion',from,t,known:t+.2})
  r.events=[pass('p0',.8,1.4,1,2),pass('p1',1.9,2.6,2,3)]
  r.frames=r.frames.filter(f=>f.t<=5)
  r.settings.end=r.info.duration=5
  for (const f of r.frames){
    const t=f.t
    const xy=t<1.9?move(first,middle,(t-.8)/.6):move(middle,out,(t-1.9)/.7)
    f.p=points.map(([x,y],i)=>[i+1,i<5?'H':'A','player',x*10-5,y*10-14,x*10+5,y*10,x,y])
    f.b=[xy[0]*10,xy[1]*10,1,'coordinates',...xy]
    f.owner=t<=.8?1:t<1.4?null:t<=1.9?2:t<2.6?null:3
  }
  return r
}

test('같은 연속 패스라도 세 선수의 꺾이는 각도와 이어 준 시간을 실제 두 경로에서 읽는다',()=>{
  const r=shortCombination()
  const read=view(r)
  assert.doesNotMatch(JSON.stringify(read(2.799)),/각도|0\.5초 만에|꺾/)
  const turn=read(2.9)
  assert.match(turn.good,/꺾/)
  assert.ok(turn.facts.some(line=>/90°/.test(line)&&/0\.5초/.test(line)))
  assert.deepEqual(turn.passIds,['p0','p1'])
  assert.deepEqual(turn.board.passes,[[[30,18],[40,18]],[[40,18],[40,29]]])
  const straight=view(shortCombination([50,18]))(2.9)
  assert.match(straight.good,/같은 방향/)
  assert.doesNotMatch(straight.good,/꺾/)
  const gap=shortCombination()
  for (const f of gap.frames)if(f.t>1.6 && f.t<2.5)f.b=[]
  assert.doesNotMatch(JSON.stringify(view(gap)(2.9)),/90°|꺾/)
})

function trap() {
 const r=shortCombination()
 for(const f of r.frames) {
   for(const [id,x,y] of [[6,30,19],[7,30,14.5],[8,45,18]]){
     f.p[id-1]=[id,'A','player',x*10-5,y*10-14,x*10+5,y*10,x,y]
   }
 }
 return r
}
test('공을 가진 선수 양옆에서 압박이 확인된 뒤 같은 선수가 연결한 패스의 결과만 답한다',async()=>{
  const r=trap()
  const v=view(r,'H')
  const start=v(.3)
  assert.match(start.caution,/양쪽|양옆/)
  assert.equal(start.watchFor?.topic,'압박 탈출')
  const answer=v(1.6).answers.find(a=>a.key===start.watchFor.key)
  assert.equal(answer.start,.8)
  assert.ok(answer.since<=.3)
  assert.match(answer.line,/빠져나|벗어/)
  const change=trap()
  const swap=change.frames.find(f=>f.t===.6)
  swap.owner=6
  swap.b=[300,190,1,'coordinates',30,19]
  const changed=view(change,'H')(1.6)
  const limited=changed.answers.find(q=>q.key===start.watchFor.key)
  assert.ok(!limited || limited.since>.6)
})

function acrossField(endY=56) {
  const r=shortCombination()
  r.events=[{...r.events[0],t:2.8,known:3}]
  for(const f of r.frames){
    const places=[[30,18],[40,endY],[27,34],[45,31],[42,9],[74,12],[70,36],[77,45],[74,34]]
    f.p=places.map(([x,y],i)=>[i+1,i<5?'H':'A','player',x*10-5,y*10-14,x*10+5,y*10,x,y])
    const a=Math.max(0,Math.min(1,(f.t-.8)/2))
    const xy=[30+10*a,18+(endY-18)*a]
    f.b=[xy[0]*10,xy[1]*10,1,'coordinates',...xy]
    f.owner=f.t<=.8?1:f.t<2.8?null:2
  }
  return r
}

test('폭은 넓어도 공 반대편에 계속 보이는 동료가 있어야 그 선수를 지목한다',()=>{
  const r=acrossField()
  const v=view(r,'H')
  const start=v(.5)
  assert.equal(start.key,'width')
  assert.match(start.good,/반대편/)
  assert.equal(start.watchFor?.topic,'반대편 동료')
  assert.equal(start.board.pins.find(p=>p.title==='반대편 동료')?.id,2)
  assert.equal(v(2.99).answers,undefined)
  const follow=v(3).answers.find(a=>a.key===start.watchFor.key)
  assert.match(follow.line,/반대편/)
  assert.ok(follow.start>=.5 && follow.since<=.5)
  const short=acrossField(43)
  for(const f of short.frames) f.p[4][8]=2
  const narrow=view(short,'H')(.5)
  assert.notEqual(narrow.key,'width')
  assert.doesNotMatch(narrow.good||'',/반대편/)
  const jump=acrossField()
  for(const f of jump.frames)if(f.t<.5)f.p[1][8]=29
  assert.notEqual(view(jump,'H')(.5).key,'width')
})

function alternative() {
  const r=shortCombination()
  for(const f of r.frames) {
    const places=[[30,18],[40,18],[40,29],[12,35],[20,30],[55,18],[57,32],[40.5,18.5],[56,34],[53,56],[54,3]]
    f.p=places.map(([x,y],i)=>[i+1,i<5?'H':'A','player',x*10-5,y*10-14,x*10+5,y*10,x,y])
  }
  return r
}

test('다른 패스를 골랐을 때 출발 직전에도 제안했던 길이 있었는지 대조한다',()=>{
  const r=alternative()
  const read=view(r,'H')
  const question=read(.5).watchFor
  assert.equal(question.key,'lane/1/3')
  const c=read(1.6)
  const choice=c.answers.find(a=>a.key===question.key)
  assert.ok(choice)
  assert.match(choice.line,/다른 동료/)
  assert.equal(choice.tone,'caution')
  assert.match(choice.fact,/T3.*10\.5m.*T2.*0\.7m/)
  assert.equal(choice.start,.8)
  const removed=alternative()
  for(const f of removed.frames)if(f.t>.5)f.p=f.p.filter(p=>p[0]!==3)
  assert.ok(!view(removed,'H')(1.6).answers.some(a=>a.key===question.key))
})

test('같은 카메라에서 두 장 가려진 동안 새 전술을 만들지 않고 직전 문장만 마저 읽는다',()=>{
  const r=shortCombination()
  const obscure=(f,extra={})=>Object.assign(f,{state:'close',map:false,p:[],b:[],owner:null},extra)
  for(const f of r.frames)if(f.t>=.6)obscure(f)
  const read=view(r)
  assert.ok(read(.5).phase)
  assert.equal(read(.7).soft,true)
  assert.equal(read(.7).obscured,true)
  assert.ok(!read(.7).phase && !read(.7).point && !read(.7).board)
  assert.ok(!read(.8).soft)
  for (const state of ['repeat','off','gap','skip','black','frozen']){
    const copy=structuredClone(r)
    copy.frames.find(f=>f.t===.6).state=state
    assert.ok(!view(copy)(.6).soft)
    assert.ok(!view(copy)(.7).soft)
  }
  const cut=structuredClone(r)
  cut.frames.find(f=>f.t===.7).scene=2
  assert.ok(!view(cut)(.7).soft)
  const ed=empty()
  ed.skip=[[.5,.6]]
  assert.ok(!soccerReader()(r,ed,.7).soft)
})

test('확인된 중계 자막이 중단 없이 유지될 때도 이전 문장의 유효 시간은 제한한다',()=>{
  const r=shortCombination()
  for(const f of r.frames)if(f.t>=.6)Object.assign(f,{state:'close',map:false,p:[],b:[],owner:null,sameBoard:true})
  const read=view(r)
  assert.equal(read(2).soft,true)
  assert.ok(!read(5).soft)
  r.frames.find(f=>f.t===1).sameBoard=false
  assert.ok(!view(r)(2).soft)
})

test('생중계에서 같은 사건의 자막만 정정돼도 판독을 즉시 다시 하며 단순 추가와 구별한다',()=>{
 const record=structuredClone(demo)
 const caption=record.events.find(x=>x.type==='goal')
 record.events=[{...caption}]
 const read=soccerReader(), ed=empty()
 const first=read(record,ed,13.3)
 assert.deepEqual(first.score,[1,0])
 record.events=[{...caption}]
 const same=read(record,ed,13.35)
 assert.equal(same.revision,first.revision)
 record.events=[{...caption,player:'새 선수',score:[0,1],side:'A'}]
 const now=read(record,ed,13.4)
 assert.deepEqual(now.score,[0,1])
 assert.equal(now.side,'A')
 assert.match(JSON.stringify(now),/새 선수/)
 assert.doesNotMatch(JSON.stringify(now),/CHLOE/)
 assert.notEqual(now.revision,first.revision)
 record.events=[{...record.events[0]},{...caption,t:16,known:16,id:'c-new'}]
 assert.equal(read(record,ed,13.5).revision,now.revision)
 record.events=[]
 const removed=read(record,ed,13.6)
 assert.notEqual(removed.revision,now.revision)
 assert.notEqual(removed.priority,3)
})

test('후반 00:00 정지 신호 뒤에는 한두 번 잡힌 공으로 전술을 부르지 않고 재개를 기다린다',()=>{
 const r=transitionDemo()
 r.endHint={t:.5,score:[0,0],text:'후반 경기 시계가 00:00에 멈춤'}
 const v=view(r)
 assert.ok(!v(.4).wait)
 const at=v(.5)
 assert.match(at.wait,/재개/)
 assert.match(at.situation,/00:00/)
 assert.doesNotMatch(at.situation,/무승부|승리|종료 확정/)
 assert.ok(!at.board && !at.next && !at.good)
 assert.match(v(1.5).wait,/재개/)
 const after=v(2.3)
 assert.ok(!/재개/.test(after.wait||''))
 assert.match(v(.8).wait,/재개/)
 const hidden=structuredClone(r)
 for(const f of hidden.frames) {
   if(f.t>.7&&f.t<2.1)f.b=[]
   f.owner=null
 }
 const late=view(hidden)
 assert.match(late(2.1).wait,/재개/)
 const resumed=hidden.frames.find(f=>f.t===2.2)
 Object.assign(resumed,{clockAt:2.2,clock:'00:23',period:'후반'})
 assert.doesNotMatch(late(2.2).wait||'',/재개/)
 hidden.endHint=null
 assert.doesNotMatch(late(1.3).wait||'',/재개/)
})

test('종료 자막은 같은 점수가 확인된 이후에만 경기 상태를 바꾸며, 정정되면 다시 전술을 읽는다',()=>{
 const r=transitionDemo(),read=soccerReader(),ed=empty()
 r.finish={t:.5,score:[1,0],text:'FT'}
 assert.doesNotMatch(read(r,ed,.8).wait||'',/종료/)
 r.events=[{t:.1,known:.3,source:'caption',type:'score',id:'c0',score:[1,0]},...r.events]
 assert.doesNotMatch(read(r,ed,.49).wait||'',/종료/)
 const final=read(r,ed,.5)
 assert.match(final.wait,/종료/)
 assert.match(final.situation,/그린 승리/)
 assert.deepEqual(final.score,[1,0])
 r.finish=null
 assert.doesNotMatch(read(r,ed,.6).wait||'',/종료/)
})

function afterScore() {
 const r=transitionDemo()
 const hit={type:'goal',source:'caption',score:[1,0],known:.4,t:.2,side:'H',minute:'20:34',period:'전반',id:'c0'}
 r.events=[hit]
 for(const f of r.frames){
   f.period='전반'
   if(f.t>=.4){f.clockAt=.4;f.clock='20:34'}
   if(f.t<8){
     const player=f.p.find(q=>q[0]===1)
     player[7]=14+Math.min(1,f.t*.15)
     player[8]=59
     f.b=[300,120,.7,'expert',player[7],59]
     f.owner=1
   }else if(f.t<8.4){
     f.b=[300,120,.7,'expert',52.5-(f.t-8)*11.5,34]
     f.owner=null
   }
 }
 return r
}

test('경기 시계와 같이 읽은 득점 뒤에는 모여 있는 선수의 발끝만 찍혀도 전개로 부르지 않는다',()=>{
 const r=afterScore(), v=view(r)
 assert.notEqual(v(.3).priority,3)
 assert.equal(v(.4).priority,3)
 assert.ok(!v(.4).wait)
 for(const t of [4.4,6.7,7.9,8.1]){
   const q=v(t)
   assert.match(q.wait,/재개/)
   assert.equal(q.situation,'득점 후 · 경기 재개 대기')
   assert.ok(!q.board && !q.duel && !q.next)
 }
 assert.doesNotMatch(v(8.3).wait||'',/재개/)
 assert.match(v(6).wait,/재개/)
 const hidden=afterScore()
 for(const f of hidden.frames.filter(f=>f.t>=8))f.p=f.p.filter(p=>p[1]!=='H')
 assert.match(view(hidden)(8.3).wait,/재개/)
 const cut=afterScore()
 cut.frames.find(f=>f.t===8.2).state='repeat'
 assert.match(view(cut)(8.3).wait,/재개/)
 const generic=afterScore()
 for(const f of generic.frames){delete f.clock;delete f.clockAt}
 assert.doesNotMatch(view(generic)(5).wait||'',/재개/)
})

test('중계가 킥오프를 놓친 경우에도 양 팀과 공의 연속 전개를 확인하면 다시 읽는다',()=>{
 const r=afterScore()
 for(const f of r.frames.filter(f=>f.t>=8)){
   f.owner=1
   f.b=[100,150,.58,'expert',8+(f.t-8)*6,49]
   const p=f.p.find(q=>q[0]===1)
   p[7]=f.b[4];p[8]=f.b[5]
 }
 const v=view(r)
 assert.match(v(8.6).wait,/재개/)
 assert.match(v(9.5).wait,/재개/) // Camera cut at 9 s.
 assert.doesNotMatch(v(10.3).wait||'',/재개/)
})

function coveredPass(){
 const r=shortCombination()
 for(const f of r.frames){
    const x=35,y=18.8
    f.p[5]=[6,'A','player',x*10-5,y*10-14,x*10+5,y*10,x,y]
 }
 return r
}

test('한 번 스친 공으로 점유와 압박을 단정하지 않고 연속 관측부터 해설한다',()=>{
  const r=coveredPass()
  r.events=[]
  for(const f of r.frames) {
    if(f.t<.5){f.b=[]; f.owner=null}
    else f.b[3]='expert'
  }
  const v=view(r)
  const flash=v(.5)
  assert.equal(flash.passive,true)
  assert.ok(flash.inconclusive && !flash.duel && !flash.good && !flash.caution && !flash.watchFor)
  assert.doesNotMatch(flash.next,/잡았|받았|지켜|열렸/)
  assert.ok(flash.board.ball)
  const stable=v(.7)
  assert.ok(!stable.passive && stable.caution)
})

test('실제로 패스 길목을 지킨 수비를 가리키고 그 길로 연결된 뒤 결과를 말한다',()=>{
  const read=view(coveredPass(),'H')
  const warning=read(.5)
  assert.match(warning.caution,/길목|사이/)
  assert.equal(warning.phase,'패스 길목 견제')
  assert.deepEqual(warning.board.pins.map(p=>p.id).sort(),[1,2,6])
  assert.ok(!warning.board.option)
  assert.match(warning.watchFor.topic,/길목/)
  assert.ok(!read(1.59).answers?.length)
  const outcome=read(1.6)
  const answer=outcome.answers?.find(q=>q.key===warning.watchFor.key)
  assert.match(answer.line,/수비.*연결|수비.*받았/)
  assert.ok(answer.since<=warning.at)
  assert.ok(!outcome.caution?.includes('길목'))
  const r=coveredPass()
  r.frames.find(f=>f.t===.3).p.splice(5,1)
  assert.notEqual(view(r)(.5).key,warning.key)
})

test('막혔던 길이 패스 전에 열리거나 수비가 바뀌면 이전 해설에 성공 판정을 붙이지 않는다',()=>{
  const r=coveredPass()
  const old=view(r)(.5)
  for(const f of r.frames.filter(f=>f.t>=.7)) f.p[5][0]=60
  assert.ok(!view(r)(1.6).answers?.some(a=>a.key===old.watchFor?.key))
})

function nearbyExample(update){
  const r=shortCombination()
  r.events=[]
  for(const f of r.frames){
    const t=f.t
    f.owner=1
    f.b=[300,340,.86,'expert',30,34]
    const pts=[[30,34],[37,42],[37,26],[15,61],[64,47],[64,17],[68,19],[72,42],[71,58]]
    update?.(pts,t,f)
    f.p=pts.map(([x,y],i)=>[i+1,i<5?'H':'A','player',x*10-5,y*10-14,x*10+5,y*10,x,y])
  }
  return r
}

test('같은 각도의 동료를 삼각형으로 과장하지 않고 실제 세 명이 만든 각도를 짚는다',()=>{
  const triangle=view(nearbyExample())(.7)
  assert.match(triangle.phase,/삼각/)
  assert.match(triangle.good,/동료 두 명|두 방향/)
  assert.deepEqual(triangle.board.pins.map(p=>p.id).sort(),[1,2,3])
  assert.ok(triangle.facts.some(line=>/°/.test(line)))
  const same=view(nearbyExample(p=>{p[2]=[38,43]}))(.7)
  assert.doesNotMatch(same.phase,/삼각/)
})

test('팀 동료의 지원과 수비의 접근은 같은 선수의 이동을 보고 구분한다',()=>{
  const support=view(nearbyExample((p,t)=>{p[1]=[49-5*t,34]}))(.8)
  assert.match(support.good,/다가|좁혀/)
  assert.ok(support.board.pins.some(pin=>pin.id===2))
  const approach=nearbyExample((p,t)=>{p[5]=[39-5*t,34]})
  const risk=view(approach)(.8)
  assert.match(risk.caution,/좁|다가/)
  assert.ok(risk.board.pins.some(pin=>pin.id===6))
  approach.frames.find(f=>f.t===.5).p[5][0]=38
  assert.doesNotMatch(view(approach)(.8).caution||'',/좁|다가/)
})

test('공 주변 수적 열세는 보이는 선수만 세고 골키퍼와 멀리 선 선수는 뺀다',()=>{
  const r=nearbyExample(p=>{p.splice(1,2,[46,49],[46,20]);p.splice(5,3,[38,35],[34,27],[24,38])})
  for (const f of r.frames)f.p[7][2]='keeper'
  const risk=view(r)(.9)
  assert.match(risk.caution,/수적|상대.*2명|상대.*두 명/)
  assert.ok(risk.facts.some(s=>s.includes('1명')&&s.includes('2명')))
})

function pressureReceipt(){
 const r=shortCombination()
 r.events.splice(1)
 r.events[0].t=2.0;r.events[0].known=2.2
 for (const f of r.frames){
   const t=f.t
   const u=Math.max(0,Math.min(1,(t-1.6)/.4))
   const y=12+4*u
   f.p[5]=[6,'A','player',395,y*10-14,405,y*10,40,y]
   if(t>=1.4 && t<1.6){ f.owner=null; f.b=[] }
   if(t>=1.6){const x=40+u*1.8;f.owner=2; f.b=[x*10,180,1,'coordinates',x,18]; f.p[1]=[2,'H','player',x*10-5,166,x*10+5,180,x,18]; f.p[5][3]+=u*18; f.p[5][5]+=u*18; f.p[5][7]=x}
 }
 return r
}
test('첫 수신과 패스 기록 사이 거리가 좁아지면 처음부터 막힌 것처럼 말하지 않는다',()=>{
 const r=pressureReceipt()
 const c=view(r,'H')(2.3)
 const asked=c.answers.find(q=>q.key==='release/1')
 assert.match(asked.line,/간격.*좁|금방.*붙/)
 assert.match(asked.fact,/6\.0m.*2\.0m/)
 assert.doesNotMatch(c.answers.find(q=>q.key==='lane/1/2').line,/받을 때.*2\.0m/)
 assert.match(c.caution,/좁|붙/)
 assert.ok(c.facts.includes(asked.fact))
 r.frames.find(f=>f.t===1.8).p[5][0]=67
 const lost=view(r,'H')(2.3)
 assert.doesNotMatch(lost.answers.find(q=>q.key==='release/1').line,/금방|좁/)
})

test('발 위치 보정이 튀면 화면에서 두 선수의 접근을 따로 확인하고 미터 단위 변화는 생략한다',()=>{
  const r=pressureReceipt()
  for(const f of r.frames) {
    f.p[6]=[7,'A','player',295,151,305,165,30,16.5]
    const p=f.p[5]
    const a=f.p[1]
    const ratio=Math.max(0,Math.min(1,(f.t-1.6)/.4))
    p[3]=a[3]+(2.4-ratio)*14
    p[4]=a[4]
    p[5]=p[3]+11
    p[6]=a[6]
    if(f.t===1.8)p[8]=8
  }
  const c=view(r)(2.3)
  const evidence=c.answers.find(q=>q.key==='release/1').fact
  assert.match(evidence,/화면.*5장/)
  assert.doesNotMatch(c.facts.join('/'),/마지막 패스 전후 상대 간격/)
  assert.doesNotMatch(evidence,/m/)
  r.frames.find(f=>f.t===1.8).p[5][3]+=180
  assert.ok(!view(r)(2.3).answers.find(q=>q.key==='release/1').fact)
})

function liveMovement(change) {
 const r=nearbyExample((p,t,f)=>{
   p[5]=[32,34]
   change(p,t,f)
   f.b=[p[0][0]*10,p[0][1]*10,.9,'expert',...p[0]]
 })
 r.frames=r.frames.filter(f=>f.t<=5)
 return r
}

test('같은 압박 장면에서도 공을 지키며 간격을 벌린 경우에만 후속 해설을 한다',async()=>{
 const {commentaryClock}=await import('../../web/watch.mjs')
 const r=liveMovement((p,t)=>{p[0][0]-=Math.max(0,Math.min(5,(t-.6)*5))})
 const v=view(r)
 const clock=commentaryClock()
 const turns=r.frames.filter(f=>f.t>=.5).map(f=>clock(v(f.t)))
 assert.match(turns[0].view.cue.caution,/수비/)
 assert.ok(!turns.some(q=>q.cue.reply && q.cue.t<1.2))
 const reply=turns.find(q=>q.view?.cue.reply)?.view.cue
 assert.equal(reply.reply.at,.5)
 assert.equal(reply.reply.line,turns[0].view.cue.caution)
 assert.match(reply.good,/간격|벗어/)
 assert.ok(reply.facts.some(f=>/간격.*m.*m/.test(f)))
 assert.ok(reply.board.pins.some(p=>p.id===6))
 assert.ok(!commentaryClock()(v(1.5)).cue.reply)
 for(const f of r.frames)if(f.t===.9)f.owner=2
 const interrupted=view(r)
 const another=commentaryClock()
 const views=r.frames.filter(f=>f.t>=.5).map(f=>another(interrupted(f.t)))
 assert.ok(!views.some(q=>q.cue.reply?.at===.5))
})

test('지원이 늦던 동료가 실제로 가까이 오면 선수 번호를 짚어 답한다',async()=>{
 const {commentaryClock}=await import('../../web/watch.mjs')
 const r=liveMovement((p,t)=>{p[1]=[47-Math.max(0,Math.min(7,(t-.6)*6)),34]})
 const v=view(r), clock=commentaryClock()
 const cue=r.frames.filter(f=>f.t>=.5).map(f=>clock(v(f.t))).find(q=>q.cue.reply)?.cue
 assert.equal(cue?.phase,'지원 합류')
 assert.ok(cue.board.pins.some(p=>p.id===2))
 assert.match(cue.good,/다가|받쳐/)
})

test('동반 압박을 같이 본 관중에게만 같은 전환의 회수 결과를 답한다',async()=>{
  const {commentaryClock}=await import('../../web/watch.mjs')
  const r=transitionDemo(), v=view(r)
  const q=v(3.2)
  assert.match(q.watchFor?.topic||'',/회수/)
  assert.equal(q.good,q.watchFor.line)
  assert.match(q.good,/둘|두 명/)
  const late=v(4.5)
  assert.ok(!late.answers?.length)
  assert.ok(!late.facts.some(x=>x.includes('패스 후보')))
  const a=v(4.7).answers.find(x=>x.key===q.watchFor.key)
  assert.match(a.line,/2\.4초/)
  assert.equal(a.tone,'good')
  const clock=commentaryClock(),shown=[]
  for (const f of r.frames.filter(f=>f.t<=8)) {
    const {view:item}=clock(v(f.t))
    if(item && item!==shown.at(-1))shown.push(item)
  }
  const reply=shown.find(x=>x.cue.reply)
  assert.ok(reply.shown>=4.6)
  assert.equal(reply.cue.reply.line,q.good)
  assert.match(reply.cue[reply.tone],/2\.4초/)
  const cold=commentaryClock()
  assert.ok(!cold(v(4.9)).cue.reply)
  assert.ok(!v(25.1).answers?.some(x=>x.key===q.watchFor.key))
})

test('두 선수가 겹쳐 얼마 전까지 다른 유니폼으로 잡힌 번호는 화면에 붙이지 않는다',async()=>{
 const {playerPointers}=await import('../../web/watch.mjs')
 const r=structuredClone(demo)
 const read=(s)=>view(s)(19.8)
 const stable=read(r)
 assert.ok(playerPointers(stable,stable).some(q=>q.who.id===91))
 r.frames.find(f=>f.t===19.5).p.find(q=>q[0]===91)[1]='H'
 const changed=read(r)
 assert.ok(changed.board.players.find(q=>q.id===91).unstable)
 const forImage={...stable,board:{...stable.board,players:changed.board.players}}
 assert.ok(!playerPointers(forImage,forImage).some(q=>q.who.id===91))
})

test('같은 원투를 여러 전술로 읽을 때 일치한 단서와 반대 단서를 모두 남긴다',()=>{
 const v=view(demo)
 assert.ok(!v(19.5).tactics?.some(x=>x.id==='giveGo'))
 const c=v(19.8)
 assert.ok(c.tactics.length>=2 && c.tactics.length<=3)
 assert.deepEqual(c.tactics.map(q=>q.title).slice(0,2),c.tags)
 const movement=c.tactics.find(q=>q.id==='giveGo')
 assert.equal(movement.criteria.filter(a=>a.pass).length,4)
 assert.match(movement.description,/돌려/)
 assert.ok(movement.criteria.some(x=>x.fact.includes('8.9m')))
 const escape=c.tactics.find(q=>q.id==='escape')
 assert.equal(escape.criteria.filter(a=>a.pass).length,3)
 assert.ok(escape.criteria.some(x=>x.pass===false && x.fact.includes('0명') && x.fact.includes('제외')))
 assert.match(escape.takeaway,/아쉬워|한 명만|한 명 더/)
 assert.match(c.caution,/한 명만|한 명 더/)
 assert.equal(c.prefer,'good')
 assert.ok(!v(19.1).tactics?.some(x=>x.id==='giveGo'))
})

function midfieldExample(){
 const r=nearbyExample((p,t)=>p.push([61,6],[43,28],[50,10],[62,32],[55,42],[49,59]))
 for (const f of r.frames)f.p.push([98,'A','keeper',1000,320,1010,340,100,34])
 return r
}
test('공격과 맞서는 미들 블록은 상대 쪽 조건이 갖춰진 시점부터 표시한다',()=>{
 const r=midfieldExample()
 const v=view(r)
 assert.equal(v(.1).opposing,undefined)
 const c=v(1.6)
 assert.equal(c.side,'H')
 assert.equal(c.opposing?.id,'mid')
 assert.equal(c.opposing.side,'A')
 assert.ok(c.opposing.criteria.filter(q=>q.pass).length>=3)
 assert.match(c.opposing.approach,/중원|사이/)
 assert.equal(c.duel.find(q=>q.side==='A').title,'미들 블록')
 assert.ok(!c.tags.includes('미들 블록'))
 assert.equal(v(.1).opposing,undefined)
 for(const f of r.frames)f.p=f.p.filter(q=>q[0]<10)
 assert.ok(!view(r)(1.6).opposing)
})
test('공을 잃은 팀이 전진을 허용하고, 되찾은 쪽이 빠르게 나간 조건을 각각 구분한다',()=>{
 const v=view(transitionDemo())
 assert.ok(!v(22.5).opposing)
 const c=v(22.9)
 assert.equal(c.side,'H')
 assert.equal(c.opposing.id,'counter')
 assert.equal(c.opposing.side,'A')
 assert.match(c.duel.find(q=>q.side==='A').title,/역습/)
 assert.match(c.duel.find(q=>q.side==='H').title,/전진 허용/)
 assert.ok(!v(24.8).opposing)
})

test('긴 전진 패스를 한 번 본 것과 팀의 반복적인 전개 방식을 구분한다',()=>{
 const r=shortCombination([68,20])
 for(const f of r.frames)f.p.push([98,'A','keeper',1000,320,1010,340,100,34])
 const v=view(r)
 const q=v(3)
 assert.ok(q.tags.includes('긴 전진 패스 1회'))
 const long=q.tactics.find(q=>q.id==='direct')
 assert.equal(long.scope,'pass')
 assert.match(long.description,/이번 패스/)
 assert.ok(!q.flow)
 assert.doesNotMatch(JSON.stringify(v(2.65)),/긴 전진 패스 1회/)
})

function blockWing(delta=1,camera=false) {
 const r=midfieldExample()
 if(camera)r.projection={method:'automatic'}
 for(const f of r.frames) {
    if(camera)delete f.calibrated
    const drift=Math.min(6,Math.max(0,(f.t-1)*3))*delta
    const ys=[10,12,22,28,47,24,18,34,58,12,28,20,32,42,59]
    for(const p of f.p)if(p[0]<90){
       const step=(p[1]==='A'||camera)?drift:0
       const y=ys[p[0]-1]-step
       p[4]=y*10-14;p[6]=y*10;p[8]=y
    }
    f.b=[300,100,1,camera?'expert':'coordinates',30,10-(camera?drift:0)]
 }
 return r
}
test('측면을 볼 때 물은 수비 이동은 같은 수비가 실제 움직인 뒤만 답한다',async()=>{
 const {commentaryClock}=await import('../../web/watch.mjs')
 const r=blockWing(),v=view(r),clock=commentaryClock()
 const approach=v(1)
 assert.equal(approach.observation.topic,'수비 이동')
 assert.match(approach.next,/몇 명/)
 assert.equal(approach.prefer,'next')
 assert.ok(!v(1.8).changes?.some(q=>q.key===approach.observation.key))
 const reaction=v(2.6).changes.find(q=>q.key===approach.observation.key)
 assert.match(reaction.line,/10명.*측면/)
 assert.match(reaction.fact,/10명 중 10명/)
 let answer
 for(const f of r.frames.filter(f=>f.t>=1)){
   const q=clock(v(f.t))
   if(q.view?.cue.reply)answer??=q.view
 }
 assert.ok(answer && answer.shown>=4.5)
 assert.match(answer.cue[answer.tone],/10명/)
 assert.equal(answer.cue.reply.topic,'수비 이동')
 assert.ok(answer.cue.board.moves?.length)
})
test('양 팀이 같이 움직인 카메라 이동, 수비수 교체와 소유가 바뀐 중간을 빼고 비교한다',()=>{
 const moved=blockWing(1,true)
 const changed=blockWing()
 for(const f of changed.frames)if(f.t>1.6)for (const p of f.p.filter(p=>p[1]==='A'&&p[0]<11))p[0]+=30
 const lost=blockWing()
 for(const f of lost.frames)if(f.t===1.6)f.owner=8
 for(const r of [moved,changed,lost,blockWing(0)]){
  const v=view(r),q=v(1)
  assert.equal(q.observation.topic,'수비 이동')
  assert.ok(!v(2.7).changes?.some(p=>p.key===q.observation.key))
 }
})

test('같은 수비와 공을 충분히 관측하면 크게 따라오지 않은 장면도 답할 수 있다',()=>{
 const v=view(blockWing(0))
 const key=v(1).observation.key
 const response=v(3.7).changes?.find(q=>q.key===key)
 assert.ok(response)
 assert.match(response.line,/없었|없네요/)
 assert.equal(response.tone,'next')
 assert.match(response.fact,/10명 중 0명/)
 const untracked=blockWing(0)
 for(const f of untracked.frames)if(f.t>1.4&&f.t<2.6){f.owner=null;f.b=[]}
 assert.ok(!view(untracked)(3.7).changes?.some(q=>q.key===key))
})

function insideRelay(){
 const r=blockWing(0)
 r.events=[{type:'pass',side:'H',scene:1,id:'inside',track:1,other:2,source:'motion',from:1.1,t:2.4,known:2.6}]
 for(const f of r.frames){
  const p=f.p.find(p=>p[0]===2)
  p[4]=206;p[6]=220;p[8]=22
  const d=Math.min(1,Math.max(0,(f.t-1.1)/1.3))
  const x=30+7*d,y=10+12*d
  f.b=[x*10,y*10,1,'coordinates',x,y]
  f.owner=f.t<=1.1?1:f.t>=2.4?2:null
 }
 return r
}
test('측면 질문 직후 안으로 연결한 패스는 중계에서 연결이 확인된 때만 답한다',()=>{
 const v=view(insideRelay())
 const key=v(1).observation.key
 assert.ok(!v(2.5).changes?.some(p=>p.key===key))
 const change=v(2.6).changes.find(p=>p.key===key)
 assert.match(change.line,/안으로/)
 assert.match(change.fact,/12\.0m/)
 assert.equal(change.at,2.6)
 const r=insideRelay()
 r.events=[]
 assert.ok(!view(r)(2.6).changes?.some(p=>p.key===key))
})

test('압박 질문 뒤에는 출발한 쪽의 패스 길이와 받는 쪽 사정을 한꺼번에 답한다',()=>{
 const short=view(pressureReceipt())(2.3).answers.find(q=>q.key==='release/1')
 assert.match(short.line,/짧게.*(좁|붙)/)
 const r=pressureReceipt()
 for(const f of r.frames){
   const a=f.p[0]
   a[3]-=130; a[5]-=130; a[7]-=13
   if(f.t<1.4){
     const x=17+23*Math.max(0,(f.t-.8)/.6)
     f.b=[x*10,180,1,'coordinates',x,18]
   }
 }
 const long=view(r)(2.3).answers.find(q=>q.key==='release/1')
 assert.match(long.line,/길게.*(좁|붙)/)
 assert.doesNotMatch(long.line,/짧게|여유가 생/)
 const ok=view(trap())(1.6).answers.find(q=>q.key==='release/1')
 assert.match(ok.line,/짧게.*(빠져나|벗어)/)
})

test('화면에서 서로 붙어 달리다 한 명으로 합쳐진 두 선수에게 추적 이름표를 붙이지 않는다',async()=>{
 const {playerPointers}=await import('../../web/watch.mjs')
 for (const offset of [.29,1.1]) {
  const r=structuredClone(demo)
  const earlier=r.frames.find(f=>f.t===19.5)
  const p=earlier.p.find(p=>p[0]===91)
  const delta=offset*(p[6]-p[4])
  earlier.p.push([19001,'H','player',p[3]+delta,p[4],p[5]+delta,p[6],p[7]+.3,p[8]])
  const now=view(r)(19.8)
  const stillMarked=playerPointers(now,now).some(q=>q.who.id===91)
  assert.equal(stillMarked,offset>1)
 }
})

function wentElsewhere(){
 const r=alternative()
 for(const f of r.frames){
   const x=42+Math.max(0,Math.min(1,(f.t-.5)/.9))*4
   f.p[7]=[8,'A','player',x*10-5,166,x*10+5,180,x,18]
 }
 return r
}

test('다른 동료를 골라도 받는 쪽에 공간이 있으면 그 선택의 장점을 설명한다',async()=>{
 const r=wentElsewhere()
 const read=view(r,'H')
 const first=read(.5)
 assert.equal(first.watchFor.key,'lane/1/3')
 const result=read(1.6)
 const answer=result.answers.find(a=>a.key===first.watchFor.key)
 assert.equal(answer.tone,'good')
 assert.match(answer.line,/다른.*(여유|공간)/)
 assert.doesNotMatch(answer.line,/아쉽|놓쳤|나았/)
 assert.match(answer.fact,/T3.*T2.*6\.0m/)
 // A genuine reply is tied to this person's earlier prompt.
 const {commentaryClock}=await import('../../web/watch.mjs')
 const clock=commentaryClock()
 clock({...first,prefer:'next'})
 const after=clock(result).cue
 assert.ok(after.reply)
 assert.equal(after.good,answer.line)
 assert.equal(after.board.option,null)
 assert.ok(!after.board.pins.some(p=>p.kind==='option'))
 assert.ok(!after.facts.some(s=>s.includes('T2 → T1 패스 후보')))
 assert.ok(!after.next?.includes('16.0m'))
 assert.ok(result.board.option)
})

test('전개 중 패스 후보를 다시 볼 수 없거나 수신 순간이 확인되지 않으면 비교를 생략한다',()=>{
 const r=wentElsewhere()
 for(const f of r.frames)if(f.t>.5)f.p=f.p.filter(p=>p[0]!==3)
 const result=view(r,'H')(1.6)
 assert.ok(!result.answers?.some(a=>a.key==='lane/1/3'))
 const blocked=wentElsewhere()
 for(const f of blocked.frames)if(f.t>=1)f.b=[]
 assert.ok(!view(blocked,'H')(1.6).answers?.some(a=>a.key==='lane/1/3'))
})

test('측면으로 따라온 수비 한 명의 번호와 이동을 전후 전술판에 연결하고 관련 없는 패스 제안은 뺀다',async()=>{
 const {commentaryClock}=await import('../../web/watch.mjs')
 const r=insideRelay()
 for(const f of r.frames){
   const p=f.p.find(p=>p[0]===8)
   const dy=Math.min(6,Math.max(0,(f.t-1)*3))
   p[4]-=dy*10
   p[6]-=dy*10
   p[8]-=dy
 }
 const read=view(r),clock=commentaryClock()
 const question=read(1)
 assert.ok(question.observation?.topic==='수비 이동')
 assert.equal(question.board.option,null)
 assert.ok(!question.board.pins.some(p=>p.kind==='option'))
 assert.ok(!question.board.pins.some(p=>p.kind==='movement'))
 clock(question)
 clock(read(1.6))
 const {cue}=clock(read(2.6))
 assert.match(cue.next,/1명/)
 assert.equal(cue.board.moves?.length,1)
 const marked=cue.board.pins.find(p=>p.kind==='movement')
 assert.equal(marked?.id,8)
 assert.equal(cue.reply.before.board.pins[0].id,8)
 assert.equal(cue.reply.before.board.pins[0].kind,'movement')
 for(const [frame,point] of [[cue.reply.before,0],[cue,-1]]) {
   assert.deepEqual(frame.board.players.find(p=>p.id===8).xy, cue.board.moves[0].at(point))
 }
 assert.ok(!question.board.pins.some(q=>q.id===8))
})

test('압박 뒤 패스는 보이지만 수신자의 여유가 불분명할 때는 거리만 답한다',async()=>{
  const r=trap()
  for(const f of r.frames){
    const defender=f.p[7]
    defender[3]-=20;defender[5]-=20;defender[7]-=2
  }
  const read=view(r,'H')
  const q=read(.3)
  const c=read(1.6)
  const answer=c.answers.find(a=>a.key===q.watchFor.key)
  assert.ok(answer)
  assert.equal(answer.tone,'next')
  assert.equal(answer.result,true)
  assert.match(answer.line,/짧게/)
  assert.doesNotMatch(answer.line,/탈출|벗어|여유|붙었|좋은/)
  assert.match(answer.fact,/10\.0m/)
  const {commentaryClock}=await import('../../web/watch.mjs')
  const clock=commentaryClock()
  clock(q)
  const after=clock(c).cue
  assert.equal(after.reply.topic,'압박 뒤 선택')
  assert.equal(after.reply.result,true)
  assert.equal(after.next,answer.line)
  assert.deepEqual(after.passIds,['p0'])
})

function unclaimedBall(to=[36,2]) {
 const r=trap()
 r.events=[]
 for(const f of r.frames){
   const a=Math.min(1,Math.max(0,(f.t-.6)/1.4))
   const x=30+a*(to[0]-30),y=18+a*(to[1]-18)
   f.owner=f.t<=.6?1:null
   f.b=f.t>2?[]:[x*10,y*10,.85,'expert',x,y]
 }
 return r
}

test('받은 선수를 놓친 뒤에도 확인한 공의 위치로만 답하며 실제 관측 순간을 복기한다',async()=>{
 const {commentaryClock}=await import('../../web/watch.mjs')
 const r=unclaimedBall()
 const read=view(r,'H'),talk=commentaryClock()
 const first=talk(read(.3)).view.cue
 assert.equal(first.watchFor.topic,'압박 탈출')
 let proof
 for(let i=4;i<=48;i++){
   const raw=read(i/10)
   assert.equal(raw.reply,undefined)
   const {view:v}=talk(raw)
   if(v?.cue.reply) { proof=v.cue;break }
 }
 assert.ok(proof)
 assert.equal(proof.reply.at,.3)
 assert.equal(proof.reply.topic,'공의 이동')
 assert.equal(proof.reply.result,true)
 assert.equal(proof.board.time,2)
 assert.equal(proof.at,2)
 assert.equal(proof.captured,2)
 assert.ok(proof.t>=3.9)
 assert.deepEqual(proof.board.ball,[36,2])
 assert.deepEqual(proof.reply.before.board.ball,[30,18])
 assert.deepEqual(proof.board.passes,[])
 assert.equal(proof.passIds,undefined)
 assert.equal(proof.side,'H')
 assert.match(proof.next,/측면|바깥/)
 assert.doesNotMatch(proof.next,/패스|연결|받았|성공|벗어|막혔/)
 assert.match(proof.facts.join(' '),/관측.*18.*18/)
 assert.ok(!view(r,'H')(4.2).next)
})

test('다른 소유, 화면 전환, 중간 누락, 공중볼, 검토 정정이나 급격한 공 위치 변화가 있으면 궤적으로 답하지 않는다',async()=>{
 const {commentaryClock}=await import('../../web/watch.mjs')
 for(const bad of ['team','cut','gap','air','patch','jump','mapping','noise','longPause']){
   const r=unclaimedBall()
   if(bad==='mapping')r.projection={method:'camera'}
   for(const f of r.frames) {
     if(bad==='mapping')f.calibrated=false
     if(bad==='noise'&&f.b.length)f.b[2]=.07
     if(bad==='cut'&&f.t>1)f.scene=9
     if(bad==='gap'&&f.t>=.8&&f.t<=1.4)f.b=[]
     if(f.t!==1)continue
     if(bad==='air')f.b[3]='air'
     if(bad==='team')f.owner=6
     if(bad==='patch')f.ballReviewed=true
     if(bad==='jump')f.b[4]+=30
   }
   const read=view(r),talk=commentaryClock()
   for(let i=3;i<=48;i++){
     const result=talk(read(i/10),bad!=='longPause'||i>20)
     assert.notEqual(result.view?.cue.reply?.topic,'공의 이동',bad)
   }
 }
})

test('다리가 가려져 발 위치는 다르지만 상체가 겹친 선수가 사라지면 이름표를 이어 붙이지 않는다',async()=>{
 const {playerPointers}=await import('../../web/watch.mjs')
 for(const x of [16,48]){
   const r=structuredClone(demo)
   const p=r.frames.find(f=>f.t===19.5)
   p.p.find(q=>q[0]===91).splice(3,4,532,315,562,387)
   p.p.push([19001,'A','player',536-x,318,557-x,362,48.5,60])
   const cue=view(r)(19.8)
   assert.equal(playerPointers(cue,cue).some(q=>q.who.id===91),x===48)
 }
})

function recovered(bad){
 const r=trap()
 r.projection.method='tripod'
 r.events=[]
 for (const f of r.frames) {
  const late=f.t>=1.4&&f.t<=1.9
  const xy=late?[40,29+(f.t-1.4)]:[30,18]
  f.owner=f.t<=.55?1:late?3:null
  f.b=f.owner?[xy[0]*10,xy[1]*10,.7,'expert',...xy]:[]
  if (bad==='blink' && late && f.t>1.5)f.b=[]
  if (bad==='same' && late)f.owner=1
  if (bad==='noise' && late)f.b[2]=.1
  if (bad==='flow' && late)f.b[3]='flow'
  if (bad==='air' && f.t===1)f.b=[344,222,.8,'air',35,24]
  if (bad==='cut' && f.t===1.1)f.scene=5
  if (bad==='manual' && f.t===1.2)f.ballReviewed=true
  if (bad==='old' && f.t>=.6&&f.t<=1.3)f.b=[300,180,.87,'expert',30,18]
  if (bad==='instant' && f.t>=1.2 && f.t<=1.3)f.b=[300,180,.8,'expert',30,18]
  if (bad==='team' && late && f.t>=1.5)f.p[2][1]='A'
  if (bad==='back' && late)f.b=[900,215,.7,'expert',90,21.5]
 }
 return r
}
test('다시 잡힌 공은 간격을 두고 관측된 두 위치만 비교하며 그 사이를 선으로 잇지 않는다',async()=>{
 const {commentaryClock}=await import('../../web/watch.mjs')
 const read=view(recovered(),'H'),clock=commentaryClock()
 const first=clock(read(.3)).view.cue
 assert.equal(first.watchFor.topic,'압박 탈출')
 let result
 for(let i=4;i<=49;i++){
  const c=read(i/10)
  const shown=clock(c).view?.cue
  if(shown?.reply){result=shown;break}
 }
 assert.ok(result)
 assert.equal(result.reply.at,.3)
 assert.equal(result.reply.topic,'공 위치 재확인')
 assert.ok(result.at>=1.6 && result.at<=1.9 && result.t>=3.9)
 assert.deepEqual(result.reply.before.board.ball,[30,18])
 assert.ok(result.board.ball[0]===40)
 assert.deepEqual(result.board.trail,[])
 assert.deepEqual(result.board.passes,[])
 assert.equal(result.board.owner,undefined)
 assert.ok(!result.passIds && !result.good && !result.caution)
 assert.match(result.next,/안쪽|중앙/)
 assert.doesNotMatch(result.next,/패스|이어|성공|실패|가로채|넘겼|받았/)
 assert.match(result.facts.join(' '),/중간/)
})
test('두 지점 비교는 짧은 번쩍임·한 선수·화면 이동·수정·오래된 공·추정 궤적에는 발동하지 않는다',async()=>{
 const {commentaryClock}=await import('../../web/watch.mjs')
 for(const bad of ['blink','same','noise','flow','air','cut','manual','old','instant','team','back']){
   const read=view(recovered(bad),'H'),clock=commentaryClock()
   for(let i=3;i<=49;i++){
    const c=read(i/10),answer=clock(c).view?.cue?.reply
    assert.notEqual(answer?.topic,'공 위치 재확인',bad)
   }
 }
})

test('중간에 사라진 공은 두 장면의 가장 가까운 상대 간격으로 비교하고 지연된 결과를 현재처럼 말하지 않는다',async()=>{
  const {commentaryClock}=await import('../../web/watch.mjs')
  function follow(record){
    const read=view(record,'H'),clock=commentaryClock()
    for(let i=3;i<=48;i++){
      const c=clock(read(i/10)).view?.cue
      if(c?.gapped)return c
    }
  }
  const seen=follow(recovered())
  assert.doesNotMatch(seen.next,/지금|보여요|봅시다|보세요|누가|까요/)
  assert.match(seen.next,/안쪽|중앙/)
  assert.match(seen.next,/상대.+간격|상대.+거리/)
  assert.ok(seen.facts.some(x=>/가까운 상대.+1\.0m → 12\.[0-9]m/.test(x)))
  assert.equal(seen.board.owner,undefined)
  assert.equal(seen.reply.result,true)
  assert.equal(seen.board.pins.length,1)
  assert.equal(seen.board.pins[0].id,8)
  for(const condition of ['lost','late','tangle','turnover']){
    const r=recovered()
    for(const f of r.frames) {
      if(f.t<1.4)continue
      if(condition==='lost')f.p=f.p.filter(p=>p[1]!=='A')
      if(condition==='late' && f.t<1.6)f.p=f.p.filter(p=>p[0]!==8)
      if(condition==='tangle'){
        const p=f.p[7]
        p.splice(3,4,...f.p[2].slice(3,7))
      }
      if(condition==='turnover')f.p[2][1]='A'
    }
    const c=follow(r)
    assert.ok(c,condition)
    assert.equal(c.board.pins.length,0,condition)
    assert.doesNotMatch(c.next,/상대|수비|동료/)
    assert.ok(c.facts.every(x=>!x.includes('가까운 상대')),condition)
  }
})

function videoTrap(change){
 const r=trap()
 r.projection.method='tripod'
 for(const f of r.frames){
   f.b[3]='expert'
   const defender=f.p[6]
   if(change==='edge')defender[8]=12.2
   if(f.t<.6&&change==='late')f.p.splice(6,1)
   if(f.t===.4&&change==='side')defender[1]='H'
   if(f.t===.5&&change==='merge')defender.splice(3,4,...f.p[5].slice(3,7))
   if(f.t===.5&&change==='jump')defender[7]+=8
 }
 return r
}
test('영상의 근접 수비는 두 명이 한동안 각각 보일 때에만 숫자를 쓰며 실측 좌표와 구분한다',()=>{
 const ground=view(trap(),'H')(.6)
 assert.equal(ground.duel[1].title,'근접 수비 2명')
 const c=view(videoTrap(),'H')(.6)
 assert.match(c.caution,/양옆/)
 assert.equal(c.duel[1].title,'수비 둘 이상')
 assert.match(c.duel[1].why,/동시|함께|나란히/)
 assert.equal(c.board.pins.filter(p=>p.title==='근접 수비').length,2)
 assert.equal(view(videoTrap(),'H')(.1).duel[1].title,'밀착 견제')
})

test('경계선·한 프레임 중복·병합·팀 변경을 두 명으로 과장하지 않는다',()=>{
 for(const bad of ['edge','late','side','merge','jump']){
   const c=view(videoTrap(bad),'H')(.6)
   assert.equal(c.duel?.[1].title,'밀착 견제',bad)
   assert.doesNotMatch([c.caution,...c.facts].join(' '),/양옆|양쪽|수비가 둘|수비 2명|근접 수비 2명/,bad)
   assert.equal(c.board.pins.filter(p=>p.title==='근접 수비').length,1,bad)
   const defending=view(videoTrap(bad),'A')(.6)
   assert.doesNotMatch([defending.good,...defending.facts].join(' '),/6m 안 2명|같이 좁히/,bad)
 }
})

test('가까운 수비 두 명과 무관한 선수들의 이전 겹침으로 압박 관찰을 모두 잃지 않는다',()=>{
 const r=videoTrap()
 const f=r.frames.find(f=>f.t===.4)
 f.p[8].splice(3,4,...f.p[6].slice(3,7))
 // Other tracks may cross briefly. The two defenders and the carrier remain distinct.
 assert.equal(view(r,'H')(.6).duel[1].title,'수비 둘 이상')
 f.p[0].splice(3,4,...f.p[6].slice(3,7))
 assert.equal(view(r,'H')(.6).duel[1].title,'밀착 견제')
})

test('압박 안내가 화면 여백과 가까운 동료 배치에 따라 다르고 다음 수를 지어내지 않는다',()=>{
 const shift=r=>{
   for(const f of r.frames){
    const p=f.p[0]
    p[8]=4
    p[4]=26
    p[6]=40
    f.b=[300,40,.75,'expert',30,4]
    f.p[5]=[6,'A','player',313,26,323,40,31.8,4]
    f.p[6][8]=10.5
   }
   return r
 }
 const edge=view(shift(videoTrap()),'H')(.6)
 assert.match(edge.caution,/터치라인/)
 assert.match(edge.facts.join(' '),/터치라인.+4\.0m/)
 const few=videoTrap('edge')
 few.frames.forEach(f=>{f.p=f.p.filter(p=>p[1]==='A'||p[0]===1)})
 const crop=view(few,'H')(.6)
 assert.match(crop.caution,/화면|보이는/)
 assert.doesNotMatch(crop.caution,/없어요|없네요|늦었|실패/)
 const full=videoTrap('edge')
 for(const f of full.frames){
  f.p.push([12,'H','player',400,260,410,280,38,28])
 }
 const c=view(full,'H')(.6)
 assert.match(c.caution,/짧게.+멀리/)
 assert.equal(c.watchFor?.line,c.caution)
 assert.equal(c.watchFor?.topic,'압박 탈출')
})

test('몸 반 개만큼 앞뒤로 겹쳤다가 한 명이 사라진 자리에서 번호를 물려받지 않는다',()=>{
  for(const offset of [.46,1.2]) {
    const record=structuredClone(demo)
    const row=record.frames.find(f=>f.t===19.5)
    const other=[...row.p.find(p=>p[0]===91)]
    other[0]=980
    other[1]='H'
    const height=other[6]-other[4]
    other[3]+=4
    other[5]+=4
    other[4]+=Math.round(offset*height)
    other[6]+=Math.round(offset*height)
    row.p.push(other)
    const actor=view(record)(19.8).board.players.find(p=>p.id===91)
    assert.equal(actor.unstable,offset<1)
  }
})

function bankPass(){
  const r=shortCombination()
  for(const f of r.frames){
    const shirt=(id,x,y)=>[id,'A','player',x*10-5,y*10-14,x*10+5,y*10,x,y]
    f.p[5]=shirt(6,35,23.5)
    f.p.push(shirt(10,54,31))
  }
  return r
}

test('직선에 수비가 있고 두 짧은 연결 모두 여유가 있을 때만 삼각 패스를 제안한다',()=>{
  const r=bankPass(),c=view(r,'H')(.6)
  assert.equal(c.phase,'삼각 패스 선택지')
  assert.equal(c.watchFor?.key,'triangle/1/2/3')
  assert.equal(c.prefer,'next')
  assert.match(c.next,/거쳐|거치|돌려/)
  assert.deepEqual(c.board.option,[[30,18],[40,18],[40,29]])
  assert.ok(!c.passIds?.length && !c.board.passes?.length)
  assert.equal(c.board.pins.filter(p=>p.kind==='option').length,2)
  assert.ok(c.facts.some(s=>s.includes('T6')&&s.includes('T3')))
  assert.ok(c.facts.some(s=>s.includes('10.0m')&&s.includes('11.0m')))
  const first=structuredClone(r)
  first.frames=first.frames.filter(f=>f.t<=.6)
  first.events=[]
  const before=view(first,'H')(.6)
  assert.equal(before.next,c.next)
  assert.deepEqual(before.board.option,c.board.option)
  assert.ok(!view(r,'A')(.6).board.option)
  assert.notEqual(view(r,'H')(.1).phase,c.phase)
  for(const change of [
    f=>f.p[5][8]=39,                          // no defender between 1 and 3
    f=>f.p[5][7]=30.4,                        // marker outside the lane
    f=>f.p[2][2]='keeper',
    f=>f.p.pop(),                             // too few opponents
    f=>f.p[1][1]='?',
    f=>f.p[5][1]='H',
    f=>f.b[3]='air',
    f=>f.ballReviewed=true
  ]){
    const test=bankPass()
    for(const f of test.frames)change(f)
    assert.notEqual(view(test,'H')(.6).watchFor?.key,c.watchFor.key,String(change))
  }
  for(const [x,y] of [[36,19.5],[40,24],[41,27],[40,18.5],[42.2,24]]){
    const test=bankPass()
    for(const f of test.frames)f.p[6].splice(7,2,x,y)
    assert.notEqual(view(test,'H')(.6).watchFor?.key,c.watchFor.key, x+' / '+y)
  }
  const hidden=bankPass()
  hidden.frames[4].p[5][1]='?'
  assert.notEqual(view(hidden,'H')(.6).watchFor?.key,c.watchFor.key)
  const lost=bankPass()
  lost.frames[3].owner=null
  lost.frames[3].p.shift()
  assert.notEqual(view(lost,'H')(.6).watchFor?.key,c.watchFor.key)
})

test('제안했던 순서로 두 패스가 모두 확인된 뒤에만 시청자에게 연결 결과를 돌려준다',async()=>{
  const {commentaryClock}=await import('../../web/watch.mjs')
  const answers=(r,start=.6)=>{
    const read=view(r,'H'),play=commentaryClock(),results=[]
    let last
    for(const {t} of r.frames)if(t>=start){
      const v=play(read(t),true,'all').view
      if(v && v!==last)results.push(v)
      last=v
    }
    return results
  }
  const r=bankPass(),entries=answers(r)
  const [q]=entries
  assert.equal(q.cue.watchFor?.key,'triangle/1/2/3')
  const result=entries.find(v=>v.cue.reply?.topic==='삼각 패스')
  assert.ok(result && result.shown>=r.events.at(-1).known)
  assert.ok(result.cue.reply.result)
  assert.equal(result.cue.reply.before.board.option.length,3)
  assert.equal(result.cue.board.passes.length,2)
  assert.ok(!result.cue.board.option)
  assert.match(result.cue[result.tone],/세 선수|삼각/)
  for(const change of [r=>r.events.pop(),r=>r.events[1].other=4,
    r=>r.frames.slice(20,26).forEach(f=>f.b=[]),
    r=>r.frames[17].state='gap',r=>r.frames[17].scene=20
  ]){
    const game=bankPass()
    change(game)
    assert.ok(!answers(game).some(v=>v.cue.reply?.topic==='삼각 패스'),String(change))
  }
  assert.ok(!answers(r,1).some(v=>v.cue.reply?.topic==='삼각 패스'))
})

test('삼각 패스를 제안하고 다른 선택이 확인되면 실제로 고른 길을 구분한다',async()=>{
  const {commentaryClock}=await import('../../web/watch.mjs')
  for(const step of [1,2]){
    const game=bankPass()
    // Let the ball go to another teammate without changing the opening positions.
    const from=step===1?.8:1.9, until=step===1?1.4:2.6
    if(step===1)game.events.pop()
    game.events.at(-1).other=4
    for(const f of game.frames)if(f.t>from){
      const a=f.p[step-1].slice(7), b=f.p[3].slice(7)
      const u=Math.min(1,(f.t-from)/(until-from))
      const [x,y]=a.map((v,i)=>v+(b[i]-v)*u)
      f.b=[x*10,y*10,1,'coordinates',x,y]
      f.owner=f.t>=until?4:null
    }
    const read=view(game,'H'),talk=commentaryClock()
    let q,reply
    for(const f of game.frames)if(f.t>=.6){
      const current=talk(read(f.t),true,'all').view
      if(f.t===.6)q=current
      if(current?.cue.reply?.topic==='삼각 패스')reply=current
    }
    assert.equal(q.cue.watchFor.key,'triangle/1/2/3')
    assert.ok(reply,String(step))
    assert.equal(reply.cue.reply.delivery.to,4)
    assert.equal(reply.cue.reply.delivery.step,step)
    const measured=reply.cue.reply.delivery.nearest
    assert.ok(measured>6)
    assert.ok(reply.cue.facts.some(s=>s.includes('받은 순간') && s.includes(measured.toFixed(1)+'m')))
    assert.match(reply.cue[reply.tone],/수비.*m/)
    assert.equal(reply.cue.reply.before.board.option.length,3)
    assert.ok(!reply.cue.board.option)
    assert.match(reply.cue[reply.tone],step===1?/첫 패스/:/두 번째|그다음/)
    assert.doesNotMatch(reply.cue[reply.tone],/짚은 순서|점선대로|실수/)
  }
})

function changingPlan({direct=false,back=false}={}){
  const r=bankPass()
  while(r.frames.length<91) {
    const last=structuredClone(r.frames[0])
    last.t=r.frames.length/10
    r.frames.push(last)
  }
  r.settings.end=r.info.duration=9
  const start=2.2,end=3.3
  Object.assign(r.events[0],{from:start,t:end,known:end+.2,other:direct?3:2})
  if(direct)r.events.pop()
  else Object.assign(r.events[1],{from:5.8,t:7,known:7.2,other:back?1:3})
  for(const f of r.frames){
    const [a,b,c]=f.p.slice(0,3)
    const progress=(s,e)=>Math.max(0,Math.min(1,(f.t-s)/(e-s)))
    if(direct){
      const u=progress(.6,start)
      a[7]+=3*u
      a[8]+=4*u
    }
    const pass=(from,to,x)=>from.slice(7).map((v,i)=>v+(to[7+i]-v)*x)
    const xy=direct?pass(a,c,progress(start,end)):f.t<5.8?
      pass(a,b,progress(start,end)):pass(b,back?a:c,progress(5.8,7))
    f.b=[xy[0]*10,xy[1]*10,1,'coordinates',...xy]
    f.owner=f.t<=start?1:f.t<end?null:direct?3:f.t<=5.8?2:f.t<7?null:back?1:3
  }
  return r
}

test('삼각 패스의 마지막 동료에게 바로 보낸 경우 확인된 이동과 한 번의 패스를 구분한다',async()=>{
  const {commentaryClock}=await import('../../web/watch.mjs')
  const trace=r=>{
    const read=view(r,'H'),talk=commentaryClock()
    const shown=r.frames.filter(f=>f.t>=.6).map(f=>talk(read(f.t),true).view)
    assert.equal(shown[0].cue.watchFor.key,'triangle/1/2/3')
    assert.equal(shown[0].cue.observation,undefined)
    return shown.find(v=>v?.cue.reply?.topic==='삼각 패스')
  }
  const v=trace(changingPlan({direct:true}))
  assert.ok(v && v.shown>=3.5)
  assert.match(v.cue[v.tone],/5.0m.*한 번에/)
  assert.equal(v.cue.reply.delivery.direct,true)
  assert.equal(v.cue.reply.delivery.matched,undefined)
  assert.equal(v.cue.board.passes.length,1)
  assert.deepEqual(v.cue.board.moves[0].at(0),[30,18])
  assert.deepEqual(v.cue.board.moves[0].at(-1),[33,22])
  const hidden=changingPlan({direct:true})
  hidden.frames[16].b=[]
  assert.ok(!trace(hidden)?.cue.reply.delivery.carried)
})

test('삼각 패스의 첫 동료가 받은 공을 돌려주면 원래 선수의 재수신을 짚는다',async()=>{
  const {commentaryClock}=await import('../../web/watch.mjs')
  const trace=r=>{
    const read=view(r,'H'),talk=commentaryClock()
    const shown=r.frames.filter(f=>f.t>=.6).map(f=>talk(read(f.t),true).view)
    assert.equal(shown[0].cue.watchFor.key,'triangle/1/2/3')
    return shown.find(v=>v?.cue.reply?.topic==='삼각 패스')
  }
  const v=trace(changingPlan({back:true}))
  assert.ok(v && v.shown>=7.2)
  assert.equal(v.cue.reply.delivery.returned,true)
  assert.equal(v.cue.reply.delivery.matched,undefined)
  assert.match(v.cue[v.tone],/처음.*돌아/)
  assert.equal(v.cue.board.passes.length,2)
  const exact=trace(changingPlan())
  assert.ok(exact?.cue.reply.delivery.matched)
  const gone=changingPlan({back:true})
  gone.frames[47].state='gap'
  assert.equal(trace(gone),undefined)
  const other=changingPlan({back:true})
  other.frames[45].owner=6
  assert.equal(trace(other),undefined)
})

function withRoom(gap) {
  const r=alternative()
  for(const f of r.frames){
    const x=40.5+Math.max(0,Math.min(1,(f.t-.5)/.9))*(gap-.5)
    f.p[7]=[8,'A','player',x*10-5,166,x*10+5,180,x,18]
  }
  return r
}

test('패스 후보와 실제로 받은 사람이 달라도 그 시점의 선택과 수비 간격을 겹쳐 본다',async()=>{
  const {commentaryClock}=await import('../../web/watch.mjs')
  const {routeOverlay}=await import('../../web/watch-map.mjs')
  for(const [gap,tone] of [[.8,'caution'],[3.2,'next'],[6,'good'],[7.7,'good']]){
    const r=withRoom(gap)
    // At confirmation, the nearest defender has already moved.
    for(const f of r.frames)if(f.t>1.4)f.p[7][7]-=1
    const read=view(r,'H')
    const start=read(.5)
    assert.equal(start.watchFor.key,'lane/1/3')
    const clock=commentaryClock()
    clock({...start,prefer:'next'})
    assert.ok(!clock(read(1.5)).cue.reply)
    const c=clock(read(1.6)).cue
    assert.equal(c.reply?.topic,'패스 후보',String(gap))
    assert.equal(c.prefer,tone)
    const d=c.reply.delivery
    assert.equal(d?.owner,1)
    assert.equal(d.to,2)
    assert.equal(d.contact,.8)
    assert.equal(d.received,1.4)
    assert.equal(d.matched,false)
    assert.ok(Math.abs(d.nearest-gap)<.001)
    assert.match(c.facts.join(' '),new RegExp('T2.*'+gap.toFixed(1)+'m'))
    if(tone==='next'){
      assert.match(c.next,/다른 동료.*3\.2m/)
      assert.doesNotMatch(c.next,/좋|실패|부족|아쉽|낫|위험|여유/)
    }
    const merged=routeOverlay(c)
    assert.deepEqual(merged?.board.option,[[30,18],[40,29]])
    assert.deepEqual(merged.board.passes,[[[30,18],[40,18]]])
    assert.match(merged.mapLabel,/제안 T1 → T3.*실제 T1 → T2/)
    assert.ok(!c.board.option)
    assert.ok(!routeOverlay(commentaryClock()(read(1.6)).cue))
  }
})

test('보이지 않던 동료나 나중에 붙은 수비를 끌어와 패스 대안의 결과를 지어내지 않는다',()=>{
  for(const edit of [
    f=>{if(f.t===.8)f.p=f.p.filter(p=>p[0]!==3)},
    f=>{if(f.t===1.4)f.p=f.p.filter(p=>p[0]!==2)},
    f=>{if(f.t===1.4)f.kitDoubts=[8]},
    f=>{if(f.t===1.4)f.p=f.p.filter(p=>p[0]<9)},
    f=>{if(f.t===1.4)f.b=[]},
  ]){
    const r=withRoom(3.2)
    r.frames.forEach(edit)
    const c=view(r,'H')(1.6)
    assert.ok(!c.answers?.some(a=>a.key==='lane/1/3'),String(edit))
  }
})

function altMove() {
  const r=alternative()
  for(const f of r.frames){
    const x=30-Math.max(0,.8-f.t)*7
    f.p[0][7]=x
    if(f.t<=.8){f.b[0]=x*10;f.b[4]=x}
  }
  return r
}

test('패스를 제안한 뒤 공을 더 몰고 다른 동료를 택하면 질문부터 패스 출발까지만 초록색으로 표시한다',async()=>{
  const {commentaryClock}=await import('../../web/watch.mjs')
  const {routeOverlay}=await import('../../web/watch-map.mjs')
  const run=(r,t=.3)=>{
    const clock=commentaryClock(),read=view(r,'H')
    clock({...read(t),prefer:'next'})
    return clock(read(1.6)).cue
  }
  const c=run(altMove())
  const overlay=routeOverlay(c)
  assert.equal(c.reply.delivery.carried,3.5)
  assert.ok(!c.reply.delivery.direct)
  assert.equal(overlay.board.moves[0].length,6)
  assert.deepEqual(overlay.board.moves[0][0],overlay.board.option[0])
  assert.deepEqual(overlay.board.moves[0].at(-1),[30,18])
  assert.match(c.facts.join(' '),/0\.5초.*3\.5m/)
  assert.equal(run(altMove(),.5).reply.delivery.carried,undefined)
  const hidden=altMove()
  hidden.frames[4].b=[]
  assert.ok(!run(hidden).reply?.delivery.carried)
})

test('수신 직후 선수가 관측 범위에서 빠져도 확인한 패스의 끝점만 실제 경로에 쓴다',async()=>{
  const {commentaryClock}=await import('../../web/watch.mjs')
  const {routeOverlay}=await import('../../web/watch-map.mjs')
  const r=withRoom(3.2)
  for(const f of r.frames)if(f.t>1.4)f.p=f.p.filter(p=>p[0]!==2)
  const read=view(r,'H'), clock=commentaryClock()
  clock({...read(.5),prefer:'next'})
  const c=clock(read(1.6)).cue
  assert.ok(!c.board.players.some(p=>p.id===2))
  assert.match(routeOverlay(c)?.mapLabel||'',/실제 T1 → T2/)
  assert.deepEqual(routeOverlay(c).board.passes.at(-1)[1],[40,18])
  assert.equal(c.reply.delivery.receipt.at,1.4)
  for(const change of [
    q=>q.reply.delivery.receipt.id=9,q=>q.reply.delivery.receipt.at=1.5,
    q=>q.reply.delivery.receipt.side='A',q=>q.reply.delivery.receipt.xy[0]=41,
    q=>q.board.players.push({id:2,side:'A',label:'T2'}),
    q=>q.board.players.push({id:2,side:'H',label:'T2',unstable:true}),
    q=>delete q.reply.delivery.receipt
  ]){
    const damaged=JSON.parse(JSON.stringify(c))
    change(damaged)
    assert.ok(!routeOverlay(damaged),String(change))
  }
})



function playedToOption(gap) {
  const r=alternative()
  for(const f of r.frames) {
    const dt=Math.max(0,Math.min(1,(f.t-.4)/1))
    const x=40+6+(gap-6)*dt
    f.p[7]=[8,'A','player',x*10-5,166,x*10+5,180,x,18]
    f.p[2]=[3,'H','player',775,326,785,340,78,34]
    f.p[4]=[5,'H','player',45,486,55,500,5,50]
  }
  return r
}
test('예상했던 동료에게 갔어도 공을 기다리는 사이 공간이 닫히면 짧게 경고한다',async()=>{
  const {commentaryClock}=await import('../../web/watch.mjs')
  for(const [gap,tone] of [[1.8,'caution'],[3.6,'good'],[8,'good']]){
    const r=playedToOption(gap), read=view(r,'H')
    const q=read(.4)
    assert.equal(q.watchFor.key,'lane/1/2')
    const clock=commentaryClock()
    clock({...q,prefer:'next'})
    const outcome=read(1.6)
    const c=clock(outcome).cue
    assert.equal(c.prefer,tone)
    assert.equal(c.reply.delivery.matched,true)
    assert.equal(c.reply.delivery.beforeGap,6)
    assert.match(c[tone],new RegExp(gap.toFixed(1)+'m'))
    assert.match(c.facts.join(' '),/제안.*6\.0m.*연결/)
    assert.ok(!commentaryClock()(outcome).cue.reply)
    if(tone==='caution'){
      assert.match(c.caution,/연결.*6\.0m.*1\.8m/)
      assert.doesNotMatch(c.caution,/실패|잘못|못했|실수|성공률/)
    }
  }
})

test('압박을 받을 때 패스 길이 예상을 짧고 길게 두 기준으로 나눠 확인한다',async()=>{
  const {commentaryClock}=await import('../../web/watch.mjs')
  const {nextChoice}=await import('../../web/watch-choice.mjs')
  const r=trap()
  const v=view(r,'H'), tick=commentaryClock(), choice=nextChoice()
  const input=t=>{
    const c=v(t)
    const frame=tick(c)
    choice.update(c,frame)
    return frame
  }
  input(.3)
  assert.deepEqual(choice.display()?.options,['짧게','길게'])
  assert.ok(choice.choose(0,.3))
  let answer
  for(let i=4;i<=47;i++) {
    const frame=input(i/10)
    if(frame.view?.cue.reply) {answer=frame.view.cue;break}
    assert.equal(choice.display()?.actual,undefined)
  }
  assert.equal(choice.display()?.agrees,true)
  assert.equal(choice.display()?.actual,0)
  assert.match(answer.facts.join(' '),/14m.*20m/)
})
