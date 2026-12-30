// A runner closing on the gap between two specific opponents. Do not infer
// the back line, offside, an available pass or the player's instructions.
import { separated } from './spacing.mjs'

const distance = (u,v) => Math.hypot(u[0]-v[0],u[1]-v[1])
const player = p => p && !p.keeper && (p.side==='H'||p.side==='A') &&
  p.xy[0]>=0 && p.xy[0]<=105 && p.xy[1]>=0 && p.xy[1]<=68

// Interpolate the segment at the runner's lateral position. For a diagonal
// pair the nearest of the two x coordinates can be several metres off.
function segment(a,b,p,sign) {
  const width=b[1]-a[1]
  if(width<4 || width>17 || Math.abs(a[0]-b[0])>5 || p[1]-a[1]<1.15 || b[1]-p[1]<1.15)return
  const x=a[0]+(b[0]-a[0])*(p[1]-a[1])/width
  return sign*(p[0]-x)
}

function clear(row,side,left,right,sign) {
  for(const p of row.people.values()){
    if(p.side===side || !player(p) || p.id===left.id || p.id===right.id)continue
    const delta=segment(left.xy,right.xy,p.xy,sign)
    if(delta!=null && Math.abs(delta)<=3.5)return false
  }
  return true
}

function trace(m,sign,runner,left,right) {
  const {last,samples,r}=m,owner=last.owner
  const video=r.projection?.method!=='coordinates'
  const tripod=r.projection?.method==='tripod'
  const group=[owner,runner,left,right]
  const recent=[]
  let prev,measured=0
  for(let i=samples.length-1;i>=0;i--) {
    const row=samples[i],f=row.frame,elapsed=last.t-row.t
    if(elapsed>1.5 || f.scene!==last.frame.scene || f.period!==last.frame.period ||
       !f.map || (video && !tripod && !f.calibrated && !f.fieldLines) ||
       f.ballReviewed || f.b[3]==='air' ||
       (row.owner && row.owner.id!==owner.id) || (f.owner!=null && f.owner!==owner.id))break
    const dt=prev?prev.t-row.t:0
    if(prev && (dt<=0 || dt>Math.min(.32,1.55/r.fps)))break
    if(!group.every(q=>{
      const p=row.people.get(q.id)
      return player(p) && p.side===q.side &&
        (!prev || distance(p.xy,prev.people.get(q.id).xy)<.65+12*dt) &&
        (!video || separated(row,q.id))
    }))break
    const p=row.people.get(runner.id),a=row.people.get(left.id),b=row.people.get(right.id)
    const depth=segment(a.xy,b.xy,p.xy,sign)
    if(depth==null || !clear(row,owner.side,a,b,sign))break
    const contact=row.owner && f.b.length===6 && f.b[2]>=.1 && !['flow','manual'].includes(f.b[3]) &&
      distance(row.owner.xy,f.b.slice(4))<=2.35
    if(!prev && !contact)return
    if(contact)measured++
    if(prev && elapsed<=.4 && depth>recent[0].depth+.45)return
    recent.push({t:row.t,xy:p.xy,depth})
    prev=row
    if(elapsed>=1.2-1e-6)break
  }
  if(recent.length<5 || measured<3)return
  const initial=recent.at(-1)
  const t=last.t-initial.t
  if(t<1-1e-6)return
  recent.reverse()
  const from=recent[0],to=recent.at(-1)
  const advance=(to.xy[0]-from.xy[0])*sign
  if(advance<4.5 || advance/t<4 || from.depth>-2.2 || to.depth-from.depth<3 ||
     distance(from.xy,to.xy)>11.5*t)return
  const mid=recent.find(q=>q.t>=initial.t+.42*t)
  if((to.xy[0]-mid.xy[0])*sign<1.5 || (mid.xy[0]-from.xy[0])*sign<1.2 ||
     to.depth-mid.depth<.7 || mid.depth-from.depth<.7)return
  return {
    start:initial.t,at:last.t,side:owner.side,direction:sign,owner:owner.id,runner:runner.id,
    defenders:[left.id,right.id],advance,from:from.depth,to:to.depth,
    path:recent.map(q=>q.xy)
  }
}

export function channelRun(m,sign) {
  const {owner,people}=m.last
  if(!player(owner) || Math.abs(sign)!==1 || m.samples.length<5 || m.last.t-m.samples[0].t<1-1e-6)return
  const ours=[],others=[]
  for(const p of people.values()){
    if(!player(p))continue
    if(p.side!==owner.side){ others.push(p);continue }
    const ahead=(p.xy[0]-owner.xy[0])*sign
    if(p.id!==owner.id && (p.xy[0]-52.5)*sign>=2 && ahead>=3 && ahead<=31 &&
      distance(owner.xy,p.xy)<=34)ours.push(p)
  }
  if(!ours.length || others.length<2)return
  let best
  for(const p of ours)for(const a of others) {
    if(a.xy[1]>p.xy[1]-1.15 || Math.abs(p.xy[0]-a.xy[0])>7.5)continue
    for(const b of others) {
      const d=segment(a.xy,b.xy,p.xy,sign)
      if(!(d>=-1.35 && d<=2.15))continue
      const run=trace(m,sign,p,a,b)
      if(run && (!best || run.advance>best.advance))best=run
    }
  }
  return best
}

export function showChannel(c,m,sign) {
  if(!c.board?.ball)return false
  const run=channelRun(m,sign)
  if(!run)return false
  const {owner,people}=m.last,runner=people.get(run.runner)
  const defenders=run.defenders.map(id=>people.get(id))
  const group=[runner,owner,...defenders]
  if(group.some(p=>c.board.players.find(q=>q.id===p.id)?.unstable!==false))return false
  c.channel=run
  c.phase='두 수비 사이로 침투'
  c.priority=2
  c.start=run.start
  c.key='channel/'+owner.id+'/'+runner.id
  c.guide='수비 두 명 사이를 향해 뛰면 한 명은 공을, 다른 한 명은 뛰는 선수를 살펴야 해요.'
  c.source='움직임 추정'
  c.board.option=null
  c.board.passes=[]
  c.board.lines=[defenders.map(p=>p.xy)]
  c.board.moves=[run.path]
  c.board.pins=group.map((p,i)=>({id:p.id,title:['침투','공 소유','수비','수비'][i]}))
  c.board.pins[1].kind='owner'
  const [a,b]=defenders
  c.facts.push(
    `${runner.label} · 공 없이 ${(run.at-run.start).toFixed(1)}초 동안 골문 쪽으로 약 ${run.advance.toFixed(1)}m 전진`,
    `${a.label}–${b.label} 사이 가상선 기준 · 약 ${Math.abs(run.from).toFixed(1)}m 뒤 → ${Math.abs(run.to).toFixed(1)}m ${run.to>0?'앞':'뒤'}`
  )
  c.duel=[
    {side:owner.side,title:'수비 사이 침투',why:c.facts.at(-2)},
    {side:a.side,title:'사이 공간 수비',why:`${a.label}–${b.label} 간격 약 ${distance(a.xy,b.xy).toFixed(1)}m`}
  ]
  const tone=owner.side===c.side?'good':'caution'
  c[tone]=tone==='good'?
    '공보다 한발 먼저 두 수비 사이로 파고드네요. 뛰는 동료에게 줄까요?':
    '두 수비 사이로 상대가 뛰어들어요. 둘 다 공만 보면 뒤를 내주겠어요.'
  c.prefer=tone
  c.next='뛰는 선수를 따라가는 쪽과 공을 막는 쪽이 어떻게 갈리는지 보세요.'
  const past=tone==='good'?'방금 공 없는 동료가 수비 두 명 사이로 파고들었어요.':
    '방금 두 수비 사이로 상대가 먼저 뛰어들었어요.'
  c.watchFor={key:c.key,replySide:owner.side,topic:'두 수비 사이',tone,line:c[tone],past,
    alternate:'channel/'+owner.id+'/other',recipient:runner.id}
  return true
}

// Some detectors place pass.start at the beginning of the kick. Extend
// only through uninterrupted measured ball control by that same player.
// Never infer this window from the receiver or a subsequent possession.
export function channelAnswers(last,m,since,{closing,space='',defending=false}={}) {
  if(since==null || last.from===last.to)return []
  let contact=last.start
  for(const q of m.samples){
    if(q.t<=last.start)continue
    const f=q.frame
    if(q.t>=last.end || q.t-last.start>.6+1e-6 || q.t-contact>Math.min(.32,1.55/m.r.fps) ||
      f.scene!==last.scene || q.owner?.id!==last.from || q.owner.side!==last.team ||
      f.owner!==last.from || f.b.length!==6 || f.b[2]<.1 || f.ballReviewed ||
      ['flow','manual','air'].includes(f.b[3]) || distance(q.owner.xy,f.b.slice(4))>1.25)break
    contact=q.t
  }
  const head='channel/'+last.from+'/'
  const delivery={owner:last.from,to:last.to,side:last.team,contact}
  const received=defending?'사이로 뛰어들던 상대가 받았어요. 따라붙는 수비가 있나요?':
    '방금 두 수비 사이로 뛰던 동료가 받았어요.'+(closing?' 받자마자 수비가 따라붙네요.':space)
  const lateral=Math.abs(last.a[1]-34),out=Math.abs(last.b[1]-34)
  const place=out-lateral>9?'바깥쪽':lateral-out>9?'안쪽':last.length<12?'가까운':''
  const elsewhere=defending?'공은 다른 상대가 받았어요. 수비가 다시 자리를 잡나요?':
    '침투는 나왔는데 공은 '+(place?place+' ':'')+'다른 동료가 받았네요.'
  const common={since,start:contact,delivery,fact:`이번 패스 · T${last.from} → T${last.to}`}
  return [
    {...common,key:head+last.to,tone:defending?'caution':'good',line:received},
    {...common,key:head+'other',tone:'next',result:true,line:elsewhere}
  ]
}
