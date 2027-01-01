import assert from 'node:assert/strict'
import {test} from 'node:test'
import {read,foot,game,bb,moduleAt} from './fixtures.mjs'
import {courtDemo} from '../web/court-demos.mjs'
import {auditRecord,auditTimeline} from '../tools/watch-audit.mjs'

test('검사기는 아직 확인하지 않은 시각이나 경기 화면 밖의 해설을 실패로 처리한다',()=>{
  const result=auditTimeline([1,1.2],t=>({t,phase:'패스',at:t+.04,start:t,good:'패스',priority:2,side:'H',scene:1}))
  assert.ok(result.invalid>0)
  assert.equal(result.errors[0].reason,'future')
  assert.throws(()=>auditTimeline([2,1],()=>({wait:'대기'})))
})

test('실제 사용 중인 네 종목의 기록을 재생해 해설의 공개 시각을 점검한다',async()=>{
  for (const input of [JSON.parse(read(foot,'demo.json')),courtDemo('basketball'),courtDemo('tennis'),await game()]) {
    const summary=await auditRecord(input,{ maxSeconds:120 })
    assert.equal(summary.invalid,0,JSON.stringify(summary.errors))
    assert.ok(summary.frames>50)
    assert.ok(summary.reports>0 || summary.waiting>0)
    assert.ok(summary.cues<=summary.frames)
    assert.ok(summary.samples.length<=8)
    assert.ok(summary.highlighted<=summary.highlights)
    assert.ok(summary.logged<=summary.highlights)
  }
})

test('실제 경기에서 이닝 도중 다시 나타난 점수판의 전후 자막을 비교하고 같은 경기 종료는 한 번만 알린다',async()=>{
  const data=await game('league')
  const {diamondWatch}=await moduleAt(bb,'diamond-watch.mjs')
  const read=diamondWatch({...data,actions:data.analysis.vision.events})
  for (const e of data.events.filter(e=>e.type==='score')) {
    const before=read((e.confirmed-1)/1000), now=read(e.confirmed/1000)
    assert.notDeepEqual(before.score,[e.away,e.home])
    assert.deepEqual(now.score,[e.away,e.home])
    assert.equal(now.priority,3)
    assert.match(now.good,/1점 추가/)
  }
  for (const e of data.events.filter(e=>e.type==='resync')) {
    const now=read(e.confirmed/1000)
    assert.doesNotMatch(now.good || '',/점 추가/)
  }
  const ending=auditTimeline(Array.from({length:650},(_,i)=>10136+i/10),read)
  assert.equal(ending.invalid,0)
  assert.equal(ending.phases['종료 자막'],1)
  assert.equal(ending.repeated18,0)
})

test('같은 타자의 공 궤적과 투구 직후 카운트가 모두 확인돼야 유불리를 해설한다',async()=>{
  const data=await game('league')
  const {diamondWatch}=await moduleAt(bb,'diamond-watch.mjs')
  const actions=data.analysis.vision.events
  const read=diamondWatch({...data,actions})
  const battle=/카운트 대조/
  const {start,at,good,caution,source,facts,side}=read(4667.5)
  assert.doesNotMatch(read(4667.499).source || '',battle)
  assert.match(source,battle)
  assert.equal(start,4661.833)
  assert.equal(at,4667.5)
  assert.equal(side,'away')
  assert.match(good,/풀카운트/)
  assert.match(caution,/밀어내기/)
  assert.ok(facts.some(f=>/3볼 1스트라이크 → 3볼 2스트라이크/.test(f)))
  assert.match(read(4667.5,'home').next,/공|주자/)
  assert.match(read(457,'away').caution,/두 스트라이크|2스트라이크/)
  assert.match(read(457,'home').good,/앞서|유리/)
  assert.match(read(935.25,'away').caution,/두 개|2볼/)
  assert.doesNotMatch(read(4664).source || '',battle)
  for (const override of [
    {actions:actions.map(p=>p.ms===4661833?{...p,ball:[]}:p)},
    {actions:actions.map(p=>p.ms===4661833?{...p,confirmed:4668000}:p)},
    {actions:actions.map(p=>p.ms===4661833?{...p,review:'reject'}:p)},
    {graphics:data.graphics.filter(g=>g.field!=='batter')},
    {counts:data.counts.map(k=>k.confirmed===4667500?{...k,values:[2,1,2]}:k)}
  ]) {
    const c=diamondWatch({...data,actions,...override})(4667.5)
    assert.doesNotMatch(c.source || '',battle)
  }
})

test('근거 대조에는 실제 표시된 문장의 확인된 패스만 한 번씩 남긴다',()=>{
 const seen=[]
 const result=auditTimeline([1,1.1,1.2,1.3],t=>({
   t,at:1,scene:1,side:'H',phase:'원투패스',key:'two',start:.2,
   good:'바로 돌려줬어요.',priority:2,passIds:['a','b']
 }),{onCue:entry=>seen.push(entry)})
 assert.equal(result.cues,1)
 assert.equal(seen.length,1)
 assert.deepEqual(seen[0].cue.passIds,['a','b'])
 assert.equal(seen[0].shown,1)
 const missing=[]
 auditTimeline([2,2.1],t=>({t,at:2,scene:1,side:'H',phase:'연결',good:'연결됐어요.',priority:1}),
   {level:'key',onCue:v=>missing.push(v)})
 assert.deepEqual(missing,[])
})

test('방금 던진 질문에 실제 답이 되어 주요 장면으로 올라간 경우도 전체 건수에 넣는다',()=>{
  const result=auditTimeline([1,1.1,2.4,3.5,4.8],t=>({
    t,scene:1,side:'H',priority:1,
    ...(t<1.1 ? {
      key:'ask',at:1,phase:'흐름',next:'돌려줄까요?',
      watchFor:{key:'turn',tone:'next',topic:'돌려주기'}
    } : {
      key:'yes',at:1.1,phase:'연결',next:'공을 보세요.',
      answers:[{key:'turn',tone:'good',line:'돌려줬네요.'}]
    })
  }))
  assert.equal(result.logged,1)
  assert.equal(result.highlights,1)
  assert.equal(result.highlighted,1)
})

test('짧은 흐름 표시는 누적 노출 한 건으로 세며 최신 패스 시각을 초과하면 실패한다',()=>{
 const observed=[]
 const sample=(t,at=t)=>({t,at:t,start:3,side:'H',scene:1,phase:'측면',priority:2,good:'측면이에요.',
   flow:{title:'오른쪽 집중',start:2,at,ids:['v1','v2','v3','v4'],matches:[true,true,true,false]}})
 const result=auditTimeline([7,7.1,7.2],t=>sample(t,7),{onFlow:(item)=>observed.push(item)})
 assert.equal(result.invalid,0)
 assert.equal(observed.length,1)
 assert.equal(observed[0].flow.title,'오른쪽 집중')
 assert.equal(observed[0].side,'H')
 assert.equal(auditTimeline([7],t=>sample(t,8)).invalid,1)
 assert.equal(auditTimeline([7],t=>sample(t),{level:'off'}).flows,0)
 assert.equal(auditTimeline([7],t=>sample(t),{level:'key'}).flows,0)
})

test('맞대결은 한 장면의 서로 다른 두 팀만 허용하고 관측 근거를 필수로 확인한다',()=>{
  const sides=[{id:'A'},{id:'B'}],duel=[
    {side:'A',title:'코스 전환',why:'상대에게 직선으로 보냈어요.'},
    {side:'B',title:'좌우 이동',why:'옆으로 움직였어요.'}
  ]
  const run=pair=>auditTimeline([1],t=>({t,at:t,sides,duel:pair,side:'A',good:'좋은 공격',phase:'전개'}))
  assert.equal(run(duel).duels,1)
  assert.equal(run(duel).invalid,0)
  for(const pair of [[duel[0]],[duel[0],duel[0]],[duel[0],{...duel[1],side:'Z'}],[duel[0],{...duel[1],why:'NaN'}]]){
    assert.ok(run(pair).invalid)
  }
})

test('같은 실제 타석에서 동작이 끝나도 한 문장을 읽을 수 있고 이닝 사이에는 남기지 않는다',async()=>{
  const data=await game('league')
  const {diamondWatch}=await moduleAt(bb,'diamond-watch.mjs')
  const {commentaryClock}=await import('../web/watch.mjs')
  const read=diamondWatch({...data,actions:data.analysis.vision.events})
  const clock=commentaryClock()
  const first=read(667)
  const shown=clock(first).view
  assert.match(shown.cue.phase,/투구와 스윙/)
  const next=read(667.8)
  assert.equal(next.wait,'다음 동작 대기')
  assert.equal(next.soft,true)
  assert.ok(next.plate)
  assert.equal(next.plate,first.plate)
  assert.equal(clock(next).view,shown)
  assert.ok(!read(3633.5).soft)
  assert.ok(!read(854.8).soft)
  const stop=data.spans.find(s=>s.kind==='intermission')
  assert.equal(clock({...read(stop.start/1000),t:668}).view,null)
})

test('투구를 확인한 시점에 도착한 자막과 같은 타석의 연속 구속만 타석 해설에 쓴다',async()=>{
  const data=await game('league'), actions=data.analysis.vision.events
  const {diamondWatch}=await moduleAt(bb,'diamond-watch.mjs')
  const read=diamondWatch({...data,actions})
  assert.ok(!read(4667.4999).flow)
  const c=read(4667.5)
  assert.equal(c.phase,'풀카운트 승부')
  assert.match(c.good,/커터.*풀카운트/)
  assert.match(c.caution,/밀어내기/)
  assert.equal(c.flow.kind,'pitches')
  assert.equal(c.flow.title,'커터 4구 연속')
  assert.deepEqual(c.flow.ids,[506,508,512,513,516])
  assert.deepEqual(c.flow.samples.map(p=>[p.speed,p.type,p.before,p.after]),[
    [130,'슬라이더','0-0','1-0'],[146,'커터','1-0','1-1'],
    [146,'커터','1-1','2-1'],[138,'커터','2-1','3-1'],[145,'커터','3-1','3-2']])
  assert.deepEqual(c.flow.samples.map(p=>p.at),[4577.467,4597.1,4619.3,4641.4,4661.833])
  assert.ok(c.flow.samples.every(p=>p.at<p.known && p.known<=c.at))
  assert.match(c.flow.caption,/Karlo Seijas.*Renato Núñez/)
  assert.equal(c.flow.at,c.at)
  assert.deepEqual(read(4667.5,'home').flow,c.flow)
  assert.doesNotMatch(JSON.stringify(read(4647)),/4661\.833|90 mph/)
  const slower=read(498.25)
  assert.deepEqual(slower.flow.ids,[52,54])
  assert.deepEqual(slower.flow.samples.map(p=>p.speed),[150,129])
  assert.match(slower.caution,/21km.*풀카운트/)
  const edited=override=>diamondWatch({...data,actions,...override})(4667.5)
  const change=(field,at,patch)=>({graphics:data.graphics.map(g=>g.field===field&&g.at===at?{...g,...patch}:g)})
  for(const bad of [
    change('pitcher',4628000,{value:'다른 투수'}),
    change('pitchTally',4652000,{value:19}),
    change('mph',4646000,{value:0}),
    {graphics:data.graphics.filter(g=>g.field!=='pitcher')},
    {actions:actions.filter(e=>e.id!==513)},
    {actions:actions.map(e=>e.id===513?{...e,review:'reject'}:e)},
    {actions:actions.map(e=>e.id===513?{...e,ball:[]}:e)},
    {actions:actions.map(e=>e.id===513?{...e,confirmed:4669000}:e)}
  ])assert.ok(!edited(bad).flow)
  assert.ok(!edited(change('mph',4666500,{confirmed:4668000})).flow)
  const late=edited(change('pitchType',4666500,{confirmed:4668000}))
  assert.ok(late.flow)
  assert.ok(!late.flow.samples.at(-1).type)
  assert.doesNotMatch(late.good,/커터/)
  assert.ok(!edited({graphics:[]}).flow)
})

test('코트 보정 전 기본 감사에는 화면 좌표가 없고 대기 중 지도 노출은 계속 실패한다', async () => {
  const { record, frame } = await import('./court-helpers.mjs')
  for (const sport of ['basketball', 'tennis']) {
    const player = { id: 'P01', side: '?', x: null, y: null, q: .9, u: .3, v: .4, h: .15, w: .06 }
    const data = record([frame(0, [player], null, null, { status: 'unmapped', reason: 'anchors', align: 0 })], sport)
    const summary = await auditRecord(data, { onFrame(c) {
      assert.equal(c.wait, '화면 위치 추적')
      assert.ok(!c.soft && !c.board && !c.point)
    } })
    assert.equal(summary.invalid, 0)
    const leak = auditTimeline([0], t => ({ sport, t, wait: '화면 위치 추적', board: { screen: true } }))
    assert.deepEqual(leak.errors, [{ reason: 'break', t: 0 }])
  }
})
