import {test} from 'node:test'
import assert from 'node:assert/strict'
import {empty} from '../web/match.mjs'
import {soccerReader} from '../web/commentary.mjs'
import {commentaryClock} from '../../web/watch.mjs'

function openField() {
  const shape=[['H',34,33],['H',41,28],['H',50,37],['H',55,12],
    ['A',54,26],['A',44,31],['A',46,13],['A',43,58],['H',2,30,'keeper']]
  const players=shape.map(([s,x,y,k='player'],i)=>[i+1,s,k,x*10-4,y*10-19,x*10+4,y*10,x,y])
  const frames=Array.from({length:41},(_,i)=>({
    period:'전반',scene:5,t:i/10,state:'play',map:true,owner:null,p:structuredClone(players),b:[]
  }))
  return {
    fps:10,projection:{method:'coordinates'},events:[],frames,
    settings:{start:0,end:4,home:'노랑',away:'파랑',skip:[]},
    info:{sampleWidth:1050,sampleHeight:680,duration:4}
  }
}

test('점유 없이 직접 열어 본 배치는 같은 구역에 계속 보인 필드 선수만 센다',()=>{
  const r=openField(), read=soccerReader(),ed=empty(),clock=commentaryClock()
  const first=read(r,ed,.3)
  assert.ok(!first.layout)
  const c=read(r,ed,1)
  assert.equal(c.key,'loose')
  assert.ok(c.wait)
  const z=c.layout
  assert.ok(z?.passive)
  assert.equal(z.side,'H')
  assert.equal(z.phase,'중앙 배치 · 3 대 2')
  assert.deepEqual(z.duel.map(q=>q.side),['H','A'])
  assert.deepEqual(z.board.band.players,[1,2,3,5,6])
  assert.equal(z.board.owner,undefined)
  assert.ok(!z.board.ball)
  assert.ok(!z.board.option)
  assert.ok(!z.tactics)
  assert.equal(z.at,1)
  assert.match(z.source,/소유 미확인/)
  assert.match(z.guide,/화면/)
  assert.ok(z.next)
  const reverse=read(r,ed,1,'A').layout
  assert.equal(reverse.phase,'중앙 배치 · 2 대 3')
  assert.deepEqual(reverse.duel.map(q=>q.side),['A','H'])
  assert.ok(reverse.caution)
  for(const f of r.frames) {
    const playing=clock(read(r,ed,f.t))
    assert.ok(!playing.view && !playing.recent.length,'배치를 자동 해설이나 하이라이트로 내보내지 않음')
  }
})
test('새로 들어온 선수로 숫자를 부풀리지 않고 가림·이름표 변경·경기장 밖을 구분한다',()=>{
  for(const change of [
    p=>p.p.splice(2,1),
    p=>p.p[2][1]='A',
    p=>p.p[2][8]=57,
    p=>p.p[2][8]=83,
    p=>p.p[2][0]=71,
    p=>p.p[2][2]='keeper'
  ]) {
    const r=openField()
    change(r.frames[8])
    const z=soccerReader()(r,empty(),1).layout
    assert.ok(z)
    assert.deepEqual(z.board.band.players,[1,2,5,6])
    assert.equal(z.phase,'중앙 배치 · 2 대 2')
    assert.ok(!z.caution && !z.good)
  }
})
test('광고·되감기·구간 제외·촬영 전환·희박한 관측을 건너뛰어 대형을 추정하지 않는다',()=>{
  for(const apply of [
    r=>r.frames[8].state='off',r=>r.frames[9].scene++,r=>r.frames[9].period='후반',
    r=>r.frames[7].map=false,r=>r.frames[10].p.splice(1,2),r=>r.projection.method='automatic',
    (r,ed)=>ed.skip.push([.76,.79])
  ]) {
    const r=openField(),ed=empty()
    apply(r,ed)
    const read=soccerReader()
    read(r,ed,2)
    assert.ok(!read(r,ed,1).layout)
  }
})
test('강한 전술이나 실제 소유가 관측되면 구역 인원은 그 해설을 대체하지 않는다',()=>{
  const r=openField()
  for(const f of r.frames){
    f.owner=1
    f.b=[340,330,.88,'expert',34+Math.sin(f.t)*.5,33]
  }
  const c=soccerReader()(r,empty(),1)
  assert.equal(c.board.owner,1)
  assert.ok(!c.layout)
})

test('카메라에서 빠진 선수가 있을 수 있으면 인원수 우열 대신 같은 상대와의 거리 변화를 짚는다',()=>{
 for(const attack of ['H','A']){
  for(const closer of [true,false]){
   const r=openField()
   r.projection.method='tripod'
   for(const f of r.frames){
     const u=Math.min(f.t,1)
     const x=41+(closer?1-u:u)*5
     const p=f.p.find(p=>p[0]===6)
     p[3]=x*10-4
     p[5]=x*10+4
     p[7]=x
   }
   const c=soccerReader()(r,empty(),1,attack)
   const v=c.layout
   assert.ok(v?.pair)
   assert.equal(v.pair.kind,closer?'closing':'opening')
   assert.equal(v.side,attack)
   assert.equal(v.pair.a,attack==='H'?2:6)
   assert.equal(v.pair.b,attack==='H'?6:2)
   assert.deepEqual(v.board.band.players,[v.pair.a,v.pair.b])
   assert.ok(!v.good&&!v.caution)
   assert.doesNotMatch(JSON.stringify(v),/\d 대 \d|더 많|비어 있/)
   assert.match(v.phase,closer?/좁|접근/:/벌어/)
   assert.ok(v.facts.some(s=>s.includes('→')))
   assert.ok(v.board.moves.length)
   assert.ok(c.wait)
  }
 }
})
test('가려진 선수가 있는 영상에서는 박스가 보이는 인원만으로 수적 우세를 추론하지 않는다',()=>{
 const r=openField()
 r.projection.method='automatic'
 for(const f of r.frames)f.fieldLines=true
 const z=soccerReader()(r,empty(),1).layout
 assert.ok(z?.pair)
 assert.equal(z.pair.kind,'nearby')
 assert.ok(!z.good && !z.caution && z.next)
 assert.doesNotMatch(z.phase,/\d 대 \d/)
 assert.ok(!z.board.moves?.length)
 assert.ok(z.facts.some(f=>f.includes('화면 밖')))
})

test('두 선수의 비교 구간에 제삼자와 겹친 흔적이 있으면 다른 조합을 찾거나 보류한다',()=>{
 for(const offset of [0,2,8]) {
   const r=openField()
   r.projection.method='tripod'
   const row=r.frames[10-offset]
   const copy=row.p.find(p=>p[0]===2).slice()
   copy[0]=86
   copy[1]='?'
   copy[7]=68
   row.p.push(copy)
   const z=soccerReader()(r,empty(),1).layout
   if(offset<=2)assert.ok(!z || z.pair.a!==2)
   else if(z?.pair.a===2)assert.ok(z.start>.2)
 }
})
