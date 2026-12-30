import test from 'node:test'
import assert from 'node:assert/strict'
import {person as p,frame as f,ball,record} from './court-helpers.mjs'
import {CourtHistory} from '../web/court-analysis.mjs'
import {courtWatch} from '../web/court-watch.mjs'
import {commentaryClock} from '../web/watch.mjs'
import {routeOverlay} from '../web/watch-map.mjs'
function basket(to='A2',x=23) {
 const frames=[]
 for(let i=0;i<=47;i++){
   const players=[p('A1',17,7.5),p('A2',22,12),p('A3',22,2),p('A4',27,8),p('A5',12.6,4),
       p('B1',16,8),p('B2',x,12),p('B3',25.3,3),p('B4',26,8),p('B5',12.9,4)]
   const step=(i-28)/4
   frames.push(f(i/10,players,step<=0?'A1':step>=1?to:null,
     step>0&&step<1?ball(17+5*step,7.5+(to==='A2'?4.5:-5.5)*step):null))
 }
 return new CourtHistory(record(frames))
}

function replay(h,modify=c=>c){
 const clock=commentaryClock()
 let question,reply
 for(const row of h.frames) {
   const cue=modify(courtWatch(h,row.t))
   const {view}=clock(cue)
   if(!view)continue
   if(view.cue.watchFor?.topic==='패스 후보')question??=view.cue
   if(view.cue.reply)reply??=view
   if(row.t<3.3)assert.equal(view.cue.reply,undefined)
 }
 return {question,reply}
}

test('농구 패스 제안과 다른 선수가 받으면 그 선수와 당시 수비 간격을 짚는다',()=>{
 const {question,reply}=replay(basket())
 assert.match(question.next,/A3/)
 assert.ok(reply)
 const c=reply.cue,d=c.reply.delivery
 assert.equal(d.owner,'A1')
 assert.equal(d.to,'A2')
 assert.equal(d.matched,false)
 assert.equal(d.nearest,1)
 assert.equal(c.reply.at,.1)
 assert.equal(c.reply.before.board.owner,'A1')
 assert.equal(c.at,3.3)
 assert.equal(reply.tone,'next')
 assert.ok(c.reply.result)
 assert.match(c.next,/다른.*A2.*1\.0m/)
 const diagram=routeOverlay(c)
 assert.match(diagram.mapLabel,/제안 A1 → A3.*실제 A1 → A2/)
 assert.deepEqual(diagram.board.passes,[[[17,7.5],[22,12]]])
 assert.deepEqual(diagram.board.option,[[17,7.5],[22,2]])
 assert.ok(!c.board.option && !c.board.overlay)
})
test('제안한 동료에게 간 농구 패스도 두 순간의 경로를 비교한다',()=>{
 const {reply}=replay(basket('A3'))
 assert.ok(reply)
 const c=reply.cue
 assert.equal(c.reply.delivery.matched,true)
 assert.equal(c.reply.delivery.to,'A3')
 assert.ok(c.good && !c.caution)
 assert.deepEqual(routeOverlay(c).board.passes,[[[17,7.5],[22,2]]])
})

test('다른 소유 구간이나 다른 팀으로 넘어가면 처음 질문과 묶지 않는다',()=>{
  for (const edit of [
    c=>{if(c.answers)for(const a of c.answers)a.since=2},
    c=>{if(c.answers)c.side='B'},
    c=>{if(c.answers)c.scene=2},
    c=>{if(c.t===.5)c.wait='제외한 구간'},
    c=>{if(c.watchFor)c.watchFor={...c.watchFor,alternate:null}}
  ])assert.equal(replay(basket(),c=>{edit(c);return c}).reply,undefined,edit.toString())
})
test('받은 선수가 사라지거나 좌표 범위가 다르면 농구 경로를 억지로 겹치지 않는다',()=>{
 const c=replay(basket()).reply.cue
 for (const change of [
  q=>q.board.owner='A3', q=>q.reply.delivery.received=.06,
  q=>q.board.passes[0][1][1]=15.2, q=>q.reply.delivery.matched=true,
  q=>q.board.players.find(p=>p.id==='A2').side='B'
 ]) {
   const altered=structuredClone(c)
   change(altered)
   assert.equal(routeOverlay(altered),undefined)
 }
})

test('검증 로그의 답변은 실제 제안과 수신 좌표까지 다시 확인한다',async()=>{
 const {observedHoops}=await import('../validation/watch_hoops.mjs')
 const rows=observedHoops([basket().record])
 const item=rows.calls.find(c=>c.topic==='패스 후보')
 assert.ok(item)
 assert.deepEqual(item.receiver,{asked:.1,picked:'A3',same:false,overlay:true,metres:1,
   proposed:Math.hypot(25.3-22,1),chosen:1})
 assert.equal(rows.stats.flags,0)
})

function changeFrames(transform) {
 const r=structuredClone(basket().record)
 for (const row of r.frames) {
   const at=id=>row.players.find(p=>p.id===id)
   transform(at,row)
   if (row.contact) Object.assign(row.ball,{x:at(row.contact.id).x,y:at(row.contact.id).y})
 }
 return new CourtHistory(r)
}
test('경계 밖의 공 소유자나 동료에게 코트 안 패스 조언을 붙이지 않는다',()=>{
 for(const code of ['A1','A3']){
   const h=changeFrames(at=>{at(code).y=-.3})
   const c=courtWatch(h,.2)
   assert.ok(!c.watchFor || c.watchFor.recipient!== 'A3',code)
   assert.ok(!c.board?.option || c.board.option.every(([x,y])=>x>=0 && x<=28 && y>=0 && y<=15))
   if(code==='A1')assert.ok(!c.watchFor && !c.good && !c.caution)
 }
 const stepOut=changeFrames((p,row)=>{if(row.t>=2 && row.t<=2.9)p('A1').y=15.2})
 assert.equal(replay(stepOut).reply,undefined)
})
test('처음 조언과 실제 패스 사이 공을 지키고 이동했다면 경로를 겹쳐 본다',()=>{
 const h=changeFrames((at,f)=>{
   const dx=Math.max(0,Math.min(3.8,(f.t-.3)*1.6))
   at('A1').x+=dx
   at('B1').x+=dx
   if(f.t>2.8&&f.t<3.2)f.ball.x=20.8+1.2*(f.t-2.8)/.4
 })
 const {reply}=replay(h)
 assert.ok(reply)
 const d=reply.cue.reply.delivery, shown=routeOverlay(reply.cue)
 assert.ok(Math.abs(d.carried-3.8)<.01)
 assert.deepEqual(shown.board.moves[0][0],shown.board.option[0])
 assert.deepEqual(shown.board.moves[0].at(-1),shown.board.passes[0][0])
 assert.match(shown.mapLabel,/공을 (지니고|몰고) 이동/)
 assert.match(reply.cue.facts.join(' '),/위치 변화 3\.8m/)
})

test('원래 후보를 수비가 따라붙은 뒤 다른 동료를 찾은 선택과 그 반대를 구분한다',()=>{
 const box=changeFrames((p,f)=>{
   const x=Math.min(1,Math.max(0,(f.t-.4)/2))
   p('B3').x=25.3-2.7*x
   p('B2').x=23+2*x
 })
 const win=replay(box).reply
 assert.ok(win)
 assert.equal(win.tone,'good')
 assert.match(win.cue.good,/다른.*3\.0m/)
 assert.match(win.cue.facts.join(' '),/패스 출발.*제안.*1\.2m.*실제.*3\.0m/)
 const tight=replay(basket()).reply
 assert.match(tight.cue.facts.join(' '),/패스 출발.*제안.*3\.4m.*실제.*1\.0m/)
 assert.match(tight.cue.next,/짚은.*3\.4m/)
 const partial=replay(changeFrames((p,f)=>{f.players.pop()})).reply
 assert.equal(partial.tone,'next')
 assert.ok(!partial.cue.caution)
 assert.doesNotMatch(partial.cue.facts.join(' '),/출발 때 대안/)
 assert.doesNotMatch(partial.cue.facts.join(' '),/패스 출발.*제안.*실제/)
})
