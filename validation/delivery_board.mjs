// Only the native observation stream and the saved motion candidates reach this process.
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {isDeepStrictEqual} from 'node:util'

const use=k=>import(pathToFileURL(path.join(process.argv[2],k+'.mjs')))
const {empty}=await use('match')
const {observedMoment,observationBuffer,tacticalComparison,tacticSequences,tacticalStyles,passCoverage}=await use('tactics')
const r=JSON.parse(fs.readFileSync(0,'utf8'))
const names=Object.keys(tacticalStyles)
const kept=new Set(['keeper','direct','switch','wing','escape','backThree','tiki'])
if(names.length!==18||[...kept].some(k=>!names.includes(k)))throw Error('tactical catalogue')
const ed=empty()
const groups=t=>t.map(x=>x.id).sort()
const mask=q=>q.criteria.map(s=>s.pass==null?'-':s.pass?'1':'0').join('')

function evaluate(ctx,cards,direction,focus){
  function run(items){return tacticalComparison(ctx,items,{direction,includeFormation:false})}
  const trial=run(cards)
  const one=focus?run([{...focus.owner,flows:[focus.flow]}]):null
  const top=trial.ranked[0]?.matched||0
  const conditions=Object.fromEntries(trial.profiles.filter(s=>kept.has(s.id)).map(x=>[x.id,mask(x)]))
  const single=one?.profiles.filter(s=>kept.has(s.id))||[]
  return {direction:trial.direction,ready:Boolean(trial.profiles.length),top,
    best:groups(trial.ranked.filter(q=>q.matched===top)),eligible:groups(trial.ranked),conditions,
    separate:Object.fromEntries(single.map(q=>[q.id,mask(q)])),
    alone:one?groups(one.ranked.filter(q=>kept.has(q.id))):[]}
}

function assess(record,e,buffer){
  const until=e.known
  const cards=tacticSequences(record,ed,until,{since:until-8.01})
  const ctx=observedMoment(record,ed,until,e.side,cards,buffer)
  if(ctx.last&&ctx.last.t>until+1.e-7)throw Error('later observation')
  let focus=null
  for(const owner of cards){
    if(owner.known>until+1.e-7)throw Error('later card')
    for(const flow of owner.flows){
      if(flow.known>until+1.e-7)throw Error('later evidence')
      if(flow.id!==e.id)continue
      if(focus||!flow.pass||flow.team!==e.side||flow.from!==e.track||
        flow.to!==e.other||flow.known!==e.known||flow.scene!==e.scene)throw Error('incorrect delivery')
      focus={owner,flow}
    }
  }
  const f=focus?.flow
  const sign=(e.side==='H'?1:-1)*record.homeDirection
  const seen=evaluate(ctx,cards,0,focus)
  const known=evaluate(ctx,cards,sign,focus)
  if(known.direction!==sign)throw Error('explicit direction unavailable')
  if(seen.direction===sign&&!isDeepStrictEqual(seen,known))throw Error('input parity')
  const route=f?{a:f.a,b:f.b,start:f.start,end:f.end,covered:!passCoverage(ctx.samples,f)}:null
  return {id:e.id,sign,route,seen,known}
}
const buffer=observationBuffer(r.fps)
const answers=[]
let checks=0
for(const e of r.events){
  if(e.type!=='pass')continue
  const result=assess(r,e,buffer)
  if(answers.length%25===0){
    const visible={...r,events:r.events.filter(q=>q.known<=e.known),frames:r.frames.filter(f=>f.t<=e.known)}
    const other=assess(visible,e,observationBuffer(r.fps))
    if(!isDeepStrictEqual(result,other))throw Error('prefix mismatch at '+e.id)
    checks++
  }
  answers.push(result)
}
process.stdout.write(JSON.stringify({answers,checks,names}))

