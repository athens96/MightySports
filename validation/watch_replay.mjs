// This process receives positions and existing detector events only. No
// reference passes, off-ball labels or final match outcomes enter the reader.
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { foot } from '../tools/sources.mjs'
import { routeOverlay } from '../web/watch-map.mjs'
import { auditTimeline } from '../tools/watch-audit.mjs'

const { soccerReader } = await import(new URL('commentary.mjs',foot))
const { empty } = await import(new URL('match.mjs',foot))
const input=process.argv[2]
const raw=readFileSync(input && input!=='-' ? input : 0)
const record=JSON.parse(input?.endsWith('.gz') ? gunzipSync(raw) : raw)
// Exclude the optional import-time label even though the reader never
// consults it. Only keeper placement and field shape can orient this feed.
delete record.homeDirection
const read=soccerReader(),edits=empty(),rows=[],flows=[],desk=[]
let lastDetail
const arrows={map:{},desk:{},banner:{}}
const pauses=[],setPlays=[]
const channels=[]
// Rebuild the line from the four raw tracks and check every claimed step.
// No possession or run labels from the scoring provider enter this process.
function verifyChannel(c) {
  if(!c.channel)return
  const {path,...run}=c.channel
  const {start,at,side,direction,owner,runner,defenders}=run
  const ids=[owner,runner,...defenders]
  const first=count-path.length
  if(first<0 || new Set(ids).size!==4 || record.frames[first].t!==start ||
     at!==c.board.time || at!==c.t || at-start<1-1e-6 || Math.abs(direction)!==1)throw Error('bad run times')
  const depth=[]
  for(let i=first;i<count;i++){
    const f=record.frames[i]
    const group=ids.map(id=>f.p.find(p=>p[0]===id))
    if(f.scene!==c.scene || f.state!=='play' || (f.owner!=null && f.owner!==owner) ||
       group.some((p,k)=>!p || !Number.isFinite(p[7]+p[8]) || p[2]==='keeper' ||
         p[1]!== (k<2?side:side==='H'?'A':'H')))throw Error('run changed actor')
    const [,p,a,b]=group
    if(!(a[8]+1.14<p[8] && p[8]+1.14<b[8]) || Math.abs(a[7]-b[7])>5 ||
       path[i-first][0]!==p[7] || path[i-first][1]!==p[8])throw Error('run path disagreement')
    const x=(a[7]*(b[8]-p[8])+b[7]*(p[8]-a[8]))/(b[8]-a[8])
    depth.push((p[7]-x)*direction)
  }
  if(depth.at(-1)-depth[0]<3-1e-5 || Math.abs(depth[0]-run.from)>1e-5 || Math.abs(depth.at(-1)-run.to)>1e-5 ||
     Math.abs((path.at(-1)[0]-path[0][0])*direction-run.advance)>1e-5)throw Error('incorrect run depth')
  const last=channels.at(-1)
  if(last && last.scene===c.scene && last.runner===runner && last.owner===owner && last.side===side &&
      last.direction===direction && at-last.end<1.25) {
    last.samples++
    last.end=at
  } else channels.push({...run,scene:c.scene,samples:1,end:at})
}

function verifyResponse(c,shown) {
  const q=c.channelMeasure
  if(!q)return
  const {kind,from,until,side,runner,guard,nearStart,sign}=q
  const start=rows.findLast(r=>r.t===c.reply?.at && r.scene===c.scene)?.channel
  if(!start || start.runner!==runner || start.owner===runner || start.direction!==sign ||
      !(from===start.at && from<until && until===c.board.time && until<=shown) ||
      (kind==='mark' && !start.defenders.includes(guard)))throw Error('wrong channel question')
  let first=count-1
  while(first>=0 && record.frames[first].t>from)first--
  if(first<0 || record.frames[first].t!==from)throw Error('missing channel origin')
  const tracks=[],gap=[]
  let close=0,t=from
  for(let i=first;i<count && record.frames[i].t<=until;i++) {
    const f=record.frames[i]
    if(f.t-t>.24 || f.scene!==c.scene || f.state!=='play')throw Error('channel answer gap')
    const p=f.p.find(p=>p[0]===runner)
    if(p?.[1]!==side || p[2]==='keeper')throw Error('runner changed')
    const guardBox=f.p.find(p=>p[0]===guard)
    if(kind==='mark'){
      if(guardBox?.[1]!== (side==='H'?'A':'H') || guardBox[2]==='keeper')throw Error('defender changed')
      gap.push(Math.hypot(guardBox[7]-p[7],guardBox[8]-p[8]))
    }else if(kind==='near'){
      if(f.owner!=null && ![runner,start.owner].includes(f.owner))throw Error('third owner')
      if(f.t>=nearStart){
        if(f.owner!==runner || !(Math.hypot(p[7]-f.b[4],p[8]-f.b[5])<=1.5) ||
             ['flow','air','manual'].includes(f.b[3]))throw Error('proximity not observed')
        close++
      }
    }else throw Error('unknown response')
    tracks.push([p[7],guardBox?.[7]])
    t=f.t
  }
  const move=n=>(tracks.at(-1)[n]-tracks[0][n])*sign
  if(t!==until || Math.abs(move(0)-q.advance)>1e-6 ||
     (kind==='mark' && (Math.abs(move(1)-q.guardAdvance)>1e-6 || move(0)<3 || move(1)<2.3 ||
       gap.at(-1)>3.6 || gap[0]-gap.at(-1)<.8)) ||
     (kind==='near' && (close<3 || until-nearStart<.18)))throw Error('unsupported channel response')
}

// Check the suggestion against the original picture, without using any
// event labels or the inferred lane scores. An option is not an attempted pass.
const triangles={frames:0,questions:0,replies:0,distances:0,carries:0}
function verifyTriangle(c) {
  if(c.key!=='triangleOption' || c.reply)return
  const pins=c.board.pins.filter(p=>p.kind==='option')
  const actors=[c.board.owner,...pins.map(p=>p.id)], guard=c.proposal?.guard
  if(actors.length!==3 || new Set([...actors,guard]).size!==4 || !c.board.measured ||
     c.watchFor?.key!=='triangle/'+actors.join('/') || c.board.option?.length!==3 ||
     c.passIds?.length || c.board.passes?.length || c.approximate)throw Error('invalid triangle')
  const distance=(a,b)=>Math.hypot(b[7]-a[7],b[8]-a[8])
  function gap(a,b,p){
    const dx=b[7]-a[7],dy=b[8]-a[8],span=distance(a,b)
    const u=((p[7]-a[7])*dx+(p[8]-a[8])*dy)/(span*span)
    return {u,d:Math.hypot(a[7]+u*dx-p[7],a[8]+u*dy-p[8])}
  }
  const at=c.board.time
  let span=0,n=0
  for(let i=count-1;i>=0 && record.frames[i].t>=c.start;i--){
    const f=record.frames[i]
    if(f.scene!==c.scene || f.t>at || f.state!=='play' || !f.map || !n && f.t!==at)throw Error('triangle outside scene')
    const [a,b,d,marker]=[...actors,guard].map(id=>f.p.find(p=>p[0]===id))
    if(!marker || marker[1]==='?' || marker[1]===c.side ||
       [a,b,d].some((p,i)=>!p || p[1]!==c.side || p[2]==='keeper' || p.length!==9 ||
         (!n && Math.hypot(p[7]-c.board.option[i][0],p[8]-c.board.option[i][1])>.001)))throw Error('missing triangle actor')
    const direct=gap(a,d,marker)
    if(!(direct.u>0 && direct.u<1 && direct.d<=1.851))throw Error('unobserved blocker')
    for(const [from,to] of [[a,b],[b,d]]){
      for(const p of f.p){
        if(p[1]===c.side || p.length!==9 || !(p[7]>=0&&p[7]<=105&&p[8]>=0&&p[8]<=68))continue
        const {u,d}=gap(from,to,p)
        if(distance(p,to)<3.1999 || (u>0 && u<1 && d<2.3499))throw Error('occupied proposal')
      }
    }
    n++
    span=at-f.t
  }
  if(span<.289 || n<3)throw Error('short triangle')
  triangles.frames++
  return {actors,guard,at,start:c.start}
}
function scoreTriangle(c,tone) {
  if(!c.reply && c.key==='triangleOption' && c.watchFor?.tone===tone && !c.delayed) {
    triangles.questions++
    return {actors:[c.board.owner,...c.board.pins.filter(p=>p.kind==='option').map(p=>p.id)],guard:c.proposal.guard}
  }
  if(c.reply?.topic!=='삼각 패스')return
  if(c.board.option || c.reply.before?.board.option?.length!==3)throw Error('wrong proposal comparison')
  triangles.replies++
  verifyDelivery(c,triangles)
}

function verifyDelivery(c,target) {
  const d=c.reply.delivery
  if(d?.carried!=null) {
    const route=c.board.moves[0]
    const rows=record.frames.filter(f=>f.t>=c.reply.before.board.time && f.t<=d.contact)
    if((!d.direct && c.reply.topic!=='패스 후보') || rows.length<3 || rows.length!==route.length ||
        rows.at(-1).t!==d.contact)throw Error('wrong release interval')
    for(const [i,f] of rows.entries()){
      const p=f.p.find(p=>p[0]===d.owner)
      if(f.owner!==d.owner || !p || p[1]!==c.side || p.length!==9 || !f.map ||
          f.state!=='play' || f.scene!==c.scene || f.b.length!==6 || f.ballReviewed ||
          Math.hypot(p[7]-route[i][0],p[8]-route[i][1])>.00001)
        throw Error('missing carry evidence')
    }
    const span=Math.hypot(...route[0].map((v,i)=>v-route.at(-1)[i]))
    if(!(Math.abs(span-d.carried)<.0001))throw Error('wrong carry length')
    target.carries++
  }
  if(d?.nearest==null)return
  const row=record.frames.find(f=>f.t===d.received && f.scene===c.scene)
  if(!row || d.received>c.at || row.owner!==d.to)throw Error('missing reception')
  const actor=row.p.find(p=>p[0]===d.to)
  const valid=row.p.filter(p=>p.length===9 && p[1]!==d.side && p[1]!=='?' && p[7]>=0&&p[7]<=105&&p[8]>=0&&p[8]<=68)
  const near=Math.min(...valid.map(p=>Math.hypot(p[7]-actor[7],p[8]-actor[8])))
  if(!(Math.abs(near-d.nearest)<.0001))throw Error('wrong moment for distance')
  target.distances++
}

const playsByID=new Map(record.events.map(e=>[e.id,e]))
const atTime=new Map(record.frames.map(f=>[f.t,f]))
function checkReceipts(flow) {
  if(!flow.space)return
  const receipts=flow.samples.map(({receipt:r},i)=>{
    if(!r)return null
    const e=playsByID.get(flow.ids[i])
    const frame=atTime.get(r.at)
    if(!flow.matches[i] || !e || e.type!=='pass' || !frame || frame.owner!==e.other ||
       r.at>e.known || e.known>flow.at || e.scene!==frame.scene || !frame.map ||
       frame.state!=='play' || frame.b.length!==6 || frame.ballReviewed || frame.kitDoubts?.length)
      throw Error('receipt outside observed pattern')
    const receiver=frame.p.find(p=>p[0]===e.other)
    const rivals=frame.p.filter(p=>p.length===9 && (p[1]==='H'||p[1]==='A') &&
      p[1]!==e.side && p[7]>=0 && p[7]<=105 && p[8]>=0 && p[8]<=68)
    const gap=q=>Math.hypot(q[7]-receiver[7],q[8]-receiver[8])
    if(!receiver || receiver[1]!==e.side || rivals.length!==r.seen ||
       r.seen<5 || r.seen>11 || !rivals.some(p=>p[0]===r.marker && Math.abs(gap(p)-r.gap)<1e-5) ||
       !rivals.every(p=>gap(p)>=r.gap-.00001))
      throw Error('incorrect repeated marker')
    return r
  })
  const {kind,covered,room,near}=flow.space
  return {kind,covered,room,near,receipts}
}

function checkFlank(c,tone) {
  const reply=c.reply?.topic==='반대편 전개'
  if(!reply && (c.reply || !c.watchFor?.flank || c.watchFor.tone!==tone || c.delayed))return
  const {id,name,dir,gap,board}=c.flank
  const f=atTime.get(board.time),event=playsByID.get(id)
  if(!event || !f || f.owner!==event.other || board.owner!==event.other || event.t!==f.t ||
     c.passIds.at(-1)!==id || event.known>c.t || c.approximate || board.option || board.passes.length)
    throw Error('wrong flank receipt')
  const receiver=f.p.find(p=>p[0]===event.other)
  const defenders=f.p.filter(p=>p[1]!==c.side && p[1]!=='?' && p.length===9 &&
      p[7]>=0 && p[7]<=105 && p[8]>=0 && p[8]<=68)
  const metres=p=>Math.hypot(p[7]-receiver[7],p[8]-receiver[8])
  const nearest=Math.min(...defenders.map(metres))
  const marker=defenders.find(p=>p[0]===board.pins[1].id)
  const y=dir===1?receiver[8]:68-receiver[8]
  if(dir!==(c.side==='H'?1:-1)*c.direction.home || receiver[1]!==c.side || defenders.length<5 ||
      !(Math.abs(nearest-gap)<.0001 && marker && Math.abs(metres(marker)-gap)<.0001) ||
      name!==(y<=68/3?'왼쪽':y>=136/3?'오른쪽':null))throw Error('wrong flank reading')
  if(reply) {
    const from=c.reply.before?.board.time
    if(!(from<c.board.time && c.board.time===f.t) || c.board.option || c.board.passes.length)
      throw Error('wrong flank comparison')
    let next=f.t
    for(let i=count-1;i>=0 && record.frames[i].t>=from;i--) {
      const row=record.frames[i]
      if(row.t>f.t)continue
      if(next-row.t>1.55/record.fps || row.scene!==f.scene || row.period!==f.period ||
         !row.map || row.state!=='play' || row.b.length!==6 || ['manual','air','flow'].includes(row.b[3]) ||
         row.ballReviewed || row.kitDoubts?.length ||
         (row.owner!=null && row.p.find(p=>p[0]===row.owner)?.[1]!==c.side))
        throw Error('unobserved interval')
      next=row.t
    }
    if(next!==from)throw Error('missing first touch')
  }
  return {id,name,at:f.t,gap}
}

const outlets={carries:0,distances:0}
function checkOutlet(c) {
  if(c.reply?.topic!=='패스 후보')return
  const d=c.reply.delivery,b=c.reply.before?.board
  if(!d || c.board.option || b?.option?.length!==2 || d.owner!==b.owner ||
      ![true,false].includes(d.matched) || d.step!==1 || c.reply.at>d.contact+.0001 ||
      d.contact>=d.received || d.received>c.at+.0001)
    throw Error('wrong outlet comparison')
  const target=b.pins.find(p=>p.kind==='option')?.id
  if(target==null || d.matched!==(d.to===target))throw Error('outlet recipient')
  verifyDelivery(c,outlets)
  if(d.beforeGap!=null) {
    const f=atTime.get(b.time), to=f?.p.find(p=>p[0]===target)
    if(!d.matched || !to || to[1]!==d.side || f.owner!==d.owner || !b.measured ||
       f.state!=='play' || !f.map || b.time>c.reply.at || d.nearest==null)throw Error('missing prior gap')
    const rivals=f.p.filter(p=>p.length===9 && p[1]!==d.side && p[1]!=='?' &&
      p[7]>=0 && p[7]<=105 && p[8]>=0 && p[8]<=68)
    const before=Math.min(...rivals.map(p=>Math.hypot(p[7]-to[7],p[8]-to[8])))
    if(!(Math.abs(before-d.beforeGap)<.0001))throw Error('prior gap not from displayed option')
  }
  const display=routeOverlay(c)
  if(!display)return false
  const path=display.board.passes.at(-1)
  for(const [i,id,t] of [[0,d.owner,d.contact],[1,d.to,d.received]]) {
    const f=record.frames.find(f=>f.t===t && f.scene===c.scene)
    const p=f?.p.find(p=>p[0]===id)
    if(!p || f.owner!==id || f.state!=='play' || !f.map || p.length!==9 || p[1]!==d.side ||
        Math.hypot(p[7]-path[i][0],p[8]-path[i][1])>.00001)
      throw Error('unsupported observed path')
  }
  return true
}

const groups={replies:0,frames:0,appearances:0,kinds:{}}
// Re-read the raw tracks, independent of the HUD's filtered player paths.
// Agreement here verifies arithmetic and continuity, not video detector accuracy.
function verifyGroup(c,shown) {
  const q=c.groupMeasure
  if(!q)return
  const {from,until,axis,before,after,teams,kind}=q
  if(!(from<=c.reply.at && c.reply.at<until && until===c.board.time && until<=shown && until-from<2.41) ||
     ![0,1].includes(axis) || teams.length!==2 || teams.some(a=>!a.length))throw Error('bad group times')
  let i=count-1
  while (i>=0 && record.frames[i].t>until)i--
  const last=i
  const all=teams.flat()
  if(new Set(all).size!==all.length || record.frames[i]?.t!==until)throw Error('bad group')
  let start,finish
  for(;i>=0 && record.frames[i].t>=from;i--) {
    const f=record.frames[i]
    if(f.scene!==c.scene || f.state!=='play')throw Error('group across a cut')
    const centers=teams.map((ids,k)=>{
      const side=k===0 || kind!=='shift'?c.side:c.side==='H'?'A':'H'
      const chosen=f.p.filter(p=>ids.includes(p[0]))
      if(chosen.length!==ids.length || new Set(chosen.map(p=>p[0])).size!==ids.length ||
        chosen.some(p=>p[1]!==side || p[2]==='keeper' || !Number.isFinite(p[7+axis])))throw Error('group identity changed')
      return chosen.reduce((sum,p)=>sum+p[7+axis],0)/ids.length
    })
    groups.frames++
    groups.appearances+=all.length
    if(i===last)finish=Math.abs(centers[0]-centers[1])
    if(f.t===from)start=Math.abs(centers[0]-centers[1])
  }
  if(!(Math.abs(start-before)<.00001 && Math.abs(finish-after)<.00001))throw Error('wrong separation')
  groups.replies++
  groups.kinds[kind]=(groups.kinds[kind]||0)+1
}
let count=0
function arrow(room,c){
 if(!c)return
 const row=arrows[room][c.period]??={samples:0,wait:0,keeper:[0,0],field:[0,0]}
 row.samples++
 if(!c.direction) {
   row.wait++
   return
 }
 const {home,source}=c.direction
 const group=source==='골키퍼 추정'?'keeper':source==='대형 추정'?'field':''
 if(!group || (home!==1&&home!==-1))throw Error('unexpected direction source')
 row[group][home>0 ? 1:0]++
}
const focus=process.argv[3] || ''
if(!['','A','H'].includes(focus))throw Error('unexpected focus')

function localPlay(c,tone) {
 const b=c.board,owner=b?.players.find(q=>q.id===b.owner)
 if(!owner||!b.ball||!['H','A'].includes(owner.side))return {}
 const at=b.time
 if(!Number.isFinite(at)||at>c.t+1e-5)throw Error('future matchup')
 const distance=player=>Math.hypot(owner.xy[0]-player.xy[0],owner.xy[1]-player.xy[1])
 const picks=b.pins?.filter(q=>q.kind==='option')||[]
 const route=picks.find(q=>c.watchFor?.key==='lane/'+owner.id+'/'+q.id)
 const proposed=route && b.option && !c.delayed && !c.reply &&
   [c.watchFor,c.reaction].some(w=>w?.key===c.watchFor.key &&
     (!tone||tone===w.tone) && w.line===c[w.tone])
 const other=owner.side==='H'?'A':'H'
 const style= c.side===other ? c.tactics?.find(q=>q.id==='high'||q.id==='counterpress'):
   c.opposing?.side===other && c.opposing
 const pressure=['high','counterpress'].includes(style?.id)
 if(!proposed&&!pressure)return {}
 const closest=(side)=>b.players.filter(q=>q.side===side&&q.id!==owner.id).sort((a,b)=>distance(a)-distance(b))
 const near=closest(other).filter(q=>distance(q)<=6)
 return {play:{owner:owner.id,attack:owner.side,near:near.map(q=>q.id),
   phase:pressure?style.id:undefined,option:proposed?route.id:undefined,
   nearest:proposed?closest(owner.side)[0]?.id:undefined}}
}
function styles(c,t,tone) {
 const opts=c.tactics||[]
 const rival=c.opposing
 if(rival && (!c.duel?.some(d=>d.side===rival.side && d.title===rival.title) || c.side===rival.side))throw Error('mismatched sides')
 const opposite=rival?{side:rival.side,kind:rival.id}:undefined
 for(const o of rival?[...opts,rival]:opts) {
   const {criteria}=o
   if(criteria.filter(q=>q.pass).length<3 || !criteria[0].pass || !criteria[1].pass || criteria.some(q=>q.ifMissed && q.pass!==false))throw Error('unsupported tactic '+o.id)
 }
 const ids=opts.map(q=>q.id)
 const tags=opts.filter(q=>c.tags?.includes(q.title)).map(q=>q.id)
 const missed=opts.filter(q=>q.takeaway).map(q=>q.id)
 return {t,...localPlay(c,tone),observed:c.board?.time??c.captured??c.t,side:c.side,scene:c.scene,styles:ids,tags,missed,opposite}
}
const summary=auditTimeline(record.frames.map(f=>f.t), t=>read(record,edits,t,focus),{
  onFrame(c,view,detail) {
    if(c.corner){
      const q=c.corner
      if(q.start>q.at || q.at>c.t || q.opponents<5 || q.inside<3 || q.attack===q.defend ||
         (q.stage==='setup' && q.ball!=='seen' && (c.board.ball||c.point)) ||
         (q.stage==='route' && (q.departure>c.t || q.departure<=q.at || !c.board.trail.length)))throw Error('corner evidence')
      const earlier=setPlays.at(-1)
      if(earlier && earlier.key===c.key && earlier.scene===c.scene && c.t-earlier.end<1.5) {
        earlier.end=c.t
        earlier.samples++
      } else setPlays.push({t:c.t,scene:c.scene,key:c.key,end:c.t,samples:1,corner:q})
    }
    if(c.idle){
      const prev=pauses.at(-1)
      if(prev && prev.kind===c.idle && prev.end===count && prev.scene===c.scene)prev.end++
      else pauses.push({start:count,end:count+1,kind:c.idle,t:c.t,scene:c.scene})
      if(!c.wait || c.phase || c.board || c.duel)throw Error('unexpected play during a break')
    }
    if(record.frames[count++].t!==c.t)throw Error('unaligned clock')
    verifyChannel(c)
    verifyTriangle(c)
    if(c.board)arrow('map',c)
    arrow('desk',detail)
    if(detail!==lastDetail && (detail?.tactics?.length || detail?.opposing || detail?.watchFor?.key?.startsWith('lane/')))desk.push(styles(detail,c.t))
    lastDetail=detail
  },
  onFlow({t, flow, side, scene}) {
    flows.push({t,scene,side,ref:flow.ids,kind:flow.title,hits:flow.matches,at:flow.at,space:checkReceipts(flow)})
  },
  onCue({shown, tone, cue}) {
    arrow('banner',cue)
    verifyGroup(cue,shown)
    verifyResponse(cue,shown)
    rows.push({
      triangle:scoreTriangle(cue,tone),overlay:checkOutlet(cue),flank:checkFlank(cue,tone),
      channel:cue.channel && !cue.reply && (cue.delayed || cue.watchFor?.tone===tone) ? {...cue.channel,path:undefined} : undefined,
      delayed:!!cue.delayed,delivery:cue.reply?.delivery,channelMeasure:cue.channelMeasure,
      text:cue[tone], group:cue.groupMeasure, corner:cue.corner, signature:cue.key, answerAt:cue.reply?.at, pair:!!cue.reply?.before,
      ...styles(cue,shown,tone), at:cue.at, tone, phase:cue.phase,
      ref:cue.passIds, runner:cue.runner, reply:cue.reply?.topic, asked:cue.observation?.tone===tone && !cue.reply && !cue.delayed ? cue.observation.topic : undefined
    })
  }
})
if (summary.invalid) throw Error(JSON.stringify(summary.errors))
process.stdout.write(JSON.stringify({summary,rows,flows,desk,focus,arrows,pauses,setPlays,groups,channels,triangles,outlets}))
