import {test} from 'node:test'
import assert from 'node:assert/strict'
import {repeatedPlays} from '../web/watch-repeat.mjs'
import {comparisonStart,routeOverlay} from '../web/watch-map.mjs'

function play(t,n=1,side='H'){
  const other=side==='H'?'A':'H'
  const p=(id,x,team=side)=>({id,side:team,xy:[x,20],label:'T'+id})
  return {sport:'soccer',side,t,at:t,period:'전반',scene:t,key:'pressure',phase:'측면 전개',
    sides:[{id:'H',name:'서쪽'},{id:'A',name:'동쪽'}],state:'공격',next:'어떻게 벗어날까요?',
    board:{size:[105,68],time:t,owner:1,ball:[10,20],measured:true,
      players:[p(1,10),p(2,12,other),...Array.from({length:n},(_,i)=>p(3+i,17+i*4)),p(22,42)]}}
}

test('공 주변 동료를 두 시점에서 따로 센다. 간격 안팎이 섞여도 시간순으로 두 전술판만 짚는다',()=>{
  const mem=repeatedPlays()
  const one=play(15,1),two=play(72,3)
  assert.equal(mem.record(one),undefined)
  const result=mem.record(two)
  assert.match(result.title,/압박/)
  assert.equal(result.count,2)
  assert.equal(result.cue.reply,undefined)
  const {before,first,last}=comparisonStart(result.cue)
  assert.equal(before.board.time,15)
  assert.equal(first,'지난번')
  assert.equal(last,'이번')
  assert.equal(result.cue.board.time,72)
  assert.match(result.cue.facts.join(' '),/16m.*1명.*3명/)
  assert.match(result.cue.next,/동료/)
  assert.equal(routeOverlay(result.cue),undefined)
  assert.equal(mem.recent(72)[0],result)
  one.board.players.length=0
  two.board.players.length=0
  assert.equal(before.board.players.length,4)
  assert.equal(result.cue.board.players.length,6)
})

test('한 장면에서 이어진 관측은 묶고 5분이 지난 시각과 화면을 돌리기 전의 기록은 제외한다',()=>{
  const mem=repeatedPlays()
  for(let n=0;n<=60;n+=5)assert.equal(mem.record(play(n)),undefined)
  assert.equal(mem.record(play(80)).count,2)
  assert.equal(mem.record(play(115)).count,3)
  assert.equal(mem.record(play(350)).count,3)
  assert.equal(mem.recent(351).length,1)
  assert.deepEqual(mem.recent(655),[])
  assert.equal(mem.record(play(660)),undefined)
  assert.equal(mem.record(play(20)),undefined)
  mem.clear()
  assert.equal(mem.record(play(90)),undefined)
})

test('같은 팀, 같은 전후반, 같은 관측 방식과 새로 나온 장면인 경우만 짝을 짓는다',()=>{
  for(const change of [
    c=>{c.key='support'},c=>{c.period='후반'},c=>{c.board.screen=true},
    c=>{c.sides[0].name='새 팀'},c=>{c.board.time=61},c=>{c.board.measured=false},
    c=>{c.board.players[0].unstable=true},c=>{c.board.players[0].side='A'},
    c=>{c.wait='광고'},c=>{c.obscured=true},c=>{c.delayed=true},c=>{c.reply={at:2}},
    c=>{c.at=64},c=>{c.passive=true},c=>{c.inconclusive=true}
  ]) {
    const mem=repeatedPlays()
    mem.record(play(0))
    const x=play(63)
    change(x)
    assert.equal(mem.record(x),undefined,String(change))
  }
  const mem=repeatedPlays()
  mem.record(play(0))
  assert.equal(mem.record(play(30,2,'A')),undefined)
  mem.record(play(50))
  assert.equal(mem.recent(51).length,1)
  mem.record({...play(60),period:'후반'})
  assert.deepEqual(mem.recent(61),[])
})

test('가까운 동료 식별이 불안정하거나 위치가 대략적이면 두 장면 사이의 인원 차이를 주장하지 않는다',()=>{
  for(const reason of ['merged','approximate']){
    const mem=repeatedPlays(),p=play(10)
    if(reason==='merged')p.board.players[2].unstable=true
    else p.approximate=true
    mem.record(p)
    const r=mem.record(play(40,3))
    assert.ok(r)
    assert.doesNotMatch([r.cue.next,...r.cue.facts].join(' '),/16m|명|늘었|줄었/)
  }
})

test('중계 화면끼리는 실제 거리로 오해하지 않게 같은 역할의 같은 장면만 비교한다',()=>{
  const mem=repeatedPlays()
  const seen=t=>{
    const c=play(t)
    Object.assign(c,{screenReading:{kind:'duel',a:1,b:2},key:'image-duel'})
    c.board.screen=true
    delete c.board.owner
    return c
  }
  const turn=seen(60)
  turn.screenReading={kind:'duel',a:2,b:1}
  mem.record(seen(20))
  assert.equal(mem.record(turn),undefined)
  const r=mem.record(seen(100))
  assert.equal(r.count,2)
  assert.match(r.cue.facts.join(' '),/화면/)
  assert.doesNotMatch([r.cue.next,...r.cue.facts].join(' '),/[0-9]m|소유했|성공/)
  assert.ok(comparisonStart(r.cue).before.board.screen)
})

test('경합 시점은 같은 장면에서 관측한 직전 화면과 비교하고 킥이나 득점으로 부르지 않는다',()=>{
  const c=play(6.1),a=play(6)
  a.scene=c.scene
  c.closeContest={start:a}
  assert.equal(comparisonStart(c).before,a)
  assert.equal(comparisonStart(c).last,'경합')
  assert.ok(!routeOverlay(c))
  a.scene='다른 각도'
  assert.ok(!comparisonStart(c).before)
})
