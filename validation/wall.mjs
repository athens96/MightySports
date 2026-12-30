// Evaluate each partial interval independently. The public wall routines remain unchanged.
import { createInterface } from 'node:readline'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
const load=file=>import(pathToFileURL(path.join(process.argv[2],file+'.mjs')))
const {empty,frameIndex}=await load('match')
const {wallAt,liveWall}=await load('tactics')
const ed=empty()
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])
function reason(frames,now,f){
  if(!f)return 'window'
  const point=f.b.slice(4)
  if(point.length!==2)return 'ball'
  if(!Number.isInteger(f.owner))return 'taker'
  const player=f.p.find(v=>v[0]===f.owner)
  if(!player || distance(player.slice(7),point)>3.5)return 'taker'
  const d=distance(point,[point[0]<52.5?0:105,34])
  if(d<12 || d>42)return 'range'
  const from=frameIndex(frames,now-0.8)
  if(from<0)return 'history'
  const history=frames.slice(from)
  if(now-history[0].t<0.55 || history.some((v,i)=>i && v.t-history[i-1].t>.155))return 'history'
  const seen=history.filter(x=>x.b.length===6)
  if(seen.length<Math.max(3,.72*history.length))return 'missing'
  if(seen.some(v=>distance(point,v.b.slice(4))>1.6))return 'moving'
  return 'players'
}
function predict(history,now){
  const f=history.at(-1)
  const match={settings:{home:'H',away:'A',start:now-2.2,end:now,skip:[]},
    frames:history,events:[],projection:{method:'coordinates'},fps:10}
  const here=f && now-f.t<=.1300001?f:undefined
  const immediate=wallAt(match,ed,now,here?.owner)
  const card=liveWall(match,ed,now)
  const why=reason(history,now,here)
  if(immediate && (!card||why!=='players'))throw Error('instant wall and display disagree')
  return [immediate?'yes':why,card?.wall?.members.length??0,card?Math.round(1000*(now-card.wall.at)):null]
}
function play(batch){
  const common=batch.samples.map(([ms,players,ball,ids])=>({
    t:ms/1000,scene:1,period:'1',state:'play',map:true,calibrated:true,
    p:players.map(([id,a,x,y])=>[id,a?'A':'H','player',null,null,null,null,x,y]),
    b:ball?[null,null,1,'coordinates',...ball]:[],ids
  }))
  return batch.ends.map(end=>{
    const now=end/1000
    const source=common.filter(x=>x.t>=now-2.2-1e-6 && x.t<=now)
    if(!source.length)return Array.from({length:4},()=>['window',0,null])
    return [0,1,2,3].map(k=>{
      const frames=source.map(x=>{
        const u=k===3 && batch.threshold<=end?4:k
        const f={...x,owner:x.ids[u]}
        if(k===3)f.b=[null,null,1,'coordinates',...batch.target[u-3]]
        delete f.ids
        return f
      })
      return predict(frames,now)
    })
  })
}
for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
  const {key,batch}=JSON.parse(line)
  process.stdout.write(JSON.stringify({key,values:batch.map(play)})+'\n')
}
