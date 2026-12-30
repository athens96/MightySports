// Replay cached video detections in presentation order. The scorer opens
// human annotations in a separate process only after this process exits.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { auditTimeline } from '../tools/watch-audit.mjs'
import { playerLabels,currentSelection } from '../web/watch.mjs'
import { playerTracks } from '../web/watch-map.mjs'
import { foot } from '../tools/sources.mjs'
const { empty } = await import(new URL('match.mjs',foot))
const { soccerReader,closeOnScreen,soccerMotion } = await import(new URL('commentary.mjs',foot))

const path = process.argv[2]
for (const name of readdirSync(path).filter(s=>/^SNGS-\d+\.json$/.test(s)).sort()) {
  const {version,rows,events} = JSON.parse(readFileSync(join(path,name),'utf8'))
  const frames = rows.map(r=>r.at(-1))
  const end=frames.at(-1).t+1/version.hz
  const record = {
    fps:version.hz,info:{sampleWidth:version.width,sampleHeight:version.height,duration:end},
    settings:{start:frames[0].t,end,home:'H',away:'A',skip:[]},frames,colors:['#15705f','#ba4b24'],
    events:events.map((e,i)=>({...e,id:'v'+i}))
  }
  const read=soccerReader(),edits=empty(),cues=[]
  const place=playerLabels(),marks=[],paths=[],zones=[],pairs=[]
  const marking=[]
  let prevDetail
  function recordDuel(c,surface,shown) {
    const b=c?.board,guard=c?.duel?.[1],side=c?.duel?.[0]?.side
    if(!guard || !b?.owner || !side)return
    const number=guard.title.match(/^근접 수비 (\d+)명$/)
    const kind=number?'group':{'수비 둘 이상':'group','밀착 견제':'tight','1차 견제':'single','주변 견제':'near','수비 간격':'loose'}[guard.title]
    if(!kind)return
    marking.push({
      surface,kind,side,tactic:c.phase,n:number?Number(number[1]):kind==='group'?2:1,
      id:b.owner,scene:c.scene,shown,captured:b.time
    })
  }
  let next=1
  function sample(c,kind){
    if(!c?.board?.players.length || c.wait || c.board.screen)return
    const frames=soccerMotion(record,edits,c)
    function store(row,origin) {
      paths.push({kind:origin,start:row.points[0].t,end:row.points.at(-1).t,id:row.id,ticks:row.points.length,
        rival:row.rival,scene:c.scene})
    }
    for(const row of playerTracks(c,frames))store(row,kind)
    if(kind!=='pick')return
    // Stress every track at the same fixed times. Never label these as choices.
    const b=c.board
    for(let i=0;i<b.players.length;i+=3){
      const pins=b.players.slice(i,i+3).map(p=>({id:p.id,title:'검증'}))
      for(const row of playerTracks({...c,board:{...b,pins}},frames))store(row,'probe')
    }
  }
  const box={left:0,top:0,width:1280,height:720}
  const geometry={box,media:who=>({picture:box,point:who.spot})}
  const stats=auditTimeline(frames.map(f=>f.t),t=>read(record,edits,t),{
    onFrame(c,view,detail){
      if(detail!==prevDetail)recordDuel(detail,'desk',c.t)
      prevDetail=detail
      const layout=c.layout
      if(layout && !layout.board.screen){
        if(currentSelection(c)!==layout || !layout.passive || layout.at>c.t)throw Error('unavailable layout')
        const frame={start:layout.start,end:layout.at,scene:layout.scene}
        if(layout.pair)pairs.push({...frame,...layout.pair})
        else zones.push({...frame,...layout.board.band})
      }
      if(c.t>=next-.00001){
        next++
        if(layout)sample(layout,'layout')
        if(c.phase)sample(c,'pick')
      }
      for(const {note} of place(view,c,geometry)) {
        marks.push({t:c.t,origin:view.cue.board.time,scene:c.scene,id:note.id,title:note.title})
      }
    },
    onCue({shown, tone, cue:c}) {
      sample(c,'card')
      recordDuel(c,'banner',shown)
      const b=c.board
      const pins=(b?.pins || []).filter(pin=>b.players.some(p=>p.id===pin.id))
        .map(({id,kind})=>({id,kind}))
      cues.push({
        t:shown,captured:b?.time ?? c.captured ?? c.t,at:c.at,phase:c.phase,tone,side:c.side,scene:c.scene,
        ball:!!b?.ball,owner:b?.owner,pins,ref:c.passIds,uncertain:c.inconclusive
      })
    }
  })
  if (stats.invalid || stats.frames!==rows.length || cues.length!==stats.cues)throw Error(name)
  const pressures=[]
  for(const f of frames){
    if (!f.map || f.b.length<6 || ['flow','air'].includes(f.b[3]))continue
    const people=f.p.filter(p=>p.length===9 && p[1]!=='?' && p[2]==='player')
    const a=people.find(p=>p[0]===f.owner)
    if (!a)continue
    const gap=p=>Math.hypot(a[7]-p[7],a[8]-p[8])
    const r=people.filter(p=>p[1]!==a[1]).sort((u,v)=>gap(u)-gap(v))[0]
    if(r && gap(r)<2.5)pressures.push({t:f.t,owner:a[0],rival:r[0],kept:closeOnScreen(a,r)})
  }
  console.log(JSON.stringify({name,version,cues,stats,pressures,marks,paths,zones,pairs,marking}))
}
