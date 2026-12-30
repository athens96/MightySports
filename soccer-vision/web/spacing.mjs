// Evidence in a small area of the visible pitch. Leave unseen players and
// off-camera space out of the count. Keep exact distances on the review card.
import { continuous } from './progression.mjs'

const gap=(p,q)=>Math.hypot(p.xy[0]-q.xy[0],p.xy[1]-q.xy[1])
const pin=(p,title)=>({id:p.id,title})

const outfield=p=>!p.keeper && (p.side==='H'||p.side==='A')
// Even with no safe claim about possession, a viewer can ask about the
// visible formation. This is an optional still, never an automatic call.
// Count only players observed in the same lane throughout the latest window.
const bandOf=y=>y<68/3?0:y>136/3?2:1
const bandTitles=['위쪽 측면','중앙','아래쪽 측면']
export function visibleShape(c,m) {
  if(!c.soft || c.key!=='loose' || c.obscured || m.last.owner || m.wall || !c.board)return
  const {samples,last,shape,r}=m
  const whole=r.projection?.method==='coordinates'
  const floor=whole?3:2
  if(shape.out.length<floor || shape.opponents.length<floor)return
  let from=samples.length-1
  while(from>0 && last.t-samples[from].t<.59)from--
  if(last.t-samples[from].t<.59 || samples.length-from<4)return
  const rows=samples.slice(from)
  const fixed=['coordinates','tripod'].includes(r.projection?.method)
  if(!fixed && rows.some(q=>!q.frame.calibrated && !q.frame.fieldLines && !q.frame.overhead))return
  const groups=[shape.out,shape.opponents].map(players=>{
    const lanes=[[],[],[]]
    let count=0
    for(const p of players) {
      if(!outfield(p) || !continuous(rows,p))continue
      const index=bandOf(p.xy[1])
      if(!rows.every(q=>bandOf(q.people.get(p.id).xy[1])===index))continue
      if(c.board.players.find(q=>q.id===p.id)?.unstable)continue
      lanes[index].push(p)
      count++
    }
    return {lanes,count}
  })
  if(groups.some(g=>g.count<floor || g.count>10))return
  if(!whole)return cameraPair(c,m,groups,rows,fixed)
  const total=i=>{
    const x=groups[0].lanes[i].length,y=groups[1].lanes[i].length
    return x && y ? x+y : 0
  }
  const index=[1,0,2].sort((a,b)=>total(b)-total(a))[0]
  if(total(index)<3)return
  const name=bandTitles[index],ours=groups[0].lanes[index],theirs=groups[1].lanes[index]
  const other=c.side==='H'?'A':'H'
  const duel=groups.map(({lanes,count},i)=>({
    side:i?other:c.side,title:name+' '+lanes[index].length+'명',
    why:`필드 선수 ${count}명 · 위쪽 ${lanes[0].length}명, 중앙 ${lanes[1].length}명, 아래쪽 ${lanes[2].length}명`
  }))
  const people=[...ours,...theirs].map(p=>p.id)
  const band={index,players:people}
  const z={
    sport:c.sport,t:c.t,at:last.t,start:rows[0].t,sides:c.sides,side:c.side,scene:c.scene,period:c.period,
    key:'spacing/'+index,phase:`${name} 배치 · ${ours.length} 대 ${theirs.length}`,
    source:'배치 추정 · 소유 미확인',priority:0,passive:true,duel,direction:c.direction,approximate:c.approximate,
    mapLabel:'밝은 구역 · 같은 통로에 머문 필드 선수',
    guide:'전술판을 위·중앙·아래로 나누고 두 팀이 함께 보이는 곳 중 사람이 가장 많은 구역을 골랐어요. 화면 밖 선수나 공을 가진 팀은 알 수 없어요.',
    facts:[`최근 ${(last.t-rows[0].t).toFixed(1)}초 동안 같은 구역에 계속 보인 선수만 셌어요. 골키퍼는 뺐어요.`,
      ...duel.map(d=>(c.sides.find(s=>s.id===d.side)?.name||d.side)+' · '+d.why)],
    board:{...c.board,band,pins:[],owner:undefined,ball:null,trail:[],passes:[],option:null}
  }
  if(!fixed)z.facts.push('경기장 위치를 화면에서 추정했어요. 경계에 걸친 선수는 다른 구역으로 보일 수 있어요.')
  const a=ours.length,b=theirs.length
  const linked=ours.some(p=>ours.some(q=>q.id!==p.id && gap(p,q)>=3 && gap(p,q)<=14))
  if(a>b && linked)z.good='이 구역에 우리 선수가 더 많이 보여요. 짧게 주고받을 거리에 동료 둘이 있네요.'
  if(a<b)z.caution='여기는 보이는 상대가 더 많아요. 공이 오면 옆 구역에서 누가 도와줄지 보세요.'
  z.next=a===b?'보이는 인원은 같아요. 이쪽에 한 명 더 합류하는 건 어느 팀일까요?':
    index===1?'공이 중앙에 오면 옆에서 짧게 받을 선수가 생길까요?':'공이 이쪽 측면에 오면 중앙에서 누가 따라갈까요?'
  const nearest=p=>Math.min(...theirs.map(q=>gap(p,q)))
  const focus=ours.slice().sort((p,q)=>nearest(p)-nearest(q))[0]
  const rival=theirs.slice().sort((p,q)=>gap(focus,p)-gap(focus,q))[0]
  if(gap(focus,rival)<=14) {
    z.board.pins=[pin(focus,'같은 구역'),pin(rival,'가까운 상대')]
    z.facts.push(`${focus.label}와 ${rival.label} 사이 약 ${gap(focus,rival).toFixed(1)}m · T는 추적 번호예요.`)
  }
  return z
}

// Check raw boxes as well as the pitch points. Someone with no valid
// projection can still hide either member of a pair.
export function separated(row,id,within) {
  const people=row.frame.p
  const a=people.find(q=>q[0]===id)
  if(!a || !(a[6]>a[4]))return false
  for(const b of people) {
    if(b===a || !(b[6]>b[4]) || (within && !within.has(b[0])))continue
    const h=(a[6]-a[4]+b[6]-b[4])/2
    const dx=Math.abs(a[3]+a[5]-b[3]-b[5])/2
    if(dx>=.45*h)continue
    const mid=(a[4]+a[6]-b[4]-b[6])/2
    if(Math.hypot(dx,a[6]-b[6])<.45*h || Math.hypot(dx,mid)<.36*h)return false
  }
  return true
}

// A cropped camera can omit a player just outside the frame. Do not give
// a numerical advantage for footage. Select a pair we can actually follow.
function cameraPair(c,m,groups,rows,fixed) {
  const end=m.last.t
  let j=m.samples.length-rows.length
  while(j>0 && end-m.samples[j-1].t<=1.4) {
    const f=m.samples[j-1].frame
    if(!fixed && !f.calibrated && !f.fieldLines && !f.overhead)break
    j--
  }
  const extended=m.samples.slice(j)
  const overlap=new Map()
  function allowed(p) {
    if(!overlap.has(p.id)) {
      let i=extended.length
      while(i && separated(extended[i-1],p.id))i--
      overlap.set(p.id,i)
    }
    return overlap.get(p.id)
  }
  const possible=[]
  for (let index=0;index<3;index++) {
    for (const a of groups[0].lanes[index])for (const b of groups[1].lanes[index]) {
      const now=gap(a,b)
      if(now>14)continue
      const beginAt=Math.max(allowed(a),allowed(b))
      if(beginAt>extended.length-rows.length)continue
      const clearView=extended.slice(beginAt)
      const span=continuous(clearView,a) && continuous(clearView,b)?clearView:rows
      const distances=span.map(r=>gap(r.people.get(a.id),r.people.get(b.id)))
      const begin=distances[0],nearest=Math.min(begin,now)
      if(nearest>10 || nearest<1.2)continue
      let walked=0,plausible=true
      for(let i=1;i<distances.length;i++){
        const step=Math.abs(distances[i]-distances[i-1])
        if(step>16*(span[i].t-span[i-1].t)+.5){plausible=false;break}
        walked+=step
      }
      if(!plausible)continue
      const change=now-begin
      const delay=distances.at(-2)-distances[1]
      const clear=Math.abs(change)>=(fixed?2:2.5) && Math.abs(change)>=.72*walked && delay/change>=.38
      const kind=clear?(change<0?'closing':'opening'):'nearby'
      possible.push({a,b,index,now,begin,kind,span,score:clear?nearest:now+14})
    }
  }
  const choice=possible.sort((x,y)=>x.score-y.score || x.a.id-y.a.id || x.b.id-y.b.id)[0]
  if(!choice)return
  const {a,b,index,kind,now,begin}=choice
  rows=choice.span
  const first=rows[0].t
  const band={index,players:[a.id,b.id]}
  const moving=kind!=='nearby',close=kind==='closing'
  const name=bandTitles[index]
  const title=!moving?'두 선수 위치':close?'간격 좁아짐':'간격 벌어짐'
  const story=!moving?'이 두 선수 사이로 공이 오면 누가 먼저 움직일지 보세요.':
    close?'둘 사이가 좁아졌네요. 공이 이쪽에 오면 누가 먼저 방향을 바꿀까요?':
      '둘 사이에 공간이 생겼어요. 다른 선수가 그 사이로 들어오는지 보세요.'
  const duel=[a,b].map(p=>{
    const old=rows[0].people.get(p.id)
    const step=gap(old,p)
    return {side:p.side,title:p.label+' · '+name,
      why:step<1?'두 위치가 1m 안에 있어요.':'처음 위치에서 약 '+step.toFixed(1)+'m 떨어졌어요.'}
  })
  const moves=moving?[a,b].map(p=>rows.map(q=>q.people.get(p.id).xy)):[]
  const span=(end-first).toFixed(1)
  const spread=moving?'약 '+begin.toFixed(1)+'m → '+now.toFixed(1)+'m':'현재 약 '+now.toFixed(1)+'m'
  return {
    sport:c.sport,t:c.t,at:end,start:first,sides:c.sides,side:c.side,scene:c.scene,period:c.period,
    key:'spacing/'+index+'/'+kind,phase:name+' · '+title,
    source:'두 선수 비교 · 소유 미확인',priority:0,passive:true,duel,direction:c.direction,approximate:c.approximate,
    mapLabel:moving?'밝은 구역 · 두 선수의 이동':'밝은 구역 · 두 선수 위치',
    next:story,
    guide:'전술판에서 두 선수 사이를 보세요. 공이 없어도 서로 가까워지는지, 다른 선수가 들어올 틈이 생기는지 볼 수 있어요.',
    facts:[
      `${span}초간 ${a.label}와 ${b.label}의 간격 · ${spread}`,
      '영상에서 추정한 위치예요. 화면 밖이나 가려진 선수가 있어 인원수나 점유 팀은 판단하지 않아요.',
      'T는 영상에서 붙인 추적 번호예요. 등번호는 #으로 표시해요.'
    ],
    pair:{a:a.id,b:b.id,kind,begin,now},
    board:{...c.board,band,moves,pins:[pin(a,'관찰 선수'),pin(b,'상대 선수')],
      owner:undefined,ball:null,trail:[],passes:[],option:null}
  }
}

// A spectator can read the shape of a play even when possession is unclear.
// Keep this separate from the event ledger, ownership, and scored tactics.
// Screen pairs use player heights, never metres or an assumed field direction.
function localTracks(c, m, recent, raw) {
  const end = c.board.time
  const screen = c.board.screen || !!raw
  const rows = screen ? (raw?.positions || c.screenPositions)?.filter((q) => end - q.t <= 0.52) : recent
  if (!rows || rows.length < 3 || end - rows[0].t < 0.29 || c.t - end > 0.31) return
  const pictures = screen && rows.map((q) => new Map(q.people.map(([id, x, y, h]) => [id, { xy: [x, y], h }])))
  const groups = { H: [], A: [] }
  for (const p of c.board.players) {
    if (!outfield(p) || p.unstable || p.estimated || p.outside) continue
    let path
    if (screen) {
      path = pictures.map((frame) => frame.get(p.id))
      if (path.some((q) => !q)) continue
    } else {
      const player = m.last.people.get(p.id)
      if (
        !player ||
        !continuous(rows, player) ||
        rows.some((q) => q.frame.kitDoubts?.includes(p.id) && !m.ed.players?.[p.id]?.side)
      )
        continue
      path = rows.map((row) => row.people.get(p.id))
    }
    groups[p.side].push({ id: p.id, path })
  }
  if (groups.H.length + groups.A.length < 2 || groups.H.length > 10 || groups.A.length > 10) return
  if (!['H', 'A'].every((side) => c.board.players.some((p) => outfield(p) && p.side === side))) return
  return { groups, rows, screen: !!screen, from: rows[0].t, full: m?.r.projection?.method === 'coordinates' }
}

// For a collective observation only the patch is persistent. Do not
// reconstruct identities, possession, runs or a headcount advantage.
export function visibleCrowd(samples, width) {
  if (!samples?.length) return
  const screen = width > 0,
    end = samples.at(-1).t
  const rows = samples.filter((q) => end - q.t <= 0.52)
  if (rows.length < 3 || end - rows[0].t < 0.29 || rows.some((q) => q.frame.ballReviewed)) return
  const frames = rows.map((row) => {
    const people = [...row.people.values()].filter(
      (p) =>
        outfield(p) && !p.conflict && !row.frame.kitDoubts?.includes(p.id) && (!screen || separated(row, p.id))
    )
    return people.filter((p, i) =>
      people.every(
        (q, j) => i === j || (screen ? Math.hypot(p.x - q.x, p.y - q.y) > 0.45 * p.h : gap(p, q) > 0.85)
      )
    )
  })
  if (frames.some((f) => f.length < 3 || f.length > 20)) return
  const current = frames.at(-1)
  let best
  for (const p of current) {
    const close = (q) =>
      screen
        ? Math.abs(p.x - q.x) <= 2.05 * p.h &&
          Math.abs(p.y - q.y) <= 0.95 * p.h &&
          q.h > 0.7 * p.h &&
          q.h < 1.45 * p.h
        : gap(p, q) <= 9
    const patches = frames.map((people) => people.filter(close))
    if (
      patches.some(
        (group) => group.length < 3 || !group.some((q) => q.side === 'H') || !group.some((q) => q.side === 'A')
      )
    )
      continue
    const floor = Math.min(...patches.map((g) => g.length))
    if (best && floor <= best.floor) continue
    const spread = frames.every((people) =>
      people.some((q) =>
        screen
          ? Math.abs(p.x - q.x) > 3.2 * p.h &&
            Math.abs(p.y - q.y) <= 1.25 * p.h &&
            q.h > 0.7 * p.h &&
            q.h < 1.45 * p.h
          : gap(p, q) >= 14 && gap(p, q) <= 31
      )
    )
    best = { p, floor, spread, ids: patches.at(-1).map((q) => q.id) }
  }
  if (!best) return
  const { p, spread, ids } = best
  const area = screen
    ? p.x < width * 0.34
      ? '화면 왼쪽'
      : p.x > width * 0.66
        ? '화면 오른쪽'
        : '화면 가운데'
    : bandTitles[bandOf(p.xy[1])]
  return {
    shape: true,
    collective: true,
    screen,
    ids,
    from: rows[0].t,
    title: area + ' 밀집',
    lead: area + '에 양 팀 선수가 함께 몰려 있어요.' + (spread ? ' 바깥에도 선수가 보여요.' : ''),
    good: spread
      ? '공을 바깥으로 돌리면 좁은 곳을 빠져나갈 기회가 생겨요.'
      : '상대가 붙기 전에 옆으로 내주면 한 번에 견제를 벗어날 수 있어요.',
    caution: '이 안에서 공을 오래 잡으면 여러 방향에서 압박을 받을 수 있어요.',
    evidence: '같은 구역에 두 팀이 계속 함께 보였어요. 선수의 교대나 수적 우세는 판단하지 않았어요.'
  }
}

// Compare the very same shirts at every sample, including those skipped by
// the UI. Perspective makes a projected "passing lane" unsafe across depths.
function apart(a, b) {
  if (!a.h) return gap(a, b)
  const h = 0.5 * (a.h + b.h)
  if (Math.abs(a.xy[1] - b.xy[1]) > 1.4 * h || Math.max(a.h, b.h) > 1.55 * Math.min(a.h, b.h)) return Infinity
  return gap(a, b) / h
}

function lane(a, b, p) {
  const [x, y] = a.xy,
    dx = b.xy[0] - x,
    dy = b.xy[1] - y
  const u = p.xy[0] - x,
    v = p.xy[1] - y
  const d = dx * dx + dy * dy
  const fraction = (dx * u + dy * v) / d
  return fraction > 0.15 && fraction < 0.85 && Number.isFinite(apart(a, p)) && Number.isFinite(apart(b, p))
    ? Math.abs(dx * v - dy * u) / Math.sqrt(d) / (p.h || 1)
    : Infinity
}

function ballSide(data, side, foot) {
  const { groups, rows, screen, full } = data
  const own = groups[side],
    other = groups[side === 'H' ? 'A' : 'H']
  let ball
  if (screen) {
    const near = [...own, ...other].find((p) => p.id === foot?.id)
    if (!near || rows.some((q) => q.near !== near.id)) return
    ball = near.path
  } else {
    ball = rows.map(({ frame: { b } }) =>
      b?.length >= 6 && b[2] >= 0.2 && !['air', 'manual', 'flow'].includes(b[3]) ? { xy: b.slice(4, 6) } : null
    )
    if (ball.includes(null)) return
  }
  const local = (p) => p.path.every((q, i) => apart(q, ball[i]) <= (screen ? 2.2 : 11))
  const a = own.filter(local),
    b = other.filter(local)
  if (!a.length || !b.length || a.length + b.length < 3) return
  const count = full ? `${a.length} 대 ${b.length}` : '가까운 지원'
  const ids = [...a, ...b].map((q) => q.id)
  const evidence = screen ? '공과 겹쳐 보이는 선수 옆에' : '공 주변에'
  if (a.length >= 2 && b.length >= 2)
    return {
      ids,
      title: '공 주변 경합',
      lead: evidence + ' 양 팀이 함께 모여 있어요.',
      good: '가까운 동료에게 짧게 내주면 상대를 한 번에 벗어날 수 있어요.',
      caution: '한쪽에 몰린 만큼 반대편으로 공이 빠지면 따라가기가 어렵겠어요.'
    }
  if (a.length > b.length)
    return {
      ids,
      title: '공 주변 ' + count,
      lead: evidence + ' 동료 두 명 이상과 상대가 함께 보여요.',
      good: '상대가 한 명에게 붙으면 바로 옆 동료가 받을 수 있어요.',
      caution: '둘이 같은 패스 길에 서면 수비 한 명에게 함께 막힐 수 있어요.'
    }
  return {
    ids,
    title: '공 주변 경합',
    lead: evidence + ' 상대 둘 이상이 우리 선수와 함께 있어요.',
    good: '가까이 붙어 있어 상대의 첫 터치를 견제할 수 있겠어요.',
    caution: '상대가 짧게 주고받으면 혼자 두 길을 막기는 어려워요.'
  }
}

function betweenShirts(data, side) {
  const { groups, screen } = data,
    own = groups[side],
    other = groups[side === 'H' ? 'A' : 'H']
  const low = screen ? 1.4 : 5,
    high = screen ? 5 : 23
  const options = []
  for (let j = 0; j < own.length; j++)
    for (const b of own.slice(j + 1)) {
      const a = own[j]
      if (
        !a.path.every((q, i) => {
          const d = apart(q, b.path[i])
          return d >= low && d <= high
        })
      )
        continue
      const guard = other.find((p) =>
        p.path.every((q, i) => lane(a.path[i], b.path[i], q) <= (screen ? 0.43 : 1.75))
      )
      const third = own.find(
        (p) =>
          p !== a &&
          p !== b &&
          p.path.every((q, i) => {
            const u = a.path[i],
              v = b.path[i],
              x = apart(u, q),
              y = apart(v, q)
            const d = Math.abs(
              (q.xy[0] - u.xy[0]) * (v.xy[1] - u.xy[1]) - (q.xy[1] - u.xy[1]) * (v.xy[0] - u.xy[0])
            )
            return (
              x >= low * 0.7 &&
              x <= high &&
              y >= low * 0.7 &&
              y <= high &&
              d >= 0.45 * gap(u, v) * Math.max(gap(u, q), gap(v, q))
            )
          })
      )
      if (guard || third) options.push({ a, b, guard, third, score: (guard ? 2 : 0) + (third ? 1 : 0) })
    }
  const pick = options.sort((a, b) => b.score - a.score)[0]
  if (!pick) return
  const { a, b, guard, third } = pick
  const ids = [a, b, guard, third].filter(Boolean).map((p) => p.id)
  const links = third ? [a.id, b.id, third.id, a.id] : [a.id, b.id]
  if (guard)
    return {
      ids,
      links,
      guard: guard.id,
      title: third ? '삼각 지원과 견제' : '패스 길 견제',
      lead: third ? '세 명이 삼각형을 이뤘는데 한쪽 길목에 상대가 있어요.' : '동료 두 명 사이에 상대가 서 있어요.',
      good: third
        ? '옆의 세 번째 선수를 거치면 견제를 피해 갈 길이 생겨요.'
        : '둘이 서로 다른 쪽으로 움직이면 중간의 한 명을 흔들 수 있어요.',
      caution: '지금 둘이 곧장 주고받으면 중간에서 끊길 수 있어요.'
    }
  return {
    ids,
    links,
    title: '삼각 지원',
    lead: '동료 세 명이 한 줄로 서지 않고 삼각형을 만들고 있어요.',
    good: '한쪽이 막혀도 옆으로 공을 돌릴 각도가 남아요.',
    caution: '두 선수가 같은 쪽으로 움직이면 패스 길이 하나로 줄어들어요.'
  }
}

function changingGap({ groups, screen }, side) {
  const rivals = groups[side === 'H' ? 'A' : 'H']
  for (const a of groups[side])
    for (const b of rivals) {
      const d = a.path.map((p, i) => apart(p, b.path[i]))
      if (
        !d.every(Number.isFinite) ||
        Math.min(...d) < (screen ? 0.48 : 0.65) ||
        Math.max(...d) > (screen ? 3.6 : 10)
      )
        continue
      const change = d.at(-1) - d[0]
      const path = d.slice(1).reduce((sum, v, i) => sum + Math.abs(v - d[i]), 0)
      if (
        Math.abs(change) < Math.max(screen ? 0.6 : 1.6, path * 0.8) ||
        d.length < 4 ||
        (d.at(-2) - d[1]) / change < 0.23 ||
        Math.min(d[0], d.at(-1)) > (screen ? 1.4 : 4.2)
      )
        continue
      const prefix = screen ? '화면에서 ' : ''
      const ids = [a.id, b.id]
      if (change < 0)
        return {
          ids,
          title: '좁아진 간격',
          lead: prefix + '양 팀 선수 사이가 빠르게 좁아졌어요.',
          good: '가까이 붙으면 상대가 공을 받아도 돌아설 시간을 줄이기 좋아요.',
          caution: '상대가 한 번에 옆으로 내주면 뒤에 남은 공간을 내줄 수 있어요.'
        }
      return {
        ids,
        title: '벌어진 간격',
        lead: prefix + '붙어 있던 두 선수가 서로 떨어졌어요.',
        good: '공이 온다면 상대가 다시 붙기 전에 돌아설 여유가 생기겠어요.',
        caution: '반대로 상대가 먼저 받으면 곧바로 압박하기는 어려워요.'
      }
    }
}

function pairReading(data, side) {
  const { groups, screen } = data,
    own = groups[side],
    other = groups[side === 'H' ? 'A' : 'H']
  const pairs = []
  for (const a of own)
    for (const b of other) {
      const path = a.path.map((p, i) => apart(p, b.path[i]))
      if (path.every((d) => d > (screen ? 0.48 : 0.6) && d <= (screen ? 2.1 : 8))) pairs.push({ a, b, path })
    }
  const nearest = pairs.sort((a, b) => a.path.at(-1) - b.path.at(-1))[0]
  if (nearest) {
    const { a, b, path } = nearest,
      ids = [a.id, b.id]
    const close = Math.max(...path) <= (screen ? 1.05 : 3.6)
    const central = !screen && [a, b].every((p) => p.path.every((q) => bandOf(q.xy[1]) === 1))
    return {
      ids,
      title: (central ? '중앙 ' : '') + (close ? '밀착 견제' : '일대일 간격'),
      lead: close ? '양 팀 선수가 바짝 붙어 보여요.' : '양 팀 선수 사이에 공을 받을 만한 간격이 보여요.',
      good: close
        ? '공이 이쪽으로 오면 상대가 돌아서기 전에 견제하기 좋겠어요.'
        : '상대가 움직이는 방향을 보고 따라갈 여유가 있어요.',
      caution: close
        ? '등 뒤로 빠져나가면 방향을 바꿔 따라가기 어려워요.'
        : '상대가 발밑으로 받으면 돌아설 시간을 줄 수 있어요.'
    }
  }
  for (let j = 0; j < own.length; j++)
    for (const b of own.slice(j + 1)) {
      const a = own[j],
        ids = [a.id, b.id]
      if (!screen && a.path.every((p, i) => Math.abs(p.xy[1] - b.path[i].xy[1]) > 33))
        return {
          ids,
          title: '넓은 좌우 간격',
          lead: '두 동료가 경기장 폭의 절반 이상을 사이에 두고 벌려 섰어요.',
          good: '한쪽에 수비가 몰리면 반대편으로 넘길 선택지가 있어요.',
          caution: '멀리 건너갈 공은 시간이 걸려요. 중간에서 한 번 이어 줄 동료가 중요해요.'
        }
      if (
        a.path.every((p, i) => {
          const d = apart(p, b.path[i])
          return d >= (screen ? 0.8 : 2) && d <= (screen ? 3.2 : 13)
        })
      )
        return {
          ids,
          title: '가까운 지원',
          lead: '두 동료가 짧게 주고받기 좋은 간격을 유지하고 있어요.',
          good: '한쪽으로 압박이 오면 다른 한 명에게 바로 내줄 수 있겠어요.',
          caution: '둘이 더 붙으면 상대 한 명이 두 길을 다 가릴 수 있어요.'
        }
    }
}

// A keeper near a goal anchors the movement even if the ball disappears.
// Without knowing the keeper's team, keep the reading neutral.
function goalRun(c, m, focus) {
  if (
    !m?.last ||
    m.wall ||
    m.card ||
    c.pendingMotion ||
    c.board.screen ||
    !['coordinates', 'tripod'].includes(m.r.projection?.method)
  )
    return
  const { samples, last } = m,
    end = last.t
  const keepers = c.board.players.filter(
    (p) => p.keeper && !p.unstable && Math.min(p.xy[0], 105 - p.xy[0]) <= 13 && Math.abs(p.xy[1] - 34) <= 10
  )
  for (const keeper of keepers) {
    const x = keeper.xy[0] < 52 ? 0 : 105
    const near = samples.filter((q) => end - q.t <= 0.55)
    const seen = near.filter((q) => {
      const p = q.people.get(keeper.id)
      return p?.keeper && p.side === keeper.side && !q.frame.kitDoubts?.includes(p.id) && gap(p, keeper) < 4
    })
    if (seen.length < 2 || end - seen[0].t < 0.18) continue
    for (const actor of c.board.players) {
      const depth = Math.abs(actor.xy[0] - x),
        wing = Math.abs(actor.xy[1] - 34) > 9
      if (
        !outfield(actor) ||
        actor.unstable ||
        actor.side === keeper.side ||
        depth < 3 ||
        depth > 21 ||
        Math.abs(actor.xy[1] - 34) > 17 ||
        depth < Math.abs(keeper.xy[0] - x) + 1.5
      )
        continue
      let first = samples.length - 1
      while (first > 0 && end - samples[first - 1].t <= 1.2 && samples[first - 1].people.has(actor.id)) first--
      const rows = samples.slice(first),
        elapsed = end - rows[0].t
      if (
        elapsed < 0.58 ||
        rows.length < 4 ||
        !continuous(rows, last.people.get(actor.id)) ||
        rows.some((q) => q.frame.kitDoubts?.includes(actor.id) || q.frame.ballReviewed)
      )
        continue
      const path = rows.map((q) => q.people.get(actor.id))
      const progress = Math.abs(path[0].xy[0] - x) - depth
      const length = path.slice(1).reduce((s, p, i) => s + gap(p, path[i]), 0)
      if (
        progress < 3 ||
        progress < length * 0.68 ||
        progress / elapsed > 11 ||
        Math.abs(path[Math.floor(path.length / 2)].xy[0] - x) - depth < progress * 0.2 ||
        Math.abs(path[0].xy[0] - path[Math.floor(path.length / 2)].xy[0]) < progress * 0.2
      )
        continue
      const defending = focus === keeper.side
      const place = wing ? '측면 깊숙이' : '골문 정면으로'
      const ids = [actor.id, keeper.id]
      if (!['H', 'A'].includes(keeper.side)) {
        const firstKeeper = seen.find((q) => q.people.has(actor.id))
        if (
          !firstKeeper ||
          gap(firstKeeper.people.get(actor.id), firstKeeper.people.get(keeper.id)) - gap(actor, keeper) < 2
        )
          continue
        return {
          shape: true,
          threat: true,
          neutral: true,
          ids,
          links: ids,
          runner: actor.id,
          from: rows[0].t,
          title: '골문 앞 접근',
          evidence: '골키퍼의 소속이 불분명해 어느 팀의 공격인지는 단정하지 않았어요.',
          lead: '한 선수가 ' + place + ' 달리면서 골키퍼와 가까워지고 있어요.',
          good: '이쪽으로 공이 온다면 골키퍼가 먼저 나와 거리를 좁힐 수 있어요.',
          caution: '수비는 공을 따라가다가 골문 앞의 다른 움직임을 놓치지 않아야 해요.'
        }
      }
      return {
        shape: true,
        threat: true,
        side: defending ? keeper.side : actor.side,
        ids,
        links: ids,
        runner: actor.id,
        from: rows[0].t,
        title: (wing ? '측면' : '중앙') + ' 침투' + (defending ? ' 대응' : ''),
        evidence: `최근 ${elapsed.toFixed(1)}초 동안 골라인 쪽으로 약 ${progress.toFixed(1)}m 이동했어요.`,
        lead: (defending ? '상대 한 명이 ' : '한 선수가 ') + place + ' 파고들며 골키퍼 쪽으로 달려가요.',
        good: defending
          ? '골키퍼가 골문 앞에서 슈팅 각도를 좁힐 수 있는 자리예요.'
          : wing
            ? '수비를 측면으로 끌어내면 중앙에 늦게 뛰어들 자리가 생겨요.'
            : '여기서 공을 받으면 골문을 향해 바로 마무리할 수 있어요.',
        caution: defending
          ? '수비가 공만 보다가 등 뒤로 뛰는 선수를 놓칠 수 있어요.'
          : wing
            ? '직접 노리기엔 각도가 좁아요. 뒤쪽에서 받아 줄 동료가 필요해요.'
            : '공이 너무 깊이 들어오면 골키퍼가 먼저 나와 잡을 수 있어요.'
      }
    }
  }
}

// Explain the trade-off in a detected movement. A coach's more specific
// observation (including a blocked alternative) always has precedence.
function tradeOff(c, m) {
  if (c.runner?.kind === 'overlap')
    return {
      good: '바깥을 돌아가는 동료 때문에 수비가 공과 주자를 함께 봐야 해요.',
      caution: '공을 잃으면 올라간 선수 뒤의 측면이 비기 쉬워요.'
    }
  if (c.runner?.kind === 'underlap')
    return {
      good: '안쪽으로 뛰는 선수에게 수비가 붙으면 바깥에서 공을 몰고 갈 여유가 생겨요.',
      caution: '안쪽에 선수가 몰리면 동료끼리 패스 길을 가릴 수도 있어요.'
    }
  if (c.key?.startsWith('loss/') && c.phase.includes('동반 압박'))
    return {
      caution: '첫 압박을 뚫리면 둘이 나간 뒤쪽을 남은 선수가 막아야 해요.'
    }
  if (c.key?.startsWith('loss/') && c.phase.includes('공 회수'))
    return {
      caution: '막 되찾은 공을 서둘러 앞으로 보내면 다시 압박을 받을 수 있어요.'
    }
  if (c.key === 'press')
    return {
      caution: '두 명이 한쪽에 붙은 만큼 반대편으로 빠지는 패스가 위험해요.'
    }
  if (c.key === 'compact')
    return {
      caution: '한쪽으로 길게 넘기는 공이 나오면 바깥 수비의 대응이 중요해요.'
    }
  if (['triangleOption', 'triangle', 'support'].includes(c.key))
    return {
      caution: '받으러 온 동료가 멈추면 수비가 패스 길을 선점할 수 있어요.'
    }
  if (c.key === 'width')
    return {
      caution: '반대편까지 한 번에 넘기려면 공이 가는 동안 수비도 움직일 수 있어요.'
    }
  if (c.key?.includes('/oneTwo/'))
    return {
      caution: '둘이 함께 전진해서 공을 잃으면 뒤에서 받쳐 줄 동료가 필요해요.'
    }
  if (!c.key?.startsWith('shape/')) return {}
  const trend = m?.trend
  if (trend?.kind === 'width')
    return trend.width > 0
      ? {
          good: '양쪽으로 벌려 상대 수비도 넓게 움직이게 만들 수 있어요.',
          caution: '좌우가 벌어진 만큼 가운데에서 패스를 연결할 선수가 필요해요.'
        }
      : {
          good: '안쪽에 모여서 중앙으로 들어오는 공을 함께 막기 좋아요.',
          caution: '반대편 측면으로 한 번에 넘어가면 따라가기 어려울 수 있어요.'
        }
  if (trend?.kind === 'length')
    return trend.length > 0
      ? {
          good: '앞선에서 길게 받아 주면 한 번에 전진할 여지가 있어요.'
        }
      : {
          caution: '앞뒤를 좁힐 때는 수비 뒷공간으로 넘어가는 공도 대비해야 해요.'
        }
  if (trend?.kind === 'shift')
    return {
      good: '여럿이 같은 쪽으로 움직이니 그쪽에서 서로 도와줄 수 있어요.',
      caution: '공이 반대쪽으로 빠지면 다시 건너가야 할 거리가 길어져요.'
    }
  return {}
}

// Use the same subjects as the detailed image comparison. Re-selecting
// from a shorter window could point to a different pair in the still.
function imageLayout(c, focus) {
  const layout = c.layout,
    read = layout?.screenReading
  if (
    !read ||
    !['between', 'pair'].includes(read.kind) ||
    layout.scene !== c.scene ||
    layout.period !== c.period ||
    layout.t !== c.t ||
    !layout.passive
  )
    return
  const { a, b, rival } = read
  const common = { shape: true, screen: true, comparison: true, from: layout.start, links: [a, b] }
  if (read.kind === 'pair')
    return {
      ...common,
      ids: [a, b],
      side: focus || undefined,
      title: '일대일 간격',
      lead: '양 팀 선수가 서로 나란히 서 있어요.',
      good: '공이 이쪽으로 오면 바로 옆에서 견제할 수 있는 간격으로 보여요.',
      caution: '한쪽이 갑자기 방향을 바꾸면 뒤에 틈이 생길 수 있어요.'
    }
  const attacking = c.board.players.find((p) => p.id === a)?.side
  const defending = focus && focus !== attacking
  return {
    ...common,
    ids: [a, b, rival],
    guard: rival,
    side: focus || attacking,
    title: '패스 길 견제',
    lead: defending ? '상대 두 선수 사이에 우리 선수가 보여요.' : '동료 두 명을 잇는 길목에 상대가 있어요.',
    good: defending
      ? '공이 직선으로 오면 중간에서 끊어낼 기회예요.'
      : '동료 한 명이 옆으로 빠지면 패스 각도를 바꿀 수 있어요.',
    caution: defending
      ? '상대가 옆으로 움직여 각도를 바꾸면 길이 열릴 수 있어요.'
      : '지금 바로 연결하면 공이 상대에게 걸릴 수 있어요.'
  }
}

// For a specific play, use the coach's own assessment, not a more generic
// position reading. Never make the presentation layer manufacture an event.
export function withPlay(c, m, focus, picturesAt) {
  if (!c?.board || c.obscured || c.playStory || (c.wait && !c.soft) || c.state === '팀 구분 확인 중') return c
  const screen = !!c.board.screen
  if (!c.wait && !c.inconclusive && c.phase && (c.good || c.caution || c.next)) {
    const lead = c.good || c.caution || c.next
    const extra = tradeOff(c, m)
    const tactic = c.tactics?.find(
      (t) => t.title !== c.phase && t.criteria?.filter((q) => q.pass === true).length >= 2
    )
    c.playStory = {
      title: c.phase,
      lead,
      good: c.good || extra.good,
      caution: c.caution || extra.caution,
      next: c.next,
      style: tactic?.title,
      side: c.side,
      screen,
      from: c.start
    }
    return c
  }
  const comparison = screen && imageLayout(c, focus)
  if (comparison) {
    c.playStory = comparison
    return c
  }
  const run = goalRun(c, m, focus)
  if (run) {
    c.playStory = run
    return c
  }
  const recent = m?.samples.filter((q) => c.board.time - q.t <= 0.52)
  if (recent?.some((q) => q.frame.ballReviewed)) return c
  const fixed = ['coordinates', 'tripod'].includes(m?.r.projection?.method)
  const raw =
    !fixed && recent?.some((q) => !q.frame.calibrated && !q.frame.fieldLines && !q.frame.overhead)
      ? picturesAt(m)
      : null
  const data = localTracks(c, m, recent, raw)
  const group = () => {
    const story = screen ? c.screenCrowd : raw ? raw.crowd() : visibleCrowd(recent)
    if (story) c.playStory = story
    return c
  }
  if (!data) return group()
  const preferred =
    c.screenFoot?.side ||
    (data.groups.A.length > data.groups.H.length
      ? 'A'
      : data.groups.H.length > data.groups.A.length
        ? 'H'
        : c.side)
  const sides = focus === 'H' || focus === 'A' ? [focus] : [preferred, preferred === 'H' ? 'A' : 'H']
  for (const read of [ballSide, changingGap, betweenShirts, pairReading])
    for (const side of sides) {
      const story = read(data, side, c.screenFoot)
      if (story) {
        const ids = new Set(story.ids)
        const people = c.board.players.filter((p) => ids.has(p.id))
        const bands = new Set(people.map((p) => bandOf(p.xy[1])))
        const area = !data.screen && bands.size === 1 && people.length >= 2 ? bandTitles[[...bands][0]] : ''
        const title = area && !story.title.includes(area) ? area + ' · ' + story.title : story.title
        const neutral =
          !focus && (read === changingGap || (read === pairReading && people.some((p) => p.side !== side)))
        const links = story.links || (story.ids.length === 2 ? story.ids : undefined)
        c.playStory = {
          ...story,
          title,
          links,
          side: neutral ? undefined : side,
          screen: data.screen,
          from: data.from,
          shape: true
        }
        return c
      }
    }
  return group()
}
