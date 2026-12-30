import { separated } from './spacing.mjs'
import { visibleRestart } from './screen-play.mjs'

// A ball path can be easier to observe than a completed pass. Only offer
// this weaker follow-up if the viewer previously saw the exact carrier.
// The 8 s observation window has already been split on cuts, skips and gaps.
const onGround = (row) => {
  const b = row.frame.b
  return (
    b?.length === 6 &&
    !row.frame.ballReviewed &&
    !['flow', 'air', 'manual'].includes(b[3]) &&
    b[4] >= 0 &&
    b[4] <= 105 &&
    b[5] >= 0 &&
    b[5] <= 68
  )
}
const key = (row) => `ball/${row.owner.side}/${row.owner.id}/${row.t}`
const distance = (a, b) => Math.hypot(b[4] - a[4], b[5] - a[5])
const metres = (x) => x.toFixed(1) + 'm'

function measuredPath(samples, from, fixed, requireCarrier = true) {
  const first = samples[from],
    start = first.frame.b
  let travelled = 0,
    seen = 0,
    credible = 0,
    last,
    best
  const owner = requireCarrier && first.owner
  for (let i = from; i < samples.length; i++) {
    const row = samples[i],
      f = row.frame,
      elapsed = row.t - first.t
    if (
      elapsed > 2.8 ||
      (!fixed && !f.calibrated) ||
      f.ballReviewed ||
      (owner && f.owner != null && f.owner !== owner.id) ||
      (owner && row.people.get(owner.id)?.side && row.people.get(owner.id).side !== owner.side) ||
      ['air', 'manual'].includes(f.b[3])
    )
      break
    if (!onGround(row)) continue
    if (last) {
      const gap = row.t - last.t,
        step = distance(f.b, last.frame.b)
      if (gap > 0.31 || gap <= 0 || step > 40 * gap + 1.5) break
      travelled += step
    }
    last = row
    ++seen
    if (f.b[2] >= 0.24) ++credible
    const total = i - from + 1
    if (elapsed < 0.6 || seen < 5 || seen < 0.72 * total || credible * 2 <= seen) continue
    const delta = distance(start, f.b)
    if (delta < 10 || delta < travelled * 0.73 || (best && best.delta >= delta)) continue
    best = { end: i, delta, seen, total }
  }
  return best
}

function unpack(start, end, delta) {
  const y = start[5],
    z = end[5]
  const a = Math.abs(y - 34),
    b = Math.abs(z - 34)
  if (a >= 17 && b >= 17 && (y - 34) * (z - 34) < 0)
    return ['반대편으로 이동', '공이 한쪽 측면에서 반대편까지 갔어요. 그쪽에 누가 남아 있는지 보세요.']
  if (a - b >= 8 && b <= 14)
    return ['중앙으로 이동', '공이 안쪽으로 들어왔네요. 이제 양옆으로 내줄 길이 생기는지 보세요.']
  if (b - a >= 8 && b >= 16)
    return ['측면으로 이동', '공이 바깥쪽으로 빠졌네요. 가운데 수비도 측면까지 따라 나올까요?']
  if (a >= 17 && b >= 17 && Math.abs(y - z) <= 5)
    return ['측면을 따라 이동', '공이 측면을 따라 움직였네요. 안쪽에서 누가 받쳐 줄까요?']
  if (delta >= 19 && Math.abs(end[4] - start[4]) >= delta * 0.8)
    return ['세로로 이동', '공이 세로로 길게 움직였어요. 두 팀의 간격도 같이 볼까요?']
}

// Compare the closest visible opponent in each snapshot. They need not be
// the same person. A gap in ball tracking cannot establish a change of mark.
function closestAt(rows, side) {
  let last
  for (const row of rows) {
    if(!onGround(row) || row.frame.b[2]<.24 || row.owner?.side!==side)return
    const ball=row.frame.b
    let nearest,seen=0
    for(const p of row.people.values()) {
      if(p.side!==(side==='H'?'A':'H'))continue
      seen++
      const d=Math.hypot(p.xy[0]-ball[4],p.xy[1]-ball[5])
      if(!nearest || nearest.d>d)nearest={d,id:p.id}
    }
    if(seen<2 || !nearest || nearest.d>16 || !separated(row,nearest.id) ||
      (last && (last.id!==nearest.id || Math.abs(nearest.d-last.d)>2)))return
    last=nearest
  }
  return last
}

function secondLook(samples, from, found, snapshot) {
  const side=samples[from].owner.side
  const now=closestAt(samples.slice(found.end-2,found.end+1),side)
  if(!now || snapshot.players.find(p=>p.id===now.id)?.unstable)return
  const before=from>=2 && closestAt(samples.slice(from-2,from+1),side)
  const change=before && now.d-before.d
  const line=before && change>=4 && before.d<=6 && now.d>=8 ? '화면에 보인 상대와 간격이 꽤 벌어졌죠.' :
    before && change<=-4 && now.d<=4 ? '아까보다 상대와 거리가 훨씬 가까웠죠.' :
    now.d<=3.5 ? '상대도 공 가까이에 있었죠.' :
    now.d<=6 ? '상대도 몇 걸음 거리에 있었죠.' : ''
  if(!line && !before)return
  snapshot.pins.push({id:now.id,title:'공과 가까운 상대'})
  const amount=before?metres(before.d)+' → '+metres(now.d):metres(now.d)
  return {line,fact:`공에서 가장 가까운 상대까지 약 ${amount} · 각 장면에 보인 선수 기준이에요.`}
}

// Two measured points are weaker evidence than a path. When the intervening
// ball is lost, require a new cluster at the same player's feet and use just
// the coordinates. Never infer a receiver, touch, pass, or change of control.
function secondSighting(samples, from, fixed) {
  const first = samples[from], start = first.frame.b
  if (start[3] === 'coordinates' || start[2] < .24 || !fixed && !first.frame.calibrated) return
  let previous=first, longest=0, anchor, hits=0
  for(let i=from+1;i<samples.length;i++){
    const row=samples[i], f=row.frame, elapsed=row.t-first.t
    if(elapsed>3.16 || (!fixed && !f.calibrated) || f.ballReviewed || ['air','manual'].includes(f.b[3]))return
    const carrierSide=row.people.get(first.owner.id)?.side
    const anchorSide=anchor && row.people.get(anchor.owner.id)?.side
    if ((carrierSide && carrierSide!==first.owner.side) || (anchorSide && anchorSide!==anchor.owner.side))return
    if(!onGround(row) || f.b[2]<.24)continue
    const dt=row.t-previous.t, step=distance(previous.frame.b,f.b)
    if(dt<=0)return
    longest=Math.max(longest,dt)
    previous=row
    // An isolated proximity is not a reception. Reset it without treating
    // an airborne or unassigned projection as part of a ground trajectory.
    if(anchor && (dt>.24 || step>1+14*dt || row.t-anchor.t>.5 ||
       (row.owner && (row.owner.id!==anchor.owner.id || row.owner.side!==anchor.owner.side)))){
      if(hits>=2)return
      anchor=null
      hits=0
    }
    if(!row.owner || row.owner.id===first.owner.id)continue
    if(!anchor){
      if(elapsed>2.8 || step>dt*39+1.5)return
      if(elapsed<.48 || longest<.32 || distance(start,f.b)<7)continue
      anchor=row
    }
    if(++hits<3 || row.t-anchor.t<.15)continue
    const delta=distance(start,f.b)
    if(delta<7 || delta>elapsed*33+1)return
    const a=Math.abs(start[5]-34),b=Math.abs(f.b[5]-34)
    const line=a-b>=7 && b<=14?'공이 다시 보인 곳은 안쪽이었어요.':
      b-a>=7 && b>=17?'이번엔 공이 바깥쪽에서 보였어요.':
      b>=17?'공이 다시 잡힌 곳은 측면이었어요.':
      '공이 다시 보인 곳은 중앙 쪽이었어요.'
    return {end:i,hits,delta,line,longest}
  }
}

// A current path needs no team label. Unlike the delayed answer below, this
// describes only where the ball went, with no assumption about a receiver.
function pathReading(c, samples, fixed) {
  const last = samples.at(-1)
  if (!onGround(last) || last.owner || c.key !== 'loose' || !c.soft || c.unlinked) return
  for (let i = 0; i < samples.length - 3; i++) {
    const first = samples[i]
    if (last.t - first.t > 1.9 || !onGround(first)) continue
    const path = measuredPath(samples, i, fixed, false)
    if (!path || path.end !== samples.length - 1) continue
    const a = first.frame.b,
      b = last.frame.b
    const u = a[5] - 34,
      v = b[5] - 34
    const base = {
      shape: true,
      motion: true,
      ids: [],
      from: first.t,
      evidence: `공 이동 · 약 ${metres(path.delta)} · ${path.total}장 중 ${path.seen}장에서 확인`
    }
    if (u * v < 0 && Math.min(Math.abs(u), Math.abs(v)) >= 14)
      return {
        ...base,
        title: '반대편으로 전환',
        lead: '공이 한쪽 측면에서 반대편까지 넘어갔어요.',
        good: '수비가 건너오기 전에 바깥쪽으로 전진할 기회예요.',
        caution: '받을 선수가 혼자면 터치라인과 수비 사이에 갇힐 수 있어요.'
      }
    if (Math.abs(u) >= 14 && Math.abs(v) <= 9)
      return {
        ...base,
        title: '측면에서 중앙으로',
        lead: '측면에 있던 공이 가운데로 들어왔어요.',
        good: '가운데에서 받으면 양쪽 측면을 다 활용할 수 있어요.',
        caution: '중앙에서 끊기면 상대도 곧장 골문 쪽으로 나갈 수 있어요.'
      }
    if (Math.abs(u) <= 9 && Math.abs(v) >= 14)
      return {
        ...base,
        title: '중앙에서 측면으로',
        lead: '공이 중앙을 벗어나 측면으로 빠졌어요.',
        good: '수비가 바깥으로 따라가면 안쪽에 뛰어들 자리가 생겨요.',
        caution: '안쪽 지원이 늦으면 터치라인 쪽으로 몰릴 수 있어요.'
      }
    if (Math.abs(a[4] - b[4]) >= 14 && Math.abs(u - v) <= 6)
      return {
        ...base,
        title: Math.abs(v) >= 17 ? '측면을 따라 이동' : '길게 움직인 공',
        lead:
          Math.abs(v) >= 17
            ? '공이 터치라인을 따라 길게 이동했어요.'
            : '공이 경기장 길이 방향으로 한 번에 멀리 움직였어요.',
        good: '공이 먼저 도착하면 뒤늦게 따라오는 선수가 다음 공을 노릴 수 있어요.',
        caution: '뒤쪽 동료가 멀리 떨어져 있으면 첫 경합 뒤의 공을 놓치기 쉬워요.'
      }
  }
}

export function followBall(c, m, board) {
  const { samples, last, r } = m
  if (m.reason || m.wall || !last || !c.board || c.obscured) return
  const fixed = ['coordinates', 'tripod'].includes(r.projection?.method)
  if (!fixed && !last.frame.calibrated) return
  if (
    last.owner?.side === c.side &&
    c.board.owner === last.owner.id &&
    (c.observation || c.watchFor || c.reaction) &&
    onGround(last)
  )
    c.trailKey = key(last)
  // Give a confirmed pass or change of possession the first turn. A routine
  // camera pan, a field with no mapping and an editorial hold don't qualify.
  if (!c.wait || !c.soft || (!c.unlinked && (c.key !== 'loose' || m.card))) return
  const path = pathReading(c, samples, fixed)
  if (path) c.playStory = path
  for (let i = samples.length - 1; i >= 0; --i) {
    const first = samples[i],
      age = last.t - first.t
    if (age > 4.4) break
    if (age < 3.65 || !first.owner || !onGround(first)) continue
    const route = !c.unlinked && measuredPath(samples, i, fixed)
    const story = route && unpack(first.frame.b, samples[route.end].frame.b, route.delta)
    const found = !story && secondSighting(samples, i, fixed)
    if (!found && !story) continue
    const end = samples[(found || route).end]
    const [phase, line] = found ? ['다시 보인 공',found.line] : story
    const list = (c.reports ??= [])
    const snapshot = board({ last: end, shape: {}, samples: found?[end]:samples.slice(i, route.end + 1), r })
    if (found) snapshot.trail=[]
    const spacing=found && secondLook(samples,i,found,snapshot)
    list.push({
      key: key(first),
      topic: found?'공 위치 재확인':'공의 이동',
      tone: 'next',
      result: true,
      line:spacing?.line?line+' '+spacing.line:line,
      at: end.t,
      evidence: {
        sport: c.sport,
        t: end.t,
        at: end.t,
        start: first.t,
        side: first.owner.side,
        sides: c.sides,
        scene: c.scene,
        period: c.period,
        priority: 2,
        source: '공 위치 추정',
        state: '소유 미확인',
        key: key(first),
        phase,
        board: snapshot,
        delayed: true,
        ...(found ? {gapped:true, mapLabel:'두 번째 위치 · 중간 경로 제외'} : {}),
        facts: found ? [
          `공이 처음 위치와 약 ${metres(found.delta)} 떨어진 곳에서 ${found.hits}장 다시 잡혔어요.`,
          ...(spacing?[spacing.fact]:[]),
          `확실한 관측 사이가 최대 ${found.longest.toFixed(1)}초 벌어져 중간 경로, 패스 여부나 누가 받았는지는 판단하지 않아요.`
        ] : [
          `공 관측 ${route.seen}/${route.total}장 · ${(end.t - first.t).toFixed(1)}초간 두 지점의 간격은 약 ${metres(route.delta)}예요.`,
          '이 구간에서는 공의 이동만 확인했어요. 누가 받았는지, 패스가 성공했는지는 알 수 없어요.'
        ]
      }
    })
  }
}

// An opening wipe and a return wipe can be identical. Require evidence
// before the graphic. When the clip starts part-way through a replay,
// default to keeping the new play visible.
function priorPlay(r,edits,index) {
  const edge=r.frames[index].t
  let wide=0
  for(let i=index-1;i>=0;i--){
    const q=r.frames[i], next=r.frames[i+1]
    if(edge-q.t>24 || next.t-q.t>1.55/r.fps || ['gap','black','skip'].includes(q.state) ||
        q.broadcastWipe || [edits.skip,r.settings.skip].some(rs=>rs?.some(([a,b])=>a<=next.t&&b>q.t)))break
    if(edge-q.t<.4 || q.state!=='play' || q.p.length<6)continue
    let home=0,away=0,unknown=0,left=Infinity,right=-Infinity
    for(const p of q.p){
      if(p[2]!=='player' || p[6]-p[4]>=r.info.sampleHeight*.23 || q.kitDoubts?.includes(p[0]))continue
      if(p[1]==='H')home++
      else if(p[1]==='A')away++
      else if(p[1]==='?')unknown++
      const x=(p[3]+p[5])/2
      left=Math.min(left,x)
      right=Math.max(right,x)
    }
    // Team colours take a few seconds to settle on a new input. A wide
    // mapped shot with nine unassigned players still establishes context.
    const warming=q.map && unknown>=9 && right-left>=.25*r.info.sampleWidth
    if(((home>=2 && away>=2) || warming) && ++wide>=3)return true
  }
  return false
}

// Keep the recorded match intact. Only the spectator's motion reader
// gets an exclusion, so post-replay advice starts with fresh evidence.
export function replayWindow(record,edits) {
  const ranges=[]
  let cursor=0, start, base, live
  const close=t=>{
    if(t>start)ranges.push([start,t])
    start=undefined
    base=null
  }
  return (t,source)=>{
    if(record.projection?.method==='coordinates')return {edits:source}
    const frames=record.frames
    while(cursor<frames.length && frames[cursor].t<=t){
      const i=cursor++, f=frames[i]
      if(start!=null && f.t>=start+10)close(start+10)
      if(start==null && f.broadcastWipe!==true)continue
      const gap=f.state==='gap' || f.state==='skip' ||
        (i>0 && f.t-frames[i-1].t>1.55/record.fps) ||
        [edits.skip,record.settings.skip].some(rs=>rs?.some(([a,b])=>a<=f.t && b>(frames[i-1]?.t??f.t)))
      if(start!=null){
        if(gap || f.broadcastWipe===true)close(f.t)
      }else if(!gap && priorPlay(record,edits,i))start=f.t
    }
    if(start!=null && t>=start+10)close(start+10)
    if(base!==source){
      base=source
      live=ranges.length?{...source,skip:[...source.skip,...ranges]}:source
    }
    return {edits:live,waiting:start!=null}
  }
}

// Require a falling clock and two independent zeroes in the same shot.
// Repeated captions between OCR samples are not independent observations.
function firstPeriodStop() {
  let previous, falling=false, zero
  return (f,value)=>{
    if(f.period!=='전반' || !Number.isFinite(value)){
      previous=zero=undefined
      falling=false
      return false
    }
    if(previous && (previous.scene!==f.scene || f.t-previous.t>4.2 ||
        value>previous.value || previous.value-value>f.t-previous.t+1.5)){
      previous=zero=undefined
      falling=false
    }
    if(value>0){
      if(previous && previous.value>value)falling=true
      zero=undefined
    }else if(falling){
      zero??=f.t
      if(f.t-zero>=.5){
        falling=false
        previous=undefined
        return true
      }
    }
    previous={value,scene:f.scene,t:f.t}
    return false
  }
}

// Keep a reset separate from a kick. Even after a countdown reaches
// zero, continued play can establish added time without another clock.
export function openingWindow(record,edits){
  let state={edits}
  if(!record.settings.ocr || record.projection?.method==='coordinates')return ()=>state
  const skip=[...(edits.skip||[]),...(record.settings.skip||[])]
  let cursor=0, first, last, period, pending, seen=false, ready, ball=[]
  const stopped=firstPeriodStop()
  const hold=(f,anchor)=>{
    pending={start:pending?.start??f.t, anchor,clockAt:anchor!=null?f.t:undefined,
      second:period==='전반' && f.period==='후반'}
    ball=[]
    state={...state,waiting:anchor==null?'경기 시작 확인 중':'킥오프 확인 중',
      situation:anchor==null?'첫 플레이 확인 중':(f.period?f.period+' · ':'')+'킥오프 대기'}
  }
  const release=at=>{
    // Only the movement reader receives this break. A score confirmed
    // during the wait must remain visible after the clock begins to run.
    const origin=pending.start
    pending=null
    ball=[]
    state={edits:origin<at?{...state.edits,skip:[...state.edits.skip,[origin,at]]}:state.edits}
  }
  function inPlay(f){
    if(!f.map || !onGround({frame:f}) || f.b[2]<.24)return
    const p=ball.at(-1)
    if(p && (f.t-p.t>.32 || p.scene!==f.scene || distance(p.b,f.b)>1.5+40*(f.t-p.t)))ball=[]
    ball.push(f)
    while(ball.length&&f.t-ball[0].t>1.65)ball.shift()
    if(ball.length<4 || f.t-ball[0].t<.42 || distance(f.b,ball[0].b)<4.5)return
    if(['H','A'].some(side=>f.p.filter(p=>p[1]===side&&p[2]==='player').length<3))return
    const fromCentre=Math.hypot(ball[0].b[4]-52.5,ball[0].b[5]-34)<=3
    if(!fromCentre&&(f.t-ball[0].t<1.15||ball.filter(p=>p.owner!=null).length<3))return
    const path=ball.reduce((n,item,i)=>i?n+distance(item.b,ball[i-1].b):n,0)
    if(path*.7>distance(f.b,ball[0].b))return
    return ball[0].t
  }
  return t=>{
    const frames=record.frames
    while(cursor<frames.length&&frames[cursor].t<=t) {
      const f=frames[cursor++]
      first??=f.t
      const hidden=skip.some(([a,b])=>a<=f.t&&b>(last??f.t))
      const cut=hidden || f.t-last>1.55/record.fps || f.state!=='play'
      if(cut)stopped(f)
      if(cut || !f.map){ball=[];ready=undefined}
      last=f.t
      if(hidden || f.state!=='play')continue
      if(!seen && f.map) {
        ready??=f.t
        if(f.t-ready>=.48){
          if(!period && ready-first>=10)hold(f)
          seen=true
        }
      }
      if(f.clockAt===f.t && /^\d{1,3}:[0-5]\d$/.test(f.clock) && f.period){
        const [min,sec]=f.clock.split(':').map(Number)
        const value=60*min+sec
        const newHalf=period==='전반' && f.period==='후반'
        const zero=!period && f.period==='전반' && value===0
        const reset=pending?.anchor===0 && value>=300 && sec===0
        if(stopped(f,value) && !pending && period==='전반'){
          hold(f,0)
          pending.break=true
          state={...state,waiting:'전반 재개 확인 중',situation:'전반 00:00 · 추가 시간 확인 중'}
        }
        else if(sec===0 && (newHalf||zero||reset||pending && pending.anchor==null))hold(f,value)
        else if(newHalf && pending?.break)release(f.t)
        else if(pending && (pending.anchor==null || Math.abs(value-pending.anchor)>0 && 
          Math.abs(value-pending.anchor)<f.t-pending.clockAt+8))release(f.t)
        if(period!=='후반')period=f.period
      }
      if(!pending)continue
      const start=inPlay(f)
      if(start!=null)release(start)
      else if(pending.break && !f.map && visibleRestart(record,edits,cursor-1,pending.start))release(f.t)
      else if(pending.anchor==null && f.t-pending.start>=18 || f.t-(pending.clockAt??pending.start)>150)release(f.t)
    }
    if((pending?.break || pending?.second) && t-pending.start>=4)
      return {...state,reviewPeriod:'전반'}
    return state
  }
}

// A tracking provider can keep publishing its last coordinate while the ball
// is unavailable. In video, a stationary ball on the pitch can be in play.
// Only withhold ordinary tips. A wall or a confirmed scoring event has its
// own evidence, and neither condition below asserts a referee's decision.
export function restingBall(m) {
  // Drills deliberately hold the ball in place while teammates move.
  if (m.reason || m.wall || !m.last || m.r.exercise) return
  const method=m.r.projection?.method
  const {samples,last}=m
  const point=last.frame.b
  if(point?.length!==6 || !Number.isFinite(point[4]) || !Number.isFinite(point[5]))return
  const provided=method==='coordinates' && point[3]==='coordinates'
  const margin=b=>Math.min(b[4],105-b[4],b[5],68-b[5])
  const outside=margin(point)<(provided?-.1:-1.2)
  if(!outside && !provided)return
  // A keeper can leave the ball at their feet and back off before playing it.
  // Decide the longer wait from this ball location, not a moving person who
  // might enter and leave the box while the point is still being repeated.
  const byGoal=Math.min(point[4],105-point[4])<=16.5 && Math.abs(point[5]-34)<=20.16
  const seconds=outside ? .8 : byGoal ? 2 : 1.2
  for(let i=samples.length-1;i>=0;--i){
    const f=samples[i].frame,b=f.b
    if(!f.map || b?.length!==6 || f.ballReviewed || !Number.isFinite(b[4])||!Number.isFinite(b[5]) ||
      ['manual','air','flow'].includes(b[3]) || !(b[2]>=.24) ||
      (provided ? b[3]!=='coordinates' : method!=='tripod'&&!f.calibrated))return
    if(outside ? margin(b)>=0 || distance(point,b)>.45 : distance(point,b)>.0005)return
    if(last.t-f.t>=seconds-.00001 && samples.length-i>=4) {
      return outside ? {idle:'outside',wait:'공 위치 확인 중',situation:'라인 밖에 공이 멈춰 있어요'} :
        {idle:'still',wait:'공 이동 확인 중',situation:'공이 같은 위치에 머물러요'}
    }
  }
}
