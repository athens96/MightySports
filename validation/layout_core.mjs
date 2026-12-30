// Single snapshots only. Team role and defended end are inputs. The provider
// reference, the next picture and the result of the pass never reach this code.
import {createInterface} from 'node:readline'
import {pathToFileURL} from 'node:url'
import path from 'node:path'
const lib = name => import(pathToFileURL(path.join(process.argv[2],name + '.mjs')))
const {empty, formations, planKinds} = await lib('match')
const {comparePlan, nearestFormations, observedMoment, planDraft} = await lib('tactics')
const limit = planKinds.formation.initial

function forSide(r, edits, team, direction) {
  const ctx=observedMoment(r, edits, r.frames[0].t, team, [])
  const out=ctx.shape.out
  const fit=nearestFormations(out, direction)
  if(!fit.choices.length) return {n:out.length}
  if(out.length!==10 || fit.choices.length!==formations.length || ctx.reason)
    throw new Error('formation gate mismatch')
  const pass=[]
  for(const choice of fit.choices) {
    const plan={...planDraft(ctx,'formation'),formation:choice.formation,direction}
    const score=comparePlan(ctx,plan)
    if(score.status!==(choice.mean<=limit?'met':'adjust') || score.formation.mean!==choice.mean)
      throw new Error('threshold does not reproduce plan comparison')
    if(score.status==='met') pass.push(choice.formation)
  }
  if((pass.length===0)!==fit.weak)throw new Error('distance gate mismatch')
  return {n:10,top:fit.choices.slice(0,3).map(x=>x.formation),weak:fit.weak,
    close:fit.close,met:pass,first:Math.round(fit.choices[0].mean*1000)/1000}
}

function one([f,sign,teams]) {
  const r={settings:{home:'H',away:'A',start:f.t,end:f.t,skip:[]},
    frames:[f],events:[],projection:{method:'coordinates'},fps:10}
  const edits=empty()
  if(![1,-1].includes(sign))throw new Error('no orientation')
  return teams.map(s=>forSide(r,edits,s,s==='H'?sign:-sign))
}
for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})) {
  const {key,batch}=JSON.parse(line)
  process.stdout.write(JSON.stringify({key,choices:formations,limit,results:batch.map(one)})+'\n')
}

