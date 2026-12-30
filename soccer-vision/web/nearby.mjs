// Evidence in a small area of the visible pitch. Leave unseen players and
// off-camera space out of the count. Keep exact distances on the review card.
import { continuous } from './progression.mjs'
import { separated } from './spacing.mjs'

const gap=(p,q)=>Math.hypot(p.xy[0]-q.xy[0],p.xy[1]-q.xy[1])
const near=(a,b)=>!b.keeper && b.id!==a.id && gap(a,b)<=12
const pin=(p,title)=>({id:p.id,title})

// Count a pair only after two separate tracks have stayed near the same
// player. An extra box at a crossing, or jitter across 6m, is not support.
export function pressurePair(m) {
  const {owner}=m.shape
  if(!owner)return
  const pair=[...m.last.people.values()]
    .filter(p=>!p.keeper && p.side===(owner.side==='H'?'A':'H') && gap(owner,p)<=6)
    .sort((p,q)=>gap(owner,p)-gap(owner,q)).slice(0,2)
  if(pair.length<2)return
  if(m.r.projection?.method==='coordinates')return pair
  if(gap(owner,pair[1])>5.5)return
  const samples=m.samples
  let start=samples.length-1
  while(start>0 && m.last.t-samples[start].t<.29)start--
  if(samples.length-start<3 || m.last.t-samples[start].t<.29)return
  const rows=samples.slice(start)
  if(![owner,...pair].every(p=>continuous(rows,p)))return
  const participants=new Set([owner.id,pair[0].id,pair[1].id])
  if(rows.every(row=>pair.every(p=>separated(row,p.id,participants) &&
      gap(row.people.get(owner.id),row.people.get(p.id))<=6.9)))return pair
}

function triangle(rows, owner, group) {
  const angle = (a,p,q) => {
    const [x,y]=a.xy
    const dot=(p.xy[0]-x)*(q.xy[0]-x)+(p.xy[1]-y)*(q.xy[1]-y)
    const v=dot/(gap(a,p)*gap(a,q))
    return Math.acos(Math.max(-1,Math.min(1,v)))*180/Math.PI
  }
  for(let i=0; i<group.length-1; ++i)for(const other of group.slice(i+1)){
    const one=group[i]
    if(Math.min(one.d,other.d,gap(one,other))<4)continue
    const clear=rows.every(({people})=>{
      const separation=angle(people.get(owner.id),people.get(one.id),people.get(other.id))
      return separation>=48 && separation<=135
    })
    if(clear)return [one,other,Math.round(angle(owner,one,other))]
  }
}

// A shrinking gap can come from the carrier alone. Require actual movement
// by the player being credited and the same visible tracks throughout.
function approaching(rows, owner, player) {
  if(rows.length<3 || rows.at(-1).t-rows[0].t<.49 || !continuous(rows,player))return
  const first=rows[0].people
  const before=first.get(player.id), at=first.get(owner.id)
  const then=gap(at,before), now=gap(owner,player)
  const gained=then-now
  if(gained<1.8 || gap(before,owner)-now<1.3 || gap(player,before)<1.4)return
  const mid=rows[Math.floor(rows.length/2)].people
  const halfway=gap(mid.get(owner.id),mid.get(player.id))
  if(halfway<now-.55 || halfway>then+.55)return
  return `${player.label}와 ${owner.label} 간격 · ${then.toFixed(1)}m → ${now.toFixed(1)}m`
}

// The direction belongs to the proposed receiver. Other nearby shirts
// do not tell us whether this particular lane leads away from the line.
export function supportStory(c,m,option,close) {
  const {wide,owner}=m.shape
  const short=option.length<=(c.approximate?14:16)
  c.key=short?'support':'lane'
  if(short)c.good=close
    ? '수비가 붙었는데 받아 줄 동료가 보이네요. 짧게 내주면 어떨까요?'
    : wide
      ? '측면에 공이 있지만 근처에 동료가 있어요. 짧게 주고 다시 뛸까요?'
      : '공 주위에 동료가 모여 있네요. 짧게 주고 다시 받을까요?'
  if(m.card || !c.watchFor || !c.proposal)return
  const rows=m.samples.filter(row=>m.last.t-row.t<=.39)
  if(rows.length<3 || m.last.t-rows[0].t<.19)return
  const target=m.last.people.get(option.to)
  if(!target || target.keeper || owner.keeper || !continuous(rows,owner) || !continuous(rows,target))return
  const offsets=rows.map(row=>{
    const a=row.people.get(owner.id).xy,b=row.people.get(target.id).xy
    return {inward:Math.abs(a[1]-34)-Math.abs(b[1]-34),along:Math.abs(a[0]-b[0]),across:Math.abs(a[1]-b[1])}
  })
  const limit=c.approximate?4:2.5
  let kind,label,title,why,line
  const delta=offsets.at(-1)
  const span='약 '+Math.abs(delta.inward).toFixed(1)+'m'
  if(offsets.every(p=>p.inward>=limit)){
    kind='inside'
    label='안쪽'
    title='안쪽 패스 지원'
    why='안쪽 동료에게 내주면 터치라인에서 벗어나 양쪽을 쓸 수 있어요. 받는 순간 수비가 따라가는지 보세요.'
    line=close?'바짝 붙었죠. 안쪽에 동료가 받쳐 주네요. 저쪽으로 빼 볼까요?':
      wide?'측면에서 안쪽으로 빠져나갈 길이 보이네요. 저 동료에게 내줄까요?':
      '한 명이 공보다 안쪽에 자리를 잡았네요. 가운데로 한 번 모아 볼까요?'
  }else if(offsets.every(p=>p.inward<=-limit)){
    kind='outside'
    label='바깥쪽'
    title='바깥쪽 패스 지원'
    why='바깥쪽 선수가 공을 받으면 상대 수비가 따라가면서 안쪽에 틈이 생길 수 있어요. 그 자리를 누가 쓸지 보세요.'
    line=close?'수비가 붙어도 바깥쪽에 받을 동료가 있어요. 옆으로 빼 볼까요?':
      wide?'바깥에 한 명 더 있죠. 터치라인 쪽 동료에게 한 번 더 벌려 줄까요?':
      '바깥쪽 동료가 폭을 넓혀 뒀네요. 이쪽으로 보내 수비를 끌어낼까요?'
  }else if(wide && offsets.every(p=>p.across<=1.8 && p.along>=5)){
    kind='parallel'
    label='터치라인'
    title='터치라인 방향 지원'
    why='터치라인을 따라 공이 오가면 수비는 패스 길과 안으로 들어오는 움직임을 함께 살펴야 해요.'
    line=close?'수비가 붙어도 같은 쪽에 한 명 더 있네요. 터치라인을 따라 줄까요?':
      '둘 다 측면에 서 있죠. 터치라인을 따라 동료한테 바로 줄까요?'
  }else return
  const fact=owner.label+' 기준 · '+target.label+' '+(kind==='parallel'?
    '터치라인 방향으로 약 '+delta.along.toFixed(1)+'m':span+' 더 '+label)
  c.supportMove={kind,from:owner.id,to:target.id,start:rows[0].t}
  c.phase=title
  c.good=line
  c.guide=why
  c.proposal.basis.push(fact)
  c.facts.push(fact)
  const pin=c.board.pins.find(p=>p.id===target.id && p.kind==='option')
  if(pin)pin.title=label+' 후보'
  c.reaction={...c.watchFor,tone:'good',line}
}

export function nearbyStory(c,m){
  const {owner, support, opponents, wide}=m.shape
  if(!owner || owner.keeper || m.card)return false
  const rows=m.samples.filter(s=>m.last.t-s.t<=.85)
  const recent=rows.filter(s=>m.last.t-s.t<=.45)
  if(!recent.length||m.last.t-recent[0].t<.29 || !continuous(recent,owner))return false
  const friends=support.filter(p=>!p.keeper && continuous(recent,p))
  const defenders=opponents.filter(p=>near(owner,p)).sort((a,b)=>gap(a,owner)-gap(b,owner))
  if(continuous(rows,owner)) {
    for(const p of defenders){
      if(gap(owner,p)>6)break
      const fact=approaching(rows,owner,p)
      if(!fact)continue
      c.phase='압박 접근'
      c.key='closing'
      c.caution=wide?'상대가 빠르게 다가오네요. 터치라인 쪽으로 더 가면 길이 좁아져요.': '수비가 거리를 좁히고 있어요. 한 번 더 끌기 전에 공을 뺄 수 있을까요?'
      c.facts.push(fact)
      c.board.pins.push(pin(p,'접근 수비'))
      return true
    }
    for(const p of friends) {
      const fact=approaching(rows,owner,p)
      if(!fact)continue
      c.phase='가까운 지원'
      c.key='arriving'
      c.good='동료가 공 쪽으로 다가와 주네요. 짧게 패스할 곳이 생기겠어요.'
      c.board.pins.push(pin(p,'다가온 동료'))
      c.facts.push(fact)
      return true
    }
  }
  const allies=support.filter(p=>near(owner,p))
  const outnumbered=defenders.length>allies.length+1
  if(outnumbered && [...allies,...defenders].every(p=>continuous(recent,p)) &&
    recent.every(row=>{
      const a=row.people.get(owner.id)
      const group=[...row.people.values()].filter(p=>near(a,p))
      return group.filter(p=>p.side===a.side).length===allies.length && group.length===allies.length+defenders.length
    })) {
    c.phase='공 주변 수적 열세'
    c.key='outnumbered'
    c.caution=`공 근처에 보이는 우리 쪽은 ${allies.length+1}명, 상대는 ${defenders.length}명이에요. 더 모이기 전에 빼내면 어떨까요?`
    c.board.pins.push(...defenders.slice(0,2).map(p=>pin(p,'주변 수비')))
    c.facts.push(`${owner.label} 중심 12m · 공격 ${allies.length+1}명, 수비 ${defenders.length}명 · 보이는 필드 선수 기준`)
    return true
  }
  const result=triangle(recent,owner,friends)
  if(result) {
    const [one,other,degrees]=result
    c.key='triangle'
    c.phase='삼각 지원'
    c.good=wide?'측면인데도 동료 두 명이 다른 각도로 받쳐 줘요. 어느 쪽으로 나올까요?':
      '동료 두 명이 다른 각도에서 삼각형을 만들었어요. 수비가 한쪽에 붙으면 다른 쪽을 보세요.'
    c.facts.push(`${owner.label}에서 본 ${one.label}와 ${other.label} 사이 각도 약 ${degrees}°`)
    c.board.pins.push(pin(one,'가까운 동료'),pin(other,'두 번째 동료'))
    return true
  }
  const inside=wide && friends.find(p=>Math.abs(p.xy[1]-34)<Math.abs(owner.xy[1]-34)-5)
  if(inside) {
    c.phase='측면과 안쪽 연결'
    c.key='inside'
    c.next='안쪽에 받쳐 주는 동료가 보이네요. 선을 타고 갈까요, 안으로 내줄까요?'
    c.board.pins.push(pin(inside,'안쪽 동료'))
    c.facts.push(`${inside.label} · 공 근처 선수보다 측면에서 ${Math.abs(inside.xy[1]-owner.xy[1]).toFixed(1)}m 안쪽`)
    return true
  }
  return false
}

// Foot boxes can wobble when a stride crosses a painted stripe. For this
// fallback, only describe the change visible in the image. Normalise by
// both heights so that zooming alone cannot create an approach.
function screenApproach(rows,to,rival) {
  if(rows.length<5)return false
  const widths=[]
  for(const row of rows){
    const p=row.people.get(to.id),q=row.people.get(rival.id)
    if(p?.side!==to.side || q?.side!==rival.side || p.keeper || q.keeper)return false
    const a=row.frame.p.find(v=>v[0]===to.id),b=row.frame.p.find(v=>v[0]===rival.id)
    if(!a || !b || a[5]<=a[3] || b[5]<=b[3])return false
    const h=a[6]-a[4],k=b[6]-b[4]
    if(Math.min(h,k)<10 || Math.min(h,k)/Math.max(h,k)<.62 || Math.abs(a[6]-b[6])>.48*(h+k)/2)return false
    const dx=(a[3]+a[5]-b[3]-b[5])/(h+k)
    if(widths.length && Math.abs(dx-widths.at(-1))>.5)return false
    widths.push(dx)
  }
  const open=Math.abs(widths[0]),close=Math.abs(widths.at(-1))
  return open>=2 && close<=1.75 && open-close>=.45 &&
    widths.every(v=>v*widths[0]>0 && Math.abs(v)<open+.2) &&
    Math.abs(widths[Math.floor(widths.length/2)])<open-.18
}

// A pass can be recorded several samples after the receiver first appears
// next to the ball. Compare the same two players, not two different markers.
export function receptionPressure(m, pass) {
  if(!pass || !Number.isFinite(pass.after) || pass.after>2.5) return
  const rows=m.samples.filter(s=>s.t>=pass.start && s.t>=pass.end-1.2 && s.t<=pass.end+.00001)
  const end=rows.at(-1)
  const to=end?.people.get(pass.to)
  if(!to || to.side!==pass.team || end.owner?.id!==pass.to || pass.end-end.t>.06)return
  const seen=rows.findIndex(s=>s.owner?.id===to.id && s.owner.side===to.side &&
    s.frame.b?.length>=6 && !['air','flow'].includes(s.frame.b[3]))
  if(seen<0 || end.t-rows[seen].t<.39)return
  const segment=rows.slice(seen)
  if(segment.some(s=>s.owner && s.owner.id!==to.id))return
  const opposite=pass.team==='H'?'A':'H'
  const rival=[...end.people.values()].filter(p=>p.side===opposite && !p.keeper)
    .sort((p,q)=>gap(p,to)-gap(q,to))[0]
  if(!rival)return
  if(!continuous(segment,to) || !continuous(segment,rival)){
    if(!screenApproach(segment,to,rival))return
    return {screenOnly:true,fact:`${to.label}와 ${rival.label} 사이가 화면에서 좁아졌어요. ${segment.length}장 연속 관측 · 간격 변화량은 보류`,
      line:'공을 받고 나서 수비와 간격이 금방 좁아지네요. 한 번 더 내줄 곳을 볼까요?'}
  }
  const first=segment[0]
  const before=first.people.get(to.id)
  const old=gap(before,first.people.get(rival.id)), now=gap(to,rival)
  if(old<4 || now>2.5 || old-now<1.8 ||
     [...first.people.values()].some(p=>p.side===opposite && gap(p,before)<3.6))return
  return {
    fact:`${to.label}와 ${rival.label} 간격 · 공이 처음 가까워진 뒤 ${(end.t-first.t).toFixed(1)}초 동안 ${old.toFixed(1)}m → ${now.toFixed(1)}m`,
    line:'받을 땐 여유가 있었는데 수비와 간격이 금방 좁아졌네요. 다시 돌려줄 곳이 필요해요.'
  }
}

// A viewer can see the carrier gain room without a completed pass appearing
// in the event log. Link only the exact earlier observation, within this shot.
const identity=(owner,row)=>'carry/'+owner.side+'/'+owner.id+'/'+row.t
const marker=(row,p)=>[...row.people.values()]
  .filter(q=>!q.keeper && (q.side==='H'||q.side==='A') && q.side!==p.side)
  .sort((a,b)=>gap(a,p)-gap(b,p))[0]
function observedChange(rows, owner, nearest, friends, allSeen) {
  const old=rows[0]
  const was=old.owner
  const first=marker(old,was)
  const moved=gap(was,owner)
  const change=(p,phase,label,tone,line)=>{
    const before=gap(was,old.people.get(p.id))
    const now=gap(owner,p)
    return {phase,tone,line,reference:pin(p,label),
      fact:`${owner.label}와 ${p.label} 간격 · ${before.toFixed(1)}m → ${now.toFixed(1)}m`}
  }
  if(first && nearest) {
    const before=gap(was,first),now=gap(owner,nearest)
    const current=rows.at(-1).people.get(first.id)
    if(before<=3 && now>=4.5 && now-before>=2 && current?.side===first.side &&
       continuous(rows,current) && moved>=2.5)
      return change(current,'압박 벗어나기','멀어진 수비','good',
        '패스 없이 공을 지키면서 수비와 간격을 벌렸네요. 선택할 시간이 생겼어요.')
    if(before>=4.5 && now<=2.5 && continuous(rows,nearest))
      return change(nearest,'압박 도착','다가온 수비','caution',
        '공을 갖고 있는 사이 수비가 바짝 붙었어요. 아까보다 내줄 시간이 줄었죠.')
  }
  for(const p of friends) {
    const prior=old.people.get(p.id)
    if(p.keeper || !prior || p.d>13 || gap(prior,was)<16 || gap(prior,owner)-p.d<2.5 || !continuous(rows,p))continue
    return change(p,'지원 합류','다가온 동료','good',
      '동료가 가까이 다가와 받쳐 주네요. 이제 짧게 빼낼 곳이 하나 더 보여요.')
  }
  if(!allSeen || moved<3.7)return
  const inside=Math.abs(was.xy[1]-34)-Math.abs(owner.xy[1]-34)
  if(inside>=3 && Math.abs(was.xy[1]-34)>=15)
    return {phase:'안쪽 드리블',tone:'good',line:'동료에게 주지 않고 직접 안으로 몰고 왔네요. 측면에 빈자리가 생기는지 보세요.',
      fact:`${owner.label} · 공과 함께 안쪽으로 약 ${inside.toFixed(1)}m 이동`}
}

export function followCarrier(c,m){
  const {owner,support}=m.shape
  if(!m.shape.attack || owner.keeper || c.wait || c.inconclusive || c.priority>1 || m.card ||
     !c.board?.ball || !m.last.frame.b?.length)return
  if(!c.passive && !['guard','width','triangleOption'].includes(c.key)) {
    c.observation={key:identity(owner,m.last),topic:'공을 지킨 뒤'}
  }
  const rows=[]
  let seen=0,latest=m.last.t
  for(let i=m.samples.length-1;i>=0;--i){
    const q=m.samples[i],elapsed=m.last.t-q.t
    if(elapsed>1.6 || latest-q.t>.38 || q.people.get(owner.id)?.side!==owner.side ||
       (q.frame.owner!=null && q.frame.owner!==owner.id))break
    rows.unshift(q)
    if(!q.owner || ['air','flow'].includes(q.frame.b?.[3]))continue
    latest=q.t
    seen++
  }
  if(seen<3 || seen*2<rows.length || m.last.t-rows[0].t<.7 || !continuous(rows,owner))return
  const nearest=marker(m.last,owner)
  for(let i=0; i<rows.length; i++){
    const from=rows[i]
    if(m.last.t-from.t<.7)break
    if(from.owner?.id!==owner.id || ['air','flow'].includes(from.frame.b?.[3]))continue
    const span=rows.slice(i)
    const change=observedChange(span,owner,nearest,support,seen===rows.length)
    if(!change)continue
    const list=c.changes??=[]
    list.push({...change,key:identity(owner,from),start:m.last.t,since:from.t})
  }
}

const flankKey=(side,at)=>'flank/'+side+'/'+at
const outfield=p=>!p.keeper && (p.side==='H'||p.side==='A')
const wideOwner=(row,side)=>row.owner?.side===side && !row.owner.keeper &&
  Math.abs(row.owner.xy[1]-34)>=17 && row.frame.b.length>=6 && !['air','flow'].includes(row.frame.b[3])

// A lateral shift is a group observation, not a guessed change of formation.
// Compare identical defenders during one continuous, observed possession.
// When the camera can move, reject translation shared by both teams.
export function followBlock(c,m) {
  if(c.wait || c.inconclusive || !m.shape.attack || !c.board?.ball || m.wall ||
     m.shape.opponents.length<8 || m.samples.length<4)return
  const {team,last,samples}=m
  if(['low','mid'].includes(c.opposing?.id) && wideOwner(last,team) &&
    (c.supportMove || ['support','wing','centre'].includes(c.key) && !c.reaction) && !c.plan && !c.caution &&
    c.priority===1 && !c.passive) {
    if(c.supportMove){
      delete c.supportMove
      delete c.reaction
      delete c.good
      delete c.guide
      c.phase=m.phase.title
    }
    if(c.proposal) {
      c.facts=c.facts.filter(f=>!c.proposal.basis.includes(f))
      c.board.pins=c.board.pins.filter(p=>p.kind!=='option')
      c.board.option=null
      delete c.proposal
    }
    c.next=c.opposing.id==='mid'?
      '공이 바깥에 있죠. 중원에 모인 수비가 몇 명이나 이쪽으로 올까요?':
      '골문 앞에 있던 수비 중 몇 명이 측면까지 움직일까요?'
    c.prefer='next'
    c.watchFor=undefined
    c.observation={topic:'수비 이동',key:flankKey(team,last.t),tone:'next'}
  }
  // Work backwards once. A missing defender stays out of all longer spans.
  const atEnd=[...last.people.values()].filter(outfield)
  if(atEnd.filter(p=>p.side!==team).length<8)return
  let people=atEnd
  const fixed=['coordinates','tripod'].includes(m.r.projection?.method)
  let calibrated=true,measured=0,latest=last.t
  for(let i=samples.length-1;i>=0;--i){
    const row=samples[i],span=last.t-row.t
    if(span>2.8 || latest-row.t>.48 || row.owner && row.owner.side!==team ||
       row.frame.owner!=null && row.people.get(row.frame.owner)?.side!==team)break
    calibrated&&=!!row.frame.calibrated
    if(row.frame.b.length>=6 && !['flow','air'].includes(row.frame.b[3])){measured++;latest=row.t}
    if(i<samples.length-1){
      const next=samples[i+1]
      people=people.filter(p=>{
        const before=row.people.get(p.id)
        return before && before.side===p.side && !before.keeper &&
          gap(before,next.people.get(p.id))<=1.25+12*(next.t-row.t)
      })
    }
    if(span<1.2 || measured<.75*(samples.length-i) || !wideOwner(row,team))continue
    const defenders=people.filter(p=>p.side!==team)
    if(defenders.length<8)break
    const direction=Math.sign(row.owner.xy[1]-34)
    const step=p=>direction*(p.xy[1]-row.people.get(p.id).xy[1])
    const advancing=defenders.filter(p=>step(p)>=2.5)
    const movement=()=>{
      const selected=advancing.sort((a,b)=>step(b)-step(a)||a.id-b.id).slice(0,3)
      return {
        moves:selected.map(p=>samples.slice(i).map(q=>q.people.get(p.id).xy)),
        tracked:selected.map(p=>({id:p.id,title:'측면 이동',kind:'movement'}))
      }
    }
    if(advancing.length<Math.ceil(defenders.length*.6)) {
      const intoMiddle=(fixed||calibrated) && advancing.length<=2 && m.card?.flows?.findLast(p=>
        p.pass && p.from===row.owner.id && p.to===last.owner?.id && p.known<=last.t &&
        p.start>=row.t-.15 && p.start<=row.t+1.2 && c.passIds?.includes(p.id) &&
        Math.abs(p.a[1]-34)-Math.abs(p.b[1]-34)>=8)
      if(intoMiddle) {
        const list=c.changes??=[]
        const y=Math.abs(intoMiddle.a[1]-34)-Math.abs(intoMiddle.b[1]-34)
        const count=advancing.length
        list.push({key:flankKey(team,row.t),at:last.t,tone:'next',phase:'측면에서 안쪽으로',result:true,...movement(),
          line:count?`이쪽으로 크게 움직인 수비는 ${count}명, 공은 패스로 안으로 들어왔어요.`:
            '수비가 측면으로 크게 옮겨 오지 않았네요. 공은 패스로 안으로 들어왔어요.',
          fact:`같은 수비 ${defenders.length}명 중 ${count}명이 측면으로 2.5m 이상 이동 · 패스 도착점은 중앙에 ${y.toFixed(1)}m 더 가까워요.`})
        continue
      }
      if(span>=2.4 && (fixed||calibrated) && advancing.length<=2 &&
        wideOwner(last,team) && Math.sign(last.owner.xy[1]-34)===direction){
        const list=c.changes??=[]
        const count=advancing.length
        list.push({key:flankKey(team,row.t),at:last.t,tone:'next',phase:'수비 이동 확인',result:true,...movement(),
          line:count?`계속 보인 수비 ${defenders.length}명 중 ${count}명만 이쪽으로 크게 움직였어요.`:
            `수비 ${defenders.length}명을 계속 봤는데 이쪽으로 크게 움직인 선수는 없네요.`,
          fact:`같은 수비 ${defenders.length}명 중 ${count}명 · ${span.toFixed(1)}초 동안 이쪽으로 2.5m 이상 이동`})
      }
      continue
    }
    const median=group=>group.map(step).sort((a,b)=>a-b)[Math.floor(group.length/2)]
    const distance=median(defenders)
    if(distance<3)continue
    if(!fixed && !calibrated) {
      const same=people.filter(p=>p.side===team)
      if(same.length<4 || distance-median(same)<1.6)continue
    }
    const list=c.changes??=[]
    list.push({key:flankKey(team,row.t),at:last.t,tone:'next',phase:'수비의 측면 이동',...movement(),result:true,
      line:`수비 ${advancing.length}명이 아까 공이 있던 측면으로 움직였어요. 반대쪽 공간도 눈여겨볼 만해요.`,
      fact:`같은 수비 ${defenders.length}명 중 ${advancing.length}명 · ${span.toFixed(1)}초 동안 그쪽으로 2.5m 이상 이동 · 중앙값 ${distance.toFixed(1)}m`})
  }
}

// Describe movement relative to the pitch rather than assuming a flank
// from the camera's up/down axis. Both ends of every path were measured.
export function groupShift(c, trend, paths, direction) {
  const { axis, shift, rivals, tracks } = trend
  const along = Math.sign(shift)
  const n = paths.length
  const step = p => p.delta[axis] * along
  const towards = paths.filter(p=>Math.abs(p.first[1]-34)-Math.abs(p.xy[1]-34)>=1.5)
  const away = paths.filter(p=>Math.abs(p.xy[1]-34)-Math.abs(p.first[1]-34)>=1.5)
  const twoThirds=Math.max(3,Math.ceil(n*.7))
  const count = k => k===n ? n+'명' : n+'명 중 '+k+'명'
  const side = c.side==='H'?'A':'H'
  let headline, watch, lead = paths, title='동반 이동'
  if (axis===1) {
    c.facts.push(`중앙 쪽으로 ${towards.length}명 · 바깥쪽으로 ${away.length}명 · 양 골문을 이은 선과의 거리가 1.5m 이상 달라진 선수만 세요.`)
    if (towards.length>=twoThirds) {
      c.phase='중앙 쪽 동반 이동'
      headline=`${count(towards.length)}이 안쪽으로 들어오네요.`
      watch='바깥쪽 자리는 누가 메울까요?'
      title='중앙 이동'
      lead=towards
    } else if (away.length>=twoThirds) {
      c.phase='측면으로 동반 이동'
      headline=`${count(away.length)}이 바깥으로 움직여요.`
      watch='가운데는 누가 지켜 줄까요?'
      title='바깥 이동'
      lead=away
    } else {
      headline=`${n}명이 전술판 ${along>0?'아래':'위'}쪽으로 옮겨 가요.`
      watch='반대편에 남은 선수도 보이세요?'
    }
  } else if(direction) {
    const forward=direction===along
    const left=p=>direction>0?p:105-p
    const crossed=paths.filter(p=>forward?left(p.first[0])<=52.5&&left(p.xy[0])>52.5:
      left(p.first[0])>=52.5&&left(p.xy[0])<52.5)
    title=forward?'전진':'후퇴'
    c.phase='동반 이동 · '+title
    if (crossed.length>=2) {
      headline=forward?`${count(crossed.length)}이 중앙선을 넘어갔어요.`:`${count(crossed.length)}이 중앙선 뒤로 내려왔어요.`
      lead=crossed
      c.facts.push(`함께 움직인 ${n}명 중 ${crossed.length}명이 ${forward?'상대':'자기'} 진영으로 이동했어요.`)
    } else {
      const deep=paths.filter(p=>left(p.xy[0])<28).length
      const high=paths.filter(p=>left(p.xy[0])>76).length
      headline=forward ? high>=twoThirds ? `${count(high)}이 상대 골문 쪽으로 더 올라가요.` : `${n}명이 함께 올라가네요.` :
        deep>=twoThirds ? `${count(deep)}이 자기 골문 쪽으로 내려와요.` : `${n}명이 한꺼번에 뒤로 물러서요.`
    }
    watch=forward?'뒤에 선 동료도 간격을 맞출까요?':'앞쪽에 받아 줄 선수는 남았을까요?'
  } else {
    headline=`${n}명이 전술판 ${along>0?'오른':'왼'}쪽으로 함께 가요.`
    watch='상대도 같은 쪽으로 움직일까요?'
  }
  const most = group => group.slice().sort((a,b)=>Math.abs(step(b))-Math.abs(step(a))||a.id-b.id)[0]
  const moving = most(lead)
  c.board.pins=[pin(moving,title)]
  if (!c.approximate && rivals.length>=3 && rivals.length<=10) {
    const alike = rivals.filter(p=>step(p)>=1.5)
    const against = rivals.filter(p=>step(p)<=-1.5)
    const enough=Math.max(3,Math.ceil(.65*rivals.length))
    const common=alike.length>=enough
    const contrary=against.length>=enough
    const parked=rivals.filter(p=>Math.abs(p.delta[axis])<1)
    c.facts.push(`계속 보인 상대 ${rivals.length}명 · 같은 쪽으로 ${alike.length}명 · 반대쪽으로 ${against.length}명 · ${axis?'좌우':'전후'}로 1.5m 이상 이동`)
    let match
    if (common) {
      match={title:'같은 쪽 이동',why:`상대 ${alike.length}명도 이 방향으로 1.5m 이상 움직였어요.`}
      watch=`상대도 ${alike.length}명이 같은 쪽으로 움직여요.`
      const p=most(alike)
      c.board.pins.push(pin(p,'같은 쪽'))
      c.board.moves.push(p.points.map(q=>q.xy))
    } else if (contrary) {
      match={title:'반대쪽 이동',why:`상대 ${against.length}명은 반대 방향으로 1.5m 이상 움직였어요.`}
      watch=`상대 ${against.length}명은 거꾸로 가네요.`
      const p=most(against)
      c.board.pins.push(pin(p,'반대쪽'))
      c.board.moves.push(p.points.map(q=>q.xy))
    } else if (parked.length>=4 && parked.length>=rivals.length*.75) {
      const axisName=axis?'좌우':'앞뒤'
      match={title:axisName+' 위치 유지',why:`상대 ${parked.length}명은 ${axisName} 위치가 1m 미만으로 바뀌었어요.`}
      watch=`상대 ${parked.length}명은 ${axisName}로 거의 그대로예요.`
    }
    if(match)c.duel=[
      {side:c.side,title:c.phase,why:`계속 보인 ${tracks.length}명 중 ${n}명이 함께 움직였어요.`},
      {side,...match}
    ]
  }
  if(!c.duel) {
    const far=tracks.filter(p=>!paths.includes(p) && Math.abs(p.delta[axis])<1 && along*(moving.xy[axis]-p.xy[axis])>23)
      .sort((a,b)=>along*(a.xy[axis]-b.xy[axis]))[0]
    if(far) {
      const length=along*(moving.xy[axis]-far.xy[axis])
      c.board.pins.push(pin(far,'남은 동료'))
      c.facts.push(`표시한 동료 둘의 ${axis?'좌우':'전후'} 간격 ${length.toFixed(1)}m · 남은 동료는 이 축에서 1m 미만 이동`)
      watch=axis?'반대쪽에 남은 동료가 보이시죠?':'따라오지 않은 동료와 간격이 벌어지네요.'
    }
  }
  c.key='shape/'+c.phase
  c.next=headline+' '+watch
}
