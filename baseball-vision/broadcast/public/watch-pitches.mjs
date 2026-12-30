import { isSpeed, pitchNames, speedText } from './pitch-caption.mjs'
import { motionEnd } from './pitcher-tail.mjs'
import { latest, range, upper } from './time-index.mjs'

const known = action => Math.max(action.ms,action.confirmed ?? 0,motionEnd(action))
const count = lamps => lamps.slice(0,2).join('-')
const sameTurn = (a,b) => a.inning===b.inning && a.side===b.side && a.batter===b.batter

const scale = unit => unit==='mph'?1.609344:1

export function pitchReading(unit,value,code) {
  if(!isSpeed(value,unit))return
  return {unit,value,speed:Math.round(value*scale(unit)),
    type:Object.hasOwn(pitchNames,code)?pitchNames[code]:undefined}
}

export function pitchMix(rows) {
  const current=rows.at(-1), prior=rows.at(-2)
  if(!prior)return
  let repeated=0
  if(current.type)for(let i=rows.length-1;i>=0 && rows[i].type===current.type;i--)repeated++
  // Each integer caption can be half a display unit off. Compare the
  // nearest ends of the two intervals before rounding either to km/h.
  const a=scale(current.unit), b=scale(prior.unit)
  const lower=Math.abs(a*current.value-b*prior.value)-(a+b)/2
  return {repeated,difference:current.speed-prior.speed,varied:lower>=10}
}

// Keep this reader independent of the post-game scorecard. Even a radar
// graphic from the correct pitch must wait for confirmation. A later pitch
// type correction cannot travel backwards to an earlier count change.
export function pitchSequence(record,index) {
  const anchors=(record.actions||[]).filter(e=>e.kind==='pitch' || e.kind==='repeat' ||
    (e.kind==='finish' && !e.related)).sort((a,b)=>a.ms-b.ms)
  const radar=(record.graphics||[]).filter(g=>isSpeed(g.value,g.field)).sort((a,b)=>a.confirmed-b.confirmed)
  const types=(record.graphics||[]).filter(g=>g.field==='pitchType').sort((a,b)=>a.confirmed-b.confirmed)
  const cache=new Map()
  function sample(e,until) {
    if(e.kind!=='pitch' || e.review==='reject' || e.hold || e.view!=='plate' ||
        !(e.ball?.length>=3) || known(e)>until || until-e.ms>60000 || index.blocked(e))return
    const span=index.spanAt(e.ms),end=index.spanAt(until)
    const before=index.at(e.ms),after=index.at(until)
    if(!before.counts || !before.pitcher || !before.batter || !before.side || !before.inning ||
       !Number.isInteger(before.pitchTally) || before.pitchTally<0 || !after.counts || !sameTurn(before,after) ||
       end.event!==span.event || end.countIndex!==span.countIndex+1)return
    const change=record.counts[end.countIndex]
    const [b,s,o]=before.counts, [balls,strikes,outs]=after.counts
    if(change.at<e.ms || change.at-e.ms>7000 || change.confirmed>until ||
       change.confirmed<known(e) || o!==outs || !((b+1===balls && s===strikes) ||
       (b===balls && s+1===strikes)))return
    const stop=latest(index.stops,'start',until)
    if(stop?.start>=e.ms)return
    const readings=range(radar,'confirmed',e.ms,change.confirmed+1).filter(g=>{
      const delay=g.at-e.ms
      return g.at<=g.confirmed && g.confirmed<g.end &&
        (g.field==='mph'?delay>=1200 && delay<=8000:delay>=150 && delay<=5500)
    })
    if(readings.length!==1)return
    const g=readings[0]
    const reading=index.at(g.confirmed)
    if(!sameTurn(before,reading) || (reading.pitcher && reading.pitcher!==before.pitcher) ||
        index.breaks.some(v=>Math.min(g.confirmed,v.end)-Math.max(e.ms,v.start)>750))return
    const words=range(types,'confirmed',g.at-1,change.confirmed+1)
      .filter(t=>t.at>=g.at && t.at<=t.confirmed && t.confirmed<Math.min(t.end,g.end))
    const code=words.length && words.every(v=>v.value===words[0].value)?words[0].value:null
    return {id:e.id,at:e.ms/1000,known:change.confirmed/1000,
      before:count(before.counts),after:count(after.counts),
      batter:before.batter,pitcher:before.pitcher,tally:before.pitchTally,
      ...pitchReading(g.field,g.value,code)}
  }
  return function sequence(id,ms) {
    if(!radar.length)return
    const saved=cache.get(id)
    if(saved?.ms===ms)return saved.rows
    const rows=[]
    let until=ms
    for(let i=upper(anchors,'ms',ms)-1;i>=0 && rows.length<5;i--){
      const e=anchors[i]
      if(known(e)>ms)continue
      if(!rows.length && e.id!==id)break
      const row=sample(e,until)
      const next=rows[0]
      if(!row || (next && (row.tally+1!==next.tally || row.pitcher!==next.pitcher ||
          row.batter!==next.batter || row.after!==next.before || next.at<=row.known)))break
      rows.unshift(row)
      until=e.ms
    }
    cache.set(id,{ms,rows})
    return rows
  }
}

export function explainPitches(c,sequence,defence,strike,full) {
  const rows=sequence(c.tracked[0],Math.round(c.at*1000))
  const current=rows?.at(-1)
  if(!current)return
  c.currentPitch=current
  const {pitcher,batter,type}=current
  c.facts.push(['투구 자막',pitcher,type,speedText(current)].filter(Boolean).join(' · '))
  const mix=pitchMix(rows)
  if(!mix)return
  const {repeated,difference,varied}=mix
  const delta=Math.abs(difference)
  const direction=difference>0?'빠르게':'느리게'
  const streak=repeated>1 ? type+' '+repeated+'구 연속':''
  const change='직전보다 시속 약 '+delta+'km '+direction
  const title=streak || (varied?'완급 변화':'같은 타석의 구속')
  const caption=[pitcher+' vs '+batter,varied && change].filter(Boolean).join(' · ')
  c.flow={kind:'pitches',title,caption,changedSpeed:varied,ids:rows.map(p=>p.id),samples:rows,
    start:rows[0].at,at:c.at,matches:rows.map(()=>true)}
  c.tags.push(streak || current.speed+'km/h')
  c.facts.push('투구 수가 하나씩 늘고 카운트 변화까지 확인된 공만 비교했어요. 구속과 구종은 중계 자막 기준이에요.')
  if(repeated>=3 && full && defence && strike) {
    c.good=type+'만 '+repeated+'번 연속 던졌네요. 볼 하나면 출루인데 스트라이크를 잡아 풀카운트까지 왔어요!'
  } else if(varied && !strike && full) {
    const changed=difference>0?'빨라졌는데':'느려졌는데'
    if(defence)c.caution='직전보다 시속 약 '+delta+'km '+changed+' 볼이 됐어요. 풀카운트라 다음 공을 빼기 어렵죠.'
    else c.good='구속이 시속 약 '+delta+'km나 달라졌는데 풀카운트까지 버텼네요. 공 하나면 출루예요.'
  } else if(varied && strike && defence && !full) {
    c.good=change+' 던져서 스트라이크를 잡았어요. 다음에도 속도를 바꿔 볼까요?'
  } else if(repeated>=2 && !full) {
    c.next=type+'만 '+repeated+'번 연속이네요. 한 번 더 갈까요, 다른 공으로 바꿀까요?'
  }
}
