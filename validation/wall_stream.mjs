// Only numeric positions and temporary track numbers enter this process.
import {createInterface} from 'node:readline'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
const use=k=>import(pathToFileURL(path.join(process.argv[2],k+'.mjs')))
const {empty}=await use('match')
const {wallAt,liveWall}=await use('tactics')
const ed=empty()
const step=(r,t,f)=>{
  const a=wallAt(r,ed,t,f.owner)
  const b=liveWall(r,ed,t)
  if(a&&(!b||a.members.length!==b.wall.members.length))throw Error('live wall missing')
  return [a?.members.length??0,b?.wall?.members.length??0]
}
function run(q){
  if(!Number.isInteger(q.skip)||q.skip<0||q.skip>22)throw Error('prefix')
  const made=q.samples.map(([n,raw,ball])=>({
    t:n/10,scene:1,period:'1',state:'play',map:true,calibrated:true,
    p:raw.map(([id,code,x,y])=>[id,code?'A':'H','player',null,null,null,null,x,y]),
    b:ball?[null,null,1,'coordinates',...ball]:[]
  }))
  let verified=0
  const readings=[]
  for(let k=0;k<3;k++){
    const r={settings:{home:'H',away:'A',start:0,end:0,skip:[]},frames:[],events:[],
             projection:{method:'coordinates'},fps:10}
    const result=[]
    for(let i=0;i<made.length;i++){
      const f={...made[i],owner:q.samples[i][3][k]}
      const t=f.t
      r.settings.end=t
      r.frames.push(f)
      if(i<q.skip)continue
      const a=step(r,t,f)
      if(i===q.skip || i===made.length-1 || i===Math.floor(made.length/2)){
        const brief={...r,frames:r.frames.slice(-23)}
        const b=step(brief,t,f)
        if(a[0]!==b[0] || a[1]!==b[1])throw Error('past needed across boundary')
        verified++
      }
      result.push(a)
    }
    readings.push(result)
  }
  return {key:q.key,readings,verified}
}
for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
  process.stdout.write(JSON.stringify(run(JSON.parse(line)))+'\n')
}
