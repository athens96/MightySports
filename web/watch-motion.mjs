// The renderer may remember a short occlusion. Never return these points to
// the tracker, the scorekeeper or a slide containing evidence for a decision.
const length = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
const valid = v => v?.length >= 2 && Number.isFinite(v[0]) && Number.isFinite(v[1])
const mix = (a,b,f) => a + (b-a)*f
export const mixXY = (a,b,f) => [mix(a[0],b[0],f), mix(a[1],b[1],f)]
const unit = t => Math.max(0,Math.min(1,t))
const smooth = t => t*t*(3-2*t)
const opacity = p => p.opacity ?? 1
const gapLimit = .34
export const memory = .66

function linked(a,b,elapsed,screen) {
  return a && b && elapsed > 0 && elapsed < gapLimit && a.side===b.side && a.label===b.label &&
    !a.estimated && !b.estimated && !a.unstable && !b.unstable && !a.corrected && !b.corrected &&
    valid(a.xy) && valid(b.xy) &&
    length(a.xy,b.xy) <= (screen ? .24+elapsed*6 : .55+elapsed*11)
}

// Only two independent observations can start a continuation. Slow down
// as the estimate ages. Size, identity and possession are never predicted.
function coast(track,t,screen) {
  const b=track.at(-1)
  if (!b) return null
  const age=t-b.time
  if (age<=1e-7) return b.p
  if (age>=gapLimit || track.length<2) return null
  let a=track.at(-2)
  if(b.time-a.time>.24 || b.index-a.index>2)return null
  for(let i=track.length-3;i>=0 && b.time-track[i].time<=.145;i--){
    a=track[i]
  }
  const dt=b.time-a.time
  const cap=screen ? 6 : 9.5
  const brake=screen ? .10 : .16
  const travel=brake*(1-Math.exp(-age/brake))
  const u=Math.min(travel/dt,cap*travel/Math.max(1e-6,length(a.p.xy,b.p.xy)))
  const xy=mixXY(b.p.xy,a.p.xy,-u)
  const box=boxAt(b.p,a.p,-u,true)
  return {...b.p,xy,box,estimated:true,opacity:1-smooth(unit(age/gapLimit))}
}

function boxAt(a,b,f,holdSize=false){
  const s=a.box, e=b.box
  if(!valid(s) || !valid(e))return holdSize?s:e
  const xy=mixXY(s,e,f)
  return [...xy, ...(holdSize ? s.slice(2) : e.slice(2).map((v,i)=>mix(s[i+2],v,f)))]
}

function overlap(p,visible,screen) {
  return visible.some(q=>p.id!==q.id && valid(q.xy) && length(p.xy,q.xy)<(screen ? .29 : .72))
}

// Frames are strictly ordered measurements from a single uninterrupted view.
// Returned values are for the current draw only. The interpolation parameter
// runs between the last two times, including when the last sighting was older.
export function playerMotion(rows,screen=false) {
  const end=rows.at(-1),start=rows.at(-2)
  if(!start || !end || !(end.time>start.time) || end.time-start.time>gapLimit)
    return () => end?.players ?? []
  const tracks=new Map()
  for(let i=0;i<rows.length-1;i++) {
    const {time,players}=rows[i]
    for(const p of players) {
      if(p.id==null)continue
      if(players.some(q=>q!==p && q.id===p.id)){
        tracks.delete(p.id)
        continue
      }
      const track=tracks.get(p.id) ?? []
      const last=track.at(-1)
      if(!linked(last?.p,p,time-last?.time,screen))track.length=0
      track.push({p,time,index:i})
      tracks.set(p.id,track)
    }
  }
  const present=new Set()
  const pairs=end.players.map(p=>{
    const track=tracks.get(p.id)
    present.add(p.id)
    if(!track || end.players.some(q=>q!==p && q.id===p.id))return [null,p]
    const last=track.at(-1)
    if(!linked(last.p,p,end.time-last.time,screen))return [null,p]
    const a=coast(track,start.time,screen)
    if(a?.estimated && overlap(a,start.players,screen))return [null,p]
    return [a,p]
  })
  const missing=[]
  for(const [id,track] of tracks){
    if(present.has(id))continue
    const a=coast(track,start.time,screen)
    if(!a || !track.at(-2) || a.unstable || a.corrected || !valid(a.xy))continue
    if(overlap(a,end.players,screen))continue
    missing.push(track)
  }
  return fraction=>{
    const f=unit(fraction)
    const visible=pairs.map(([a,b])=>{
      if (!a || f===1) return b
      const p={...b,xy:mixXY(a.xy,b.xy,f),box:boxAt(a,b,f)}
      if(a.estimated){
        p.estimated=true
        p.opacity=mix(opacity(a),1,f)
      }
      return p
    })
    const t=mix(start.time,end.time,f)
    for(const track of missing){
      const p=coast(track,t,screen)
      if(p && !overlap(p,visible,screen))visible.push({...p,estimated:true})
    }
    return visible
  }
}

// The ball crosses an entire racket face or a boot in one or two pictures.
// A modest fade can cover that interval. It cannot establish a trajectory,
// a touch, a subsequent owner or a new position for the ball finder.
export function ballMotion(rows,fraction,sport,screen=false,maxGap=.24) {
  const a=rows.at(-2), b=rows.at(-1)
  const p=a?.ball, q=b?.ball
  if(!a || !b || !(b.time>a.time) || b.time-a.time>maxGap)return q
  const expire={tennis:.09,baseball:.09,soccer:.16,basketball:.145}[sport]??.1
  const speed=screen ? 14 : {tennis:68,baseball:55,soccer:42,basketball:32}[sport]??36
  function follows(u,v) {
    if(!valid(u?.ball?.xy)||!valid(v?.ball?.xy) || v.time<=u.time)return false
    if(u.ball.corrected||v.ball.corrected||u.ball.plane!==v.ball.plane)return false
    return length(u.ball.xy,v.ball.xy)<(screen ? .16 : .8)+speed*(v.time-u.time)
  }
  const f=unit(fraction)
  if(p && q){
    if(f===1||!follows(a,b))return q
    return {...q,xy:mixXY(p.xy,q.xy,f),box:boxAt(p,q,f)}
  }
  if(q && f===1)return q
  const target=mix(a.time,b.time,f)
  let i=rows.length-2
  while(i>=0 && !rows[i].ball)i--
  const last=rows[i], first=rows[i-1]
  if(!follows(first,last)||last.time-first.time>.18||last.touch||last.ball.unstable)return q
  const age=target-last.time
  if(age>=expire)return q
  const u=age/(last.time-first.time)
  const dt=Math.min(.05,age)
  const k=Math.min(u,dt*speed/Math.max(1e-6,length(first.ball.xy,last.ball.xy)))
  const xy=mixXY(last.ball.xy,first.ball.xy,-k)
  const box=boxAt(last.ball,first.ball,-k,true)
  if(q){
    if(!follows(last,b)||b.time-last.time>expire+.055)return q
    return {...q,xy:mixXY(xy,q.xy,f),box:boxAt({box},q,f),estimated:true,opacity:mix(1-smooth(age/expire),1,f)}
  }
  return {...last.ball,xy,box,estimated:true,opacity:1-smooth(age/expire)}
}

// Apply the sport's roster limit to visual continuations only. Keep every
// current measurement, including unclassified players, in the original order.
export function visibleRoster(players,observed,limit){
  if(!limit || !players.some(p=>p.estimated))return players
  const present=new Set(observed.map(p=>p.id))
  const counts=new Map()
  for(const p of observed)counts.set(p.side,(counts.get(p.side)||0)+1)
  let total=observed.length
  const elected=new Set()
  const missing=players.filter(p=>p.estimated && !present.has(p.id))
    .sort((a,b)=>opacity(b)-opacity(a))
  for(const p of missing){
    if(total>=limit*2)break
    const count=counts.get(p.side)||0
    if(p.side!=='?' && count>=limit)continue
    elected.add(p)
    counts.set(p.side,count+1)
    total++
  }
  return players.filter(p=>!p.estimated || present.has(p.id) || elected.has(p))
}

// Detector lists are ranked by confidence on every frame. Preserve the
// paint order of overlapping jerseys even when their scores trade places.
export function courtOrder(players) {
  return [...players].sort(
    (a, b) => Number(!!b.outside) - Number(!!a.outside) || (a.id === b.id ? 0 : a.id < b.id ? -1 : 1)
  )
}

// Keep the virtual field on the continuous media timeline. Image annotations belong
// to the frame the decoder actually presented, especially during fast pans.
export function pictureClock(video) {
  let request,
    stamp,
    run = 0
  function stop() {
    run++
    if (request != null) video.cancelVideoFrameCallback?.(request)
    request = stamp = null
  }
  function start() {
    stop()
    if (typeof video.requestVideoFrameCallback !== 'function') return
    const key = run
    function picture(_, metadata) {
      if (run !== key) return
      stamp = metadata.mediaTime
      request = video.requestVideoFrameCallback(picture)
    }
    request = video.requestVideoFrameCallback(picture)
  }
  function at(time) {
    if (
      video.seeking ||
      video.readyState < 2 ||
      stamp < 0 ||
      Math.abs(time - stamp) > 0.085 ||
      !Number.isFinite(stamp)
    )
      return time
    return stamp
  }
  function aligned(time) {
    return !video.seeking && video.readyState >= 2 && Math.abs(video.currentTime - time) <= 0.09
  }
  return { start, at, stop, aligned }
}

// Wall time drives presentation only. Each segment owns its received endpoints.
// If the next sample arrives early, finish the visible segment before crossing
// the new one. Never accumulate deadlines from earlier deliveries.
export function miniClock(win, canvas) {
  let request, arrival, cursor, lastFrame, cadence = 0, segments = [], generation = 0
  function cancel() {
    generation++
    if (request != null) win.cancelAnimationFrame(request)
    request = null
  }
  function reset() {
    cancel()
    arrival = cursor = lastFrame = undefined
    cadence = 0
    segments = []
  }
  function present(time, delta, draw, realtime = false) {
    const now = win.performance.now()
    const elapsed = now - arrival
    // A response can arrive just before rAF, whose timestamp may even
    // precede now. Resume from the last actual paint, never a stale frame.
    const anchor = realtime && request != null && now - lastFrame <= 40 ? lastFrame : now
    lastFrame = undefined
    cancel()
    arrival = now
    // Already moving at video cadence, or a discontinuity. Don't delay a
    // recorded frame that's already interpolated on the media timeline.
    if (!(delta >= .04) || !(realtime || elapsed >= 45 || cadence > 0) || elapsed > 1150 || !win.requestAnimationFrame) {
      cadence = 0
      segments = []
      cursor = time
      return draw(1)
    }
    // Bound backlog even if a burst arrives while animation frames stall.
    // Keep one verified four-frame delivery plus scheduling jitter.
    const start = Math.max(cursor, time - (realtime ? .75 : .32))
    const span = time - start
    let tail = 0
    if (realtime) {
      // Keep about 80 ms in hand on regular two-frame polls. Discount
      // time already owed to the next rAF when measuring excess backlog.
      const regular = cadence > 0 && delta >= .32 && delta < .4
      const budget = regular ? delta + .08 : Math.min(.5, Math.max(1/3, delta)) + .02
      const backlog = span - (now-anchor)/1000 - budget
      const rate = 1 + Math.min(.35, Math.max(regular ? -.1 : 0, backlog * 1.5))
      if (cadence > 0 && delta >= .32) tail = .06/span
      cadence = span * 1000 / rate
    } else cadence = Math.min(760, delta * 4100, Math.max(elapsed, cadence * .9))
    segments.push({time, delta, draw})
    const key = generation
    function paint(stamp) {
      if (key !== generation) return
      request = null
      if (canvas.isConnected === false) return reset()
      if (realtime && stamp != null) lastFrame = stamp
      let progress = stamp == null ? 0 : (stamp-anchor)/cadence
      // Ease to rest only if the next poll misses the reserve. A cubic
      // covers the final observations with continuous speed down to zero.
      if (tail && progress > 1 - tail) {
        const u = unit((progress - (1-tail))/(3*tail))
        progress = 1 - tail * (1-u)**3
      }
      const fraction = win.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 1 : unit(progress)
      cursor = fraction === 1 ? time : mix(start,time,fraction)
      while (segments.length > 1 && cursor >= segments[0].time) segments.shift()
      const segment = segments[0]
      const result = segment.draw(unit(1-(segment.time-cursor)/segment.delta))
      if (fraction < 1) request = win.requestAnimationFrame(paint)
      else segments = []
      return result
    }
    return paint()
  }
  return {present, reset}
}
