// Stress the same on-video label placement as a spectator at 1280x720.
// Every track gets a separate trial. This is not the set of generated lines.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { foot } from '../tools/sources.mjs'
import { playerLabels, playerFeet } from '../web/watch.mjs'
const { empty }=await import(new URL('match.mjs',foot))
const { soccerReader }=await import(new URL('commentary.mjs',foot))
const box={left:0,top:0,width:1280,height:720}
const geometry={box,media:who=>({picture:box,point:who.spot})}
const path=process.argv[2]
const requested=process.argv.slice(3)
for(const name of readdirSync(path).filter(s=>/^SNGS-\d+\.json$/.test(s)).sort()){
  if(requested.length && !requested.includes(name.replace('.json','')))continue
  const {version,rows,events}=JSON.parse(readFileSync(join(path,name)))
  const frames=rows.map(r=>r.at(-1))
  const end=frames.at(-1).t+1/version.hz
  const record={fps:version.hz,frames,events:events.map((e,i)=>({...e,id:'v'+i})),
    info:{sampleWidth:version.width,sampleHeight:version.height,duration:end},
    settings:{start:frames[0].t,end,home:'H',away:'A',skip:[]},colors:['#15705f','#ba4b24']}
  const read=soccerReader(),ed=empty()
  const trials=[]
  let underway=[],next=.5
  for(let i=0;i<frames.length;i++){
    const {t}=frames[i]
    const current=read(record,ed,t)
    if(t>=next-.00001){
      next+=3.6
      underway=[]
      if(current.wait || current.board?.time!==t)continue
      for(const who of current.board.players){
        if(!who.spot || !['H','A'].includes(who.side))continue
        const display=[],boots=[]
        const cue={...current,board:{...current.board,pins:[{id:who.id,title:'가상 선택'}]}}
        trials.push([i,who.id,display,boots])
        underway.push({place:playerLabels(),entry:{cue,shown:t},display,boots})
      }
    }
    for(const {place,entry,display,boots} of underway){
      if(t-entry.shown>=3.6-.00001)continue
      const hits=place(entry,current,geometry)
      if(hits.length)display.push(i)
      for(const {foot,x} of playerFeet(entry.cue,current,hits))boots.push([i,x,foot.y,foot.rx,foot.ry])
    }
  }
  console.log(JSON.stringify({name,version,trials}))
}
