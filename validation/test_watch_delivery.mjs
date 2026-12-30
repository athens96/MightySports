import test from 'node:test'
import assert from 'node:assert/strict'
import {foot,read} from '../tests/fixtures.mjs'
import {delivered} from './watch_delivery.mjs'

function deliveredGoal() {
  const doc=JSON.parse(read(foot,'demo.json'))
  const {frames,events,edits,...header}=doc
  const goal=events.find(e=>e.type==='goal')
  const seq=[13,13.3,13.5,13.7].map((t,i)=>{
    const size=frames.filter(r=>r.t<=t).length
    const delta=i===0?{...header,events:[]}:
      i===2?{events:[{...goal,player:''}]}:i===3?{events:[goal]}:{}
    return {at:frames[size-1].t,wall:i*.1,size,delta}
  })
  const record={...header,frames:frames.slice(0,seq.at(-1).size),events:[goal]}
  return {record,seq}
}

test('현재 시각에 확인된 사건이라도 전송이 늦으면 실제 수신 이후에만 득점 해설을 보여준다',()=>{
  const {record,seq}=deliveredGoal()
  const result=delivered(record,seq)
  assert.equal(result.errors,0)
  assert.equal(result.corrections,1)
  assert.equal(result.goals.length,1)
  assert.equal(result.goals[0].shown,seq[2].at)
  assert.ok(result.different>=1)
  assert.ok(result.deliveryDelay[1]>0)
})

test('도착할 수 없는 시각과 프레임은 검증에서 오류가 된다',()=>{
  const {record,seq}=deliveredGoal()
  assert.throws(()=>delivered(record,seq.slice(0,-1)),/Partial/)
  seq[0].delta.events=record.events
  assert.ok(delivered(record,seq).errors)
  seq[0].size++
  assert.throws(()=>delivered(record,seq),/future/)
})

test('6Hz에서 밀리초로 반올림한 자막은 수신해도 실제 공개 전까지 없는 것과 같아야 한다',()=>{
 const {record,seq}=deliveredGoal()
 const event={id:'c0',source:'caption',type:'score',side:'?',score:[2,3],known:13.5,t:13}
 record.events=[event]
 const packet=seq[2]
 packet.at=13.4997
 record.frames[packet.size-1].t=packet.at
 packet.delta.events=seq[3].delta.events=[event]
 const stats=delivered(record,seq)
 assert.equal(stats.errors,0)
 assert.equal(stats.pendingStamp,1)
 assert.equal(stats.deliveryDelay[.5],0)
 event.known=13.501
 assert.equal(delivered(record,seq).errors,1)
 event.known=13.5
 event.source='motion'
 assert.equal(delivered(record,seq).errors,1)
})

test('관중이 팀 색을 지정한 시각부터만 색상을 고정하고 오판과 명암 차이는 구분한다',()=>{
  const {record,seq}=deliveredGoal()
  seq[1].delta.colors=['#789ffe','#da2545']
  seq[2].delta.colors=['#72a2fd','#d12650']
  record.colors=seq[3].delta.colors=['#5e8aa1','#ce4869']
  const plain=delivered(record,seq)
  assert.equal(plain.displayChanges,3)
  assert.equal(plain.confirmed,undefined)
  const fixed=delivered(record,seq,'',seq[1].at)
  assert.equal(fixed.displayChanges,1)
  assert.equal(fixed.sourceChanges,3)
  assert.equal(fixed.confirmed,seq[1].at)
  assert.equal(fixed.errors,0)
  assert.equal(fixed.bannerDifference,fixed.appearanceOnly+fixed.dialogueMismatch)
  assert.ok(fixed.dialogueMismatch>=1)
  assert.throws(()=>delivered(record,seq,'',Infinity),/confirmation/)
})

test('새 공유 기록의 팀 색 보정 이력은 뒤로 변경되거나 먼저 도착하면 안 된다',()=>{
  const {record,seq}=deliveredGoal()
  const initial={t:seq[1].at,colors:['#873b4f','#d6e4ca']}
  const settled={t:seq[3].at,colors:['#933642','#eeeeee']}
  const changes=[initial,settled]
  record.kitHistory=changes
  for(const packet of seq)packet.delta.kitHistory=changes.filter(q=>q.t<=packet.at)
  const state=delivered(record,seq)
  assert.equal(state.displayChanges,2)
  assert.equal(state.paletteMismatch,0)
  assert.equal(state.errors,0)
  seq[2].delta.kitHistory=[{...initial,colors:settled.colors}]
  const wrong=delivered(record,seq)
  assert.equal(wrong.paletteMismatch,1)
  assert.ok(wrong.errors)
  seq[2].delta.kitHistory=changes
  assert.ok(delivered(record,seq).errors)
})

test('실제로 띄운 문장만 세고 답변마다 처음 보여 준 질문과 양쪽 비교 화면을 보존한다',()=>{
  const {edits,frames,events,...header}=JSON.parse(read(foot,'demo.json'))
  const record={frames,events,...header}
  const seq=frames.map(({t},i)=>({at:t,wall:t,size:i+1,delta:{
    ...(!i?header:{}),events:events.filter(e=>(e.known??e.t)<=t)
  }}))
  const counts=delivered(record,seq)
  assert.equal(counts.errors,0)
  assert.equal(Object.values(counts.tones).reduce((a,b)=>a+b,0),counts.calls)
  assert.ok(counts.tones.good && counts.tones.caution && counts.tones.next)
  const one=counts.replies.find(v=>v.topic==='되돌릴 패스')
  assert.equal(one.asked,19)
  assert.ok(one.asked<one.known && one.known<=one.shown && one.paired)
  assert.match(one.question,/바로 돌려줄/)
  assert.ok(one.answer.length)
  assert.equal(counts.replies.filter(v=>v.asked===19).length,1)
})
