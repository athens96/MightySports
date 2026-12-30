import assert from 'node:assert/strict'
import {test} from 'node:test'
import {CourtHistory} from '../web/court-analysis.mjs'
import {courtWatch} from '../web/court-watch.mjs'
import {courtDemo} from '../web/court-demos.mjs'

test('농구·테니스 전술 용어를 해당 동작을 포착한 뒤에만 풀이한다',()=>{
  const hoops = new CourtHistory(courtDemo('basketball'))
  const pairs = new CourtHistory(courtDemo('tennis','doubles'))
  assert.doesNotMatch(courtWatch(hoops,3.95).guide || '', /골밑으로 뛰/)
  assert.match(courtWatch(hoops,4).guide, /골밑으로 뛰/)
  assert.match(courtWatch(hoops,4.95).guide, /외곽/)
  assert.match(courtWatch(pairs,3.2).guide, /네트/)
})
import {record,frame,person} from './court-helpers.mjs'

function visible(id,u,v){
  return {id,side:'?',x:null,y:null,q:.9,u,v,h:.15,w:.064}
}
const screenFrame=(t,players,rims=[])=>frame(t,players,null,null,{status:'unmapped',reason:'anchors',align:0,rims})
const read=(frames,t,sport='tennis',checked=false)=>courtWatch(new CourtHistory(record(frames,sport)),t,'',checked)
function rally(pan=0){
  return Array.from({length:10},(_,i)=>screenFrame(i/10,[
    visible('P01',.35+(pan||-.014)*i,.86),visible('P02',.48+(pan||.016)*i,.36)
  ]))
}

test('코트 보정이 없는 테니스는 두 선수의 상대 이동만 읽고 화면 이동은 말하지 않는다',()=>{
  const rows=rally()
  assert.ok(read(rows,.2).wait)
  const c=read(rows,.75)
  assert.match(c.phase||'',/좌우 간격/)
  assert.ok(!c.side && !c.good && !c.caution && c.next)
  assert.ok(c.facts.some(f=>f.includes('%')))
  assert.ok(c.board.screen)
  assert.doesNotMatch(JSON.stringify(c),/\d(?:\.\d+)?m|다운더라인|크로스코트/)
  assert.ok(read(rally(.023),.9).wait)
  assert.ok(read(rows,.8,'tennis',true).wait)
  rows[5].status='off'
  assert.ok(read(rows,.8).wait)
  rows[6].scene=3
  assert.ok(read(rows,.6).wait)
})

test('림과 같이 움직이는 카메라는 농구 골밑 진입으로 오인하지 않는다',()=>{
  const clips=pan=>Array.from({length:11},(_,i)=>screenFrame(i/10,
    Array.from({length:7},(_,j)=>visible('P'+j,.26+j*.068+(pan?.01:.014)*i,.53+j*.03)),
    [{u:.85+(pan?.01:0)*i,v:.4,w:.025,h:.02,q:.87}]))
  const c=read(clips(false),.8,'basketball')
  assert.match(c.phase||'',/림 쪽/)
  assert.equal(c.source,'화면 이동 관측')
  assert.ok(!c.good&&!c.caution&&!c.side)
  assert.ok(read(clips(true),.8,'basketball').wait)
  const offline=clips(false)
  offline[7].reason='camera'
  assert.ok(read(offline,.9,'basketball').wait)
})

test('선수 위치를 잃은 구간에는 단식 대형 해설과 이전 미니 전술판을 모두 거둔다',()=>{
  const series=[frame(0,[person('A1',0,1),person('B1',21,2)]),frame(.1,[])]
  const c=read(series,.1)
  assert.ok(c.wait)
  assert.ok(!c.board)
  assert.ok(!c.phase)
})

test('한 선수가 림에 먼저 접근하면 따로 설명하되 그 선수가 잡히지 않은 시점에는 지목하지 않는다',()=>{
 const rising=Array.from({length:13},(_,i)=>screenFrame(i/10,
   Array.from({length:8},(_,j)=>visible('P'+j,j===7?.48+i*.017:.2+j*.067,.55+j*.026)),
   [{u:.8,v:.4,w:.025,h:.02,q:.88}]))
 const c=read(rising,.8,'basketball')
 assert.ok(c.phase?.includes('먼저'))
 assert.doesNotMatch(c.next,/슛|득점|속공/)
 assert.equal(c.board.moves.length,1)
 rising[9].players.pop()
 assert.ok(read(rising,1.2,'basketball').wait)
})

test('화면 기준보다 조금 덜 벌어지면 같은 장면의 해설만 이어 읽고 선수나 장면을 놓치면 중단한다',()=>{
 const rows=rally()
 for (let i=0;i<8;i++)rows.push({...rows[9],t:1+i/10})
 const c=read(rows,1.6)
 assert.equal(c.soft,true)
 assert.equal(c.scene,read(rows,.9).scene)
 rows[15].players=[]
 assert.ok(!read(rows,1.5).soft)
 rows[15].status='ignored'
 assert.ok(!read(rows,1.5).soft)
})

test('스크린과 서브 이후의 움직임을 짚은 다음 같은 선수의 실제 전개일 때만 반응한다', async()=>{
  const {courtDemo}=await import('../web/court-demos.mjs')
  const {commentaryClock}=await import('../web/watch.mjs')
  for(const [sport,start,end,reaction] of [
    ['basketball',2.7,4,/골밑/], ['tennis',.65,1.9,/돌아|리턴/]
  ]){
    const history=new CourtHistory(courtDemo(sport)),clock=commentaryClock()
    const first=clock(courtWatch(history,start),false)
    assert.equal(first.view.tone,'next')
    const result=clock(courtWatch(history,end),true)
    assert.equal(result.detail.reply?.at,start)
    assert.match(result.detail[result.detail.prefer],reaction)
    const seek=clock(courtWatch(history,end+.1),false)
    assert.ok(!seek.detail.reply)
  }
})

test('농구에서는 공을 받은 쪽과 수비 간격, 테니스에서는 타구와 상대 이동을 짝지어 본다',()=>{
  const hoops=new CourtHistory(courtDemo('basketball'))
  const tennis=new CourtHistory(courtDemo('tennis'))
  const b=courtWatch(hoops,4.95)
  assert.deepEqual(b.duel.map(row=>row.side),['A','B'])
  assert.match(b.duel[0].title,/킥아웃/)
  assert.match(b.duel[1].why,/3\.5m/)
  const t=courtWatch(tennis,3.2)
  assert.deepEqual(t.duel.map(row=>row.side),['B','A'])
  assert.match(t.duel[0].title,/다운더라인/)
  assert.match(t.duel[1].why,/3\.2m/)
  assert.equal(courtWatch(hoops,100).duel,undefined)
})

import { commentaryClock } from '../web/watch.mjs'

test('테니스 시작 때 정적인 위치 안내를 기본 모드에 남겨 짧은 랠리의 첫 해설을 비워 둔다', () => {
  const history=new CourtHistory(courtDemo('tennis'))
  const speak=commentaryClock()
  const c=courtWatch(history,0)
  assert.ok(speak(c).detail.next)
  assert.ok(!speak(c).view)
  assert.ok(commentaryClock()(c,false).view)
  assert.equal(speak(courtWatch(history,.65)).view.cue.phase,'서브')
})

function sideRun(reverse=false) {
  return Array.from({length:11},(_,i)=>{
    const dx=reverse?10-i:i
    return frame(i/10,[person('A1',.7,5.2),person('B1',23,2.1+.32*dx)])
  })
}

test('타격을 보지 못해도 단식에서 한 선수가 양쪽을 대비할 위치로 돌아오는 과정은 짚는다',()=>{
  const view=(rows,at=.9,focus='')=>courtWatch(new CourtHistory(record(rows,'tennis')),at,focus)
  const c=view(sideRun())
  assert.equal(c.side,'B')
  assert.equal(c.phase,'복귀 움직임')
  assert.ok(c.good)
  assert.ok(c.board.moves[0].length>=5)
  assert.ok(c.facts.some(f=>/m →/.test(f)))
  assert.doesNotMatch(c.good,/쳤|친 뒤|타구|리턴|방금 공/)
  assert.ok(!view(sideRun(),.2).observed)
  assert.ok(!view(sideRun(),.9,'A').observed)
  assert.equal(view(sideRun(true)).phase,'바깥쪽 이동')
  for (const modify of [
    rows=>rows[6].players.pop(),
    rows=>rows[6].players[1].q=.1,
    rows=>rows[6].players[1].y=8,
    rows=>rows[6].status='off',
    rows=>rows[6].players[1].id='B9',
    rows=>rows.forEach(f=>{f.players[0].y=f.players[1].y+.3}),
    rows=>rows.forEach(f=>{f.players[0].x=21})
  ]) {
    const rows=sideRun()
    modify(rows)
    assert.ok(!view(rows).observed,modify.toString())
  }
})

test('테니스는 상대가 방향을 바꿔 받는 장면을 앞서 말한 질문과 정확한 두 타점으로 잇는다',()=>{
  const h=new CourtHistory(courtDemo('tennis'))
  const watch=(t,side='')=>courtWatch(h,t,side)
  const run=commentaryClock()
  const direct=run(watch(3.2))
  const msg=direct.view.cue[direct.view.tone]
  assert.match(msg,/직선/)
  assert.match(msg,/대각선|코스/)
  assert.ok(!run(watch(4.4)).cue.reply)
  const r=run(watch(4.5)).cue
  assert.equal(r.reply.line,msg)
  assert.equal(r.reply.at,3.2)
  assert.match(r[r.prefer],/대각선/)
  assert.ok(!commentaryClock()(watch(4.5)).cue.reply)
  const fixed=watch(5.75,'A')
  assert.equal(fixed.side,'A')
  assert.match(fixed.phase,/대응/)
  assert.equal(fixed.at,5.75)
  assert.ok(fixed.next)
  assert.deepEqual(fixed.duel.map(d=>d.side),['B','A'])
  assert.equal(watch(5.75).flow,undefined)
  const flow=watch(7.15).flow
  assert.equal(flow.title,'코스 전환')
  assert.match(flow.caption,/랠리/)
  assert.equal(flow.matches.length,3)
  assert.ok(flow.matches.every(Boolean))
  assert.ok(flow.samples.every(s=>s.at<=7.15))
  assert.equal(watch(12.75).flow,undefined)
})

test('바깥쪽 이동을 지켜보자고 한 선수의 실제 복귀만 이어 설명한다',()=>{
  const rows=[...sideRun(true),...sideRun().slice(1).map(r=>({...r,t:1+r.t}))]
  const h=new CourtHistory(record(rows,'tennis'))
  const ask=courtWatch(h,1)
  const replied=(h,t=2)=>{
    const step=commentaryClock()
    step(ask)
    return step(courtWatch(h,t)).cue
  }
  assert.match(ask.next,/안쪽/)
  assert.equal(replied(h).reply.line,ask.next)
  assert.ok(!replied(h,1.2).reply)
  const lost=sideRun(true).concat(sideRun().slice(1).map(r=>({...r,t:1+r.t})))
  lost[11].players=[]
  assert.ok(!replied(new CourtHistory(record(lost,'tennis'))).reply)
})

test('초당 네 장인 공유 화면에서도 일관된 다섯 번의 관측으로 상대 이동을 전한다', () => {
  const slow = rally()
    .slice(0, 5)
    .map((row, i) => ({ ...row, t: i * 0.25 }))
  assert.match(read(slow, 1).phase || '', /좌우 간격/)
  assert.ok(read(slow, 0.75).wait)
  const pan = rally(0.021)
    .slice(0, 5)
    .map((row, i) => ({ ...row, t: i * 0.25 }))
  assert.ok(read(pan, 1).wait)
  slow[4].t = 1.21
  assert.ok(read(slow, 1.21).wait)
})
