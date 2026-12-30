import test from 'node:test'
import assert from 'node:assert/strict'
import { nextChoice } from '../web/watch-choice.mjs'
import { commentaryClock } from '../web/watch.mjs'
import { CourtHistory } from '../web/court-analysis.mjs'
import { courtWatch } from '../web/court-watch.mjs'
import { openScene } from '../web/court-scenes.mjs'
import { foot,read,moduleAt } from './fixtures.mjs'
const { soccerReader }=await moduleAt(foot,'commentary.mjs')
const { empty }=await moduleAt(foot,'match.mjs')

async function source(sport,id) {
  if (sport==='soccer') {
    const r=JSON.parse(read(foot,'demo.json')),reader=soccerReader(),ed=empty()
    return t=>reader(r,ed,t)
  }
  const h=new CourtHistory(await openScene(sport,id))
  return t=>courtWatch(h,t)
}

function player(sample) {
  const tick=commentaryClock(),local=nextChoice()
  const update=(time,playing=true,visible=true)=>{
    const cue=sample(time)
    const frame=tick(cue,playing,'all',visible)
    local.update(cue,frame,visible)
    return frame
  }
  return {update,local}
}

for(const [sport,id,t,slot,answer,label] of [
  ['soccer','demo',19,0,0,'돌려주기'],
  ['basketball','closeout',6,0,0,'A5'],
  ['basketball','openman',6,0,1,'B1'],
  ['basketball','carrypass',6,1,1,'B1'],
  ['tennis','again',8.9,1,0,'직선'],
  ['tennis','cross',15.3,1,1,'직선']
])test('일시정지한 장면에서 고른 다음 수는 확인한 시점에만 보인다 · '+id,async()=>{
  const {update,local}=player(await source(sport,id))
  update(t,false)
  const question=local.display()
  assert.equal(question.options[0],label)
  assert.equal(question.actual,undefined)
  assert.equal(local.choose(slot,t),true)
  assert.equal(local.choose(1-slot,t),false)
  assert.equal(local.display().picked,slot)
  assert.equal(local.display().actual,undefined)
  let result
  for(let i=0;i<77;i++) {
    const {view}=update(t+i*.08)
    if(view?.cue?.reply) {
      result=local.display()
      assert.equal(view.cue.reply.at,t)
      assert.ok(result.shown>=view.cue.at)
      break
    }
    assert.equal(local.display()?.actual,undefined)
  }
  assert.equal(result?.actual,answer,id)
  assert.equal(result.picked,slot)
  assert.equal(result.agrees,slot===answer)
  assert.equal(local.history().length,1)
  assert.equal(local.history()[0],result)
  local.clear()
  assert.equal(local.display(),null)
  assert.equal(local.history().length,0)
})

test('이미 공을 보냈거나 답이 해설 순서를 기다리고 있으면 뒤늦게 고를 수 없다',async()=>{
  const {update,local}=player(await source('basketball','openman'))
  update(6)
  assert.ok(local.display()?.options)
  for(let t=6.04;t<8.34;t+=.04)update(t)
  assert.equal(local.choose(0,8.34),false)
  for(let t=8.4;t<=11;t+=.12)update(t)
  assert.equal(local.history().length,0)
  assert.equal(local.display(),null)
})

test('가려진 질문, 바뀐 시점, 중앙 타점에는 맞고 틀림이 없다',async()=>{
  const readCourt=await source('tennis','cross')
  for (const policy of ['hide','reset','centre']) {
    const {update,local}=player(readCourt)
    update(2.9,false,policy!=='hide')
    assert.equal(local.choose(0,2.9),policy!=='hide')
    if(policy==='reset')local.clear()
    for(let i=1;i<52;i++)update(2.9+i*.08)
    assert.equal(local.display()?.agrees,undefined)
    if(policy==='centre')assert.match(local.history()[0].reason,/중앙|구분/)
    else assert.equal(local.history().length,0)
  }
})

async function atBat() {
  const {game,bb}=await import('./fixtures.mjs')
  const {diamondWatch}=await moduleAt(bb,'diamond-watch.mjs')
  const data=await game('league')
  return diamondWatch({...data,actions:data.analysis.vision.events})
}

for (const [start,known,previous,next,slot] of [
  [484.25,498.25,'포심 패스트볼','슬라이더',1],
  [4625.25,4647,'커터','커터',0]
]) test('야구에서 바로 다음 공의 구종과 볼카운트가 모두 확인된 뒤에만 비교한다 · '+start,async()=>{
  const read=await atBat()
  const {local,update}=player(read)
  update(start,false)
  assert.deepEqual(local.display()?.options,[previous,'다른 구종'])
  assert.ok(local.choose(slot,start))
  for(let t=start;t<known;t+=.25) {
    update(t)
    assert.equal(local.display()?.actual,undefined)
    assert.equal(local.history().length,0)
  }
  let result
  for(let t=known;t<=known+4;t+=.25) {
    update(t)
    if(local.display()?.actual!=null) {result=local.display();break}
  }
  assert.equal(result?.receiver,next)
  assert.equal(result?.agrees,true)
  assert.ok(result?.shown>=known)
  assert.equal(local.history().length,1)
})

test('야구에서 타자, 투수, 구종, 투구 수와 확인 구간 중 하나라도 끊기면 틀렸다고 하지 않는다',async()=>{
  const read=await atBat()
  for(const cause of ['batter','pitcher','tally','type','id','after','known','plate','skip']) {
    const {local,update}=player(t=>{
      const c=structuredClone(read(t))
      if(cause==='plate' && t===490)c.plate='다른 타자'
      if(cause==='skip' && t===490)return {...c,wait:'광고',soft:false}
      const prior=c.flow?.samples?.at(-2)
      if(t>=498.25 && prior && !['skip','plate'].includes(cause))prior[cause]=null
      return c
    })
    update(484.25,false)
    assert.ok(local.choose(0,484.25))
    for(let i=0;i<108;i++)update(484.25+i*.25)
    assert.equal(local.history()[0]?.agrees,undefined,cause)
    assert.equal(local.history()[0]?.actual,undefined,cause)
  }
  const {local,update}=player(read)
  update(4667.5,false)
  assert.equal(local.display(),null)
})

function pressTrial(){
  const votes=nextChoice()
  const intro={t:2,at:2,side:'H',scene:5,period:1,key:'pressure',sport:'soccer',
    next:'짧은 패스일까요?',board:{time:2,owner:31},watchFor:{tone:'next',key:'release/31'}}
  votes.update(intro,{view:{cue:intro,shown:2,identity:'a',tone:'next'},asking:2})
  assert.equal(votes.choose(0,2),true)
  return {votes,intro}
}
test('중간 점유를 놓치고 나중에 확인한 패스는 별도 복기만 허용하고 예상 결과는 보류한다',()=>{
  for(const cause of ['later','other','older','future','blocked','unclear','rival','gap']){
    const {votes,intro}=pressTrial()
    const pass={owner:31,side:'H',contact:2.8,received:3.9,length:9.6}
    const release={key:'release/31',since:2.7,start:2.8,release:pass}
    const observed={...intro,t:4,at:4,key:'v8/pass/4',answers:[release],board:{time:4,players:[]}}
    if(cause==='other')pass.owner=32
    if(cause==='older')pass.contact=1.5
    if(cause==='future')pass.received=4.1
    if(cause==='blocked')observed.obscured=true
    if(cause==='unclear')observed.inconclusive=true
    if(cause==='rival')pass.side='A'
    if(cause==='gap')release.since=2
    votes.update(observed,{})
    assert.ok(!votes.history().length)
    votes.update({...intro,t:12.1},{})
    const row=votes.history()[0]
    assert.ok(!row.evidence && row.actual==null && row.agrees==null)
    assert.equal(row.origin.cue.t,2)
    if(cause==='later'){
      assert.match(row.reason,/점유.*미확인.*9.6m/)
      assert.equal(row.separate.cue.at,4)
      assert.ok(!row.separate.cue.reply && !row.separate.cue.watchFor)
      assert.doesNotMatch(row.separate.cue.next,/짧은 패스/)
    } else assert.equal(row.separate,undefined,cause)
  }
})

test('압박 뒤 공의 방향만 보인 때는 패스 길이를 분리해 설명한다',()=>{
  const {votes,intro}=pressTrial()
  const r={...intro,t:5,at:4, key:'ball/H/31/2',reply:{at:2,line:intro.next,before:intro}}
  votes.update(r,{view:{identity:'b',cue:r,shown:5,tone:'next'}})
  assert.match(votes.display().reason,/공.*패스 길이/)
  assert.equal(votes.history()[0].agrees,undefined)
})
