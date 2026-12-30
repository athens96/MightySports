// Stress the image channel without reading the annotation files.
import { readFileSync,readdirSync } from 'node:fs'
import { join } from 'node:path'
import { foot } from '../tools/sources.mjs'
import { auditTimeline } from '../tools/watch-audit.mjs'
const {soccerReader}=await import(new URL('commentary.mjs',foot))
const {empty}=await import(new URL('match.mjs',foot))

// Mirror the server's screen-space control test on the stored rounded boxes.
// Do not carry a pitch-based veto into a masked replay.
function imageOnly(row) {
  const {state,scene,t}=row
  const p=row.p.map(q=>q.slice(0,7))
  const b=row.b.slice(0,4)
  const candidates=[]
  if(b.length && !['flow','air'].includes(b[3]))for(const [id,side,role,x,y,r,d] of p){
    if(side==='?' || role!=='player')continue
    const h=Math.max(12,d-y)
    const dx=((x+r)/2-b[0])/h,dy=(d-b[1])/h
    const cost=Math.hypot(dx,1.3*dy)
    if(dy>-.34 && dy<.48 && cost<.74)candidates.push({id,cost})
  }
  candidates.sort((a,b)=>a.cost-b.cost)
  const [first,second]=candidates
  const owner=first && (!second || second.cost-first.cost>=.13) ? first.id : null
  return {state,scene,t,p,b,owner,map:false,kitDoubts:row.kitDoubts}
}

function exercise({rows,version,events},mode){
  const frames=rows.map(r=>mode==='masked'?imageOnly(r.at(-1)):r.at(-1))
  const end=frames.at(-1).t+1/version.hz
  const record={fps:version.hz,frames,events:mode==='masked'?[]:events.map((e,i)=>({...e,id:'v'+i})),
    info:{sampleWidth:version.width,sampleHeight:version.height,duration:end},
    settings:{start:frames[0].t,end,home:'H',away:'A',skip:[]},colors:['#15705f','#ba4b24']}
  const analysis=soccerReader(),ed=empty(),opportunities=[],spoken=[]
  const byTime=new Map(frames.map((f,i)=>[f.t,i]))
  const describe=c=>{
    const {a,b,...rest}=c.screenReading
    const find=id=>c.board.players.find(p=>p.id===id).side
    const index=byTime.get(c.board.time)
    if(!c.board.screen || frames[index].map || c.direction || c.board.owner || c.plan || c.passIds ||
       c.tactics || c.flow || c.board.option)throw Error('field evidence despite masking')
    return {...rest,index,scene:c.scene,a,b,side:find(a),other:b==null?undefined:find(b),
      companion:rest.mate==null?undefined:find(rest.mate),marking:rest.rival==null?undefined:find(rest.rival)}
  }
  const lanes=[],positions=[]
  let boards=0
  const stats=auditTimeline(frames.map(f=>f.t),t=>analysis(record,ed,t),{
    onFrame(c) {
      if(c.board?.screen)boards++
      if(c.screenReading)opportunities.push(describe(c))
      else if(c.layout?.screenReading)opportunities.push(describe(c.layout))
    },
    onCue({cue:c,shown,tone}){
      if(c.screenReading)spoken.push(describe(c))
      if(c.ballCompare){
        const q=c.ballCompare, before=c.reply?.before?.board
        if(!c.gapped || !c.reply?.result || c.reply.delivery || c.board.pins.length ||
            !before || before.time!==q.start || c.at!==c.board.time || c.board.owner!=null ||
            c.board.passes.length || c.board.trail.length || c.board.option)throw Error('ball-only response')
        positions.push({scene:c.scene,side:c.side,index:byTime.get(c.board.time),shown,
          start:byTime.get(q.start),points:q.times.map(t=>byTime.get(t)),kind:q.kind,
          relative:q.relative,receiver:before.pins.find(p=>p.kind==='option').id})
      }
      if(!c.watchFor?.key.startsWith('lane/') || c.delayed || c.reply)return
      const [,sender,receiver]=c.watchFor.key.split('/').map(Number)
      if(mode==='masked' || c.board.owner!==sender || c.board.option?.length!==2 ||
          !c.board.pins.some(p=>p.kind==='option' && p.id===receiver))throw Error('unsupported option')
      const asked=[c.reaction,c.watchFor].some(w=>w?.key===c.watchFor.key && w.tone===tone && c[tone]===w.line)
      const move=asked && c.reaction?.tone===tone && c.supportMove
      lanes.push({shown,sender,receiver,side:c.side,scene:c.scene,index:byTime.get(c.board.time),asked,
        ...(move?{direction:move.kind,since:byTime.get(move.start)}:{})})
    }
  })
  if(stats.invalid || (mode==='masked' && stats.cues!==spoken.length))throw Error('unexpected analysis')
  return {boards,lanes,positions,frames:frames.length,play:frames.filter(f=>f.state==='play'&&!f.map).length,opportunities,spoken}
}

const path=process.argv[2]
for(const name of readdirSync(path).filter(s=>/^SNGS-\d+\.json$/.test(s)).sort()){
  const record=JSON.parse(readFileSync(join(path,name)))
  const data={name,version:record.version}
  for(const mode of ['masked','native'])data[mode]=exercise(record,mode)
  console.log(JSON.stringify(data))
}
