// Sample the optional ring at every source tick, including the interval
// between two measurements. No reference labels enter this process.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { foot } from '../tools/sources.mjs'
import { markable } from '../web/watch.mjs'
const { empty }=await import(new URL('match.mjs',foot))
const { soccerReader,soccerLight }=await import(new URL('commentary.mjs',foot))

const [path,...selected]=process.argv.slice(2)
for(const name of readdirSync(path).filter(s=>/^SNGS-\d+\.json$/.test(s)).sort()){
  if(selected.length && !selected.includes(name.replace('.json','')))continue
  const {version,rows,events}=JSON.parse(readFileSync(join(path,name)))
  const {width,height,native,n,hz}=version
  if(width!==1280 || height!==720 || native!==25 || n!==750)throw Error('wrong source size')
  const frames=rows.map(r=>r.at(-1))
  const record={fps:hz,frames,events:events.map((e,i)=>({...e,id:'v'+i})),
    info:{sampleWidth:width,sampleHeight:height,duration:n/native},
    settings:{start:0,end:n/native,home:'H',away:'A',skip:[]},colors:['#15705f','#ba4b24']}
  const read=soccerReader(),ed=empty(),raw=[],shown=[]
  let slot=-1,current
  for(let i=0;i<n;i++){
    const t=i/native
    if(!current || t-current.t>=.075)current=read(record,ed,t,'')
    while(slot+1<frames.length && frames[slot+1].t<=t)slot++
    if(slot<0)continue
    const f=frames[slot],b=f.b,source=rows[slot][0]
    if(f.state==='play' && ['joint','expert','detail','zoom'].includes(b[3]))raw.push([i,source,...b.slice(0,2)])
    const light=markable(current) && soccerLight(record,ed,t,true)
    if(!light)continue
    if(light.time!==f.t || light.time>t || source>i || Math.abs(light.radius*width-18)>1e-8 ||
       Math.abs(light.point[0]*width-b[0])>.001 || Math.abs(light.point[1]*height-b[1])>.001)throw Error('stale or future ball')
    shown.push([i,source,...b.slice(0,2)])
  }
  console.log(JSON.stringify({name,raw,shown}))
}
