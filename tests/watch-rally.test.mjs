import test from 'node:test'
import assert from 'node:assert/strict'
import {person,frame,ball,record} from './court-helpers.mjs'
import {courtWatch} from '../web/court-watch.mjs'
import {CourtHistory} from '../web/court-analysis.mjs'
import {openScene} from '../web/court-scenes.mjs'
import {commentaryClock} from '../web/watch.mjs'
import {routeOverlay} from '../web/watch-map.mjs'

function rally(a,b) {
 const rows=Array.from({length:19},(_,i)=>{
    const s=i<5?5-i:i<=15?i-5:25-i
    const owner=i===5?'A1':i===15?'B1':undefined
    return frame(i/10,[person('A1',1,a),person('B1',22.5,b)],owner,ball(1+s*2.15,a+(b-a)*s/10))
 })
 return new CourtHistory(record(rows,'tennis'))
}
test('중앙에서 시작한 공과 중앙 쪽에서 받은 공을 구분하고 애매한 각도는 거리로 설명한다',()=>{
 for (const [a,b,name,words] of [
    [5.4,9.4,/중앙에서 바깥/,/중앙.*바깥/],
    [8.1,5.3,/중앙 쪽 수신/,/중앙.*받/],
    [5.1,5.8,/중앙 부근/,/두 타점/],
    [8.1,10.5,/타점 위치/,/2\.4m/]
 ]){
   const h=rally(a,b)
   const c=courtWatch(h,1.7)
   assert.equal(h.events.find(e=>e.exchange)?.kind,'middle')
   assert.match(c.phase,name)
   assert.match(c.next,words)
   assert.match(c.facts.join(' '),/중앙선.*처음.*다음/)
   assert.equal(c.duel[0].title,c.phase)
   assert.doesNotMatch(c.next,/가운데로 오갔/)
   assert.equal(courtWatch(h,1.6).board?.passes,undefined)
 }
})

async function answer(start,end) {
 const h=new CourtHistory(await openScene('tennis','cross'))
 const clock=commentaryClock()
 const said=[]
 let old
 for(const f of h.frames){
   if(f.t<start || f.t>end)continue
   const {view}=clock(courtWatch(h,f.t))
   if(view&&old!==view)said.push(view)
   old=view
 }
 assert.ok(said[1]?.cue.reply)
 assert.equal(said[1].cue.reply.at,said[0].shown)
 return said[1].cue
}

test('다음 공이 중앙 부근이면 앞서 물은 코스의 결과로 그 두 타점만 표시한다',async()=>{
 const c=await answer(2.9,7)
 assert.equal(c.at,3.8333)
 assert.match(c[c.prefer],/중앙/)
 assert.match(c.reply.line,/직선/)
 assert.ok(c.delayed)
})

test('중립적인 코스 답변도 읽을 시간이 지난 뒤 실제 전개로 보여 준다',async()=>{
 const c=await answer(11.2,16)
 assert.equal(c.at,12.5667)
 assert.match(c.next,/대각선으로 한 번 더/)
 assert.ok(c.reply.result)
 assert.doesNotMatch(c.next,/볼까요|보세요/)
})

test('이어진 세 타점만 한 그림에 잇고 중간 타점, 선수나 시각이 다르면 감춘다',async()=>{
 const c=await answer(15.3,20.5)
 const map=routeOverlay(c)
 assert.ok(map)
 assert.match(map.mapLabel,/하늘색.*다운더라인.*노란색.*크로스코트.*타점/)
 assert.deepEqual(map.board.rally,[[-2.753,2.946],[26.573,3.673],[-1.262,7.38]])
 assert.equal(map.board.option,undefined)
 assert.equal(map.board.ball,undefined)
 for(const patch of [
   q=>q.board.passes[0][0][1]+=.01,
   q=>q.board.contact.sent+=.01,
   q=>q.board.contact.from='바뀐 선수',
   q=>q.board.passes[0][1][0]=30,
   q=>q.board.contact.received=q.reply.at,
   q=>q.scene=400
 ]){
   const x=structuredClone(c)
   patch(x)
   assert.equal(routeOverlay(x),undefined)
 }
})

test('이미 다음 접촉이 끝난 뒤에 처음 본 조언에는 문답을 붙이지 않는다',async()=>{
 const h=new CourtHistory(await openScene('tennis','cross'))
 const clock=commentaryClock()
 const first=clock(courtWatch(h,15.5))
 assert.ok(first.view)
 assert.equal(clock(courtWatch(h,15.54)).cue.reply,undefined)
})
test('두 타구를 겹쳐 본 기록은 세 타점과 화면에 떴던 질문 시각을 원자료와 대조한다',async()=>{
 const {observedTennis}=await import('../validation/watch_tennis.mjs')
 const h=await openScene('tennis','cross')
 const out=observedTennis({...h,frames:h.frames.filter(f=>f.t>=9)},30)
 const reply=out.calls.find(c=>c.topic==='다음 타구 코스')
 assert.ok(reply)
 assert.ok(Number.isInteger(reply.prior)&&reply.overlay)
 assert.equal(out.matches[reply.prior].end,out.matches[reply.src].start)
 assert.ok(out.calls.some(c=>c.t===reply.asked && c.src===reply.prior))
})

function sparseFrames(fps=5){
 const points=[11,6,2,6,10,14,18,22,18,13]
 const shot=(id,x,y,u,v)=>({...person(id,x,y),u,v,h:.16,w:.07})
 const rows=points.map((x,i)=>{
   const a=shot('A1',2,2,.35,.85), b=shot('B1',22,9,.67,.28)
   const s=(x-2)/20
   const picture={...ball(x,2+7*s,'tennis'),u:.35+.32*s,v:.766-.57*s,w:.005,h:.009}
   return frame(i/fps,[a,b],i===2?'A1':i===7?'B1':null,picture)
 })
 const d=record(rows,'tennis')
 d.config.fps=fps
 return d
}

test('저속 카메라는 타점 앞뒤의 공 두 장씩과 손이 닿는 거리를 모두 확인한 뒤에만 타격을 올린다',()=>{
 for(const fps of [5,6]){
   const d=sparseFrames(fps),h=new CourtHistory(d)
   const strokes=h.events.filter(e=>e.kind==='stroke')
   assert.deepEqual(strokes.map(e=>[e.t,e.known,e.id]),[[2/fps,4/fps,'A1'],[7/fps,9/fps,'B1']])
   assert.ok(strokes.every(e=>e.evidence.join('').includes('저속')))
   const early=new CourtHistory({...d,frames:d.frames.slice(0,-1)})
   assert.equal(early.events.filter(e=>e.exchange).length,0)
   const later=courtWatch(h,9/fps)
   assert.match(later.phase,/크로스코트/)
   assert.match(later.facts.join(' '),/저속/)
   assert.equal(courtWatch(h,8/fps).board?.passes,undefined)
 }
})
test('고속 입력의 유실, 한 방향 이동, 이동 잡음, 선수 변경, 가림과 확대는 저속 타격 근거에서 제외한다',()=>{
 for(const mutate of [
   d=>{d.config.fps=30},
   d=>{d.frames[3].ball.x=1.7},
   d=>{for(const f of d.frames)f.ball.source='motion'},
   d=>{d.frames[2].ball.u=.82},
   d=>{d.frames[3].players[0].id='A3'},
   d=>{d.frames[3].ball=null},
   d=>{d.frames[4].players[0].h=.4},
   d=>{d.frames[1].scene=3}
 ]) {
   const d=sparseFrames()
   mutate(d)
   const h=new CourtHistory(d)
   assert.ok(!h.events.some(e=>e.kind==='stroke'&&e.id==='A1' || e.exchange),mutate.toString())
 }
})

test('가장 바깥 한 장만 보이지 않거나 낮은 신뢰도로 추정한 타구도 보류한다',()=>{
  for (const i of [0,4]) {
    for (const q of [null, .04]) {
      const d=sparseFrames()
      if(q==null)d.frames[i].ball=null
      else d.frames[i].ball.q=q
      const events=new CourtHistory(d).events
      assert.ok(!events.some(e=>e.kind==='stroke'&&e.id==='A1'||e.exchange))
    }
  }
})
