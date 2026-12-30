// Expose the actual route gates in this Node process. Only the export list is extended.
import {strict as assert} from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import {registerHooks} from 'node:module'
import {pathToFileURL} from 'node:url'

const file=k=>pathToFileURL(path.join(process.argv[2],k+'.mjs')).href
const target=file('tactics')
let opened=0
const hook=registerHooks({
  load(url,ctx,next){
    const r=next(url,ctx)
    if(url!==target)return r
    assert.equal(++opened,1)
    const source=fs.readFileSync(new URL(url),'utf8')+'\nexport {sequence,interruptedExchange,handoff,observedPlay}\n'
    return {...r,source}
  }
})
const {observedMoment,observedPlay,observationBuffer,passCoverage,sequence,handoff,localShape,
  interruptedExchange,tacticSequences,tacticalComparison}=await import(target)
const {empty}=await import(file('match'))
hook.deregister()
assert.equal(opened,1)
const game=JSON.parse(fs.readFileSync(0,'utf8')),ed=empty()
const ids=items=>items.map(r=>r.id).sort()
const mask=criteria=>criteria.map(c=>c.pass==null?'-':c.pass?'1':'0').join('')
const tested=['escape','direct','switch','keeper','wing','backThree','tiki']

function evaluate(ctx,cards){
  const z=tacticalComparison(ctx,cards,{direction:0,includeFormation:false})
  const scores=Object.fromEntries(z.profiles.filter(r=>tested.includes(r.id)).map(r=>[r.id,mask(r.criteria)]))
  const top=z.ranked[0]?.matched||0
  return {top,direction:z.direction,ready:!!z.profiles.length,best:ids(z.ranked.filter(r=>r.matched===top)),
          eligible:ids(z.ranked),scores}
}
function assess(e){
  const cards=tacticSequences(game,ed,e.known,{since:e.known-8.01})
  const ctx=observedMoment(game,ed,e.known,e.side,cards,observationBuffer(game.fps))
  const check=evaluate(ctx,cards)
  const parent=cards.find(q=>q.flows.some(f=>f.id===e.id))
  const flow=parent?.flows.find(q=>q.id===e.id)
  const record=handoff(game,ed,e)
  assert.equal(Boolean(record),Boolean(flow))
  const packets=sequence(game,ed,e.from,e.known,e.scene)
  assert.ok(packets&&packets[0].t===e.from&&packets[0].owner===e.track)
  const end=packets.find(f=>f.t===e.t)
  assert.ok(end&&end.owner===e.other)
  const first=packets[0].p.find(p=>p[0]===e.track)
  const last=end.p.find(p=>p[0]===e.other)
  assert.ok(first[1]===e.side&&last[1]===e.side)
  const range=Math.hypot(last[7]-first[7],last[8]-first[8])
  const far=range>58
  const interruption=interruptedExchange(packets,ed,e.track,e.other,e.t)
  const valid=!!localShape(packets[0],ed)&&!!localShape(end,ed)
  const lost=interruption?'interruption':!valid?'invalid':far?'distance':null
  assert.equal(lost===null,Boolean(flow))
  const state={id:e.id,far,interruption,covered:false,check,single:[],separate:{}}
  if(lost)return {...state,result:lost}
  assert.ok(flow.from===e.track&&flow.to===e.other&&flow.start===e.from&&flow.end===e.t&&flow.known===e.known)
  const one=[{...parent,flows:[flow]}],local=evaluate(ctx,one)
  state.single=local.eligible.filter(k=>tested.includes(k))
  state.separate=local.scores
  state.covered=!passCoverage(ctx.samples,flow)
  let result='accepted'
  if(!check.ready||!local.ready)result='hold'
  else if(!state.covered)result='ball'
  else if(!observedPlay(ctx,one).passes.some(p=>p.id===e.id))result='stopped'
  else if(!state.separate.switch.startsWith('11'))result='position'
  else if(!state.single.includes('switch')){
    assert.ok(['1100','11-0'].includes(state.separate.switch))
    result=state.separate.switch==='1100'?'support':'unknown'
  }else if(!state.check.eligible.includes('switch'))result='context'
  assert.equal(result==='accepted',state.single.includes('switch')&&state.check.eligible.includes('switch'))
  return {...state,result}
}
process.stdout.write(JSON.stringify(game.events.filter(e=>e.id.startsWith('new-')).map(assess)))
