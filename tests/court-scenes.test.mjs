import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parseRoute} from '../web/desks.mjs'
import {rows} from '../web/library.mjs'
import {readCourt} from '../web/court-schema.mjs'
import {CourtHistory} from '../web/court-analysis.mjs'
import {courtWatch} from '../web/court-watch.mjs'
import {commentaryClock} from '../web/watch.mjs'

const examples=[
  ['closeout','basketball',6,/3\.5m/,/수비도 바로 옆/],
  ['fastbreak','basketball',6,/빠르게/,/외곽까지/],
  ['roll','basketball',6,/골밑/,/바뀌었어요/],
  ['carrypass','basketball',6,/B1.*9\.7m/,/B2.*0\.8m.*3\.2m/],
  ['openman','basketball',6,/B1.*5\.1m/,/다른 쪽을 잘.*4\.1m/],
  ['cross','tennis',15.3,/직선.*3\.6m/,/대각선.*3\.8m/],
  ['again','tennis',8.9,/직선.*5\.2m/,/직선으로 한 번 더/]
]

test('실경기 장면은 종목을 구분하고 주소에서 관전 시점을 열 수 있다',()=>{
  const items=rows({engines:{courts:true}},[]).filter(x=>x.view==='scene')
  assert.equal(items.length,examples.length)
  for(const [id,sport,t] of examples){
    const item=items.find(it=>it.id===id)
    assert.equal(item.sport,sport)
    assert.equal(item.t,t)
    assert.equal(item.origin,'실경기 예시')
    const url='#'+sport+'/scene?id='+id
    assert.deepEqual(parseRoute(url+'&watch=1'),{sport,view:'scene',id,t,watch:true})
    assert.deepEqual(parseRoute(url+'&t=0&team=A'),{sport,view:'scene',id,t:0,team:'A'})
    assert.equal(parseRoute(url+'&t=500').t,item.duration)
  }
  for(const url of ['#tennis/scene?id=roll','#basketball/scene?id=cross','#tennis/scene?id=__proto__']){
    assert.notEqual(parseRoute(url).view,'scene')
  }
})

test('실경기 장면의 해설은 편집 기록이나 미래 좌표 없이 그때까지의 위치로 계산한다',async()=>{
  const {openScene,scenes}=await import('../web/court-scenes.mjs')
  assert.equal(scenes.length,examples.length)
  await assert.rejects(openScene('tennis','roll'))
  await assert.rejects(openScene('basketball','constructor'))
  for(const [id,sport,t,now,later] of examples) {
    const d=readCourt(await openScene(sport,id))
    assert.equal(d.source,sport==='basketball'?'coordinates':'file')
    assert.equal(d.sport,sport)
    assert.equal(d.edits.length,0)
    assert.equal(d.notes.length,0)
    assert.equal(d.teams.length,2)
    assert.equal(d.duration,scenes.find(q=>q.id===id).duration)
    assert.equal(d.frames[0].t,0)
    if(sport==='basketball'){
      assert.equal(d.frames.length,376)
      assert.ok(d.frames.every(f=>f.players.length===10 && f.ball?.source==='coordinates'))
      assert.ok(d.frames.every(f=>f.players.every(p=>p.id.match(/^[AB][1-5]$/))))
    }
    const h=new CourtHistory(d),speak=commentaryClock()
    const said=[]
    let last
    for(const f of h.frames){
      if(f.t<t)continue
      const {view}=speak(courtWatch(h,f.t))
      if(view && view!==last){
        const c=view.cue
        said.push(c[view.tone])
        assert.ok(c.at<=f.t)
      }
      last=view
    }
    assert.match(said[0],now,id)
    assert.match(said[1],later,id)
    const short=new CourtHistory({...d,duration:t,frames:d.frames.filter(f=>f.t<=t)})
    const frozen=courtWatch(short,t),full=courtWatch(h,t)
    assert.equal(frozen.phase,full.phase)
    assert.equal(frozen.key,full.key)
    for(const field of ['caution','good','next'])assert.equal(frozen[field],full[field])
    d.teams[0]='잘못 수정한 이름'
    d.edits.push({type:'ignore',t:0,end:1})
    d.frames[0].players.length=0
    const reset=await openScene(sport,id)
    assert.notEqual(reset.teams[0],d.teams[0])
    assert.equal(reset.edits.length,0)
    assert.ok(reset.frames[0].players.length)
  }
})
