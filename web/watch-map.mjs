import { miniClock, ballMotion, memory, playerMotion, visibleRoster, courtOrder } from './watch-motion.mjs'

function measuredGap(board) {
  const m=board.measure
  if(![0,1].includes(m?.axis) || !pointOK(m.ends) || m.ends.some(n=>n<0 || n>board.size[m.axis]))return
  const [a,b]=m.ends
  return {axis:m.axis,lo:Math.min(a,b),hi:Math.max(a,b),text:(m.axis?'좌우 ':'앞뒤 ')+metres(Math.abs(a-b))}
}

// The player the commentary is about has this ring in every sport and camera.
// `place` turns a point on the pitch into one on the canvas, `unit` is a pixel
// of the 456-wide mini pitch, and the ring lies flat on the ground.
export const pointColor = '#ff5ca8'
export function pointRing(ctx, place, [x, y], { unit = 1, size = 0, least = 15 } = {}) {
  const [u, v] = place(x, y)
  const scale = Math.max(...[place(x + 1, y), place(x, y + 1)].map(([a, b]) => Math.hypot(a - u, b - v)))
  const r = Math.max(size, (least * unit) / scale)
  if (!Number.isFinite(r)) return
  ctx.save()
  ctx.globalAlpha = 1
  ctx.setLineDash([])
  ctx.lineJoin = 'round'
  ctx.beginPath()
  for (let i = 0; i < 40; i++) {
    const a = (i * Math.PI) / 20
    const p = place(x + r * Math.cos(a), y + r * Math.sin(a))
    if (i) ctx.lineTo(...p)
    else ctx.moveTo(...p)
  }
  ctx.closePath()
  for (const [color, width] of [['#071521', 7.5], [pointColor, 4]]) {
    ctx.strokeStyle = color
    ctx.lineWidth = width * unit
    ctx.stroke()
  }
  ctx.restore()
}

// Replay can also contain hollow off-camera estimates. Dashed cyan
// paths are suggestions, never observations or predicted outcomes.
export function drawWatchMap(canvas, { board, sides, sport, drawTactics, t }, {annotate=false,area=null,track=null,highlight=false,pointed=null,flow=null}={}) {
  if (!board) return []
  const [w, h] = board.size
  const ctx = canvas.getContext('2d')
  if (!ctx) return []
  const W = canvas.width, H = canvas.height
  const tennis = sport==='tennis' && !board.screen
  const mx = tennis ? 5.6 : 0, my = tennis ? 2.85 : 0
  const magnification=area?.scale||1
  const k = magnification*Math.min((W - 28) / (w + mx * 2), (H - 28) / (h + my * 2))
  const left=(W-w*k/magnification)/2 - (area?.left||0)*k
  const top=(H-h*k/magnification)/2 - (area?.top||0)*k
  const valid = p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) &&
    p[0] >= -mx && p[0] <= w + mx && p[1] >= -my && p[1] <= h + my
  ctx.save()
  ctx.clearRect(0, 0, W, H)
  ctx.translate(left,top)
  ctx.scale(k, k)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.lineWidth = 2 / k
  ctx.strokeStyle = '#f1f9ff75'
  const line = (points, arrow = false, live = false) => {
    if (!points || points.length < 2 || !points.every(valid)) return
    ctx.beginPath()
    ctx.moveTo(...points[0])
    for (let i = 1; i < points.length; ++i) ctx.lineTo(...points[i])
    ctx.stroke()
    if (!arrow || !(annotate || live)) return
    // Mid-segment chevrons avoid hiding a pass destination under the receiver.
    const lengths=points.slice(1).map((p,i)=>gap(p,points[i]))
    const span=lengths.reduce((a,b)=>a+b,0)
    if(span*k<23 || gap(points[0],points.at(-1))*k<15)return
    let along=.58*span,leg=0
    while(leg<lengths.length && along>=lengths[leg])along-=lengths[leg++]
    if(!lengths[leg])return
    const [x,y]=points[leg],dx=points[leg+1][0]-x,dy=points[leg+1][1]-y
    const fraction=along/lengths[leg]
    ctx.save()
    ctx.translate(x+fraction*dx,y+fraction*dy)
    ctx.rotate(Math.atan2(dy,dx))
    ctx.setLineDash([])
    ctx.beginPath()
    ctx.moveTo(-8/k, -6/k)
    ctx.lineTo(0,0)
    ctx.lineTo(-8/k, 6/k)
    ctx.stroke()
    ctx.restore()
  }
  const circle = (x, y, r, color) => {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    if (color) {
      ctx.fillStyle = color
      ctx.fill()
    }
    ctx.stroke()
  }
  // The dated replay has its own surface. Use the same measured outline
  // and projection as the radar, with clear edges at thumbnail size.
  if (area?.review && !board.screen) {
    ctx.strokeStyle = '#ebf8ffb0'
    if (sport==='baseball' && board.foul?.every(valid) && board.diamond?.every(valid)) {
      line(board.foul)
      ctx.fillStyle = '#19563f'
      ctx.fill()
      ctx.save()
      ctx.strokeStyle = '#956146'
      ctx.lineWidth = 10/k
      line([...board.diamond,board.diamond[0]])
      ctx.restore()
    } else if (tennis || sport==='basketball') {
      ctx.fillStyle = tennis ? '#174978' : '#65432e'
      ctx.fillRect(0,0,w,h)
      ctx.fillStyle = tennis ? '#467cba59' : '#a9653b66'
      for (const end of [0,w]) {
        const sign = end ? -1 : 1
        if (tennis) ctx.fillRect(w/2,1.37,sign*6.4,8.23)
        else ctx.fillRect(end,h/2-2.45,sign*5.8,4.9)
      }
    }
  }
  if(sport==='soccer' && !board.screen && (area || flow)) {
    if (flow || area?.live) {
      ctx.fillStyle='#16543f'
      ctx.fillRect(0,0,w,h)
      ctx.strokeStyle='#def8e5ac'
    }
    ctx.fillStyle=flow || area?.live ? '#a4fff414' : '#a4fff409'
    for(let i=0;i<10;i+=2)ctx.fillRect(i*w/10,0,w/10,h)
  }
  if (sport !== 'baseball') {
    ctx.strokeRect(0, 0, w, h)
    if (!board.screen) line([[w / 2, 0], [w / 2, h]])
    if(annotate && sport==='soccer' && [0,1,2].includes(board.band?.index)){
      ctx.save()
      const y=h*board.band.index/3
      ctx.fillStyle='#73efbd3d'
      ctx.fillRect(0,y,w,h/3)
      ctx.strokeStyle='#99ffd7bb'
      ctx.lineWidth=1.7/k
      ctx.strokeRect(0,y,w,h/3)
      ctx.restore()
    }
  }
  if (board.screen) {
    if (valid(board.rim)) circle(...board.rim, 7 / k, '#ffab6a')
  } else if (sport === 'soccer') {
    const range=annotate && measuredGap(board)
    if(range){
      const {axis,lo,hi}=range
      ctx.save()
      ctx.fillStyle='#66d9fa28'
      if(axis)ctx.fillRect(0,lo,w,hi-lo)
      else ctx.fillRect(lo,0,hi-lo,h)
      ctx.lineWidth=1.75/k
      ctx.strokeStyle='#74d7ffce'
      for(const value of [lo,hi])line(axis?[[0,value],[w,value]]:[[value,0],[value,h]])
      ctx.restore()
    }
    circle(w / 2, h / 2, 9.15)
    for (const x of [0, w]) {
      ctx.strokeRect(x, h / 2 - 20.16, x ? -16.5 : 16.5, 40.32)
      ctx.strokeRect(x, h / 2 - 9.16, x ? -5.5 : 5.5, 18.32)
      ctx.save()
      if(x){ctx.translate(w,0);ctx.scale(-1,1)}
      const depth=Math.min(1.6,14/k)
      ctx.fillStyle='#dcfff12e'
      ctx.fillRect(-depth,h/2-3.66,depth,7.32)
      ctx.strokeStyle='#e7fff4d1'
      ctx.strokeRect(-depth,h/2-3.66,depth,7.32)
      ctx.lineWidth=1.4/k
      ctx.strokeStyle='#f1f9ff75'
      circle(11,h/2,1.25/k,'#f1f9ff87')
      const angle=Math.acos(5.5/9.15)
      ctx.beginPath()
      ctx.arc(11,h/2,9.15,-angle,angle)
      ctx.stroke()
      ctx.restore()
    }
  } else if (sport === 'basketball') {
    circle(w / 2, h / 2, 1.8)
    for (const end of [false, true]) {
      ctx.save()
      if (end) { ctx.translate(w, 0); ctx.scale(-1, 1) }
      ctx.strokeRect(0, h / 2 - 2.45, 5.8, 4.9)
      circle(1.575, h / 2, 0.24)
      ctx.beginPath()
      ctx.arc(1.575, h / 2, 6.75, -1.35, 1.35)
      ctx.stroke()
      ctx.restore()
    }
  } else if (sport === 'tennis') {
    const dy = h > 9 ? (h - 8.23) / 2 : 0
    if (dy) ctx.strokeRect(0, dy, w, h - 2 * dy)
    ctx.strokeRect(w / 2 - 6.4, dy, 12.8, h - 2 * dy)
    line([[w / 2 - 6.4, h / 2], [w / 2 + 6.4, h / 2]])
  } else if (sport === 'baseball') {
    if (board.foul) line(board.foul)
    if (board.diamond) {
      line([...board.diamond, board.diamond[0]])
      for (const [x, y] of board.diamond) circle(x, y, 5 / k, '#e5eeee')
    }
  }
  const shirt = side => {
    const color = sides.find(s => s.id === side)?.color
    return /^#[a-f0-9]{6}$/i.test(color) ? color : '#a6b6c3'
  }
  // A widening tail ends under its own marker. Never draw through a
  // missing observation or extend the line ahead of a moving dot.
  if (flow) {
    const focus = pointed?.id
    const selected = flow.runs.find(r => r.id === focus)
    const runs = selected ? [selected, ...flow.runs.filter(r => r !== selected)] : flow.runs
    ctx.save()
    for (const run of runs.slice(0, 5).reverse()) {
      const actor = board.players.find(p => p.id === run.id && p.side === run.side)
      if (!actor || actor.estimated || !valid(actor.xy) || !run.path.every(valid)) continue
      const path = board.observedBoard ? run.path : [...run.path.slice(0,-1), actor.xy]
      const accent = run === selected || run.focus
      ctx.strokeStyle = '#071725bc'
      ctx.lineWidth = (accent ? 7 : 5) / k
      line(path)
      ctx.strokeStyle = run === selected ? '#ff95c7' : shirt(run.side)
      for (let i = 1; i < path.length; i++) {
        ctx.lineWidth = (1.5 + (accent ? 4 : 2.5) * i / (path.length - 1)) / k
        line([path[i-1],path[i]])
      }
      ctx.strokeStyle = '#ffffffb0'
      ctx.lineWidth = 1.4 / k
      line(path, true, true)
    }
    ctx.restore()
  }
  if(tennis && board.rally?.length===3 && board.rally.every(valid)){
    // Both segments are observations. Keep the first wider so an immediate
    // return along the same path still leaves a visible outline.
    const [a,b,c]=board.rally
    ctx.lineWidth=7/k
    ctx.strokeStyle='#69dff8'
    line([a,b],true)
    ctx.lineWidth=4/k
    ctx.strokeStyle='#ffd074'
    line([b,c],true)
    ctx.strokeStyle='#102333'
    ctx.lineWidth=2/k
    circle(...a,7/k,'#69dff8')
    circle(...b,7/k,'#fff')
    circle(...c,6/k,'#ffd074')
  }
  ctx.lineWidth = (board.overlay ? 6 : 3) / k
  ctx.strokeStyle = board.overlay ? '#ffd074' : '#ffd687ce'
  if (!drawTactics) for (const p of board.passes || []) line(p,true)
  ctx.lineWidth = (board.overlay ? 4 : 3) / k
  ctx.strokeStyle = '#ff997e'
  if (!drawTactics) for (const points of board.lines || []) line(points)
  ctx.strokeStyle = '#9afdb5'
  if (!drawTactics) for (const move of board.moves || []) {
    line(move,true)
    if(annotate && move?.length>1 && move.every(valid) && gap(move[0],move.at(-1))*k>=15)circle(...move[0],4/k)
  }
  if (board.option) {
    if(board.overlay)ctx.lineWidth=2.8/k
    ctx.setLineDash([8 / k, 8 / k])
    ctx.strokeStyle = '#6eecff'
    if(sport==='soccer' && board.option.length===3 && board.option.every(valid)) {
      line(board.option.slice(0,2),true)
      line(board.option.slice(1),true)
    } else line(board.option,true)
    ctx.setLineDash([])
  }
  if(board.overlay) {
    ctx.lineWidth=3/k
    ctx.strokeStyle='#6eecff'
    for(const p of board.option.slice(1))circle(...p,10/k)
    ctx.strokeStyle='#142d37'
    for(const pass of board.passes){
      circle(...pass[0],4.5/k,'#ffd074')
      circle(...pass.at(-1),7/k,'#ffd074')
    }
    circle(...board.option[0],6/k,'#ffffff')
  }
  if (sport==='tennis' && !board.screen && !valid(board.ball) && board.sight?.length===2 && board.sight.every(valid)){
    ctx.save()
    ctx.globalAlpha=board.sightOpacity??1
    ctx.strokeStyle='#edff9159'
    ctx.lineWidth=7/k
    line(board.sight)
    ctx.strokeStyle='#edff91bf'
    ctx.lineWidth=1.25/k
    ctx.setLineDash([3/k,6/k])
    line(board.sight)
    ctx.restore()
  }
  ctx.strokeStyle = '#fff4bb'
  ctx.lineWidth = 4 / k
  if(board.aerial || board.ballEstimated)ctx.setLineDash([5/k,4/k])
  let tail = board.trail
  if (board.screen && flow && !board.ballEstimated && valid(board.ball) && !tail?.length)
    tail = board.observedBoard ? flow.ball : [...flow.ball.slice(0,-1),board.ball]
  if (tail?.length > 1) {
    ctx.strokeStyle = '#17232ec2'
    ctx.lineWidth = 7 / k
    line(tail)
    ctx.strokeStyle = '#fff4bb'
    ctx.lineWidth = 4 / k
    line(tail, !!flow, !!flow)
  }
  if(board.aerial || board.ballEstimated)ctx.setLineDash([])
  // Never paint the later part of the highlighted run when scrubbing back.
  const path=track?.points.filter(f=>f.t<=board.time+.00001).map(f=>f.xy)
  const chosen=path?.length && board.players.find(p=>p.id===track.id && p.side===track.side)
  if(chosen && valid(chosen.xy) && path.every(valid)) {
    ctx.save()
    ctx.strokeStyle='#402c1f'
    ctx.lineWidth=7 / k
    line(path)
    ctx.strokeStyle='#ffbc53'
    ctx.lineWidth=4 / k
    line(path,true)
    if(gap(path[0],chosen.xy)*k>=16)circle(...path[0],5 / k,'#132f31')
    ctx.restore()
  }
  if (drawTactics && !board.screen) {
    ctx.save()
    ctx.scale(1/k,1/k)
    drawTactics(ctx, (x,y) => [k*x,k*y], t)
    if (t >= drawTactics.known) drawTactics.presented?.()
    ctx.restore()
  }
  const dots=board.players || []
  for (const p of (tennis || sport==='basketball' ? courtOrder(dots) : dots)) {
    if (!valid(p.xy)) continue
    ctx.lineWidth = 2.5 / k
    ctx.strokeStyle = '#070e19'
    const size = sport === 'tennis' || sport === 'baseball' ? 10 : flow && dots.length > 12 ? 6.5 : 8
    const color = shirt(p.side)
    // Keep dark shirts distinguishable from the pitch without changing
    // the kit colour. Only the player in possession gets a white outer ring.
    const rgb = parseInt(color.slice(1),16)
    if((rgb>>16)*.3 + (rgb>>8&255)*.6 + (rgb&255)*.1 < 99)ctx.strokeStyle='#9eb9c0'
    if(p.estimated) {
      ctx.save()
      ctx.globalAlpha=.84 * (p.opacity??1)
      ctx.setLineDash([4/k,2.5/k])
      if(p.outside){
        ctx.strokeStyle=color
        ctx.lineWidth=5/k
        circle(...p.xy,size/k)
        ctx.strokeStyle='#f3fbff'
        ctx.lineWidth=1.75/k
        circle(...p.xy,size/k)
      }else circle(...p.xy, size / k, color)
      ctx.restore()
      continue
    }
    if (sport==='soccer' && !board.screen && (flow || area?.live)) {
      ctx.save()
      ctx.shadowColor='#08251ebb'
      ctx.shadowOffsetY=2
      ctx.strokeStyle='#effff0'
      ctx.lineWidth=1.65/k
      circle(...p.xy, size / k, color)
      ctx.restore()
    } else circle(...p.xy, size / k, color)
    if(annotate && (board.band?.players?.includes(p.id) || board.pins?.some(q=>q.id===p.id && q.kind==='movement'))) {
      ctx.strokeStyle='#9afdb5'
      circle(...p.xy,(size+4)/k)
    }
    if (p.id != null && board.owner === p.id) {
      ctx.strokeStyle = '#ffffff'
      circle(...p.xy, (size + 4) / k)
    }
  }
  if(highlight)for(const pin of board.pins??[]){
    const actor=board.players.find(p=>p.id===pin.id)
    if(!actor || !valid(actor.xy))continue
    ctx.strokeStyle='#092128'
    ctx.lineWidth=6/k
    circle(...actor.xy,13/k)
    ctx.strokeStyle='#ffdc88'
    ctx.lineWidth=3/k
    circle(...actor.xy,13/k)
  }
  const named=pointed?.id!=null && dots.find(p=>p.id===pointed.id && !p.estimated && !p.outside)
  if(named && valid(named.xy))pointRing(ctx,(x,y)=>[x,y],named.xy,{unit:1/k,least:sport==='tennis'?18:16})
  if(chosen && valid(chosen.xy)) {
    ctx.strokeStyle='#ffbc53'
    ctx.lineWidth=3.5 / k
    circle(...chosen.xy,16/k)
  }
  if (valid(board.ball)) {
    if (area?.live && !board.ballEstimated) {
      ctx.strokeStyle='#fff49d'
      ctx.lineWidth=2.5/k
      circle(...board.ball,9/k,'#28351f')
    }
    ctx.lineWidth = 3 / k
    ctx.strokeStyle = '#151f25'
    if(board.ballOpacity!=null)ctx.globalAlpha=.8*board.ballOpacity
    circle(...board.ball, 6.4 / k, '#fff')
    if(board.ballEstimated){
      ctx.setLineDash([5/k,4/k])
      ctx.strokeStyle='#fff4bb'
      circle(...board.ball,10/k)
    }
  }
  ctx.restore()
  if (board.screen && !annotate && !area && top >= 24) {
    ctx.save()
    ctx.fillStyle = '#bfe7ed'
    ctx.font = '600 ' + Math.min(top-8, W/28) + 'px system-ui'
    ctx.textAlign = 'center'
    ctx.fillText('화면 기준 · 카메라 이동 포함', W/2, top-7)
    ctx.restore()
  }
  if (!annotate || !board.pins?.length) return []
  const pixel=([x,y])=> [left+x*k,top+y*k]
  return annotatePlayers(ctx,board,valid,pixel,W,H)
}

// The frozen board keeps the same numbers as its accessible key. The live
// radar leaves these out so changes of possession never flash labels.
function annotatePlayers(ctx, board, valid, pixel, width, height) {
  const players = board.players.filter(p=>valid(p.xy))
  const occupied = players.map(p=>pixel(p.xy))
  if (valid(board.ball)) occupied.push(pixel(board.ball))
  const keys=[]
  ctx.save()
  ctx.font='bold 19px system-ui, sans-serif'
  ctx.textAlign='center'
  ctx.textBaseline='middle'
  for (const pin of board.pins) {
    if (keys.length>=3) break
    if (pin.id==null || keys.some(k=>k.id===pin.id)) continue
    const player = players.find(p=>p.id===pin.id)
    if (!player) continue
    const [cx,cy]=pixel(player.xy)
    let marker
    for (const radius of [31,47,64,85]) {
      for(let i=0;i<12;i++){
        const a = -Math.PI/2+i*Math.PI/6
        const x=Math.round(cx+radius*Math.cos(a)),y=Math.round(cy+radius*Math.sin(a))
        if(x<15||y<15||x>width-15||y>height-15)continue
        if(keys.some(k=>Math.hypot(k.x-x,k.y-y)<32))continue
        if(occupied.some(([x1,y1])=>Math.hypot(x1-x,y1-y)<23))continue
        marker={...pin,name:player.label??String(player.id),number:keys.length+1,x,y}
        break
      }
      if(marker)break
    }
    if (!marker) continue
    keys.push(marker)
    const {x,y,number}=marker
    const shade=pin.kind==='option'?'#72e5ff':pin.kind==='movement'?'#9afdb5':'#f9fdf8'
    ctx.lineWidth=2
    ctx.strokeStyle=shade
    ctx.beginPath()
    ctx.moveTo(x,y)
    ctx.lineTo(cx+(x-cx)/Math.hypot(x-cx,y-cy)*9,cy+(y-cy)/Math.hypot(x-cx,y-cy)*9)
    ctx.stroke()
    ctx.fillStyle=shade
    ctx.strokeStyle='#0a1d27'
    ctx.beginPath()
    ctx.arc(x,y,14,0,Math.PI*2)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle='#0a1d27'
    ctx.fillText(String(number),x,y)
  }
  ctx.restore()
  return keys
}

const pointOK = p => Array.isArray(p) && p.length===2 && p.every(Number.isFinite)
const gap = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1])
const lerp = (a,b,u) => [a[0]+(b[0]-a[0])*u,a[1]+(b[1]-a[1])*u]

// Four samples per second plus ten milliseconds for timestamp rounding.
const miniGap = .26
export function frameGap(from,to,limit=.24) {
  const a=from?.board, b=to?.board
  if(!sameCamera(from,to))return 0
  if (from.gapped || to.gapped || from.obscured || to.obscured || to.t < from.t) return 0
  const elapsed=(b.time ?? to.t)-(a.time ?? from.t)
  return elapsed>0 && elapsed<=limit ? elapsed : 0
}

// Smooth the short interval between two *received* observations. Never
// extrapolate a lost dot or interpolate a reassigned tracker, cut or zoom.
export function tweenWatchMap(from,to,fraction,limit=.24) {
  const seconds=frameGap(from,to,limit), b=to?.board
  if (!seconds || fraction>=1 || !Number.isFinite(fraction)) return b
  const u=Math.max(0,fraction), a=from.board
  const index=new Map()
  for (const p of a.players || []) {
    if(p.id!=null)index.set(p.id,index.has(p.id)?null:p)
  }
  const players=(b.players || []).map(p=>{
    const prev=index.get(p.id)
    if (!prev || prev.side!==p.side || prev.label!==p.label || prev.unstable || p.unstable ||
        prev.estimated || p.estimated || prev.outside || p.outside || prev.corrected || p.corrected ||
        (b.observedBoard && (p.side==='?' || labelOverlap(b,p,a))) ||
        b.players.some(q=>q!==p && q.id===p.id) || !pointOK(prev.xy) || !pointOK(p.xy) ||
        gap(prev.xy,p.xy) > (b.screen ? .24+seconds*5 : .75+seconds*13)) return p
    return {...p,xy:lerp(prev.xy,p.xy,u)}
  })
  const next={...b,players}
  if (!pointOK(a.ball) || !pointOK(b.ball) || a.ballEstimated || b.ballEstimated ||
      a.measured === false || b.measured === false || a.aerial !== b.aerial || a.ballCorrected || b.ballCorrected) return next
  if (b.observedBoard && (b.screen || to.sport!=='soccer') && !b.trail?.some(p=>pointOK(p) && gap(a.ball,p)<.001)) {
    const ball = ballMotion([observation(from),observation(to)],u,to.sport,!!b.screen,limit)
    if (ball && ball.xy !== b.ball) {
      next.ball = ball.xy
      next.trail = []
    }
    return next
  }
  if (!b.trail?.length) return next
  const start=b.trail.findLastIndex(p=>pointOK(p) && gap(a.ball,p)<.001)
  if (start<0 || start===b.trail.length-1 || !pointOK(b.trail.at(-1)) || gap(b.ball,b.trail.at(-1))>.001) return next
  const count=b.trail.length-1-start
  const speed=b.screen ? 14 : {soccer:42,basketball:36,baseball:58,tennis:76}[to.sport] ?? 40
  for(let j=start+1;j<b.trail.length;j++){
    if (!pointOK(b.trail[j]) || gap(b.trail[j-1],b.trail[j])>(b.screen ? .16 : 1.2)+seconds*speed/count) return next
  }
  const offset=u*count, left=start+Math.floor(offset)
  next.ball=lerp(b.trail[left],b.trail[left+1], offset%1)
  next.trail=[...b.trail.slice(0,left+1),next.ball]
  return next
}

function sameCamera(from,to) {
  const a=from?.board,b=to?.board
  return !!(a && b && from.sport===to.sport && from.scene!=null && from.scene===to.scene &&
    from.period===to.period && from.revision===to.revision &&
    a.size[0]===b.size[0] && a.size[1]===b.size[1] && a.screen===b.screen &&
    a.registration===b.registration && a.fromProjection===b.fromProjection && (!a.aspect || !b.aspect || a.aspect===b.aspect) &&
    a.attack===b.attack && a.relative===b.relative && a.period===b.period && a.segment===b.segment)
}

function observation(c) {
  const b=c.board
  return {time:b.time??c.t, players:b.players||[], ball:pointOK(b.ball)?{xy:b.ball}:null,
    touch:b.owner!=null}
}

// Live radar has its own short memory. A frozen explanation always uses the
// original observed positions. Don't add presentation states to this queue.
export function radarStep(rows,from,to) {
  const screen=!!to.board.screen
  const move=playerMotion(rows,screen)
  return f=>{
    const frame=tweenWatchMap(from,to,f,miniGap)
    const players=visibleRoster(move(f),to.board.players??[],to.board.limit)
    const next={...frame,players}
    // Keep an observed path exact (including bounces). Only use the short
    // screen motion when no path is supplied or the ball is fading.
    if (screen || !pointOK(from.board.ball) || !pointOK(to.board.ball)) {
      const ball=ballMotion(rows,f,to.sport,screen)
      if(ball){
        next.ball=ball.xy
        if(ball.estimated){
          next.ballEstimated=true
          next.ballOpacity=ball.opacity
          next.trail=[]
        }
      }
    }
    return next
  }
}

// Before field calibration, a crop of observed image coordinates is still
// valid. Keep the ball visible at the edges and recompute on each tween.
function screenCrop(board) {
  if (!board.screen) return null
  const [w, h] = board.size
  const scale = 2
  const players = (board.players || []).filter(p => !p.outside && pointOK(p.xy))
  const target = board.owner ?? board.pins?.[0]?.id
  const actor = target != null && players.find(p => p.id === target)
  const point = pointOK(board.ball) ? board.ball : actor?.xy
  const offset = (axis, span) => {
    const value = point ? point[axis] : players.length
      ? players.reduce((n, p) => n + p.xy[axis], 0) / players.length
      : span / 2
    return Math.min(span - span / scale, Math.max(0, value - span / (2 * scale)))
  }
  return { scale, left: offset(0, w), top: offset(1, h) }
}

// Keep only consecutive observations. The renderer can fade a missing player,
// but that continuation is never a sample in the next run.
export function mapFlow() {
  let last, tracks = new Map(), flight = []
  return function advance(cue) {
    const b = cue?.board
    const time = b?.time ?? cue?.t
    const prev = last
    const dt = frameGap(prev, cue, miniGap)
    if (!b || !Number.isFinite(cue.t) || !Number.isFinite(time) || time > cue.t + .00001 || cue.gapped || cue.obscured ||
        cue.sport === 'baseball') {
      last = null
      tracks.clear()
      flight = []
      return
    }
    if (prev && sameCamera(prev, cue) && time === (prev.board.time ?? prev.t) &&
        cue.t >= prev.t && cue.t - time <= .34)
      return prev.flow
    if (!dt || cue.t < prev.t || cue.t - prev.t > .34) {
      tracks.clear()
      flight = []
    }
    const next = new Map(), runs = []
    const history = !b.screen && cue.sport === 'soccer' ? 1.7 : 1.15
    const k = Math.min(428 / b.size[0], 268 / b.size[1])
    for (const p of b.players ?? []) {
      if (p.id == null || !p.side || p.side === '?' || p.estimated || p.outside || p.corrected ||
          !samePlayer(cue, p, cue.sport)) continue
      const prior = tracks.get(p.id)
      const q = prior?.actor
      const linked = q && q.side === p.side && q.label === p.label &&
        gap(q.xy, p.xy) <= (b.screen ? .18 + dt * 5 : .55 + dt * 11) &&
        !labelOverlap(b, p, prev.board)
      const points = linked ? prior.points.filter(r => time - r.time <= history) : []
      points.push({time, xy:p.xy})
      next.set(p.id, {actor:p, points})
      if (points.length < 3) continue
      const span = k * gap(points[0].xy, p.xy)
      if (span < 13) continue
      const focus = b.owner === p.id || b.pins?.some(pin => pin.id === p.id && pin.kind !== 'option')
      runs.push({id:p.id, side:p.side, focus, span, path:points.map(r => r.xy)})
    }
    tracks = next
    runs.sort((a,b) => Number(b.focus) - Number(a.focus) || b.span - a.span)
    if (!b.screen || !pointOK(b.ball) || b.ball.some((x,i) => x < 0 || x > b.size[i]) || b.ballEstimated || b.ballOpacity != null || b.aerial) flight = []
    else {
      if (flight.length && gap(flight.at(-1).xy, b.ball) > .16 + dt * 14) flight = []
      flight = flight.filter(r => time - r.time <= .55)
      flight.push({time, xy:b.ball})
    }
    const flow = {runs, ball:flight.map(r => r.xy)}
    last = {board:b, sport:cue.sport, scene:cue.scene, period:cue.period, revision:cue.revision, t:cue.t, flow}
    return flow
  }
}

// Keep the touchlines in their original coordinate system. A tight shot is
// useful only when both teams are present on one end of a registered pitch.
export function pitchFraming() {
  let last, area
  function reset() {
    last = area = null
    return null
  }
  return function frame(cue, resumed = false) {
    const b = cue?.board
    if (cue?.sport !== 'soccer' || !b || b.screen || b.relative || b.fromProjection ||
        b.size[0] !== 105 || b.size[1] !== 68 || cue.scene == null || cue.gapped ||
        cue.obscured || cue.leadIn || cue.delayed || b.time > cue.t + .00001 ||
        !Number.isFinite(cue.t) || !Number.isFinite(b.time) || cue.t - b.time > .34) return reset()
    // After a short hold allow one more 6 Hz sample for the camera to
    // resume. Motion histories still end at the first missing observation.
    const continuing = last && sameCamera(last, cue) && cue.t >= last.t &&
      (resumed
        ? cue.t - last.t <= .51 && b.time > last.board.time && b.time - last.board.time <= .51
        : cue.t - last.t <= .34 && (frameGap(last, cue, miniGap) || b.time === last.board.time))
    const active = continuing && area?.live
    const wide = () => {
      last = cue
      area = {scale:1, left:0, top:0}
      return null
    }
    const inside = p => pointOK(p) && p.every((v,i) => v >= 0 && v <= b.size[i])
    const players = b.players.filter(p => !p.outside && !p.estimated && inside(p.xy))
    const stable = players.filter(p => !p.unstable && !p.corrected && p.side && p.side !== '?')
    if (stable.length < (active ? 4 : 6) || new Set(stable.map(p => p.side)).size < 2) return wide()
    const points = players.map(p => p.xy)
    if (!active && (!inside(b.ball) || b.ballEstimated || b.measured === false)) return wide()
    if (inside(b.ball)) points.push(b.ball)
    for (const path of [b.option, ...(b.moves || []), ...(b.passes || []), ...(b.lines || [])])
      if (path) points.push(...path.filter(inside))
    const xs = points.map(p => p[0]), ys = points.map(p => p[1])
    const left = Math.min(...xs), right = Math.max(...xs)
    const top = Math.min(...ys), bottom = Math.max(...ys)
    const edge = active ? 52 : 46
    if (right > edge && left < 105 - edge) return wide()
    const fit = (margin) => Math.min(105 / (right - left + margin), 68 / (bottom - top + margin))
    const target = Math.min(2.15, fit(7))
    if (target < (active ? 1.08 : 1.24)) return wide()
    const dt = continuing ? Math.min(.24, b.time - last.board.time) : 0
    // A dead zone keeps tiny changes to the bounding box from pumping
    // the zoom. Widen immediately if an observed point would leave frame.
    const ease = (old, value, tolerance) => !continuing ? value :
      Math.abs(value - old) < tolerance ? old : old + (value - old) * (1 - Math.exp(-dt / .38))
    const scale = Math.min(fit(2), ease(area?.scale, target, .045))
    if (scale <= 1) return wide()
    const offset = (span, lo, hi, previous) => {
      const width = span / scale
      const ideal = Math.max(0, Math.min(span - width, (lo + hi - width) / 2))
      const lower = Math.min(span - width, Math.max(0, hi + 1 - width))
      const upper = Math.max(0, Math.min(span - width, lo - 1))
      return Math.min(upper, Math.max(lower, ease(previous, ideal, 1)))
    }
    area = {live:true, scale, left:offset(105, left, right, area?.left), top:offset(68, top, bottom, area?.top)}
    last = cue
    return area
  }
}

// Only routes accepted by the soccer reader are eligible. In particular,
// board.option is a proposed pass, and board.passes alone can belong to a
// suppressed card. Keep the evidence separate from interpolated display dots.
export function soccerTactic(c) {
  const b = c.board
  if (c.sport !== 'soccer' || c.scene == null || c.wait || c.inconclusive || c.gapped || c.delayed ||
      c.obscured || c.leadIn || c.reviewPeriod || !c.phase || /후보|판단 보류/.test(c.phase) || !b || b.screen || b.relative ||
      b.size?.[0] !== 105 || b.size[1] !== 68 || !b.players?.length ||
      !(b.time <= c.t && c.t - b.time <= .34 && c.at <= c.t && c.t - c.at <= 2.6)) return
  const valid = path => Array.isArray(path) && path.length >= 2 && path.length <= 120 &&
    path.every(p => pointOK(p) && p.every((v,i) => v >= 0 && v <= b.size[i]))
  if (c.key === 'wall' && valid(b.wall) && b.wall.length >= 3) {
    return {title:'프리킥 수비벽', note:b.wall.length+'명이 나란히 섰어요', wall:true,
      passes:[], moves:[], lines:[b.wall], at:c.at}
  }
  const passes = c.passIds?.length && c.passIds.length === b.passes?.length ? b.passes : []
  const moves = c.channel || c.runner || c.group || passes.length ? b.moves || [] : []
  if ((!passes.length && !moves.length) || !passes.every(valid) || !moves.every(valid)) return
  const lines = (b.lines || []).filter(valid).slice(0, 3)
  let title = c.phase, note
  if (c.channel) {
    title = '사이 침투'
    note = '두 수비 사이로 뛰었어요'
  } else if (c.runner) {
    note = c.runner.kind === 'overlap' ? '동료 바깥으로 추월했어요' : '동료 안쪽으로 추월했어요'
  } else if (c.group) {
    note = c.group.kind === 'shift' ? '같은 쪽으로 옮겼어요' :
      c.group.sign > 0 ? '간격을 넓혔어요' : '서로 가까워졌어요'
  } else if (passes.length) {
    if (title === '원투패스') note = '주고 바로 돌려받았어요'
    else if (title === '측면 전환') note = '반대편으로 보냈어요'
    else if (title === '패스로 라인 돌파') note = '수비 사이를 갈랐어요'
    else if (title === '수비 라인 우회') note = '수비 밖으로 돌아갔어요'
    else if (title === '제3자 침투') note = '먼저 뛰어 받아냈어요'
    else if (moves.length) note = '옮겨 가며 받았어요'
    else if (passes.length > 1) note = passes.length + '번 이어 갔어요'
    else {
      const [a,b] = passes[0]
      note = Math.abs(a[1]-b[1]) > Math.abs(a[0]-b[0]) ? '옆으로 펼쳤어요' :
        Math.min(b[1],68-b[1]) < 15 ? '측면에서 받았어요' : '안쪽에서 받았어요'
    }
  }
  if (!note) return
  return { title, note, passes, moves, lines, at:c.at, passTimes:b.passTimes }
}

// Both renderers project ground coordinates into logical canvas pixels.
// The moving stroke is a diagram of the recorded route, not a ball estimate.
export function tacticInk(play, progress = 1, replayTime, compact = false) {
  if (!play) return
  function draw(ctx, project, time, { park = false, court = false, tennisReplay = false } = {}) {
    if (!(time >= (replayTime ?? draw.known ?? play.at))) return
    const ratio = Math.abs(ctx.getTransform?.()?.a) || 1
    const logicalWidth = (ctx.canvas?.width || 456) / ratio
    const unit = Math.min(1.15, Math.max(.65, logicalWidth / 456))
    ctx.save()
    ctx.lineCap = ctx.lineJoin = 'round'
    ctx.setLineDash([])
    let departure, pitch
    function route(path, color, part, kind) {
      if (part <= 0) return
      const points = path.map(([x,y]) => project(x,y,0))
      if (!points.every(p => Number.isFinite(p?.[0]) && Number.isFinite(p?.[1]))) return
      const end = Math.min(1, Math.max(0,part)) * (points.length-1)
      const [x,y] = points[0]
      const [u,v] = points.at(-1)
      const span = Math.hypot(u-x,v-y)
      // At shoe scale keep the measured polyline, without a heading. The
      // park paints this layer above the feet but below the ball.
      if (park && kind === 'run' && span < 28*unit) {
        if (part >= 1 && span > 0 && time >= play.at) departure = points
        return
      }
      if (span < 2) return
      const size = compact ? Math.min(1.4*unit, span/19) : Math.min(unit, span/25)
      let width = compact ? Math.max(1,Math.min(3.5*unit,span*.14)) : Math.max(.65, Math.min(2.25*unit, span*.095))
      let edge = Math.min(width,(compact ? 3.4 : 1.6)*unit)
      let startRadius = span > 24*unit ? 2*size : 0
      if (court && compact && kind !== 'line') {
        // At 108px a short route can be thinner than a single pixel under
        // the shoes. Cap the stroke by its span and taper back on long runs.
        const pixel = logicalWidth / 108
        const short = Math.min(span * .28, pixel * 1.3, (14 * pixel - span) / 5)
        width = Math.max(width, short)
        edge = Math.max(edge, short * .85)
        // A shot can include the receiver's run. Only highlight a standalone move.
        if (tennisReplay && kind === 'run' && !play.passes.length && replayTime != null && part < 1) {
          // The first step can fit under a shoe. Enlarge the existing start
          // mark, easing back over the second half and on spans of 12–16px.
          const emphasis = Math.max(0, Math.min(1, 2 * (1 - part), (16 - span / pixel) / 4))
          const stroke = Math.min(pixel, span * .28)
          startRadius += emphasis * Math.max(0, Math.min(1.5 * pixel, span * .25) - startRadius)
          width += emphasis * Math.max(0, stroke - width)
          edge += emphasis * Math.max(0, stroke - edge)
        }
      }
      ctx.beginPath()
      ctx.moveTo(x,y)
      for (let i=1; i<=end; i++) ctx.lineTo(points[i][0],points[i][1])
      const n = Math.floor(end)
      if (end>n) {
        const a=points[n], b=points[n+1]
        ctx.lineTo(a[0]+(b[0]-a[0])*(end-n),a[1]+(b[1]-a[1])*(end-n))
      }
      if (kind !== 'line' && end > 0) {
        if (startRadius > 0) {
          ctx.moveTo(x+startRadius,y)
          ctx.arc(x,y,startRadius,0,2*Math.PI)
          if (part>=1) {
            ctx.moveTo(u+4*size,v)
            ctx.arc(u,v,4*size,0,2*Math.PI)
          }
        }
        if (span>6 && part>=.6) {
          const mid = Math.ceil((points.length-1)*.55)
          const [a,b] = points[mid-1], [c,d] = points[mid]
          const ratio = (points.length-1)*.55-mid+1
          const angle = Math.atan2(d-b,c-a)
          const px = a+(c-a)*ratio, py = b+(d-b)*ratio
          const dx = size*Math.cos(angle), dy = size*Math.sin(angle)
          ctx.moveTo(px-4*dx+4*dy,py-4*dy-4*dx)
          ctx.lineTo(px+1.5*dx,py+1.5*dy)
          ctx.lineTo(px-4*dx-4*dy,py-4*dy+4*dx)
        }
      }
      if (play.wall) {
        // One narrow outline around the line of defenders. Separate rings
        // would sit under neighbouring shirts in the wide camera.
        ctx.strokeStyle = color
        ctx.lineWidth = 21*unit
        ctx.stroke()
        ctx.strokeStyle = '#103638'
        ctx.lineWidth = 16*unit
        ctx.stroke()
        return
      }
      ctx.strokeStyle = '#092232e0'
      ctx.lineWidth = width + edge
      ctx.stroke()
      ctx.strokeStyle = color
      ctx.lineWidth = width
      ctx.stroke()
      if (park && kind === 'pass') pitch = true
    }
    for (const line of play.lines) route(line,'#ff988c',1,'line')
    for (const run of play.moves.slice(0,4)) route(run,'#62faff',progress,'run')
    play.passes.forEach((pass,i) => {
      const [start,end] = play.passTimes?.[i] || []
      const fraction = replayTime != null && end>start ? (replayTime-start)/(end-start) : progress*play.passes.length-i
      route(pass,'#ffdc59',fraction,'pass')
    })
    ctx.restore()
    if (park) return { departure, pitch }
  }
  draw.anchors = [...play.passes,...play.moves,...play.lines].flat()
  return draw
}

// A shape is measured again at each sample. Only the same players moving
// together can keep their last confirmed diagram while the clock catches up.
function sameMovement(a,b) {
  const x=a.group, y=b.group
  return x && y && a.side===b.side && a.key===b.key &&
    a.phase===b.phase && x.kind===y.kind && x.axis===y.axis && x.sign===y.sign &&
    x.ids?.length && x.ids.length===y.ids?.length && x.ids.every((id,i)=>id===y.ids[i])
}

// A court can be sampled at any received time. Keep enough of the last
// second's input cadence to cover recurring slow ticks, without predicting
// beyond the playhead. Full-rate video and discontinuities render directly.
function courtClock(win, canvas) {
  let arrival, cursor, request, intervals=[]
  function reset() {
    if(request!=null) win.cancelAnimationFrame(request)
    request=arrival=cursor=undefined
    intervals=[]
  }
  function present(time,delta,draw) {
    const now=win.performance.now()
    const elapsed=now-arrival
    if(request!=null) win.cancelAnimationFrame(request)
    request=null
    arrival=now
    if(!delta || !(elapsed>0) || elapsed>1150 || !win.requestAnimationFrame) {
      intervals=[]
      cursor=time
      return draw(time)
    }
    intervals=intervals.filter(row=>now-row.at<1000)
    intervals.push({at:now,elapsed})
    const cadence=Math.max(...intervals.map(row=>row.elapsed))
    if(cadence<45 || (elapsed<40 && intervals.at(-2)?.elapsed<40)) {
      intervals=[]
      cursor=time
      return draw(time)
    }
    const start=Math.max(cursor,time-.32)
    const span=Math.min(cadence,320)
    function paint(stamp) {
      if(canvas.isConnected===false) return reset()
      const reduced=win.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      const f=reduced ? 1 : Math.min(1, Math.max(0,(stamp-now)/span))
      cursor=f===1 ? time : start+(time-start)*f
      if(f<1) {
        const id=win.requestAnimationFrame(next=>{
          if(request===id) paint(next)
        })
        request=id
      } else request=null
      return draw(cursor)
    }
    return paint(now)
  }
  return {present,reset}
}

const courtKnown = cue => Math.max(cue.at ?? 0, cue.known ?? 0, cue.board?.time ?? 0)

const teamCheck = cue => cue.sport==='soccer' && cue.soft && !cue.board && cue.wait==='팀 구분 확인 중'

function sameTeamCheckScene(a,b) {
  return (teamCheck(a) || teamCheck(b)) && a.sport===b.sport && a.scene!=null && a.scene===b.scene &&
    a.period===b.period && a.revision===b.revision &&
    [a,b].every(c => teamCheck(c) || (c.board && !c.board.screen && c.board.time===c.t))
}

// Direct screen capture delivers several samples per poll. Every leg must
// pass the ordinary camera and gap checks, including cuts inside a batch.
function livePath(samples, focus, from, to, field = false) {
  if (!from || from.delayed || from.leadIn || from.matchToken !== to.matchToken) return null
  if (!(field && sameTeamCheckScene(from,to)) &&
      (from.t !== from.board?.time || to.t !== to.board?.time || !sameCamera(from,to))) return null
  const middle = samples(from,to,focus)
  if (!middle) return null
  const path = [from,...middle,to]
  for (let i=1; i<path.length; i++) {
    const prev = path[i-1], step = path[i]
    if (step.delayed || step.leadIn || step.obscured || step.gapped) return null
    if (field && sameTeamCheckScene(prev,step)) {
      if (!(step.t > prev.t && step.t-prev.t <= miniGap)) return null
    } else if (!frameGap(prev,step,miniGap)) return null
  }
  return path
}

function liveBoard(path,time) {
  const i = path.findIndex((step,i)=>i>0 && step.t>=time)
  if (i<0) return path.at(-1).board
  const a=path[i-1], b=path[i]
  return tweenWatchMap(a,b,(time-a.t)/(b.t-a.t),miniGap)
}

// Perspective views have their own projection and motion model. Sample that
// model inside the received interval, without running the commentary reader.
export function watchScene(win,canvas,miniature,pointing) {
  const clock=miniClock(win,canvas)
  const courtTime=courtClock(win,canvas)
  let last, displayed
  function reset() {
    clock.reset()
    courtTime.reset()
    last=displayed=null
  }
  function show(mode,view,courtFrame) {
    const {cue,t,smooth}=view
    const court=cue.sport==='basketball' || cue.sport==='tennis'
    const sampleAt=courtFrame?.t ?? cue.board?.time ?? cue.t
    const known=court ? courtKnown(cue) : Math.max(cue.at ?? 0, cue.board?.time ?? 0)
    const changed=courtFrame && (cue.board?.screen
      ? courtFrame.status!=='unmapped' || cue.scene!=='image/'+courtFrame.scene
      : courtFrame.status!=='play' || cue.scene!==courtFrame.scene)
    const field = smooth && view.playing && !view.reduced && !view.replay && view.samples &&
      cue.sport==='soccer' && ['tilt','follow','real'].includes(mode) && cue.t===t
    let prior, marks, verified = false, checking = !!(field && teamCheck(cue))
    const draw=time=>{
      displayed=time
      let drawTactics=view.drawTactics
      // Select the entire callback, including its camera anchors.
      if (drawTactics && !view.replay && cue.sport==='soccer' && time<cue.at)
        drawTactics=prior && time>=prior.at ? prior.drawTactics : undefined
      if (drawTactics && !view.replay && cue.sport!=='soccer' && (changed || time<known))
        drawTactics=marks?.findLast(mark=>mark.at<=time)?.drawTactics
      let pointed=view.replay || changed ? null : pointing()
      if(court && pointed && time<courtKnown(pointed.origin ?? cue)) pointed=null
      if (checking) drawTactics=pointed=null
      const caption = miniature(canvas,mode,{...view,t:time,receivedAt:t,verified,checking,drawTactics,pointed})
      if (caption) drawTactics?.presented?.()
      return caption
    }
    // Replay frames are already paced by the shared 2D/3D replay clock.
    if (view.replay) {
      if (last) reset()
      return draw(t)
    }
    // Only the direct soccer feed can verify image-space samples without a
    // commentary board. Keep the waiting cue and all annotations separate.
    const sparse = smooth && view.samples && cue.sport==='soccer' && !cue.board &&
      cue.wait==='경기장 기준점 부족' && cue.scene!=null && !cue.obscured && !cue.gapped &&
      !cue.delayed && !cue.leadIn && cue.t===t
    if (sparse) {
      const same = last?.sparse && last.mode===mode && last.cue.scene===cue.scene &&
        last.cue.period===cue.period && last.cue.matchToken===cue.matchToken && last.cue.revision===cue.revision
      if (same && t===last.t) return last.sparse(displayed)
      const delta = same && t>last.t && view.samples(last.cue,cue,view.focus) ? t-last.t : 0
      const displayCue = delta ? {...cue,sparseUntil:t} : cue
      const picture = time => {
        displayed=time
        return miniature(canvas,mode,{...view,t:time,receivedAt:t,pointed:null,drawTactics:null,
          cue:displayCue})
      }
      last={cue,t,mode,sparse:picture}
      const caption=clock.present(t,delta,f=>picture(t-delta*(1-f)),!!delta)
      if (!caption) reset()
      return caption
    }
    // Baseball receives a separate delayed stream from LiveScene, including
    // new frames while the scoreboard clock stands still.
    if(!smooth || cue.sport==='baseball' || (!cue.board && !checking) || cue.obscured || cue.gapped || changed ||
       (court && (sampleAt>t+1e-7 || t-sampleAt>.34)) ||
       cue.delayed || cue.leadIn || cue.scene==null) {
      reset()
      return draw(t)
    }
    const same=last && last.samples===!!view.samples && mode===last.mode &&
      (sameCamera(last.cue,cue) || (field && sameTeamCheckScene(last.cue,cue))) &&
      (!court || courtFrame?.attack===last.attack) &&
      (cue.sport!=='soccer' || last.cue.matchToken===cue.matchToken)
    const dt=same ? t-last.t : 0
    const continuing=same && cue.sport==='soccer' && view.drawTactics && last.drawTactics && sameMovement(last.cue,cue)
    const repeated=same && dt===0 && last.sampleAt===sampleAt && last.cue.board?.time===cue.board?.time &&
      (!court || (last.drawTactics===view.drawTactics && last.cue.key===cue.key && last.known===known))
    if(repeated && (view.samples || cue.sport!=='soccer' || continuing || (!last.cue.group && !cue.group))) {
      if (continuing) prior=last.prior
      verified=last.verified
      checking=last.checking
      marks=last.marks
      return draw(displayed)
    }
    // The court playhead can advance several times during a single commentary
    // sample. Reusing a fresh observation is safe within the same camera shot.
    const connected=same && (court
      ? sampleAt>=last.sampleAt && sampleAt-last.sampleAt<=.34
      : frameGap(last.cue,cue,.34))
    const path=view.samples && same && dt>0 &&
      livePath(view.samples,view.focus,last.cue,cue,field)
    const delta=view.samples ? (path ? dt : 0) : dt>0 && dt<=miniGap && connected ? dt : 0
    if (delta && continuing) prior={at:last.cue.at,drawTactics:last.drawTactics}
    // Several short updates can arrive before the previous drawing is due.
    // Retain only dated versions of the same play within the display buffer.
    if (delta && court && view.drawTactics && last.drawTactics &&
        cue.key && cue.key===last.cue.key && cue.side===last.cue.side) {
      marks=(last.marks || []).filter(mark=>mark.at<last.known)
      marks.push({at:last.known,drawTactics:last.drawTactics})
      while(marks.length>1 && marks[1].at<=t-.32) marks.shift()
    }
    verified=!!path
    if (path && field) checking=path.some(teamCheck)
    last={cue,t,mode,verified,checking,samples:!!view.samples,drawTactics:view.drawTactics,prior,marks,known,sampleAt,attack:courtFrame?.attack}
    const caption=court ? courtTime.present(t,delta,draw) : clock.present(t,delta,f=>draw(t-delta*(1-f)),!!path)
    if(!caption) {
      reset()
      if(delta)return draw(t)
    }
    return caption
  }
  return {show,reset}
}

export function watchRadar(win,canvas,follow=()=>false,pointed=()=>null,automatic=()=>true) {
  const frame=pitchFraming()
  let crop=null, held=false
  const advance=mapFlow()
  let shown=null, flow, close=false
  const draw = (cue, highlight=false) => {
    shown={cue,highlight,id:pointed()?.id,width:canvas.width,height:canvas.height}
    drawWatchMap(canvas, cue, {
      flow, highlight, area: cue.tacticArea || (close ? screenCrop(cue.board) : crop), pointed: highlight ? null : pointed()
    })
  }
  const clock=miniClock(win,canvas)
  let priorCrop
  let prior=null, previousAt, fixed=false
  let rows=[], running=false
  // The sentence can change while the picture stays the same.
  const repoint=()=>{
    if(shown && shown.id!==pointed()?.id)draw(shown.cue,shown.highlight)
  }
  let direct=false
  return function present(cue,playing,highlight=false,hold=false,samples,focus) {
    if (direct!==!!samples) {
      direct=!!samples
      prior=null
      clock.reset()
    }
    const camera=follow()
    if (camera!==close) {
      close=camera
      prior=null
      advance(null)
    }
    const reduced=win.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if(prior===cue && fixed && highlight)return repoint()
    const first=fixed?null:prior
    const continuous=playing && !reduced && !highlight && cue?.board && !cue.gapped &&
      !cue.obscured && !cue.delayed && !cue.leadIn
    // A repeat can change the sentence but must not restart the display clock.
    if(continuous && running && sameCamera(first,cue) &&
       (samples ? first.matchToken===cue.matchToken : !!first.drawTactics===!!cue.drawTactics &&
         (cue.drawTactics?.known == null || cue.drawTactics===first.drawTactics)) &&
       (cue.board.time??cue.t)===(first.board.time??first.t) && cue.t>=first.t &&
       cue.board.observedBoard?.time===first.board.observedBoard?.time)return repoint()
    if(!continuous)clock.reset()
    // As in the perspective view, pause the canvas already on screen.
    // Require the exact court sample, annotation, size and source instant.
    if (!playing && !highlight && !hold && !reduced && cue?.courtSample &&
        cue.courtSample===first?.courtSample && first.board.time===cue.t &&
        first.drawTactics===cue.drawTactics && shown?.cue.drawTactics===cue.drawTactics &&
        first.scene===cue.scene && first.revision===cue.revision &&
        shown.width===canvas.width && shown.height===canvas.height && shown.id===pointed()?.id) {
      running=false
      return
    }
    const resumed=held
    held=hold
    if (hold) {
      // Only the camera survives. No held point can seed a continuation,
      // ball flight, ownership ring or an interpolated player on return.
      prior=shown=null
      rows=[]
      running=false
      flow=advance(null)
      drawWatchMap(canvas,cue,{area:close ? screenCrop(cue.board) : crop,flow:{runs:[],ball:[]}})
      return
    }
    fixed=highlight
    prior=cue
    running=!!continuous
    if (!cue?.board) {
      rows=[]
      flow=advance(null)
      crop=frame(null)
      shown=null
      previousAt=undefined
      return
    }
    const at=win.performance.now()
    const measured=cue.board.observedBoard
    const before=first?.board?.observedBoard
    const source=measured ? {...cue,board:measured} : cue
    const stale=at-previousAt>1150
    previousAt=at
    if (stale || first?.board?.attack!==cue.board.attack) {
      advance(null)
      frame(null)
    }
    const compatible=measured
      ? before && sameCamera({...first,board:before},source) && measured.time>=before.time &&
        measured.time-before.time<=.34 && cue.board.time>=measured.time && cue.board.time-measured.time<=.34
      : !before
    const connected=first && !stale && compatible && running && !first.leadIn && !first.delayed &&
      cue.t-first.t<=.34
    const batch=samples && first && !stale && running && before && measured &&
      livePath(samples,focus,first,cue)
    const delta=samples ? (batch ? cue.t-first.t : 0) : connected ? frameGap(first,cue,miniGap) : 0
    const startCrop=priorCrop
    const target=frame(!highlight && !close && !reduced && automatic() ? source : null, resumed)
    priorCrop=target
    const path=advance(!highlight && (measured || running) ? source : null)
    // Live renderers have already resolved occlusions. Their display points
    // must never enter the raw history used to infer a missing player.
    if(!delta || measured)rows=[]
    if(!measured) {
      const row=observation(cue)
      rows=rows.filter(r=>r.time<row.time && row.time-r.time<=memory)
      rows.push(row)
    }
    const apply=batch ? f=>liveBoard(batch,first.t+delta*f) : delta && (measured ? f=>tweenWatchMap(first,cue,f,miniGap) : radarStep(rows,first,cue))
    const paint=f=>{
      flow=path
      crop=target
      if (f<1 && startCrop && target) {
        crop={live:true}
        for(const key of ['scale','left','top'])crop[key]=startCrop[key]+(target[key]-startCrop[key])*f
      }
      if (apply && f<1 && cue.drawTactics?.known != null) {
        const t = cue.board.time-delta*(1-f)
        draw({...cue,t,board:apply(f)},highlight)
      } else draw(!apply || (f===1 && measured) ? cue : {...cue,board:apply(f)}, highlight)
    }
    clock.present(cue.board.time??cue.t,delta,paint,!!batch)
  }
}

// Advancing the small board never touches media.currentTime. Read up to six
// seconds on demand. Opening a different play drops the previous frames.
export function motionBoard(win, $, describe, changed, picks=new WeakMap()) {
  const canvas=$('Still'), range=$('MotionAt'), play=$('MotionPlay'), pins=$('PinKey')
  let cue, frames=[], index=-1, token=null, area=null
  function stop() {
    if (token!=null) win.cancelAnimationFrame(token)
    token=null
    play.textContent='움직임 재생'
    play.setAttribute('aria-pressed','false')
  }
  let tracks=[]
  const selection=()=>tracks.find(p=>p.id===picks.get(cue))
  let preview=false
  function draw(i,playing=false){
    const frame=frames[i], end=!frames.length || i===frames.length-1
    const show=!!(playing && !end && frame?.preview!==undefined)
    if (index===i && preview===show) return
    index=i
    preview=show
    const board=show ? frame.preview : end && cue.board || frame?.board
    canvas.hidden=!board
    const caption = $('StillLabel')
    if (board) {
      const plot=track=>drawWatchMap(canvas,{...cue,board},{annotate:end,area,track})
      const marked=plot(selection())
      if(end)choosePlayer(pins,cue,marked,tracks,picks,plot)
      else pins.replaceChildren()
      caption.textContent=end ?
        [measuredGap(board)?.text,area && '근접 '+area.scale+'배',cue.mapLabel || '확인 당시 위치',board.option && !board.overlay && '점선은 제안'].filter(Boolean).join(' · ') :
        '당시 움직임 · 느린 재생'
    } else {
      caption.textContent=''
      pins.replaceChildren()
    }
    range.value=String(i)
    const stamp=frame?describe(frame.t):''
    range.setAttribute('aria-valuetext',stamp)
    $('MotionTime').textContent=stamp
    changed()
  }
  play.addEventListener('click',()=>{
    if (token!=null) {
      stop()
      return draw(index)
    }
    if (frames.length < 2) return
    const smooth=!win.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    draw(index===frames.length-1 ? 0 : index,smooth)
    const first=frames[index].t
    const begin=win.performance.now()
    const step=now=>{
      if (!canvas.isConnected) return stop()
      const t=first+Math.max(0,now-begin)*.00065
      let i=index
      while (i<frames.length-1 && frames[i+1].t<=t) i++
      draw(i,smooth)
      if (i===frames.length-1) stop()
      else {
        if(smooth){
          const onScreen=f=>f.preview===undefined ? f : {...f,board:f.preview}
          const a=onScreen(frames[i]), b=onScreen(frames[i+1])
          const alpha=(t-a.t)/(b.t-a.t)
          if(alpha>0 && alpha<1) {
            const board=tweenWatchMap({...cue,...a},{...cue,...b},alpha)
            if (board!==b.board)drawWatchMap(canvas,{...cue,board:{...board,time:t}},{area,track:selection()})
          }
        }
        token=win.requestAnimationFrame(step)
      }
    }
    token=win.requestAnimationFrame(step)
    play.textContent='멈추기'
    play.setAttribute('aria-pressed','true')
  })
  range.addEventListener('input',()=>{
    if(!frames.length)return
    stop()
    draw(+range.value)
  })
  return {
    get reviewing(){return index>=0 && index<frames.length-1},
    zoom(focus){
      if(!cue)return
      stop()
      const at=index
      index=-1
      area=focus
      draw(at)
    },
    show(c,history=[],focus=null){
      area=focus
      stop()
      cue=c
      index=-1
      const until=c?.captured ?? c?.t
      frames=history.filter(f=>f.t<=until && f.t>=until-6.001 && f.board)
      if (frames.length<3 || frames.at(-1).t-frames[0].t<.2) frames=[]
      tracks=playerTracks(c,frames)
      $('Motion').hidden=!frames.length
      range.max=String(Math.max(0,frames.length-1))
      if(c)draw(Math.max(0,frames.length-1))
      else {
        canvas.hidden=true
        pins.replaceChildren()
        $('StillLabel').textContent=$('MotionTime').textContent=''
        range.removeAttribute('aria-valuetext')
      }
    }
  }
}

// Keep just the board a viewer saw, with no reference to a recording,
// editable match or future observations.
export function questionBoard(cue){
  const {board,sport,t,scene,period,sides,phase,side,mapLabel}=cue
  if(!board || !Number.isFinite(board.time) || board.time>t+.00001 ||
      t-board.time>.4 || !board.size || !sport || !sides?.length)return
  const copy={board,sport,t,scene,period,sides,phase,side,mapLabel}
  return typeof structuredClone==='function' ? structuredClone(copy) : JSON.parse(JSON.stringify(copy))
}
export function sameField(before,cue){
  const a=before?.board,b=cue.board
  return !!(a && b && before.sport===cue.sport && before.scene===cue.scene &&
    before.period===cue.period && a.segment===b.segment && !!a.screen===!!b.screen &&
    a.size[0]===b.size?.[0] && a.size[1]===b.size?.[1] && a.time<b.time &&
    b.time<=(cue.captured??cue.t)+.00001 && (cue.captured??cue.t)-b.time<=.4)
}

function rallyOverlay(cue,prior) {
  const a=prior?.board, b=cue.board
  if(!sameField(prior,cue) || b.screen || b.size[0]!==23.77 || b.size[1]!==10.97)return
  const first=a.contact, next=b.contact
  if(!first || !next || !first.to || first.to!==next.from || first.side===next.side ||
      !first.side || !next.side || first.received!==next.sent ||
      !(first.sent<first.received && first.received<=a.time && a.time<=cue.reply.at &&
        cue.reply.at<next.received && next.received<=b.time && next.received<=cue.at))return
  const path=a.passes?.[0], back=b.passes?.[0]
  const inside=p=>pointOK(p) && p[0]>=-5.6 && p[0]<=b.size[0]+5.6 &&
    p[1]>=-2.85 && p[1]<=b.size[1]+2.85
  if(path?.length!==2 || back?.length!==2 || !path.every(inside) || !back.every(inside) ||
      gap(path[1],back[0])>.0001)return
  const across=([p,q])=>(p[0]-b.size[0]/2)*(q[0]-b.size[0]/2)<0
  if(!across(path) || !across(back))return
  return {...cue,board:{time:b.time,size:b.size,players:[],pins:[],rally:[...path,back[1]]},
    mapLabel:`하늘색 · ${first.title} / 노란색 · ${next.title} / 흰 점 · 그 사이 타점`}
}

// Build a separate diagram, never a combined "live" board. The players
// may have moved. Only the paths and their participants are compared.
export function routeOverlay(cue) {
  const b=cue?.board, q=cue?.reply, d=q?.delivery
  const prior=q?.before, a=prior?.board
  if(cue?.sport==='tennis')return rallyOverlay(cue,prior)
  if(!b || !a || !d || !sameField(prior,cue) || b.screen || b.option)return
  const basketball=cue.sport==='basketball'
  if(basketball){
    if(b.size[0]!==28 || b.size[1]!==15 || d.step!==1 || a.option?.length!==2 ||
        b.owner!==d.to || !Number.isFinite(d.nearest) || d.nearest<0)return
  }else if(cue.sport!=='soccer' || b.size[0]!==105 || b.size[1]!==68 || !a.measured)return
  if(![1,2].includes(d.step) || !b.passes || b.passes.length<d.step ||
      !cue.side || d.side!==cue.side || prior.side!==d.side ||
      !(a.time<=q.at && q.at<=d.contact+.0001 && d.contact<d.received &&
        d.received<=b.time+.0001 && d.received<=cue.at+.0001 && b.time<=cue.t+.0001))return
  const option=a.option
  if(![2,3].includes(option?.length))return
  const actors=[a.owner,...(a.pins||[]).filter(p=>p.kind==='option').map(p=>p.id)]
  if(actors.length!==option.length || new Set(actors).size!==actors.length ||
      d.step>=actors.length || actors[d.step-1]!==d.owner || d.to===d.owner ||
      Boolean(d.matched)!==(actors[d.step]===d.to))return
  const player=(board,id)=>board.players?.find(p=>p.id===id && p.side===d.side && !p.unstable)
  const plan=actors.map(id=>player(a,id))
  if(plan.some(p=>!p))return
  const inside=p=>pointOK(p) && p[0]>=0 && p[0]<=b.size[0] && p[1]>=0 && p[1]<=b.size[1]
  const passes=b.passes.slice(-d.step)
  if(!option.every(inside) || passes.some(path=>path?.length!==2 || !path.every(inside)))return
  // Use a measured reception only when the receiver has since left
  // the board. A conflicting colour or an unstable current ID still vetoes it.
  let receiver=player(b,d.to)
  if(!receiver && !basketball && !b.players?.some(p=>p.id===d.to)) {
    const r=d.receipt, end=passes.at(-1)[1]
    if(r?.at===d.received && r.id===d.to && r.side===d.side && inside(r.xy) &&
        Math.hypot(r.xy[0]-end[0],r.xy[1]-end[1])<.001)receiver=r
  }
  if(!receiver)return
  const moves=d.carried ? b.moves?.slice(0,1) : []
  if(d.carried && (!moves?.[0] || moves[0].length<2 || !moves[0].every(inside)))return
  const name=p=>p.label || 'T'+p.id
  const path=players=>players.map(name).join(' → ')
  const seen=[...plan.slice(0,d.step),receiver]
  return {...cue, board:{time:b.time,size:b.size,players:[],pins:[],overlay:true,option,passes,moves},
    mapLabel:'하늘색 점선 · 제안 '+path(plan)+' / 노란 실선 · 실제 '+path(seen)+
      (moves.length?(basketball?' / 초록 · 공을 지니고 이동':' / 초록 · 공을 몰고 이동'):'')}
}

// A pair uses one fixed crop. Never centre the two moments independently:
// that removes exactly the relative movement the viewer is comparing.
export function comparisonArea(cue) {
  const earlier=cue?.approach || cue?.reply?.before || cue?.closeContest?.start
  if(cue?.sport!=='soccer'||!cue.board || cue.board.screen)return null
  const goalOnly=!earlier && [0,105].includes(cue.goalLine) && cue.board.time===cue.t
  if(!goalOnly && !sameField(earlier,cue))return null
  const [w,h]=cue.board.size
  if(w!==105 || h!==68)return null
  const points=[]
  for(const {board:b} of (goalOnly?[cue]:[earlier,cue])){
    const ids=new Set((b.pins||[]).map(p=>p.id))
    for(const p of b.players||[])if(ids.has(p.id))points.push(p.xy)
    if(b.ball)points.push(b.ball)
    for(const path of [b.option,b.trail,...(b.moves||[]),...(b.passes||[]),...(b.lines||[])]) {
      if(path)points.push(...path)
    }
  }
  if(points.length<2 || !points.every(pointOK))return null
  if(cue.approach || goalOnly) {
    const goal=cue.goalLine ?? (points[0][0]<w/2?0:w)
    points.push([goal,h/2-4],[goal,h/2+4])
  }
  const x=points.map(p=>p[0]),y=points.map(p=>p[1])
  for(const sample of [earlier,cue]){
    const range=sample && measuredGap(sample.board)
    if(range)(range.axis?y:x).push(range.lo,range.hi)
  }
  return focusArea(x,y,w,h)
}

export function tacticArea(play) {
  const points = [...play.passes, ...play.moves, ...play.lines].flat()
  return {live:true, ...focusArea(points.map(p => p[0]),points.map(p => p[1]),105,68)}
}

// A fixed lens for the entire clip keeps both the recorded ball and the
// route in view. Tennis contacts can be outside the painted court.
export function replayArea({still, rows, play}) {
  const [w,h] = still.board.size
  const tennis = still.sport === 'tennis'
  const width = w + (tennis ? 11.2 : 0), height = h + (tennis ? 5.7 : 0)
  const points = [...play.passes,...play.moves,...play.lines].flat()
  for (const {board} of [...rows,still]) if (pointOK(board.ball)) points.push(board.ball)
  const x = points.map(p=>p[0]), y = points.map(p=>p[1])
  const dx = Math.max(...x)-Math.min(...x), dy = Math.max(...y)-Math.min(...y)
  // Leave room for marker radii and arrowheads at either end.
  const scale = Math.floor(10*Math.min(2.5,.88*width/dx,.88*height/dy))/10
  const base = still.sport === 'soccer' ? {live:true} : {review:true}
  if (!(scale > 1)) return base
  const offset = (axis,size,span) => {
    const center = (Math.max(...axis)+Math.min(...axis))/2
    const margin = (span-size)/2
    const low = -margin + span/(2*scale), high = size-low
    return Math.max(low,Math.min(high,center))-size/(2*scale)
  }
  return {...base,scale,left:offset(x,w,width),top:offset(y,h,height)}
}

function focusArea(x,y,w,h) {
  const l=Math.min(...x),r=Math.max(...x),t=Math.min(...y),d=Math.max(...y)
  if(l<0||r>w||t<0||d>h)return null
  const scale=Math.floor(10*Math.min(2.5,w/(r-l+13),h/(d-t+13)))/10
  if(scale<1.35)return null
  const offset=(low,high,size)=>Math.min(size-size/scale,Math.max(0,(low+high-size/scale)/2))
  return {scale,left:offset(l,r,w),top:offset(t,d,h)}
}

// A pair can show a goal approach, the outcome of a spectator question
// or simply two points in a visible change of spacing.
export function comparisonStart(cue) {
  // Independent observations, not successive points on a path.
  if(cue?.repeat?.before)return {before:cue.repeat.before, first:'지난번',last:'이번'}
  if (cue?.closeContest && sameField(cue.closeContest.start,cue))
    return {before:cue.closeContest.start, first:'직전',last:'경합'}
  if (cue?.approach) return { before:cue.approach, first:'접근', last:'골문 앞' }
  if (cue?.reply?.before) return { before:cue.reply.before, first:'처음', last:'결과' }
  if (cue?.imageBefore?.board?.screen && sameField(cue.imageBefore,cue))
    return { before:cue.imageBefore, first:'처음', last:'해설 시점' }
  return {}
}

export function deskComparison(panel,cue,describe,area=null,overlay=null) {
  const {before,first,last}=comparisonStart(cue)
  panel.replaceChildren()
  panel.hidden=!before
  if(!before)return
  const doc=panel.ownerDocument
  const views=overlay ? [[overlay,'경로 비교']] : [[before,first],[cue,last]]
  for(const [at,label] of views){
    const node=doc.createElement('figure')
    const canvas=doc.createElement('canvas')
    const moment=doc.createElement('figcaption')
    const key=doc.createElement('small')
    canvas.width=456
    canvas.height=296
    const time=(overlay?describe(before.board.time)+' → ':'')+describe(at.board.time)
    moment.textContent=[label,time,measuredGap(at.board)?.text || at.phase,area && '근접 '+area.scale+'배'].filter(Boolean).join(' · ')
    const notes=drawWatchMap(canvas,at,{annotate:true,area})
    const marks=notes.map(n=>n.number+' '+n.title+' '+n.name)
    if(overlay)marks.push(overlay.mapLabel)
    else if(at.board.option)marks.push('점선은 제안')
    key.textContent=marks.join(' · ')
    key.hidden=!key.textContent
    canvas.setAttribute('aria-label',moment.textContent+' 당시 전술판')
    node.append(moment,canvas,key)
    panel.append(node)
  }
}

// Build these only on demand. A track ends at a gap, change of projection,
// ambiguous identification or impossible movement, never at a later sighting
// of the same number. Lengths here are endpoint separations, not mileage.
const metres=n=>n.toFixed(1)+'m'
// The tops and heights come from the current camera picture. During a
// crossing a truncated box can have a plausible ground point and shirt
// colour, while the torso almost coincides with a different player's.
function crowded(b,p) {
  if(!Number.isFinite(b.aspect) || !p.spot || !(p.spotHeight>0))return false
  return b.players.some(q=>{
    if(q===p || !q.spot || !(q.spotHeight>0))return false
    const height=(p.spotHeight+q.spotHeight)/2
    const dx=(p.spot[0]-q.spot[0])*b.aspect
    if(Math.abs(dx)>.45*height)return false
    const dy=p.spot[1]-q.spot[1], dh=p.spotHeight-q.spotHeight
    return Math.hypot(dx,dy+dh)<.45*height || Math.hypot(dx,dy+dh/2)<.36*height
  })
}

// A player can run near a marker without either identity disappearing.
// Once two overlapping detections turn into one (or split) the surviving
// number alone cannot identify which of them the sentence referred to.
export function labelOverlap(board,p,prior) {
  function risk(b,actor,other,lostOnly) {
    if(!b?.aspect || !actor?.spot || !(actor.spotHeight>0))return false
    return b.players.some(q=>{
      if(q.id===actor.id || !q.spot || !(q.spotHeight>0))return false
      const h=(actor.spotHeight+q.spotHeight)/2
      const x=Math.abs(actor.spot[0]-q.spot[0])*b.aspect
      const width=(actor.spotWidth+q.spotWidth)*b.aspect/2
      if(x>=.6*h)return false
      // A very narrow, already separate detection can drop off the edge
      // without merging with the person we were following.
      const separate=width>0 && x>=.85*width
      if(separate && Math.min(actor.spotWidth,q.spotWidth)*b.aspect<.17*h)return false
      const y=actor.spot[1]-q.spot[1], dh=actor.spotHeight-q.spotHeight
      const feet=Math.hypot(x,y+dh), middle=Math.hypot(x,y+dh/2)
      if(!lostOnly && !separate && (feet<.35*h || middle<.30*h))return true
      return other && Math.min(feet,middle)<.6*h && !other.players.some(r=>r.id===q.id)
    })
  }
  // At six observations a second, a crossing can happen entirely
  // between pictures. Compare relative torso locations so a pan alone
  // does not look like two players trading places.
  const was=prior?.players.find(q=>q.id===p.id)
  if(board.aspect>0 && was?.spot && p.spot && prior.aspect===board.aspect && prior.time<board.time &&
    board.time-prior.time<=.36 && board.players.some(q=>{
      if(q.id===p.id || !q.spot)return false
      const dx=(p.spot[0]-q.spot[0])*board.aspect
      const h=(p.spotHeight+q.spotHeight)/2
      if(!h || Math.abs(dx)>1.3*h)return false
      const old=prior.players.find(r=>r.id===q.id)
      if(!old?.spot)return false
      const x0=(was.spot[0]-old.spot[0])*prior.aspect
      if(x0*dx>=0)return false
      const crossing=x0/(x0-dx)
      const y0=was.spot[1]-old.spot[1]+(was.spotHeight-old.spotHeight)/2
      const y1=p.spot[1]-q.spot[1]+(p.spotHeight-q.spotHeight)/2
      return Math.abs(y0+(y1-y0)*crossing)<.35*h
    }))return true
  return risk(board,p,prior,false) ||
    risk(prior,prior?.players.find(q=>q.id===p.id),board,true)
}

export function samePlayer(frame,actor,sport) {
  const b=frame.board
  const found=b.players.filter(p=>p.id===actor.id)
  const p=found[0]
  if(found.length!==1 || p.unstable || p.side!==actor.side || p.label!==actor.label || !pointOK(p.xy))return
  if(sport==='soccer' && crowded(b,p))return
  const [x,y]=p.xy,[w,h]=b.size
  const extended=sport==='tennis'
  const mx=extended?5.6:0,my=extended?2.85:0
  if(x>=-mx && y>=-my && x<=w+mx && y<=h+my)return p
}

// Follow the person a sentence named from the picture it was read from. They
// have to stay the same visible person, with no gap a new number could fill.
// Once that is broken only a new reading can bring the ring back.
export function followPointed(named,origin,cue,previous) {
  if(!named || !cue || cue.t<origin.t-.0001)return null
  if(named.role)
    return origin.scene===cue.scene && origin.period===cue.period && origin.plate===cue.plate ? {...named,shown:true} : null
  const same=previous?.id===named.id && previous.origin===origin
  if(same && previous.lost)return previous
  const from=origin.board?.players?.find(p=>p.id===named.id)
  const last=same ? previous : {...named,origin,actor:from,xy:from?.xy,t:origin.t,board:origin.board}
  const lost={id:named.id,origin,lost:true,shown:false}
  if(!from?.side || from.side==='?' || !(cue===origin || sameCamera(origin,cue)))return lost
  const who=samePlayer(cue,from,cue.sport)
  const elapsed=cue.t-last.t
  if(!who || who.estimated || who.outside)return elapsed>.36 ? lost : {...last,shown:false}
  if(elapsed>.36 || gap(last.xy,who.xy)>(cue.board.screen ? .24+elapsed*5 : .75+elapsed*13) ||
     cue.sport==='soccer' && last.board!==cue.board && labelOverlap(cue.board,who,last.board))return lost
  // "공을 가진 선수" stays the same person while a pass is in the air. It is no
  // longer true as soon as somebody else has the ball.
  const owner=cue.board.owner
  return {...last,xy:who.xy,t:cue.t,board:cue.board,shown:!named.holding || owner==null || owner===named.id}
}

function playerPath(c,rows,actor) {
  const steps=[]
  const speed=c.sport==='soccer' ? 12 : 10
  for(let i=rows.length-1;i>=0;i--) {
    const f=rows[i],p=samePlayer(f,actor,c.sport)
    if(!p)break
    const next=steps.at(-1),end=steps[0]
    if(next && (gap(next.xy,p.xy)>speed*(next.t-f.t)+.55 ||
        gap(end.xy,p.xy)>speed*(end.t-f.t)+.7))break
    steps.push({t:f.t,xy:p.xy})
  }
  return steps.reverse()
}

function describePlayer(c,rows,p,points) {
  const [w,h]=c.board.size
  const a=points[0],z=points.at(-1)
  const span=z.t-a.t,delta=gap(a.xy,z.xy)
  const dx=z.xy[0]-a.xy[0]
  const home=c.sport==='soccer' && c.direction?.home
  const forward=home && (p.side==='H'?1:p.side==='A'?-1:0)*home*dx
  const wide=Math.abs(z.xy[1]-h/2)-Math.abs(a.xy[1]-h/2)
  const net=q=>Math.abs(q[0]-w/2)
  const toward=net(a.xy)-net(z.xy)
  const farthest=Math.max(...points.map(f=>gap(f.xy,a.xy)))
  const fromEnd=delta>.75?metres(delta):null
  let words
  if(c.sport==='tennis' && Math.abs(toward)>1.25 && Math.abs(toward)>=Math.abs(wide))
    words=toward>0?'네트에 '+metres(toward)+' 더 다가왔어요.':'네트에서 '+metres(-toward)+' 더 물러섰어요.'
  else if(Math.abs(forward)>2 && Math.abs(forward)>=Math.abs(wide))
    words=(forward>0?'공격 방향으로 ':'자기 골문 쪽으로 ')+metres(Math.abs(forward))+' 이동했어요.'
  else if(Math.abs(wide)>1.4 && Math.abs(wide)>Math.abs(dx))
    words=wide>0?'바깥으로 '+metres(wide)+' 더 벌렸어요.':'중앙에 '+metres(-wide)+' 더 가까워졌어요.'
  else if(farthest>=2 && delta<farthest*.36)words='자리를 옮겼다가 출발한 곳 근처로 돌아왔어요.'
  else if(!fromEnd && farthest<=1)words='같은 자리를 지켰어요.'
  else words='처음 위치와 지금 위치는 '+metres(delta)+' 떨어져 있어요.'
  let context,rival
  const change=(title,x,y)=>title+' '+x.toFixed(1)+' → '+metres(y)
  if(c.sport==='tennis')context=change('네트까지',net(a.xy),net(z.xy))
  else {
    const rivals=c.board.players.filter(q=>q.side!==p.side && c.sides.some(s=>q.side===s.id) && pointOK(q.xy))
    const q=rivals.sort((u,v)=>gap(u.xy,z.xy)-gap(v.xy,z.xy))[0]
    if(q && gap(q.xy,z.xy)<=(c.sport==='soccer'?14:6)) {
      const tracks=playerPath(c,rows.slice(-points.length),q)
      if(tracks.length===points.length) {
        rival=q.id
        context=change('상대 '+(q.label??q.id)+' 간격',gap(a.xy,tracks[0].xy),gap(z.xy,q.xy))
      }
    }
  }
  return {rival,text:words,detail:['약 '+span.toFixed(1)+'초',context || '두 위치 사이 '+metres(delta),'위치 추정'].join(' · ')}
}

export function playerTracks(cue,history=[]) {
  const b=cue?.board
  const t=cue?.captured??cue?.t
  if(!b?.pins?.length || b.screen || b.relative || !['soccer','basketball','tennis'].includes(cue.sport) ||
     !Number.isFinite(b.time) || !Number.isFinite(t) || b.time>t+.00001 || t-b.time>.36 ||
     !cue.sides?.length || cue.scene==null)return []
  const rows=[{t:b.time,board:b,sport:cue.sport,scene:cue.scene}]
  for(let i=history.length-1;i>=0;i--){
    const f=history[i]
    if(f.t>=b.time-.00001)continue
    if(!f.board?.size || f.t<b.time-2.4001 || Math.abs((f.board.time??f.t)-f.t)>.001)break
    const row={sport:cue.sport,scene:cue.scene,...f}
    if(!frameGap(row,rows[0]))break
    rows.unshift(row)
  }
  if(rows.length<4 || b.time-rows[0].t<.59)return []
  const tracks=[],seen=new Set()
  for(const pin of b.pins){
    if(pin.id==null || seen.has(pin.id) || seen.size>=3)continue
    const actor=b.players.find(p=>p.id===pin.id)
    if(!actor || !cue.sides.some(s=>s.id===actor.side))continue
    seen.add(pin.id)
    const points=playerPath(cue,rows,actor)
    if(points.length<4 || b.time-points[0].t<.59)continue
    tracks.push({...pin,name:actor.label??String(actor.id),side:actor.side,points,...describePlayer(cue,rows,actor,points)})
  }
  return tracks
}

// The pinned moment owns the choice. Returning to it across layouts never
// follows an ID into a newer picture or a different game.
function choosePlayer(root,cue,notes,tracks,picks,paint){
  const doc=root.ownerDocument
  const el=(tag,text='')=>{
    const node=doc.createElement(tag)
    node.textContent=text
    return node
  }
  root.replaceChildren()
  const items=notes.length?notes:tracks
  const buttons=new Map(),description=el('div')
  description.className='sv-track-detail'
  description.setAttribute('aria-live','polite')
  function explain(active) {
    description.hidden=!active
    description.replaceChildren()
    for(const [id,button] of buttons)button.setAttribute('aria-pressed',String(active?.id===id))
    if(!active)return
    const club=cue.sides.find(s=>s.id===active.side)?.name
    description.append(el('strong',[club,active.name].filter(Boolean).join(' · ')),el('span',active.text),el('small',active.detail))
  }
  for(const note of items) {
    const track=tracks.find(p=>p.id===note.id)
    const item=el(track?'button':'span')
    if(note.number)item.append(el('b',String(note.number)))
    item.dataset.kind=note.kind||'player'
    item.append(note.title+' · '+note.name)
    if(track){
      buttons.set(note.id,item)
      item.type='button'
      item.title=note.name+' 선수 움직임 보기'
      item.addEventListener('click',()=>{
        const selected=picks.get(cue)===track.id?null:track
        if(selected)picks.set(cue,track.id)
        else picks.delete(cue)
        explain(selected)
        paint(selected)
      })
    }
    root.append(item)
  }
  if(buttons.size) {
    const title=el('small','선수별 움직임')
    title.className='sv-track-title'
    root.prepend(title)
    root.append(description)
    explain(tracks.find(p=>p.id===picks.get(cue)))
  }
}

export function deskPlayers(host,cue,motion,picks,caption='',area=null){
  host.replaceChildren()
  host.hidden=true
  if(!cue?.board?.pins?.length || !motion || cue.sport==='baseball')return
  const tracks=playerTracks(cue,motion(cue))
  const overview=caption && !cue.approach
  if(!tracks.length && !overview)return
  const doc=host.ownerDocument
  const key=doc.createElement('div'), board=doc.createElement('canvas')
  key.className='sv-track-key'
  board.width=456
  board.height=296
  board.hidden=true
  const show=track=>{
    board.hidden=!track && !overview
    if(board.hidden)return
    board.setAttribute('aria-label',track ? track.name+' 선수의 이동 경로':caption)
    drawWatchMap(board,cue,{annotate:true,track,area})
  }
  choosePlayer(key,cue,[],tracks,picks,show)
  show(tracks.find(p=>p.id===picks.get(cue)))
  if(caption) {
    const title=doc.createElement('strong')
    title.className='sv-track-title'
    title.textContent=caption
    host.append(title)
  }
  host.append(key,board)
  host.hidden=false
}
