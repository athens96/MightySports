import { trainingRest } from './court-demos.mjs'
import { courtShapes, currentFrame, isTennisDetection } from './court-schema.mjs'
import { connected, dist, located, meter, movement, nearest, one, percent, team, onScreen, imagePoint, screenTrail } from './court-math.mjs'
import { basketContext, optionReason } from './court-hoops.mjs'
import { tennisContext, tennisShape, phasesTennis, recoveryTarget, contactPosition } from './court-tennis.mjs'

const hoops = {
  screen: ['공 가진 선수 옆에 동료가 몸을 세웠어요. 수비 한 명을 떼어 줄 기회죠.', '막아 준 선수가 안으로 뛰는지 바깥으로 빠지는지 보세요.'],
  roll: ['막아 준 선수가 바로 골밑으로 들어가네요. 수비는 공과 골밑을 동시에 봐야 해요.', '반대쪽 수비가 도우러 오면 누가 비는지 보세요.'],
  pop: ['막아 준 선수가 외곽으로 빠졌어요. 큰 수비수를 밖으로 끌어낼 기회예요.', '수비가 공에 붙으면 뒤로 빼 주는 길이 열릴까요?'],
  switch: ['', '수비가 서로 맡는 선수를 바꿨네요. 골밑과 외곽 중 어디에 틈이 생길까요?'],
  kickout: ['안쪽을 파고들더니 외곽까지 공을 빼 줬어요. 골밑도 바깥도 보게 만드는 패스죠.', '바로 던질까요, 달려오는 수비를 흘려보내고 한 번 더 줄까요?'],
  givego: ['패스하고 멈추지 않았죠! 골대 쪽으로 뛰면서 공을 다시 받아냈어요.', '두 번째 패스가 나갈 때 수비가 누구를 보고 있었는지 보세요.'],
  reversal: ['한쪽에서 반대편까지 보냈어요. 수비가 같이 이동했는지 보세요.', '건너편 수비가 자리 잡기 전에 돌파할 틈이 있을까요?'],
  extra: ['받자마자 한 번 더 돌렸어요. 공이 움직이는 속도를 수비가 따라갈까요?', '마지막에 받은 선수 앞에 수비가 얼마나 붙었는지 보세요.'],
  drive: ['안쪽까지 파고들었어요. 옆에서 수비가 도우러 나오면 바깥이 열릴 수 있죠.', '골밑 수비가 한 발 나오나요? 외곽에 기다리는 동료도 보세요.'],
  break: ['공을 잡고 빠르게 넘어왔어요. 수비가 대형을 갖추기 전이에요.', '먼저 달린 동료와 직접 마무리 중 어느 쪽이 나을까요?'],
  shot: ['', '공이 림 근처까지 왔어요. 리바운드는 누가 준비하죠?'],
  change: ['', '공을 가진 팀이 바뀌었어요. 첫 패스를 어디로 줄지 보세요.']
}
const racket = {
  serve: ['', '서브 뒤 첫발을 보세요. 바로 다음 공을 어디서 준비할까요?'],
  approach: ['네트로 한 걸음 더 들어왔어요. 상대가 칠 수 있는 각을 좁힐 기회예요.', '머리 위로 넘기는 공과 옆으로 빠지는 공 중 어느 쪽을 경계할까요?'],
  poach: ['전위가 가운데를 가로질러 먼저 건드렸어요. 상대 리듬을 끊을 만하죠.', '전위가 비운 쪽을 파트너가 메워 주는지도 보세요.'],
  plusOne: ['', '서브를 넣고 처음 돌아온 공이에요. 어느 쪽으로 주도권을 잡을까요?'],
  landing: ['', '착지 위치가 표시됐네요. 상대가 어디에서 공을 준비하는지 볼까요?']
}
const basketGuide = {
  screen: '스크린은 공을 가진 동료가 수비수를 따돌릴 수 있게 다른 선수가 길목에 자리를 잡는 동작이에요.',
  roll: '픽앤롤은 수비의 길을 막아 준 선수가 돌아서서 골밑으로 뛰어 들어가는 연계예요.',
  pop: '픽앤팝은 수비의 길을 막아 준 선수가 슛을 받을 수 있게 바깥쪽으로 빠지는 연계예요.',
  switch: '스위치는 스크린에 걸린 수비수와 동료가 서로 맡을 선수를 바꿔 따라가는 수비예요.',
  kickout: '킥아웃은 안으로 파고든 선수가 외곽의 동료에게 공을 빼 주는 패스예요.',
  givego: '기브앤고는 동료에게 공을 주고 골대를 향해 뛰어가면서 다시 받는 연계예요.',
  reversal: '한쪽에서 반대쪽으로 공을 보내면 수비수들도 맡은 자리를 옮겨야 해요. 그 사이에 틈이 생겨요.',
  extra: '엑스트라 패스는 먼저 슛할 수 있는 선수가 더 좋은 위치의 동료에게 한 번 더 연결하는 패스예요.',
  drive: '드라이브는 공을 튀기며 수비를 지나 골대를 향해 파고드는 움직임이에요.',
  break: '속공은 상대 수비가 자리를 갖추기 전에 코트를 넘어가 빠르게 마무리를 노리는 공격이에요.'
}
const tennisGuide = {
  line: '다운더라인은 코트 옆선과 나란한 방향으로 길게 보내는 공이에요.',
  cross: '크로스는 대각선 방향으로 보내는 공이에요. 직선보다 쓸 수 있는 코트 길이가 길어요.',
  poach: '포치는 복식에서 네트 가까이 선 선수가 옆으로 가로질러 파트너 쪽으로 가던 공을 먼저 치는 동작이에요.',
  approach: '어프로치는 상대가 받기 까다로운 공을 보낸 뒤 네트로 다가가 다음 공을 준비하는 플레이예요.',
  plusOne: '서브를 넣은 선수가 상대의 리턴을 받아 처음 치는 공을 뜻해요.',
  serve: '서브를 넣으면 상대가 받아친 공에 대비해 다음 타점을 잡아야 해요.'
}

const statusText = {
  empty: '첫 장면 대기', off: '경기 외 화면', ignored: '제외한 구간', unmapped: '코트 기준점 대기', cut: '카메라 전환'
}
const point = p => located(p) ? [p.x, p.y] : null
const usable = e => !e.exchange || e.exchange.usable
const confirmed = e => e.verdict === 'keep' || e.manual
const allow = (history,e) => usable(e) && e.kind !== 'gap' &&
  (confirmed(e) || (e.exchange? e.exchange.bothMarked || crossesNet(history,e) : e.q >= .35))

function courtMap(history, idx, frame) {
  const trail = []
  for (let i = idx; i >= 0; --i) {
    const f = history.frames[i]
    if (frame.t - f.t > 1.25 || !located(f.ball) || (i < idx && !connected(f, history.frames[i + 1]))) break
    trail.unshift(point(f.ball))
  }
  return {
    size: courtShapes[history.record.sport].size, time:frame.t,
    limit: history.basketball?5:history.record.config.match==='doubles'?2:1,
    players: frame.players.filter(located).map(p => ({
      id: p.id, side: p.side, xy: point(p),label:history.rev.alias.get(p.id)||p.id,
      spotHeight:p.h, spot: Number.isFinite(p.u) ? [p.u,p.v-(p.h||0)] : null
    })),pins:[],
    owner: history.basketball ? frame.control : undefined,
    ball: point(frame.ball), trail
  }
}

export function courtMotion(history, cue) {
  if(!history || !cue.board || cue.board.screen) return []
  const t=cue.captured ?? cue.t
  const start=Math.max(t-6,Math.min(t-1.8,(cue.start ?? t)-.45))
  const frames=[]
  for(let i=currentFrame(history.frames,t);i>=0;--i) {
    const f=history.frames[i]
    if (f.t>t)continue
    if (f.t<start || f.status!=='play' || f.scene!==cue.scene ||
        (frames.length && !connected(f,history.frames[i+1]))) break
    frames.push({t:f.t,board:courtMap(history,i,f)})
  }
  return frames.reverse()
}

function call(c, e, wording) {
  c.key = e.key
  c.at = e.known
  c.start = e.t
  c.phase = e.title
  c.facts.unshift(...e.evidence)
  c.source = confirmed(e) ? '직접 확인' : '동작 추정'
  c.priority = 2
  const tennis=c.sport==='tennis'
  c.guide = (tennis ? tennisGuide : basketGuide)[e.kind]
  const screen=['screen','roll','pop','switch'].includes(e.kind)
  if (e.id) c.board.pins.push({id:e.id,title:tennis?'타구':screen?'볼 핸들러':e.to?'보낸 선수':'공 근처'})
  if (e.to) c.board.pins.push({id:e.to,title:tennis?'상대':screen?'스크리너':'받은 선수'})
  if (wording) [c.good, c.next] = wording
}
const rival = side => side==='A'?'B':side==='B'?'A':null

function hoopDuel(c,event,owner,pressure,shape,now) {
  const side=owner?.side
  if(!rival(side) || !located(owner) || !located(now.ball) || !Number.isFinite(pressure) ||
     shape.players<3 || shape.defenders<3 || (event && (event.side!==side || now.t-event.known>.65)))return
  const offence=event?.kind==='switch'?'스크린 전개':event?.title || (c.side===side?c.phase:'공 운반')
  const defence=event?.kind==='switch'?(confirmed(event)?'수비 스위치':'스위치 가능성'):pressure<1.45 ? '밀착 수비' : pressure>=3 ? '수비 간격' : '볼 견제'
  const why=event?.evidence?.[0] || '공을 잡은 선수와 수비의 위치를 함께 보세요.'
  return [{side,title:offence,why},
    {side:rival(side),title:defence,why:`공을 가진 선수와 가장 가까운 수비의 간격 ${meter(pressure)}`}]
}

const inBasketCourt=p=>located(p) && p.x>=0 && p.x<=28 && p.y>=0 && p.y<=15
const courtOption=o=>inBasketCourt(o.from) && inBasketCourt(o.to)
const candidateKey = (from,to) => JSON.stringify(['basket',from,to])
const otherReceiver = from => JSON.stringify(['basket/other',from])
const aliasOf = (history,id) => history.rev.alias.get(id)
const nameOf = (history,id) => aliasOf(history,id) || (/^\d{4,}$/.test(id) ? '' : id)

function candidatePhrase(history, option){
  const name = nameOf(history,option.id)
  if(name && name.length<=12)return name+' 쪽은'
  if(Math.abs(option.to.y-7.5)>5)return '사이드라인 쪽 동료는'
  if(Math.abs(option.from.y-7.5)>2 && (option.to.y-7.5)*(option.from.y-7.5)<-4)return '반대쪽 동료는'
  if(option.gain>3)return '골대에 더 가까운 동료는'
  return '점선 끝의 동료는'
}

// Compare the two measured instants, not the nearest two defenders' speeds.
// A vanished marker can fake an opening, so require both at both instants.
function arrivalSpace(history, pass){
  if(!pass || ![pass.initialSpace,pass.arrivalSpace,pass.moved].every(Number.isFinite))return
  const {frames}=history
  const index=currentFrame(frames,pass.release)
  const before=frames[index],after=frames[currentFrame(frames,pass.received)]
  if(before?.t!==pass.release||after?.t!==pass.received || before.scene!==after.scene)return
  const side=one(before,pass.from)?.side
  if(!rival(side) || one(before,pass.to)?.side!==side || one(after,pass.to)?.side!==side)return
  for(const id of [pass.initialMark,pass.finalMark]){
    for(const f of [before,after]){
      const p=one(f,id)
      if(!located(p) || p.side!==rival(side))return
    }
  }
  const {initialSpace:a,arrivalSpace:b}=pass
  const reading=a>=2.5 && b<=1.4 && a-b>=1.25?'closed':
    a<=1.4 && b>=2.5 && b-a>=1.25?'freed':undefined
  return {a,b,index,reading,why:'받는 선수와 가장 가까운 수비 · 출발 '+meter(a)+' → '+meter(b)+' 수신'}
}

function controlPath(frames,i,id,side) {
  const at=frames[i].t, rows=[]
  // Only measured locations during uninterrupted control. Do not draw a
  // path through an inbound, a change of shirt or a jump in the track.
  for(;i>=0 && at-frames[i].t<5.5;i--){
    const f=frames[i], p=one(f,id), next=frames[i+1]
    if(f.control!==id || p?.side!==side || !inBasketCourt(p))break
    if(rows.length && (!connected(f,next) || next.t-f.t>.26 ||
        dist(p,one(next,id))>.35+10.5*(next.t-f.t)))break
    rows.push({t:f.t,xy:point(p)})
  }
  return rows.reverse()
}

// A claim about which lane left more room needs the same five defenders.
// With partial coverage we can still state the closest visible distance.
function releaseChoices(history,event,index) {
  const a=history.frames[index], b=history.frames[currentFrame(history.frames,event.pass.received)]
  const opposition=rival(event.side)
  const defence=f=>f.players.filter(p=>p.side===opposition && inBasketCourt(p)).map(p=>p.id)
  const original=defence(a), later=defence(b)
  if(original.length!==5 || later.length!==5 || !original.every(id=>later.includes(id)))return
  const options=event.options?.filter(courtOption).map(({id,pressure,lane})=>({id,pressure,lane}))
  if(options?.some(o=>o.id===event.pass.to))return options
}

function receivedPass(c,history,event,space,defence=false) {
  const pass=event.pass
  const {a,b,index,reading,why}=space
  c.facts.unshift(why)
  if(pass.moved>=.55)c.facts.push('패스 사이 받는 선수의 위치 변화 '+meter(pass.moved))
  if(reading)c.receiving=reading
  if(defence) {
    c.phase=event.title+' 대응'
    c.priority=2
    if(reading==='closed') {
      c.good='공이 날아가는 사이 수비 간격이 줄었어요. 상대가 받았을 때는 바로 옆이었죠.'
      c.next='바짝 붙은 수비 뒤로 돌아 나가는 선수가 있을까요?'
    } else {
      c.caution='패스가 떠날 때는 바짝 붙어 있었는데, 받을 땐 상대에게 여유가 생겼어요.'
      c.next='가까운 동료가 한 발 도와줄 수 있나요?'
    }
    return
  }
  if(reading==='closed') {
    c.priority=2
    c.good=''
    c.caution='줄 때는 비어 있었는데 받을 때는 벌써 수비가 옆이네요. 한 번 더 돌릴 곳이 있을까요?'
    c.next='바로 옆에 공을 받아 줄 동료가 있나요?'
  } else if(reading==='freed'){
    c.priority=2
    c.good='줄 때만 해도 바짝 붙어 있었는데, 받을 땐 수비와 거리가 벌어졌어요. 타이밍이 좋았죠.'
    c.next='수비가 다시 붙기 전에 어디로 움직일까요?'
  } else if (b<=1.4) {
    if(['kickout','reversal'].includes(event.kind)) c.good=''
    c.next='받을 때부터 수비가 붙어 있었어요. 어디로 한 번 더 빼 줄 수 있을까요?'
  }
  const who=nameOf(history,pass.to)
  const picked=who && who.length<=12?'아까 본 '+who+' 쪽으로 갔죠!':'아까 짚은 동료가 받았네요!'
  const line=b<=1.4?'아까 본 동료가 받았지만 수비도 바로 옆이네요. 다음 패스 길이 필요해요.':
    b>=2.25?picked+' 받을 때 수비와 '+meter(b)+' 떨어져 있었어요.':
    picked+' 첫 동작을 어디로 가져가는지 보세요.'
  // The question and answer must belong to the same spell of control.
  // Keep both ends of the pass, even if the ball went somewhere else.
  const delivery={side:event.side,owner:pass.from,to:pass.to,step:1,contact:pass.release,
    received:pass.received,nearest:b}
  const carryPath=controlPath(history.frames,index,pass.from,event.side)
  const choices=releaseChoices(history,event,index)
  const timing={start:pass.release,since:carryPath[0]?.t ?? pass.release,carryPath}
  const target=who && who.length<=12?'다른 동료 '+who+' 쪽으로':'다른 동료에게'
  const away=target+' 갔네요. 받을 때 가장 가까이 보인 수비와 '+meter(b)+' 간격이었어요.'
  c.answers=[{key:candidateKey(pass.from,pass.to),tone:b<=1.4?'caution':b>=2.25?'good':'next',
    line,...timing,delivery:{...delivery,matched:true}}]
  if(c.board.owner===pass.to && event.q>=.5 && c.t-pass.received<=.55 && c.board.passes?.length)
    c.answers.push({key:otherReceiver(pass.from),tone:'next',result:true,line:away,target,
      ...timing,choices,delivery:{...delivery,matched:false}})
  if(!carryPath.length || !inBasketCourt(pass.arrival))c.answers=[]
  if(reading || b<=1.4 && a>=2.5)return
  const other=choices && event.options?.find(o=>courtOption(o) && o.id!==pass.to && o.pressure>=2.5 && (o.lane??2)>1.25)
  if(a<=1.3 && b<=1.4 && other && other.pressure-a>=1.5) {
    const name=nameOf(history,other.id)
    const alternate=name && name.length<=12?name+' 쪽':'더 떨어져 있던 동료 쪽'
    c.caution='받기 전부터 수비가 붙어 있었죠. '+alternate+'도 볼 만했어요.'
    c.facts.push('출발 때 대안 · '+other.id+' 주위 '+meter(other.pressure))
    c.board.option=[point(other.from),point(other.to)]
    c.board.pins.push({id:other.id,title:'출발 때 대안',kind:'option'})
    c.optionLabel='점선 · 출발 때 대안'
    // A second possible receiver at release is not necessarily the one
    // the spectator saw earlier. Keep that marker off the answer diagram.
    c.proposal={mapLabel:c.mapLabel,basis:[]}
  } else if(a>=2.5 && b>=2.25 && !c.good){
    c.good='여유 있는 동료를 잘 찾았어요. 받을 때도 수비와 '+meter(b)+' 떨어져 있었어요.'
  }
}

function possession(c, event) {
  call(c,event)
  c.phase='소유권 전환'
  c.board.pins=[{id:event.id,title:'직전 소유'},{id:event.to,title:'새 소유'}]
  c.facts=['공을 가진 팀이 달라졌어요. 원인은 확인이 필요해요.',event.evidence[0]]
  c.next=event.side===c.side?'이제 수비 차례예요. 골밑으로 먼저 돌아가는 선수가 있나요?':
    '공을 잡은 팀이 바뀌었어요. 첫 패스가 수비보다 먼저 넘어갈까요?'
  return c
}

function basketball(c, now, recent, history) {
  const { shape, owner, options, pressure, why, label } = basketContext(now, c.side)
  const latest = recent.find(e => Object.hasOwn(hoops,e.kind) || (e.kind === 'pass' && !e.gap))
  c.key = c.phase = label
  c.state = owner ? owner.side === c.side ? '공격' : '수비' : ''
  if (shape.players > 5 || shape.defenders > 5) return { ...c, wait: '팀 구분 확인 중', board: null }
  if (owner && located(owner) && !inBasketCourt(owner))
    return {...c,wait:'코트 안 공 위치 확인 중'}
  if (latest?.kind==='change' && (!owner || owner.side===rival(latest.side)))return possession(c,latest)
  const event=latest?.kind!=='change' && (!owner||owner.side===latest?.side)?latest:null
  const space=event?.pass && arrivalSpace(history,event.pass)
  const defending=event && event.side!==c.side
  if (event && (!defending || (owner && (space?.reading || event.kind==='switch')))) {
    call(c, event, defending?null:hoops[event.kind])
    const duel=hoopDuel(c,event,owner,pressure,shape,now)
    if(duel)c.duel=duel
    if(event.pass && event.path?.length>1)c.board.passes=[[point(event.path.at(-2)),point(event.path.at(-1))]]
    if(event.kind==='switch') {
      if(event.cover) {
        c.start=event.cover.prior
        c.board.pins.push({id:event.cover.original,title:'처음 공 쪽 수비'},
          {id:event.cover.replacing,title:'지금 공 쪽 수비'})
      }
      c.next=confirmed(event)?hoops.switch[1]:defending?
        '수비 둘이 바꿔 맡은 것 같아요. 골밑으로 들어가는 선수도 끝까지 따라갈까요?':
        '두 수비가 바꿔 맡은 것 같아요. 공을 잡은 쪽과 골밑 중 어디를 노릴까요?'
      return c
    }
    if(defending){
      receivedPass(c,history,event,space,true)
      return c
    }
    const screening='screen/'+[event.id,event.to,event.t].join('/')
    if(event.kind==='screen'){
      c.prefer='next'
      c.watchFor={key:screening,tone:'next',topic:'스크린 뒤 움직임'}
      c.next='막아 준 선수를 계속 보세요. 골밑으로 뛰어들까요, 바깥으로 빠질까요?'
    }
    if(event.kind==='roll'||event.kind==='pop'){
      c.answers=[{key:screening,tone:'good',line:event.kind==='roll'
        ? '아까 막아 준 선수가 골밑으로 뛰었네요! 수비가 공에 붙으면 안쪽 패스가 기회죠.'
        : '막아 준 선수가 이번엔 바깥으로 빠졌네요! 수비를 끌어내기 좋은 움직임이에요.'}]
    }
    const chain = recent.find(e => e.side === c.side && e.known < event.known && !['pass','change',event.kind].includes(e.kind))
    if (chain) c.tags = ['직전 · ' + chain.title]
    if (event.kind === 'pass') {
      c.priority = 1
      c.next = '공이 넘어갔어요. 패스한 선수가 수비 등 뒤로 빠질까요?'
    }
    if (space)receivedPass(c,history,event,space)
    return c
  }
  if (!owner || owner.side === '?' || !located(owner)) return { ...c, wait: '공을 잡은 선수 확인 중', soft: true }
  c.facts.push(why)
  const duel=hoopDuel(c,null,owner,pressure,shape,now)
  if(duel)c.duel=duel
  if (owner.side !== c.side) {
    if (pressure == null || shape.players < 3) return { ...c, wait: '수비 위치 확인 중' }
    if (pressure < 1.45) {
      c.good = '공을 잡은 상대에게 금방 손이 닿을 거리네요. 편하게 던지기는 어렵겠어요.'
      c.next = '동료가 돌파할 길을 막아 주고 있나요?'
    } else if (pressure > 3 && shape.players >= 4) {
      c.caution = '공을 잡은 선수가 여유로워요. 던질 자세를 잡기 전에 거리를 좁힐 수 있을까요?'
    } else c.next = '수비가 골밑을 먼저 지킬지, 공 쪽으로 나올지 보세요.'
    return c
  }
  const open = options.find(o => courtOption(o) && o.pressure >= 2.25 && (o.lane ?? 2) > .8 && o.span >= 2)
  if (open) {
    c.next = `${candidatePhrase(history,open)} 어때요? 보이는 수비와 ${meter(open.pressure)} 떨어져 있어요.`
    c.prefer='next'
    c.watchFor={key:candidateKey(owner.id,open.id),tone:'next',topic:'패스 후보',
      alternate:otherReceiver(owner.id),recipient:open.id,replySide:owner.side}
    c.facts.push(open.id + ' · ' + optionReason(open))
    c.board.option = [point(open.from), point(open.to)]
    c.board.pins.push({id:open.id,title:'패스 후보',kind:'option'})
  }
  if (shape.players >= 4 && shape.minSpace >= 2.5 && shape.width >= 10)
    c.good = '코트를 넓게 쓰네요. 수비가 안으로 좁히려면 바깥 한 자리를 비워야 해요.'
  else if (shape.players >= 4 && shape.minSpace < 1.25 && pressure != null && pressure < 1.4)
    c.next ||= '두 선수가 바짝 붙었어요. 스크린을 걸고 나서 서로 다른 쪽으로 갈까요?'
  if (!c.next && !c.good) {
    c.priority = 0
    c.next = '공이 없는 쪽을 보세요. 수비 등 뒤로 먼저 뛰는 선수가 있나요?'
  }
  return c
}

// A tiny, fast ball can yield one weak detector score. Require a coherent
// journey across the net instead of testing the weakest endpoint alone.
// Projected height distorts absolute depth, so use direction and broad zones.
function crossesNet(history,e) {
  const x=e.exchange
  if(!x.observed || !x.usable)return false
  const frames=history.frames
  const start=currentFrame(frames,x.sent), end=currentFrame(frames,x.received)
  const a=one(frames[start],x.from), b=one(frames[end],x.to)
  const middle=courtShapes.tennis.size[0]/2
  if(!located(a) || !located(b) || a.side!==x.side || b.side!==rival(x.side) ||
    (a.x-middle)*(b.x-middle)>=0 || frames[start].t!==x.sent || frames[end].t!==x.received)return false
  const sign=a.x<middle?1:-1
  const track=[]
  let models=0, central=0, length=0
  for(let i=start;i<=end;i++){
    const f=frames[i]
    if(f.scene!==e.scene || (i>start&&!connected(frames[i-1],f)))return false
    if(!located(f.ball)||f.ball.q<.10)continue
    if(f.ball.source!=='motion')models++
    const u=sign*(f.ball.x-middle)
    if(Math.abs(u)<6)central++
    if(track.length)length+=Math.abs(u-track.at(-1))
    track.push(u)
  }
  if(track.length<5 || models<3 || !central)return false
  const n=Math.max(2,Math.floor(track.length/4))
  const begin=Math.min(...track.slice(0,n)),finish=Math.max(...track.slice(-n))
  const advance=track.at(-1)-track[0]
  const required=Math.max(2,Math.min(7,Math.abs(b.x-middle)-.65))
  return begin < -2 && finish > required && advance>=8 && advance>=.60*length
}

const turnKey=(id,t)=>JSON.stringify(['course',id,t])
function courseAnswer(c,e,pushed,otherSide) {
  const x=e.exchange
  if(x.phase==='serve')return
  const neutral=e.kind==='middle' && e.path?.length===2 ? contactPosition(e.path) : null
  if(neutral){
    if(['line','cross'].includes(x.previous)){
      const extra=pushed?' 받는 선수가 옆으로 '+meter(x.receiverMove)+'나 움직였죠.':''
      c.answers=[{key:turnKey(x.from,x.sent),tone:'next',result:true,
        line:neutral.line+extra,fact:'이어진 두 타점 · '+neutral.title}]
    }
    return
  }
  if(!['line','cross'].includes(e.kind))return
  const sent=e.kind==='line'?'직선':'대각선'
  const opposite=e.kind==='line'?'대각선':'직선'
  const prompt=opposite+'으로 꺾어 받을까요?'
  if(!otherSide && pushed)c.good=sent+'으로 보내서 상대를 옆으로 '+meter(x.receiverMove)+' 움직였어요. '+prompt
  if(otherSide)c.next=(pushed?'옆으로 '+meter(x.receiverMove)+' 움직여 받아냈어요. ':sent+' 쪽에서 받아냈어요. ')+prompt
  else if(!pushed && !c.good)c.next=sent+'으로 이어졌어요. '+prompt
  const tone=!otherSide && pushed?'good':'next'
  if(c[tone]?.includes(prompt))c.watchFor={key:turnKey(x.to,x.received),tone,
    replySide:otherSide?c.side:rival(c.side),topic:'다음 타구 코스',line:c[tone]}
  const change=x.changed
  if(change==null)return
  const opening=change?sent+'으로 꺾어 받았네요. ':sent+'으로 한 번 더 이어졌어요. '
  const measure=Number.isFinite(x.receiverMove)?'받는 쪽의 좌우 이동은 '+meter(x.receiverMove)+'였어요.':
    '이어진 두 타점을 기준으로 봤어요.'
  const effect=otherSide?measure:
    pushed?'상대가 옆으로 '+meter(x.receiverMove)+'나 움직였어요.':
    c.caution?'아직 한쪽에 남아 있어 다음 공이 반대쪽이면 멀겠어요.':
    measure
  const toneAfter=otherSide?'next':pushed?'good':c.caution?'caution':'next'
  c.answers=[{key:turnKey(x.from,x.sent),tone:toneAfter,result:toneAfter==='next',
    line:opening+effect,fact:(change?'코스 전환':'같은 코스')+' · '+sent+' 방향의 두 타점'}]
}

// An endpoint belongs to one rally only. Break on a missing handoff,
// a new serve, a rejected judgement, or an unobserved segment.
function rallyFlow(history,event,checked){
  if(event.exchange.changed==null)return
  const {events}=history
  let i=afterEvents(events,event.known)
  const cells=[]
  let from=event.exchange.to, receiving=event.exchange.received
  while(i>0 && cells.length<5){
    const e=events[--i], x=e.exchange
    if(e.scene!==event.scene || event.known-e.known>12)break
    if(!x)continue
    if(x.to!==from || x.received!==receiving || !allow(history,e) || x.changed==null ||
      (checked?e.verdict!=='keep':e.verdict==='reject'))break
    cells.unshift(e)
    from=x.from
    receiving=x.sent
  }
  if(cells.length<3)return
  const turns=cells.filter(e=>e.exchange.changed).length
  if(Math.max(turns,cells.length-turns)/cells.length<.75)return
  const switching=turns>cells.length/2
  const matches=cells.map(e=>e.exchange.changed===switching)
  return {
    title:switching?'코스 전환':'같은 코스',scope:'랠리',
    caption:'이번 랠리의 최근 '+matches.length+'번 중 '+matches.filter(Boolean).length+'번은 '+
      (switching?'직선과 대각선 사이에서 방향을 바꿨어요.':'직전 코스로 되받았어요.'),
    matches,ids:cells.map(e=>e.key),start:cells[0].t,at:event.known,
    samples:cells.map(e=>({at:e.known,from:e.exchange.previous==='line'?'직선':'대각선',to:e.kind==='line'?'직선':'대각선'}))
  }
}

function rallyShape(history,index,focus) {
  const frames=history.frames
  const now=frames[index]
  const [length,width]=courtShapes.tennis.size
  const net=length/2, center=width/2
  const rows=[]
  for(let i=index;i>=0 && now.t-frames[i].t<=1.05;i--){
    const f=frames[i]
    const last=rows.at(-1)
    if(last && (!connected(f,last.f) || last.f.t-f.t>.215))break
    if(f.players.length!==2 || f.align<.45)break
    const pair=['A','B'].map(side=>f.players.find(p=>p.side===side))
    if(pair.some((p,j)=>!located(p) || p.q<.5 || Math.abs(net-p.x)>net+5.6 || Math.abs(p.y-center)>center+2.25 ||
      (last && (p.id!==last.pair[j].id || (p.x-net)*(last.pair[j].x-net)<=0 ||
        dist(p,last.pair[j])>.43+9.6*(last.f.t-f.t)))))break
    if((pair[0].x-net)*(pair[1].x-net)>=0)break
    rows.push({f,pair})
  }
  if(rows.length<5 || now.t-rows.at(-1).f.t<.68)return
  rows.reverse()
  const first=rows[0].pair, end=rows.at(-1).pair
  const shift=end.map((p,i)=>p.y-first[i].y)
  if(shift[0]*shift[1]>0 && Math.abs(shift[0]-shift[1])<1.35)return
  const measure=rows.filter(r=>located(r.f.ball)&&r.f.ball.q>=.1)
  const pending=measure.length>=4 && measure.length>=rows.length*.48 && history.record.config.fps>=8
  const paths=[]
  for(const i of [0,1]){
    const p=end[i], q=end[1-i], a=first[i]
    if(focus && focus!==p.side || Math.abs(shift[i])<1.96 || Math.abs(p.x-net)<4.5)continue
    const mid=rows[Math.floor(rows.length/2)].pair[i]
    const progress=(mid.y-a.y)/shift[i]
    if(progress<.12||progress>.92)continue
    const target=recoveryTarget(q,p)
    const before=Math.abs(a.y-target.y), after=Math.abs(p.y-target.y)
    const back=before-after>=1.85 && after<=1.18 && Math.abs(a.y-center)>2
    const wide=after-before>=1.85 && before<=1.55 && after>=2.25 && Math.abs(p.y-center)>2
    if(!back && !wide)continue
    paths.push({id:p.id,pending,side:p.side,kind:back?'recover':'wide',at:now.t,start:rows[0].f.t,
      move:Math.abs(shift[i]),target:point(target),before,after,
      path:rows.map(r=>point(r.pair[i]))})
  }
  return paths.sort((a,b)=>b.move-a.move)[0]
}

function lateralRead(c,x){
  c.side=x.side
  c.at=x.at
  c.start=x.start
  c.state='위치 변화'
  c.source='이동 관측'
  const back=x.kind==='recover'
  c.passive=x.pending
  c.observed=x.kind
  c.phase=back?'복귀 움직임':'바깥쪽 이동'
  c.key=c.phase+'/'+x.id
  c.board.pins=[{id:x.id,title:back?'복귀':'바깥쪽'}]
  c.board.moves=[x.path]
  c.facts.push('복귀 기준까지 '+meter(x.before)+' → '+meter(x.after),
    (x.at-x.start).toFixed(1)+'초 동안 좌우 위치 변화 '+meter(x.move))
  c.guide='상대 위치에서 양쪽 베이스라인 모서리로 잇는 두 방향의 중간을 복귀 기준으로 삼아요. 실제 타구는 별도로 확인해요.'
  if(back) {
    c.good='바깥에서 빠르게 돌아왔어요. 이제 양쪽 코스를 다 대비하기 좋은 자리예요.'
    c.next='이번에는 어느 쪽으로 첫발을 뗄까요?'
    c.answers=[{key:'restore/'+x.id,since:x.start,tone:'good',line:'아까 바깥으로 갔던 선수가 안쪽으로 돌아왔어요. 양쪽을 대비하기 좋은 위치네요.'}]
  } else {
    c.next='한쪽으로 크게 움직였어요. 반대편도 볼 수 있게 다시 안쪽으로 들어올까요?'
    c.board.option=[x.path.at(-1),x.target]
    c.optionLabel='점선 · 복귀 기준'
    c.watchFor={key:'restore/'+x.id,tone:'next',topic:'복귀 움직임'}
  }
  return c
}

function exchange(c, e, history, checked) {
  call(c, e)
  const x = e.exchange
  c.state = phasesTennis[x.phase]
  c.phase = x.phase === 'serve' ? '서브와 리턴' : e.title
  if (x.phase === 'serve') c.guide = tennisGuide.serve
  const neutral=e.kind==='middle' && e.path?.length===2 ? contactPosition(e.path) : null
  if(neutral)c.facts.push(neutral.fact)
  const movement = x.receiverMove
  const pushed = Number.isFinite(movement) && movement >= 2.4
  if(rival(e.side) && Number.isFinite(movement) && x.usable) {
    const direction=neutral?neutral.line:e.kind==='line'?'두 타점이 같은 쪽에 있어요.':
      e.kind==='cross'?'양쪽 타점이 대각선으로 이어져요.':'상대가 어느 쪽으로 다시 보낼지 보세요.'
    c.duel=[
      {side:e.side,title:x.phase==='serve'?'서브':e.title,why:direction},
      {side:rival(e.side),title:pushed?'좌우 이동':x.phase==='serve'?'리턴':'맞받기',
        why:movement<.15?'다음 타점까지 좌우 이동은 거의 없었어요.':`다음 타점까지 받는 선수가 옆으로 ${meter(movement)} 움직였어요.`}
    ]
  }
  if(!confirmed(e) && !x.bothMarked)c.facts.push('네트 양쪽에서 이어진 공의 이동과 두 선수의 타점 위치를 함께 봤어요.')
  c.facts.push('두 타점 간 ' + x.seconds.toFixed(2) + '초 · 관측 ' + percent(x.coverage))
  if (Number.isFinite(movement)) c.facts.push('받는 선수의 좌우 이동 ' + meter(movement))
  if (Number.isFinite(x.miss)) c.facts.push('상대 타점 때 복귀 기준과 차이 ' + meter(x.miss))
  if (x.phase === 'serve') c.next = '서브가 돌아왔어요. 첫 번째 공격을 어느 쪽으로 보낼까요?'
  else if (pushed) {
    const route = e.kind === 'line' ? '직선으로 보내서' : e.kind === 'cross' ? '대각선으로 보내서' : neutral?.line || ''
    c.good = `${route} 상대가 옆으로 ${meter(movement)}나 옮겨 갔어요. 반대쪽이 열릴까요?`
  } else if (e.kind === 'cross') c.next = '대각선으로 되받았어요. 같은 쪽으로 한 번 더 갈까요, 방향을 바꿀까요?'
  else if (e.kind === 'line') c.next = '직선으로 이어졌어요. 반대쪽으로 올 공을 준비하는지 보세요.'
  else c.next = (neutral?.line || '타점을 확인했어요.')+' 다음 공은 누가 먼저 각도를 만들까요?'
  if (Number.isFinite(x.miss) && x.miss >= 2.25 && x.target && x.actual) {
    c.caution = '상대가 칠 때 아직 한쪽에 치우쳐 있어요. 반대편 깊은 공을 따라가기 바쁘겠어요.'
  } else if (x.miss <= .9 && Number.isFinite(x.miss) && x.initialMiss >= 2.4) {
    c.good ||= '치고 나서 발이 빠르네요. 상대가 칠 때 양쪽을 커버할 자리로 돌아왔어요.'
    c.facts.push('복귀 기준까지 ' + meter(x.initialMiss) + ' → ' + meter(x.miss))
  }
  if (x.phase==='serve') {
    const tone=c.caution?'caution':c.good?'good':'next'
    const line=tone==='good'?'리턴이 올 때 벌써 돌아왔어요. 서브 뒤 첫발을 잘 뗐네요.':
      tone==='caution'?'리턴이 오는데 아직 한쪽에 남아 있어요. 다음 공이 반대편이면 멀겠어요.':
      '리턴이 왔어요. 서브 넣은 선수가 어디서 다음 공을 치는지 보세요.'
    c.answers=[{key:'serve/'+x.from+'/'+x.sent,tone,line}]
  }
  const otherSide=e.side!==c.side
  if(otherSide) {
    c.phase=x.phase==='serve'?'서브 리턴':e.title+' 대응'
    c.state='받는 쪽'
    c.caution=c.good=''
    c.next=x.phase==='serve'?'서브를 받아냈어요. 첫 공을 어디로 보냈는지 보세요.':
      '받은 쪽에서 이번엔 어디로 보낼지 보세요.'
    c.board.pins=[{id:e.to,title:'받는 선수'},{id:e.id,title:'직전 타구'}]
  }
  courseAnswer(c,e,pushed,otherSide)
  for(const response of c.answers||[])response.contactAt=x.received
  const flow=rallyFlow(history,e,checked)
  if(flow)c.flow=flow
  if (x.changed) c.tags.push('코스 전환')
  c.next ||= '상대가 치는 순간, 먼저 친 선수가 어디까지 돌아왔는지 보세요.'
  if (e.path) c.board.passes = [e.path.map(point)]
  if(x.usable && e.path?.length===2){
    c.board.contact={from:x.from,to:x.to,sent:x.sent,received:x.received,side:x.side,title:e.title,kind:e.kind}
    c.mapLabel='두 타점을 이은 선'
  }
  return c
}
function tennis(c, now, recent, match,history,index,focus,checked) {
  const main = recent.find(e => e.exchange || (e.side===c.side && Object.hasOwn(racket,e.kind)))
  if (main) {
    if (main.exchange) return exchange(c, main,history,checked)
    call(c, main, racket[main.kind])
    if(main.kind==='serve')c.watchFor={key:'serve/'+main.id+'/'+main.t,tone:'next',topic:'서브 뒤 첫발'}
    if (main.path && main.kind === 'poach') c.board.passes = [main.path.map(point)]
    c.state = match === 'doubles' ? '복식' : '단식'
    return c
  }
  if(match!=='doubles' && !checked) {
    const shape=rallyShape(history,index,focus)
    if(shape)return lateralRead(c,shape)
  }
  const { label, why, shape, recovery, owner } = tennisContext(now, c.side, match)
  if (!shape.players || shape.players > (match === 'doubles' ? 2 : 1)) return { ...c, wait: '선수 위치 확인 중' }
  // With the partner out of the picture there is no pair to read, but the player
  // on screen still has a place on the court to describe.
  const solo = match === 'doubles' && shape.players === 1 ? tennisShape(now.players, c.side) : null
  c.key = c.phase = solo ? solo.label : label
  c.state = '대형 관찰'
  c.facts.push(solo ? '네트까지 ' + meter(solo.distance) : why)
  if (match === 'doubles' && shape.players === 2) {
    c.next = shape.up === 1 ? '앞에 선 선수가 언제 가운데로 치고 나올까요?' : '두 선수가 같은 방향으로 움직이며 빈 곳을 메우는지 보세요.'
    if (shape.spread >= 5) c.good = '좌우를 나눠 잘 벌려 섰어요. 둘 사이로 오는 공은 누가 맡을까요?'
    else if (shape.spread < 2 && shape.up !== 1)
      c.caution = '두 선수가 한쪽에 몰렸어요. 상대가 반대쪽을 노릴 만해요.'
    return c
  }
  c.passive=true
  if (located(recovery) && located(owner) && dist(recovery,owner) >= 1.6) {
    c.board.option = [point(owner),point(recovery)]
    c.facts.push('좌우 복귀 기준까지 ' + meter(dist(recovery, owner)))
    c.next = '다시 중앙으로 움직이는지 보세요. 상대가 양쪽으로 보낼 각을 좁힐 수 있어요.'
  } else {
    c.priority = 0
    c.next = (solo || shape).distance < 5 ? '네트 앞에서 상대의 다음 공을 기다려요. 머리 위 공간도 보세요.' :
      '상대가 칠 때 발이 먼저 어디로 움직이는지 보세요.'
  }
  return c
}

// A nearest defender can change for a help step and immediately return.
// Keep the review candidate at its original time. Delay the viewer's
// assessment until *both* assignments favor the opposite pairing.
function screenDefence(history,index,e) {
  const {frames}=history
  const at=currentFrame(frames,e.t), changed=currentFrame(frames,e.known)
  const defender=f=>{
    const p=one(f,e.id)
    return located(p) ? nearest(p,team(f.players,rival(e.side)))?.id : null
  }
  const original=defender(frames[at]), replacing=defender(frames[changed])
  if(!original || !replacing || original===replacing)return
  const pairs=f=>{
    const a=one(f,e.id), b=one(f,e.to), u=one(f,original), v=one(f,replacing)
    if(![a,b,u,v].every(located) || a.side!==e.side || b.side!==e.side ||
       u.side!==rival(e.side) || v.side!==u.side)return
    const au=dist(a,u), av=dist(a,v), bu=dist(b,u), bv=dist(b,v)
    return {au,av,bu,bv,ab:dist(a,b),adv:au+bv-av-bu}
  }
  let end,prior
  for(let i=at;i>=0;i--){
    const f=frames[i]
    if(e.t-f.t>.78 || (i<at && (!connected(f,frames[i+1]) || frames[i+1].t-f.t>.22)))break
    const q=pairs(f)
    if(f.control!==e.id || !q || q.au>2.5 || q.bv>2.8 || q.adv>-1 || q.ab<1.5){end=null;continue}
    end??=f.t
    if(end-f.t>=.12-1e-6){prior=f.t;break}
  }
  if(prior==null)return
  let since,known
  for(let i=changed;i<=index;i++) {
    const f=frames[i]
    if(i>changed && (!connected(frames[i-1],f) || f.t-frames[i-1].t>.22))return
    const q=pairs(f)
    if(!q)return
    if(q.au-q.av<.35 || q.bv-q.bu<.35 || Math.max(q.av,q.bu)>2.4 || q.adv<2.5 || q.ab<2) {
      if(since!=null || f.t-e.known>.4)return
      continue
    }
    since??=f.t
    if(f.t-since>=.66-1e-6)known??=f.t
  }
  if(known==null)return
  return {...e,known,title:'스위치 가능성',cover:{original,replacing,prior},evidence:[
    '스크린 전후로 두 수비와 더 가까운 공격수가 각각 달라졌어요.',
    '교차 배치 '+(known-since).toFixed(1)+'초 유지 · 도움 수비일 수도 있어요.'
  ]}
}

// Emission order follows the confirmation time.
function afterEvents(items,t){
  let lo = 0, hi = items.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (items[mid].known <= t) lo = mid + 1
    else hi = mid
  }
  return lo
}
function windowEvents(history, index, t, checked) {
  const now = history.frames[index]
  let from = now.t
  for (let i = index; i > 0 && now.t - from < 3; --i) {
    if (!connected(history.frames[i - 1], history.frames[i])) break
    from = history.frames[i - 1].t
  }
  const items = history.events
  const lo=afterEvents(items,t)
  const visible = []
  for (let i = lo - 1; i >= 0; --i) {
    const e = items[i]
    if (t - e.known > 2.4 || e.known < from) break
    if (e.scene !== now.scene || e.t > t || !allow(history,e)) continue
    if (checked ? e.verdict !== 'keep' : e.verdict === 'reject') continue
    if(history.basketball && e.kind==='switch' && !confirmed(e)) {
      const sustained=screenDefence(history,index,e)
      if(sustained)visible.push(sustained)
      continue
    }
    visible.push(e)
    if(history.basketball && e.kind==='change')break
  }
  // A receiver's next stroke and the completed exchange share a timestamp.
  // Prefer the observed path (or a doubles interception) over a phase label.
  if (!history.basketball) {
    const rank = e => e.kind === 'poach' ? 2 : e.exchange ? 1 : 0
    visible.sort((a, b) => b.known - a.known || rank(b) - rank(a))
  }
  return visible
}

// Without floor calibration, image positions are not court positions. Use
// relative motion only. A common camera pan cancels in the differences.
// Reject scale changes and gaps rather than inventing a speed or possession.
const unit=n=>Number.isFinite(n)&&n>=0&&n<=1
const visible=p=>p && unit(p.u)&&unit(p.v)&&p.q>=.53
const widthFraction=n=>Math.round(n*100)+'%'
function stableTracks(rows) {
  const last=rows.at(-1)
  const paths=[]
  for(const p of last.players) {
    if(!visible(p))continue
    const path=rows.map(f=>f.players.find(q=>q.id===p.id))
    if(path.some((q,i)=>!visible(q)||!q.h||q.h/p.h<.74||q.h/p.h>1.35||
        (i && Math.abs(q.u-path[i-1].u)>.095)))continue
    paths.push(path)
  }
  return paths
}
function screenView(history,index,base,focus) {
  const current=history.frames[index]
  const rows=[]
  for(let i=index;i>=0;i--) {
    const f=history.frames[i]
    // A live desk may receive only 3–5 samples per second. Keep the
    // five-observation minimum without spanning a stall or a camera cut.
    if(current.t-f.t>(rows.length<5 ? 1.4 : .85) || current.scene!==f.scene ||
       f.status!=='unmapped' || f.reason!=='anchors' || (rows.length && rows.at(-1).t-f.t>.36))break
    rows.push(f)
  }
  if(rows.length<5 || current.t-rows.at(-1).t<.48)return
  rows.reverse()
  const paths=stableTracks(rows)
  if(focus&&!paths.some(path=>path.every(p=>p.side===focus)))return
  const screen=p=>[p.u*16,p.v*9]
  const c={
    ...base,side:'',scene:'image/'+current.scene,start:rows[0].t,at:current.t,
    source:'화면 이동 관측',state:'코트 보정 전',tags:[],facts:[],priority:1,
    mapLabel:'화면 안 위치 · 거리 미측정',board:{
      screen:true,size:[16,9],time:current.t,
      limit:history.basketball?5:history.record.config.match==='doubles'?2:1,
      players:paths.map(path=>({id:path[0].id,side:path.at(-1).side,xy:screen(path.at(-1))})),
      moves:[]
    }
  }
  const quiet={...base,scene:c.scene,wait:'화면 이동 관측 중',soft:true}
  const elapsed=(current.t-c.start).toFixed(1)+'초'
  if(!history.basketball) {
    if(history.record.config.match==='doubles'||paths.length!==2||rows.some(f=>f.players.filter(visible).length!==2))return
    const [a,b]=paths
    if(a.some((p,i)=>Math.abs(p.v-b[i].v)<.15 || (a[0].v-b[0].v)*(p.v-b[i].v)<0))return
    const gap=a.map((p,i)=>Math.abs(p.u-b[i].u))
    const before=gap[0],after=gap.at(-1)
    const shift=after-before
    if(Math.abs(shift)<.115 || (shift>0?after:before)<.24)return quiet
    const direction=Math.sign(shift)
    if(gap.filter((g,i)=>i>0&&(g-gap[i-1])*direction<-.009).length>rows.length/5)return quiet
    c.phase=shift>0?'좌우 간격 확대':'좌우 간격 축소'
    c.next=shift>0?'두 선수가 화면 양쪽으로 벌어졌어요. 빈 쪽을 노릴까요, 한 번 더 같은 쪽일까요?' :
      '화면에서 두 선수의 좌우 간격이 좁아졌어요. 다음 공에서 먼저 방향을 바꾸는 쪽을 보세요.'
    c.facts.push(elapsed+' 동안 두 선수의 가로 간격 · 화면 폭의 '+widthFraction(before)+' → '+widthFraction(after))
    c.board.moves=paths.map(path=>path.map(screen))
  } else {
    if(paths.length<5)return
    let supported=false
    for(const rim of current.rims||[]){
      if(!visible(rim)||!rim.w)continue
      const ref=rows.map(f=>(f.rims||[]).find(r=>visible(r)&&Math.abs(r.u-rim.u)<.13&&
        Math.abs(r.v-rim.v)<.11&&r.w/rim.w>.68&&r.w/rim.w<1.43))
      if(ref.some((r,i)=>!r || (i&&Math.abs(r.u-ref[i-1].u)>.045)))continue
      supported=true
      const towards=paths.filter(path=>{
        const gap=path.map((p,i)=>Math.abs(p.u-ref[i].u))
        const delta=gap[0]-gap.at(-1)
        return delta>.055 && gap.at(-1)<.38 &&
          gap[Math.floor(gap.length/2)] < gap[0]-.2*delta
      })
      if(towards.length<4 || towards.length<paths.length*.55){
        const gap=p=>Math.abs(p[0].u-ref[0].u)-Math.abs(p.at(-1).u-rim.u)
        const median=paths.map(gap).sort((a,b)=>a-b)[Math.floor(paths.length/2)]
        const leaders=towards.filter(path=>gap(path)>.078 && gap(path)-median>.05 &&
           Math.abs(path.at(-1).u-rim.u)<.215 && (!focus||path.every(p=>p.side===focus)))
        if(paths.length<6 || leaders.length!==1)continue
        const lead=leaders[0]
        c.phase='림 쪽으로 먼저 이동'
        c.next='한 선수가 림 쪽으로 먼저 움직여요. 뒤에서 누가 따라붙을지 보세요.'
        c.facts.push(elapsed+' 동안 화면에서 림과의 가로 간격이 '+widthFraction(gap(lead))+'p 줄었어요.')
        c.board.rim=screen(rim)
        c.board.moves=[lead.map(screen)]
        c.board.owner=lead.at(-1).id
        break
      }
      c.phase='림 쪽으로 동반 이동'
      c.next='여러 선수가 림 쪽으로 움직여요. 바깥에 남아 패스를 기다리는 선수가 있나요?'
      c.facts.push(elapsed+' 동안 추적한 '+paths.length+'명 중 '+towards.length+'명이 화면에서 림과의 가로 간격을 좁혔어요.')
      c.board.rim=screen(rim)
      c.board.moves=towards.map(path=>path.map(screen))
      break
    }
    if(!c.phase)return supported ? quiet : null
  }
  c.key=c.phase
  c.facts.push('코트 기준점이 없어 화면에서 보이는 상대 움직임만 사용했어요.')
  return c
}

// Sample actual positions, including the endpoints. A disappearing player
// invalidates their run even when the two contacts remain readable.
const observedPosition=p=>located(p) && !p.estimated && !p.obscured && !p.unstable
function playerRun(rows,id,side,basket=false) {
  const track=[]
  for(const [i,f] of rows.entries()) {
    const p=one(f,id), last=track.at(-1)
    if(!observedPosition(p) || p.side!==side || (basket && !inBasketCourt(p)) ||
       (last && movement(last,p,f.t-rows[i-1].t)==null))return
    track.push(p)
  }
  if(track.length<2 || dist(track[0],track.at(-1))<1)return
  const n=Math.min(5,track.length-1)
  return Array.from({length:n+1},(_,i)=>point(track[Math.round(i*(track.length-1)/n)]))
}

function courtObservation(c,history,index,recent) {
  const e=recent.find(a=>a.key===c.key && a.known===c.at)
  if(!e || !rival(e.side) || e.gap || c.wait)return
  const {frames,basketball}=history
  // A newer exchange that failed the commentary evidence gate must not
  // leave the previous arrow pointing in the wrong direction.
  for(let n=afterEvents(history.events,c.t)-1;n>=0 && history.events[n].known>e.known;n--) {
    const next=history.events[n]
    if(next.scene===e.scene && (next.exchange || next.kind==='gap' || next.kind==='pass'))return
  }
  const sample={sport:c.sport,scene:e.scene,key:e.key,known:e.known,kind:e.kind,confirmed:confirmed(e)}
  const interval=(start,end)=>{
    const i=currentFrame(frames,start), j=currentFrame(frames,end)
    if(!(start<end && end<=e.known) || frames[i]?.t!==start || frames[j]?.t!==end)return
    for(let k=i;k<=index;k++){
      const f=frames[k]
      if(f.status!=='play' || f.scene!==e.scene || f.obscured || f.gapped || (k>i &&
          (!connected(frames[k-1],f) || f.t-frames[k-1].t>.26)))return
      if(basketball && !observedPosition(f.ball))return
    }
    return frames.slice(i,j+1)
  }
  if(basketball)return basketObservation(sample,e,recent,interval)
  return tennisObservation(sample,e,recent,interval,c.board)
}

function basketObservation(sample,e,recent,interval) {
  if(['screen','roll','pop','drive'].includes(e.kind)) {
    const rows=interval(e.t,e.known)
    if(!rows)return
    const owner=playerRun(rows,e.id,e.side,true)
    if(!owner)return
    if(e.kind==='drive')return {...sample,moves:[owner]}
    if(e.kind==='screen') {
      for(const f of rows) {
        const p=one(f,e.to)
        if(!observedPosition(p) || !inBasketCourt(p) || p.side!==e.side)return
      }
      return {...sample,moves:[owner]}
    }
    const partner=playerRun(rows,e.to,e.side,true)
    if(partner)return {...sample,moves:[owner,partner]}
    return
  }
  // A break can span several owners. Only the matching delivery is a pass.
  if(e.pass || e.kind==='break') {
    const delivery=recent.find(a=>a.kind==='pass' && a.pass && !a.gap &&
      a.known===e.known && a.side===e.side && (e.kind==='break' ? a.to===e.to :
        a.pass.release===e.pass.release && a.pass.received===e.pass.received &&
        a.pass.from===e.pass.from && a.pass.to===e.pass.to))
    if(!delivery)return
    const {release,received,from,to}=delivery.pass
    const rows=interval(release,received)
    if(!rows)return
    const a=one(rows[0],from), b=one(rows.at(-1),to)
    if(from===to || !inBasketCourt(a) || !inBasketCourt(b) || a.side!==e.side || b.side!==e.side ||
       !observedPosition(a) || !observedPosition(b))return
    const carry=e.kind==='kickout' && interval(e.t,release)
    const move=carry ? playerRun(carry,from,e.side,true) : playerRun(rows,to,e.side,true)
    return {...sample,confirmed:sample.confirmed && confirmed(delivery),
      pass:[point(a),point(b)],times:[release,received],moves:move?[move]:[]}
  }
}

function tennisObservation(sample,e,recent,interval,board) {
  const poach=e.kind==='poach'
  const route=poach ? recent.find(a=>a.exchange && a.known===e.known && a.t===e.t &&
    a.id===e.to && a.to===e.id) : e
  const x=route?.exchange
  if(!x?.usable || !x.observed || x.scene!==e.scene || !(x.gap<=.35 && x.coverage>=.5))return
  const rows=interval(x.sent,x.received)
  if(!rows)return
  const a=one(rows[0],x.from), b=one(rows.at(-1),x.to)
  if(!observedPosition(a) || !observedPosition(b) || a.side!==x.side || b.side!==rival(x.side) ||
     (a.x-board.size[0]/2)*(b.x-board.size[0]/2)>=0)return
  if(route.path?.length!==2 || dist(a,route.path[0])!==0 || dist(b,route.path[1])!==0)return
  const move=playerRun(rows,x.to,b.side)
  if(poach) {
    if(move && board.limit===2)return {...sample,moves:[move]}
    return
  }
  return {...sample,kind:x.phase==='serve'?'serve':e.kind,
    pass:[point(a),point(b)],times:[x.sent,x.received],moves:move?[move]:[]}
}

export function courtWatch(history, t, focus, checked = false) {
  const { record, basketball: basket } = history
  let index = currentFrame(history.frames, t)
  if (history.frames[index]?.t > t) index--
  const now = history.frames[index]
  const { sport, teams, config } = record
  const sides = ['A','B'].map((id,i) => ({ id, name: teams[i], color: courtShapes[sport].colors[i] }))
  const base = { t, sport, sides }
  if (!now) return {...base, wait:statusText.empty}
  const rest = trainingRest(history, t)
  if (rest && rest.index === index)
    return { ...base, scene: now.scene, wait: '훈련 휴식',
      ...(!checked && { reviewBreak: 'rest/' + now.scene, reviewAt: rest.at }) }
  if (t - now.t > Math.max(.35, 1.6 / (config.fps || record.fps || 10))) return { ...base, wait: '새 장면 대기' }
  if (now.status === 'unmapped') {
    const players = now.players.filter(onScreen)
    const ball = imagePoint(now.ball)
    if (!players.length && !ball)
      return { ...base, wait: '선수와 공 탐색 중', waitDetail: '코트와 선수가 보이는 장면을 기다리고 있어요.' }
    // A commentary rule may need several clean samples. Show the current
    // detections immediately, including doubles, close-ups and ball-only shots.
    const call = !checked && screenView(history, index, base, focus)
    const board = {
      screen: true,
      size: [16, 9],
      time: now.t,
      limit: basket ? 5 : config.match === 'doubles' ? 2 : 1,
      ...call?.board,
      players: players.map((p) => ({
        id: p.id,
        side: p.side,
        xy: imagePoint(p),
        label: history.rev.alias.get(p.id) || p.id
      })),
      ball,
      trail: screenTrail(history.frames, index, now).map(imagePoint),
      rim: call?.board?.rim || imagePoint(now.rims?.find(onScreen))
    }
    const what = [players.length && '선수 ' + players.length + '명', ball && '공'].filter(Boolean).join(' · ')
    const result = call || {
      ...base,
      wait: '화면 위치 추적',
      waitDetail: what + '의 움직임을 화면 기준으로 보고 있어요.'
    }
    return {
      ...result,
      scene: 'image/' + now.scene,
      board,
      point: ball && [now.ball.u, now.ball.v],
      mapLabel: '화면 위치 · ' + what
    }
  }
  if (now.status !== 'play') return { ...base, wait: statusText[now.status] || '경기 화면 대기' }
  const recent = windowEvents(history,index,t,checked)
  const main = recent.find(e => e.exchange || Object.hasOwn(basket ? hoops : racket,e.kind) || e.kind === 'pass')
  const owner = one(now,now.control)
  const inferred = basket && main?.kind==='change'?rival(main.side):main?.side
  const side = focus || (basket && rival(owner?.side)?owner.side:inferred) || (owner?.side === 'B' ? 'B' : 'A')
  const c = {
    point:now.ball && [now.ball.u,now.ball.v],
    ...base, side, scene:now.scene, start:Math.max(now.t - 1.5,history.frames[0].t), at:now.t,
    tags:[], facts:[], board:courtMap(history,index,now), priority:1, source:'위치 추정',
    mapLabel:record.source === 'demo' ? '훈련 위치' : record.source === 'coordinates' ? '경기 좌표' : '영상 속 위치'
  }
  const result = basket ? basketball(c,now,recent,history) : tennis(c,now,recent,config.match,history,index,focus,checked)
  if (result.wait && !result.soft) return { ...base, wait: result.wait, courtMapped: true }
  const playEvidence=courtObservation(result,history,index,recent)
  if(playEvidence)result.playEvidence=playEvidence
  if (result.board?.option) result.mapLabel = result.optionLabel || '점선 · 제안 경로'
  if (result.board) result.facts.push('관측 선수 ' + result.board.players.length + '명')
  return result
}

// Limit the high-contrast broadcast ring to direct image evidence. In
// particular floor-ray projections and motion-only returns do not qualify.
export function courtLight(history,t,playing,video){
  if(video && (video.seeking || video.readyState<2 || !(Math.abs(video.currentTime-t)<=.05)))return null
  const {frames,record}=history
  let i=currentFrame(frames,t)
  if(frames[i]?.t>t)i--
  const a=frames[i-1], b=frames[i], step=1/record.config.fps
  const tennis=record.sport==='tennis'
  const visible=(f,limit)=>{
    const p=f?.ball
    return (f?.status==='play'||f?.status==='unmapped') && !p?.estimated &&
      (tennis ? isTennisDetection(p) : ['hoop','overhead','yolox'].includes(p?.source)) &&
      p.u>0 && p.u<1 && p.v>0 && p.v<1 && p.w>0 && p.w<.1 && p.q>=limit && p.q<=1
  }
  if(!visible(b,tennis?.28:.36) || t-b.t>Math.min(.14,step+.0001))return null
  if(playing || b.ball.q<.64){
    if(!visible(a,.25) || a.scene!==b.scene || a.attack!==b.attack || a.status!==b.status ||
       !(b.t>a.t && b.t-a.t<=Math.min(.18,step*1.34)))return null
    const travel=Math.hypot(b.ball.u-a.ball.u,(b.ball.v-a.ball.v)*.5625)
    if(travel>.016+(tennis?2.65:.92)*(b.t-a.t))return null
  }
  return {time:b.t,point:[b.ball.u,b.ball.v],radius:Math.max(.012,b.ball.w*.8)}
}
