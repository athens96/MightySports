import {test} from 'node:test'
import assert from 'node:assert/strict'
import {empty} from '../web/match.mjs'
import {soccerReader} from '../web/commentary.mjs'

const row=(side,id,x,y,role='player')=>[id,side,role,10*x-5,9*y-21,10*x+5,9*y,x,y]
function movement({x=25,y=[60,54,48,44],dx=0,dy=-3,shadow=0,gk=true,length=2}={}){
 const r={
   fps:10,settings:{start:0,end:length,home:'산',away:'강',skip:[]},info:{sampleWidth:1050,sampleHeight:680},
   projection:{method:'tripod'},events:[],frames:[]
 }
 for(let i=0;i<=length*10;i++) {
   const t=i/10,p=[]
   for(const [j,v] of y.entries()){
     p.push(row('H',1+j,x+2*j+dx*t,v+dy*t))
     p.push(row('A',11+j,x+5+2*j+shadow*dx*t,v+1+shadow*dy*t))
   }
   if(gk)p.push(row('A',23,101,33,'keeper'))
   r.frames.push({t,scene:0,period:'전반',map:true,state:'play',p,b:[],owner:null})
 }
 return r
}
const sample=(o={},ed=empty())=>soccerReader()(movement(o),ed,2,'H')

test('공이 보이지 않아도 측면에서 중앙으로 모인 선수들을 반대편으로 쏠렸다고 소개하지 않는다',()=>{
 const c=sample()
 assert.equal(c.state,'소유 미확인')
 assert.equal(c.board.ball,null)
 assert.match(c.phase,/중앙/)
 assert.match(c.next,/4명.*(안쪽|중앙)/)
 assert.doesNotMatch(c.next,/쏠|공을/)
 assert.match(c.facts.join(' '),/중앙.*4명/)
 assert.equal(c.board.moves.length,4)
 assert.equal(c.passIds,undefined)
 assert.ok(c.board.pins.every(p=>p.id>=1&&p.id<=4))
})
test('좌우로 옮겨도 안쪽과 바깥쪽을 선수별로 구분한다',()=>{
 const out=sample({dy:3})
 assert.match(out.phase,/측면/)
 assert.match(out.next,/바깥|측면/)
 const mixed=sample({y:[56,50,18,11]})
 assert.doesNotMatch(mixed.next,/쏠|좁히|벌리/)
 assert.match(mixed.facts.join(' '),/중앙.*2명.*바깥.*2명/)
 assert.ok(mixed.next.includes('4명'))
})
test('동일한 상대의 대응을 양 팀으로 분리해 표출하고 가려진 선수는 분모에서 뺀다',()=>{
 const c=sample({shadow:1})
 assert.deepEqual(c.duel.map(d=>d.side),['H','A'])
 assert.match(c.duel[1].why,/4명/)
 assert.match(c.next,/상대.*4명/)
 const oppose=sample({shadow:-1})
 assert.match(oppose.duel[1].title,/반대/)
 const r=movement({shadow:1})
 r.frames[15].p=r.frames[15].p.filter(p=>p[0]!==12&&p[0]!==13)
 assert.equal(soccerReader()(r,empty(),2,'H').duel,undefined)
 const pan=movement({shadow:1})
 pan.projection.method='estimated'
 assert.ok(soccerReader()(pan,empty(),2,'H').wait)
})
test('공격 방향이 확인된 경우에만 전진·후퇴와 중앙선 통과를 말한다',()=>{
 const o={x:46,dx:4,dy:0}
 const c=sample(o)
 assert.match(c.phase,/전진/)
 assert.match(c.next,/중앙선/)
 assert.doesNotMatch(c.next,/역습|득점/)
 const unsure=sample({...o,gk:false})
 assert.match(unsure.next,/4명/)
 assert.doesNotMatch(unsure.phase+unsure.next,/전진|후퇴|우리 골|상대 골/)
 const back=sample({...o,x:32,dx:-4})
 assert.match(back.phase,/후퇴/)
 assert.match(back.next,/자기|우리|내려|뒤/)
})
test('화면 전환과 위치 가림이 단체 이동으로 이어지지 않는다',()=>{
 const r=movement()
 r.frames[14].p=r.frames[14].p.filter(p=>p[0]!==4)
 assert.ok(soccerReader()(r,empty(),2,'H').wait)
 const c=sample({},{...empty(),skip:[[1.07,1.09]]})
 assert.ok(c.wait)
})

function pregame({lead=12,hold=6,clock='40:00',starts='39:59',period='전반',missing=false,drift=false,goal=false}={}){
 const r=movement({length:lead+hold+2,dy:0})
 r.settings.ocr=true
 const begin=lead+hold
 for(const f of r.frames){
   const t=f.t
   if(t<lead){
      f.p=[]
      f.state='off'
      f.map=false
      f.period=''
      continue
   }
   f.period=period
   for(const p of f.p.slice(0,8))if(p[1]==='H')p[8]+=(t-lead<12?-3*(t-lead):-36+2*(t-lead-12))
   if(t>=lead+2 && !missing){
     f.clock=t<begin?clock:starts
     f.clockAt=t<begin?lead+2:begin
   }
   if(drift){
     const x=52.5+Math.max(0,t-begin)*7
     f.b=[x*10,340,.8,'expert',x,34]
   }
 }
 if(goal)r.events=[{t:lead+.4,known:lead+1,type:'score',source:'caption',score:[0,0],id:'s'}]
 return r
}

test('긴 경기 소개 뒤 첫 전광판이 늦어도 선수 입장을 전술로 소개하지 않는다',()=>{
 const r=pregame({goal:true}),v=soccerReader(),ed=empty()
 const shown=t=>v(r,ed,t)
 assert.match(shown(13.9).wait,/시작/)
 const c=shown(16.8)
 assert.match(c.wait,/킥오프/)
 assert.deepEqual(c.score,[0,0])
 assert.ok(!c.board && !c.next && !c.point)
 assert.equal(c.clock,'전반 40:00')
 assert.doesNotMatch(shown(18).wait||'',/킥오프|시작/)
 assert.doesNotMatch(shown(18).phase||'',/이동|전진/)
 assert.equal(shown(18).start,18)
 assert.deepEqual(shown(18).score,[0,0])
 assert.ok(shown(19.7).phase)
 assert.match(shown(17.99).wait,/킥오프/)
 assert.equal(ed.skip.length,0)
})
test('경기 전 0분에서 40분으로 재설정되면 첫 카운트 변화를 기다린다',()=>{
 const r=pregame()
 for(const f of r.frames)if(f.t>=14&&f.t<15)f.clock='00:00'
 else if(f.t>=15&&f.t<18)f.clockAt=15
 const v=soccerReader(),ed=empty()
 assert.match(v(r,ed,17.9).wait,/킥오프/)
 assert.doesNotMatch(v(r,ed,18).wait||'',/킥오프/)
 const trimmed={...r,frames:r.frames.filter(f=>f.t<=17.9)}
 assert.deepEqual(soccerReader()(trimmed,ed,17.9),v(r,ed,17.9))
})
test('전반 추가 시간은 계속 읽고 후반 재배치부터 새 킥오프를 확인한다',()=>{
 const r=pregame({lead:0,hold:12,starts:'40:00',drift:true})
 for(const f of r.frames) {
  if(f.t<7)Object.assign(f,{clockAt:f.t<3?0:3,clock:f.t<3?'00:02':'00:00',period:'전반'})
  else Object.assign(f,{period:'후반',clockAt:f.t<12?7:12})
 }
 const read=soccerReader(),ed=empty()
 const play=read(r,ed,5.5)
 assert.ok(play.phase)
 const setup=read(r,ed,9.4)
 assert.match(setup.wait,/킥오프/)
 assert.match(setup.situation,/후반/)
 assert.equal(setup.phase,undefined)
 assert.doesNotMatch(read(r,ed,13.2).wait||'',/킥오프|시작/)
})
test('시간 표기가 없는 중계는 장기간 정지시키지 않고, 이미 진행 중인 짧은 장면은 즉시 읽는다',()=>{
 const short=movement()
 short.settings.ocr=true
 const mid=pregame({lead:0,clock:'20:00',hold:4})
 for(const r of [short,mid])assert.ok(soccerReader()(r,empty(),2,'H').phase)
 const unknown=pregame({missing:true,hold:24})
 assert.match(soccerReader()(unknown,empty(),35,'H').phase,/이동/)
})
test('새 전반·후반의 시계가 바뀌기 전에 사라진 공 하나로 대기를 끝내지 않는다',()=>{
 const r=pregame({drift:true,starts:'40:00'})
 for(let i=0;i<r.frames.length;i++)if(i%20)r.frames[i].b=[]
 assert.match(soccerReader()(r,empty(),19.5).wait,/킥오프/)
})

test('경기 소개 중 몇 프레임만 잡힌 잔디 때문에 입장 대기를 건너뛰지 않는다',()=>{
 const r=pregame({lead:36})
 for(const f of r.frames)if(f.t===13 || f.t===14 || f.t===14.1||f.t===14.2){
    f.p=structuredClone(r.frames[360].p)
    f.map=true
    f.state='play'
 }
 const x=soccerReader()(r,empty(),37.7)
 assert.match(x.wait,/시작/)
})

function staticBall({x=105.32,y=31.69,source='coordinates',quality=.65,length=3,method='coordinates',touch=false,jitter=0}={}){
 const r=movement({length,dy:-3})
 r.projection.method=method
 for(const f of r.frames){
   const u=x+jitter*Math.cos(7*f.t)
   if(touch){
     const p=f.p[0]
     p[7]=u;p[8]=y
     f.owner=p[0]
   }
   f.b=[u*10,y*9,quality,source,u,y]
 }
 return r
}

test('경기장 밖에 고정된 공 위로 전진이나 공격 방향을 띄우지 않는다',()=>{
 const r=staticBall(),ed=empty(),read=soccerReader()
 const idle=read(r,ed,2)
 assert.equal(idle.idle,'outside')
 assert.match(idle.situation,/라인 밖|경기장 밖/)
 assert.ok(!idle.board && !idle.phase && !idle.next && !idle.direction && !idle.point)
 assert.doesNotMatch(idle.situation,/득점|골|종료|파울/)
 assert.equal(read(r,ed,.3).idle,undefined)
 assert.equal(read(r,ed,.7).idle,undefined)
 r.frames[22].b[4]=101.2
 assert.notEqual(read(r,ed,2.2).idle,'outside')
})
test('정지 좌표로 인한 가짜 지원을 줄이고 공을 지키는 장면과 구분한다',()=>{
 const x=sampleAt(staticBall({x:20,y:32,touch:true}))
 assert.equal(x.idle,'still')
 assert.match(x.situation,/멈춰|같은 위치/)
 assert.doesNotMatch(x.situation,/반칙|프리킥/)
 const moving=sampleAt(staticBall({x:20,y:32,touch:true,jitter:.18}))
 assert.ok(!moving.idle)
 const keeper=staticBall({x:15,y:32,touch:true,jitter:.08})
 keeper.frames.forEach(f=>f.p[0][2]='keeper')
 assert.ok(!sampleAt(keeper).idle)
})
function sampleAt(r,at=2,ed=empty()){
 return soccerReader()(r,ed,at,'H')
}
test('화면이 바뀌거나 가려진 좌표, 흐름으로 보완한 공은 정지 판정에 섞지 않는다',()=>{
 for(const n of ['cut','missing','air','flow','manual','confidence','skip']){
   const r=staticBall()
   const f=r.frames[16],ed=empty()
   if(n==='cut')f.scene=1
   if(n==='missing')f.b=[]
   if(n==='skip')ed.skip=[[1.52,1.54]]
   if(n==='confidence')f.b[2]=.04
   if(['air','flow','manual'].includes(n))f.b[3]=n
   assert.ok(!sampleAt(r,2,ed).idle,n)
 }
 const untrusted=staticBall({method:'automatic',source:'expert'})
 assert.ok(!sampleAt(untrusted).idle)
})
test('좌표 공급자가 없는 중계에서 공이 느리다고 경기 중단을 단정하지 않는다',()=>{
 const r=staticBall({x:20,y:34,touch:true,method:'tripod',source:'expert'})
 assert.equal(sampleAt(r).idle,undefined)
})

test('골문 앞에서 골키퍼가 공을 받으러 오는 동안 생기는 짧은 좌표 정지를 기다린다',()=>{
 const r=staticBall({x:96.1,y:33,length:3})
 for(const f of r.frames) {
  const p=f.p.find(p=>p[2]==='keeper')
  p[7]=98.6-.75*f.t
  p[8]=33.8
 }
 assert.ok(!sampleAt(r,1.6).idle)
 assert.equal(sampleAt(r,2.3).idle,'still')
})

function countdown({values=[4,3,2,1,0,0,0],start=0,period='전반',length=12}={}){
  const r=movement({length})
  r.settings.ocr=true
  for(const f of r.frames){
    const i=Math.min(Math.floor(f.t-start),values.length-1)
    if(i>=0)Object.assign(f,{clock:'00:'+String(values[i]).padStart(2,'0'),clockAt:start+i,period})
  }
  return r
}

test('줄어들던 전반 시계가 두 번 0이면 퇴장하는 선수에게 작전을 주문하지 않는다',()=>{
  const r=countdown(), read=soccerReader(), ed=empty()
  assert.ok(read(r,ed,4.9).phase)
  const c=read(r,ed,6.8)
  assert.equal(c.wait,'전반 재개 확인 중')
  assert.equal(c.clock,'전반 00:00')
  assert.equal(c.board,undefined)
  assert.ok(!c.next && !c.phase && !c.point)
  assert.match(c.situation,/추가 시간/)
  assert.equal(read(r,ed,10.4).wait,c.wait)
  const partial={...r,frames:r.frames.filter(f=>f.t<=6.8)}
  assert.deepEqual(read(r,ed,6.8),soccerReader()(partial,ed,6.8))
  assert.equal(ed.skip.length,0)
  assert.ok(read(r,ed,3.4).phase)
})

test('시계가 증가했거나 0 자막을 복사했거나 중간에 화면이 끊겼으면 전반 종료로 보지 않는다',()=>{
  for(const values of [[4,3,2,1,0],[1,2,3,4,0,0],[2,2,2,2,0,0],[18,15,14,13,0,0]]){
    const r=countdown({values})
    assert.ok(soccerReader()(r,empty(),6.2).phase,String(values))
  }
  for(const change of [r=>r.frames[43].state='gap', r=>r.settings.skip.push([4.4,4.5]),
    r=>{for(const f of r.frames)if(f.t>=4.6)f.scene=1}]){
    const r=countdown()
    change(r)
    assert.notEqual(soccerReader()(r,empty(),6.2).wait,'전반 재개 확인 중')
  }
})

test('실제 추가 시간 플레이와 후반 재개를 따로 확인한다',()=>{
  const r=countdown()
  for(const f of r.frames)if(f.t>=6){
    const x=52.5+9*(f.t-6)
    f.b=[x*10,340,.87,'expert',x,34]
  }
  const read=soccerReader(),ed=empty()
  assert.equal(read(r,ed,6.1).wait,'전반 재개 확인 중')
  assert.notEqual(read(r,ed,7.2).wait,'전반 재개 확인 중')
  const half=countdown()
  for(const f of half.frames)if(f.t>=8)Object.assign(f,{period:'후반',
    clock:f.t>=10?'39:59':'40:00',clockAt:f.t>=10?10:8})
  assert.match(read(half,ed,9.1).wait,/킥오프/)
  assert.doesNotMatch(read(half,ed,10.5).wait||'',/킥오프|전반 재개/)
  const late=countdown()
  for(const f of late.frames)if(f.t>=9)Object.assign(f,{period:'후반',clock:'39:55',clockAt:9})
  assert.doesNotMatch(read(late,ed,10).wait||'',/킥오프|전반 재개/)
})

test('전반 0분 정지 직후에는 복기를 띄우지 않고 대기가 이어질 때만 제안한다',()=>{
  const r=countdown({length:20}), read=soccerReader(), ed=empty()
  for(const f of r.frames)if(f.t>=13)Object.assign(f,{period:'후반',
    clock:f.t<17?'40:00':'39:59',clockAt:f.t<17?13:17})
  assert.equal(read(r,ed,5.5).reviewPeriod,undefined)
  assert.equal(read(r,ed,10).reviewPeriod,'전반')
  assert.equal(read(r,ed,15).reviewPeriod,'전반')
  assert.equal(read(r,ed,17.2).reviewPeriod,undefined)
  assert.equal(read(r,ed,4).reviewPeriod,undefined)
  const start=pregame({hold:10})
  assert.equal(read(start,ed,19).reviewPeriod,undefined)
  const ad=countdown()
  ad.frames[96].state='off'
  assert.equal(read(ad,ed,9.6).reviewPeriod,undefined)
})

test('복기를 읽는 동안 같은 중계 자막의 짧은 확대는 유지하고 광고와 끊긴 화면에서는 닫는다',()=>{
  for(const state of ['close','off','black','gap']){
    const r=countdown()
    for(const f of r.frames)if(f.t>=9.4)Object.assign(f,{state,sameBoard:true})
    assert.equal(soccerReader()(r,empty(),10).reviewPeriod,state==='close'?'전반':undefined,state)
    r.frames[99].scene=8
    assert.equal(soccerReader()(r,empty(),10).reviewPeriod,undefined)
  }
})

function wipeSample() {
  const r=movement({length:20})
  r.frames[45].broadcastWipe=true
  return r
}
test('같은 리그 로고를 몰라도 경기 후 전환 신호가 있을 때만 조언을 잠시 보류한다',()=>{
  const r=wipeSample(),read=soccerReader(),ed=empty()
  assert.ok(read(r,ed,4.4).phase)
  const hold=read(r,ed,5.8)
  assert.match(hold.wait,/리플레이/)
  assert.match(hold.situation,/가능/)
  assert.ok(!hold.board && !hold.next && !hold.point)
  assert.equal(ed.skip.length,0)
  const part={...r,frames:r.frames.filter(f=>f.t<=5.8)}
  assert.deepEqual(hold,soccerReader()(part,ed,5.8))
  assert.match(read(r,ed,14.4).wait,/리플레이/)
  assert.doesNotMatch(read(r,ed,14.5).wait||'',/리플레이/)
  assert.ok(read(r,ed,17).phase)
  assert.ok(read(r,ed,4).phase)
  assert.equal(r.settings.skip.length,0)
})

test('다음 전환이나 입력 중단 뒤에는 기다림을 끝내고 재방송과 새 경기의 움직임을 합치지 않는다',()=>{
  for(const stop of ['wipe','gap','cut']){
    const r=wipeSample(),read=soccerReader(),ed=empty()
    if(stop==='wipe')r.frames[81].broadcastWipe=true
    else if(stop==='gap')r.frames[81].state='gap'
    else for(const f of r.frames)if(f.t>=8.1)f.scene=2
    assert.match(read(r,ed,8).wait,/리플레이/)
    const c=read(r,ed,8.2)
    if(stop==='cut')assert.match(c.wait,/리플레이/)
    else {
      assert.doesNotMatch(c.wait||'',/리플레이/)
      assert.ok(!c.phase || c.start>=8.1)
      assert.ok(read(r,ed,10.2).phase)
    }
  }
})

test('앞서 경기한 근거가 없는 신호와 좌표 파일, 사용자 제외 구간은 리플레이를 추정하지 않는다',()=>{
  for(const kind of ['early','empty','solo','cut','ignored','coords','other']){
    const r=wipeSample(), ed=empty()
    if(kind==='ignored')ed.skip=[[4.45,4.55]]
    if(kind==='coords')r.projection={method:'coordinates'}
    if(kind==='early')r.frames=r.frames.slice(44)
    if(kind==='other')r.frames[45].broadcastWipe='true'
    for(const f of r.frames)if(f.t<4.5){
      if(kind==='empty')f.p=[]
      if(kind==='solo')f.p=f.p.filter(p=>p[1]==='H')
      if(kind==='cut' && f.t>4)f.state='gap'
    }
    assert.doesNotMatch(soccerReader()(r,ed,6.7).wait||'',/리플레이/,kind)
  }
})

test('팀 색을 배우기 전이라도 보정된 경기장에 여러 선수가 퍼져 있었으면 전환 효과를 판독한다',()=>{
  for(const issue of ['none','narrow','few','onlyOne','unmapped','crowd']){
    const r=wipeSample()
    for(const f of r.frames)if(f.t<4.5){
      f.map=issue!=='unmapped'
      f.p=[]
      const n=issue==='few'?5:12
      for(let i=0;i<n;i++)f.p.push(row(issue==='onlyOne'?'H':'?',i+1,20+(issue==='narrow'?1:4)*i,15+i%3*8,
          issue==='crowd'?'ref':'player'))
    }
    assert.equal(soccerReader()(r,empty(),6).wait==='리플레이 전환 추정',issue==='none',issue)
  }
})
