import test from 'node:test'
import assert from 'node:assert/strict'
import { soccerReader } from '../web/commentary.mjs'
import { commentaryClock } from '../../web/watch.mjs'
import { empty } from '../web/match.mjs'
import { transitionDemo } from '../web/transition-demo.mjs'

const actor=(id,side,x,y,role='player')=>[id,side,role,x*10-6,y*10-24,x*10+6,y*10,x,y]
function match({mirror=false, run=t=>62+5.8*Math.min(t,3.1), defenders=t=>71+.35*t, to=2}={}) {
  const r=transitionDemo()
  r.frames=r.frames.slice(0,73)
  r.events=[{type:'pass',side:'H',scene:1,track:1,other:to,source:'motion',id:'p',from:1.8,t:2.6,known:2.8}]
  r.projection={method:'coordinates'}
  const X=x=>mirror?105-x:x
  for(const f of r.frames) {
    const {t}=f, depth=defenders(t)
    f.p=[
      actor(1,'H',X(51+t),40),
      actor(2,'H',X(run(t)),34),
      actor(3,'H',X(44),20),
      actor(4,'H',X(63),52),
      actor(5,'H',X(20),28),
      actor(11,'H',X(5),34,'keeper'),
      actor(51,'A',X(depth-1),29),
      actor(52,'A',X(depth+1),39),
      actor(53,'A',X(59),24),
      actor(54,'A',X(60),46),
      actor(55,'A',X(74),55),
      actor(61,'A',X(100),34,'keeper')
    ]
    const k=Math.max(0,Math.min(1,(t-1.8)/.8))
    const [x2,y2]=f.p.find(p=>p[0]===to).slice(7)
    const x=X(51+t)*(1-k)+x2*k,y=40*(1-k)+y2*k
    f.b=[10*x,10*y,.92,'coordinates',x,y]
    f.owner=k===0?1:k===1?to:null
    f.map=true
  }
  return r
}
const read=(r,t=1.6,focus='H',ed=empty())=>soccerReader()(r,ed,t,focus)

test('같은 두 수비 사이로 뛰는 동료와 이전 위치를 실제 진행 방향으로 표시한다',()=>{
  for(const mirror of [false,true]){
    const r=match({mirror})
    const c=read(r)
    assert.equal(c.phase,'두 수비 사이로 침투')
    assert.equal(c.channel.runner,2)
    assert.equal(c.channel.owner,1)
    assert.deepEqual(c.channel.defenders,[51,52])
    assert.deepEqual(c.board.lines,[[r.frames[16].p[6].slice(7),r.frames[16].p[7].slice(7)]])
    assert.deepEqual(c.board.moves[0].at(-1),r.frames[16].p[1].slice(7))
    assert.equal(c.board.option,null)
    assert.ok(c.facts.some(f=>f.includes('T2') && f.includes('m')))
    assert.match(c.good,/공|동료/)
    assert.equal(c.watchFor.line,c.good)
    assert.equal(c.watchFor.key,'channel/1/2')
    assert.equal(c.start,c.channel.start)
    assert.ok(c.at-c.start>=1)
    assert.equal(c.duel[0].side,'H')
    const d=read(r,1.6,'A')
    assert.match(d.caution,/수비|사이/)
    assert.deepEqual(d.channel,c.channel)
    assert.equal(d.watchFor.line,d.caution)
  }
})

test('패스를 보내기 전과 확인한 뒤를 구분하고 다른 선수의 패스는 연결하지 않는다',()=>{
  const r=match(), t=1.6
  const q=read(r)
  assert.ok(q.channel)
  const prefix=read({...r,frames:r.frames.slice(0,17),events:[]})
  assert.deepEqual(prefix.channel,q.channel)
  assert.equal(prefix.good,q.good)
  assert.ok(!read(r,2.79).answers?.some(a=>a.key===q.watchFor.key))
  const a=read(r,2.8).answers.find(a=>a.key===q.watchFor.key)
  assert.ok(a.start>=t && a.since<=t)
  assert.match(a.line,/뛰|침투/)
  assert.ok(!read(match({to:4}),2.8).answers?.some(a=>a.key===q.watchFor.key))
})

test('수비의 이동이나 공 소유, 들쭉날쭉한 추적과 먼 거리만으로는 침투로 부르지 않는다',()=>{
  for(const r of [
    match({run:()=>71,defenders:t=>80-5*t}),
    match({run:t=>75-2*t}),match({run:t=>62+(t<1?0:9)}),
    match({run:t=>69+1.2*t}),match({run:t=>52+5*t})
  ])assert.ok(!read(r).channel)
  for(const edit of [
    f=>f.owner=2, f=>f.p[1][1]='A', f=>f.p.splice(6,1), f=>f.scene=3,
    f=>f.p[7][8]=26, f=>f.p[1][7]=84
  ]){
    const r=match()
    edit(r.frames[12])
    assert.ok(!read(r).channel)
  }
})

test('사이에 다른 수비가 있거나 공격 방향과 좌표 근거가 부족하면 유보한다',()=>{
  for(const edit of [
    f=>f.p.push(actor(56,'A',70,35)),
    f=>f.p[6][8]=18,
    f=>f.p[7][7]=85,
    f=>f.p[1][8]=40,
    f=>f.p[0][7]=22,
    f=>f.b[3]='air'
  ]) {
    const r=match()
    r.frames.forEach(edit)
    assert.ok(!read(r).channel)
  }
  const r=match()
  r.projection={method:'auto'}
  r.frames.forEach(f=>f.calibrated=false)
  assert.ok(!read(r).channel)
  r.frames.forEach(f=>f.calibrated=true)
  assert.ok(read(r).channel)
  r.frames[10].p[7].splice(3,4,...r.frames[10].p[1].slice(3,7))
  assert.ok(!read(r).channel)
})

function watch(r,focus='',from=1.5) {
  const clock=commentaryClock(),reader=soccerReader(),ed=empty(),seen=[]
  let previous
  for(const {t} of r.frames){
    if(t<from)continue
    const {view}=clock(reader(r,ed,t,focus))
    if(view && view!==previous)seen.push(view)
    previous=view
  }
  return seen
}

test('시청자가 본 침투 질문에 같은 선수로 연결 또는 다른 동료 선택을 한 번만 답한다',()=>{
  for(const to of [2,4])for(const focus of ['','H','A']){
    const r=match({to})
    const views=watch(r,focus)
    const matched=views.filter(v=>v.cue.reply?.topic==='두 수비 사이')
    assert.equal(matched.length,1,'target '+to+' focus '+focus)
    const {cue,tone}=matched[0]
    assert.match(cue[tone],to===2?/뛰|침투/:/다른/)
    assert.equal(cue.reply.delivery.to,to)
    assert.equal(cue.reply.before.board.owner,1)
    assert.equal(cue.board.owner,to)
    assert.ok(!watch(r,focus,2.1).some(q=>q.cue.reply?.topic==='두 수비 사이'))
  }
})

test('패스 검출의 시작점이 이르더라도 발 앞에서 같은 주인이 확인된 시각까지 질문할 수 있다',()=>{
  const r=match({to:4})
  r.events[0].from=1.4
  assert.equal(watch(r,'H',1.6).at(-1).cue.reply?.delivery?.to,4)
  r.frames[15].owner=2
  const bad=read(r,2.8)
  assert.ok(!bad.answers?.some(a=>a.delivery && a.start>=1.6))
})

test('지나간 침투를 이제 할 일인 것처럼 묻지 않는다',()=>{
  const r=match()
  r.events=[]
  r.frames.forEach(f=>{if(f.t>1.9)f.owner=1})
  for(const {cue,tone} of watch(r,'H',0)){
    if(cue.delayed && cue.channel)assert.doesNotMatch(cue[tone],/까요/)
  }
})
