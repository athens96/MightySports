// Some questions concern the players, even when the ball leaves the shot.
// Follow only a group that this viewer has actually heard about. Do not ask
// the analyser for any later positions until that broadcast tick arrives.
import { frameGap, samePlayer } from './watch-map.mjs'

const speed=12
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])
const metres=x=>x.toFixed(1)+'m'
const pin=(id,title)=>({id,title,kind:'movement'})
const eligible=c=>c.board && !c.board.screen && !c.approximate && !c.obscured &&
  c.board.size[0]===105 && c.board.size[1]===68 && c.board.time<=c.t && c.t-c.board.time<=.25

export function flankPicture(c) {
  const p=c.flank
  return {...c, board:p.board, t:p.known, mapLabel:'받을 때 가장 가까이 보인 수비',
    phase:p.name+'에서 받을 때 · 수비 '+metres(p.gap)}
}

// This is a comparison of two receipts. Neither a cross-field pass nor
// uninterrupted possession can be inferred from two teams' positions.
export function followFlank(first) {
  const a=first.flank
  if(!a?.board.measured || a.known>first.t || first.approximate || !Number.isFinite(a.gap))return
  return current=>{
    const p=current.flank
    if(!p?.board.measured || current.approximate || current.wait || current.obscured ||
        current.priority>=3 || first.side!==current.side || a.dir!==p.dir || a.name===p.name ||
        !(p.since<=a.board.time && p.contact>=first.t && p.known<=current.t) ||
        !(p.contact<p.board.time && p.board.time<=p.known && Math.abs(a.y-p.y)>=25) ||
        !Number.isFinite(p.gap))return
    const change=p.gap-a.gap
    const tone=p.gap<=2.5?'caution':p.gap>=4 && change>=1.5?'good':'next'
    const line='반대편 '+p.name+'에서 받았어요. '+(tone==='good'?
      `수비와 ${metres(p.gap)}나 떨어져 있네요. 아까 ${a.name}보다 여유롭죠!`:
      tone==='caution'?`수비가 ${metres(p.gap)}까지 붙어 있네요. 바로 내줄 곳이 필요해요.`:
      change<=-1.5?`수비와 ${metres(p.gap)} 간격이에요. 아까 ${a.name}이 더 여유로웠네요.`:
      `받을 때 가장 가까이 보인 수비와 ${metres(p.gap)} 간격이 있었어요.`)
    const {sport,sides,side,scene,period,direction,source,state,revision}=current
    const evidence=flankPicture({sport,sides,side,scene,period,direction,source,state,revision,flank:p,
      key:'flanks/'+a.id+'/'+p.id, priority:2, at:p.known, start:a.board.time, passIds:[a.id,p.id],
      guide:'공격 방향 기준으로 양쪽에서 공을 받은 순간만 비교해요. 두 장면 사이에 공이 어떻게 건너갔는지는 단정할 수 없어요.'})
    return {at:p.known,tone,line,result:true,evidence,
      fact:`받을 때 가장 가까이 보인 수비 · ${a.name} ${metres(a.gap)} → ${p.name} ${metres(p.gap)}`}
  }
}

// Video registration can recover two ball locations even when no pass
// event survives. Never connect those dots or assign the second to a player.
export function followOutlet(first,watch) {
  const start=first.board, sender=start?.owner
  const target=start?.pins?.find(p=>p.kind==='option')?.id
  const adjusted=['tripod','calibrated'].includes(start?.registration)
  if(first.sport!=='soccer' || first.delayed || first.reply || first.priority!==1 ||
      (!first.approximate && !adjusted) || !start?.measured || !start.ball || !(start.fieldSince<=start.time) ||
      start.screen || start.size?.[0]!==105 || start.size[1]!==68 || start.option?.length!==2 ||
      sender==null || target==null || sender===target || watch?.key!=='lane/'+sender+'/'+target ||
      first.supportMove && first.supportMove.to!==target)return
  const y=start.ball[1]
  let previous=first,seen=[],snapshot
  return (current,allow)=>{
    if(!previous || current.t<=first.t)return
    const b=current.board
    // In automatic mode the displayed side can switch to the opponent's
    // off-ball shape when the ball has no owner. Only an owner is evidence.
    const owner=b?.owner==null?null:b.players.find(p=>p.id===b.owner)
    if(current.obscured || (b?.owner!=null && owner?.side!==first.side) ||
       current.period!==first.period || current.priority>=2 || current.approximate!==first.approximate ||
       !b || b.registration!==start.registration || !(b.fieldSince<=start.time) || b.time>current.t || current.t-b.time>.3 ||
       current.scene!==first.scene || current.t-first.t>5.4){
      previous=null
      return
    }
    if(b.time===previous.board.time)return
    const dt=frameGap(previous,current)
    if(!dt){previous=null;return}
    previous=current
    const elapsed=b.time-start.time
    if(!snapshot && elapsed<=2.7) {
      const delta=b.measured && b.ball && distance(start.ball,b.ball)
      if(elapsed<.35 || !(delta>=6 && delta<=elapsed*32+1.5)){
        seen=[]
        return
      }
      const spread=Math.abs(b.ball[1]-34)-Math.abs(y-34)
      const kind=spread<=-6?'inside':spread>=6?'outside':
        Math.abs(b.ball[1]-y)<=2.5 && Math.abs(y-34)>16 && delta>=9?'along':null
      if(!kind){seen=[];return}
      if(seen.length && (seen.at(-1).kind!==kind || distance(seen.at(-1).ball,b.ball)>dt*24+1))seen=[]
      seen.push({kind,ball:b.ball,time:b.time})
      if(elapsed>=.65 && seen.length>=3 && b.time-seen[0].time>=.18) {
        snapshot=locationSnapshot(first,current,kind,seen)
      }
    }
    if(snapshot && allow && current.t-snapshot.at<=4 &&
        (current.wait && current.soft || current.priority<2))return snapshot
  }
}

function locationSnapshot(first,current,kind,seen){
  const {scene,period,sides,side,sport}=first
  const {size,time:at,ball,players,aspect,segment}=current.board
  const away=kind==='outside',along=kind==='along'
  const option=first.supportMove?.kind
  const spot=first.board.option[1]
  const before=distance(first.board.ball,spot)
  const nearer=seen.every(p=>before-distance(p.ball,spot)>=6 && distance(p.ball,spot)<=5)
  const farther=seen.every(p=>distance(p.ball,spot)-before>=6)
  const relative=nearer?'closer':farther?'farther':'unclear'
  const where=along?'같은 측면':away?'더 바깥쪽':'더 안쪽'
  const contrary=option==='outside' && kind==='inside' || option==='inside' && away
  const lead=contrary ? (away?'안쪽을 짚었는데':'바깥쪽을 봤는데')+', ' :
    option==='parallel' && !along?'선을 따라갈 줄 알았는데, ':
    along && option==='inside'?'안쪽을 봤는데, ':'잠시 뒤 '
  const line=nearer?`공은 ${where}에 보였어요. 아까 짚은 자리에 가까워졌네요.`:
    farther?`공은 ${where}에 보였어요. 처음 짚은 자리에선 더 멀어졌죠.`:
    lead+'공은 '+where+'에서 보였어요.'
  const start=first.board.time
  return {
    at,line,tone:'next',topic:'제안 뒤 공 위치',result:true,
    evidence:{
      sport,t:at,at,start,scene,period,sides,side,priority:2,approximate:true,delayed:true,gapped:true,
      key:'ball-zone/'+start,phase:'제안 뒤 공 위치',source:'영상 추정',state:'경로 미확인',
      mapLabel:'다시 확인한 공 · 중간 경로 제외',
      board:{time:at,size,period,segment,ball,players,aspect,pins:[],passes:[],trail:[],measured:true},
      ballCompare:{start,kind,relative,times:seen.map(q=>q.time)},
      facts:[
        (first.board.registration?'경기장 보정 위치를':'경기장 선을')+' 기준으로 제안 당시와 '+(at-start).toFixed(1)+'초 뒤 공의 위치를 비교했어요.',
        '해당 위치에서 공을 '+seen.length+'번 연속 확인했어요. 화면 각도에 따른 오차가 있을 수 있어요.',
        ...(relative==='unclear'?[]:['제안 시점의 동료 위치를 기준으로 비교했어요. 이후 그 선수의 이동은 반영하지 않아요.']),
        '두 시점 사이의 경로나 패스 성공 여부, 누가 받았는지는 알 수 없어요.'
      ]
    }
  }
}

// Compare the actual release with the picture shown to this viewer, never
// with an earlier start of possession. The original option may be a single
// teammate, or a two-pass route where the ball went straight to the last one.
export function directOption(question,response) {
  const d=response?.delivery, b=question.before?.board
  if(d?.step!==1 || d.side!==question.side || !b || b.owner!==d.owner ||
      b.time>d.contact || b.time>question.at)return response
  const direct=question.directTo!=null && d.to===question.directTo && b.option?.length===3
  const lane=b.option?.length===2 && question.key?.startsWith('lane/') &&
    question.key===response.key
  const basketball=question.before?.sport==='basketball' && b.option?.length===2 &&
    question.replySide===d.side && question.recipient!=null && (question.recipient===d.to)===d.matched
  if(!direct && !lane && !basketball)return response
  const result={...response,delivery:{...d}}
  if(basketball && !d.matched && response.choices) {
    const proposed=response.choices.find(q=>q.id===question.recipient)
    const taken=response.choices.find(q=>q.id===d.to)
    if(Number.isFinite(proposed?.pressure) && Number.isFinite(taken?.pressure)) {
      const x=proposed.pressure, y=taken.pressure
      result.fact=`패스 출발 때 가장 가까운 수비와의 간격 · 제안한 동료 ${metres(x)} · 실제 받은 동료 ${metres(y)}`
      result.delivery.proposedGap=x
      result.delivery.chosenGap=y
      if(x<=1.4 && y>=2.5 && d.nearest>=2.5 && y-x>=1.5) {
        result.line=`다른 쪽을 잘 봤어요. 아까 짚은 쪽엔 벌써 수비가 붙었는데, 받은 쪽은 수비와 ${metres(d.nearest)}나 떨어져 있었죠.`
        result.tone='good'
        result.result=false
      }else if(x>=2.5 && y<=1.3 && d.nearest<=1.4 && x-y>=1.5 && (proposed.lane??2)>1.25) {
        result.line=`${response.target} 갔네요. 받을 때 수비와 ${metres(d.nearest)}였죠. 줄 때 아까 짚은 쪽은 ${metres(x)}였어요.`
      }
    }
  }
  if(direct) {
    result.delivery.direct=true
    result.line='옆 동료를 거치지 않고 마지막에 짚은 선수에게 한 번에 줬어요!'
  }
  const before=question.beforeGap, now=d.nearest
  if (lane && b.measured && d.matched && !response.closing &&
      Number.isFinite(before) && Number.isFinite(now)) {
    result.delivery.beforeGap=before
    result.fact=`같은 패스 후보와 가장 가까이 보인 수비의 간격 · 제안 당시 ${metres(before)} → 연결 당시 ${metres(now)}`
    if (now<=2.5 && before-now>=1) {
      result.line=`연결은 됐는데 수비와 간격이 ${metres(before)}에서 ${metres(now)}로 줄었어요. 바로 내줄 곳이 필요하죠.`
    } else if (now>=4 && now-before>=2) {
      result.line=`아까 짚은 동료가 받았어요. 수비와 간격도 ${metres(before)}에서 ${metres(now)}로 커졌네요!`
    } else if (now>=4) {
      result.line=`짚었던 동료에게 잘 보냈죠. 공을 받을 때 가장 가까이 보인 수비와 ${metres(now)} 간격이 있었어요.`
    }
  }
  const rows=response.carryPath?.filter(r=>r.t>=b.time)
  if(rows?.length>=3 && rows[0].t===b.time && rows.at(-1).t===d.contact &&
      distance(rows[0].xy,b.option[0])<.01) {
    const moved=distance(rows[0].xy,rows.at(-1).xy)
    const dt=d.contact-b.time
    if(moved>=3 && dt>=.35 && moved<=dt*10.5) {
      result.delivery.carried=moved
      if(direct)result.line=`공을 몰고 약 ${metres(moved)} 움직이더니 마지막에 짚은 동료에게 한 번에 줬네요!`
      result.fact=(result.fact ? result.fact+' · ' : '')+`패스를 제안한 순간부터 공을 보낼 때까지 ${dt.toFixed(1)}초간 위치 변화 ${metres(moved)}`
      result.carry=rows.map(r=>r.xy)
    }
  }
  if(direct && d.nearest<=2.5)result.line+=' 다만 받는 쪽에 수비가 붙어 있어요.'
  return result
}

function compareEdges(group,paths) {
  const [a,b]=group.ids.map(id=>paths.get(id))
  if(!a || !b)return
  const width=group.kind==='width', axis=width?1:0
  const separation=i=>b.path.at(i)[axis]-a.path.at(i)[axis]
  const before=separation(0),after=separation(-1)
  if(Math.min(before,after)<4 || Math.abs(before-after)<4 ||
     Math.abs(before-separation(-2))<3.5)return
  const wider=after>before, reverse=group.sign!==Math.sign(after-before)
  const along=width?'좌우':'앞뒤'
  return {
    phase:along+' 간격 '+(wider?'확대':'축소'),
    evidence:{axis,before,after,teams:[[a.player.id],[b.player.id]]},
    line:`두 선수의 ${along} 간격이 약 ${Math.round(before)}m에서 ${Math.round(after)}m로 ${reverse?'다시':'더'} ${wider?'벌어졌네요':'좁아졌네요'}.`,
    fact:`같은 두 선수의 ${along} 간격 · ${metres(before)} → ${metres(after)}`,
    guide:'처음 표시한 두 사람을 끝까지 비교했어요. 화면 밖 선수까지 포함한 팀 전체 간격은 달라질 수 있어요.',
    pins:[pin(a.player.id,'처음 한쪽 끝'),pin(b.player.id,'처음 다른 쪽 끝')]
  }
}

function compareGroups(group,paths,team) {
  const {axis,sign}=group
  const step=(p,i=-1)=>sign*(p.path.at(i)[axis]-p.path[0][axis])
  const own=group.ids.map(id=>paths.get(id)).filter(Boolean)
  const other=[...paths.values()].filter(p=>p.player.side!==team)
  const axisName=axis?'좌우':'앞뒤'
  const enough=group=>Math.max(3,Math.ceil(group.length*.7))
  const keep=p=>step(p)>=2.5 && step(p,-2)>=2
  const moving=own.filter(keep)
  if(moving.length<enough(own) || other.length<3 || other.length>10)return
  const rivals=other.filter(keep)
  const still=other.filter(p=>p.path.every(xy=>Math.abs(xy[axis]-p.path[0][axis])<=1))
  const follow=rivals.length>=enough(other)
  if(!follow && still.length<enough(other))return
  const opposition=follow?rivals:still
  const mean=(rows,i)=>rows.reduce((s,p)=>s+p.path.at(i)[axis],0)/rows.length
  const offset=i=>mean(opposition,i)-mean(moving,i)
  const first=offset(0),now=offset(-1)
  // When the groups have crossed, a smaller absolute gap is ambiguous.
  if(first*now<=0 || Math.min(Math.abs(first),Math.abs(now))<1.5)return
  const before=Math.abs(first),after=Math.abs(now),change=after-before
  const gap=change<=-2.5?'좁아졌어요':change>=2.5?'벌어졌어요':Math.abs(change)<1.25?'거의 그대로예요':''
  if(!gap)return
  const count=opposition.length
  const line=follow ? `상대 ${count}명도 같은 쪽으로 갔어요. 두 무리의 ${axisName} 간격은 ${gap}.` :
    `상대 ${count}명은 ${axisName}로 거의 안 움직였어요. 두 무리의 간격은 ${gap}.`
  const represent=players=>players.slice().sort((a,b)=>Math.abs(step(b))-Math.abs(step(a)) || a.player.id-b.player.id)[0].player.id
  return {
    line,phase:follow?'두 팀 동반 이동':'상대 위치 유지',
    evidence:{axis,before,after,teams:[moving,opposition].map(rows=>rows.map(p=>p.player.id))},
    fact:`따라본 선수 ${moving.length}명과 상대 ${count}명의 중심 사이 ${axisName} 간격 · ${metres(before)} → ${metres(after)}`,
    guide:`기준선은 두 무리의 중심을 표시해요. 처음 본 방향으로 2.5m 이상 더 움직인 선수와 ${follow?'같은 방향으로 2.5m 이상 이동한':'그 방향에서 1m 이내로 위치를 유지한'} 상대를 비교했어요. 한 명씩 골라 이동 경로를 표시했어요.`,
    pins:[pin(represent(moving),'함께 움직인 선수'),pin(represent(opposition),follow?'같은 방향':'위치 유지')]
  }
}

function snapshot(first,current,paths,read) {
  const {t,scene,period,side,sport,sides}=first
  const measured=current.board.time
  const {phase,line,pins,guide,fact}=read
  const moves=pins.map(p=>paths.get(p.id).path.slice())
  const {axis,teams}=read.evidence
  const measure=i=>({axis,ends:teams.map(ids=>ids.reduce((s,id)=>s+paths.get(id).path.at(i)[axis],0)/ids.length)})
  const board={...current.board,option:null,passes:[],pins,moves,lines:[],measure:measure(-1)}
  const key='after/'+first.key
  return {
    key,topic:'대형의 변화',line,tone:'next',result:true,at:measured,before:measure(0),
    evidence:{
      t:measured,at:measured,scene,period,side,sport,sides,start:t,
      state:'선수 움직임',source:'위치 추정',key,priority:2,phase,guide,board,delayed:true,
      groupMeasure:{...read.evidence,kind:first.group.kind,from:first.board.time,until:measured},
      mapLabel:'초록 선 · 이동 경로　하늘색 · '+(axis?'좌우':'앞뒤')+' 간격',
      facts:[fact,'계속 화면에 잡힌 선수만 비교했어요. 공을 가진 팀은 이 움직임으로 판단하지 않아요.']
    }
  }
}

export function followGroup(first) {
  const {group}=first
  if(!group || first.sport!=='soccer' || !eligible(first))return
  const paths=new Map()
  for(const p of first.board.players) {
    if(!['H','A'].includes(p.side) || p.keeper || !samePlayer(first,p,'soccer'))continue
    paths.set(p.id,{player:p,path:[p.xy]})
  }
  let previous=first,answer
  return (current,allow)=>{
    if(!previous || current.t===first.t)return
    const elapsed=current.t-first.t
    if(!eligible(current) || current.sport!==first.sport || current.scene!==first.scene ||
       current.period!==first.period || current.priority>=2) {
      previous=null
      return
    }
    if(elapsed<=2.4 && current.board.time!==previous.board.time) {
      const dt=frameGap(previous,current)
      if(!dt){previous=null;return}
      previous=current
      for(const [id,{player,path}] of paths) {
        const p=samePlayer(current,player,'soccer')
        if(!p || p.keeper || distance(p.xy,path.at(-1))>speed*dt+.55 ||
           distance(p.xy,path[0])>speed*(current.board.time-first.board.time)+.7)paths.delete(id)
        else path.push(p.xy)
      }
      if(current.board.time-first.board.time>=1) {
        const reading=group.kind==='shift'?compareGroups(group,paths,first.side):compareEdges(group,paths)
        if(reading)answer=snapshot(first,current,paths,reading)
      }
    }
    if(answer && allow && current.wait && current.soft && current.t-answer.at<=3.4)return answer
  }
}

// A run often takes the ball out of view. Keep the original runner and
// guards separate from the pass detector. Neither proximity nor two players
// moving together proves a pass was completed.
export function followChannel(first) {
  const run=first.channel
  if(!run || first.sport!=='soccer' || !eligible(first))return
  const tracks=new Map()
  for(const id of [run.runner,...run.defenders]){
    const p=first.board.players.find(q=>q.id===id)
    if(!p || p.keeper || !samePlayer(first,p,'soccer') || (id===run.runner)!==(p.side===run.side))return
    tracks.set(id,{player:p,path:[p.xy]})
  }
  let previous=first,reply,nearStart,nearCount=0,another=false
  return (current,allow)=>{
    if(!previous || current.t<=first.t)return
    if(!eligible(current) || current.period!==first.period || current.scene!==first.scene ||
       current.sport!=='soccer' || current.t-first.t>4.5 ||
       (current.priority>=2 && current.key!==first.key)) {
      previous=null
      return
    }
    const b=current.board, t=b.time, elapsed=t-first.board.time
    if(t===previous.board.time)return
    const dt=frameGap(previous,current)
    if(!dt){previous=null;return}
    previous=current
    for(const [id,{player,path}] of tracks) {
      const p=samePlayer(current,player,'soccer')
      if(!p || p.keeper || distance(p.xy,path.at(-1))>speed*dt+.55 ||
         distance(p.xy,path[0])>speed*elapsed+.7)tracks.delete(id)
      else path.push(p.xy)
    }
    const runner=tracks.get(run.runner)
    if(!runner){previous=null;return}
    const now=runner.path.at(-1)
    const forward=p=>run.direction*(p.path.at(-1)[0]-p.path[0][0])
    if(b.owner!=null && ![run.owner,run.runner].includes(b.owner))another=true
    const near=!another && b.owner===run.runner && b.ball && b.measured===true &&
      distance(b.ball,now)<=1.5
    if(!near){nearStart=undefined;nearCount=0}
    else {nearStart??=t;nearCount++}
    if(elapsed>=.4 && nearCount>=3 && t-nearStart>=.18){
      reply=channelSnapshot(first,current,runner,null,nearStart)
    }else if(elapsed>=1 && elapsed<=2.6 && reply?.evidence.channelMeasure.kind!=='near' && forward(runner)>=3) {
      for(const id of run.defenders){
        const guard=tracks.get(id)
        if(!guard || forward(guard)<2.3)continue
        const gap=i=>distance(runner.path.at(i),guard.path.at(i))
        if(gap(-1)>3.6 || gap(-2)>3.8 || gap(0)-gap(-1)<.8 ||
           Math.abs(forward(runner)-forward(guard))>3.5)continue
        reply=channelSnapshot(first,current,runner,guard)
        break
      }
    }
    if(!reply || !allow || t-reply.at>2.65)return
    const {guard,kind}=reply.evidence.channelMeasure
    if(guard!=null && !tracks.has(guard))return
    if(kind==='near' || current.wait && current.soft || current.inconclusive || current.priority<2)return reply
  }
}

function channelSnapshot(first,current,runner,guard,nearStart){
  const {t,scene,period,sides,side,sport}=first
  const run=first.channel, at=current.board.time, defending=side!==run.side
  const latest=p=>p.path.at(-1)
  const advance=p=>(latest(p)[0]-p.path[0][0])*run.direction
  const movement=guard?[runner,guard]:[runner]
  const pins=[pin(run.runner,'침투')]
  if(guard)pins.push(pin(guard.player.id,'따라간 수비'))
  const board={...current.board,pins,option:null,passes:[],lines:[],moves:movement.map(p=>p.path.slice())}
  const key='after/'+first.key,kind=guard?'mark':'near'
  const channelMeasure={
    kind,from:first.board.time,until:at,runner:run.runner,guard:guard?.player.id,
    sign:run.direction,side:run.side,advance:advance(runner),
    guardAdvance:guard && advance(guard),nearStart
  }
  const gap=distance(latest(runner),guard?latest(guard):board.ball)
  const fact=guard?
    `${runner.player.label} 전진 ${metres(advance(runner))} · ${guard.player.label} 수비 방향 이동 ${metres(advance(guard))} · 둘 사이 ${metres(gap)}`:
    `${runner.player.label}와 공의 추정 간격 ${metres(gap)} · ${(at-nearStart).toFixed(1)}초 이상 연속 관측`
  const line=guard?
    defending?'수비 한 명이 같이 따라갔네요. 뛰어든 상대와 간격도 좁혔어요.':
      '두 명 중 한 명이 따라왔네요. 뛰어든 동료와 간격을 좁혔어요.':
    '아까 수비 사이로 뛰던 선수, 이번엔 발 앞에 공이 보이네요.'
  return {
    key,topic:'침투 뒤 움직임',line,tone:guard && defending?'good':'next',result:true,at,
    evidence:{
      t:at,at,scene,period,sides,side,sport,start:t,source:'위치 추정',state:'선수 움직임',
      key,priority:2,phase:guard?'침투와 수비의 대응':'침투 선수와 공',board,channelMeasure,delayed:true,
      facts:[fact,guard?'처음 두 수비 중 같은 선수가 골문 쪽으로 움직이며 간격을 좁혔어요.':
        '공이 도착하기까지의 경로와 패스 성공 여부는 보류했어요.']
    }
  }
}


export function pictureWindow(first,current,from) {
  const board=current.board,run=current.screenPositions
  if(!board?.screen || !run?.length || current.obscured ||
    current.scene!==first.scene || current.period!==first.period ||
    from<first.board.time || !run.some(r=>r.t===from) || run.at(-1).t!==board.time ||
    board.time>current.t || current.t-board.time>.31)return
  return run.filter(row=>row.t>=from)
}

// A ring belongs to the original trio only while all three remain
// visible and in order. Inspect images skipped between screen refreshes.
export function lanePictures(first,current,from) {
  const run=pictureWindow(first,current,from)
  if(!run)return
  const read=first.screenReading
  const triangle=read.kind==='angle', squeeze=read.kind==='squeeze'
  const [a,b,middle]=squeeze?[read.b,read.rival,read.a]:[read.a,read.b,triangle?read.mate:read.rival]
  const {vertical}=read
  if(squeeze && !current.board.ball)return
  for(const id of [a,b,middle]){
    const start=first.board.players.find(p=>p.id===id)
    const end=current.board.players.find(p=>p.id===id)
    if(!start || !end || start.unstable || end.unstable || start.side!==end.side || start.label!==end.label)return
  }
  const pictures=[]
  for(const row of run){
    const p=row.people.find(q=>q[0]===a),q=row.people.find(q=>q[0]===b),s=row.people.find(q=>q[0]===middle)
    if(!p || !q || !s || !(p[1]<s[1] && s[1]<q[1]))return
    const u=(s[1]-p[1])/(q[1]-p[1]), h=(p[3]+q[3])/2
    const offset=(s[2]-p[2]-(q[2]-p[2])*u)/s[3]
    if(squeeze) {
      if(row.near!==middle || [p,q].some(wing=>{
        const span=(wing[3]+s[3])/2
        return !(span>0 && Math.abs(wing[1]-s[1])<=2.7*span &&
          Math.abs(wing[2]-s[2])<=.48*span && wing[3]/s[3]>=.7 && wing[3]/s[3]<=1.42)
      }))return
      pictures.push({t:row.t,u,h})
      continue
    }
    if (triangle ? !(u>.15 && u<.85 && offset*vertical>.4 && offset*vertical<1.9) : Math.abs(offset)>.46) return
    if(!(h>0 && q[1]-p[1]>=2*h && q[1]-p[1]<=11*h) ||
       p[3]/q[3]<.65 || p[3]/q[3]>1.55 || Math.abs(p[2]-q[2])>h ||
       s[3]/h<.62 || s[3]/h>1.55 ||
       (pictures.length && (Math.abs(u-pictures.at(-1).u)>.16 || Math.abs(1-h/pictures[0].h)>.2)))return
    pictures.push({t:row.t,u,h})
  }
  return pictures
}

// Keep the same two identities in every captured picture, including
// those the browser didn't paint separately between two updates.
export function pairPictures(first,current,from) {
  const {a,b}=first.screenReading
  const run=pictureWindow(first,current,from)
  if(!run)return
  const frames=[]
  for(const row of run){
    const p=row.people.find(q=>q[0]===a),q=row.people.find(q=>q[0]===b)
    if(!p || !q)return
    const h=(p[3]+q[3])/2,width=p[1]-q[1],gap=Math.abs(width)/h
    if(!(h>0 && gap>=.38 && gap<=6) || Math.abs(p[2]-q[2])>.43*h ||
      p[3]/q[3]<.74 || p[3]/q[3]>1.35 ||
      (frames.length && (frames[0].width*width<=0 || Math.abs(gap-frames.at(-1).gap)>.85 ||
        Math.abs(1-h/frames[0].h)>.17)))return
    frames.push({t:row.t,gap,h,width})
  }
  return frames.length?frames:undefined
}

// The first large movement closes a prediction. Commentary needs two
// consecutive readings in the same direction before it says anything.
export function gapDirection(start,d) {
  const width=Math.abs(d.width)-Math.abs(start.width)
  if(d.gap-start.gap>=.83 && width>.65*start.h)return 1
  if(start.gap-d.gap>=.83 && width<-.65*start.h)return -1
  return 0
}

// Compare *screen* separation through every available picture. The height
// check discounts camera zoom. Losing a person ends the comparison for good.
function followSeparation(first) {
  const {a,b,kind}=first.screenReading
  const begin=first.board.time
  const shadow=kind==='shadow'
  const mates=mateGap(kind)
  const close=shadow || kind==='closing' || kind==='mateClosing'
  const find=(board,id)=>board.players.find(p=>p.id===id)
  const one=find(first.board,a),two=find(first.board,b)
  if(!one || !two || (one.side===two.side)!==mates || one.unstable || two.unstable)return
  const history=[]
  let through=begin,finished=false
  const stop=()=>{finished=true}
  return current=>{
    if(finished)return
    const board=current.board,run=pairPictures(first,current,through)
    if(!run || board.time-begin>2.4)return stop()
    const x=find(board,a),y=find(board,b)
    if(!x || !y || x.side!==one.side || y.side!==two.side || x.label!==one.label || y.label!==two.label)return stop()
    for(const row of run) {
      if(history.length && row.t===through)continue
      if(history.length && Math.abs(1-row.h/history[0].h)>.17)return stop()
      history.push(row)
      through=row.t
    }
    const dt=through-begin
    if(dt<.65 || history.length<5 || (current.priority??0)>=2)return
    const [start]=history,tail=history.slice(-2)
    const wider=tail.every(d=>gapDirection(start,d)===1)
    const closer=tail.every(d=>gapDirection(start,d)===-1)
    const near=history.every(d=>d.gap<=1.65)
    const apart=history.every(d=>d.gap>=1.95)
    let result,line,phase
    if(wider){
      result='spread'
      phase='두 선수 사이의 틈'
      line=shadow?'아까 그 두 선수, 화면에서 간격이 벌어졌어요. 저 틈으로 들어오는 선수가 있나 보세요.':
        close?'아까 붙었던 둘 사이가 다시 벌어졌어요. 그 틈으로 누가 들어갈지 보세요.':
        '둘 사이가 더 벌어졌네요. 옆 선수가 들어갈 자리가 커졌어요.'
    }else if(closer && tail.every(d=>d.gap<=1.6)){
      result='rejoined'
      phase='줄어든 간격'
      line=shadow?'조금 전보다 더 바짝 붙었어요. 둘을 떼어 놓으려면 방향을 바꿔 봐야겠어요.':
        '금세 다시 붙었네요. 아까 보이던 틈이 좁아졌어요.'
    }else if(dt>=1.25 && (close?near:apart)){
      result=close?'stayedNear':'stayedApart'
      phase=close?'나란히 선 두 선수':'남아 있는 틈'
      line=shadow?'화면에선 계속 나란히 있네요. 한 명이 방향을 바꿔 보면 어떨까요?':
        close?'둘은 잠시 더 붙어 있었어요. 이럴 땐 옆 동료가 나와 주면 좋죠.':
        '둘 사이에 틈이 잠시 더 남아 있었어요. 저기로 먼저 뛰어들면 어땠을까요?'
    }
    if(!result)return
    if(mates) {
      phase=({spread:'동료가 벌린 간격',rejoined:'다시 좁힌 간격',
        stayedNear:'가까이 선 동료',stayedApart:'동료가 지킨 폭'})[result]
      line=({spread:close?'둘이 다시 벌어졌죠. 가운데로 한 명 더 들어오면 어떨까요?':
          '같은 편 둘이 화면에서 한층 더 벌어졌어요. 그 사이를 누가 메워 줄까요?',
        rejoined:'금세 다시 좁혀졌네요. 한쪽이 먼저 돌아 나가면 각도가 달라질 거예요.',
        stayedNear:'계속 나란히 있네요. 상대 한 명이 둘 다 볼 수 있으니 한쪽은 움직여 줘야겠어요.',
        stayedApart:'잠깐이지만 화면에서 두 동료가 폭을 유지했어요. 가운데에 누가 들어올지 보세요.'})[result]
    }
    const key='gap/'+result+'/'+a+'/'+b+'/'+through
    return {key,at:through,topic:mates?'동료 사이의 간격':'두 선수의 간격',line,tone:'next',result:true,
      evidence:{
        key,sport:'soccer',t:through,at:through,start:begin,priority:2,side:first.side,sides:first.sides,
        scene:first.scene,period:first.period,phase,state:'두 장면 비교',delayed:true,
        source:'화면 관측',mapLabel:first.mapLabel,
        screenReading:{kind:result,a,b,since:begin},
        board:{...board,pins:first.board.pins,lines:[[x.xy,y.xy]]},
        guide:first.guide,
        facts:[`${one.label}와 ${two.label} · ${dt.toFixed(1)}초 동안 ${history.length}장 연속 관측`,
          '화면 속 선수 크기를 고려해 가로 간격만 비교했어요. 실제 거리나 전담 마크 여부는 판단하지 않았어요.']
      }}
  }
}

export const mateGap=kind=>kind==='mateClosing'||kind==='mateWidening'
export const separationReading=kind=>mateGap(kind) || ['closing','widening','shadow'].includes(kind)

// A few more pictures can show which colour is beside the ball now, even
// when the middle part of the play was hidden. Never join the two endpoints.
export function followPicture(first){
  const read=first.screenReading
  if(first.sport!=='soccer' || !first.board?.screen)return
  if(separationReading(read?.kind))return followSeparation(first)
  if(!['duel','squeeze','carry','lane','support','covered','closer','wider','bothSides'].includes(read?.kind))return
  const old=first.board.players.find(p=>p.id===read.a)
  if(!old || old.unstable || !first.board.ball)return
  return current=>{
    const board=current.board, foot=current.screenFoot
    if(!board?.screen || !board.ball || current.obscured || !foot || current.scene!==first.scene ||
       current.period!==first.period || foot.from>first.board.time || foot.since<=first.t ||
       board.time>current.t || current.t-board.time>.31 || board.time-first.t<.6 ||
       board.time-first.t>3.6 || foot.id===old.id || (current.priority??0)>=2)return
    const p=board.players.find(v=>v.id===foot.id)
    if(!p || p.unstable || p.side!==foot.side || p.label!==foot.label)return
    const same=old.side===p.side, ours=first.side===p.side
    const at=board.time
    const line=same
      ? ours?'다시 보니 같은 색 유니폼 발 앞에 공이 있네요. 옆에서 누가 받쳐 줄까요?':
        '또 상대 유니폼 발밑에 공이 보여요. 다음 길목을 막아 줘야겠어요.'
      : ours?'이번엔 우리 선수 발 앞에 공이 보여요. 가까이 받아 줄 동료가 있을까요?':
        '아까와 달리 상대 발 앞에 공이 보이네요. 누가 먼저 좁혀 줄까요?'
    const key='foot/'+first.key+'/'+foot.id+'/'+at
    return {
      key,topic:'다시 보인 공',line,tone:'next',result:true,at,
      evidence:{
        key,sport:first.sport,t:at,at,start:first.t,priority:2,side:first.side,sides:first.sides,
        scene:first.scene,period:first.period,phase:'다시 보인 공',state:'두 장면 비교',delayed:true,
        source:'화면 관측',mapLabel:first.mapLabel,
        screenReading:{kind:'foot',a:foot.id,since:foot.since,previous:old.id,previousSide:old.side,at:first.board.time},
        board:{...board,pins:[{id:p.id,title:'지금 공 옆'}],lines:[]},
        facts:[`${p.label} 발 가까이에 공이 ${foot.count}장 연속 보여요.`,
          '두 순간에 공 옆에 보이는 유니폼을 비교했어요. 중간에 누가 공을 건드렸는지는 알 수 없어요.']
      }
    }
  }
}
