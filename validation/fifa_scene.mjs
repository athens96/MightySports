// One genuine StatsBomb 360 image per call. The ball and the player in possession
// are supplied. No identity across instants or information about the pass outcome.
import {createInterface} from 'node:readline'
import {pathToFileURL} from 'node:url'
import path from 'node:path'

const web = file => import(pathToFileURL(path.join(process.argv[2],file+'.mjs')))
const {empty, planKinds} = await web('match')
const {observedMoment, comparePlan, planDraft} = await web('tactics')

for (const [key, value] of Object.entries({switch:32, press:3, wide:36, compact:30})) {
  if (planKinds[key].initial!==value) throw Error('different plan '+key)
}

function fromShape(ctx, forward) {
  const s=ctx.shape
  const players=s.out.map(p=>p.id).sort((a,b)=>a-b)
  const positions=s.out.map(p=> forward?p.xy[0]:105-p.xy[0]).sort((a,b)=>a-b)
  const n=positions.length
  const center=n ? (positions[Math.floor((n-1)/2)]+positions[Math.floor(n/2)])/2 : null
  const carrier=forward ? s.owner.xy[0] : 105-s.owner.xy[0]
  return {players,center,width:s.width,length:s.depth,height:positions[0]??null,
          behind:positions.filter(x=>x<=carrier).length}
}

function analyse(f) {
  if(f.t<0||!Number.isInteger(f.scene)||f.b[3]!=='coordinates'||f.state!=='play')throw Error('snapshot')
  const ed=empty(), t=f.t
  const r={settings:{home:'소유',away:'수비',start:t,end:t,skip:[]},
           frames:[f],events:[],projection:{method:'coordinates'},fps:1}
  const home=observedMoment(r,ed,t,'H',[]),away=observedMoment(r,ed,t,'A',[])
  if (!home.shape.attack||!away.shape.defense) return null
  if (home.samples.length!==1||away.samples.length!==1||
      home.shape.owner.id!==f.owner||away.shape.owner.id!==f.owner) throw Error('frame identity')
  const test=(ctx,k)=>comparePlan(ctx,planDraft(ctx,k)).status
  return {attack:fromShape(home,true),defend:fromShape(away,false),
          press:test(away,'press'),compact:test(away,'compact'),support:test(home,'support'),wide:test(home,'wide'),
          nearest:away.shape.near[0]?.d??null,close:away.shape.pressing.length}
}

for await(const q of createInterface({input:process.stdin,crlfDelay:Infinity})){
  const d=JSON.parse(q)
  if(Object.keys(d).sort().join(' ')!=='frames key')throw Error('unexpected inputs')
  process.stdout.write(JSON.stringify({key:d.key,rows:d.frames.map(analyse)})+'\n')
}

