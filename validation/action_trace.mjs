// Feed only the coordinates and app-generated events. No provider annotations are loaded.
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
const load = name => import(pathToFileURL(path.join(process.argv[2], name + '.mjs')))
const { nextEvidence, empty } = await load('match')
const { coachingMoment, coachingSequences, tacticalComparison, movementReturns, observationBuffer, tacticalStyles } = await load('tactics')
const { observedPlay, styleChecks } = await import(pathToFileURL(process.argv[3]))
const r = JSON.parse(fs.readFileSync(0,'utf8'))
const ed = empty()
const relevant = ['direct','switch','wing','tiki','counter']
const menu=Object.keys(tacticalStyles)
const lane=y=>y<68/3?-1:y>136/3?1:0
const binary=c=>c.map(e=>e.pass==null?'?':e.pass?'1':'0').join('')
const ranked=(obj,key)=>obj.ranked.findIndex(x=>x.id===key)
function frame(record,t,cards,read) {
  if(cards.some(c=>c.known>t+1e-7))throw Error('future card')
  const check=[],samples=[]
  for (const team of ['H','A']) {
    const ctx=coachingMoment(record,ed,t,team,cards,read)
    if(ctx.last?.t!==t) throw Error('timestamp')
    const direction=team==='H'?record.homeDirection:-record.homeDirection
    const value=tacticalComparison(ctx,cards,{direction})
    const best=value.ranked[0]?.matched||0
    const tied=value.ranked.filter(p=>p.matched===best).map(p=>p.id).sort()
    check.push([ctx.shape.out.length,ctx.shape.owner?.id??null,best,tied])
    if(!value.profiles.length){ samples.push(null); continue }
    const play=observedPlay(ctx,cards)
    const criteria=styleChecks(ctx,play,direction)
    for(const p of value.profiles){
      const facts=criteria[p.id]
      if(!facts||binary(facts)!==binary(p.criteria)||facts.length!==4||
        facts.filter(c=>c.pass===true).length!==p.matched||
        (ranked(value,p.id)>=0)!==p.qualified)throw Error('unequal evidence '+p.id)
    }
    const f=play.passes, p=f.at(-1),cross=f.findLast(v=>lane(v.a[1])*lane(v.b[1])===-1)
    const levels={},tests={}
    for(const k of relevant){
      const code=binary(criteria[k])
      const marked=code.startsWith('11')&&code.split('1').length>=4
      const score=tied.includes(k)?(tied.length===1?3:2):ranked(value,k)>=0?1:0
      if(marked!==Boolean(score))throw Error('inconsistent qualifications '+k)
      if(score)levels[k]=score
      tests[k]=code
    }
    if(f.some(e=>e.known>t||e.team!==team||!e.pass)||play.regain?.known>t)throw Error('late identity')
    if((levels.direct||levels.wing)&&!p||levels.switch&&!cross||levels.tiki&&f.length<4||
       levels.counter&&!play.regain)throw Error('missing action id')
    samples.push(f.length||play.regain?{ids:f.map(e=>e.id),cross:cross?.id||null,regain:play.regain?.id||null,
      levels,tests}:false)
  }
  return {check,samples}
}

const check=[],sparse=[],actors=[]
let prev
for(const [i,f]of r.frames.entries()){
  const t=f.t
  if(!Number.isInteger(t))continue
  if(!prev||t+.0001>=prev.next){
    prev={t,cards:coachingSequences(r,ed,t),read:observationBuffer(r.fps),next:nextEvidence(r,ed,t,{includeShirts:false})}
  }else{
    prev.cards.push(...movementReturns(r,ed,t,prev.t).filter(c=>c.known>prev.t))
    prev.t=t
  }
  const output=frame(r,t,prev.cards,prev.read)
  check.push([f.scene,t,...output.check])
  for(const [side,record] of output.samples.entries()){
    if(record)actors.push({t,side:side?'A':'H',scene:f.scene,...record})
  }
  if(t%60===17){
    const past={...r,frames:r.frames.slice(0,i+1),events:r.events.filter(e=>e.known<=t+1e-7)}
    const sample=frame(past,t,coachingSequences(past,ed,t),observationBuffer(r.fps))
    if(JSON.stringify(output)!==JSON.stringify(sample))throw Error('independent history differs at '+t)
    sparse.push(t)
  }
}
process.stdout.write(JSON.stringify({check,actors,sparse,menu}))
