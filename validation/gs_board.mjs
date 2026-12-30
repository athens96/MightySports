// Compare two sides of a single observation. Never pass the desired formation to the ranker.
import {createInterface} from 'node:readline'
import {pathToFileURL} from 'node:url'
import path from 'node:path'

const web=name=>import(pathToFileURL(path.join(process.argv[2],name+'.mjs')))
const {observedMoment,nearestFormations,comparePlan,planDraft}=await web('tactics')
const {empty,planKinds,formations}=await web('match')
const limits=['wide','compact','formation'].map(k=>planKinds[k].initial)
function sideOfField(r,edits,side,sign) {
  const ctx=observedMoment(r,edits,r.frames[0].t,side,[])
  const {out,width,depth}=ctx.shape
  const fit=nearestFormations(out,sign)
  const ids=out.map(p=>p.id)
  const ready=out.length===10 && width>=15 && depth>=12
  if (ready!==Boolean(fit.choices.length)||new Set(ids).size!==ids.length)
    throw new Error('unexpected shape conditions')
  if(!ready)return {ids,width,depth}
  const accepted=[]
  for(const choice of fit.choices) {
    const trial={...planDraft(ctx,'formation'),formation:choice.formation,direction:sign}
    const result=comparePlan(ctx,trial)
    if(choice.mean!==result.formation.mean||result.status!==(choice.mean<=limits[2]?'met':'adjust'))
      throw new Error('different threshold or distance')
    if(result.status==='met')accepted.push(choice.formation)
  }
  if(ctx.reason||fit.choices.length!==formations.length||fit.weak!==(accepted.length===0))
    throw new Error('candidate count or support changed')
  return {ids,width,depth,top:fit.choices.slice(0,3).map(q=>q.formation),accepted,
    mean:fit.choices[0].mean,clear:!fit.weak&&!fit.close,weak:fit.weak,close:fit.close}
}
function inspect([f,left,hz]) {
  if(f.owner!=null||f.b.length||!['H','A'].includes(left))throw new Error('unexpected possession or team')
  const r={settings:{home:'H',away:'A',start:0,end:30,skip:[]},frames:[f],events:[],fps:hz}
  const ed=empty()
  return [sideOfField(r,ed,left,1),sideOfField(r,ed,left==='H'?'A':'H',-1)]
}
for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
  const {key,frames}=JSON.parse(line)
  process.stdout.write(JSON.stringify({key,limits,formations,observations:frames.map(inspect)})+'\n')
}

