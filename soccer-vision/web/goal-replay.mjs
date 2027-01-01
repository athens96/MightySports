import { observedMoment, tacticSequences } from './tactics.mjs'
import { continuous, routeInsight } from './progression.mjs'
import { captionStep, frameIndex } from './match.mjs'

const known=e=>e.known??e.t
const confirmed=e=>e.source==='caption' && (e.type==='goal' || e.type==='score') &&
  !e.hidden && !e.skipped && e.score?.length===2 && e.score.every(x=>Number.isInteger(x) && x>=0)

// A goal alone says nothing about the score before a clip began. Check
// the two graphics, including the team whose number actually changed.
export function scoreChange(goal,rows) {
  if(!goal || !confirmed(goal))return
  const scores=rows.filter(confirmed)
  const update=scores.findLast(e=>e.t>=goal.t && known(e)>known(goal))
  if(update && update.score.join()!==goal.score.join())return {revised:known(update)}
  const step=captionStep(goal,scores)
  if(!step || step.conflict)return goal.reviewed ? undefined : step
  const {before,after,i}=step
  const margin=after[i]-after[1-i]
  const change=margin===0?'동점골':margin<0?'한 골 추격':margin>1?'추가골':before[i]===0?'선제골':'앞서가는 골'
  return {change,fact:'중계 점수 '+before.join(' : ')+' → '+after.join(' : ')}
}

const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])
const goalLine=p=>p.xy[0]<52.5?0:105
const away=(p,x)=>Math.abs(p.xy[0]-x)
const offset=p=>p.xy[1]-34
const same=(p,q)=>p && p.id===q.id && p.side===q.side && p.keeper===q.keeper

// Keep the moment before the score graphic independent of the live HUD.
// A previous shot candidate is a place to look, never proof of a scorer.
function lastTouch(samples,shot,fps) {
  const contact=row=>{
    const {owner,frame:{b}}=row
    return owner?.id===shot.track && owner.side===shot.side && !owner.keeper &&
      b.length>=6 && !['flow','air','manual'].includes(b[3]) && b[2]>=.12 &&
      dist(owner.xy,b.slice(4,6))<=2.7
  }
  for(let i=samples.length-1;i>0;--i) {
    const end=samples[i], prev=samples[i-1]
    if(shot.t-end.t>.5)break
    if(end.t>shot.t+.15 || end.t-prev.t>Math.min(.26,1.5/fps) ||
        !contact(end) || !contact(prev) || Math.max(end.frame.b[2],prev.frame.b[2])<.26)continue
    return i
  }
  return -1
}

function nearbyKeeper(last,history,x) {
  const options=[...last.people.values()].filter(p=>p.keeper && p.side!==last.owner.side &&
    away(p,x)<=13 && Math.abs(offset(p))<=10 && dist(p.xy,last.owner.xy)<=17)
  if(options.length!==1)return
  const keeper=options[0]
  const positions=history.filter(q=>last.t-q.t<=.42)
    .filter(q=>{
      const p=q.people.get(keeper.id)
      return same(p,keeper) && dist(p.xy,keeper.xy)<3
    })
  if(positions.length>=2 && last.t-positions[0].t>=.18)return keeper
}

// A single missing keeper label is common behind the shooter. Only tolerate
// it on an otherwise continuous track with no change of kit or position.
function keeperTrack(rows, keeper) {
  const seen = rows.filter((q) => q.people.has(keeper.id))
  const marked = seen.filter((q) => same(q.people.get(keeper.id), keeper))
  if (marked.length < rows.length * 0.7 || seen.length - marked.length > 1 || !continuous(marked, keeper))
    return false
  return seen.every((q, i) => {
    const p = q.people.get(keeper.id)
    if (p.side !== keeper.side || (!p.keeper && keeper.side !== '?')) return false
    if (!i) return true
    const dt = q.t - seen[i - 1].t
    return dt <= 0.35 && dist(p.xy, seen[i - 1].people.get(keeper.id).xy) <= 1.25 + 12 * dt
  })
}

function central(last,history,keeper,x) {
  const a=last.owner
  if(Math.abs(offset(a))>7 || away(a,x)<away(keeper,x)+1.5)return
  const now=dist(keeper.xy,a.xy)
  const old=history.find(q=>{
    const p=q.people.get(a.id), g=q.people.get(keeper.id)
    return last.t-q.t<=1.4 && last.t-q.t>=.65 && same(p,a) && same(g,keeper) &&
      Math.abs(offset(p))<9 && dist(g.xy,keeper.xy)<6 && away(p,x)-away(a,x)>=3
  })
  if(!old || now>9)return
  const approach=[...history.slice(history.indexOf(old)),last]
  if(!continuous(approach,a) || !keeperTrack(approach,keeper) ||
    approach.some(q=>q.frame.kitDoubts?.some(id=>id===a.id || id===keeper.id)))return
  const first=dist(old.people.get(a.id).xy,old.people.get(keeper.id).xy)
  if(first-now<3 || first-now>16*(last.t-old.t))return
  return {
    step:'중앙 진입',
    line:'중앙으로 파고들면서 골키퍼와의 간격을 좁혔어요.',
    measuredLine:`중앙 진입으로 골키퍼와의 간격이 ${(last.t-old.t).toFixed(1)}초 만에 약 ${first.toFixed(1)}m에서 ${now.toFixed(1)}m로 줄었어요.`,
    good:'골문 정면까지 들어가 양쪽을 모두 노릴 수 있는 자리였어요.',
    caution:'한 템포 더 늦었으면 골키퍼가 나와 각도를 좁힐 수 있었어요.',
    opposition:'골키퍼와 마주 보기 전에 중앙 진입을 늦추는 게 수비의 과제였어요.',
    guide:'공 근처 선수와 골키퍼 사이를 보세요. 간격이 좁아지면 슈팅할 각도도 작아져요.',
    measure:`공 근처 선수와 골키퍼 간격 · 약 ${first.toFixed(1)}m → ${now.toFixed(1)}m · ${(last.t-old.t).toFixed(1)}초 동안`,
    other:keeper,title:'골키퍼 추정',old
  }
}

function wide(last,history,keeper,x) {
  const a=last.owner
  if(Math.abs(offset(a))<11 || Math.sign(offset(a))*offset(keeper)<2.5 || away(a,x)>16)return
  const far=p=>p && p.side===a.side && !p.keeper && offset(p)*Math.sign(offset(a))<=-5 &&
    Math.abs(offset(p))<=17 && away(p,x)<=17
  const other=[...last.people.values()].find(p=>far(p) &&
    history.filter(row=>last.t-row.t<=.45 && far(row.people.get(p.id))).length>=2)
  if(!other)return
  return {
    step:'측면과 반대편 지원',
    line:'공과 골키퍼가 한쪽에 몰렸고 골문 반대편에도 동료가 있었어요.',
    good:'직접 슈팅과 반대편으로 내주는 패스를 모두 고려할 수 있는 배치예요.',
    caution:'측면은 슈팅 각도가 좁아서 골키퍼가 가까운 쪽을 막기 쉬워요.',
    opposition:'골키퍼가 공 쪽에 서면서 반대편의 동료까지 수비가 따로 봐야 했어요.',
    guide:'측면에 공이 있을 때는 골키퍼가 가까운 쪽을 지켜야 해요. 반대편에서 동료가 공을 받을 자리도 살펴보세요.',
    measure:'공 근처 선수 쪽에 골키퍼가 보이고 골문 반대쪽에도 동료가 잡혔어요.',
    other,title:'반대편 동료',
    old:history.find(q=>last.t-q.t<=1.4 && last.t-q.t>=.4 &&
      same(q.people.get(a.id),a) && same(q.people.get(keeper.id),keeper) &&
      far(q.people.get(other.id)) && dist(q.people.get(keeper.id).xy,keeper.xy)<6)
  }
}

function goalmouth(record,shot,samples,boardAt) {
  const i=lastTouch(samples,shot,record.fps)
  if(i<1)return
  const last=samples[i], a=last.owner, x=goalLine(a)
  if(last.frame.scene!==shot.scene || away(a,x)>22)return
  const history=samples.slice(0,i)
  const run=history.filter(q=>last.t-q.t<=1.4)
  if(!run.length || last.t-run[0].t<.46 || run.some(q=>q.people.has(a.id) && !same(q.people.get(a.id),a)))return
  const keeper=nearbyKeeper(last,history,x)
  if(!keeper)return
  const read=central(last,history,keeper,x) || wide(last,history,keeper,x)
  if(!read)return
  const board=boardAt({last,shape:last,samples:samples.slice(0,i+1),r:record})
  if(board.players.some(p=>[a.id,keeper.id,read.other.id].includes(p.id) && p.unstable))return
  board.pins=[{id:a.id,title:'공 근처',kind:'owner'},{id:read.other.id,title:read.title}]
  board.lines=[[a.xy,keeper.xy]]
  let approach
  if(read.old) {
    const old=read.old
    const back=boardAt({last:old,shape:old,samples:history.slice(0,history.indexOf(old)+1),r:record})
    if(!back.players.some(p=>[a.id,keeper.id,read.other.id].includes(p.id) && p.unstable)) {
      back.pins=[{id:a.id,title:'접근 중'},board.pins[1]]
      back.lines=[[old.people.get(a.id).xy,old.people.get(keeper.id).xy]]
      approach={t:old.t,board:back,mapLabel:'골문 쪽 접근'}
    }
  }
  return {
    at:last.t,approach,goalLine:x,
    start:Math.max(samples[0].t,last.t-2),
    scene:last.frame.scene,
    period:last.frame.period,
    board,
    step:read.step,
    line:read.measuredLine && approach && ['coordinates','tripod'].includes(record.projection?.method) ?
      read.measuredLine : read.line,
    good:read.good,caution:read.caution,
    opposition:read.opposition,measure:read.measure,
    guide:read.guide+' 이 장면은 득점 전 관측이에요. 추적 번호만으로 득점자나 득점 방식을 판단할 수는 없어요.'
  }
}

// Goals counted from a partial recording can differ from the score graphic.
// A hidden, disputed or manually replaced graphic cannot support a spoken lead.
export function lastGraphic(received, list) {
  const row=received.findLast(e=>e.source==='caption' && e.score)
  const kept=list.findLast(e=>e.score || e.type==='goal')
  if(row && kept && confirmed(kept) && row.id===kept.id && row.score.join()===kept.score.join())return kept
}

export function gameChoice(c, m, graphic) {
  if(c.wait || c.inconclusive || c.passive || c.plan || !c.clock || !graphic ||
    !c.watchFor || known(graphic)>Math.min(c.at,c.clockAt) || graphic.score.join()!==c.score?.join())return
  const [home,away]=graphic.score
  const margin=c.side==='H'?home-away:away-home
  if(Math.abs(margin)!==1)return
  const ahead=margin===1
  const {tone,topic,line:original}=c.watchFor
  if(!original || c[tone]!==original)return
  let line,detail
  if(topic==='압박 탈출' && c.key==='pressure' && m.shape.support.length>=2) {
    line=ahead?'한 골 앞서죠. 수비가 붙었는데 짧게 돌려서 공을 지킬까요?':
      '한 골 뒤졌죠. 짧게 풀어 공을 지킬까요, 멀리 보내 속도를 낼까요?'
    detail=ahead?'가까운 동료가 여럿 보여요. 한 번에 멀리 차면 상대에게 곧장 다음 공격을 줄 수도 있어요.':
      '멀리 보내면 금방 올라갈 수 있죠. 받는 선수가 고립되면 공격도 그만큼 빨리 끝날 수 있어요.'
  } else if(topic==='패스 길목' && c.key==='guard'){
    line=ahead?'한 골 앞서는데 굳이 수비 사이로 줘야 할까요? 동료가 옆으로 한 발 빼 주면 좋겠어요.':
      '한 골 뒤져서 급하겠지만 길목에 수비가 있죠. 옆으로 움직여 길을 낼까요?'
    detail=ahead?'길목에서 뺏기면 곧장 수비로 돌아서야 해요. 뒤쪽에 받아 줄 동료가 있는지도 볼 만해요.':
      '서 있는 동료 쪽은 상대가 길을 지켜요. 한 명이 옆으로 빠지면 더 빨리 다음 패스를 줄 수 있어요.'
  } else if(topic==='첫 패스'){
    line=ahead?'한 골 앞선 팀이 공을 가져왔어요. 첫 패스를 짧게 이어 주며 숨을 돌릴까요?':
      '한 골 뒤진 팀이 공을 잡았어요. 상대가 돌아오기 전에 첫 패스를 앞으로 줄까요?'
    detail=ahead?'첫 패스만 지켜도 수비하던 동료들이 다시 자리를 잡을 시간이 생겨요.':
      '빨리 나가려면 공을 잡자마자 앞에서 뛰어 주는 동료가 필요해요. 먼저 출발한 선수가 있는지 보세요.'
  } else if(topic==='공 회수' && tone==='good'){
    line=ahead?'한 골 앞섰는데 수비 둘이 달려드네요. 뒤가 비기 전에 바로 되찾을까요?':
      '한 골 뒤졌는데 둘이 바로 좁혀 가네요. 여기서 공을 되찾을까요?'
    detail=ahead?'둘이 나간 만큼 뒤를 누가 채우는지가 중요해요. 첫 압박을 벗어나면 상대가 속도를 낼 수 있죠.':
      '빨리 되찾으면 상대가 다시 수비를 갖추기 전에 공격할 수 있어요. 대신 첫 압박이 풀리면 뒤가 위험해요.'
  } else return
  c.facts.push('중계에서 확인한 점수 '+graphic.score.join(' : ')+' · '+c.clock)
  c.stakes={margin,label:ahead?'한 골 앞선 상황':'한 골 뒤진 상황',tone,line,detail}
}

// Freeze the evidence at the time of the attempt. A later scoreboard may
// confirm a goal, but can never validate an earlier pass or identify a track.
function buildUp(m, card, shot, rows) {
  if (
    !card?.shot ||
    card.team !== shot.side ||
    card.scene !== shot.scene ||
    card.eventIds.at(-1) !== shot.id ||
    card.start < m.samples[0].t ||
    card.known > m.t
  )
    return
  if (card.wall)
    return {
      step: '수비벽 앞 세트피스',
      line: '수비벽 앞에서 멈춘 공을 노렸어요.',
      good: '공이 멈춰 있어 수비벽과 골키퍼 사이를 겨냥할 시간이 있었어요.',
      caution: '벽을 넘겨도 공이 빨리 떨어져야 골문 안으로 들어가요.',
      opposition: '수비벽 옆으로 보이는 골문을 골키퍼가 맡아야 하는 상황이었어요.'
    }
  const flows = card.flows
  if (!flows.length || flows.at(-1).to !== shot.track || flows.at(-1).end > shot.t) return
  for (const flow of flows) {
    const event = rows.find((e) => e.id === flow.id)
    if (
      !event ||
      event.correctedBall ||
      event.transferIssue ||
      event.hidden ||
      event.skipped ||
      known(event) > shot.t ||
      flow.team !== shot.side ||
      flow.scene !== shot.scene
    )
      return
    if (flow.pass && !routeInsight(m, flow, null, false)?.supported) return
  }
  const turn = !flows[0].pass
  const passes = flows.filter((f) => f.pass)
  if (card.kind === 'oneTwo' && passes.length === 2)
    return {
      step: '원투패스',
      line: '원투패스로 공을 돌려받았어요.',
      good: '패스한 뒤 자리를 바꿔 수비가 공과 뛰는 선수를 함께 따라가야 했어요.',
      caution: '되돌려 주는 길을 먼저 막았다면 마지막 연결이 어려웠겠어요.',
      opposition: '원투패스 때 공을 주고 다시 뛰는 선수까지 따라가야 했어요.'
    }
  if (turn && shot.t - flows[0].end <= 5)
    return {
      step: '탈취 직후 전환',
      line: passes.length ? '공을 되찾자마자 동료에게 연결했어요.' : '공을 되찾은 뒤 바로 골문을 노렸어요.',
      good: '상대가 수비 대형을 갖추기 전에 마무리할 수 있는 타이밍이었어요.',
      caution: '빠르게 나간 만큼 공을 잃으면 뒤에 남은 동료의 부담이 커져요.',
      opposition: '공을 잃은 직후 첫 전진을 늦춰야 수비가 돌아올 시간을 벌 수 있었어요.'
    }
  if (!passes.length) return
  if (card.kind === 'switch')
    return {
      step: '반대편 전환',
      line: '한쪽에서 반대편으로 길게 공을 돌렸어요.',
      good: '받는 쪽에서 슈팅을 준비하는 동안 수비는 다시 건너가야 했어요.',
      caution: '긴 패스가 뜨거나 느려지면 수비도 돌아올 시간이 생겨요.',
      opposition: '반대편으로 넘어간 공에 맞춰 수비도 함께 옮겨 가야 했어요.'
    }
  const last = passes.at(-1)
  const inside =
    Math.abs(last.a[1] - 34) > 14 && Math.abs(last.b[1] - 34) < 9 && Math.min(last.b[0], 105 - last.b[0]) < 24
  return {
    step: inside ? '측면에서 중앙으로' : passes.length > 1 ? '연속 패스' : '패스 연결',
    line: inside
      ? '측면에서 골문 정면 쪽으로 공을 보냈어요.'
      : passes.length > 1
        ? `패스 ${passes.length}번으로 슈팅 직전까지 이어 갔어요.`
        : '동료의 패스가 슈팅 직전까지 연결됐어요.',
    good: inside
      ? '측면을 보던 수비가 중앙으로 방향을 바꿔야 하는 전개예요.'
      : '마지막 패스를 받은 쪽에서 다시 패스하지 않고 골문을 노릴 수 있었어요.',
    caution: '받는 순간 상대가 붙으면 슈팅할 공간부터 줄어들어요.',
    opposition: '마지막 패스를 받는 쪽에 미리 붙어 슈팅 각도를 줄이는 게 중요했어요.'
  }
}

function stationaryApproach(rows, p, x, shot) {
  const still = rows.filter((q) => q.t <= shot.t - 0.2 && q.t >= shot.t - 1.35)
  if (
    still.length < 4 ||
    still.at(-1).t - still[0].t < 0.65 ||
    shot.t - still.at(-1).t > 0.46 ||
    !continuous(still, p) ||
    away(p, x) > 18 ||
    Math.abs(offset(p)) > 8
  )
    return
  const spot = still[0].frame.b.slice(4, 6)
  if (
    spot.length < 2 ||
    still.some((q) => {
      const b = q.frame.b
      return (
        q.frame.ballReviewed ||
        q.frame.kitDoubts?.includes(p.id) ||
        b.length < 6 ||
        b[2] < 0.28 ||
        ['flow', 'air', 'manual'].includes(b[3]) ||
        dist(b.slice(4, 6), spot) > 0.65
      )
    })
  )
    return
  if (
    dist(still[0].people.get(p.id).xy, spot) < 3.5 ||
    dist(p.xy, spot) > 1.5 ||
    !still.some((q) => q.owner?.id === p.id)
  )
    return
  return {
    step: '멈춘 공에 접근',
    start: still[0].t,
    line: '골문 정면에 멈춰 있던 공으로 한 선수가 달려왔어요.',
    good: '정면에서 공을 찰 수 있어 골문 양쪽을 모두 노릴 수 있었어요.',
    caution: '골키퍼가 디딤발을 보고 방향을 먼저 읽을 수도 있었어요.',
    opposition: '정면에서 공을 차는 상황이라 골키퍼가 한쪽으로 먼저 움직이기 어려웠어요.'
  }
}

function approach(m, shot) {
  const rows = m.samples.filter((q) => q.t <= shot.t && shot.t - q.t <= 1.35)
  const last = rows.at(-1),
    player = last?.people.get(shot.track)
  if (!player || player.side !== shot.side || player.keeper || rows.length < 4) return
  const x = goalLine(player)
  if (away(player, x) > 23 || Math.abs(offset(player)) > 17) return
  const watched = rows.filter((q) => last.t - q.t <= 0.9)
  if (
    last.t - watched[0].t < 0.54 ||
    !continuous(watched, player) ||
    watched.some((q) => q.frame.kitDoubts?.includes(player.id) || q.frame.ballReviewed)
  )
    return
  const near = watched.filter(
    (q) =>
      q.owner?.id === player.id &&
      q.frame.b.length >= 6 &&
      q.frame.b[2] >= 0.18 &&
      !['flow', 'manual', 'air'].includes(q.frame.b[3]) &&
      dist(q.frame.b.slice(4, 6), q.owner.xy) <= 2.8
  )
  const still = stationaryApproach(rows, player, x, shot)
  if (still) return still
  if (near.length < 2 || last.t - near.at(-1).t > 0.24) return
  const start = watched[0],
    before = start.people.get(player.id)
  if (away(before, x) - away(player, x) < 2.4 || Math.abs(offset(player)) > 7) return
  const path = watched.map((q) => away(q.people.get(player.id), x))
  if (path.some((n, i) => i && n - path[i - 1] > 1.1)) return
  return {
    step: '중앙 진입',
    start: start.t,
    line: '공 근처 선수가 골문 정면으로 파고들었어요.',
    good: '중앙에서 골문 양쪽을 노려 볼 수 있는 자리까지 들어왔어요.',
    caution: '발밑에 공을 오래 두면 뒤따르는 수비가 각도를 좁힐 수 있어요.',
    opposition: '골문 정면으로 들어오는 길을 먼저 좁히는 게 중요했어요.'
  }
}

// A ball can be observed without knowing who struck it. Keep a neutral
// description of the path only if repeated measurements agree on direction.
function flight(m, shot) {
  const samples = m.samples.filter((q) => q.t >= shot.t - 0.001 && q.t - shot.t <= 1.25)
  const fixed = ['coordinates', 'tripod'].includes(m.r.projection?.method)
  if (!fixed && samples.some((q) => !q.frame.calibrated && !q.frame.fieldLines)) return
  const points = samples.flatMap((q) => {
    const b = q.frame.b
    if (q.frame.ballReviewed || b.length < 6 || b[2] < 0.18 || ['flow', 'air', 'manual'].includes(b[3])) return []
    if (b[4] < 0 || b[4] > 105 || b[5] < 0 || b[5] > 68) return []
    return [{ t: q.t, xy: b.slice(4, 6) }]
  })
  if (points.length < 4 || points[0].t - shot.t > 0.51) return
  const first = points[0],
    last = points.at(-1),
    x = goalLine(last)
  if (
    away(first, x) - away(last, x) < 6 ||
    away(last, x) > 10 ||
    Math.abs(offset(last)) > 6 ||
    points.some(
      (p, i) =>
        i &&
        (p.t - points[i - 1].t > 0.51 ||
          away(p, x) > away(points[i - 1], x) + 0.6 ||
          dist(p.xy, points[i - 1].xy) > 2 + 40 * (p.t - points[i - 1].t))
    )
  )
    return
  return { step: '골문 방향으로 향한 공', line: '골문 정면 쪽으로 공이 빠르게 향했어요.', neutral: true }
}

// Work in units of the goal frame. A pan translates both the posts and
// the ball. Their relative position should not turn that pan into a shot.
// Even a ball inside the rectangle says nothing about crossing the line.
export function imageAttempt(record, ed, shot) {
  if (
    !shot ||
    shot.type !== 'shot' ||
    shot.source !== 'motion' ||
    shot.hidden ||
    shot.skipped ||
    shot.correctedBall ||
    shot.transferIssue ||
    known(shot) - shot.t > 1.55 ||
    [...ed.skip, ...(record.settings.skip || [])].some(([a, b]) => a <= known(shot) && b > shot.t)
  )
    return
  const start = frameIndex(record.frames, shot.t),
    end = frameIndex(record.frames, known(shot))
  if (start < 0 || end - start < 2) return
  const clipped = [],
    across = []
  for (let i = start; i <= end; i++) {
    const f = record.frames[i],
      b = f.b
    if (
      f.state !== 'play' ||
      f.scene !== shot.scene ||
      f.period !== record.frames[start].period ||
      (i > start && f.t - record.frames[i - 1].t > 1.55 / record.fps) ||
      ed.balls?.[f.t] ||
      f.ballReviewed
    )
      return
    if (!b?.length || !['expert', 'zoom', 'joint', 'air'].includes(b[3]) || !(b[2] >= 0.1)) continue
    const raw = { t: f.t, score: b[2], air: b[3] === 'air' }
    if (f.posts) {
      const [l, y, r, v, h, side] = f.posts
      if (!(r - l >= 12 && h >= 8) || ![0, 105].includes(side)) return
      const u = (b[0] - l) / (r - l),
        height = (y + u * (v - y) - b[1]) / h
      across.push({ ...raw, u, height, side })
    } else if (f.corner) {
      const [post, top, base, side] = f.corner,
        h = base - top
      if (!(h >= 12) || ![0, 105].includes(side)) return
      clipped.push({ ...raw, u: ((b[0] - post) / h) * (side === 0 ? 1 : -1), height: (base - b[1]) / h, side })
    }
  }
  // Recheck the same three camera views as the live detector. Never join
  // coordinates measured in post heights with those in goal widths.
  const points = across.length >= 3 ? across : clipped
  if (
    points.length < 3 ||
    points.some((p) => !Number.isFinite(p.u) || !Number.isFinite(p.height) || p.side !== points[0].side)
  )
    return
  const first = points[0],
    last = points.at(-1)
  const span = last.t - first.t
  if (first.t - shot.t > 0.22 || known(shot) - last.t > 0.21 || span < 0.1999) return
  const seen = points.filter((p) => !p.air && p.score >= 0.2).length
  const steps = points
    .slice(1)
    .map((p, i) => ({ dt: p.t - points[i].t, du: p.u - points[i].u, dy: p.height - points[i].height }))
  const result = (step, line, good, caution, opposition) => {
    const ref = points === clipped ? '기둥 하나와 공을' : '골대와 공을'
    return {
      steps: [step, shot.reviewed ? '확인한 슈팅' : '슈팅 후보'],
      from: first.t,
      neutral: true,
      screen: true,
      scene: shot.scene,
      period: record.frames[start].period,
      line,
      good,
      caution,
      opposition,
      measure: `${span.toFixed(1)}초 동안 ${ref} 함께 본 ${points.length}장 기준이에요. 골라인을 넘었는지는 이 움직임만으로 알 수 없어요.`
    }
  }
  const travel = Math.abs(first.u - last.u),
    speed = travel / span
  const rise = last.height - first.height
  if (points === clipped) {
    if (
      points.length < 4 ||
      seen < 3 ||
      first.air ||
      span > 0.76 ||
      first.u <= 1.05 ||
      !(last.u > -2.4 && last.u < 0.04 && last.height > -0.24 && last.height < 1.05) ||
      !(travel > 1.75 && speed > 2.5 && speed < 13 && rise > -0.4 && rise < 2.6) ||
      steps.some((s) => s.dt > 0.28 || s.du > 0.12 || s.du < -1.85)
    )
      return
    const where = last.height < 0.3 ? '아래쪽' : last.height > 0.7 ? '위쪽' : '쪽'
    return result(
      '골대 기둥 쪽으로 향한 공',
      '보이는 골대 기둥 ' + where + '으로 공이 빠르게 향했어요.',
      '공을 빠르게 보내면 골키퍼가 반응할 시간이 짧아져요.',
      '골키퍼가 쳐내면 튀어 나오는 공을 잡을 동료가 필요해요.',
      '골키퍼가 막은 뒤에 다시 슈팅할 공간도 닫아 줘야 해요.'
    )
  }
  // A high ball has no reliable ground coordinates. Require the lift to
  // start with ordinary detections before accepting airborne observations.
  const direction = Math.sign(last.u - first.u)
  if (
    points.length >= 4 &&
    seen >= 2 &&
    !first.air &&
    points.filter((p) => !p.air).length >= 3 &&
    span <= 0.72 &&
    (first.u < -0.27 || first.u > 1.27) &&
    last.u > 0.06 &&
    last.u < 0.94 &&
    last.height > 0.15 &&
    last.height < 1.05 &&
    travel > 0.62 &&
    rise > 0.65 &&
    rise < 2.8 &&
    Math.hypot(travel, 0.4 * rise) / span > 1.3 &&
    Math.hypot(travel, 0.4 * rise) / span < 8 &&
    steps.every(
      (s) => s.dt <= 0.26 && s.du * direction >= -0.03 && s.du * direction <= 0.12 + 4.2 * s.dt && s.dy >= -0.06
    )
  )
    return result(
      '골문 쪽으로 떠오른 공',
      '골대 바깥쪽에 보이던 공이 떠오르며 골문 쪽으로 향했어요.',
      '공을 띄우면 수비가 발로 막을 수 있는 범위를 벗어날 수 있어요.',
      '높게 뜬 만큼 골키퍼가 먼저 나와 잡을 수도 있어요.',
      '수비는 골키퍼가 나오는 동안 반대쪽에 뛰어드는 선수가 있는지 봐야 해요.'
    )
  if (
    points.some((p) => p.air) ||
    points.length < (Number.isInteger(shot.track) ? 3 : 4) ||
    points.filter((p) => p.score >= 0.23).length < 2 ||
    Math.abs(first.u - 0.5) < 1.1 ||
    Math.abs(last.u - 0.5) > 0.6 ||
    last.height < -0.24 ||
    last.height > 1.25 ||
    speed < 1.25 ||
    speed > 9 ||
    steps.some(
      (s, i) =>
        s.dt > 0.55 ||
        Math.abs(s.du) > 0.55 + 6.5 * s.dt ||
        Math.abs(points[i + 1].u - 0.5) > Math.abs(points[i].u - 0.5) + 0.16
    )
  )
    return
  const where = last.height < 0.25 ? '아래쪽' : last.height > 0.74 ? '위쪽' : '가운데 높이'
  const directionWord = where.endsWith('쪽') ? '으로' : '로'
  return result('골문 ' + where, `골대 바깥쪽에 보이던 공이 골문 ${where}${directionWord} 빠르게 향했어요.`)
}

export function shotPlay(record, ed, shot, rows, card, boardAt) {
  if (
    !shot ||
    shot.correctedBall ||
    shot.transferIssue ||
    shot.hidden ||
    shot.skipped ||
    !['H', 'A', '?'].includes(shot.side)
  )
    return
  const m = observedMoment(record, ed, known(shot), shot.side, [])
  if (m.reason === '경기장 기준점 부족') return imageAttempt(record, ed, shot)
  if (
    m.reason ||
    m.last.frame.scene !== shot.scene ||
    m.samples[0].t > shot.t ||
    m.samples.some((q) => q.t >= shot.t && q.frame.ballReviewed)
  )
    return
  const assigned = Number.isInteger(shot.track) && shot.side !== '?'
  const replay = assigned && goalmouth(record, shot, m.samples, boardAt)
  const setup = assigned && buildUp(m, card, shot, rows)
  const finish = replay || (assigned && approach(m, shot)) || (!setup && flight(m, shot))
  if (!finish && !setup) return imageAttempt(record, ed, shot)
  const parts = [setup, finish].filter(Boolean)
  const steps = parts.map((p) => p.step)
  steps.push(shot.reviewed ? '확인한 슈팅' : '슈팅 후보')
  return {
    steps,
    replay,
    scene: shot.scene,
    period: m.last.frame.period,
    from: Math.min(setup ? card.start : shot.t, finish?.start ?? shot.t),
    neutral: !!finish?.neutral,
    line: parts.map((p) => p.line).join(' '),
    good: setup?.good || finish?.good,
    caution: finish?.caution || setup?.caution,
    opposition: setup?.opposition || finish?.opposition
  }
}

export function goalPlay(record, ed, trace, rows, boardAt) {
  const { goal, shot } = trace
  if (
    !shot ||
    (shot.side !== goal.side && shot.side !== '?') ||
    rows.some((e) => e.t > shot.t && e.t < goal.t && ['pass', 'turnover', 'save', 'miss', 'block', 'disallowed', 'offside', 'shot', 'goal'].includes(e.type))
  )
    return
  const first = frameIndex(record.frames, shot.t),
    end = frameIndex(record.frames, known(goal))
  if (
    first < 0 ||
    end < first ||
    [...ed.skip, ...(record.settings.skip || [])].some(([a, b]) => a <= known(goal) && b > shot.t)
  )
    return
  for (let i = first; i <= end; i++) {
    const f = record.frames[i]
    if (
      f.scene !== shot.scene ||
      (f.state === 'play' && f.period !== record.frames[first].period) ||
      (i > first && f.t - record.frames[i - 1].t > 1.55 / record.fps) ||
      !['play', 'close'].includes(f.state)
    )
      return
  }
  const card = tacticSequences(record, ed, known(shot), { since: shot.t - 8 }).find(
    (c) => c.shot && c.eventIds.at(-1) === shot.id
  )
  return shotPlay(record, ed, shot, rows, card, boardAt)
}
