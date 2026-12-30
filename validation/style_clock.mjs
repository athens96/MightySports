// Replay the live tactics comparison at fixed whole seconds on both sides.
// No vendor phase or choice is passed to this process.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
const load = key => import(pathToFileURL(path.join(process.argv[2],key+'.mjs')))
const { nextEvidence, empty } = await load('match')
const { coachingMoment, coachingSequences, tacticalComparison, movementReturns, observationBuffer, tacticalStyles } = await load('tactics')
const record = JSON.parse(fs.readFileSync(0,'utf8'))
const ed = empty()

function checkFrame(r,t,cards,read) {
  const row = []
  for(const side of ['H','A']){
    const ctx = coachingMoment(r,ed,t,side,cards,read)
    if(ctx.last?.t!==t) throw Error('mismatched time')
    const value = tacticalComparison(ctx,cards,{direction:side==='H'?r.homeDirection:-r.homeDirection})
    const score = value.ranked[0]?.matched ?? 0
    const tied = value.ranked.filter(s=>s.matched===score).map(s=>s.id).sort()
    if(tied.length&&![3,4].includes(score)) throw Error('unexpected score')
    row.push([ctx.shape.out.length,ctx.shape.owner?.id??null,score,tied])
  }
  return row
}

let cache
const frames=[],checks=[]
for(const [i,f] of record.frames.entries()){
  const {t}=f
  if(Math.abs(t-Math.round(t))>1e-6)continue
  if(!cache||t+.0001>=cache.next){
    cache={t,cards:coachingSequences(record,ed,t),read:observationBuffer(record.fps),
      next:nextEvidence(record,ed,t,{includeShirts:false})}
  }else{
    const add=movementReturns(record,ed,t,cache.t).filter(c=>c.known>cache.t)
    cache.cards.push(...add)
    cache.t=t
  }
  if(cache.cards.some(c=>c.known>t+1e-6)) throw Error('future evidence')
  const sample=checkFrame(record,t,cache.cards,cache.read)
  frames.push([f.scene,t,...sample])
  // An independent read from a physically truncated history, not only a
  // different playhead. The original period settings are kept intact.
  if(Math.round(t)%60===17){
    const earlier={...record,frames:record.frames.slice(0,i+1),events:record.events.filter(e=>e.known<=t+1e-6)}
    const reference=checkFrame(earlier,t,coachingSequences(earlier,ed,t),observationBuffer(record.fps))
    checks.push([f.scene,t,...reference])
  }
}
process.stdout.write(JSON.stringify({frames,checks,menu:Object.keys(tacticalStyles)}))

