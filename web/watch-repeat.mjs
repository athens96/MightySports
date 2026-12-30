import {questionBoard} from './watch-map.mjs'

// Only compare moments the viewer could actually have seen. Counts are
// commentary samples, not possessions, success rates or a team's intent.
const windowSeconds=300, distinct=20
const field={
  pressure:['근접 압박을 받는 순간','상대가 바짝 붙었을 때 짧게 빼 줄 동료가 어디 있었나요?'],
  isolated:['압박 속 고립','압박을 받기 전에 동료가 한발 더 다가오면 어떨까요?'],
  support:['짧은 패스 지원','공을 받으러 온 동료가 수비 뒤에 가리진 않았나요?'],
  guard:['패스 길목의 수비','받을 동료가 비스듬히 움직이면 길이 열릴까요?'],
  triangle:['삼각 지원','공을 가진 선수에게 두 방향이 다 열려 있었나요?'],
  inside:['측면과 안쪽 연결','안으로 줄 때 바깥에 누가 남아 있었는지 보세요.'],
  arriving:['다가오는 동료','동료가 공 쪽으로 움직이면 원래 자리는 누가 메울까요?'],
  closing:['수비 접근','수비가 닿기 전에 내줄 곳이 있었나요?']
}
const image={
  duel:['공 옆의 견제','공 옆에 상대가 또 보였어요. 옆에서 받아 줄 선수는 어디 있나요?'],
  squeeze:['공 양옆의 상대','양쪽에 상대가 보여요. 뒤에서 받쳐 주는 동료가 있었나요?'],
  lane:['두 동료 사이의 수비','동료가 한 발 움직이면 그 사이의 상대를 비켜 갈 수 있을까요?'],
  angle:['삼각형 대형','삼각형 안에 상대가 있었는지 두 그림을 비교해 보세요.'],
  support:['공 옆의 지원','공 옆 동료와 상대가 어느 쪽에 있었는지 보세요.'],
  closing:['가까워진 두 선수','두 선수가 가까워지면 빈 쪽으로 누가 뛰어드나요?'],
  widening:['두 선수 사이의 틈','틈을 먼저 발견한 선수가 누구일지 지켜보세요.'],
  mateClosing:['가까워진 두 동료','너무 붙으면 한 명에게 같이 막힐 수 있어요. 한쪽이 더 벌려 줄까요?'],
  mateWidening:['두 동료가 벌린 폭','동료 사이가 벌어지며 가운데에 누가 들어왔나요?'],
  shadow:['나란히 선 두 선수','서로 가까이 있네요. 누가 먼저 방향을 바꿀까요?']
}

function soccer(c) {
  const b=c.board
  const who=id=>b.players?.find(p=>p.id===id && !p.unstable)
  if(b.screen) {
    const r=c.screenReading
    if(!r || !Object.hasOwn(image,r.kind))return
    const leader=who(r.a)
    if(!leader || ![r.b,r.rival,r.mate].filter(id=>id!=null).every(who))return
    return {category:['screen',r.kind,leader.side===c.side],copy:image[r.kind]}
  }
  if(c.group && c.key?.startsWith('shape/') && c.group.ids?.length>=2 &&
     c.group.ids.every(id=>who(id)?.side===c.side)) {
    return {category:['shape',c.group.kind,c.group.axis,c.group.sign,c.phase],
      copy:[c.phase,'이번에는 누가 먼저 움직였을까요? 반대쪽 동료의 위치도 보세요.']}
  }
  const owner=who(b.owner)
  if(!Object.hasOwn(field,c.key) || !b.measured || !b.ball || owner?.side!==c.side ||
     b.size?.[0]!==105 || b.size[1]!==68)return
  const value={category:['field',c.key],copy:field[c.key]}
  if(c.approximate)return value
  const mates=[]
  for(const p of b.players) {
    if(p.id===owner.id)continue
    const gap=Math.hypot(owner.xy[0]-p.xy[0],owner.xy[1]-p.xy[1])
    if(!Number.isFinite(gap) || gap<=16 && p.unstable)return value
    if(gap<=16 && p.side===owner.side)mates.push(p.id)
  }
  return {...value,mates}
}

function describe(old,last,count){
  const [title,hint]=last.copy
  const before=old.moment,now=last.moment
  const screen=!!now.board.screen
  let next=hint,change=''
  if(old.mates && last.mates) {
    const a=old.mates.length,b=last.mates.length
    change=`공을 가진 선수의 16m 안에 보인 동료 · 지난번 ${a}명 → 이번 ${b}명`
    if(b>a)next='이번엔 가까운 동료가 더 많이 보였어요. 상대에게 가리지 않고 받을 선수가 있었나요?'
    if(a>b)next='이번엔 가까운 동료가 덜 보였어요. 한 명이 공 쪽으로 더 다가가 주면 어땠을까요?'
    if(a===b && b)next='가까운 동료 수는 같네요. 어느 쪽이 더 쉽게 공을 받을 수 있었나요?'
  }
  const facts=[
    `5분 안에 이 팀의 해설에서 ${count}번 짚었어요. 그중 최근 두 장면입니다.`,
    change, '지난번 · '+before.phase,'이번 · '+now.phase,
    screen?'화면 속 배치를 따로 보세요. 카메라 각도나 확대에 따라 간격이 달라 보일 수 있어요.':
      '각 장면에 잡힌 선수만 비교합니다. 추적 번호가 같아도 다른 선수일 수 있어요.'
  ].filter(Boolean)
  return {title,count,at:now.t,change,cue:{...now,at:now.t,start:now.t,
    phase:title,source:'다시 나온 장면',state:'두 시점 비교',facts,next,repeat:{before}}}
}

export function repeatedPlays() {
  const groups=new Map()
  let shown=[],epoch,through=-Infinity
  function clear(){
    groups.clear()
    shown=[]
    through=-Infinity
    epoch=undefined
  }
  function record(c,now=c.t){
    if(!Number.isFinite(now) || !Number.isFinite(c.t) || !(c.t<=now && now-c.t<=.5))return
    if(c.sport!=='soccer' || !c.sides?.length || !c.period || !c.side)return
    const token=JSON.stringify([c.sport,c.period,c.revision,c.sides.map(s=>[s.id,s.name])])
    if(epoch!==token || now<through)clear()
    epoch=token
    through=now
    if(!c.board || c.wait || c.obscured || c.passive || c.reply || c.inconclusive || c.delayed ||
        !(c.at<=c.t && c.t-c.at<=.4) || !c.sides.some(s=>s.id===c.side))return
    const candidate=soccer(c)
    if(!candidate)return
    const key=JSON.stringify([c.side,...candidate.category])
    const bucket=groups.get(key)
    if(bucket && c.t-bucket.seen<distinct) {
      bucket.seen=c.t
      return
    }
    const moment=questionBoard(c)
    if(!moment)return
    for(const [key,group] of groups)if(c.t-group.seen>windowSeconds)groups.delete(key)
    const times=(bucket?.times||[]).filter(at=>c.t-at<=windowSeconds)
    const last={...candidate,moment}
    times.push(c.t)
    groups.set(key,{times,last,seen:c.t})
    if(times.length<2)return
    const pair=describe(bucket.last,last,times.length)
    shown=[pair,...shown.filter(p=>p.cue.side!==c.side)]
    return pair
  }
  function recent(now,period){
    return shown.filter(p=>p.at<=now && now-p.at<=windowSeconds &&
      (period==null || period===p.cue.period))
  }
  return {record,recent,clear}
}
