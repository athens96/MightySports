import {test} from 'node:test'
import assert from 'node:assert/strict'
import {soccerReader} from '../web/commentary.mjs'
import {empty} from '../web/match.mjs'
import {commentaryClock} from '../../web/watch.mjs'

function kickoff({out='direct',goal=105,line=0,near=false,release=4.5,delay=false,method='coordinates'}={}){
 const x=u=>goal?u:105-u, y=u=>line?68-u:u
 const member=(side,id,a,b,role='player')=>[id,side,role,x(a)*10-3,y(b)*10-15,x(a)*10+3,y(b)*10,x(a),y(b)]
 const players=[
    member('H',1,104.2,.7),member('H',2,near?97:72,near?6:20),
    member('H',3,95,27),member('H',4,93,32),member('H',5,96,40),
    member('H',6,99,43),member('H',7,78,45),
    member('A',8,102,34,'keeper'),member('A',9,96,26),member('A',10,94,31),
    member('A',11,97,40),member('A',12,99,41),member('A',13,91,22),
    member('A',14,99,50)
 ]
 const r={fps:10,projection:{method},events:[],frames:[],settings:{start:0,end:release+4,home:'푸른 산',away:'바다',skip:[]},
    info:{sampleWidth:1050,sampleHeight:680,duration:release+4}}
 for(let i=0;i<=(release+4)*10;i++){
    const t=i/10,d=t-release
    const f={period:'전반',scene:1,t,state:'play',map:true,owner:null,p:players.map(p=>[...p]),b:[]}
    const put=(a,b)=>{ f.b=[x(a)*10,y(b)*10,.9,method==='coordinates'?'coordinates':'expert',x(a),y(b)] }
    if(d<0) {
      if(out!=='missing') {
        if (method!=='coordinates')put(104.6,.45)
        else put(105.3,32)
      }
      if(delay && d<-.9)f.p=f.p.slice(1)
    } else if (out==='short') {
      const u=Math.min(1,d/.8)
      put(104.5-7.5*u,.4+5.6*u)
      if(d>=.8)f.owner=2
    } else {
      const u=Math.min(1,d/1.7)
      put(104.5-9.5*u,.4+32*u)
    }
    r.frames.push(f)
 }
 return r
}
function heard(r,side='',highlights=false,start=0) {
 const clock=commentaryClock(),read=soccerReader(),ed=empty(),sent=[],rows=[]
 let prev
 for(const f of r.frames.filter(f=>f.t>=start)){
    const c=read(r,ed,f.t,side)
    const {view}=clock(c,true,highlights?'key':'all')
    rows.push(c)
    if(view && view!==prev)sent.push(view)
    prev=view
 }
 return {sent,rows}
}
test('반복된 좌표를 공으로 그리지 않고 코너 쪽 동료와 문전 인원으로 준비를 설명한다',()=>{
 const r=kickoff({near:true})
 const v=soccerReader(),ed=empty()
 assert.ok(!v(r,ed,.5).corner)
 const q=v(r,ed,2)
 assert.equal(q.corner.stage,'setup')
 assert.equal(q.corner.attack,'H')
 assert.equal(q.corner.taker,1)
 assert.deepEqual(q.corner.flag,[105,0])
 assert.equal(q.side,'H')
 assert.equal(q.corner.inside,4)
 assert.equal(q.corner.opponents,7)
 assert.ok(!q.board.ball && !q.board.owner && !q.point)
 assert.ok(!q.board.trail.length)
 assert.match(q.next,/짧게/)
 assert.match(q.guide,/코너/)
 assert.deepEqual(q.duel.map(x=>x.side),['H','A'])
 assert.match(q.facts.join(' '),/위치|좌표/)
 assert.equal(v(r,ed,2,'A').side,'A')
 assert.notEqual(v(r,ed,2,'A').next,q.next)
 assert.deepEqual(v(r,ed,2,'A').corner,q.corner)
 assert.equal(r.events.length,0)
})
test('상하와 양 진영을 바꿔도 문전 쪽 경로를 실제로 관측한 뒤에만 결과를 말한다',()=>{
 for(const goal of [0,105])for(const line of [0,68]){
   const r=kickoff({goal,line})
   const {sent,rows}=heard(r)
   const question=sent.find(v=>v.cue.corner?.stage==='setup')
   assert.equal(question.cue.watchFor.line,question.cue[question.tone])
   assert.equal(question.cue.side,'H')
   assert.ok(question.shown<4.5)
   assert.deepEqual(question.cue.corner.flag,[goal,line])
   const response=sent.find(v=>v.cue.reply)
   assert.ok(response)
   const c=response.cue
   assert.equal(c.reply.line,question.cue.next)
   assert.equal(c.corner.stage,'route')
   assert.equal(c.corner.route,'box')
   assert.ok(c.at>=5.4 && c.at<=response.shown)
   assert.ok(c.reply.result)
   assert.match(c[response.tone],/문전|골문/)
   assert.ok(c.board.trail.length>=5)
   assert.equal(c.reply.before.board.time,question.shown)
   assert.ok(!rows.some(q=>q.t<5.4 && q.corner?.stage==='route'))
 }
})
test('코너에서 오래 기다린 뒤 짧은 연결은 같은 자리의 질문과 한 번만 이어진다',()=>{
 const r=kickoff({near:true,out:'short',release:24.4})
 for(const team of ['H','A','']){
   const {sent}=heard(r,team,true)
   const replies=sent.filter(q=>q.cue.reply)
   assert.equal(replies.length,1)
   assert.equal(replies[0].cue.corner.route,'short')
   assert.match(replies[0].cue[replies[0].tone],/짧게/)
   assert.match(replies[0].cue.facts.join(' '),/동료/)
   assert.ok(replies[0].shown>=25.2)
   assert.equal(sent.filter(q=>q.cue.corner?.stage==='setup').length,1)
 }
 assert.ok(!heard(r,'',false,24.4).sent.some(q=>q.cue.reply))
})
test('광고, 화면 전환, 가림이나 팀 정정이 코너 질답에 끼어들면 둘을 묶지 않는다',()=>{
 for(const mode of ['cut','black','miss','wrong','jump']){
   const r=kickoff()
   const f=r.frames[48]
   if(mode==='cut')f.scene++
   if(mode==='black')f.state='ad'
   if(mode==='miss')for(const item of r.frames.slice(47,53))item.b=[]
   if(mode==='wrong')r.frames.filter(item=>item.t>=3).forEach(q=>q.p[0][1]='A')
   if(mode==='jump')f.b[4]-=35
   assert.ok(!heard(r).sent.some(q=>q.cue.reply),mode)
 }
})
test('짧은 스침과 문전 인원 부족, 카메라 흔들림, 반대 방향의 킥은 확정하지 않는다',()=>{
 for(const mode of ['brief','thin','keeper','pan','moving']){
   const r=kickoff({delay:mode==='brief',method:mode==='pan'?'automatic':'coordinates'})
   if(mode==='thin')r.frames.forEach(f=>f.p=f.p.filter(q=>q[0]!==4&&q[0]!==6))
   if(mode==='keeper')r.frames.forEach(f=>f.p[7][1]='H')
   if(mode==='moving')r.frames.filter(q=>q.t<4.5).forEach(f=>f.b[4]-=f.t*3)
   assert.ok(!heard(r).rows.some(q=>q.corner),mode)
 }
})
test('수동 보정한 실제 영상은 화면에 잡힌 공을 표시하고 공이 사라지면 도착 위치를 만들지 않는다',()=>{
 const r=kickoff({method:'tripod'})
 const q=soccerReader()(r,empty(),2)
 assert.ok(q.corner)
 assert.deepEqual(q.board.ball,[104.6,.45])
 r.frames.filter(f=>f.t>=4.7).forEach(f=>f.b=[])
 assert.ok(!heard(r).sent.some(q=>q.cue.reply))
})

test('코너에서 4m 가까이 떨어진 재개는 드로인일 수 있어 완료 해설을 유보한다',()=>{
 const r=kickoff({near:true,out:'short'})
 for(const f of r.frames)if(f.t>=4.5 && f.t<5.3)f.b[4]=Math.min(f.b[4],101.15)
 assert.ok(!heard(r).sent.some(v=>v.cue.reply))
})
test('짧은 연결이 확인되는 순간에 평범한 다음 수가 코너 질문을 지우지 않는다',()=>{
 const r=kickoff({out:'short',near:true,release:10})
 const clock=commentaryClock(),ed=empty(),read=soccerReader()
 const shown=[]
 for(const f of r.frames){
   let q=read(r,ed,f.t)
   if(f.t===10.7)q={...q,side:'H',observation:{key:'other',topic:'다른 움직임'},passive:false,
      wait:null,phase:'동료 접근',priority:1,prefer:'next',next:'동료가 도와줄까요?'}
   const {view}=clock(q)
   if(view&&view!==shown.at(-1))shown.push(view)
 }
 assert.ok(shown.some(v=>v.cue.reply?.topic==='코너 쪽 전개'))
 assert.ok(!shown.some(v=>v.cue.phase==='동료 접근'))
})
test('준비 직후 선수가 남아 있어도 새 배치로 재포장하지 않는다',()=>{
 const r=kickoff()
 const {rows}=heard(r)
 assert.ok(rows.some(q=>q.corner?.stage==='route'))
 assert.ok(!rows.some(q=>q.t>=4.5 && q.corner?.stage==='setup'))
})

test('발을 떠난 공이 이미 안으로 들어온 경우, 코너 부근의 출발과 첫 궤적을 함께 본다',()=>{
 for(const y of [0,68]){
   const r=kickoff({line:y})
   for (const f of r.frames)if(f.t>=4.5){
     const lift=Math.max(0,1-(f.t-4.5)/1.7)*3.8
     f.b[5]+=y===0?lift:-lift
   }
   const {sent}=heard(r)
   assert.ok(sent.some(v=>v.cue.reply&&v.cue.corner?.route==='box'))
 }
})
test('터치라인 밖에서부터 경기장 쪽으로 움직인 공을 코너킥 경로로 단정하지 않는다',()=>{
 const r=kickoff()
 for(const f of r.frames){
   f.p.push([31,'A','player',980,260,990,280,98,28],[32,'A','player',920,371,930,383,92,38])
   f.p[0][7]=102.33
   f.p[0][8]=-3.0
   if(f.t===4.5){
    f.b[4]=103.58
    f.b[5]=-.98
   }
 }
 assert.ok(!heard(r).rows.some(q=>q.corner?.stage==='route'))
})
test('코너 쪽 선수가 밖으로 움직이면서 추적 번호가 바뀌면 이전 선수를 재개자로 쓰지 않는다',()=>{
 const r=kickoff()
 for(const f of r.frames)if(f.t>=4.5)f.p[0][0]=99
 assert.ok(!heard(r).rows.some(q=>q.corner?.stage==='route'))
})

test('공과 선수가 모두 깃대에서 떨어지면 간접 프리킥과 구분할 수 없어 재개 경로만 말한다',()=>{
 const r=kickoff({out:'missing'})
 for(const f of r.frames){
   f.p.push([31,'A','player',980,260,990,280,98,28],[32,'A','player',920,371,930,383,92,38])
   f.p[0][7]=102.9
   f.p[0][8]=3.6
   if(f.t>=4.5){
     const u=Math.min(1,(f.t-4.5)/1.7)
     f.b[4]=102.8-7.8*u
     f.b[5]=4+28.4*u
   }
 }
 const {sent}=heard(r)
 const a=sent.find(v=>v.cue.reply)?.cue
 assert.ok(a)
 assert.equal(a.corner.byFlag,false)
 assert.equal(a.phase,'측면 재개 · 문전으로')
 assert.match(a.next,/측면/)
 assert.doesNotMatch(a.next,/코너/)
 assert.ok(a.facts.some(q=>q.includes('재개 종류')))
 const b=heard(kickoff()).sent.find(v=>v.cue.reply)?.cue
 assert.equal(b.corner.byFlag,true)
 assert.match(b.phase,/코너/)
})
