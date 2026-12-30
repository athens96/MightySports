// One instant per pass. No velocity, preceding trajectory or future outcome.
// The passer is supplied by the event snapshot, not estimated by the program.
import {createInterface} from 'node:readline'
import {pathToFileURL} from 'node:url'
import path from 'node:path'
const input = name => import(pathToFileURL(path.join(process.argv[2],name+'.mjs')))
const {empty} = await input('match')
const {observedMoment,planDraft,comparePlan} = await input('tactics')
function check(f) {
  const ed = empty()
  const r = {
    settings:{home:'소유',away:'수비',start:f.t,end:f.t,skip:[]},
    frames:[f],events:[],projection:{method:'coordinates'},fps:1
  }
  const attack = observedMoment(r,ed,f.t,'H',[])
  const defend = observedMoment(r,ed,f.t,'A',[])
  const test = (ctx,kind)=>comparePlan(ctx,planDraft(ctx,kind)).status
  if (!attack.shape.attack || !defend.shape.defense) return null
  const press = test(defend,'press')
  const support = test(attack,'support')
  return {
    press, support, defend:defend.shape.out.length, attack:attack.shape.out.length,
    count:attack.shape.support.length,
    nearest:defend.shape.near[0]?.d??null, close:defend.shape.pressing.length
  }
}
for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})) {
  const {key,frames} = JSON.parse(line)
  process.stdout.write(JSON.stringify({key,results:frames.map(check)})+'\n')
}

