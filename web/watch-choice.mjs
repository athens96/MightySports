import { gapDirection, pairPictures, pictureWindow, separationReading } from './watch-response.mjs'

// Keep the viewer's guess out of the detector and the commentary clock.
// No reader can see a selection or use it to influence an answer.
function offer(view) {
  const {cue:c,tone,shown}=view
  if(c.wait || c.delayed || c.passive || c.reply || c.obscured)return
  if(c.sport==='baseball') {
    const p=c.currentPitch
    if(!p?.type || !c.plate || p.after==='3-2' || p.known>shown || p.known!==c.at || !c.tracked?.includes(p.id))return
    return {kind:'pitch',label:'다음 구종',asked:shown,question:c[tone],key:c.key,
      sport:c.sport,scene:c.scene,plate:c.plate,period:c.period,pitch:p,side:c.side,
      options:[p.type,'다른 구종']}
  }
  if(!c.board || c.board.time>shown)return
  const b=c.board
  const w=[c.watchFor,c.reaction].find(p=>p?.tone===tone && (!p.line || c[tone]===p.line))
  const common={asked:shown,question:c[tone],key:w?.key,side:c.side,sport:c.sport,
    scene:c.scene,period:c.period,boardTime:b.time}
  const p=c.screenReading
  if(c.sport==='soccer' && b.screen && p) {
    if(separationReading(p.kind)) {
      const wide=p.kind==='widening'||p.kind==='mateWidening'
      return {...common,kind:'gap',label:'화면 간격',a:p.a,b:p.b,
        options:wide?['좁아짐','틈 유지']:['계속 가까이','벌어짐']}
    }
    const start=b.players.find(v=>v.id===p.a && !v.unstable)
    if(start && b.ball && ['duel','squeeze','carry','lane','support','covered','closer','wider','bothSides'].includes(p.kind))
      return {...common,kind:'shirt',label:'다음 공 옆 유니폼',a:p.a,kit:start.side,options:['같은 색','다른 색']}
    return
  }
  if(!w)return
  if(c.sport==='tennis' && w.topic==='다음 타구 코스' && b.contact) {
    return {...common,kind:'court',label:'다음 타점',options:['직선','대각선'],
      hitter:b.contact.to,sent:b.contact.received}
  }
  if(c.sport!=='soccer' && c.sport!=='basketball')return
  if(c.sport==='soccer' && w.key==='release/'+b.owner && b.owner!=null)
    return {...common,kind:'range',label:'패스 길이',owner:b.owner,options:['짧게','길게']}
  const back=c.sport==='soccer' && w.key?.startsWith('return/')
  if(!back && w.topic!=='패스 후보')return
  const target=b.pins?.find(v=>back?v.title==='보낸 선수':v.kind==='option')?.id
  const receiver=b.players.find(p=>p.id===target && !p.unstable && p.side===c.side)
  if(!receiver || b.owner==null || b.owner===target ||
     !b.players.some(p=>p.id===b.owner && p.side===c.side && !p.unstable))return
  const name=receiver.label
  const title=back?'돌려주기':name && name.length<=9?name:'짚은 선수'
  return {...common,kind:back?'return':'pass',label:'다음 패스',owner:b.owner,target,
    options:[title,'다른 동료']}
}

// During a continuous question the detector may switch from one cue
// to another, or briefly lose the ball. Recheck each intervening image
// instead of relying on the UI's refresh rate or the latest headline.
function openPicture(q,cue,first) {
  if(!cue.board?.screen || cue.obscured || cue.t-q.asked>2)return false
  const from=q.through??q.boardTime
  if(q.kind==='gap') {
    const pairs=pairPictures(first,cue,from)
    if(!pairs)return false
    q.initial??=pairs[0]
    if(pairs.some(p=>Math.abs(1-p.h/q.initial.h)>.17 || gapDirection(q.initial,p)))return false
    for(const id of [q.a,q.b]) {
      const old=first.board.players.find(p=>p.id===id)
      const now=cue.board.players.find(p=>p.id===id)
      if(!now || !old || now.unstable || old.unstable || old.side!==now.side || old.label!==now.label)return false
    }
  }else {
    const pictures=pictureWindow(first,cue,from)
    if(!pictures || pictures.some(p=>p.t>q.boardTime && p.near!=null && p.near!==q.a))return false
  }
  q.through=cue.board.time
  return true
}

function stillOpen(q,cue,frame) {
  if(q.kind==='pitch')return !cue.wait && cue.plate===q.plate &&
    cue.currentPitch?.id===q.pitch.id && cue.currentPitch.type===q.pitch.type
  const b=cue.board
  if(frame.asking!==q.asked || !b || cue.obscured)return false
  if(q.kind==='gap' || q.kind==='shirt')return openPicture(q,cue,frame.view.cue)
  if(cue.wait)return false
  if(q.kind!=='range' && ![cue.watchFor,cue.reaction].some(w=>w?.key===q.key))return false
  if(q.kind==='court')return b.contact?.to===q.hitter && b.contact?.received===q.sent
  return b.owner===q.owner && cue.side===q.side
}

const unclear={
  gap:'두 선수를 함께 더 볼 수 없었어요',
  shirt:'공과 유니폼을 다시 확인하지 못했어요',
  range:'패스의 출발과 도착을 잇지 못했어요',
  court:'다음 타점을 잇지 못했어요',
  pitch:'다음 구종을 잇지 못했어요'
}
function missing(q,c,visible) {
  if(!visible)return '해설을 보는 도중 화면을 닫았어요'
  if(c.wait&&!c.soft || c.scene!==q.scene || c.period!==q.period)return '중계 화면이 바뀌었어요'
  return unclear[q.kind] || '받은 선수를 확인하지 못했어요'
}
const unknown='전개 확인 보류'
function result(q,c) {
  const before=c.reply.before?.board
  if(!before || before.time!==q.boardTime || c.reply.line!==q.question)return {reason:unknown}
  if(q.kind==='gap' || q.kind==='shirt') {
    const p=c.screenReading
    if(!before.screen || !c.board?.screen || !p || c.at<=q.pickedAt)return {reason:unknown}
    if(q.kind==='shirt') {
      const player=c.board.players.find(v=>v.id===p.a && !v.unstable)
      if(!c.board.ball || !player || p.kind!=='foot' || p.previous!==q.a ||
          p.previousSide!==q.kit || p.since<=q.pickedAt)return {reason:unknown}
      return {actual:player.side===q.kit?0:1}
    }
    if(p.a!==q.a || p.b!==q.b || p.since!==q.boardTime)return {reason:unknown}
    if(p.kind==='stayedNear' || p.kind==='rejoined')return {actual:0}
    if(p.kind==='stayedApart' || p.kind==='spread')return {actual:1}
    return {reason:unknown}
  }
  if(q.kind==='court') {
    const next=c.board?.contact
    if(!next || next.from!==q.hitter || next.sent!==q.sent || next.received<=q.pickedAt ||
       next.received>c.at || next.side===before.contact?.side)return {reason:unknown}
    if(next.kind==='middle')return {reason:'코스 구분 보류'}
    if(next.kind==='line'||next.kind==='cross')return {actual:next.kind==='line'?0:1}
    return {reason:unknown}
  }
  if(q.kind==='range') {
    const p=c.reply.release
    if(!p && c.key?.startsWith('ball/'))return {reason:'이후 공 위치만 확인 · 패스 길이 미확인'}
    if(!p || p.owner!==q.owner || p.side!==q.side || !(q.pickedAt<=p.contact &&
       p.contact<p.received && p.received<=c.at+.0001 && p.length>0 && p.length<126))return {reason:unknown}
    if(p.length>p.short && p.length<p.long)return {reason:'중간 거리라 구분 보류'}
    return {actual:p.length<=p.short?0:1}
  }
  if(c.ballCompare)return {reason:'공만 다시 보여 받은 선수는 미확인'}
  const d=q.kind==='return' ? c.answers?.find(a=>a.delivery?.matched && a.delivery.owner===q.owner)?.delivery :
    c.reply.delivery
  if(d && d.contact<q.pickedAt)return {reason:'이미 출발한 패스예요'}
  if(!d || d.step!==1 || d.owner!==q.owner || d.side!==q.side || d.to==null || d.to===q.owner ||
      !(q.pickedAt<=d.contact && d.contact<d.received && d.received<=c.at+.0001) ||
      (q.kind==='pass' && d.matched!==(d.to===q.target)))return {reason:unknown}
  const name=c.board?.players.find(p=>p.id===d.to && p.side===d.side)?.label || d.receipt?.label
  return {actual:d.to===q.target?0:1,receiver:typeof name==='string' && name.length<=12?name:undefined}
}

// The target is the immediate next verified pitch in the same at-bat.
// A pitch tally is not enough. Its caption and count change must link
// back to the exact pitch that had already been displayed.
function nextPitch(q,c) {
  const seq=c.flow?.kind==='pitches' && c.flow.samples
  const prior=seq && seq.at(-2), next=seq && seq.at(-1)
  const same=(a,b)=>a && b &&
    ['id','known','at','before','after','batter','pitcher','tally','type'].every(k=>a[k]===b[k])
  if(!same(prior,q.pitch) || !same(next,c.currentPitch) || !next.type ||
     prior.id===next.id || next.tally!==prior.tally+1 || next.batter!==prior.batter ||
     next.pitcher!==prior.pitcher || next.before!==prior.after || c.plate!==q.plate ||
     !(q.pickedAt<next.at && next.at<=next.known && next.known<=c.at))return {reason:unclear.pitch}
  return {actual:next.type===prior.type?0:1,receiver:next.type}
}

// The same track may reappear after an interruption. A subsequent pass
// can be reviewed on its own but cannot resolve the viewer's prediction.
function separatePass(q,c) {
  if(q.sport!=='soccer' || !['pass','range','return'].includes(q.kind) ||
     c.wait || c.obscured || c.inconclusive || c.side!==q.side || c.delayed ||
     c.scene!==q.scene || c.period!==q.period || c.board?.screen || c.board?.time!==c.at ||
     !(q.pickedAt<c.at && c.at<=c.t && c.t-q.asked<=5.5))return
  const row=c.answers?.find(item=>item.key==='release/'+q.owner &&
    item.since>q.asked+.0001 && item.since<=item.start && item.start===item.release?.contact)
  const p=row?.release
  if(!p || p.owner!==q.owner || p.side!==q.side || !(q.pickedAt<=p.contact &&
     p.contact<p.received && p.received<=c.at && p.length>0 && p.length<126))return
  const {sport,t,at,scene,period,side,sides,board,direction,approximate}=c
  const distance='약 '+p.length.toFixed(1)+'m'
  return {shown:c.t,reason:'중간 점유 미확인 · 이후 패스 '+distance,cue:{
    sport,t,at,start:p.contact,scene,period,side,sides,direction,approximate,
    key:'separate/'+at,phase:'나중에 확인한 패스',state:'확인 보류',source:c.source,
    board:{...board,option:null,pins:board.pins?.filter(p=>p.kind!=='option')||[]},
    next:'뒤에 보인 패스만 따로 볼게요. 처음 예상한 순간과 이어졌는지는 알 수 없어요.',
    facts:['이후 패스 거리 · '+distance,'질문 뒤 점유 추적이 끊겨 내 예상과 비교하지 않았어요.']}}
}

export function nextChoice() {
  let round=null,active=null,seen,rows=[],time,separate
  function finish(shown,answer) {
    const item={...round,shown,...answer}
    if(item.reason && !item.evidence && separate) {
      item.reason=separate.reason
      item.separate=separate
    }
    separate=null
    if(item.actual!=null)item.agrees=item.actual===round.picked
    rows=[item,...rows.slice(0,11)]
    round=null
    return item
  }
  function update(cue,frame,visible=true) {
    const {view}=frame
    const {t}=cue
    time=t
    const fresh=view && (seen?.shown!==view.shown || seen?.identity!==view.identity)
    seen=view
    if(!visible || (cue.wait && !cue.soft) || round && (cue.sport!==round.sport ||
       t<round.asked || round.period!==cue.period || round.scene!==cue.scene ||
       (round.kind==='pitch' ? cue.plate!==round.plate || t-round.asked>60 : t-round.asked>10))) {
      if(round?.picked!=null)finish(t,{reason:missing(round,cue,visible)})
      round=active=null
      return
    }
    if(active?.shown!=null && active.shown===view?.shown)return
    active=null
    if(round?.kind==='pitch' && round.picked!=null) {
      if(view?.cue.currentPitch && view.cue.currentPitch.id!==round.pitch.id) {
        const answer=nextPitch(round,view.cue)
        active=finish(view.shown,answer.reason ? answer : {...answer,evidence:view})
      } else if(view?.shown===round.asked)active=round
      return
    }
    if(round?.picked!=null)separate??=separatePass(round,cue)
    if(round?.picked!=null && view?.cue.reply?.at===round.asked) {
      active=finish(view.shown,{...result(round,view.cue),evidence:view})
      return
    }
    if(fresh && !view.cue.reply) {
      const possible=offer(view)
      if(possible && (possible.kind==='pitch' || frame.asking===possible.asked)) {
        if(round?.picked!=null)finish(t,{reason:missing(round,cue,visible)})
        round=possible
      }
    }
    if(!round || round.asked!==view?.shown)return
    if(round.picked==null && !stillOpen(round,cue,frame))round=null
    active=round
  }
  function choose(index,t) {
    if(!round || active!==round || round.picked!=null || (index!==0 && index!==1) ||
       !Number.isFinite(t) || t<time || t-time>.1)return false
    active=round={...round,picked:index,pickedAt:t,origin:seen}
    return true
  }
  function clear() {
    active=round=null
    time=seen=separate=undefined
    rows=[]
  }
  return {update,choose,display:()=>active,history:()=>rows,clear}
}

export function choiceSummary(row) {
  if(row?.picked==null)return ''
  const first='내 예상 · '+row.options[row.picked]
  if(row.reason)return first+'  /  '+row.reason
  return row.actual==null?first:first+'  /  실제 · '+(row.receiver || row.options[row.actual])
}

// Keep the two buttons in place while a question remains open, even at
// 60 Hz. A click queued on a button from an older question is inert.
export function choiceRow(host,put,choose) {
  let prior
  return current=>{
    if(prior===current)return
    prior=current
    host.hidden=!current
    host.replaceChildren()
    delete host.dataset.state
    if(!current)return
    const result=current.picked!=null
    const state=!result?'open':current.reason?'unconfirmed':
      current.actual==null?'pending':current.agrees?'matched':'different'
    host.dataset.state=state
    const name={open:current.label,pending:'확인 중',matched:'예상대로',different:'다른 선택',unconfirmed:'보류'}
    host.append(put('strong',name[state]))
    if(result) {
      const message=put('span',choiceSummary(current))
      message.setAttribute('role','status')
      host.append(message)
      return
    }
    current.options.forEach((option,index)=>{
      const button=put('button',option)
      button.type='button'
      button.setAttribute('aria-label','내 예상 · '+current.label+' · '+option)
      button.title='직접 고르면 실제 전개가 확인됐을 때 비교해요.'
      button.onclick=()=>{if(prior===current && button.parentElement===host && !host.hidden)choose(current,index)}
      host.append(button)
    })
  }
}
