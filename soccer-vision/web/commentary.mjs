import { finishAt, scoreFrame } from './finish.mjs'
import { atPlayhead, events, frameIndex, goalTrace, kitColors, nextEvidence, scoreState, sideOf, skipped, teamName } from './match.mjs'
import { fieldOrder } from './orientation.mjs'
import { coachingMoment, movementReturns, observationBuffer, observedDirection, observedMoment, tacticSequences, tacticalComparison } from './tactics.mjs'
import { gameLens, guardedLane, laneOptions, matchLedger, savedDirection, spectatorOutlet, triangleRoute, releasePath, receiptSpace } from './progression.mjs'
import { wingIndex, runTitles } from './runs.mjs'
import { transitionLedger } from './transitions.mjs'
import { followBall, openingWindow, replayWindow, restingBall } from './ball-route.mjs'
import { cornerScene } from './set-piece.mjs'
import { followBlock, followCarrier, groupShift, nearbyStory, supportStory, pressurePair, receptionPressure } from './nearby.mjs'
import {visibleShape,withPlay} from './spacing.mjs'
import {showChannel,channelAnswers} from './channel-run.mjs'
import {screenPlay,screenMotion,visibleRestart,picturePositions} from './screen-play.mjs'
import {goalPlay,shotPlay,imageAttempt,scoreChange,gameChoice,lastGraphic} from './goal-replay.mjs'

const metres = n => n.toFixed(1) + 'm'
const distance = ([x, y], [a, b]) => Math.hypot(x - a, y - b)
const validSide = s => s === 'H' || s === 'A'
const known = e => e.known ?? e.t
// frameIndex tolerates rounding during editing. In a broadcast, a sample
// a fraction of a tick ahead must still wait for the real media clock.
function observedTime(r,t) {
  const f=r.frames[frameIndex(r.frames,t)]
  return f && f.t>t ? f.t-.000011 : t
}

// The optional ring refers to the latest measured image, never a suggested
// route or an interpolated future position. Keep the centre transparent.
export function soccerLight(record,ed,t,playing=true,video=null,origin=0){
  if(video && (video.seeking || video.readyState<2 || !(Math.abs(origin+video.currentTime-t)<=.05)))return null
  const frames=record?.frames
  const w=record?.info?.sampleWidth,h=record?.info?.sampleHeight
  if(!frames?.length || !(w>0 && h>0 && record.fps>0) || !Number.isFinite(t) || skipped(ed,t))return null
  let i=frameIndex(frames,t)
  if(frames[i]?.t>t)i--
  const f=frames[i],step=1/record.fps
  if(!f || f.t>t || t-f.t>Math.min(.18,step+.0001))return null
  const direct=(q,limit)=>{
    if(q?.state!=='play' || q.scene!==f.scene || q.period!==f.period || q.ballReviewed ||
       q.b?.[3]!=='expert' || !(q.b[2]>=limit && q.b[2]<=1) || ed.balls?.[q.t] || skipped(ed,q.t))return false
    const [u,v]=q.b
    if(!(u>=0 && u<w && v>=0 && v<h))return false
    // A spare behind the goal can look just as round as the match ball.
    if(q.b.length===6){
      const [x,y]=q.b.slice(4)
      if(!Number.isFinite(x) || !Number.isFinite(y) || Math.min(x,105-x,y,68-y)<-.2)return false
    }
    return true
  }
  const radius=18/1280
  const near=(a,b)=>b.t-a.t>0 && b.t-a.t<=step*1.3 &&
    Math.hypot(b.b[0]-a.b[0],b.b[1]-a.b[1])<=radius*w
  if(!direct(f,.18))return null
  const spot={time:f.t,point:[f.b[0]/w,f.b[1]/h],radius}
  if(!playing && t-f.t<=.04 && f.b.length===6 && f.b[2]>=.52)return spot
  const p=frames[i-1]
  if(!direct(p,.25) || !near(p,f))return null
  if(f.b.length!==6){
    const nearby=(q,a)=>a && a[2]!=='ref' && validSide(a[1]) && a[6]>a[4] &&
      Math.hypot(q.b[0]-(a[3]+a[5])/2,q.b[1]-a[6])<1.12*(a[6]-a[4])
    if(!f.p?.some(a=>nearby(f,a) && nearby(p,p.p?.find(b=>b[0]===a[0] && b[1]===a[1]))))return null
  }
  if(f.b[2]>=.38)return spot
  // One weaker direct detection may continue an already stable pair.
  const before=frames[i-2]
  if(p.b[2]>=.38 && direct(before,.25) && near(before,p))return spot
  return null
}

const guide = {
  oneTwo: '원투패스는 동료에게 공을 주고, 수비를 지나 빈자리에서 곧바로 다시 받는 플레이예요.',
  switch: '방향 전환은 한쪽에 수비를 모아 두고 반대편 공간으로 공을 보내는 방법이에요.',
  turnover: '공의 주인이 바뀌는 순간엔 두 팀 모두 자리를 옮겨요. 이때 첫 패스가 역습 속도를 좌우해요.',
  wall: '수비벽은 여러 선수가 나란히 서서 골문 한쪽을 막고 골키퍼가 지킬 각도를 줄여 줘요.',
  support: '공을 잡은 동료 옆이나 뒤로 움직여 주면 수비가 따라붙어도 공을 넘길 길이 남아요.',
  press: '압박은 공을 가진 상대에게 다가가 판단할 시간을 줄이는 수비예요. 옆 동료는 패스 길을 막죠.',
  compact: '수비수들이 앞뒤로 가까우면 상대가 두 줄 사이에서 공을 받아 돌아서기 어려워요.',
  width: '양쪽 끝에 선수가 서면 상대는 가운데를 좁힐지, 양쪽으로 벌릴지 결정해야 해요.'
}

// Two shirt boxes can collapse into a single still-valid ID. A surviving
// shirt colour is insufficient evidence for a name tag after that crossing.
function mergedPlayers(last, boxes, recent) {
  const merged = new Set()
  for (const row of recent) {
    if (last.t-row.t>.36)continue
    for(const gone of row.frame.p){
      if(boxes.has(gone[0])) continue
      const h=gone[6]-gone[4]
      for(const p of row.frame.p){
        if(!boxes.has(p[0]))continue
        const scale=(h+p[6]-p[4])/2
        const dx=Math.abs(p[3]+p[5]-gone[3]-gone[5])/2
        const middle=(p[4]+p[6]-gone[4]-gone[6])/2
        if(scale>0 && dx<.52*scale && (Math.abs(p[6]-gone[6])<.26*scale ||
            Math.hypot(dx,middle)<.60*scale))merged.add(p[0])
      }
    }
  }
  return merged
}

function soccerBoard({ last, shape, samples, card, r }) {
  const boxes = new Map(last.frame.p.map(row=>[row[0],row]))
  const recentTracks=samples.slice(-14).filter(row=>row.t<last.t && last.t-row.t<=.42)
  const merged=mergedPlayers(last,boxes,recentTracks)
  const actor = ({ id, side, xy, label, keeper }) => {
    const p = boxes.get(id)
    const spot = p && r.info?.sampleWidth && r.info?.sampleHeight ?
      [(p[3]+p[5])/(2*r.info.sampleWidth),p[4]/r.info.sampleHeight] : null
    const spotHeight=spot?(p[6]-p[4])/r.info.sampleHeight:undefined
    const spotWidth=spot?(p[5]-p[3])/r.info.sampleWidth:undefined
    // Shirt changes on an existing ID often mean two tracks just crossed.
    const unstable=merged.has(id)||recentTracks.some(q=>{
      const other=q.people.get(id)?.side
      return validSide(other) && other!==side
    })
    return {id,side,xy,label,spot,spotHeight,spotWidth,unstable,...(keeper?{keeper:true}:{})}
  }
  const pins = []
  const recent = card?.flows?.findLast(f=>f.pass)
  if(recent) {
    pins.push({id:recent.to,title:'받은 선수'}, {id:recent.from,title:'보낸 선수'})
  } else if(shape.owner) pins.push({id:shape.owner.id,title:'공 근처',kind:'owner'})
  const point = row => {
    const b = row.frame.b
    return b.length >= 6 && b[3] !== 'air' && b[3] !== 'flow' ? b.slice(4, 6) : null
  }
  const method=r.projection?.method
  const registration=method==='tripod'?'tripod':last.frame.calibrated?'calibrated':undefined
  let fieldSince
  if(registration==='tripod')fieldSince=samples[0].t
  else {
    const evidence=registration || 'fieldLines'
    for(let i=samples.length-1;i>=0 && samples[i].frame[evidence];i--)fieldSince=samples[i].t
  }
  const trail = [],ball=point(last)
  for (let i = samples.length - 1; i >= 0 && last.t - samples[i].t <= 1.8; --i) {
    const xy = point(samples[i])
    if (!xy) break
    trail.unshift(xy)
  }
  return {
    size: [105, 68], time:last.t, period:last.frame.period,
    aspect:r.projection?.method!=='coordinates' && r.info?.sampleHeight>0 ?
      r.info.sampleWidth/r.info.sampleHeight : undefined,
    players: [...last.people.values()].map(actor),pins,
    owner: shape.owner?.id,
    ...(fieldSince==null?{}:{fieldSince,registration}),
    ball,
    measured:!!ball && !last.frame.ballReviewed && last.frame.b[2]>=.1 && last.frame.b[3]!=='manual',
    trail,
    passes: card?.flows?.filter(f => f.pass).map(f => [f.a, f.b]) ?? [],
    option: null
  }
}

// Build the short film only when the viewer asks. The same measured window
// excludes camera cuts, half changes, manual exclusions and tracking gaps.
export function soccerMotion(record, edits, cue) {
  if(cue.gapped)return []
  const t=observedTime(record,cue.captured ?? cue.t)
  const visible=atPlayhead(edits,t)
  const ed={...visible,patches:visible.patches.filter(e=>known(e)<=t)}
  if(cue.board?.screen)return cue.board.time<=t?screenMotion(record,ed,cue):[]
  const {samples,last}=observedMoment(record,ed,t,validSide(cue.side)?cue.side:'H',[])
  if (!last || cue.scene!==last.frame.scene) return []
  const start=Math.max(t-6,Math.min(t-1.8,(cue.start ?? t)-.45))
  const frames=[]
  for (let i=0; i<samples.length; ++i) {
    const row=samples[i]
    if (row.t<start || row.t>t)continue
    if (!row.people.size) { frames.length=0; continue }
    const board=soccerBoard({last:row,shape:row,samples:samples.slice(0,i+1),r:record})
    frames.push({t:row.t,scene:row.frame.scene,board})
  }
  return frames
}

// Use the actual boxes from the touch. Camera projection may compress
// the gap, especially with a cropped view of a distant touchline.
export function closeOnScreen(a,b) {
  if(!a || !b)return false
  const h1=a[6]-a[4],h2=b[6]-b[4]
  if(!(h1>0 && h2>0))return false
  const height=(h1+h2)/2
  const dx=((a[3]+a[5])-(b[3]+b[5]))/2
  const dy=a[6]-b[6]
  return Math.hypot(dx/(1.5*height),dy/(.45*height))<=1
}

function closeAt(c,m,t,id) {
  if (!c.approximate)return true
  const row=m.last.t===t?m.last:m.samples.find(s=>s.t===t)
  if(row?.frame.calibrated)return true
  const player=row?.people.get(id)
  let closest,margin=Infinity
  if(player && validSide(player.side))for(const p of row.people.values()){
    if(!validSide(p.side) || p.side===player.side)continue
    const d=distance(p.xy,player.xy)
    if(d<margin){
      closest=p
      margin=d
    }
  }
  if(closest && margin<=2.5 && closeOnScreen(row.frame.p.find(p=>p[0]===id),
      row.frame.p.find(p=>p[0]===closest.id)))return true
  const reason='영상에서 두 선수의 위치를 대조하기 어려워 수비와의 거리 판단은 보류했어요.'
  if(!c.facts.includes(reason))c.facts.push(reason)
  return false
}

function pressureStory(c,{owner,opponents,support},m) {
  const defenders=opponents.filter(p=>!p.keeper && distance(p.xy,owner.xy)<=6)
    .sort((a,b)=>distance(a.xy,owner.xy)-distance(b.xy,owner.xy))
  const [a,b]=pressurePair(m) || defenders.slice(0,1)
  if(!a)return
  let flanked=false
  if(b) {
    const [x,y]=owner.xy
    const dot=(a.xy[0]-x)*(b.xy[0]-x)+(a.xy[1]-y)*(b.xy[1]-y)
    flanked=dot < -.5*distance(a.xy,owner.xy)*distance(b.xy,owner.xy)
    c.facts.push(`가까운 수비 ${a.label}, ${b.label} · ${flanked?'공의 양쪽에 위치':'6m 이내'}`)
  }
  const before=m.samples.find(row=>m.last.t-row.t<=1.2)
  const previous=before?.owner?.id===owner.id && before.people.get(a.id)
  const closing=previous && previous.side===a.side && m.last.t-before.t>=.6 &&
    distance(previous.xy,before.owner.xy)-distance(a.xy,owner.xy)>=3
  const edge=Math.min(owner.xy[1],68-owner.xy[1])
  c.caution=flanked?'양옆에 수비가 붙었어요. 더 끌면 돌려 나올 틈까지 줄겠어요.':
    b?'수비가 둘이나 가까이 있죠. 짧게 풀까요, 멀리 보낼까요?':
    closing?'상대와의 간격이 확 줄었네요. 공을 발에서 떼기 전에 패스할 곳을 봐야겠어요.':
    !support.length?'수비가 붙었어요. 화면 밖에서 받아 줄 동료가 들어올까요?':
    edge<=6?'터치라인도 코앞이고 수비도 붙었죠. 안쪽으로 뺄 타이밍을 놓치면 갇히겠어요.':
    support.length===1?'수비는 바짝 붙고, 주변에 보이는 동료는 한 명이에요. 그 길까지 막히면 곤란하죠.':
    support.length>=3?'가까이 동료가 보여도 수비가 코앞이죠. 짧게 풀까요, 멀리 보낼까요?':
    edge<=18?'측면에서 수비가 붙었어요. 안쪽 동료가 살짝 빠져서 받을 각도를 만들어 주면 좋겠어요.':
    '수비가 바짝 붙었어요. 한 번 더 끌면 공을 내줄 각도가 좁아질 수 있어요.'
  if(!b && c.board.owner===owner.id)c.board.duel=[owner.id,a.id]
  for(const p of b?[a,b]:[a])c.board.pins.push({id:p.id,title:'근접 수비'})
  c.next ||= '공을 잡은 선수 뒤를 보세요. 누가 받쳐 줄까요?'
  const outcome={key:'release/'+owner.id,tone:'caution',topic:'압박 탈출',line:c.caution}
  if(c.watchFor)c.reaction=outcome
  else c.watchFor=outcome
}

function possessionStart(samples,pass) {
  const until=samples.findLastIndex(s=>s.t<=pass.start+.0001)
  let since
  for(let i=until;i>=0;i--) {
    const s=samples[i]
    if (s.owner?.id!==pass.from || s.owner.side!==pass.team || pass.start-s.t>5.5)break
    since=s.t
  }
  return since
}

const oppositeFlanks=(a,b)=>Math.min(a,b)<68/3 && Math.max(a,b)>136/3 && Math.abs(a-b)>=32
// A large team span can come from two other players. Keep the owner and a
// specific far-side teammate in view over multiple observations.
function farSide(c,m) {
  const {owner,out,opponents}=m.shape
  const recent=m.samples.filter(s=>m.last.t-s.t<=.46)
  if(recent.length<2 || m.last.t-recent[0].t<.22)return false
  const stable=p=>recent.every(s=>{
    const a=s.people.get(p.id)
    const dt=m.last.t-s.t
    return a?.side===p.side && distance(a.xy,p.xy)<=1+10.5*dt
  })
  if(!stable(owner))return false
  const far=out.filter(p=>oppositeFlanks(owner.xy[1],p.xy[1]) && stable(p) && settled(c,m,p.id))
    .sort((a,b)=>Math.abs(b.xy[1]-34)-Math.abs(a.xy[1]-34) || a.id-b.id)[0]
  if(!far)return false
  const span=Math.abs(far.xy[1]-owner.xy[1])
  const marker=opponents.filter(stable).sort((a,b)=>distance(a.xy,far.xy)-distance(b.xy,far.xy))[0]
  const gap=marker && distance(marker.xy,far.xy)
  const covered=gap<2.5 && closeAt(c,m,m.last.t,far.id)
  c.key='width'
  const topic='반대편 동료'
  if(!m.card && c.board.pins.length<3)c.board.pins.push({id:far.id,title:topic})
  c.facts.push(`${owner.label}와 반대편 ${far.label} · 좌우 간격 ${metres(span)}`)
  const tone=covered?'caution':'good'
  if(covered){
    c.caution='반대편에 동료가 있긴 한데 수비도 따라붙었네요. 가운데를 한 번 거치면 어떨까요?'
    c.facts.push(`반대편 ${far.label}와 수비 ${marker.label}의 간격 ${metres(gap)}`)
  } else if(opponents.filter(p=>oppositeFlanks(far.xy[1],p.xy[1])).length>=4) {
    c.good='공이 있는 쪽에 수비가 몰려요. 반대편에서 폭을 넓혀 둔 동료를 볼까요?'
  } else if(span>48) {
    c.good='반대편 동료가 터치라인 쪽에서 기다리네요. 한 번에 넘길까요, 가운데를 거칠까요?'
  } else {
    c.good='반대편에도 동료를 남겨 뒀네요. 이쪽이 막히면 공을 돌려 볼 만해요.'
  }
  const look={key:'wide/'+owner.id+'/'+far.id,topic,tone,line:c[tone]}
  if(c.watchFor)c.reaction=look
  else c.watchFor=look
  return true
}

// A tracker may keep the same number when two shirts overlap. Rebuild
// trust from the visible prefix only, including undecided kit assignments.
function settled(c,m,id,specific=true) {
  const actor=c.board.players.find(p=>p.id===id)
  if(!actor || !validSide(actor.side))return false
  if(m.r.projection?.method==='coordinates' || m.last.frame.b?.[3]==='coordinates')return true
  if(specific && actor.unstable)return false
  const reviewed=validSide(m.ed.players?.[id]?.side)
  let count=0, horizontal=0
  for(let i=m.samples.length-1;i>=0;i--){
    const row=m.samples[i]
    const age=m.last.t-row.t
    if(age>1.2001)break
    const p=row.people.get(id)
    if(!p)break
    if(!reviewed && (p.keeper!==!!actor.keeper ||
        age<=.4201 && (p.side!==actor.side || row.frame.kitDoubts?.includes(id))))return false
    // After a save, tackle or fall the bottom of a wide box need not
    // indicate the feet. Don't draw a pass from that projection.
    if(specific){
      const box=row.frame.p.find(q=>q[0]===id)
      if(box && box[5]-box[3]>=box[6]-box[4] && ++horizontal>=2)return false
    }
    count++
  }
  return !specific || count>=3
}

function readableTeam(c,m){
  const {owner}=m.shape
  if(!settled(c,m,owner.id,false))return false
  // A nearby shirt can disappear in a challenge. The contact can still
  // be described, but don't pick the next receiver from a merged track.
  const merged=c.board.players.find(p=>p.id===owner.id)?.unstable
  return !merged || [...m.last.people.values()].some(p=>validSide(p.side) && p.side!==owner.side && distance(p.xy,owner.xy)<2.5)
}

function passingTouch(c,m) {
  const id=m.shape.owner.id
  if(!settled(c,m,id))return false
  if(m.r.projection?.method==='coordinates' || m.last.frame.b?.[3]==='coordinates')return true
  const previous=m.samples.at(-2)
  const b=previous?.frame.b
  return c.board.measured && previous?.owner?.id===id && b.length===6 &&
    b[2]>=.1 && !['flow','manual','air'].includes(b[3]) && !previous.frame.ballReviewed
}

function pendingTeam(c) {
  c.key='sighting'
  c.priority=0
  c.passive=c.inconclusive=true
  c.phase='공 근처 움직임'
  c.state=c.source='팀 구분 확인 중'
  c.next='공 옆 선수의 팀을 확인하고 있어요.'
  c.facts.push('유니폼을 다시 구분할 수 있을 때까지 패스 후보와 양 팀의 맞대결은 보류해요.')
  delete c.board.owner
  c.board.pins=[]
  return c
}

// A bent player lining up a restart may move both feet and the ball.
// Treat a wrist at the ball below the knee as reason to wait, never a foul.
function lowWrist(row,id) {
  const f=row.frame
  const j=f.joints?.find(group=>group[0]===id)
  if(!j || j.length!==37)return false
  const p=f.p.find(player=>player[0]===id)
  const h=p && p[6]-p[4]
  if(!(h>0))return false
  for(const w of [13,16]) {
    const k=w+12
    if(j[w+2]>=55 && j[k+2]>=55 && j[w+1]>=j[k+1] &&
       Math.hypot(j[w]-f.b[0],j[w+1]-f.b[1])<=h*.23)return true
  }
  return false
}

// In a sprint a ball may reappear for just two frames beside a boot.
// Require a moving group and different displacements to reject a simple
// camera shift, plus a high-quality ankle in each independent picture.
function runningTouch(m,travel) {
  const {last,samples,shape:{owner}}=m
  const previous=samples.at(-2)
  if(travel<.2 || Math.max(last.frame.b[2],previous.frame.b[2])<.22 ||
    last.t-previous.t>1.35/m.r.fps)return false
  const atFoot=row=>{
    const f=row.frame
    const j=f.joints?.find(group=>group[0]===owner.id)
    if(j?.length!==37)return false
    const p=f.p.find(q=>q[0]===owner.id)
    const h=p && p[6]-p[4]
    return h>0 && [31,34].some(w=>j[w+2]>=55 && Math.hypot(j[w]-f.b[0],j[w+1]-f.b[1])<=.24*h)
  }
  if(!atFoot(last) || !atFoot(previous))return false
  const start=samples.find(row=>last.t-row.t<=.35)
  const dt=last.t-start.t
  const a=start.people.get(owner.id)
  if(dt<.24 || a?.side!==owner.side || a.keeper || owner.keeper)return false
  const dx=owner.xy[0]-a.xy[0],dy=owner.xy[1]-a.xy[1]
  const speed=Math.hypot(dx,dy)/dt
  if(speed<3.5 || speed>10.5)return false
  let total=0,moving=0,separate=0
  for(const p of last.people.values()){
    if(p.id===owner.id || !validSide(p.side))continue
    const before=start.people.get(p.id)
    if(before?.side!==p.side)continue
    const x=p.xy[0]-before.xy[0],y=p.xy[1]-before.xy[1]
    const v=Math.hypot(x,y)/dt
    total++
    if(v>=2 && v<=11) {
      moving++
      if(Math.hypot(x-dx,y-dy)>=.6)separate++
    }
  }
  return moving>=3 && moving>=total*.6 && separate>=moving/2
}

// A player shielding a slow ball may pivot without covering a metre.
// In that case describe only the closing distance, without assigning
// possession, tactics or a pass lane to either shirt.
function closeContest(m,travel,best) {
  const {last,samples,shape:{owner}}=m
  const previous=samples.at(-2), dt=last.t-previous.t
  if(owner.keeper || travel<.3 || best<.32 || !(dt>0 && dt<=1.35/m.r.fps))return
  for(const row of [last,previous]){
    const b=row.frame.b, p=row.owner
    if(p.side!==owner.side || distance(p.xy,b.slice(4))>1.25 || row.frame.kitDoubts?.includes(p.id))return
  }
  const box=id=>last.frame.p.find(p=>p[0]===id)
  let closest
  for(const opp of last.people.values()){
    if(opp.keeper || !validSide(opp.side) || opp.side===owner.side ||
        last.frame.kitDoubts?.includes(opp.id) || previous.frame.kitDoubts?.includes(opp.id))continue
    const earlier=previous.people.get(opp.id)
    if(earlier?.side!==opp.side)continue
    const gap=distance(owner.xy,opp.xy)
    if(gap>2.2 || gap<.45 || closest?.gap<=gap || !closeOnScreen(box(owner.id),box(opp.id)))continue
    const before=distance(previous.owner.xy,earlier.xy)
    const closing=(before-gap)/dt
    if(closing>=3.5 && closing<=15)closest={contest:true,a:owner.id,b:opp.id,gap,before}
  }
  return closest
}

function contestCue(c,touch,m) {
  const {a,b,before,gap}=touch
  c.phase='발밑 경합'
  c.state='점유 미확인'
  c.key='contest'
  c.source='두 선수의 움직임'
  c.facts=[`공 옆 두 선수의 추정 간격 · ${metres(before)} → ${metres(gap)}`,
    '보이는 두 시점의 위치를 비교했어요. 누가 공을 가져갔는지는 더 봐야 해요.']
  c.next='둘 사이가 확 좁아졌어요. 공과 상대 사이로 먼저 몸을 넣는 쪽을 보세요.'
  c.caution='여기서 발부터 뻗으면 한 번에 제쳐질 수 있어요. 몸으로 길을 먼저 막을까요?'
  c.board.pins=[{id:a,title:'공 옆'},{id:b,title:'경합 상대'}]
  delete c.board.owner
  const last=m.samples.at(-2)
  const board=soccerBoard({last,shape:last,samples:m.samples.slice(0,-1),r:m.r})
  board.pins=c.board.pins.map(p=>({...p}))
  delete board.owner
  const {sport,scene,period,sides,side}=c
  const start={sport,scene,period,sides,side,t:last.t,board,phase:'경합 직전'}
  c.closeContest={...touch,start}
  return c
}

// A boot can briefly win the detector twice. A taker may also be placing
// the ball for a restart. Require a short, connected path before suggesting
// open-play decisions. Confirmed events, walls and drills are independent.
function readTouch(m) {
  const {r,last,samples,shape:{owner}}=m
  const current=last.frame.b
  if(!owner || r.exercise || current?.[3]==='coordinates' || r.projection?.method==='coordinates' ||
     current?.[3]==='manual' || last.frame.ballReviewed)return {open:true}
  const measured=f=>f.b?.length===6 && f.b[2]>=.1 && !f.ballReviewed &&
    !['air','flow','manual'].includes(f.b[3]) && Number.isFinite(f.b[4]) && Number.isFinite(f.b[5])
  if(!measured(last.frame))return
  const previous=samples.at(-2)
  if(!previous || previous.owner?.id!==owner.id || !measured(previous.frame))return
  const box=last.frame.p.find(p=>p[0]===owner.id)
  const height=box && box[6]-box[4]
  const dy=current[1]-previous.frame.b[1]
  const dt=last.t-previous.t
  if(height>0 && Math.min(owner.xy[1],68-owner.xy[1])<=3 &&
     Math.abs(dy)>height*.18 && Math.abs(current[0]-previous.frame.b[0])<Math.abs(dy)*.85 &&
     Math.abs(current[5]-previous.frame.b[5])>dt*12)return
  const calibrated=r.projection?.method==='tripod' || last.frame.calibrated
  const far=row=>Math.hypot(row.frame.b[4]-row.owner.xy[0],row.frame.b[5]-row.owner.xy[1])>1.8
  const displaced=calibrated && far(last) && far(previous)
  let count=1,travel=0,moved=0,best=current[2]
  const distance=(a,b)=>Math.hypot(a[4]-b[4],a[5]-b[5])
  for(let i=samples.length-2;i>=0;i--) {
    const row=samples[i],next=samples[i+1],elapsed=next.t-row.t
    if(last.t-row.t>.65 || !measured(row.frame) || elapsed>1.35/r.fps ||
       distance(row.frame.b,next.frame.b)>1.2+elapsed*38)break
    const shift=distance(current,row.frame.b)
    if(shift>=.6)moved++
    travel=Math.max(travel,shift)
    best=Math.max(best,row.frame.b[2])
    count++
  }
  if(count<2 || (displaced && travel<1.8))return
  if(count===2 && samples.at(-3)?.people.get(owner.id)?.side!==owner.side)return
  let low=0
  for(let i=samples.length-1;i>=0;i--){
    const row=samples[i]
    const age=last.t-row.t
    if(age>1.25)break
    if(row.frame.joints?.length && row.people.get(owner.id)?.side===owner.side &&
       measured(row.frame) && distance(row.frame.b,current)<3.8 && lowWrist(row,owner.id)) {
      if(age<=.2 || ++low>=2)return
    }
  }
  const contest=()=>calibrated ? closeContest(m,travel,best) : null
  if((!moved || displaced || count===2 && best<.35) && !(calibrated && runningTouch(m,travel)))return contest()
  if(calibrated && travel<1.8) {
    // A slow ball may be rolling towards a restart. If the player
    // is also waiting, don't infer a first touch. Against a still
    // group, a single shifted point is weak evidence of a kick.
    const past=samples.find(row=>last.t-row.t<=.65)
    if(past && last.t-past.t>=.4) {
      const before=past.people.get(owner.id)
      if(before?.side===owner.side && Math.hypot(owner.xy[0]-before.xy[0],owner.xy[1]-before.xy[1])<.9)return contest()
      if(moved===1 && count>=4) {
        let paired=0,still=0
        for(const p of last.people.values()) {
          const q=past.people.get(p.id)
          if(!validSide(p.side) || q?.side!==p.side)continue
          paired++
          if(Math.hypot(p.xy[0]-q.xy[0],p.xy[1]-q.xy[1])<=.65)still++
        }
        if(still>=4 && still*2>=paired)return
      }
    }
  }
  return {open:true}
}

function pendingMotion(c) {
  uncertainTouch(c)
  c.phase='공 움직임 확인 중'
  c.next='공이 발 앞에서 움직이는지 조금 더 볼게요.'
  c.facts=['공이 움직이는 경로가 아직 뚜렷하지 않아 압박과 패스 예상을 보류했어요.']
  c.board.pins=[]
  c.board.ball=null
  c.board.trail=[]
  c.board.measured=false
  c.point=null
  c.pendingMotion=true
  return c
}

function seenTwice(m) {
  const {owner}=m.shape
  if(!owner || m.last.frame.b?.[3]==='coordinates') return true
  for(let i=m.samples.length-2; i>=0; --i) {
    const q=m.samples[i]
    if(m.last.t-q.t>.4+.00001 || q.people.get(owner.id)?.side!==owner.side)return false
    if(q.owner) return q.owner.id===owner.id && q.owner.side===owner.side
  }
  return false
}

function uncertainTouch(c){
  c.key='sighting'
  c.priority=0
  c.passive=c.inconclusive=true
  c.phase='공 근처 움직임'
  c.state='점유 확인 중'
  c.next='공이 선수 가까이 왔어요. 발에 붙을지, 그대로 지나갈지 볼까요?'
  c.source='점유 확인 중'
  c.facts.push('같은 선수의 점유가 이어지는지 더 보고 있어요. 패스나 압박은 아직 판단하지 않아요.')
  delete c.board.owner
  return c
}

function guardWarning(c,m,options) {
  if(m.card)return false
  const short=options.filter(o=>o.status==='blocked').sort((a,b)=>a.length-b.length)
  for (const candidate of short) {
    const lane=guardedLane(m.samples,candidate,m.last.t)
    if (!lane) continue
    c.key='guard'
    c.phase='패스 길목 견제'
    c.guide='공과 동료 사이에 상대가 서 있으면, 받는 선수가 옆으로 한두 걸음 움직여 패스 각도를 만들 수 있어요.'
    c.caution=m.shape.wide
      ? '옆 동료와의 사이에 수비가 버티고 있어요. 받는 쪽이 안으로 조금 움직여 주면 어떨까요?'
      : '가까운 동료가 보여도 길목에 수비가 있네요. 먼저 옆으로 움직여 줄까요?'
    c.board.pins.push({id:lane.to.id,title:'받을 동료'}, {id:lane.rival.id,title:'길목 수비'})
    c.facts.push(`${lane.from.label}와 ${lane.to.label} 사이에 수비 ${lane.rival.label} · 패스 직선까지 ${metres(candidate.blocker.metres)}`)
    c.watchFor={key:lane.key,tone:'caution',topic:'패스 길목',line:c.caution}
    return true
  }
  return false
}

const triangleKey = (a,b,c) => `triangle/${a}/${b}/${c}`

function offerTriangle(c,m,options,first,direction) {
  if (m.card || m.plan || !first || c.approximate || !c.board.measured) return
  const detour=triangleRoute(m.samples,options,first,direction)
  if (!detour) return
  const {from,middle,to,rival,one,two,direct,second}=detour
  const actors=[from,middle,to,rival]
  if (actors.some(p=>!c.board.players.some(q=>q.id===p.id && !q.unstable))) return
  const leg=first.length
  const basis=[
    `${from.label} → ${to.label} 직선과 수비 ${rival.label} 사이 ${metres(direct)}`,
    `${from.label} → ${middle.label} → ${to.label} 후보 · ${metres(leg)} + ${metres(second)}`,
    `두 경로에서 보이는 상대까지의 여유는 각각 약 ${metres(one)}, ${metres(two)}예요.`
  ]
  const who=middle.label.startsWith('T')?'옆 동료':middle.label
  c.start=detour.start
  c.phase='삼각 패스 선택지'
  c.key='triangleOption'
  c.prefer='next'
  c.good='받을 선수가 한 줄에 서지 않았어요. 수비 한 명을 돌아갈 각도가 생겼네요.'
  c.next=`길목에 수비가 있죠. ${who} 쪽을 거쳐 두 번에 보내면 어떨까요?`
  c.guide='하늘색 점선은 지금 보이는 위치에서 생각해 본 두 번의 패스예요. 공이 가는 동안 수비도 움직일 수 있어요.'
  c.facts.push(...basis)
  c.proposal={basis,line:c.next,guard:rival.id}
  c.board.option=[from.xy,middle.xy,to.xy]
  c.board.pins=[{id:middle.id,title:'거칠 동료',kind:'option'},
    {id:to.id,title:'다음 후보',kind:'option'}, {id:from.id,title:'공 근처',kind:'owner'}]
  c.watchFor={key:triangleKey(from.id,middle.id,to.id),tone:'next',topic:'삼각 패스',line:c.next,directTo:to.id,
    alternatives:[
      {key:`triangle/${from.id}/other`,recipient:middle.id},
      {key:triangleKey(from.id,middle.id,'other'),recipient:to.id}
    ]}
  return true
}

function atReception(c,m,last) {
  const at=m.samples.findLast(r=>r.t<=last.end+.0001)
  const receiver=at?.people.get(last.to)
  if (!receiver || receiver.side!==last.team || Math.abs(at.t-last.end)>.0001) return
  // The pressure statistic is intentionally capped at 6m. When the
  // receiver has more room, measure it at reception rather than using the
  // later picture that happened to confirm the pass.
  const nearest=c.approximate ? undefined : receiptSpace(at,last)?.gap
  // At the touchline a valid endpoint can disappear from the pitch
  // before the pass is confirmed. Keep only the actual measured receipt.
  const receipt=Number.isFinite(nearest) && m.r.projection?.method==='coordinates' ?
    {id:receiver.id, side:receiver.side, label:receiver.label, xy:[...receiver.xy], at:at.t} : undefined
  return {receiver,nearest,receipt}
}

function differentPass(c,m,first,last,step,since,snapshot=atReception(c,m,last),carryPath) {
  if (!snapshot || first.team!==last.team) return
  const {receiver,nearest}=snapshot
  const known=Number.isFinite(nearest)
  const tight=known && nearest<=2.5
  const room=known ? `받을 때 화면에 보인 가장 가까운 수비와 약 ${metres(nearest)} 차이였어요.` : ''
  const who=receiver.label.startsWith('T') ? '다른 동료' : receiver.label
  const returned=step===2 && last.to===first.from
  const line=returned ? '첫 패스는 짚은 대로 갔죠. 그다음 공이 처음 보낸 선수에게 돌아왔어요.' : step===1
    ? `첫 패스는 ${who} 쪽으로 갔네요.`
    : `첫 패스는 맞았죠! 두 번째는 ${who} 쪽으로 갔어요.`
  const key=step===1 ? `triangle/${first.from}/other` : triangleKey(first.from,first.to,'other')
  c.answers.push({
    key,tone:tight?'caution':known && nearest>=4?'good':'next',
    topic:'삼각 패스',result:true,start:first.start,since,
    carryPath,
    delivery:{step,owner:last.from,to:last.to,side:last.team,contact:last.start,received:last.end,nearest,receipt:snapshot.receipt,
      ...(returned?{returned}:{})},
    line:line+(room?' '+room:''),
    fact:`실제 선택 · ${step===2?'T'+first.from+' → ':''}T${last.from} → T${last.to}`+
      (known ? ` · 받은 순간 가장 가까운 수비까지 ${metres(nearest)}` : '')
  })
}

function triangleAnswer(c,m,passes) {
  if (passes.length<2) return
  const a=passes.at(-2), b=passes.at(-1)
  if (a.to!==b.from || a.team!==b.team ||
      b.start<a.end || b.start-a.end>3 || Math.min(a.length,b.length)<3) return
  const since=possessionStart(m.samples,a)
  if (since==null) return
  const interval=m.samples.filter(r=>r.t>=a.start && r.t<=b.end)
  if (!interval.length || interval[0].t-a.start>.22 || b.end-interval.at(-1).t>.22 ||
      interval.some((r,i)=>r.frame.state!=='play' || r.frame.scene!==c.scene ||
        r.frame.period!==c.period || (i && r.t-interval[i-1].t>.22) ||
        (r.owner && r.owner.side!==a.team) ||
        (r.frame.owner!=null && r.frame.owner!==a.to &&
         !(r.t<a.end && r.frame.owner===a.from) &&
         !(r.t>b.start && r.frame.owner===b.to)))) return
  differentPass(c,m,a,b,2,since)
  if (a.from===b.to) return
  const tight=Number.isFinite(b.after) && b.after<=2.5 && !c.approximate
  c.answers.push({key:triangleKey(a.from,a.to,b.to),start:a.start,since,
    delivery:{step:2,owner:b.from,to:b.to,side:b.team,contact:b.start,received:b.end,matched:true},
    tone:tight?'caution':'good',topic:'삼각 패스',result:true,
    line:tight?'세 선수가 아까 짚은 순서로 이었네요. 그런데 마지막 선수 옆에 수비가 벌써 붙었어요.':
      b.start-a.end<.8?'세 선수가 아까 짚은 순서로 이었어요! 중간에서 오래 끌지 않고 바로 내줬죠.':
        '아까 짚은 세 선수가 차례로 주고받았네요. 옆 동료를 거쳐 두 번에 보냈어요.'})
}

function inPossession(c, m, direction, run) {
  const { owner, opponents, support, out, wide } = m.shape
  const gap = Math.min(...opponents.map(p => distance(owner.xy, p.xy)))
  const options = passingTouch(c,m) ? laneOptions(m.samples, m.team, direction).filter(o=>settled(c,m,o.to)) : []
  const outlet = spectatorOutlet(m.samples, options, direction)
  const option = outlet?.option
  const close = gap < 2.5 && closeAt(c,m,m.last.t,owner.id)
  c.key = wide ? 'wing' : 'centre'
  c.facts.push(`${owner.label} 주변 16m 안 동료 ${support.length}명`)
  if (Number.isFinite(gap)) c.facts.push(owner.label+' 기준 · 해설 시점에 가장 가까운 상대까지 ' + metres(gap))
  if (!run && !close && offerTriangle(c,m,options,option,direction)) return
  if (option) {
    const aim = c.board.players.find(p=>p.id===option.to)
    const flank = aim?.spot?.[0]
    const region = flank<.38 ? '왼쪽' : flank>.62 ? '오른쪽' : '가운데'
    const area = option.b[1]<68/3 ? '위쪽 측면' : option.b[1]>136/3 ? '아래쪽 측면' : '중앙'
    const target = !option.receiver.startsWith('T') ? option.receiver :
      m.r.projection?.method==='coordinates' || !aim?.spot ? area+' 동료' : '화면 '+region+' 동료'
    c.next = c.approximate
      ? `${target} 쪽으로 줄 수 있을까요? 수비가 먼저 길을 막는지 보세요.`
      : `${target} 쪽은 어때요? 보이는 수비와 ${metres(option.marker.metres)} 떨어져 있어요.`
    const basis=[`${option.sender} → ${option.receiver} 패스 후보 ${metres(option.length)}`]
    if(outlet.aligned){
      const movement = c.approximate ? '최근 움직임' : `${outlet.dt.toFixed(1)}초간 ${metres(outlet.run)}`
      basis.push(`${option.sender} ${movement} · 이동 방향 가까이에 ${option.receiver} · 가장 가까운 수비와 ${metres(option.marker.metres)}`)
      c.next = `공을 가진 선수가 가는 쪽을 보세요. ${target}에게 내줄까요?`
    }
    c.facts.push(...basis)
    c.proposal={basis,line:c.next}
    c.board.option = [option.a,option.b]
    c.board.pins.unshift({id:option.to,title:'패스 후보',kind:'option'})
    c.watchFor={key:'lane/'+option.from+'/'+option.to,tone:'next',topic:'패스 후보',line:c.next,
      beforeGap:!c.approximate && !m.last.frame.kitDoubts?.length ? option.marker.metres : undefined}
  }
  const edge=Math.min(owner.xy[1],68-owner.xy[1])
  if(close && edge<=6)c.facts.push(`${owner.label}에서 터치라인까지 약 ${metres(edge)}`)
  if (close && !support.length && out.length >= 5) {
    c.key = 'isolated'
    c.caution = wide
      ? '터치라인 쪽에 갇히겠어요. 안에서 짧게 받아 줄 동료가 안 보이네요.'
      : '수비가 코앞인데 짧게 줄 곳이 안 보여요. 한 명만 더 다가와 주면 좋겠어요.'
    if (!c.next) c.next = '뒤에서 짧게 공을 받아 줄 선수가 오는지 보세요.'
  } else if (support.length >= 2 && option) {
    supportStory(c,m,option,close)
  } else if (close && opponents.length >= 3) {
    c.key = 'pressure'
    pressureStory(c,m.shape,m)
  } else if (out.length >= 5 && wide && m.shape.width >= 37 && farSide(c,m)) {
    return
  } else if (option) {
    c.key = 'lane'
  } else if (!guardWarning(c,m,options) && !nearbyStory(c,m)) {
    c.next = wide ? '측면이에요. 동료가 바깥으로 돌아 뛰는지 지켜보세요.' : '공을 받은 뒤 어느 쪽으로 몸을 여는지 보세요.'
    if(!m.card)c.passive=true
  }
}

function defending(c, m) {
  const { pressing, owner, out, depth, near } = m.shape
  c.key = 'defence'
  const measured=m.r.projection?.method==='coordinates'
  const pair=pressing.length>=2 && pressurePair(m)
  if(measured)c.facts.push(`상대 ${owner.label} 주위 6m 안 ${pressing.length}명`)
  else if(pair)c.facts.push(`상대 ${owner.label} 가까이에 ${pair[0].label}, ${pair[1].label} 함께 관측`)
  else if(near.length)c.facts.push(`상대 ${owner.label}와 가까운 수비 간격 약 ${metres(near[0].d)}`)
  if (pair && m.pressure) {
    c.key = 'press'
    c.good = '수비가 두 명 붙어 있네요. 공을 받은 선수가 돌아서기 까다롭겠어요.'
    c.next = '첫 압박을 벗겨 냈을 때 뒤를 막아 줄 선수도 있을까요?'
  } else if (out.length >= 6 && near.length && near[0].d > 9) {
    c.key = 'free'
    c.caution = '공을 잡은 상대가 고개를 들 여유가 있어요. 뒤로 뛰어드는 선수를 조심해야겠어요.'
    c.facts.push('가장 가까운 수비 ' + metres(near[0].d))
    c.next = '라인을 지킬지 한 명이 튀어나갈지 보세요.'
  } else if (out.length >= 6 && depth <= 27) {
    c.key = 'compact'
    c.good = '앞뒤 간격을 좁혀 뒀네요. 수비 사이에서 돌아서기 까다롭겠어요.'
    c.facts.push(`필드 선수 ${out.length}명의 전후 길이 ${metres(depth)}`)
    c.next = '공이 옆으로 갈 때도 이 간격을 유지하는지 보세요.'
  } else if (pressing.length) {
    c.next = '공에 붙는 선수 옆을 보세요. 한 명 더 길을 막으러 올까요?'
  } else {
    c.next = '상대가 공을 잡았어요. 수비가 어느 쪽 길부터 막는지 볼까요?'
  }
}

// A change of possession asks a question. The first independently
// supported pass by the very same recipient can answer it.
function turnover(c,card,passes,m) {
  const pick=card.flows.find(f=>!f.pass)
  const first=passes[0]
  if(!pick) {
    c.next='공의 주인이 바뀐 것 같아요. 어느 팀 선수가 먼저 자리를 잡을까요?'
    return
  }
  const key='outlet/'+pick.id
  if (!first) {
    const edge=pick.b[1]<17||pick.b[1]>51
    const crowded=Number.isFinite(pick.after) && pick.after<=2.5 && closeAt(c,m,pick.end,pick.to)
    const long=pick.length>=24
    c.good=''
    c.next=crowded?'공을 되찾았는데 바로 옆에 상대가 있네요. 첫 패스로 빠져나갈까요?':
      edge?'측면에서 공이 넘어왔어요. 첫 패스를 안으로 접어 줄까요, 선을 따라 보낼까요?':
      long?'길게 건너간 공이 상대 쪽에 잡혔어요. 첫 패스가 어느 쪽으로 갈까요?':
      '공의 주인이 바뀌었어요. 첫 패스를 가까이 줄까요, 앞쪽으로 길게 보낼까요?'
    c.prefer='next'
    c.watchFor={key,topic:'첫 패스',tone:'next',line:c.next}
    return
  }
  if (pick.to!==first.from || first.team!==pick.team || first.start<pick.end || first.scene!==pick.scene) {
    c.good=''
    c.next='공이 넘어간 뒤 어느 선수가 다시 동료에게 이어 줬는지 볼까요?'
    return
  }
  const from=first.a[1],to=first.b[1]
  const elapsed=first.end-pick.end
  const edge=to<=17 || to>=51
  const wide=Math.abs(to-34)-Math.abs(from-34)>9
  let line=wide && edge?'첫 패스가 바깥으로 빠졌어요. 이제 측면을 따라갈 선수를 보세요.':
    Math.abs(from-34)-Math.abs(to-34)>9?'첫 패스로 중앙 쪽에 돌렸네요. 양쪽을 다 볼 수 있는 자리예요.':
    from<=17 && to>=51 || from>=51 && to<=17?'되찾은 공을 반대편으로 길게 넘겼어요. 수비도 따라갈까요?':
    Math.abs(to-from)<8 && edge?'측면을 따라 첫 패스가 이어졌어요. 안쪽에서 받을 동료가 따라오는지 보세요.':
    first.length<=12?'첫 패스를 가까운 동료에게 줬네요. 주변 동료가 움직일 시간을 벌었어요.':
    '공을 되찾은 선수가 직접 첫 패스를 이었네요. 그 뒤에 어디로 뛰는지 보세요.'
  let tone='good'
  if(Number.isFinite(first.after) && first.after<=2.5 && closeAt(c,m,first.end,first.to)){
    tone='caution'
    line='첫 패스는 연결됐는데 받는 쪽에도 수비가 붙어 있어요. 한 번 더 내줄 곳이 있을까요?'
  }else if(Number.isFinite(first.before) && first.before<2.5 && first.after>=4 && closeAt(c,m,first.start,first.from)) {
    line='첫 패스 한 번에 압박을 벗어났네요! 받는 선수 쪽에 공간이 더 보여요.'
  }
  c[tone]=line
  c.facts.unshift(`공 소유가 바뀐 뒤 첫 패스 도착까지 ${elapsed.toFixed(1)}초`)
  c.answers.push({key,start:first.start,tone,line})
  c.next='방금 공을 보낸 선수가 동료를 뒤에서 받쳐 주는지 보세요.'
}

function combination(c,passes) {
  const first=passes.at(-2),last=passes.at(-1)
  const seconds=last.start-first.end
  const actors=new Set([first.from,last.from,last.to])
  if(first.team!==last.team || first.to!==last.from || actors.size!==3 ||
      seconds<0 || seconds>3 || Math.min(first.length,last.length)<4) {
    c.good=`패스가 ${passes.length}번 이어졌어요. 다음 선수가 공이 오기 전에 움직이는지 보세요.`
    return
  }
  const unit=p=>[(p.b[0]-p.a[0])/p.length,(p.b[1]-p.a[1])/p.length]
  const [x,y]=unit(first),[u,v]=unit(last)
  const angle=Math.acos(Math.min(1,Math.max(-1,x*u+y*v)))*180/Math.PI
  const quick=seconds<.8
  const duration=seconds<.15?'연속 표본에서 바로 연결':seconds.toFixed(1)+'초 뒤 연결'
  c.facts.unshift(`가운데 선수가 받은 뒤 ${duration} · 두 패스의 방향 차이 약 ${Math.round(angle)}°`)
  let note
  if(angle>=140) {
    c.good=quick?'오자마자 반대 방향으로 보냈어요. 처음 건넨 선수가 아닌 다른 동료가 받았죠.':
      '공이 왔던 쪽으로 돌렸는데 받는 사람은 바뀌었어요. 세 번째 선수가 받쳐 줬네요.'
    note='방향을 돌릴 때 가운데 선수를 쫓던 수비는 어디에 있나요?'
  } else if(angle>=60) {
    c.good=quick?'가운데 선수가 받자마자 방향을 꺾어 줬어요. 세 번째 선수가 바로 받을 자리에 있었죠.':
      Math.abs(last.b[1]-34)-Math.abs(last.a[1]-34)>=10?'패스 방향을 꺾어 바깥으로 뺐네요. 넓게 선 선수가 길을 만들었어요.':
      '앞선 패스와 다른 각도로 꺾었어요. 세 번째 선수가 옆에서 길을 열어 줬네요.'
    note='수비도 패스 두 번에 방향을 바꿔야 해요. 멀어지는 동료가 보이나요?'
  } else if(angle<=25) {
    c.good=quick?'세 명이 거의 같은 방향으로 바로 이었어요. 가운데 선수의 짧은 연결이 눈에 띄네요.':
      '두 번 다 거의 같은 방향으로 보냈어요. 공이 오는 쪽과 받는 쪽이 한 줄로 이어지죠.'
    note='수비가 이 길부터 막으면 옆에 받을 동료가 있는지 보세요.'
  } else if(first.length<=14 && last.length>=20) {
    c.good='짧게 한 번 받고 길게 보냈네요. 멀리 있는 동료까지 잘 봤어요.'
  } else if(first.length>=20 && last.length<=14) {
    c.good='길게 받은 공을 짧게 내줬어요. 옆에 연결해 줄 동료가 있었네요.'
  } else {
    c.good=quick?'가운데 선수가 오래 끌지 않고 옆으로 흘렸어요. 공이 금방 세 번째 선수에게 닿았네요.':
      '세 명이 차례로 이어 받았어요. 두 번째 길은 처음 방향에서 살짝 비껴 있네요.'
  }
  if(note && !c.watchFor)c.next=note
}

function play(c, card, m) {
  const passes = card.flows.filter(f => f.pass)
  if (passes.length) {
    c.passIds = passes.map(f=>f.id)
    c.board.passTimes = passes.map(f=>[f.start,f.end])
  }
  const last = passes.at(-1)
  c.phase = card.title
  c.guide = guide[card.kind]
  c.start = card.start
  c.at = card.known
  c.key = card.id + '/' + card.kind + '/' + card.known
  c.priority = 2
  c.facts.unshift(card.why)
  const closing=receptionPressure(m,last)
  if (last && !closing?.screenOnly && Number.isFinite(last.before) && Number.isFinite(last.after)) {
    c.facts.push(`마지막 패스 전후 상대 간격 ${metres(last.before)} → ${metres(last.after)}`)
  }
  if(closing)c.facts.push(closing.fact)
  if(last) {
    const space=!closing && !c.approximate && Number.isFinite(last.after) ? ' 받을 때 가까운 수비와 '+metres(last.after)+' 간격이 있었어요.' : ''
    const since=possessionStart(m.samples,last)
    c.answers=[]
    if (!card.movement && !card.shot) triangleAnswer(c,m,passes)
    if(since!=null){
      const snapshot=atReception(c,m,last)
      const carryPath=!c.approximate ? releasePath(m.samples,last,since) : undefined
      c.answers.push({key:'lane/'+last.from+'/'+last.to,start:last.start,since,
        carryPath,
        delivery:{step:1,owner:last.from,to:last.to,side:last.team,contact:last.start,received:last.end,matched:true,nearest:snapshot?.nearest,receipt:snapshot?.receipt},
        closing:!!closing, tone:closing || snapshot?.nearest<=2.5 ? 'caution' : 'good',
        line:closing?'짚은 동료에게 연결됐네요. 그런데 금방 수비가 따라붙어요.':
          snapshot?.nearest<=2.5 ? `짚은 동료가 받았는데 수비와 ${metres(snapshot.nearest)}예요. 바로 내줄 곳이 필요하겠어요.` :
            '방금 짚은 동료에게 연결됐네요!'+space})
      c.answers.push(...channelAnswers(last,m,since,{closing,space}))
      if (!card.movement && !card.shot) differentPass(c,m,last,last,1,since,snapshot,carryPath)
      if(oppositeFlanks(last.a[1],last.b[1])) {
        const tight=Number.isFinite(last.after)&&last.after<2.5 && closeAt(c,m,last.end,last.to)
        c.answers.push({key:'wide/'+last.from+'/'+last.to,tone:tight?'caution':'good',start:last.start,since,
          line:tight?'반대편으로 돌렸는데 받는 쪽 수비도 이미 와 있네요. 한 번 더 풀어야겠어요.':
            '아까 본 반대편까지 한 번에 갔어요! 넓게 서 있던 동료가 받았네요.'+space})
      }
      const short = c.approximate ? 10 : 14, long = c.approximate ? 25 : 20
      const range = last.length <= short ? '짧게' : last.length >= long ? '길게' : ''
      const release = {owner:last.from,side:last.team,received:last.end,contact:last.start,
        length:last.length,short,long}
      if(Number.isFinite(last.before) && last.before<2.5 && last.after>=4 && closeAt(c,m,last.start,last.from)){
        c.answers.push({key:'release/'+last.from,release,tone:'good',start:last.start,since,
          line:(range ? range+' 내줘서 압박을 벗어났네요!' : '붙어 있던 수비를 패스 한 번으로 벗어났네요.')+space})
      }else if(Number.isFinite(last.after) && last.after<2.5 && closeAt(c,m,last.end,last.to)){
        c.answers.push({key:'release/'+last.from,release,tone:'caution',start:last.start,since,
          ...closing,
          line:range ? range+' 내줬네요. '+(closing?'받는 쪽에도 수비가 금방 붙어요.':'받은 동료 옆에도 이미 수비가 있네요.') :
            closing?.line || '공을 넘긴 뒤에 받은 동료 옆에도 수비가 보이네요.'})
      }else if(range || !c.approximate) {
        const width=Math.abs(last.b[1]-34)-Math.abs(last.a[1]-34)
        const edge=c.approximate?12:8
        const direction=width>=edge?'바깥쪽으로 ':width<=-edge?'중앙 쪽으로 ':''
        const how=range || '약 '+metres(last.length)
        c.answers.push({key:'release/'+last.from,release,tone:'next',topic:'압박 뒤 선택',result:true,start:last.start,since,
          line:`아까 압박을 받던 선수가 ${direction}${how} 내줬어요.${space}`,
          fact:`두 선수의 전달 지점은 약 ${metres(last.length)} 떨어져 있어요. 압박을 벗어났는지는 보류했어요.`})
      }
    }
  }
  if (card.kind === 'oneTwo') {
    const opening=passes.at(-2)
    if(opening && last.to===opening.from && last.from===opening.to){
      const space=!c.approximate && Number.isFinite(last.after)&&last.after>3 ? ' 받을 때 수비와 '+metres(last.after)+'나 벌어졌어요.' : ''
      c.answers.push({key:'return/'+opening.id,tone:'good',line:'바로 돌려줬네요! 처음 패스한 선수가 뛰어서 다시 받았어요.'+space})
    }
    c.good = '주고 나서 바로 뛰었죠! 제자리에서 기다리지 않으니 돌아오는 패스가 살아요.'
    if (last?.after > 3 && Number.isFinite(last.before) && last.before < 2.5 && closeAt(c,m,last.start,last.from))
      c.good = c.approximate
        ? '주고 다시 뛰었죠! 돌려받을 때는 수비와 간격도 더 벌어져 보여요.'
        : `주고 뛰니까 길이 열렸죠! 돌려받을 땐 수비와 ${metres(last.after)}나 벌어졌어요.`
    c.next ||= '처음 패스한 선수가 공을 보내자마자 어디로 움직였는지 보세요.'
  } else if (card.movement) {
    c.next = '공이 출발한 선수 쪽으로 되돌아왔어요. 중간에 누가 발을 댔는지 같이 볼까요?'
  } else if (card.kind === 'switch') {
    c.good = '한쪽에 머물지 않고 반대편으로 크게 돌렸어요. 수비도 다시 건너가야 해요.'
    c.next = '받은 선수가 수비가 붙기 전에 앞으로 치고 나갈까요?'
  } else if (card.kind === 'turnover') {
    turnover(c,card,passes,m)
  } else if (card.shot) {
    c.good = passes.length ? '패스 뒤 골문 쪽으로 공을 보냈어요. 마지막에 누가 길을 열었을까요?' : ''
    c.next = '골문 쪽으로 향했어요. 슈팅인지 문전으로 넣은 공인지 끝까지 보세요.'
  } else if (Number.isFinite(last?.before) && last.before < 2.5 && last.after >= 4 && closeAt(c,m,last.start,last.from)) {
    c.good = c.approximate ? '공을 바로 내주니 받는 쪽에서 한결 여유가 생겨 보여요.' : '붙어 있던 수비를 패스 한 번으로 벗어났어요. 받는 쪽에 여유가 생겼네요.'
  } else if (closing && closeAt(c,m,last.end,last.to)) {
    c.caution=closing.line
  } else if (Number.isFinite(last?.after) && last.after < 1.8 && last.before > 4 && closeAt(c,m,last.end,last.to)) {
    c.caution = c.approximate ? '받자마자 수비가 가까워 보여요. 바로 돌려줄 길이 있을까요?' :
      '패스는 닿았지만 받자마자 수비와 마주쳤어요. 바로 돌려줄 길이 필요해요.'
    c.watchFor={key:'return/'+last.id,tone:'caution',topic:'되돌릴 패스',line:c.caution}
  } else if (passes.length > 1) {
    combination(c,passes)
  } else {
    c.priority = 1
    c.next ||= '패스를 보낸 선수도 따라가는지 봐요. 한 번 더 주고받을 수 있겠어요.'
  }
}

// Recheck the viewer's suggested outlet at release, with no reference to
// where a player moves while the ball is travelling. Only a suggestion
// actually displayed to this viewer can unlock a comparison.
function otherChoices(c,route,m) {
  const actual=c.answers?.find(a=>a.key==='lane/'+route.from+'/'+route.to)
  if(!actual)return
  for (const o of route.options) {
    const lane=guardedLane(m.samples,o,route.start)
    if(!lane)continue
    const same=o.to===route.to
    if (!same && (!Number.isFinite(route.after) || route.after<4))continue
    const tight=same && Number.isFinite(route.after) && route.after<=2.5 && closeAt(c,m,route.end,route.to)
    const line=tight?'수비가 길목에 있었는데도 연결됐어요. 받자마자 다시 붙네요.':
      same?'길목에 수비가 있던 그 동료에게 연결됐네요. 공을 받은 뒤 어디로 나갈까요?':
        '아까 짚은 길목엔 수비가 남아 있었어요. 다른 쪽으로 돌리니 받는 동료에게 공간이 생겼네요.'
    c.answers.push({key:lane.key,tone:tight?'caution':'good',start:actual.start,since:actual.since,line,
      fact:`패스 출발 때 ${lane.from.label}와 ${lane.to.label} 사이에 ${lane.rival.label} 확인`})
  }
  // Look again at the original suggestion as the ball leaves. A defender's
  // distance to the actual receiver comes from a different instant.
  const after=c.approximate ? route.after : actual.delivery.nearest
  if (!route.receipt || !Number.isFinite(after)) return
  const release=m.samples.findLast(s=>s.t<=route.start+.0001)
  if (!release || Math.abs(release.t-route.start)>.0001 || release.frame.ballReviewed) return
  for (const o of route.options) {
    if (o.to===route.to || o.length>27 ||
        [o.to,o.from,o.marker?.id,o.blocker?.id].some(id=>release.frame.kitDoubts?.includes(id))) continue
    const marked=o.status==='blocked' && guardedLane(m.samples,o,route.start)
    if (!marked && o.status!=='space') continue
    const observation={
      key:'lane/'+o.from+'/'+o.to, start:actual.start, since:actual.since,
      delivery:{...actual.delivery,matched:false}, carryPath:actual.carryPath,
      fact:`출발할 때 ${o.receiver}${marked?' 길목에 수비 '+marked.rival.label:'와 수비 '+metres(o.marker.metres)} · 받을 때 ${route.target}와 수비 ${metres(after)}`
    }
    if (after>=4) {
      const where=c.approximate?'받은 쪽에 여유가 있어 보여요.':`가까운 수비까지 ${metres(after)}, 받을 때 여유가 있네요.`
      c.answers.push({...observation,tone:'good',
        line:marked?'아까 본 길목에 수비가 섰네요. 다른 쪽으로 풀어 공간을 찾았어요.':'다른 쪽을 골랐군요. '+where})
    } else if (after>2.5) {
      if (!c.approximate) c.answers.push({...observation,tone:'next',result:true,
        line:`다른 동료가 받았어요. 그 순간 화면에 보인 가장 가까운 수비까지 약 ${metres(after)}였어요.`})
    } else if (!marked && o.marker.metres>=4.5 && o.length<=route.length+6 &&
        (route.progress==null || o.progress>=route.progress-6) && closeAt(c,m,route.end,route.to)) {
      c.answers.push({...observation,tone:'caution',
        line:'다른 동료를 골랐는데, 받자마자 수비가 붙네요. 아까 본 쪽은 출발 직전에도 여유가 있었어요.'})
    }
  }
}

function passingStory(c,m,route) {
  if (!route) return
  otherChoices(c,route,m)
  if (Number.isFinite(route.progress)) {
    const count = route.bypassed
    const detail = route.progress > 0 ? '전진 ' + metres(route.progress) : '후방 ' + metres(-route.progress)
    c.facts.push(detail + (count?.length ? ' · 패스로 제친 상대 ' + count.length + '명 추정' : ''))
  }
  const target = route.options.find(o=>o.to===route.to)
  // Compare paths available when the ball left, not where a player happens
  // to stand after the camera has followed the ball.
  if (target?.status === 'blocked' && target.blocker && route.after != null && route.after <= 2.5) {
    const alternative = route.options.find(o=>o.status==='space' && o.length <= route.length+5 &&
      (route.progress == null || o.progress >= route.progress-6))
    if (alternative) {
      c.caution = c.approximate ? '공이 수비 바로 옆을 지나는 것 같아요. 다른 쪽으로 돌렸으면 어땠을까요?' :
        `연결은 됐지만 수비 바로 옆을 지났어요. 출발할 때 ${alternative.receiver} 쪽도 열려 있었네요.`
      c.facts.push(`패스 직전 ${target.blocker.label}와 경로 ${metres(target.blocker.metres)} · 대안 ${alternative.receiver}와 수비 ${metres(alternative.marker.metres)}`)
    }
  }
  if (m.card.shot || m.card.kind==='oneTwo' || m.card.kind==='switch') return
  if (route.thirdMan) {
    const third = route.thirdMan
    c.phase = '제3자 침투'
    c.guide = '두 명이 패스를 주고받는 사이에 다른 한 명이 먼저 뛰어 다음 패스를 받는 움직임이에요.'
    c.priority = 2
    c.good = `두 선수가 주고받을 때 이미 뛰기 시작한 ${third.names[2]} 보셨죠? 먼저 출발한 덕에 세 번째 길이 생겼죠.`
    c.next = '마지막 패스가 나가기 전에 수비가 공과 뛰어드는 사람 중 어디를 보는지 보세요.'
    c.facts.unshift(third.names.join(' → ') + ' · 타깃의 전진 ' + metres(third.advance) + ' · 마지막 전달 전 ' + metres(third.early))
    c.board.moves = [third.path]
  } else if (route.breaks?.length) {
    const through = route.breaks.some(b=>b.type === 'through')
    c.phase = through ? '패스로 라인 돌파' : '수비 라인 우회'
    c.guide = through
      ? '나란히 선 수비수 사이로 공을 보내 한 번에 그 뒤의 동료에게 연결하는 패스예요.'
      : '수비수들이 만든 줄의 바깥으로 공을 보내 그 뒤의 동료에게 연결하는 패스예요.'
    c.priority = 2
    c.good = through ? '수비 사이를 가른 패스예요. 받는 선수가 한 줄 뒤에서 공을 잡았죠.' :
      '가운데로 밀어 넣지 않고 수비 줄 바깥으로 돌렸어요. 한 번에 뒤쪽으로 이어졌네요.'
    c.facts.unshift(`연속 관측한 수비 대형 ${route.breaks.length}개 통과 · 공 관측 ${route.observed}/${route.samples}장`)
    c.board.lines = route.breaks.map(b=>b.line)
    c.next = '받은 선수가 앞으로 돌아설 시간도 벌었는지 보세요.'
  } else if (route.enteredThird) {
    c.phase = '공격 지역 진입'
    c.guide = '경기장을 길이 방향으로 셋으로 나눴을 때 상대 골문에 가장 가까운 구역에 들어왔어요.'
    c.priority = 2
    c.good = c.approximate ? '패스 한 번으로 상대 골문 가까이 올라왔네요. 다음 공이 박스 안으로 갈까요?' :
      `패스 한 번에 ${metres(route.progress)} 전진해 상대 골문 쪽 마지막 3분의 1에 들어왔어요.`
    c.next = '이제 박스 안으로 먼저 움직이는 선수가 누구일까요?'
  } else if (route.reception?.pressure?.gain >= 2 && route.reception.displacement >= 3) {
    const move = route.reception
    c.good = c.approximate ? '공이 도착하기 전에 옆으로 옮겨 받았어요. 원래 자리보다 여유가 생겨 보여요.' :
      `받는 선수가 ${metres(move.displacement)}나 옮겨 받았어요. 원래 자리보다 수비와 더 멀어졌죠.`
    c.facts.push(`받을 때 수비 기준 · 제자리와 비교한 간격 차이 +${metres(move.pressure.gain)}`)
    c.board.moves = [move.path]
  } else if (route.bypassed?.length >= 2 && route.progress >= 10) {
    c.good = `상대 ${route.bypassed.length}명을 지나 앞으로 연결했어요. 이제 앞쪽에 누가 또 받을 수 있을까요?`
  }
}

function onTheRun(c, run, m) {
  const outside = run.kind === 'overlap'
  c.key = run.id
  c.board.option=null
  c.board.passes=[]
  c.watchFor=undefined
  const prior = run.path.findLast(p=>p.t<=run.known-.5+1e-6)
  const advance = prior && run.sign * (run.runner.xy[0] - prior.runner[0])
  const pace = prior ? advance/(run.known-prior.t) : 0
  const attacking = run.sign*(run.runner.xy[0]-52.5) >= 0
  const speed = prior ? `추월 직전 ${(run.known-prior.t).toFixed(1)}초 · 전진 속도 ${pace.toFixed(1)}m/s 추정` : ''
  if (run.review!=='keep' && (!attacking || pace < 4-1e-6)) {
    // This threshold changes the spectator wording only. Keep the measured
    // crossing in the analyst's ledger, including runs in the team's own half.
    c.phase = outside ? '바깥쪽 추월' : '안쪽 추월'
    c.at=run.known
    c.start=run.start
    c.priority=0
    c.state='측면 지원'
    c.source='위치 추정'
    c.good=c.caution=''
    c.next=outside ? '바깥쪽에 동료가 올라왔어요. 앞으로 더 뛰어갈까요, 옆에서 받아 줄까요?' :
      '안쪽에서 동료가 앞서 나왔어요. 공을 가진 선수는 계속 바깥으로 갈까요?'
    c.facts=[`측면 동료가 ${metres(run.advance)} 전진해 공을 가진 선수보다 앞섰어요.`,speed,
      attacking ? '추월할 때 속도가 충분히 붙지 않아 침투 판단을 보류했어요.' :
        '하프라인에 도달하기 전이라 전진 움직임만 표시해요.']
    c.board.pins=[{id:run.runner.id,title:'앞선 선수'}, {id:run.carrier.id,title:'공 운반'}]
    c.board.moves=[run.path.map(p=>p.runner)]
    return true
  }
  c.facts.push(speed)
  c.runner = {kind:run.kind, track:run.runner.id, other:run.carrier.id}
  c.phase = runTitles[run.kind]
  c.guide = outside
    ? '오버래핑은 공을 가진 동료의 바깥쪽, 터치라인을 따라 추월하는 움직임이에요.'
    : '언더래핑은 공을 가진 동료의 안쪽, 경기장 중앙에 가까운 길로 추월하는 움직임이에요.'
  c.at = run.known
  c.start = run.start
  c.priority = 2
  c.state = '측면 침투'
  c.source = run.review === 'auto' ? '동작 추정' : '검토한 움직임'
  c.facts.unshift(`${run.runner.label} 전진 ${metres(run.advance)} · ${run.seconds.toFixed(1)}초 · 공을 가진 ${run.carrier.label}의 ${outside?'바깥':'안쪽'}으로 추월`)
  c.good = outside ? '공이 없는 선수가 바깥으로 돌아 뛰었어요. 수비가 둘 중 누구를 따라가야 할지 고민되겠죠.' :
    '바깥을 도는 대신 안쪽으로 파고들었어요. 터치라인 쪽 공간은 동료에게 남겨 뒀네요.'
  if (run.defense?.separation > 1.7) {
    c.facts.push('같은 수비와 공을 가진 선수 사이 간격 ' + metres(run.defense.start.metres) + ' → ' + metres(run.defense.end.metres))
    if (outside) c.good = '바깥으로 돌아 뛰는 사이 공을 잡은 동료 앞에도 공간이 생겼어요. 두 길이 보이네요.'
  }
  c.next = outside ? '뛰어간 동료에게 줄지, 안쪽으로 직접 들어갈지 볼까요?' : '안으로 뛴 선수가 수비를 데려가면 측면이 열릴까요?'
  if (run.corridor?.status === 'blocked') {
    c.caution = '파고드는 건 좋았는데 패스 길에 수비가 있네요. 여기서 무리하게 찌르면 위험해요.'
    c.facts.push('추월 시점 패스 길에 보이는 수비 · ' + run.corridor.blocker.label)
  }
  c.board.moves = [run.path.map(p=>p.runner)]
  c.board.pins=[{id:run.runner.id,title:'침투'}, {id:run.carrier.id,title:'공 운반'}]
  if (m.t - run.known < .5 && run.corridor?.status === 'space') c.board.option = [run.corridor.a,run.corridor.b]
}

function afterLoss(c, q, m) {
  if (!q || q.status === 'held' || q.scene !== c.scene || q.loss < m.samples[0].t ||
      q.known > c.t || c.t - Math.max(q.last, q.regain?.known ?? 0) > 2.2) return false
  const recovered = q.status === 'regained'
  if (recovered && q.regain.known > c.t) return false
  if (!recovered && !q.support && !q.first && !q.breach && q.status !== 'retained') return false
  const secs = v => v.toFixed(1) + '초'
  c.start = q.start
  c.phase = '수비 전환'
  c.guide = '공을 잃은 직후엔 가까운 선수가 공에 붙고 뒤쪽 동료가 길을 막으면 상대의 첫 패스를 늦출 수 있어요.'
  c.priority = 2
  c.state = '공을 잃은 뒤'
  c.source = '동작 추정'
  c.good = c.caution = c.next = ''
  c.board.option = null
  c.board.pins=[]
  if(q.first)c.board.pins.push({id:q.first.id,title:'첫 압박'})
  if(q.support)c.board.pins.push({id:q.support.id,title:'도움 압박'})
  c.facts.unshift(`${q.label} 부근에서 소유 변화 · ${q.zone} · ${secs(q.elapsed)} 관측`)
  if (q.first) c.facts.push(`첫 압박 ${q.first.label} · ${secs(q.first.seconds)} 뒤 ${metres(q.first.gap)}까지 접근`)
  if (q.support) c.facts.push(`도움 압박 ${q.support.label} · ${secs(q.support.seconds)} 뒤`)
  if (q.direction && q.control >= 2) c.facts.push('상대의 최대 전진 ' + metres(q.peak.metres))
  const key='recover/'+q.id
  const topic='공 회수'
  if (recovered) {
    c.at = q.regain.known
    c.phase = '수비 전환 · 공 회수'
    c.good = `공을 뺏겨도 금방 다시 가져오네요. ${secs(q.regain.seconds)} 만에 되찾았어요.`
    c.next = '다시 가진 공을 첫 패스로 지킬 수 있을지 보세요.'
    c.facts.unshift(q.regain.label + ' 소유 회복 · ' + secs(q.regain.seconds))
    const who=q.regain.id===q.first?.id?'처음 따라붙은 선수가':q.regain.id===q.support?.id?
      '두 번째로 붙은 선수가':q.support?'두 명이 붙은 뒤 다른 동료가':'동료가'
    c.answers=[{key,tone:'good',start:q.regain.at,
      line:`되찾았어요! 공을 잃은 지 ${secs(q.regain.seconds)} 만에 ${who} 잡았네요.`}]
  } else if (q.breach || q.status === 'retained') {
    c.at = Math.max(q.known,q.status === 'retained' ? q.last : q.breach.at)
    if (q.breach) {
      c.phase = '수비 전환 · 상대 전진'
      c.caution = '공을 잃은 자리에서 상대에게 전진할 공간을 내줬어요. 역습이 더 깊어지기 전에 길을 좁혀야겠어요.'
      c.next = '가까운 선수가 압박할 때 뒤에서 중앙을 막아 주는지 보세요.'
      c.answers=[{key,tone:'caution',start:q.breach.at,line:c.approximate?
        '상대가 압박을 뚫고 나왔어요. 이제 중앙으로 들어오는 길을 좁혀야겠어요.':
        `상대가 오히려 ${metres(q.breach.metres)} 전진했어요. 뒤에서 중앙을 막아 줘야겠네요.`}]
    } else {
      c.next = `상대가 ${secs(q.elapsed)} 동안 공을 지켰어요. 더 따라붙을지 뒤로 모일지 볼까요?`
      c.answers=[{key,tone:'next',start:q.last,line:c.next}]
    }
  } else if (q.support) {
    c.at = Math.max(q.known,q.support.at)
    c.phase = '수비 전환 · 동반 압박'
    c.good = '둘이 바로 좁혀 가네요. 여기서 공을 되찾을 수 있을까요?'
    c.watchFor={key,topic,tone:'good',line:c.good}
    c.next = '둘이 공으로 몰릴 때 뒤에서 비는 자리를 누가 채울까요?'
  } else {
    c.at = Math.max(q.known,q.first.at)
    c.phase = '수비 전환 · 첫 압박'
    c.next = '공을 놓치자마자 가까운 선수가 붙었네요. 내준 자리에서 바로 되찾을까요?'
    c.watchFor={key,topic,tone:'next',line:c.next}
  }
  c.key = 'loss/' + q.id + '/' + c.phase
  return true
}

// Scan only the nearby uninterrupted part after a seek. A long recording must
// not pay for another analysis of both halves every time the viewer scrubs.
function wingWindow(r, ed, team) {
  let last = -1, source, index, start, rows
  return t => {
    const end = frameIndex(r.frames,t)
    if (end < 0) return
    if (!rows || end < last || source !== r.frames || r.frames[last] !== rows.at(-1) ||
        t - start > 45 || t - rows.at(-1).t > 3) {
      source = r.frames
      rows = []
      last = Math.max(-1,frameIndex(source,t-11)-1)
      start = t
      index = wingIndex({...r,frames:rows},ed,team)
    }
    while (last < end) rows.push(source[++last])
    return index(t).findLast(q=>q.review !== 'hold' && q.known <= t && t - q.known <= 2.6)
  }
}

// A nearest-foot exchange can include a carry at either end or a deflection.
// The full log stays available for review. Be more selective before calling
// it a direct pass on air or adding it to a multi-pass pattern.
function deliveryConcern(record, pass) {
  const {frames}=record
  const points=[]
  for (let i=frameIndex(frames,pass.start);i>=0 && i<frames.length;i++) {
    const f=frames[i]
    if (f.t>pass.end+.00001)break
    if (f.b.length!==6 || ['air','flow','manual'].includes(f.b[3]))continue
    points.push({t:f.t,feet:f.p,xy:f.b.slice(4)})
  }
  if (points.length<3)return
  const a=points[0].xy,b=points.at(-1).xy
  const length=distance(a,b)
  const segments=[]
  let peak=0, path=0, offset=0
  for (let i=1;i<points.length;i++) {
    const from=points[i-1],to=points[i]
    const d=distance(from.xy,to.xy),dt=to.t-from.t
    if (!(dt>0))return
    segments.push({from,to,dt,speed:d/dt})
    peak=Math.max(peak,d/dt)
    path+=d
    offset=Math.max(offset,Math.abs((to.xy[0]-a[0])*(b[1]-a[1])-(to.xy[1]-a[1])*(b[0]-a[0]))/Math.max(.01,length))
  }
  if (length < .87*path || offset>Math.max(1.2,.11*length))
    return {kind:'bend', fact:`공 경로 ${metres(path)} · 양 끝 직선 ${metres(length)} · 옆으로 최대 ${metres(offset)}`,
      line:'중간에 공의 방향이 달라졌어요. 한 번에 건넸는지, 누가 한 번 더 건드렸는지 볼까요?'}
  const near=(row,id)=>{
    const p=row.feet.find(q=>q[0]===id)
    return p?.length===9 && distance(p.slice(7),row.xy)<2.35
  }
  const middle=(pass.start+pass.end)/2
  let start=0, end=0
  for (const {from,to,dt,speed} of segments) {
    if (dt>1.55/record.fps || speed>=Math.max(3.5,.4*peak))continue
    if(from.t<=middle && near(from,pass.from))start+=dt
    if(to.t>=middle && near(to,pass.to))end+=dt
  }
  if (Math.max(start,end)>=.7-1e-6)
    return {kind:'touch',fact:`${start>end?'출발':'도착'} 쪽 선수 2.35m 안에서 공이 느렸던 시간 ${Math.max(start,end).toFixed(1)}초`,
      line:start>end ? '공을 몰다가 내준 것 같아요. 발을 떠난 순간을 다시 볼까요?' :
      '공이 발밑에 오래 머물렀어요. 받은 뒤 몰고 간 구간도 섞였을 수 있어요.'}
}

function screenDeliveries(record, list) {
  const reviewed = new Set(list.filter(e=>e.reviewed || e.source==='manual').map(e=>e.id))
  const cache = new Map()
  return pass => {
    if (pass.review==='keep' || reviewed.has(pass.id))return
    if (!cache.has(pass.id))cache.set(pass.id,deliveryConcern(record,pass))
    return cache.get(pass.id)
  }
}

function offBall(c,trend,direction) {
  const {kind,tracks,axis,shift,width,length}=trend
  c.phase=trend.title
  c.key='shape/'+trend.title
  c.state='소유 미확인'
  c.priority=0
  c.start=trend.start
  c.facts.push(trend.detail)
  let paths=tracks
  if(kind==='shift') {
    paths=tracks.filter(q=>q.delta[axis]*Math.sign(shift)>=1.5)
    c.group={kind,axis,sign:Math.sign(shift),ids:paths.map(p=>p.id)}
    c.guide=c.approximate ?
      '카메라가 돌아가면 두 팀이 함께 움직인 것처럼 보일 수 있어요. 터치라인과 나란히 비교해 보세요.' :
      '공을 가진 쪽이 불분명할 때도 선수들이 한자리에 모이거나 벌어지는 모습은 볼 수 있어요.'
  } else {
    const dim=kind==='width'?1:0
    const order=tracks.slice().sort((a,b)=>a.xy[dim]-b.xy[dim])
    const edges=[order[0],order.at(-1)]
    c.board.pins=edges.map(q=>({id:q.id,title:'대형 끝'}))
    c.group={kind,axis:dim,sign:Math.sign(dim?width:length),ids:edges.map(p=>p.id)}
    if(kind==='width') {
      c.guide=guide.width
      c.next=width>0 ? '양쪽 끝에 있는 두 선수를 보세요. 둘 사이가 더 벌어질까요?' :
        '선수들이 안쪽으로 모여요. 양쪽 끝에 있던 둘이 다시 벌릴까요?'
    } else if(length>0) {
      c.caution='앞뒤 간격이 벌어지네요. 그 사이에 상대가 자리를 잡으면 막기 까다로워요.'
      c.next='뒤에 선 선수가 같이 올라갈지, 앞에 선 선수가 내려올지 보세요.'
    } else {
      c.guide=guide.compact
      c.good='앞뒤 간격을 좁혔네요. 수비할 땐 이 사이로 상대가 들어오기 어렵겠어요.'
      c.next='앞뒤로 모였네요. 앞선과 뒷선이 이 간격을 유지할까요?'
    }
  }
  c.board.moves=paths.filter(q=>distance(q.first,q.xy)>=.8).map(q=>q.points.map(p=>p.xy))
  if(kind==='shift')groupShift(c,trend,paths,direction)
}

// Two perspectives on the same observed play. A missing marker isn't evidence
// that a lane is open, and the absence of a ball never establishes possession.
function matchup(m,c) {
  if (c.wait || c.inconclusive || !m.last || !seenTwice(m)) return
  const rival=side=>side==='A'?'H':'A'
  if(m.wall && validSide(m.wall.team)) {
    return [
      {side:m.wall.team,title:'프리킥 준비',why:'공이 멈춰 있어요. 바로 찰지 동료에게 내줄지 보세요.'},
      {side:rival(m.wall.team),title:'수비벽',why:`공 앞에 ${m.wall.wall.members.length}명이 나란히 서 있어요.`}
    ]
  }
  const {owner}=m.shape,b=m.last.frame.b
  if(!owner || !validSide(owner.side) || owner.keeper || b.length<6 || ['flow','air'].includes(b[3]) ||
    !c.board?.ball || m.last.t-c.at>1.2) return
  const attack=owner.side,defence=rival(attack)
  let attackers=0,defenders=0,support=0,press=0,gap=Infinity
  for(const p of m.last.people.values()){
    if(p.keeper || p.id===owner.id)continue
    const d=distance(p.xy,owner.xy)
    if(p.side===attack) {
      attackers++
      if(d<=16)support++
    }
    if(p.side===defence){
      defenders++
      if(d<=6)press++
      gap=Math.min(d,gap)
    }
  }
  if(attackers<2 || defenders<3 || attackers>9 || defenders>10 || gap>9)return
  if(gap<=2.5 && !closeAt(c,m,m.last.t,owner.id))return
  const flank=owner.xy[1]<17 || owner.xy[1]>51
  let title=flank?'측면 전개':'중앙 전개'
  let why=`공을 잡은 선수 주변 16m 안에 보이는 동료 ${support}명`
  if (support>=2) title='짧은 패스 지원'
  if (c.side===attack && c.passIds?.length) {
    title=c.phase
    why=m.card?.kind==='oneTwo'?'처음 패스한 선수가 움직인 뒤 다시 받았어요.':why
  } else if (c.side===attack && c.state==='측면 침투') {
    title=c.phase
    why=c.phase.includes('오버')?'공을 가진 동료 바깥쪽으로 뛰어 들어왔어요.':'동료와 터치라인 사이를 비우고 안으로 뛰었어요.'
  }
  const measured=m.r.projection?.method==='coordinates'
  const both=press>=2 && (measured || pressurePair(m))
  const marking=c.side===defence && c.phase.includes('동반 압박')?'동반 압박':
    both?(measured?'근접 수비 '+press+'명':'수비 둘 이상'):
    gap<=2.5?'밀착 견제':press?(measured?'1차 견제':'주변 견제'):'수비 간격'
  const whyDefend=both?(measured?`공을 가진 선수의 6m 안에 수비 ${press}명이 보여요.` :
    '공을 가진 선수 가까이에 수비 두 명이 함께 보여요. 한 명이 나가면 누가 뒤를 막을까요?') :
    c.approximate ? (gap<=2.5?'공을 받은 선수 바로 옆에 수비가 보여요.':
    press?'공 근처에 수비가 보여요. 뒤를 받치는 동료는 어디 있죠?':
    '가까운 수비와도 간격이 있어요. 공을 받자마자 나오는지 보세요.') :
    `공을 가진 선수와 가장 가까운 수비의 간격 ${metres(gap)}`
  return [{side:attack,title,why},{side:defence,title:marking,why:whyDefend}]
}

const responseTo={
  counter:'첫 패스 뒤에 또 한 명이 뛰어나가면 위험하죠. 공보다 먼저 중앙 길을 막을 수 있을까요?',
  high:'앞에서부터 붙네요. 첫 선수를 끌어낸 뒤 그 뒤에서 공 받을 동료를 보세요.',
  counterpress:'공을 뺏자마자 상대가 달려들어요. 가까운 동료가 먼저 공을 빼 줄 수 있을까요?',
  low:'상대가 골문 가까이 모였어요. 한쪽으로 끌어낸 뒤 반대편을 쓰는지 보세요.',
  mid:'상대가 중원에 모였어요. 수비 두 줄 사이로 누가 들어가나요?',
  catenaccio:'한 명이 따라붙어도 뒤에 또 남아 있네요. 반대로 뛰어서 시선을 끌 수 있을까요?'
}

function tacticReading({id,title,description,criteria}){
  if(id==='direct') return {
    id,title:'긴 전진 패스 1회',scope:'pass',criteria,
    description:'이번 패스는 길이가 25m 이상이고 골문 쪽으로 20m 이상 전진했어요. 팀이 이런 전개를 자주 쓰는지는 더 지켜봐야 해요.'
  }
  return {id,title,description,criteria,takeaway:criteria.find(q=>q.pass===false && q.ifMissed)?.ifMissed}
}

// Evaluate the opponent on the same clock and using their own direction.
// A low or middle block need not have anyone within tackling distance.
function opposingPlay(c,m,all,reader,loss){
  const owner=m.shape?.owner
  if(c.wait || c.inconclusive || m.wall || !owner || owner.keeper || !validSide(owner.side) ||
     !c.board?.ball || !seenTwice(m) || c.t-m.last.t>.32 || m.samples.length<3)return
  const attacking=owner.side===m.team
  if(attacking && m.shape.opponents.length<4)return
  if(!attacking && !loss?.breach)return
  const side=m.team==='H'?'A':'H'
  const other=observedMoment(m.r,m.ed,m.t,side,all,reader)
  if(other.reason || other.wall || other.shape.out.length>10 || other.last?.t!==m.last.t)return
  const direction=directionFor(c.direction,side)
  const {ranked}=tacticalComparison(other,all,{direction,includeFormation:false})
  const idea=ranked.find(q=>Object.hasOwn(responseTo,q.id) && (attacking?q.id!=='counter':q.id==='counter'))
  if(!idea)return
  const approach=idea.id==='mid' && m.shape.wide
    ? '중원에 있던 상대가 바깥까지 따라올까요? 안으로 다시 줄 길이 생기는지 보세요.'
    :responseTo[idea.id]
  c.opposing={...tacticReading(idea),approach,side}
  const row={side,title:idea.title,why:idea.summary}
  // Preserve the player's immediate matchup as extra context on the desk.
  const near=c.duel?.find(d=>d.side===side)
  if(near)row.why+=' · '+near.why
  const ours=c.duel?.find(d=>d.side===c.side) || {
    side:c.side,title:attacking?c.tactics?.[0]?.title||c.phase:'전진 허용',
    why:c.tactics?.[0]?.criteria[0]?.fact||c.facts[0]||c.next||c.good||c.caution
  }
  c.duel=attacking?[ours,row]:[row,ours]
  if(!c.next || c.priority<2 && !c.watchFor && !c.plan && !c.observation)c.next=approach
}

// Do not let a downstream analysis restore a direction withheld here.
const directionFor=(evidence,side)=>evidence ? evidence.home*(side==='H'?1:-1) : null
function attackDirection(m,estimate) {
  if(m.reason || !m.last)return
  const frame=m.last.frame
  const ed=m.ed.directions?.some(d=>d.at>frame.t)
    ? {...m.ed,directions:m.ed.directions.filter(d=>d.at<=frame.t)}:m.ed
  const h=savedDirection(ed,'H',frame),a=savedDirection(ed,'A',frame)
  if(h && a && h===a)return
  let home=h || -a
  let source='직접 지정',basis='이 시각에 적용되는 공격 방향을 사용했어요.'
  if(!home){
    const vote=estimate(frame,ed)
    home=observedDirection(m.samples,'H')
    if(home && vote && home!==vote.home)return
    if(home){
      source='골키퍼 추정'
      basis='같은 골키퍼가 골문 쪽에 여러 차례 보였어요.'
    } else {
      if(!vote)return
      home=vote.home
      source='대형 추정'
      basis=`최근 필드 선수 배치를 비교한 4초 구간 ${vote.total}개 중 ${vote.agree}개가 같은 방향을 가리켜요.`
    }
  }
  const team=side=>teamName(m.r,side)
  const target=side=>directionFor({home},side)>0?'오른쪽':'왼쪽'
  const detail=`전술판 공격 방향 · ${team('H')} ${target('H')} · ${team('A')} ${target('A')} · ${source}. ${basis}`
  return {home,source,detail}
}

// A fixed defensive focus doesn't normally include the opponent's card.
// Keep a validated receipt available to an outstanding channel question.
function defensiveReceipt(c,m,cards,cache) {
  const receiver=m.shape?.owner
  if(!m.shape?.defense || !receiver || !c.board || c.wait || c.inconclusive || m.wall || c.priority>=2)return
  const recent=cards.findLast(z=>z.team===receiver.side && z.scene===c.scene && !z.wall && !z.movement)
  const pass=recent?.flows.findLast(z=>z.pass)
  if(!pass || pass.to!==receiver.id || m.t<pass.known || m.t-pass.known>.45)return
  const attack=observedMoment(m.r,m.ed,m.t,receiver.side,cards,cache.reader)
  if(attack.reason || attack.wall || !attack.shape.attack || attack.last.t!==m.last.t)return
  const route=gameLens(attack,cards,directionFor(c.direction,receiver.side)).legs.find(q=>q.id===pass.id)
  if(!route?.supported || route.known>m.t || cache.concern(route))return
  const since=possessionStart(m.samples,pass)
  const responses=channelAnswers(pass,m,since,{defending:true})
  if(responses.length)c.answers=[...(c.answers||[]),...responses]
}

function describe(m, cards, base, run, loss, concern) {
  const { shape, wall, card, trend, phase, reason, last, comparison, plan } = m
  if (reason) return { ...base, wait: reason, soft: reason==='경기장 기준점 부족' || reason==='선수 위치 미확인' }
  const c = {
    ...base, scene: last.frame.scene, board: soccerBoard(m), at: last.t,
    start: Math.max(last.t - 2, m.samples[0].t), phase: phase.title,
    state: phase.label, facts: [], tags: [], source: '위치 추정', priority: 1
  }
  const own = shape.out.length
  const direction = directionFor(c.direction, m.team)
  if (own > 10 || shape.opponents.length > 11)
    return { ...base, wait: '팀 구분 확인 중', soft:true }
  if (wall) {
    c.key = 'wall'
    // liveWall may hold the setup just after the kick. Mark only the
    // group still present near the measured wall, never the old ball.
    const setup = wall.wall
    const group = setup.members.map(id => c.board.players.find(p => p.id===id))
    if (setup.at<=last.t && setup.scene===last.frame.scene && group.length>=3 &&
        group.every((p,i)=>p && validSide(p.side) && p.side!==wall.team &&
          distance(p.xy,setup.points[i])<=2.5)) {
      c.board.wall = group.map(p=>p.xy)
    }
    c.priority = 2
    c.start = wall.start
    c.facts.push(phase.detail)
    c.next = wall.team === m.team
      ? '수비벽이 섰어요. 직접 넘길까요, 옆으로 살짝 빼 줄까요?'
      : '벽 옆을 보세요. 키퍼가 볼 수 없는 쪽을 누가 막고 있죠?'
  } else {
    const verified=seenTwice(m)
    const touch=verified && readTouch(m)
    const control=touch?.open
    if(touch?.contest && !card && !loss && !run && readableTeam(c,m))return contestCue(c,touch,m)
    if(!card && !loss && !run && shape.owner && control && !readableTeam(c,m))return pendingTeam(c)
    const transition=loss && afterLoss(c, loss, m)
    const channel=!transition && control && !card && !plan && !run &&
      showChannel(c,m,directionFor(c.direction,shape.owner?.side))
    if (!transition && !channel && control && shape.attack) inPossession(c, m, direction, run)
    if (!transition && !channel && control && shape.defense) defending(c, m)
    if (transition || channel) {
      // Keep the live movement ahead of a generic possession reading.
    } else if (run && run.scene === c.scene && run.start >= m.samples[0].t && !shape.defense &&
        !(card && card.known > run.known)) {
      if (onTheRun(c, run, m)) return c
    } else if (card && !shape.defense) {
      const passes = card.flows.filter(f=>f.pass)
      let route
      if (passes.length && !card.movement && !card.wall) {
        const insight = gameLens(m, cards, direction)
        const legs = passes.map(pass=>insight.legs.find(q=>q.id===pass.id))
        if (legs.some(leg=>!leg?.supported || leg.known>m.t)) {
          // A stored event is a candidate. Require every link, including
          // the outward leg of a return, before praising a combination.
          return { ...base, wait:'패스 확인 중 · 중간 관측 부족', soft:true, unlinked:!card.shot,
            board:{...c.board,passes:[],pins:[],option:null} }
        }
        const uncertain=legs.map(concern).find(Boolean)
        if (uncertain) return {
          ...base, scene:c.scene, board:{...c.board,passes:[],pins:[],option:null},
          key:'exchange/'+uncertain.kind, at:card.known, start:card.start, priority:0,
          inconclusive:true, source:'판단 보류', phase:'공 이동 확인', next:uncertain.line,
          facts:[uncertain.fact,'공의 이동은 관측됐지만 이 구간은 최근 패스 흐름에서 뺐어요.']
        }
        route = legs.at(-1)
        const seen=legs.reduce((n,q)=>n+q.observed,0)
        const total=legs.reduce((n,q)=>n+q.samples,0)
        c.facts.push(`패스 ${legs.length}개 구간 · 공 관측 ${seen}/${total}장`)
      }
      play(c, card, m)
      passingStory(c, m, route)
      c.source = '동작 추정'
    } else if (!control) {
      return verified ? pendingMotion(c) : uncertainTouch(c)
    } else if (!shape.owner) {
      c.key = 'loose'
      c.priority = 0
      if (trend?.title) {
        offBall(c,trend,direction)
      } else {
        c.wait = phase.title
        c.soft = true
      }
    }
  }
  if (c.wait) return c
  if (!c.guide && Object.hasOwn(guide, c.key)) c.guide = guide[c.key]
  const styles = tacticalComparison(m, cards, { includeFormation: false, direction }).ranked
    .filter(s=>s.id!=='direct'||c.passIds?.length)
  if (styles.length) {
    c.facts.push(styles[0].summary)
    c.tactics=styles.slice(0,3).map(tacticReading)
    c.tags=c.tactics.map(s=>s.title).filter(s=>s!==c.phase).slice(0,2)
    const caveat=c.tactics.find(q=>q.takeaway)
    if(caveat && !c.caution && !plan && !c.key?.startsWith('loss/')) {
      if(c.good)c.prefer||='good'
      else if(c.watchFor?.tone==='next')c.prefer||='next'
      c.caution=caveat.takeaway
    }
  }
  if (plan && ['met', 'adjust', 'partial'].includes(comparison.status)) {
    const missed = comparison.checks.find(a => a.pass === false)
    const met = comparison.checks.find(a => a.pass === true)
    c.plan = '내 계획 · ' + comparison.title
    if (missed) {
      c.caution = `계획한 ‘${missed.label}’에 아직 못 미쳐요. ${m.advice.title}부터 볼까요?`
      c.facts.push(missed.label + ' · ' + missed.fact)
    }
    if (met) {
      c.good ||= '계획에 넣은 ‘' + met.label + '’ 조건을 지켰어요.'
      c.facts.push(met.label + ' · ' + met.fact)
    }
  }
  c.facts.push(`화면에 잡힌 선수 ${shape.own.length}명 · 상대 ${shape.opponents.length}명`)
  if(c.watchFor && c[c.watchFor.tone]!==c.watchFor.line)delete c.watchFor
  if(c.board.pins.length)c.facts.push('T는 영상에서 붙인 추적 번호예요. 등번호는 #으로 표시해요.')
  return c
}

function scoreMoment(base, record, ed, frame, cache, focus) {
  const { goal, trace, scoreInfo } = cache
  if (
    !goal ||
    !validSide(goal.side) ||
    !frame ||
    base.t < known(goal) ||
    base.t - known(goal) >= 3.8 ||
    frame.state !== 'play' ||
    base.t - frame.t > 1.3 / record.fps ||
    skipped(ed, base.t)
  )
    return
  const first = scoreFrame(record, known(goal), base.t)
  if (first < 0) return
  for (let i = first; i < record.frames.length && record.frames[i].t <= base.t; i++) {
    const f = record.frames[i]
    if (
      f.state !== 'play' ||
      f.scene !== frame.scene ||
      skipped(ed, f.t) ||
      (i > first && f.t - record.frames[i - 1].t > 1.55 / record.fps)
    )
      return
  }
  if (scoreInfo?.conflict)
    return {
      ...base,
      wait: '점수 재확인',
      good: '',
      situation: '중계 점수 ' + goal.score.join(' 대 '),
      waitDetail: '이전 점수와 맞지 않아 방금 슈팅을 득점으로 연결하지 않아요.'
    }
  const side = validSide(focus) ? focus : goal.side
  const opponent = side !== goal.side
  const club = teamName(record, goal.side)
  const score = base.score?.join(' 대 ')
  const change = scoreInfo?.change
  const credit = goal.player || club
  const source = goal.source === 'caption' ? '중계 자막' : '직접 기록'
  const facts = [[source, club, goal.player, goal.minute, score].filter(Boolean).join(' · ')]
  if (scoreInfo?.fact) facts.push(scoreInfo.fact)
  if (trace?.shot) facts.push('득점 전 슈팅 후보 · 자막 확인 ' + (known(goal) - trace.shot.t).toFixed(1) + '초 전')
  if (trace?.steps) facts.push(trace.steps.map((s) => s.label).join(' → '))
  let start = Math.max(record.settings.start, (trace?.steps[0]?.t ?? goal.t) - 0.7)
  const attack = cache.attack?.scene === frame.scene && cache.attack.period === frame.period ? cache.attack : null
  const replay = attack?.replay
  let leadIn
  if (replay && replay.scene === frame.scene && replay.period === frame.period) {
    const { at, start: begin, board, scene, period } = replay
    start = Math.min(start, begin)
    const setup = { sport: 'soccer', side: goal.side, sides: base.sides, scene, period }
    const approach = replay.approach && { ...setup, ...replay.approach }
    leadIn = {
      ...setup,
      t: at,
      at,
      start,
      board,
      approach,
      goalLine: replay.goalLine,
      mapLabel: '득점 자막 전 · 골문 앞 배치'
    }
    facts.push(replay.measure)
    facts.push('점수 반영 ' + (known(goal) - at).toFixed(1) + '초 전 · 골키퍼 위치와 선수 간격은 추정이에요.')
  }
  const shout =
    change === '한 골 추격'
      ? credit + ' 득점! 한 골 따라붙었어요.'
      : change === '앞서가는 골'
        ? credit + ' 득점! 이제 한 골 앞서요.'
        : credit + ' ' + (change || '득점') + '!'
  const conceded =
    change === '동점골' ? '동점골을 내줬어요. ' : change === '선제골' ? '먼저 한 골을 내줬어요. ' : ''
  const lead = attack ? '직전 장면에서 ' + attack.line : ''
  const good = opponent ? '' : [shout, lead].filter(Boolean).join(' ')
  const next = opponent
    ? (conceded || club + '에 골을 내줬어요. ') + (attack?.opposition || lead)
    : attack?.good || lead || shout
  const steps = [...(attack?.steps || []), '득점 확인']
  if (attack) {
    start = Math.min(start, attack.from)
    facts.push('득점 전 전개 · ' + steps.join(' → '))
    if (attack.measure) facts.push(attack.measure)
    facts.push('점수와 앞선 움직임을 시간순으로 보여 드려요. 슈팅 후보와 득점자가 같은 선수인지는 알 수 없어요.')
  }
  const playStory = {
    title: opponent ? '실점 전개' : attack ? '득점 전개' : '득점',
    steps,
    side,
    from: start,
    result: true,
    lead: opponent ? next : good,
    buildUp: attack?.line,
    good: opponent ? '' : attack?.good,
    caution: opponent ? lead : attack?.caution,
    neutral: attack?.neutral,
    opposition: opponent ? undefined : attack?.opposition
  }
  return {
    ...base,
    side,
    at: known(goal),
    start,
    scene: frame.scene,
    playStory,
    leadIn,
    guide: leadIn && replay.guide,
    phase: opponent ? '실점 장면' : '득점 장면',
    priority: 3,
    key: 'goal/' + goal.id,
    state: goal.minute || '점수 반영',
    source,
    facts,
    tags: goal.player && opponent ? [goal.player] : [],
    good,
    next
  }
}

// Compare like with like. A completed pass is a sample, not evidence of
// overall team success. Never bridge a missing receipt to describe a change.
function spaceAtReceipts(title,samples,matches) {
  const group=samples.filter((s,i)=>matches[i]).map(s=>s.receipt)
  const last=group.at(-1)
  const visible=group.filter(Boolean)
  const covered=visible.length
  if (!last || covered<3) return
  const room=visible.filter(v=>v.gap>=4).length
  const near=visible.filter(v=>v.gap<=2.5).length
  const previous=group.slice(-3,-1)
  const explanation=`해당 패스 ${group.length}개 중 ${covered}개에서 받을 때 가장 가까이 보인 수비와의 간격을 확인했어요. 4m 이상 ${room}회 · 2.5m 이내 ${near}회`
  const flank=title.endsWith(' 집중') ? title.slice(0,-3) : ''
  const where=flank ? flank+'에서 ' : ''
  let kind='mixed'
  let short=`이번엔 수비 ${metres(last.gap)}`
  let next
  if (last.gap<=2.5 && previous.every(v=>v?.gap>=4)) {
    kind='closed'
    next=`${where}앞선 두 번은 수비와 4m 이상 떨어져 받았는데, 이번엔 ${metres(last.gap)}예요. `+
      (flank?'반대편은 어떨까요?':'한 번에 돌려줄 곳이 보이나요?')
  } else if (last.gap>=4 && previous.every(v=>v?.gap<=2.5)) {
    kind='opened'
    next=`${where}앞선 두 번은 수비가 바로 옆에 있었죠. 이번엔 ${metres(last.gap)}나 떨어져 받았어요.`
  } else if (last.gap>=4 && room/covered>=.75) {
    kind='room'
    short=`수비 4m 이상 ${room}회`
  } else if (last.gap<=2.5 && near/covered>=.75) {
    kind='tight'
    short=`수비 2.5m 이내 ${near}회`
    next=`${where}받을 때마다 수비가 가까워요. `+(flank?'반대편도 한번 봐야겠어요.':'공을 받기 전에 옆 동료를 봐 둬야겠어요.')
    if (near!==covered || covered!==group.length) next=undefined
  }
  return {kind,room,near,covered,short,explanation,next}
}

// Describe the destinations of observed deliveries, never a coach's intent.
// Left and right are relative to the attacking team, not to a particular camera.
function pattern(rows,receipt) {
  const last = rows.at(-1)
  const n = rows.length
  if (n < 4) return
  const signed = last.direction && rows.every(p => p.direction === last.direction)
  const target = p => p.direction === 1 ? p.b[1] : 68 - p.b[1]
  const picks = (title, test, why, next) => {
    const count = rows.filter(test).length
    if (!test(last) || count / n < .75) return
    const matches=rows.map(test)
    const samples=rows.map((p,i)=>({at:p.known,start:p.start,from:p.source,to:p.target,
      receipt:matches[i]?receipt(p):undefined}))
    const space=spaceAtReceipts(title,samples,matches)
    return {
      title, caption: `최근 패스 ${n}개 중 ${count}개 · ${why}`, next:space?.next || next,
      at: last.known, start: rows[0].start, ids: rows.map(p=>p.id), matches,samples,space
    }
  }
  if (signed) {
    for (const side of ['왼쪽', '오른쪽']) {
      const edge = side === '왼쪽' ? y => y <= 68/3 : y => y >= 136/3
      const wide = picks(side+' 집중', p => edge(target(p)), '공격 방향 기준 '+side+' ⅓ 구역으로 연결',
        `${side}으로 계속 공이 가네요. 수비가 따라오면 반대편에 누가 남는지 보세요.`)
      if (wide) return wide
    }
    const direct = picks('전진 패스', p=>p.progress >= 8, '골문 쪽으로 8m 이상 전진',
      '공을 받을 때마다 앞으로 보내네요. 다음 선수가 등을 지고 받을지, 돌아서서 받을지 보세요.')
    if (direct) return direct
    const reset = picks('뒤로 돌리기', p=>p.progress <= -3, '자기 골문 쪽으로 3m 이상',
      '자꾸 뒤로 돌리네요. 상대가 나올 때 그 뒤에서 받을 선수가 필요해요.')
    if (reset) return reset
  }
  return picks('짧은 패스', p=>p.length <= 14, '14m 안에서 연결',
    '가까운 동료끼리 짧게 이어요. 수비가 몰리면 멀리 한 번에 보낼 길도 있을까요?')
}

// Two isolated receiving pictures tell us how much room was visible on
// either wing. They say nothing about the exact route between the two.
function flankTouch(c,m,p,since) {
  if (!p || p.id!==c.passIds?.at(-1) || !p.direction || c.approximate ||
      p.direction!==(c.side==='H'?1:-1)*c.direction?.home || p.known>c.t ||
      c.t-p.known>1.2 || c.priority>=3 || since>p.end) return
  const row=m.samples.findLast(r=>r.t<=p.end+.0001)
  const receipt=receiptSpace(row,p)
  if (!receipt || p.known-row.t>.4 || p.start>=row.t) return
  const owner=row.owner, marker=row.people.get(receipt.marker)
  const y=p.direction===1?owner.xy[1]:68-owner.xy[1]
  if(y>68/3 && y<136/3)return
  const board=soccerBoard({last:row,shape:row,samples:[row],r:m.r})
  if(!board.measured)return
  board.pins=[{id:owner.id,title:'받은 선수'}, {id:marker.id,title:'가까운 수비'}]
  board.lines=[[owner.xy,marker.xy]]
  return {id:p.id, name:y<=68/3?'왼쪽':'오른쪽', dir:p.direction, y, gap:receipt.gap,
    since, contact:p.start, known:p.known, board}
}

function patternReader(record, edits, team) {
  const ledger = matchLedger(record, edits, team)
  const observe = observationBuffer(record.fps)
  const fixed = ['tripod','coordinates'].includes(record.projection?.method)
  function receipt(p) {
    const index=frameIndex(record.frames,p.end)
    const f=record.frames[index]
    if (!f || !p.receipt || (!fixed && !f.calibrated)) return
    return receiptSpace(observe(f,edits,index),p)
  }
  let boundary = -Infinity, previous = -1, generation, key, recent = [], result, count
  let lost=-Infinity, lastOwner=-Infinity
  return function read(t, frame, cache, c, m) {
    if (generation !== cache) {
      generation = cache
      const passes = cache.passes.filter(e=>e.side===team)
      const next = passes.length < 4 ? '' : JSON.stringify(passes)
      if (key !== next) {
        key = next
        count = null
        if (!key) recent = []
        else {
          const sequences = cache.sequences ??= tacticSequences(cache.timeline, edits, t, {since:t-90})
          recent = ledger(t,sequences).filter(p=>p.supported && p.known<=t && !cache.concern(p)).slice(-5)
        }
      }
    }
    if (recent.length<4 || t - recent.at(-1).known > 15) return
    const frames=record.frames, end=frameIndex(frames,t)
    // Scan each newly observed frame at most once for a break. Rewinding
    // or changing the reviewed record replaces this reader altogether.
    if (previous<0 || end-previous>record.fps*92) {
      previous=Math.max(-1,frameIndex(frames,t-90)-1)
      lost=frames[previous+1].t
    }
    for (let i=previous+1;i<=end;i++) {
      const f=frames[i], prior=frames[i-1]
      if (f.state!=='play' || !f.map || (prior && (prior.state!=='play'||!prior.map ||
          prior.scene!==f.scene || prior.period!==f.period || f.t-prior.t>1.55/record.fps))) boundary=f.t
      const b=f.b
      if(!b || b.length!==6 || !(b[2]>=.1) || !(b[4]>=0 && b[4]<=105 && b[5]>=0 && b[5]<=68) ||
          ['air','manual','flow'].includes(b[3]) ||
          f.ballReviewed || f.kitDoubts?.length || (!fixed && !f.calibrated))lost=f.t
      if(f.owner!=null) {
        const owner=f.p.find(p=>p[0]===f.owner)
        if(!owner || sideOf(edits,owner[1],owner[0])!==team)lost=f.t
        lastOwner=f.t
      }else if(f.t-lastOwner>3)lost=f.t
    }
    previous=end
    for (const ranges of [edits.skip,record.settings.skip]) {
      for (const [a,b] of ranges || []) if (a<=t) boundary=Math.max(boundary,b)
    }
    const valid=recent.filter(p=>p.scene===frame.scene && p.start>=Math.max(t-90,boundary))
    const flank=flankTouch(c,m,valid.at(-1),Math.max(boundary,lost))
    if(flank)c.flank=flank
    if (count!==valid.length) {
      count=valid.length
      result=pattern(valid,receipt)
    }
    return result
  }
}

// Caches contain observations only up to the current playhead. Reset on edits,
// source changes and rewinds, even if the match report contains its final score.
// The broadcast can count down, pause or reset. Never extrapolate the
// caption or replay a clock copied across a cut or an excluded interval.
function broadcastClock(r,ed,f,t) {
  if (!f || !Number.isFinite(f.clockAt) || !/^\d{1,3}:[0-5]\d$/.test(f.clock) ||
      f.clockAt>f.t || f.t>t || t-f.clockAt>=4 || t-f.t>1.35/r.fps ||
      ed.skip.some(([a,b])=>a<=t && b>f.clockAt))return
  const first=frameIndex(r.frames,f.clockAt)
  if(r.frames[first]?.t!==f.clockAt)return
  for(let i=first;i<r.frames.length&&r.frames[i].t<=f.t;i++) {
    const row=r.frames[i]
    if(row.state!=='play'||row.scene!==f.scene||row.clock!==f.clock||row.period!==f.period||
       row.clockAt!==f.clockAt||(i>first&&row.t-r.frames[i-1].t>1.55/r.fps))return
  }
  return {clock:[f.period,f.clock].filter(Boolean).join(' '),clockAt:f.clockAt}
}

// Keep a sentence already on screen over a brief loss of the pitch.
// This cannot authorize an action or join two tracking segments.
function sameShot(record,ed,frame,t) {
  if(frame?.state!=='close' || frame.t>t || t-frame.t>1.3/record.fps)return false
  let next=t, max=3.8
  for(let i=frameIndex(record.frames,frame.t);i>=0;i--){
    const f=record.frames[i]
    if(f.scene!==frame.scene || (frame.period && f.period && frame.period!==f.period) ||
       next-f.t>1.55/record.fps || t-f.t>max || ed.skip.some(([a,b])=>a<=t && b>f.t))return false
    if(f.state==='play')return true
    if(f.state!=='close')return false
    if(f.sameBoard!==true)max=.26
    next=f.t
  }
  return false
}

// restingBall suppresses speech promptly. Yield the pitch only after a
// longer uninterrupted view with the ball clearly beyond the same line.
function outsideBreak({r,samples,last,t}) {
  if (t<last.t) return
  const point = last.frame.b.slice(4,6)
  const method = r.projection?.method
  const provided = method==='coordinates'
  const margin = provided ? .1 : 1.2
  for (let i=samples.length-1;i>=0;i--) {
    const f=samples[i].frame, b=f.b
    if (f.owner!=null || f.contact?.state==='touch' || f.broadcastWipe ||
        !samples[i].people.size || f.period!==last.frame.period || f.ballReviewed ||
        b?.length!==6 || !(b[2]>=.24) || !Number.isFinite(b[4]) || !Number.isFinite(b[5]) ||
        (provided ? b[3]!=='coordinates' : !['expert','zoom'].includes(b[3]) || method!=='tripod' && !f.calibrated) ||
        Math.min(b[4],105-b[4],b[5],68-b[5])>=-margin || distance(point,b.slice(4,6))>.45)return
    if (last.t-f.t>=1.8 && samples.length-i>=7)return 'outside'
  }
}

// A waiting commentary line can survive missing tracking. A mini replay
// needs a continuous, current field view as well as the confirmed break.
// After a goal require the ball to have settled at the centre spot.
function reviewWindow(record,ed,t,frame,goal) {
  if (frame?.state!=='play' || frame.scene==null || frame.t>t || t-frame.t>1.3/record.fps ||
      goal && t-known(goal)<4) return
  if (!(frame.clockAt<=frame.t && frame.t-frame.clockAt<=5))return
  if (!goal && frame.period!=='후반' && !(frame.period==='전반' && /^0+:00$/.test(frame.clock)))return
  const centre=goal || frame.period==='후반'
  let next=t, ball
  for(let i=frameIndex(record.frames,frame.t); i>=0; i--) {
    const f=record.frames[i]
    if(f.state!=='play' || f.broadcastWipe || !f.map || !f.p?.length || f.scene!==frame.scene || f.period!==frame.period ||
       next-f.t>1.55/record.fps || skipped(ed,f.t) || record.settings.skip?.some(([a,b])=>a<=f.t && f.t<b))return
    const b=f.b
    const measured=b?.length>=6 && b[2]>=.25 && !['flow','air'].includes(b[3]) &&
      Number.isFinite(b[4]) && Number.isFinite(b[5])
    if(centre && (!measured || Math.hypot(b[4]-52.5,b[5]-34)>3))return
    if(measured) {
      ball??=b.slice(4,6)
      if(distance(ball,b.slice(4,6))>1)return
    }
    if(frame.t-f.t>=.6)return goal ? 'goal/'+known(goal) : 'half'
    next=f.t
  }
}

// A stopped countdown may be followed by stoppage time. Keep the observed
// score and require fresh play, not an isolated detection on the touchline.
// Scan a delivered frame at most once until this playhead is rewound.
function playBreak(record,ed) {
  let start,index,active=[],resumed=false
  return (t,goal)=>{
    const at=goal?known(goal):record.endHint?.t
    if(!Number.isFinite(at)||t<at||skipped(ed,at))return false
    if(start!==at){
      start=at
      index=Math.max(0,scoreFrame(record,at,t))
      active=[]
      // A goal in a highlights package can be followed by a different
      // attack. Only monitor restarts for a running broadcast scoreboard.
      const origin=record.frames[index]
      resumed=!!goal && !(origin?.clock && origin.clockAt<=origin.t && Math.abs(at-origin.clockAt)<=.5)
    }
    while(!resumed && index<record.frames.length && record.frames[index].t<=t){
      const f=record.frames[index++]
      if(f.t<at)continue
      if(f.state!=='play' || skipped(ed,f.t)){
        active=[]
        continue
      }
      if(f.clockAt>at && f.clockAt<=f.t && (goal?
        goal.period && f.period && goal.period!==f.period :
        /^\d{1,3}:\d\d$/.test(f.clock) && !/^0+:00$/.test(f.clock))){
        resumed=true
        break
      }
      if(goal && !f.map && visibleRestart(record,ed,index-1,at)){
        resumed=true
        break
      }
      const b=f.b
      if(!f.map || b?.length<6 || !Number.isFinite(b?.[4]) || !Number.isFinite(b?.[5]) ||
        b[3]==='flow' || b[3]==='air' || b[2]<.25 ||
        ['H','A'].some(side=>f.p.filter(p=>p[1]===side).length<3))continue
      const last=active.at(-1)
      const spot=[b[4],b[5]]
      if(last&&(last.scene!==f.scene || f.t-last.t>.32 || distance(last.spot,spot)>1.8+39*(f.t-last.t)))active=[]
      active.push({spot,t:f.t,scene:f.scene,controlled:f.owner!=null})
      while(active.length && f.t-active[0].t>2.2)active.shift()
      if(goal && active.length>=3 && active.some((q,i)=>i<active.length-2 && f.t-q.t>=.19 &&
        distance(q.spot,[52.5,34])<=10 && distance(q.spot,spot)>=2.5))resumed=true
      if(f.t-active[0].t>=1.15 && active.length>=Math.max(5,.75*record.fps) &&
         active.filter(q=>q.controlled).length>=Math.max(3,.4*record.fps) && distance(active[0].spot,spot)>=5)
         resumed=true
    }
    return !resumed
  }
}

// When no team can be assigned to a flight, a moving ball can still
// supply the live call. Do not carry that call through a reset or replay.
function trajectoryCue(base, frame, cache, ed, t, screen, board) {
  const shot = cache.list.findLast((e) => ['pass', 'turnover', 'shot', 'goal', 'save'].includes(e.type))
  if (
    shot?.type !== 'shot' ||
    shot.source !== 'motion' ||
    shot.scene !== frame?.scene ||
    t - known(shot) > 2.2 ||
    (!screen && validSide(shot.side))
  )
    return
  const record = cache.timeline
  const index = frameIndex(record.frames, known(shot))
  if (index < 0 || [...ed.skip, ...(record.settings.skip || [])].some(([a, b]) => a <= t && b > shot.t)) return
  for (let i = index; i < record.frames.length && record.frames[i].t <= t; i++) {
    const f = record.frames[i]
    if (
      f.scene !== shot.scene ||
      f.state !== 'play' ||
      f.period !== frame.period ||
      (i > index && f.t - record.frames[i - 1].t > 1.55 / record.fps)
    )
      return
  }
  const key = (screen ? 'image-shot/' : 'ball-flight/') + shot.id
  if (!cache.attempts.has(key))
    cache.attempts.set(
      key,
      screen ? imageAttempt(record, ed, shot) : shotPlay(record, ed, shot, cache.list, null, soccerBoard)
    )
  const action = cache.attempts.get(key)
  if (!action?.neutral || action.period !== frame.period) return
  const club = validSide(shot.side) ? shot.side : undefined
  const lead = action.line
  const next = '골키퍼가 쳐낸다면 다음 공을 노릴 선수가 있는지도 보세요.'
  const title = '골문을 향한 공'
  return {
    ...base,
    side: club,
    at: known(shot),
    start: action.from,
    priority: 2,
    key,
    board,
    phase: title,
    state: action.steps.at(-1),
    source: action.screen ? '골대와 공의 움직임' : '공의 이동',
    facts: [action.measure || '골문 쪽으로 향한 공을 여러 장에서 확인했어요. 누가 찼는지는 알 수 없어요.'],
    next: lead,
    playStory: { ...action, title, attempt: true, side: club, lead, next }
  }
}

export function soccerReader() {
  let cache, compiled, previous = -Infinity, revision = 0
  // Polling replaces the array even for an unchanged snapshot. A corrected
  // scorer, side or score must retire the old banner immediately. A plain
  // append must not close the spectator's explanation or reset the dialogue.
  function revised(record){
    if(compiled.rows===record.events)return compiled.count>record.events.length
    const rows=new Map(record.events.map(e=>[e.id,e]))
    return compiled.rows.some(e=>{
      const newer=rows.get(e.id)
      return !newer || (newer!==e && JSON.stringify(e)!==JSON.stringify(newer))
    })
  }
  return function read(record, edits, clock, focus = '') {
    const t=observedTime(record,clock)
    const frame = record.frames[frameIndex(record.frames, t)]
    const visible = atPlayhead(edits, t)
    const observed = visible.patches.some(e=>known(e)>t) ? {...visible,patches:visible.patches.filter(e=>known(e)<=t)} : visible
    const fresh=!compiled || compiled.record !== record || compiled.edits !== edits || previous > t
    if(fresh || revised(record)){
      revision=fresh?0:revision+1
      compiled = { matchToken:{}, record, edits, H: {}, A: {}, field:fieldOrder(record), opening:openingWindow(record,edits), replays:replayWindow(record,edits), stopped:playBreak(record,edits), restart:playBreak(record,edits) }
      cache = null
    }
    const opening=compiled.opening(t)
    const replay=compiled.replays(t,opening.edits)
    const live=replay.edits
    if(live!==compiled.live){
      compiled.H={}
      compiled.A={}
      compiled.live=live
      cache=null
    }
    const ed=observed===edits ? live : (live===edits ? observed : {...observed,skip:live.skip})
    compiled.rows=record.events
    compiled.count=record.events.length
    previous = t
    if (!cache || cache.record !== record || cache.edits !== edits || cache.t > t ||
        cache.count !== record.events.length || cache.finish !== record.finish?.t || cache.until <= t || t - cache.t >= 3) {
      // The editor tolerates time rounding around a seek. The spectator
      // clock must wait for actual confirmation, including caption scores.
      // Grouping the next pass with the current one would erase the
      // first play even if the combined card was filtered out afterwards.
      const received = record.events.filter(e=>known(e)<=t && e.t<=t)
      const timeline = received.length===record.events.length ? record : {...record,events:received}
      const list = events(timeline, observed, { until: t }).filter(e=>known(e)<=t && e.t<=t)
      const result = scoreState(record, observed, list, t)
      const scored = list.findLast(e=>e.type==='goal' && e.t<=t && known(e)<=t && (e.source==='caption'||e.source==='manual'||e.reviewed))
      const scoreInfo=scoreChange(scored,list)
      if(scoreInfo?.revised!=null && compiled.rescored!==scoreInfo.revised){
        compiled.rescored=scoreInfo.revised
        revision++
      }
      const goal=scored && scoreInfo?.revised==null && t-known(scored)<3.8 ? scored : null
      const trace=goal && goalTrace(record,observed,list).find(g=>g.goal.id===goal.id)
      cache = {
        timeline, list, attempts:new Map(), graphic:lastGraphic(received,list), concern:screenDeliveries(record,list),
        passes: list.filter(e=>e.type==='pass' && e.t>=t-90 && !skipped(ed,e.t)),
        scored:scoreInfo?.revised ? null : scored, goal, trace, scoreInfo,
        attack:trace && goalPlay(timeline,observed,trace,list,soccerBoard),
        t, record, edits, count: record.events.length, finish:record.finish?.t, until: nextEvidence(record, edits, t - .0001),
        cards: [...tacticSequences(timeline, ed, t, { since: t - 8 }), ...movementReturns(timeline, ed, t, t - 8)]
          .filter(c=>c.known<=t)
          .sort((a, b) => a.known - b.known),
        winner:result.final ? result.winner : null,
        score: result.final || result.observed || result.score,
        reader: observationBuffer(record.fps)
      }
    }
    const colors = kitColors(record, ed, t)
    const sides = ['H', 'A'].map((id, i) => ({ id, name: teamName(record, id), color: colors[i] }))
    const point = frame?.state === 'play' && frame.b?.length >= 2 && record.info?.sampleWidth && record.info?.sampleHeight && frame.t <= t && t - frame.t < .32
      ? [frame.b[0] / record.info.sampleWidth,frame.b[1] / record.info.sampleHeight] : null
    const base = {t:clock, sport:'soccer', matchToken:compiled.matchToken, revision, sides, score:cache.score, point,scene:frame?.scene,period:frame?.period,...broadcastClock(record,observed,frame,t)}
    if(cache.scoreInfo?.revised!=null && t-cache.scoreInfo.revised<2.5 && frame?.state==='play' && !skipped(observed,t))
      return {...base,wait:'점수 자막 변경',situation:'바뀐 중계 점수 확인 중'}
    if(replay.waiting && !opening.waiting && ['play','close'].includes(frame?.state) && !skipped(observed,t))
      return {...base,point:null,clock:undefined,clockAt:undefined,wait:'리플레이 전환 추정',
        situation:'리플레이 가능 · 새 해설 대기',
        waitDetail:'경기 뒤 전환 효과가 보여요. 다음 전환까지 최대 10초 동안 새 작전 해설을 멈춥니다.'}
    const finish = finishAt(record,ed,t,cache.list)
    if (finish?.line) {
      const {side,at,source,label,line,id}=finish
      return {...base,side:validSide(focus)?focus:side,at,start:Math.max(record.settings.start,at-2),
        key:'finish/'+id,priority:3,phase:label,state:label,source,good:line,facts:[source+' · '+label],tags:[]}
    }
    const celebration = (finish?.kind==='goal' || finish?.kind==='review' && cache.scoreInfo?.conflict) &&
      scoreMoment(base,record,observed,frame,cache,focus)
    if (celebration) return celebration
    if(cache.winner)return {...base,wait:'경기 종료',situation:cache.winner}
    if(compiled.stopped(t) && frame?.state==='play' && !skipped(ed,t))
      return {...base,point:null,wait:'경기 재개 확인 중',situation:'후반 00:00 · 종료 미확정'}
    if(cache.scored?.source==='caption' && cache.scored.score && frame?.state==='play' && !skipped(ed,t) &&
       compiled.restart(t,cache.scored))
      return {...base,point:null,wait:'경기 재개 확인 중',situation:'득점 후 · 경기 재개 대기',
        reviewBreak:cache.scoreInfo?.change && !replay.waiting ? reviewWindow(record,ed,t,frame,cache.scored) : undefined}
    if(opening.waiting && !skipped(observed,t) &&
        (frame?.state==='play' || opening.reviewPeriod && sameShot(record,observed,frame,t)))
      return {...base,point:null,wait:opening.waiting,situation:opening.situation,
        ...(opening.reviewPeriod?{reviewPeriod:opening.reviewPeriod,reviewBreak:replay.waiting ? undefined : reviewWindow(record,ed,t,frame)}:{})}
    const last = cache.cards.findLast(a => validSide(a.team) && a.scene === frame?.scene && t - a.known <= 2.5)
    let side = validSide(focus) ? focus : last?.team ?? 'H'
    let moment = coachingMoment(record, ed, t, side, cache.cards, cache.reader)
    if(moment.reason==='경기장 기준점 부족'){
      const screen=screenPlay(record,ed,t,{...base,side},focus)
      const shot=trajectoryCue(base,frame,cache,ed,t,true,screen?.board)
      if(shot)return {...shot,mapLabel:screen?.mapLabel}
      if(screen)return withPlay(screen,null,focus)
    }
    const setPiece=cornerScene(moment,base,focus,()=>attackDirection(moment,compiled.field),soccerBoard)
    if(setPiece)return setPiece
    const rest=restingBall(moment)
    if(rest)return {...base,...rest,point:null,soft:true,obscured:true,
      reviewBreak:rest.idle==='outside' && !replay.waiting ? outsideBreak(moment) : undefined}
    if(!moment.reason && !moment.card?.shot && !moment.wall) {
      const shot=trajectoryCue(base,frame,cache,ed,t,false)
      if(shot)return {...shot,board:{...soccerBoard(moment),owner:undefined,pins:[],passes:[],option:null}}
    }
    if (!validSide(focus)) {
      const current = moment.wall?.team ?? moment.shape.owner?.side
      if (validSide(current) && current !== side) {
        side = current
        moment = coachingMoment(record, ed, t, side, cache.cards, cache.reader)
      }
    }
    const all = cache.cards
    function transition(forTeam) {
      if (!all.some(q=>q.scene===frame?.scene && q.flows.some(f=>!f.pass && f.team!==forTeam && f.known <= t && t-f.end<=8))) return
      const ledger = compiled[forTeam].ledger ??= transitionLedger(record,live,forTeam)
      return ledger(t,all).findLast(q=>q.scene===frame?.scene && q.known<=t && t-q.loss<=8)
    }
    let loss = moment.reason ? null : transition(side)
    if (!validSide(focus) && !moment.reason && !moment.wall && !moment.card?.shot) {
      const other = side==='H'?'A':'H'
      const q = transition(other)
      if (q && q.status !== 'held' && q.loss >= moment.samples[0].t &&
          (q.support || q.breach || q.regain) && t - q.last <= 2.2 && (!loss || q.loss > loss.loss)) {
        side = other
        loss = q
        moment = coachingMoment(record,ed,t,side,all,cache.reader)
      }
    }
    if (!validSide(focus) && !moment.reason && !loss && !moment.card && !moment.wall &&
        !moment.shape.owner && !moment.trend?.title && moment.shape.opponents.length>=4 &&
        moment.samples.length>=4) {
      const other=side==='H'?'A':'H'
      const alternate=coachingMoment(record,ed,t,other,all,cache.reader)
      if(alternate.trend?.title) {
        side=other
        moment=alternate
      }
    }
    const runner = compiled[side].runner ??= wingWindow(record,live,side)
    const run = moment.reason ? null : runner(t)
    const approximate=!['tripod','coordinates'].includes(record.projection?.method) &&
      moment.samples.some(row=>!row.frame.calibrated)
    const direction=attackDirection(moment,compiled.field)
    const c=describe(moment, all, {...base,side,approximate,direction},run,loss,cache.concern)
    if(c.closeContest)return c
    if(!c.wait && direction)c.facts.push(direction.detail)
    if(!c.wait && moment.shape.defense)defensiveReceipt(c,moment,all,cache)
    if (c.wait==='근접 화면' && sameShot(record,ed,frame,t)) {
      c.obscured=true
      c.soft=true
    }
    if(!c.wait)followCarrier(c,moment)
    else if(c.key==='loose')c.layout=visibleShape(c,moment)
    const duel=matchup(moment,c)
    if(duel && !c.channel)c.duel=duel
    opposingPlay(c,moment,all,cache.reader,loss)
    followBlock(c,moment)
    followBall(c,moment,soccerBoard)
    if(record.settings.colors || record.projection?.method==='coordinates' || ed.kitConfirmed===true || ed.swap===true)
      gameChoice(c,moment,cache.graphic)
    if (approximate && c.board) {
      const method=frame.fieldLines ? '경기장 선 보정' : '자동 투영'
      c.mapLabel = frame.overhead ? '원경 · 위치 추정' : method + (c.board.option ? ' · 점선은 후보' : ' · 위치 추정')
      if(c.proposal)c.proposal.mapLabel=method+' · 위치 추정'
      if(!c.wait) {
        c.facts.unshift(frame.overhead
          ? '경기장 선과 유니폼 색으로 위치를 추정했어요. 공을 구분하기 어려워 선수 간격과 움직임만 봅니다.'
          : '화면을 경기장에 자동으로 맞춘 위치라 거리 오차가 있을 수 있어요. 화면 밖 선수는 보이지 않아요.')
        if(!c.inconclusive)c.source='영상 추정'
      }
    }
    // A return pass may already have left the receiver's foot by the
    // time the previous sentence finishes. Keep the completed pattern
    // available for this card while the next ball is still in flight.
    const recentCard=!moment.shape.owner && c.passIds?.length && c.t-c.at<=1.2
    if (!c.wait && !c.inconclusive && (moment.shape.attack || recentCard) && !moment.wall) {
      const recent=compiled[side].pattern ??= patternReader(record,live,side)
      const flow=recent(t,frame,cache,c,moment)
      if (flow && flow.at<=c.at) {
        c.flow=flow
        c.facts.push(flow.title+' · '+flow.caption)
        if (moment.shape.attack && c.priority<2 && !c.watchFor && !c.plan && !c.observation?.tone) {
          c.next=flow.next
          if(c.flank && flow.title===c.flank.name+' 집중' && c.flank.id===flow.ids.at(-1) &&
              c.next.includes('반대편')) {
            c.watchFor={key:'flank/'+c.flank.id, flank:true, tone:'next', topic:'반대편 전개', line:c.next}
          }
        }
      }
    }
    const card=moment.card
    if(card?.shot && !c.wait && c.key===card.id+'/'+card.kind+'/'+card.known) {
      const id=card.eventIds.at(-1)
      if(!cache.attempts.has(id)) {
        const shot=cache.list.find(e=>e.id===id)
        cache.attempts.set(id,shotPlay(cache.timeline,ed,shot,cache.list,card,soccerBoard))
      }
      const action=cache.attempts.get(id)
      if(action) {
        const lead=action.line+' '+(action.steps.at(-1)==='확인한 슈팅'?'슈팅까지 나왔어요.':'슈팅으로 보이는 동작입니다.')
        c.playStory={title:'슈팅 전개',attempt:true,steps:action.steps,side,lead,from:action.from,
          good:action.good,caution:action.caution,opposition:action.opposition}
        c.good=lead
        c.next=action.good || c.next
        c.prefer='good'
        c.start=Math.min(c.start,action.from)
        c.facts.push('직전 전개 · '+action.steps.join(' → '))
      } else {
        const event = cache.list.find(e => e.id === id)
        if (event && !event.correctedBall && !event.transferIssue) {
          const reading = withPlay(c, moment, focus, picturePositions)
          if (reading.playStory) {
            reading.playStory.candidate = true
            reading.playStory.steps = [event.reviewed ? '확인한 슈팅' : '슈팅 후보']
          }
          return reading
        }
      }
    }
    return withPlay(c,moment,focus,picturePositions)
  }
}

// Re-read the scoring instant with its own evidence horizon. Do not let a
// later correction, a hidden event or an as-of report revive a retired goal.
export function goalReviews(record, edits, until = Infinity) {
  const rows = events(record, edits, { until }).filter((e) => e.t <= until && known(e) <= until)
  const review = soccerReader(),
    result = new Map()
  for (const goal of rows) {
    if (goal.type !== 'goal' || !validSide(goal.side)) continue
    const later = rows.find((e) => e.type === 'goal' && known(e) > known(goal))
    const scope = later ? rows.filter((e) => known(e) < known(later)) : rows
    if (scoreChange(goal, scope)?.revised != null) continue
    const c = review(record, edits, known(goal))
    const story = c?.playStory
    if (c?.key !== 'goal/' + goal.id || !story?.result || story.steps.length < 2) continue
    result.set(goal.id, story)
  }
  return result
}
