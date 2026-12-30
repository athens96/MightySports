// Supplementary distance sweep after seeing the default. The same 12 plans
// and same players are evaluated at every integer radius from 1 to 8 m.
import {createInterface} from 'node:readline'
import {pathToFileURL} from 'node:url'
import path from 'node:path'
const lib=name=>import(pathToFileURL(path.join(process.argv[2],name+'.mjs')))
const {empty, formations, planKinds} = await lib('match')
const {comparePlan, planDraft, observedMoment} = await lib('tactics')
const limits=Array.from({length:8},(_,i)=>i+1)
if(planKinds.formation.min!==limits[0] || planKinds.formation.initial!==limits.at(-1))throw Error('default changed')
function one([frame,sign,teams]){
  if(teams.length!==1 || ![1,-1].includes(sign))throw Error('not a defensive release')
  const team=teams[0], direction=team==='H'?sign:-sign
  const r={settings:{home:'H',away:'A',start:frame.t,end:frame.t,skip:[]},
    frames:[frame],events:[],projection:{method:'coordinates'},fps:10}
  const ctx=observedMoment(r, empty(), frame.t, team, [])
  if(ctx.shape.out.length!==10)return [null]
  const base={...planDraft(ctx,'formation'),direction}
  const mask={}
  for(const formation of formations){
    const met=[]
    for(const limit of limits){
      const q=comparePlan(ctx,{...base,formation,limit})
      if(q.status==='wait')return [null]
      if(!['adjust','met'].includes(q.status) || (q.status==='met')!==(q.formation.mean<=limit))
        throw Error('unexpected plan decision')
      if(q.status==='met')met.push(limit)
    }
    if(met.length && met[0]+met.length!==9)throw Error('non-monotone judgement')
    mask[formation]=met[0]??null
  }
  return [mask]
}
for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})) {
  const {key,batch}=JSON.parse(line)
  process.stdout.write(JSON.stringify({key,choices:formations,limit:8,results:batch.map(one)})+'\n')
}

