// When registration fails, a pixel is still a pixel. Never place this board
// on the pitch, turn screen distances into metres, or emit match events.
import { frameIndex, playerOf, sideOf, skipped } from './match.mjs'
import { reviewedFrame } from './ball.mjs'
import { separated, visibleCrowd } from './spacing.mjs'

const team = (side) => side === 'H' || side === 'A'
const marker = (ed, id) => {
  const p = playerOf(ed, id)
  return [p.no && '#' + p.no, p.name].filter(Boolean).join(' ') || 'T' + id
}
const scale = (a, b) => (a.h + b.h) / 2
const depth = (a, b) => Math.abs(a.y - b.y) / scale(a, b)
const apart = (a, b) => Math.abs(a.x - b.x) / scale(a, b)

function observation(frame, ed, w, h) {
  const people = new Map()
  for (const p of frame.p) {
    const [id, , role, x, y, right, bottom] = p
    const side = sideOf(ed, p[1], id)
    if (!team(side) || role !== 'player') continue
    if (people.has(id)) return
    const height = bottom - y
    if (
      x < 0 ||
      y <= 0 ||
      right > w ||
      bottom >= h ||
      !(right > x) ||
      !(height >= Math.max(9, h * 0.023) && height < h * 0.32) ||
      right - x > height * 1.8 ||
      right - x < height * 0.11
    )
      continue
    const u = (x + right) / 2
    people.set(id, {
      id,
      side,
      x: u,
      y: bottom,
      h: height,
      w: right-x,
      xy: [(16 * u) / w, (16 * bottom) / w],
      spot: [u / w, y / h],
      spotHeight: height / h,
      spotWidth: (right-x) / w,
      label: marker(ed, id)
    })
  }
  const counts = { H: 0, A: 0 }
  for (const p of people.values()) counts[p.side]++
  if (!counts.H || !counts.A || counts.H > 10 || counts.A > 10 || people.size < 4) return
  const row = { frame, t: frame.t, people }
  const [x, y, confidence, method] = frame.b
  if (
    frame.ballReviewed ||
    !(x >= 0 && x < w && y >= 0 && y < h && confidence >= 0.2) ||
    ['air', 'flow', 'manual', 'coordinates'].includes(method)
  )
    return row
  row.ball = [(16 * x) / w, (16 * y) / w]
  const p = people.get(frame.owner)
  if (p && Math.hypot((p.x - x) / p.h, ((p.y - y) * 1.3) / p.h) <= 0.74) {
    row.near = p
  }
  return row
}

function series(record, ed, t, seconds, mapped = false) {
  const { frames, info, fps } = record
  const { sampleWidth: w, sampleHeight: h } = info || {}
  if (!(w >= 96 && h >= 96 && fps > 0) || record.projection?.method === 'coordinates') return []
  const index = frameIndex(frames, t),
    current = frames[index],
    rows = []
  let previous = t
  for (let i = index; i >= 0; i--) {
    const frame = frames[i]
    if (
      frame.t > t ||
      t - frame.t > seconds ||
      !!frame.map !== mapped ||
      frame.state !== 'play' ||
      frame.scene !== current.scene ||
      frame.period !== current.period ||
      previous - frame.t > 1.55 / fps ||
      skipped(ed, frame.t) ||
      [ed.skip, record.settings.skip].some((ranges) => ranges?.some(([a, b]) => a <= previous && b > frame.t))
    )
      break
    const item = observation(reviewedFrame(frame, ed), ed, w, h)
    if (!item) break
    rows.push(item)
    previous = frame.t
  }
  rows.reverse()
  // A stripe, shirt number or a brief overlap may spoil one sample. With
  // repeated conflicts keep the track for geometry but withhold any team
  // interpretation involving it. A manual team assignment takes precedence.
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i].frame.kitDoubts
    const b = rows[i - 1].frame.kitDoubts
    const c = rows[i - 2]?.frame.kitDoubts
    if (!a && !b) continue
    for (const id of [...(a || []), ...(b || [])]) {
      if (!c?.includes(id) && !(a?.includes(id) && b?.includes(id))) continue
      const p = rows[i].people.get(id)
      if (p && !team(playerOf(ed, id).side)) p.conflict = true
    }
  }
  if(rows.length)checkShirts(record,ed,index-rows.length+1,rows)
  return rows
}

// A loss of pitch registration is not a camera cut. Look back only for
// identity warnings. Never reuse mapped positions as image observations.
function checkShirts(record,ed,start,rows) {
  const {frames,fps}=record, first=rows[0].frame
  let begin=start
  while(begin>0){
    const f=frames[begin-1]
    if(first.t-f.t>2.1 || f.scene!==first.scene || f.period!==first.period ||
        f.state!=='play' || frames[begin].t-f.t>1.55/fps ||
        [ed.skip,record.settings.skip].some(rs=>rs?.some(([a,b])=>a<=first.t && b>f.t)))break
    begin--
  }
  const history=new Map()
  for(let i=begin;i<start+rows.length;i++) {
    const row=rows[i-start], f=row?.frame??frames[i]
    for(const [id,,role] of f.p){
      if(!history.has(id))history.set(id,{flags:[]})
      const track=history.get(id)
      if(role==='ref'||role==='keeper')track.roleAt=f.t
      if(f.kitDoubts?.includes(id)) {
        track.flags.push(f.t)
        if(f.t-track.flags.at(-3)<=1.2)track.repeated=f.t
        // One conflicting image is enough on return from an occlusion.
        if(i>begin && (track.last!==i-1 || (i>start && !rows[i-start-1].people.has(id))))
          track.returned=f.t
      }
      const p=row?.people.get(id)
      if(p && !p.conflict && (i-track.last>=3 || f.t-track.roleAt<=1.2 ||
          f.t-track.returned<=.62 || f.t-track.repeated<=.85 || f.t-track.flags.at(-3)<=1.2) &&
          !team(playerOf(ed,id).side))p.conflict=true
      track.last=i
    }
  }
}

function board(record, row) {
  const { sampleWidth: w, sampleHeight: h } = record.info
  const players = [...row.people.values()].map(({ id, side, spot, spotHeight, spotWidth, xy, label, conflict }) => ({
    id,
    side,
    xy,
    label,
    spot,
    spotHeight,
    spotWidth,
    unstable: !!conflict || !separated(row, id)
  }))
  return {
    time: row.t,
    period: row.frame.period,
    screen: true,
    size: [16, (16 * h) / w],
    aspect: w / h,
    players,
    ball: row.ball ?? null,
    trail: [],
    pins: [],
    option: null
  }
}

export function screenMotion(record, ed, cue) {
  const rows = series(record, ed, cue.board.time, 2.4, !!cue.board.fromProjection)
  if (rows.at(-1)?.frame.scene !== cue.scene) return []
  return rows.map((row) => {
    const value = board(record, row)
    if (cue.playStory?.links && row.t >= cue.start) {
      const path = cue.playStory.links.map(id => row.people.get(id)?.xy)
      if (path.every(Boolean)) value.lines = [path]
    } else if (cue.screenReading && cue.board.lines && row.t >= cue.start) {
      const { a, b } = cue.screenReading
      const p = row.people.get(a),
        q = row.people.get(b)
      const mate=cue.screenReading.kind==='angle' && row.people.get(cue.screenReading.mate)
      if (p && q) value.lines = mate?[[p.xy,mate.xy,q.xy,p.xy]]:[[p.xy,q.xy]]
    }
    return { t: row.t, board: value }
  })
}

// A partially overlapping shirt disappearing into this box (or emerging
// from it) can keep the old track number despite a change of identity.
function joined(here,other,id) {
  const p=here.people.get(id)
  for(const q of here.people.values()) {
    if(other.people.has(q.id))continue
    const dx=Math.abs(p.x-q.x)
    if(dx<.425*(p.w+q.w) && Math.hypot(dx,p.y-q.y)<.6*scale(p,q))return true
  }
  return false
}

function stable(rows, p) {
  let last, prior
  for (const row of rows) {
    const current = row.people.get(p.id)
    if (
      !current ||
      current.conflict ||
      current.side !== p.side ||
      current.h / p.h < 0.74 ||
      current.h / p.h > 1.34 ||
      !separated(row, p.id)
    )
      return false
    if (last && (Math.hypot(current.x - last.x, current.y - last.y) / scale(current, last) > 1.6 ||
        joined(row,prior,p.id) || joined(prior,row,p.id))) return false
    prior=row
    last = current
  }
  return true
}

const contactKey = p => `screen/${p.side}/${p.id}`

// Measure progress between two moving feet in the SAME picture, not between
// pixel locations on different pictures. Panning the camera past a stationary
// ball cannot by itself produce a traverse. We still cannot infer a touch.
function crossScreen(cue,rows,focus) {
  const last=rows.at(-1), b=last.near
  if(!b || rows.length<5 || rows.at(-2).near?.id!==b.id)return
  let finish=rows.length-2
  while(finish && rows[finish-1].near?.id===b.id)finish--
  if(last.t-rows[finish].t>.64)return
  let leave=finish-1
  while(leave>=0 && !rows[leave].near)leave--
  const a=rows[leave]?.near
  if(!a || a.id===b.id || rows[leave-1]?.near?.id!==a.id || finish-leave<2)return
  const path=rows.slice(leave-1)
  if(!stable(path,a) || !stable(path,b))return
  const visible=[]
  let axis, middle=false
  for(const row of path) {
    const {frame}=row
    if(frame.ballReviewed || ['flow','air','manual'].includes(frame.b[3]) ||
        (frame.owner!=null && frame.owner!==a.id && frame.owner!==b.id))return
    const p=row.people.get(a.id), q=row.people.get(b.id)
    const dx=q.x-p.x, dy=q.y-p.y
    const span=Math.hypot(dx,dy)
    const h=scale(p,q)
    if(span<1.8*h || Math.min(p.h,q.h)<.6*Math.max(p.h,q.h))return
    if(!axis)axis=[dx/span,dy/span]
    if(dx*axis[0]+dy*axis[1]<.86*span)return
    if(!row.ball)continue
    const x=frame.b[0]-p.x, y=frame.b[1]-p.y
    const ratio=(x*dx+y*dy)/(span*span)
    const previous=visible.at(-1)
    if(Math.abs(x*dy-y*dx)>h*span || ratio<-.25 || ratio>1.25 ||
        (previous && (ratio<previous.ratio-.16 || row.t-previous.t>.36)))return
    if(row.t<=rows[leave].t && ratio>.26 || row.t>=rows[finish].t && ratio<.74)return
    if(ratio>.27 && ratio<.73)middle=true
    visible.push({t:row.t,ratio})
  }
  if(!middle || visible.length<5 || visible.length<path.length*.72)return

  const same=a.side===b.side
  const defending=team(focus) && focus!==a.side
  const kind=same?'link':'contest'
  const phase=same?'동료 사이로 이동':'상대 발 앞의 공'
  const tone=defending===same?'caution':'good'
  const line=same ?
    defending?'상대 두 명 사이로 공이 갔어요. 먼저 공 옆에 있던 선수를 놓치면 다시 받겠죠?':
      '공이 동료 발 앞으로 갔네요. 처음 공 옆에 있던 선수가 다시 뛰어 주면 좋겠어요.':
    defending?'상대 쪽에 있던 공이 우리 선수 발 앞에 왔어요. 옆에서 누가 받쳐 줄까요?':
      '공이 상대 발 앞까지 갔어요. 가까운 선수가 바로 따라붙어 줘야겠죠?'
  const receiver=rows[finish].t
  let first=leave-1
  while(first && rows[first-1].near?.id===a.id && rows[first-1].near.side===a.side) first--
  const since=rows[first].t
  cue.start=path[0].t
  cue.side=defending?focus:a.side
  cue.key=`image-${kind}/${a.id}/${b.id}/${receiver}`
  cue.phase=phase
  cue[tone]=line
  cue.screenReading={kind,a:a.id,b:b.id,since:path[0].t,leave:rows[leave].t,arrive:receiver,seen:visible.map(p=>p.t)}
  cue.board.pins=[{id:a.id,title:'처음 공 옆'},{id:b.id,title:'지금 공 옆'}]
  cue.guide=same?'처음 공 옆에 있던 선수가 수비 뒤로 돌아 뛰면 공을 다시 받는 원투패스 기회가 생겨요.':
    '공을 사이에 둔 두 선수 뒤를 보세요. 뒤따라온 동료가 다음 공을 먼저 잡을 수 있어요.'
  cue.facts.unshift(`${a.label} 발 근처 → 두 선수 사이 → ${b.label} 발 근처 · ${visible.length}장 관측`,
    '두 선수 사이에서 공이 보인 위치를 비교했어요. 실제로 발에 닿았는지는 알 수 없어요.')
  cue.answers=[{key:contactKey(a),line,tone,since,start:rows[leave].t,topic:'두 선수 사이의 공',result:true}]
  return cue
}

// Players either side of the visible ball, at comparable apparent depth.
// This is a tactical choice to watch, not evidence of a successful press.
function twoSided(cue, recent, focus) {
  const last=recent.at(-1), a=last.near
  if(recent.some(r=>r.frame.b[2]<.24 || !['expert','zoom'].includes(r.frame.b[3])))return
  let i=recent.length-1
  while(i>0 && last.t-recent[i].t<.14)i--
  const run=recent.slice(i)
  const rivals=[...last.people.values()].filter(p=>p.side!==a.side && stable(run,p) && run.every(row=>{
    const q=row.people.get(p.id), c=row.near, sign=Math.sign(p.x-a.x)
    return (q.x-c.x)*sign>0 && (q.x-row.frame.b[0])*sign>0 &&
      q.h/c.h>=.72 && q.h/c.h<=1.4 && apart(q,c)>=.45 && apart(q,c)<=2.65 && depth(q,c)<=.45
  })).sort((p,q)=>apart(a,p)-apart(a,q))
  if(!rivals.length || apart(a,rivals[0])>1.6)return
  const left=rivals.find(p=>p.x<a.x), right=rivals.find(p=>p.x>a.x)
  if(!left || !right)return
  const narrower=(p,q)=>run.every(row=>{
    const near=row.people.get(p.id),far=row.people.get(q.id)
    return apart(row.near,near)<.65*apart(row.near,far) &&
      Math.abs(row.near.x-near.x)<.65*Math.abs(row.near.x-far.x)
  })
  const nearer=narrower(left,right)?-1:narrower(right,left)?1:0
  const wing=nearer<0?'왼쪽':'오른쪽'
  const defending=focus===left.side
  const phase='양옆의 견제', tone=defending?'good':'caution'
  const attack=nearer?`공 양옆에 상대가 있죠. 화면 ${wing}이 더 좁아 보여요. 동료가 뒤를 받쳐 줄까요?`:
    '공 양옆에 상대가 보여요. 혼자 끌기보다 뒤로 한번 내주면 어떨까요?'
  const press=nearer?`공 양옆을 잘 나눠 맡을 기회예요. 화면 ${wing}에 있는 선수가 먼저 붙을까요?`:
    '화면에서 공 양옆을 잘 잡았어요. 한 명이 붙을 때 다른 한 명은 길목을 볼까요?'
  const cover=nearer?`화면 ${wing}에서 먼저 붙고 반대편은 패스 길목을 맡으면 어때요?`:
    '공에서 더 먼 선수가 옆의 패스 길을 막는지 보세요.'
  const next='가까운 동료가 대각선으로 빠져 주면 둘 사이로 비집고 갈 필요가 없어요.'
  return {...cue,side:defending?left.side:a.side, start:recent[0].t, phase, key:'image-squeeze',
    prefer:tone,watchFor:{key:contactKey(a),tone,topic:phase,line:defending?press:attack},
    screenReading:{kind:'squeeze',a:a.id,b:left.id,rival:right.id,nearer,since:run[0].t},
    board:{...cue.board,pins:[{id:a.id,title:'공 근처'},
      {id:left.id,title:'왼쪽 견제'},{id:right.id,title:'오른쪽 견제'}]},
    duel:[
      {side:a.side,title:'짧게 내주기',why:'한 명이 공 쪽으로 나올 때 그 뒤로 동료가 돌아 나오면 길이 생겨요.'},
      {side:left.side,title:'압박 분담',why:'한 명은 공으로, 다른 한 명은 가까운 패스 길목으로 나눠 맡는 선택이에요.'}
    ],
    good:defending?press:undefined,
    caution:defending?'둘이 같이 뛰어들면 한 번의 패스에 두 명 다 뒤에 남을 수 있어요.':attack,
    next:defending?cover:next,
    facts:[`${a.label} 발 근처에 공이 ${recent.length}장 연속 보여요.`,
      `최근 ${run.length}장에서 화면 왼쪽 ${left.label}, 오른쪽 ${right.label}이 공의 양옆에 보였어요.`,
      ...cue.facts],
    guide:'세 선수의 화면상 위치로 예상한 선택이에요. 가로막힌 정도와 실제 압박 성공 여부는 판단하지 않아요.'}
}

function challenge(cue, rows, focus) {
  const latest = rows.at(-1),
    a = latest.near
  if (!a) return
  let from = rows.length - 1
  while (from > 0 && latest.t - rows[from].t < 0.29) from--
  const recent = rows.slice(from)
  if (
    recent.length < 3 ||
    latest.t - recent[0].t < 0.29 ||
    !recent.every((row) => row.near?.id === a.id && row.near?.side === a.side) ||
    !stable(recent, a)
  )
    return
  const squeeze=twoSided(cue,recent,focus)
  if(squeeze)return squeeze
  // Compare height-normalised offsets at similar depths. A player passing
  // behind the carrier may overlap their silhouette without being nearby.
  const pair = recent.slice(-2)
  const rivals = [...latest.people.values()]
    .filter((b) => {
      if (a.side === b.side || !stable(pair, b)) return false
      return pair.every((row) => {
        const p = row.people.get(a.id),
          q = row.people.get(b.id)
        return p.h / q.h >= 0.73 && p.h / q.h <= 1.38 && depth(p, q) <= 0.28 && apart(p, q) <= 1.3
      })
    })
    .sort((p, q) => apart(a, p) - apart(a, q))
  const b = rivals[0]
  if (!b) return
  const defending = focus === b.side
  cue.side = defending ? b.side : a.side
  cue.start = recent[0].t
  cue.phase = '공 근처 견제'
  cue.key = 'image-duel'
  cue.screenReading = { kind: 'duel', a: a.id, b: b.id, since: pair[0].t }
  cue.board.pins = [
    { id: a.id, title: '공 근처' },
    { id: b.id, title: '가까운 상대' }
  ]
  cue.guide = '상대가 공 쪽으로 붙으면 옆에 선 동료가 한 걸음 움직여 패스할 각도를 만들 수 있어요.'
  cue.facts.unshift(
    `${a.label} 발 근처에서 공을 ${recent.length}장 연속 확인했어요.`,
    `${b.label}도 비슷한 높이에서 나란히 보여요. T는 화면에서 붙인 추적 번호예요.`
  )
  cue.watchFor={key:contactKey(a),tone:defending?'next':'caution',topic:'공 근처 견제'}
  if (defending) cue.next = '우리 선수가 공 바로 옆에 보이죠. 뒤를 받쳐 줄 동료도 오는지 보세요.'
  else cue.caution = '화면에서 공 옆에 상대가 바짝 붙어 보이죠. 짧게 빼낼 각도가 날까요?'
  return cue
}

function carried(cue, rows, focus) {
  const last = rows.at(-1),
    a = last.near
  if (!a) return
  let start = rows.length - 1
  while (start > 0 && last.t - rows[start - 1].t <= 0.91 && rows[start - 1].near?.id === a.id) start--
  const path = rows.slice(start),
    first = path[0]
  if (path.length < 4 || last.t - first.t < 0.49 || !stable(path, a)) return
  // Subtract the movement of several other shirts. Divide each displacement
  // by a body-height scale at that instant to reject a pan or optical zoom.
  const votes = [[], []]
  let count = 0
  for (const p of last.people.values()) {
    if (p.id === a.id || !stable(path, p)) continue
    const offsets = path.map((row) => {
      const one = row.people.get(a.id),
        two = row.people.get(p.id)
      return (one.x - two.x) / scale(one, two)
    })
    ++count
    const dx = offsets.at(-1) - offsets[0],
      sign = Math.sign(dx)
    const half = offsets[Math.floor(offsets.length / 2)] - offsets[0]
    if (Math.abs(dx) < 0.68 || half * sign < 0.14 || Math.abs(half) > Math.abs(dx) + 0.16) continue
    if (offsets.some((v, i) => i && (v - offsets[i - 1]) * sign < -0.32)) continue
    votes[dx > 0 ? 1 : 0].push(p.id)
  }
  const reference = votes[0].length > votes[1].length ? votes[0] : votes[1]
  if (reference.length < 3 || reference.length < count * 0.6) return
  cue.side = team(focus) ? focus : a.side
  cue.start = first.t
  cue.phase = '발밑의 공'
  cue.key = 'image-carry'
  cue.watchFor={key:contactKey(a),tone:'next',topic:'발밑의 공'}
  cue.screenReading = { kind: 'carry', a: a.id, reference, since: first.t }
  cue.board.pins = [{ id: a.id, title: '공 근처' }]
  cue.facts.unshift(
    `${a.label} 발 가까이에서 공을 ${path.length}장 연속 확인했어요.`,
    `${(last.t - first.t).toFixed(1)}초 동안 다른 선수 ${reference.length}명과 비교한 위치도 바뀌었어요.`
  )
  cue.guide = '한 선수가 공을 몰면서 수비를 끌어내면 옆에 있는 동료에게 길이 생길 수 있어요.'
  cue.next =
    cue.side === a.side
      ? '공이 계속 같은 선수 발밑에 보이죠. 직접 몰고 갈까요, 옆으로 내줄까요?'
      : '상대 발밑에 공이 계속 보이네요. 누가 먼저 나가서 길을 막을까요?'
  return cue
}

// Locate one opposing shirt along the horizontal span of two teammates.
// Ratios cancel a pan or uniform zoom. Also require the actual image gap,
// in units of apparent player height, to change in the same direction.
function laneSamples(path, left, right, inside) {
  const samples = []
  for (const row of path) {
    const a = row.people.get(left.id), b = row.people.get(right.id), p = row.people.get(inside.id)
    if (a.x >= b.x || apart(a,b) < 2.1 || apart(a,b) > 10 || depth(a,b) > .93 ||
        a.h/b.h < .67 || a.h/b.h > 1.5) return
    const u = (p.x - a.x)/(b.x - a.x)
    const h = p.h/(a.h + (b.h - a.h)*u)
    if (u < .05 || u > .95 || h < .72 || h > 1.39 ||
        Math.abs(p.y - a.y - (b.y - a.y)*u) > .37*p.h ||
        Math.min(apart(p,a),apart(p,b)) < .42) return
    samples.push({ u, a, b, p })
  }
  return samples
}

// The middle player may stay in the middle because the two gaps are
// changing together. Check both the raw image and the height-normalised
// distances. Panning changes neither, zooming alone changes only the first.
function bothGaps(samples) {
  if (samples.some(({a,b,p,u}) => u < .18 || u > .82 ||
      Math.min(a.h,b.h,p.h)<.7*Math.max(a.h,b.h,p.h) || Math.min(apart(a,p),apart(b,p))<.72))return
  const first=samples[0], last=samples.at(-1)
  const open=apart(last.a,last.b)>apart(first.a,first.b)
  const sign=open?1:-1
  const narrow=open?first:last
  if(Math.min(apart(narrow.p,narrow.a),apart(narrow.p,narrow.b))>2.75)return
  let strength=Infinity
  for(const k of ['a','b']){
    const gap=q=>apart(q[k],q.p)
    const width=q=>Math.abs(q[k].x-q.p.x)
    const delta=sign*(gap(last)-gap(first))
    const pixels=sign*(width(last)+width(samples.at(-2))-width(first)-width(samples[1]))
    if(delta<.58 || pixels<.28*(first.p.h+last.p.h))return
    const half=sign*(gap(samples[Math.floor(samples.length/2)])-gap(first))/delta
    if(half<.1 || half>.9)return
    let reverse=0
    for(let i=1;i<samples.length;i++){
      const step=(gap(samples[i])-gap(samples[i-1]))*sign
      if(step>.68)return
      reverse+=Math.max(0,-step)
    }
    if(reverse>delta*.34)return
    strength=Math.min(strength,delta)
  }
  return {open,strength}
}

function bothGapsStory(cue, path, focus, {a,b,s,open}) {
  const middle=focus===s.side
  const kind=open?'bothWider':'bothCloser'
  const line=middle ? open
    ? '우리 선수 양쪽으로 상대가 벌어졌죠. 혼자 양쪽을 보기 어려우니 한 명 더 도와주면 좋겠어요.'
    : '우리 선수 양옆으로 틈이 좁아졌어요. 저기서 받는다면 한 번에 내줄 곳부터 봐야겠죠.'
    : open
    ? '가운데 상대와 양쪽 동료의 간격이 벌어졌네요. 한쪽으로 시선을 끌고 반대편을 노려 볼까요?'
    : '상대 양옆의 틈이 같이 좁아졌죠. 한 명이 붙을 때 다른 한 명은 뒤를 봐 주면 좋겠어요.'
  const since=path[0].t
  return {...cue,side:middle?s.side:a.side,start:since,priority:0,
    phase:open?'양쪽으로 벌린 간격':'양쪽에서 좁힌 간격',key:'image-'+kind,
    screenReading:{kind,a:a.id,b:b.id,rival:s.id,since},
    board:{...cue.board,pins:[
      {id:s.id,title:'사이의 선수'},{id:a.id,title:'왼쪽'},{id:b.id,title:'오른쪽'}
    ],lines:[[a.xy,b.xy]]},
    [middle?'caution':'next']:line,
    facts:[
      `화면 왼쪽부터 ${a.label} · ${s.label} · ${b.label} 순서로 ${path.length}장 연속 보였어요.`,
      `가운데 선수와 양옆 선수의 가로 간격이 양쪽 모두 ${open?'늘었':'줄었'}어요. 화면에 보이는 키를 기준으로 비교해도 같아요.`,
      ...cue.facts
    ],
    guide:'선은 양쪽 동료의 발밑을 이었어요. 실제 경기장에서의 거리나 누가 공을 갖고 있는지는 알 수 없어요.'}
}

function laneShift(samples) {
  const first = samples[0], last = samples.at(-1)
  const toEdge = Math.abs(last.u - .5) > Math.abs(first.u - .5)
  const [edge, near, centre, adjacent] = toEdge
    ? [last, samples.at(-2), first, samples[1]] : [first, samples[1], last, samples.at(-2)]
  const leftward = edge.u < .5
  const part = row => leftward ? row.u : 1 - row.u
  if (part(edge) > .25 || part(near) > .25 ||
      Math.abs(centre.u - .5) > .12 || Math.abs(adjacent.u - .5) > .12) return
  const span = row => apart(row.p, leftward ? row.a : row.b)
  const change = part(centre) - part(edge)
  if (change < .19 || span(centre) - span(edge) < .83) return
  const halfway = (part(samples[Math.floor((samples.length-1)/2)]) - part(edge))/change
  if (halfway < .12 || halfway > .88) return
  let back = 0
  for (let i = 1; i < samples.length; i++) {
    const step = part(samples[i]) - part(samples[i-1])
    if (Math.abs(step) > .15) return
    back += Math.max(0, toEdge ? step : -step)
  }
  if (back > change*.24) return
  return { toEdge, leftward, before: part(first), now: part(last), change }
}

function threeShirts(cue, rows, focus) {
  const last = rows.at(-1)
  const path = rows.filter(r => last.t - r.t <= 1.21)
  if (path.length < 6 || last.t - path[0].t < 1 || path.some(r => r.frame.ballReviewed)) return
  const visible = [...last.people.values()].filter(p => stable(path,p))
  let best, gaps
  for (const a of visible) for (const b of visible) {
    if (a.side !== b.side || a.x >= b.x || apart(a,b) < 2.1 || apart(a,b) > 10 || depth(a,b) > .93) continue
    for (const s of visible) {
      if (s.side === a.side || s.x <= a.x || s.x >= b.x) continue
      const samples = laneSamples(path,a,b,s)
      if(!samples)continue
      const both = bothGaps(samples)
      if(both && (!gaps || both.strength>gaps.strength))gaps={a,b,s,...both}
      const shift = laneShift(samples)
      if (shift && (!best || shift.change > best.change)) best = { a,b,s,...shift }
    }
  }
  if (!best) return gaps && bothGapsStory(cue,path,focus,gaps)
  const { a,b,s,leftward,toEdge,before,now } = best
  const kind = toEdge ? 'towardEdge' : 'towardMiddle'
  const defending = focus === s.side
  const word = leftward ? '왼쪽' : '오른쪽'
  const far = leftward ? '오른쪽' : '왼쪽'
  const since = path[0].t
  const line = toEdge
    ? defending
      ? `우리 선수, ${word} 상대와 가까워졌죠. 반대쪽은 누가 봐 줄까요?`
      : `사이에 있던 상대가 ${word}에 가까워졌죠. ${far} 동료가 공을 불러 보면 어떨까요?`
    : defending
      ? `${word}에 가깝던 우리 선수가 두 상대의 중간에 보이네요. 양쪽을 살피기 좋은 자리예요.`
      : `${word}에 가깝던 상대가 두 동료의 중간에 있네요. 한 명이 비스듬히 빠져 줘야겠어요.`
  const tone = defending ? (toEdge ? 'caution' : 'good') : (toEdge ? 'next' : 'caution')
  return {
    ...cue, start: since, side: defending ? s.side : a.side, priority: 0,
    phase: toEdge ? '한쪽으로 좁힌 간격' : '두 선수 사이의 길목',
    key: 'image-' + kind,
    screenReading: { kind, a:a.id, b:b.id, rival:s.id, horizontal:leftward?-1:1, since },
    board: { ...cue.board, pins:[
      {id:s.id,title:'사이의 선수'}, {id:a.id,title:'왼쪽'}, {id:b.id,title:'오른쪽'}
    ], lines:[[a.xy,b.xy]] },
    [tone]: line,
    guide: '선은 같은 팀 두 명의 화면상 간격이에요. 실제 패스 경로나 공을 가로챌 수 있는 거리는 알 수 없어요.',
    facts:[
      `${a.label} · ${s.label} · ${b.label} 순서로 ${path.length}장 연속 관측했어요.`,
      `양쪽 동료의 가로 간격을 100으로 보면 ${word} 선수부터 가운데 선수까지 ${Math.round(100*before)} → ${Math.round(100*now)}예요.`,
      ...cue.facts
    ]
  }
}

// With no secure ball contact, the relation of two players is sometimes
// still visible. Require the same two shirts through the entire comparison,
// at similar image depths, without a crossing or a change in apparent scale.
function gapStory(cue, rows, focus, mates = false) {
  const last = rows.at(-1)
  if (last.ball || last.frame.b?.length || last.frame.ballReviewed) return
  const path = rows.filter((r) => last.t - r.t <= 0.91)
  if (path.length < 4 || last.t - path[0].t < 0.62 || path.some((q) => q.frame.ballReviewed)) return
  // An opponent disappearing behind a teammate can temporarily take that
  // shirt's ID. Check the lead-in as well, without measuring a longer move.
  const evidence = mates ? rows.filter(r => path[0].t - r.t <= .35) : path
  const people = [...last.people.values()].filter((p) => stable(evidence, p))
  let best
  for (let i = 0; i < people.length - 1; i++)
    for (let j = i + 1; j < people.length; j++) {
      const reverse = mates ? people[i].x > people[j].x : people[j].side === focus
      const [a, b] = reverse ? [people[j], people[i]] : [people[i], people[j]]
      if (mates ? a.side !== b.side || (team(focus) && a.side !== focus) : a.side === b.side) continue
      const first = path[0].people
      const before = apart(first.get(a.id), first.get(b.id))
      const now = apart(a, b)
      const delta = now - before
      if (best && best.change >= Math.abs(delta)) continue
      if (mates) {
        // Spreading out can start further apart than marking. Require
        // both pixel and scale-adjusted widths to tell the same story.
        const raw = Math.abs(a.x - b.x) - Math.abs(first.get(a.id).x - first.get(b.id).x)
        const wide = Math.max(before, now)
        if (Math.min(before, now) > 2.25 || wide < 2.65 || wide > 5.6 ||
            Math.abs(delta) < 1.05 || raw * Math.sign(delta) < .85 * scale(a, b)) continue
      } else if (Math.min(before, now) > 1.55 || Math.max(before, now) > 5 || Math.abs(delta) < .92) continue
      let prior,
        retreat = 0,
        ok = true
      const sign = Math.sign(a.x - b.x)
      for (const row of path) {
        const p = row.people.get(a.id),
          q = row.people.get(b.id)
        const d = apart(p, q)
        if (
          (p.x - q.x) * sign <= 0 ||
          p.h / q.h < 0.76 ||
          p.h / q.h > 1.32 ||
          depth(p, q) > 0.33 ||
          (prior != null && Math.abs(d - prior) > 0.89)
        ) {
          ok = false
          break
        }
        if (prior != null) retreat += Math.max(0, (prior - d) * Math.sign(delta))
        prior = d
      }
      if (!ok || retreat > 0.18 * Math.abs(delta)) continue
      const mid = path[Math.floor(path.length / 2)].people
      const half = (apart(mid.get(a.id), mid.get(b.id)) - before) / delta
      if (half >= 0.15 && half <= 0.85) best = { a, b, delta, change: Math.abs(delta) }
    }
  if (!best) return
  const { a, b, delta } = best
  const close = delta < 0
  cue.side = a.side
  cue.start = path[0].t
  cue.priority = 0
  const kind = mates ? (close ? 'mateClosing' : 'mateWidening') : (close ? 'closing' : 'widening')
  cue.phase = mates ? (close ? '가까워진 동료 둘' : '좌우로 벌린 동료 둘') :
    (close ? '두 선수 접근' : '둘 사이에 생긴 틈')
  cue.key = (mates ? 'image-mate-' : 'image-') + (close ? 'closing' : 'widening')
  cue.screenReading = { kind, a: a.id, b: b.id, since: cue.start }
  cue.board.pins = [
    { id: a.id, title: '주목할 선수' },
    { id: b.id, title: mates ? '동료' : '상대' }
  ]
  cue.board.lines = [[a.xy, b.xy]]
  cue.facts.unshift(
    `${a.label}와 ${b.label} · ${path.length}장 연속 관측 · ${(last.t - cue.start).toFixed(1)}초 동안 화면에서 좌우 간격이 ${close ? '줄었' : '늘었'}어요.`
  )
  cue.guide = '선은 두 선수의 화면상 간격이에요. 공의 경로나 선수의 이동 방향을 뜻하지 않아요.'
  if (mates) {
    if (close) cue.caution = '화면에서 동료 둘 사이가 좁아졌죠. 한 명이 다시 벌려 주면 어떨까요?'
    else cue.good = '화면에서 동료 둘이 좌우로 벌어졌죠. 수비도 넓게 서게 할 수 있어요. 이 폭을 지킬까요?'
    return cue
  }
  cue.next = close
    ? '화면에서 두 선수가 바짝 붙네요. 잠시 뒤에도 간격이 이대로일까요?'
    : '화면에서 두 선수 사이가 벌어졌네요. 이 틈이 금방 닫힐까요?'
  return cue
}

// Use the same neighbouring jerseys through the whole observation.
// The sign must agree in raw and height-normalised image space, for BOTH
// players. Panning alone changes neither offset. A uniform zoom cancels
// from the second measurement. Neither is a measurement of ground speed.
function parallelMotion(path, a, b, visible) {
  let low = Infinity, high = 0
  const track = []
  for (const row of path) {
    const p = row.people.get(a.id), q = row.people.get(b.id)
    const h = scale(p, q), d = apart(p, q)
    if ((p.x - q.x) * (a.x - b.x) <= 0 || d < .49 || d > 1.65 ||
        depth(p, q) > .36 || p.h / q.h < .75 || p.h / q.h > 1.31 ||
        (track.length && Math.abs(h / track[0].h - 1) > .17)) return
    low = Math.min(low, d)
    high = Math.max(high, d)
    if (high - low > .64) return
    track.push({p, q, h, mid: (p.x + q.x) / 2})
  }
  const n = path.length - 1, m = Math.round(n / 2)
  const directions = [[], []]
  for (const ref of visible) {
    if (ref === a || ref === b) continue
    const offsets = track.map(({mid, h}, i) => (mid - path[i].people.get(ref.id).x) / h)
    const delta = offsets[n] - offsets[0], sign = Math.sign(delta)
    if (Math.abs(delta) < .70 || (offsets[m] - offsets[0]) * sign < .21 ||
        (offsets[n] - offsets[m]) * sign < .18) continue
    const moved = key => {
      const start = track[0][key].x - path[0].people.get(ref.id).x
      const end = track[n][key].x - path[n].people.get(ref.id).x
      return (end - start) * sign >= .45 * track[0].h &&
        (end / track[n].h - start / track[0].h) * sign >= .45
    }
    if (!moved('p') || !moved('q')) continue
    let reverse = 0
    for (let j = 1; j <= n; j++) reverse += Math.max(0, -sign * (offsets[j] - offsets[j - 1]))
    if (reverse <= Math.abs(delta) * .3) directions[sign > 0 ? 1 : 0].push(ref.id)
  }
  const left = directions[0].length > directions[1].length
  const reference = directions[left ? 0 : 1]
  if (reference.length < Math.max(3, (visible.length - 2) * .6)) return
  return {reference, horizontal: left ? -1 : 1}
}

function sideBySide(cue, rows, focus) {
  const last = rows.at(-1)
  const path = rows.filter(r => last.t - r.t <= .86)
  if (path.length < 5 || last.t - path[0].t < .75 || path.some(r => r.frame.ballReviewed)) return
  const visible = [...last.people.values()].filter(p => stable(path, p))
  if (visible.length < 5) return
  let choice
  for (let i = 0; i < visible.length - 1; i++) {
    for (let j = i + 1; j < visible.length; j++) {
      const [a,b] = visible[j].side === focus ? [visible[j],visible[i]] : [visible[i],visible[j]]
      if (a.side === b.side || apart(a,b) > 1.65 || depth(a,b) > .36) continue
      const movement = parallelMotion(path,a,b,visible)
      if (movement && (!choice || movement.reference.length > choice.movement.reference.length))
        choice = {a,b,movement}
    }
  }
  if (!choice) return
  const {a,b,movement} = choice
  const x = (a.spot[0] + b.spot[0]) / 2
  const area = x < .35 ? '왼쪽' : x > .65 ? '오른쪽' : '가운데'
  const since = path[0].t
  const away = path.slice(-3).every(row => {
    const [u,v,score,kind] = row.frame.b
    return row.ball && score >= .32 && ['expert','zoom'].includes(kind) && [a,b].every(p => {
      const q = row.people.get(p.id)
      return Math.hypot(u-q.x,v-q.y) >= 3*q.h
    })
  })
  const next = away ? `잠깐 공에서 눈을 떼고 화면 ${area} 두 선수를 보세요. 간격이 벌어질까요?` :
    apart(a,b) <= 1 ? `화면 ${area}, 두 선수가 바짝 붙어 있죠. 한 번 멈췄다 뛰면 틈이 날까요?` :
      `화면 ${area}, 나란히 있는 두 선수 보이죠? 잠시 뒤에도 저 간격일까요?`
  return {
    ...cue, priority: 0, side: a.side, start: since,
    key: 'image-shadow', phase: '두 선수의 간격',
    screenReading: {kind:'shadow', a:a.id, b:b.id, since, ...movement, away},
    board: {...cue.board, lines:[[a.xy,b.xy]],
      pins:[{id:a.id,title:'주목할 선수'}, {id:b.id,title:'상대'}]},
    next,
    facts: [
      `${a.label} · ${b.label} · ${path.length}장 연속 관측. 다른 선수 ${movement.reference.length}명을 기준으로 두 선수의 화면 속 위치가 모두 ${movement.horizontal < 0 ? '왼쪽' : '오른쪽'}으로 옮겨졌어요.`,
      ...(away ? ['마지막 세 장 모두 공이 두 선수와 떨어진 곳에 보였어요. 화면에서만 비교했어요.'] : []),
      ...cue.facts
    ],
    guide: '선은 화면 속 두 선수 사이를 이어요. 가까워 보여도 한 선수가 다른 선수를 전담하는지는 알 수 없어요.'
  }
}

// A line between two shirt centres at foot level is meaningful in the
// image. Without a field transform it says nothing about the real clearance.
function acrossLane(path,a,b,other) {
  const sign=Math.sign(b.x-a.x)
  let worst=0
  for(const row of path){
    const p=row.people.get(a.id),q=row.people.get(b.id),s=row.people.get(other.id)
    const dx=q.x-p.x
    if(dx*sign<=0 || apart(p,q)<2.1 || apart(p,q)>10 || depth(p,q)>.93 ||
      p.h/q.h<.67 || p.h/q.h>1.5)return
    const u=(s.x-p.x)/dx
    if(u<.17 || u>.83 || Math.min(apart(s,p),apart(s,q))<.64)return
    const size=s.h/(p.h+(q.h-p.h)*u)
    const offset=Math.abs(s.y-p.y-(q.y-p.y)*u)/s.h
    if(size<.72 || size>1.39 || offset>.19)return
    worst=Math.max(worst,offset)
  }
  return worst
}

// On a low camera the same row can look almost straight. Look for a
// sustained, clearly offset third shirt and an opposing shirt between
// the other two. This observation deliberately makes no claim of a pass.
function supportTriangle(cue,rows,focus) {
  const last=rows.at(-1), path=rows.filter(row=>last.t-row.t<=1.12)
  if(path.length<6 || last.t-path[0].t<.98 || path.some(row=>row.frame.ballReviewed))return
  const short=path.filter(row=>last.t-row.t<=.68)
  if(short.length<3 || last.t-short[0].t<.46)return
  const people=[...last.people.values()].filter(p=>stable(path,p))
  if(people.length<3)return
  const rivals=[...last.people.values()].filter(p=>stable(short,p))
  let best
  for(const a of people)for(const b of people){
    if(a.side!==b.side || a.x>=b.x || apart(a,b)<2.7 || apart(a,b)>8.2 || depth(a,b)>.93)continue
    const rival=rivals.find(r=>r.side!==a.side && r.x>a.x && r.x<b.x && acrossLane(short,a,b,r)!=null)
    if(!rival)continue
    for(const mate of people){
      if(mate.side!==a.side || !(mate.x>a.x && mate.x<b.x))continue
      const vertical=Math.sign(mate.y-a.y-(b.y-a.y)*(mate.x-a.x)/(b.x-a.x))
      let minimum=Infinity
      const seen=path.every(row=>{
        const p=row.people.get(a.id), q=row.people.get(b.id), s=row.people.get(mate.id)
        const u=(s.x-p.x)/(q.x-p.x), height=(s.y-p.y-u*(q.y-p.y))*vertical/s.h
        minimum=Math.min(height,minimum)
        return p.x<q.x && u>=.22 && u<=.78 && height>=.6 && height<=1.65 &&
          apart(p,q)>=2.7 && apart(p,q)<=8.2 && depth(p,q)<1.45 &&
          Math.min(apart(p,s),apart(q,s))>=1.15 &&
          Math.min(p.h,q.h,s.h)>=.68*Math.max(p.h,q.h,s.h)
      })
      if(seen && (!best || minimum>best.minimum))best={a,b,mate,rival,vertical,minimum}
    }
  }
  if(!best)return
  const {a,b,mate,rival,vertical}=best
  const defending=focus===rival.side, where=vertical<0?'위쪽':'아래쪽'
  const line=defending?
    `화면에서 상대 셋이 삼각형을 그렸어요. 양끝 사이엔 우리 선수가 있죠. ${where} 꼭짓점은 누가 볼까요?`:
    `양끝 사이에 상대가 있죠. 화면 ${where} 동료 덕분에 삼각형이 보여요. 한 번 거치면 어떨까요?`
  const since=path[0].t
  return {...cue,side:defending?focus:a.side,phase:'삼각형 대형',key:'image-angle',start:since,
    screenReading:{kind:'angle',a:a.id,b:b.id,mate:mate.id,rival:rival.id,vertical,since,between:short[0].t},
    board:{...cue.board,lines:[[a.xy,mate.xy,b.xy,a.xy]],pins:[
      {id:mate.id,title:where+' 꼭짓점'}, {id:a.id,title:'왼쪽'}, {id:b.id,title:'오른쪽'}]},
    [defending?'caution':'good']:line,
    guide:'삼각형은 같은 팀 세 명의 발밑을 이은 선이에요. 원근 때문에 실제 패스 각도나 길이 열려 있는지는 알 수 없어요.',
    facts:[`${a.label} · ${mate.label} · ${b.label}의 배치를 ${path.length}장 연속 확인했어요.`,
      `화면에서 ${a.label}와 ${b.label}을 잇는 선에 상대 팀 ${rival.label}이 ${short.length}장 연속 보였어요.`,...cue.facts]}
}

function screenLane(cue,rows,focus,passive=false) {
  const foot=cue.screenFoot
  if(!passive && !foot)return
  const last=rows.at(-1)
  const path=rows.filter(r=>passive ? last.t-r.t<=.68 : r.t>=foot.since)
  if(path.length<3 || last.t-path[0].t<(passive?.46:.29) || path.some(r=>r.frame.ballReviewed))return
  const people=[...last.people.values()].filter(p=>stable(path,p))
  let best
  for(const a of people){
    if(!passive && foot.id!==a.id)continue
    for(const b of people){
      if(b.side!==a.side || (passive ? a.x>=b.x : a.id===b.id) || apart(a,b)<2.1 ||
        apart(a,b)>10 || depth(a,b)>.93)continue
      for(const s of people){
        if(s.side===a.side || (s.x-a.x)*(s.x-b.x)>=0)continue
        const gap=acrossLane(path,a,b,s)
        if(gap!=null && (!best || gap<best.gap))best={a,b,s,gap}
      }
    }
  }
  if(!best)return
  const {a,b,s}=best
  const defending=focus===s.side
  const since=path[0].t
  const result={
    ...cue,start:since,side:defending?s.side:a.side,
    priority:passive?0:1,passive,
    phase:passive?'세 선수의 위치':'패스 길목 견제',
    key:passive?'screen-lane':'image-lane',
    screenReading:{kind:passive?'between':'lane',a:a.id,b:b.id,rival:s.id,since},
    board:{...cue.board,pins:[
      {id:a.id,title:passive?'같은 팀':'공 근처'},
      {id:b.id,title:passive?'같은 팀':'동료'},
      {id:s.id,title:'사이의 선수'}
    ],lines:[[a.xy,b.xy]]},
    facts:[`세 선수 ${a.label} · ${b.label} · ${s.label}을 ${path.length}장 연속 확인했어요.`,
      `화면에서 ${a.label}와 ${b.label}의 발밑을 이은 선 가까이에 ${s.label}이 보여요.`,...cue.facts],
    guide:'선은 두 선수의 화면상 위치를 이은 거예요. 원근 때문에 겹쳐 보일 수 있어 실제로 패스가 막혔는지는 알 수 없어요.',
    next:defending?'한쪽 선수가 비켜서면 사이에 있던 우리 선수도 움직이는지 보세요.':
      '같은 팀 두 명 중 한 명이 옆으로 움직이면 패스 각도가 달라질 수 있어요.'
  }
  if(!passive){
    const tone=defending?'good':'caution'
    result.facts.unshift(`${a.label} 발 가까이에 공이 ${foot.count}장 연속 보여요.`)
    result[tone]=defending?'화면에서 상대 두 명 사이에 우리 선수가 딱 보이죠. 길목을 계속 지킬까요?':
      '두 동료 사이에 상대가 보이죠. 받을 선수가 한 발 옆으로 빠져 주면 어떨까요?'
    result.watchFor={key:contactKey(a),tone,topic:'패스 길목',line:result[tone]}
  }
  return result
}


// A nearby shirt can suggest support without providing a ground-plane
// pass angle. Keep left/right tied to this picture, even after half-time.
function teammateGap(rows,a,b,sign) {
  if(rows.length<5 || rows.at(-1).t-rows[0].t<.64 ||
     !stable(rows,a) || !stable(rows,b))return
  const gaps=[]
  for(const r of rows){
    const p=r.people.get(a.id),q=r.people.get(b.id)
    const d=(q.x-p.x)*sign/scale(p,q)
    if(d<1.2 || d>8.5 || depth(p,q)>.65 || p.h/q.h<.72 || p.h/q.h>1.38 ||
       Math.abs(scale(p,q)/scale(a,b)-1)>.17)return
    gaps.push(d)
  }
  const delta=gaps.at(-1)-gaps[0]
  if(Math.abs(delta)<.86)return
  const mid=(gaps[Math.floor(gaps.length/2)]-gaps[0])/delta
  if(mid<.18 || mid>.9 || gaps.some((d,i)=>i &&
     (Math.abs(d-gaps[i-1])>.88 || (d-gaps[i-1])*Math.sign(delta)<-.24)))return
  return delta<0?'closer':'wider'
}

function supportOnScreen(cue,rows,focus) {
  const foot=cue.screenFoot
  if(!foot)return
  const last=rows.at(-1),a=last.people.get(foot.id)
  const short=rows.filter(r=>r.t>=foot.since)
  const recent=rows.filter(r=>last.t-r.t<=.92)
  const options=[]
  for(const b of last.people.values()) {
    if(a.id===b.id || a.side!==b.side || !stable(short,b))continue
    const sign=Math.sign(b.x-a.x)
    let marker,blocked=false
    for(const row of short) {
      const p=row.people.get(a.id),q=row.people.get(b.id)
      const gap=(q.x-p.x)*sign/scale(p,q)
      if(gap<1.2 || gap>7 || depth(p,q)>.65 || p.h/q.h<.72 || p.h/q.h>1.38){
        blocked=true
        break
      }
      // Do not praise a free route through a visible shirt. Nearby
      // opponents need repeated observations before we name a marker.
      for(const s of row.people.values())if(s.side!==a.side) {
        const u=(s.x-p.x)/(q.x-p.x)
        if(apart(q,s)<=1.12 && depth(q,s)<.31) {
          if(marker!=null && marker!==s.id)blocked=true
          marker=s.id
        }else if(u>.08 && u<1 && Math.abs(s.y-p.y-u*(q.y-p.y))<.32*s.h)blocked=true
      }
    }
    if(blocked)continue
    const rival=last.people.get(marker)
    if(marker!=null && (!rival || !stable(short,rival) || !short.every(r=>{
      const q=r.people.get(b.id),s=r.people.get(marker)
      return depth(q,s)<.31 && apart(q,s)<=1.12 && q.h/s.h>=.73 && q.h/s.h<=1.37
    })))continue
    const change=!rival && teammateGap(recent,a,b,sign)
    options.push({b,sign,rival,change,span:apart(a,b)})
  }
  if(!options.length)return
  options.sort((p,q)=>p.span-q.span)
  const left=options.find(p=>p.sign<0),right=options.find(p=>p.sign>0)
  const both=left && right && !(left.rival && right.rival)
  const first=both?left:options.find(p=>p.rival || p.change) || options[0]
  const {b,sign,span}=first
  const rival=!both && first.rival
  const change=!both && first.change
  if(!both && !rival && !change && span>4.6)return
  const kind=both?'bothSides':rival?'covered':change || 'support'
  const word=sign<0?'왼쪽':'오른쪽',defend=team(focus) && focus!==a.side
  const advantage = defend ? !!rival : !rival
  const tone = advantage ? 'good' : 'caution'
  const other=both?right.b:null
  const seen=change?recent:short
  const text={
    support:[`화면 ${word}에 가까운 동료가 있네요. 짧게 주고 다시 받으면 어떨까요?`,
      `공에만 쏠리면 위험하죠. 화면 ${word}에 바로 받을 상대가 보여요.`],
    covered:[`화면 ${word} 동료 옆에도 상대가 붙었죠. 받으려면 한 발 비켜 줘야겠어요.`,
      `화면 ${word}, 받을 상대 옆에 우리 선수도 보이죠. 미리 가까이 선 게 좋아요.`],
    bothSides:['공 양쪽에 동료가 있네요. 이렇게 서 주면 한쪽이 막혀도 다른 쪽을 볼 수 있죠.',
      '공 양옆에 받을 선수가 보여요. 한쪽에만 몰리면 반대편을 놓칠 수 있겠어요.'],
    closer:[`화면 ${word} 동료와 간격이 좁아졌네요. 짧게 주고받기 좋겠어요.`,
      `화면 ${word}, 둘이 가까워졌죠. 주고 바로 뛰어드는 선수를 놓치면 안 돼요.`],
    wider:[`화면 ${word} 동료와 간격을 벌렸어요. 수비 한 명이 둘 다 챙기긴 어렵겠죠.`,
      `상대 둘의 간격이 벌어졌네요. 화면 ${word} 선수까지 누가 따라갈까요?`]
  }[kind][defend?1:0]
  const actors=[a,b,other||rival].filter(Boolean)
  const phase=both?'양쪽 패스 선택지':rival?'받는 쪽 견제':change==='wider'?'넓어진 간격':'짧은 지원'
  const pins=[{id:a.id,title:'공 근처'},{id:b.id,title:word+(defend?' 상대':' 동료')}]
  if(other)pins.push({id:other.id,title:defend?'오른쪽 상대':'오른쪽 동료'})
  if(rival)pins.push({id:rival.id,title:defend?'우리 선수':'옆의 상대'})
  return {...cue,side:defend?focus:a.side,phase,key:'image-'+kind,start:seen[0].t,
    screenReading:{kind,a:a.id,b:b.id,since:seen[0].t,horizontal:sign,
      ...(other?{mate:other.id}:{}),...(rival?{rival:rival.id}:{})},
    board:{...cue.board,pins},[tone]:text,
    watchFor:{key:contactKey(a),tone,topic:phase,line:text},
    guide:'왼쪽과 오른쪽은 화면 기준이에요. 유니폼과 발밑 높이를 비교했어요. 실제 패스 각도와 성공 여부는 알 수 없어요.',
    facts:[`화면 속 ${actors.map(p=>p.label).join(' · ')} · ${seen.length}장 연속 관측`,
      `${a.label} 발 근처에 공이 ${foot.count}장 연속 보여요.`,...cue.facts]}
}

function visiblePair(cue, rows, focus) {
  const last = rows.at(-1)
  const path = rows.filter((row) => last.t - row.t <= 0.68)
  if (path.length < 3 || last.t - path[0].t < 0.46 || path.some((q) => q.frame.ballReviewed)) return
  const people = [...last.people.values()].filter((p) => stable(path, p))
  let best
  for (const p of people) {
    if (p.side !== (team(focus) ? focus : cue.side)) continue
    for (const q of people) {
      if (p.side === q.side || apart(p, q) > 2.6) continue
      const sign = Math.sign(p.x - q.x)
      if (
        !path.every((row) => {
          const a = row.people.get(p.id),
            b = row.people.get(q.id)
          return (
            (a.x - b.x) * sign > 0 &&
            depth(a, b) < 0.32 &&
            apart(a, b) <= 3.5 &&
            a.h / b.h >= 0.76 &&
            a.h / b.h <= 1.32
          )
        })
      )
        continue
      const score = apart(p, q) + depth(p, q) * 2
      if (!best || score < best.score) best = { a: p, b: q, score }
    }
  }
  if (!best) return
  const { a, b } = best
  return {
    ...cue,
    passive: true,
    priority: 0,
    phase: '화면 속 두 선수',
    key: 'screen-pair',
    start: path[0].t,
    side: a.side,
    screenReading: { kind: 'pair', a: a.id, b: b.id, since: path[0].t },
    board: {
      ...cue.board,
      pins: [
        { id: a.id, title: '주목할 선수' },
        { id: b.id, title: '상대' }
      ],
      lines: [[a.xy, b.xy]]
    },
    guide: '영상 속 두 선수를 선으로 이었어요. 가까워 보인다고 전담 마크를 맡았다고 볼 수는 없어요.',
    facts: [
      `${a.label}와 ${b.label} · 화면에서 비슷한 높이에 ${path.length}장 연속 관측 · T는 추적 번호예요.`,
      ...cue.facts
    ],
    next: '한 선수가 방향을 바꿀 때 옆의 상대가 같이 따라가는지 살펴보세요.'
  }
}

// Keep the end points distinct from a traverse. A new view of the ball
// beside a boot cannot tell us how it got there.
function footCheck(rows) {
  const last=rows.at(-1), p=last.near
  if(!p || rows.length<3)return
  let first=rows.length-3
  while(first && last.t-rows[first].t<.29)first--
  const path=rows.slice(first)
  if(last.t-path[0].t<.29 || !stable(path,p) ||
     path.some(q=>q.near?.id!==p.id || q.frame.b[2]<.24 || !['expert','zoom'].includes(q.frame.b[3])))return
  const cut=rows.findLastIndex(q=>q.frame.ballReviewed)
  if(cut>=first)return
  return {from:rows[cut+1].t,since:path[0].t,id:p.id,side:p.side,label:p.label,count:path.length}
}


// The display may receive only every second or third analysed picture.
// Retain a short stretch of accepted image positions. A follow-up must be
// able to check the skipped pictures as well as the two displayed ones.
function recentPositions(rows) {
  const latest=rows.at(-1).t
  const path=rows.filter(r=>latest-r.t<=.86)
  if(path.some(r=>r.frame.ballReviewed))return []
  return path.map((r,i)=>{
    const pictures=i?[path[i-1],r]:[r]
    const people=[]
    for(const p of r.people.values())if(stable(pictures,p))people.push([p.id,p.x,p.y,p.h])
    const near=r.near && r.frame.b[2]>=.24 && ['expert','zoom'].includes(r.frame.b[3])?r.near.id:undefined
    return {t:r.t,people,near}
  })
}

// An automatic projection may exist without reliable field lines. Reuse
// exactly the same identity, scale and overlap checks as an image-only feed.
export function picturePositions(m) {
  const rows=series(m.r,m.ed,m.last.t,.86,true)
  return {
    positions: rows.length ? recentPositions(rows) : [],
    crowd: () => visibleCrowd(rows, m.r.info?.sampleWidth)
  }
}

// Save just the image board at the start of a measured change. A viewer
// can compare both ends even when a live picture cannot be rewound.
function imageComparison(record, rows, cue) {
  const read = cue.screenReading
  if (!['closing','widening','shadow','mateClosing','mateWidening','closer','wider','towardMiddle','towardEdge','bothCloser','bothWider'].includes(read?.kind)) return cue
  const start = rows.find(r=>r.t===read.since)
  if (!start || start.t>=cue.board.time) return cue
  const first = board(record,start)
  const line = b=>[read.a,read.b].map(id=>b.players.find(p=>p.id===id).xy)
  first.lines = [line(first)]
  first.pins = cue.board.pins.map(p=>p.title==='공 근처' ? {...p,title:'첫 선수'} : p)
  const {sport,scene,period,side,sides}=cue
  const imageBefore = {sport,scene,period,side,sides,t:start.t,at:start.t,board:first,
    phase:read.kind==='shadow'?'처음 보인 두 선수':'간격이 변하기 전',mapLabel:'처음 위치 · 화면 기준'}
  return {...cue,imageBefore,board:{...cue.board,lines:[line(cue.board)]}}
}

export function screenPlay(record, ed, t, base, focus) {
  const full = series(record, ed, t, 3.6)
  const rows = full.filter(row=>t-row.t<=2.4),
    last = rows.at(-1)
  if (!last || t - last.t > 0.31 || (team(focus) && ![...last.people.values()].some((p) => p.side === focus)))
    return
  const cue = {
    ...base,
    at: last.t,
    start: last.t,
    priority: 1,
    board: board(record, last),
    screenFoot:footCheck(full),
    screenPositions:recentPositions(rows),
    source: '화면 관측',
    state: '경기장 보정 전',
    mapLabel: '화면 속 위치 · 거리 미측정',
    facts: ['경기장 기준점이 부족해 실제 거리, 공의 소유와 패스 판정은 보류했어요.']
  }
  return imageComparison(record, rows,
    crossScreen(cue, rows, focus) ||
    challenge(cue, rows, focus) ||
    screenLane(cue, rows, focus) ||
    carried(cue, rows, focus) ||
    supportOnScreen(cue, rows, focus) ||
    threeShirts(cue, rows, focus) ||
    gapStory(cue, rows, focus) ||
    sideBySide(cue, rows, focus) ||
    supportTriangle(cue, rows, focus) ||
    gapStory(cue, rows, focus, true) || {
      ...cue,
      soft: true,
      layout: screenLane(cue, rows, focus, true) || visiblePair(cue, rows, focus),
      screenCrowd:visibleCrowd(rows,record.info.sampleWidth),
      wait: '경기장 기준점 부족',
      waitDetail: '지금은 화면 속 위치만 보여요. 경기장 선이 더 보이면 실제 거리와 패스도 짚어 볼게요.',
      situation: '화면 위치만 표시'
    }
  )
}

// A goal resets the spectator until play is visible again. When the camera
// cannot be registered, use a sustained change in the ball's position relative
// to several shirts from BOTH teams. This releases the image channel alone,
// without assigning a kick, pass, contact, direction or distance.
export function visibleRestart(record,ed,index,after) {
  const {frames,fps,info}=record
  const first=frames[index], seen=[]
  if(first.map || !first.b?.length || first.t-after<1 || !info || fps<4)return false
  const W=info.sampleWidth, H=info.sampleHeight
  let prev=first.t, atFoot=0
  for(let i=index;i>=0;i--){
    const raw=frames[i]
    if(first.t-raw.t>1.35 || raw.t<after || raw.map || raw.scene!==first.scene ||
      raw.period!==first.period || raw.state!=='play' || prev-raw.t>1.55/fps ||
      [ed.skip,record.settings.skip].some(rs=>rs?.some(([a,b])=>a<=prev && b>raw.t)))break
    const f=reviewedFrame(raw,ed)
    const [x,y,quality,method]=f.b
    if(f.ballReviewed || !(x>0 && x<W && y>.1*H && y<.94*H && quality>=.23) ||
       !['expert','zoom','joint'].includes(method))break
    const shirts=new Map(), counts={H:0,A:0}
    let close=false
    for(const [id,side,role,l,t,r,b] of f.p){
      const h=b-t, cx=(l+r)/2
      if(role!=='player'||!team(side)||h<.021*H||h>.26*H||l<0||t<0||r>=W||b>=H||shirts.has(id))continue
      shirts.set(id,{side,h,offset:(x-cx)/h})
      counts[side]++
      if(Math.hypot(x-cx,(y-b)*1.35)<=h)close=true
    }
    if(counts.H<3 || counts.A<3)break
    atFoot+=Number(close)
    seen.push(shirts)
    prev=f.t
    if(first.t-prev<.78 || seen.length<5 || atFoot<2)continue
    const starts=[[],[]]
    for(const [id,p] of shirts){
      const path=seen.map(set=>set.get(id))
      if(path.some(q=>!q || q.side!==p.side || q.h<.74*p.h || q.h>1.34*p.h))continue
      const delta=path[0].offset-p.offset
      if(Math.abs(delta)<3.45)continue
      let back=0, moving=0
      for(let j=1;j<path.length;j++){
        const step=(path[j-1].offset-path[j].offset)*Math.sign(delta)
        if(step>.18)moving++
        back+=Math.max(0,-step)
      }
      if(back<.2*Math.abs(delta) && moving>=3)starts[delta>0?1:0].push(p.side)
    }
    if(starts.some(s=>s.length>=4 && s.includes('H') && s.includes('A')))return true
  }
  return false
}
