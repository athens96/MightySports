// At a stoppage a provider can keep repeating the last ball position, even
// when the next kick is 40 m away. Read the players first. Never turn a
// frozen point into a kick, or a corner-area setup into an official event.
import {sideOf} from './match.mjs'

const d=(a,b)=>Math.hypot(b[0]-a[0],b[1]-a[1])
const foot=p=>p.slice(7,9)
const other=team=>team==='H'?'A':'H'
const flag=([x,y])=>[x<52.5?0:105,y<34?0:68]
const distanceToFlag=([x,y])=>Math.hypot(Math.min(x,105-x),Math.min(y,68-y))
const inside=([x,y],goal,margin=0)=>Math.abs(x-goal)<=16.5+margin&&Math.abs(y-34)<=20.16+margin
const field=p=>p?.[2]==='player'&&Number.isFinite(p[7])&&Number.isFinite(p[8])
const named=(ed,p)=>sideOf(ed,p[1],p[0])
const known=side=>side==='H'||side==='A'
const trusted=(r,f)=>['coordinates','tripod'].includes(r.projection?.method)||f.calibrated
const quality=(f)=>f.b?.length===6 && !f.ballReviewed && f.b[2]>=.2 &&
  !['air','manual','flow'].includes(f.b[3]) && Number.isFinite(f.b[4])&&Number.isFinite(f.b[5])
const key=s=>['corner',s.attack,...s.flag].join('/')

function ballDuring(rows,spot,provider){
  const measured=rows.filter(r=>quality(r.frame)).map(r=>r.frame.b.slice(4))
  if(rows.some(({frame:f})=>f.ballReviewed||f.b?.[3]==='manual'))return
  if(!measured.length)return rows.some(s=>s.frame.b?.length)?null:'unseen'
  if(measured.length<Math.max(3,rows.length*.68))return
  const end=measured.at(-1)
  const radius=Math.max(...measured.map(p=>d(end,p)))
  if(provider && radius<.0005)return 'held'
  if(d(end,spot)<=3.2 && radius<=.85)return 'seen'
}
function candidate(m,end){
  const {samples,r,ed}=m
  const row=samples[end]
  if(end<3 || !trusted(r,row.frame))return
  const people=row.frame.p
  let candidates
  for(const p of people){
    if(!field(p) || Math.hypot(Math.min(p[7],105-p[7]),Math.min(p[8],68-p[8]))>4.8)continue
    if(known(named(ed,p)))(candidates??=[]).push(p)
  }
  if(!candidates)return
  let i=end
  while(i>0 && row.t-samples[i].t<1.05)i--
  if(row.t-samples[i].t<.99 || end-i<3)return
  const rows=samples.slice(i,end+1)
  const provider=r.projection?.method==='coordinates'
  if(rows.some(s=>!trusted(r,s.frame)))return
  let found
  const byFlag=(p)=>distanceToFlag(foot(p))
  for(const p of candidates.sort((a,b)=>byFlag(a)-byFlag(b)||a[0]-b[0])){
    const spot=flag(foot(p)),[goal,line]=spot, attack=named(ed,p), defend=other(attack)
    const ball=ballDuring(rows,spot,provider)
    if(!ball || !provider && ball!=='seen')continue
    // A taker can remain by the flag after the delivery. Repeated points
    // at the next location must not rearm the same setup.
    if(ball!=='seen') {
      let recent=false
      for(let j=i-1;j>=0&&row.t-samples[j].t<=6;j--){
        const f=samples[j].frame
        if(quality(f) && d(f.b.slice(4),spot)<=4.5 &&
            (ball==='unseen' || d(f.b.slice(4),row.frame.b.slice(4))>1)){
          recent=true
          break
        }
      }
      if(recent)continue
    }
    const near=rows.map(r=>r.frame.p.find(q=>q[0]===p[0]))
    if(!near.every(q=>field(q)&&named(ed,q)===attack&&d(foot(q),spot)<=5.5))continue
    const points=near.map(foot)
    if(Math.max(...points.map(q=>d(q,foot(p))))>3.7)continue
    if(points.some((q,j)=>j && d(q,points[j-1])>1+9*(rows[j].t-rows[j-1].t)))continue
    const actors=[...row.people.values()].filter(q=>known(q.side))
    if(actors.length>22)continue
    const box=actors.filter(q=>inside(q.xy,goal))
    const onField=box.filter(q=>q.side===attack && !q.keeper)
    const against=box.filter(q=>q.side===defend)
    const keeper=against.find(q=>q.keeper&&Math.abs(q.xy[0]-goal)<10&&Math.abs(q.xy[1]-34)<12)
    if(onField.length<3 || against.length<5 || !keeper || box.some(q=>q.keeper&&q.side===attack))continue
    // Sparse coverage of the box needs a tighter flag observation.
    // A taker several metres along the touchline may be preparing a throw.
    const closest=Math.min(...points.map(q=>d(q,spot)))
    const crowded=against.length>=9 && onField.length>=4
    if(ball!=='seen' && !crowded && (closest>2.5 || against.length<7 && onField.length<4))continue
    const constant=q=>rows.every(r=>{
      const a=r.people.get(q.id)
      return a?.side===q.side&&a.keeper===q.keeper&&inside(a.xy,goal,2.5)
    })
    if(!constant(keeper)||onField.filter(constant).length<3||against.filter(constant).length<5)continue
    const helper=actors.filter(q=>q.side===attack && q.id!==p[0] && !q.keeper &&
      d(q.xy,spot)>2 && d(q.xy,spot)<=14 && rows.every(s=>{
        const a=s.people.get(q.id)
        return a?.side===attack&&!a.keeper&&d(a.xy,spot)<=16
      })).sort((a,b)=>d(a.xy,spot)-d(b.xy,spot))[0]
    if(found) {
      if(d(spot,found.flag)>0||attack!==found.attack)return
      continue
    }
    const nearPost=onField.filter(p=>line===0?p.xy[1]<=32:p.xy[1]>=36)
    const farPost=onField.filter(p=>line===0?p.xy[1]>=36:p.xy[1]<=32)
    const marked=onField.filter(p=>against.some(q=>!q.keeper && d(p.xy,q.xy)<=2))
    found={attack,defend,flag:spot,taker:p[0],ball,at:row.t,start:rows[0].t,helper:helper?.id,keeper:keeper.id,
      inside:onField.length,opponents:against.length,near:nearPost.length,far:farPost.length,marked:marked.length}
  }
  return found
}

function tag(id,title){return {id,title}}
function describeSetup(c,s){
  const team=c.side===s.attack, extra=s.helper!=null
  const group=s.near>=3 && s.near>s.far*2
  const both=s.near>0&&s.far>0
  const name=extra?'짧은 연결 후보':group?'가까운 쪽 집중':both?'양쪽 포스트 배치':'문전 배치'
  const tight=s.marked>=Math.ceil(.75*s.inside)
  const defended=tight?'가까운 견제':'골문 앞 수비'
  c.duel=[
    {side:s.attack,title:name,why:`페널티 지역에 공격 ${s.inside}명 · 코너 쪽에서 가까운 쪽 ${s.near}명, 먼 쪽 ${s.far}명`},
    {side:s.defend,title:defended,why:`골키퍼 포함 ${s.opponents}명 · 공격수 ${s.inside}명 중 ${s.marked}명은 2m 안에 필드 수비가 있어요.`}
  ]
  c.key=key(s)
  c.phase='코너 쪽 배치'
  c.source='선수 위치 추정'
  c.state='재개 전 추정'
  c.guide='코너에서 짧게 주면 공을 올릴 각도가 바뀌고, 문전으로 바로 보내면 수비가 자리를 바꿀 시간이 짧아요.'
  c.corner={...s,stage:'setup'}
  c.facts.push(...c.duel.map(q=>q.why))
  c.facts.push('코너 부근의 한 선수와 양 팀의 문전 배치를 1초 이상 봤어요. 드로인이나 프리킥도 비슷하게 보일 수 있어요.')
  c.board.owner=null
  c.board.trail=[]
  if(s.ball!=='seen'){
    c.point=null
    c.board.ball=null
    c.facts.push(s.ball==='held'?'같은 공 좌표가 반복돼 재개 위치를 추정할 때 제외했어요.':'공 위치는 보이지 않아요. 선수 배치만 봤어요.')
  }
  const players=new Set(c.board.players.map(p=>p.id))
  c.board.pins=[tag(s.taker,'코너 쪽'),...(extra?[tag(s.helper,'짧은 쪽')]:[]),tag(s.keeper,'골키퍼')].filter(p=>players.has(p.id))
  if(extra)c.facts.push('코너에서 14m 안에 짧게 받을 동료가 한 명 이상 있어요.')
  if(team) {
    if(extra)c.good='곁에 한 명이 더 와 줬어요. 짧게 주고 올리는 각도도 바꿀 수 있죠.'
    else if(both)c.good='가까운 쪽과 먼 쪽에 나눠 섰네요. 수비가 양쪽을 다 살펴야 해요.'
    if(tight)c.caution='여럿이 수비와 붙어 있어요. 한발 먼저 떨어져 나올 선수가 필요하겠어요.'
    c.next=extra?'코너 쪽에 둘이 있네요. 짧게 주고 각도를 바꿀까요?':
      group?'공격이 가까운 쪽에 몰렸어요. 공도 문전으로 바로 올까요?':
      `문전엔 ${s.inside}명이 있네요. 짧게 돌릴까요, 바로 넣을까요?`
  } else {
    if(tight)c.good='문전의 공격수 곁에 바짝 붙어 있어요. 도는 순간까지 따라갈 수 있을까요?'
    if(extra)c.caution='한 명만 나가면 짧게 주고받는 두 선수를 쫓기 벅찰 수 있어요.'
    c.next=extra?'코너 옆에 상대가 한 명 더 왔어요. 짧게 주고받을까요?':
      '골문 앞에 수비가 모였어요. 상대는 바로 넣을까요, 옆으로 돌릴까요?'
  }
  c.prefer='next'
  c.watchFor={key:c.key,tone:'next',line:c.next,topic:'코너 쪽 전개',holdSetup:true}
}

function departureFits(m,index,s){
  const {samples,ed}=m
  const start=samples[index]
  const [goal,line]=s.flag
  const a=start.frame.b.slice(4)
  const b=samples[index+1].frame
  const p=start.frame.p.find(p=>p[0]===s.taker)
  const prev=samples[index-1].frame.p.find(p=>p[0]===s.taker)
  if(!field(p)||named(ed,p)!==s.attack||!field(prev)||named(ed,prev)!==s.attack)return false
  if(d(foot(p),foot(prev))>1+12*(start.t-samples[index-1].t))return false
  const inwards=y=>line?68-y:y
  if(inwards(p[8])< -1.5 || inwards(prev[8])< -1.5 || inwards(a[1])< -.55)return false
  const close=d(foot(p),s.flag)
  if(close>5.5)return false
  const first=d(a,s.flag)
  if(first<=3)return true
  // Do not expand the corner to cover every throw down the touchline.
  // Either the taker and first point overlap in a crowded setup, or the
  // taker stayed by the flag and the ball is already tracing the goal line.
  if(s.inside>=4 && s.opponents>=8 && d(a,foot(p))<=1.5 && inwards(a[1])>=1 && first<=5)return true
  return close<=2.5 && Math.abs(a[0]-goal)<=2.25 && inwards(a[1])>2 &&
    quality(b) && inwards(b.b[5])-inwards(a[1])>.3
}

function route(m) {
  const {last,samples,r}=m
  if(!quality(last.frame)||!trusted(r,last.frame))return
  const point=last.frame.b.slice(4)
  if(distanceToFlag(point)<3)return
  // Require an observed departure near the flag. The discontinuity from
  // a held point or an empty feed never counts as part of the path.
  for(let i=samples.length-4;i>=4;i--){
    const start=samples[i],f=start.frame
    if(last.t-start.t>3.2)break
    if(last.t-start.t<.55 || !quality(f) || !trusted(r,f))continue
    const a=f.b.slice(4)
    if(distanceToFlag(a)>5.5 || d(a,point)<3)continue
    const prev=samples[i-1].frame
    if(quality(prev)&&d(a,prev.b.slice(4))<=.08)continue
    const setup=candidate(m,i-1)
    if(!setup||d(a,setup.flag)>5.5 || !departureFits(m,i,setup))continue
    const measure=samples.slice(i)
    let walked=0, earlier, travelled=[],contact=0,opponent=false
    const [goal,line]=setup.flag
    for(const s of measure) {
      if(!quality(s.frame)||!trusted(r,s.frame))continue
      const b=s.frame.b.slice(4)
      if(earlier){
        const dt=s.t-earlier.t, step=d(b,travelled.at(-1))
        if(dt>.32 || step>1.5+40*dt)return
        walked+=step
      }
      travelled.push(b)
      earlier=s
      if(s.owner && d(a,b)>3) {
        if(s.owner.side!==setup.attack)opponent=true
        else if(s.owner.id!==setup.taker && d(b,setup.flag)<=16)contact++
      }
    }
    const length=d(a,point), span=last.t-start.t
    if(travelled.length<Math.max(4,measure.length*.72) || length<walked*.78 || length>38*span+1)return
    const receiver=last.owner
    const short=contact>=2 && !opponent && receiver?.side===setup.attack &&
      receiver.id!==setup.taker && d(point,setup.flag)<=16 && length>=3
    if(!short && (length<21 || contact>1 || !inside(point,goal) || Math.abs(point[1]-line)<21))continue
    if(short){
      const prior=measure.at(-2)
      if (prior.owner?.id!==receiver.id || prior.owner.side!==setup.attack)continue
    }
    const byFlag=d(a,setup.flag)<=2.5 || d(foot(f.p.find(p=>p[0]===setup.taker)),setup.flag)<=2.5
    return {setup,byFlag,at:start.t,span,length,travelled,receiver:short?receiver.id:undefined}
  }
}

function describeRoute(c,item) {
  const {setup:s,at,span,length,travelled,receiver,byFlag}=item
  const short=receiver!=null
  const focus=s.attack===c.side
  const line=short ? (focus?'짧게 줬어요. 이제 공을 올릴 각도가 달라졌어요.':
    '짧게 연결했어요. 한 명은 공으로, 옆 동료는 안쪽 길을 볼 때예요.') :
    (byFlag?'코너 쪽에서':'측면에서')+' 문전으로 바로 들어왔어요. 다음 공이 어디로 흐르는지 보세요.'
  c.source='공 위치 추정'
  c.state=short?'짧은 연결 후보':'공 이동 확인'
  c.phase=byFlag ? (short?'코너 옆 짧은 연결':'코너에서 문전으로') :
    (short?'측면 재개 · 짧은 연결':'측면 재개 · 문전으로')
  c.corner={...s,stage:'route',route:short?'short':'box',departure:at,receiver,byFlag}
  c.key=key(s)+'/'+c.corner.route
  c.guide='공을 처음 확인한 지점부터 지금까지의 궤적이에요. 경로만으로 공식 코너킥이나 첫 터치, 슈팅을 판정하지 않아요.'
  c.board.trail=travelled
  c.board.pins=short?[tag(receiver,'짧게 받은 쪽')]:[]
  c.board.owner=short?receiver:null
  c.start=at
  c.next=short?'짧게 받은 뒤 수비가 따라 나올 때 안쪽에 길이 열릴까요?':'공이 문전으로 들어왔어요. 흘러나오는 공에 먼저 반응하는 쪽을 보세요.'
  const detail=short?'측면 동료 발밑으로 공이 이어졌어요.':'측면에서 페널티 지역까지 공 위치가 이어졌어요.'
  if(!byFlag)c.facts.push('공과 선수 모두 코너 깃대와 거리가 있어요. 프리킥 등 재개 종류를 구분하기 어려워요.')
  c.facts.push(detail,`관측 ${travelled.length}장 · ${span.toFixed(1)}초 · 공의 두 지점 사이 거리 ${length.toFixed(1)}m`)
  c.answers=[{key:key(s),tone:'next',result:true,line,at:c.at,start:at}]
}

export function cornerScene(m,base,focus,orientation,board) {
  const {samples,last,r}=m
  if(m.reason || m.wall || !last || samples.length<4 || !trusted(r,last.frame))return
  const setup=candidate(m,samples.length-1)
  const outcome=setup?null:route(m)
  const s=setup||outcome?.setup
  if(!s)return
  const aim=(s.flag[0]===105?1:-1)*(s.attack==='H'?1:-1)
  const direction=orientation()
  if(direction && direction.home!==aim)return
  const side=known(focus)?focus:s.attack
  const c={...base,side,direction,at:last.t,start:s.start,scene:last.frame.scene,priority:2,facts:[],tags:[],
    board:board({...m,card:null})}
  if(setup)describeSetup(c,s)
  else describeRoute(c,outcome)
  if(direction)c.facts.push(direction.detail)
  if(!['coordinates','tripod'].includes(r.projection?.method)) {
    c.approximate=true
    c.mapLabel='영상 추정'
    c.facts.push('경기장 위치를 화면에서 추정했어요. 바깥쪽 선수는 빠질 수 있어요.')
  }
  return c
}
