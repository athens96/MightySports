import { considered, visibleEvents } from './observations.mjs'
import { observedTactic } from '../../../web/watch-plays.mjs'
import { baseballTimeline } from './tactics.mjs'
import { motionEnd } from './pitcher-tail.mjs'
import { bases, displayDelay, replayScene } from './park-scene.mjs'
import { indexReport, hardStops, latest, upper } from './time-index.mjs'
import { occupied } from './lineup.mjs'
import { pitchSequence, explainPitches } from './watch-pitches.mjs'

const paused = {
  advert:'광고', manual:'수동 제외', channelBreak:'중계 이탈', panel:'분할 화면',
  intermission:'이닝 사이', black:'신호 대기', frozen:'정지 화면', gap:'입력 공백', review:'판독 보류'
}
const ready = e => Math.max(e.ms, e.confirmed ?? 0, motionEnd(e))
const has = (e, signal) => e.signals?.includes(signal)
const opposite = side => side === 'away' ? 'home' : side === 'home' ? 'away' : ''

// Compare in seconds so an exact ms/1000 survives the round trip, while a
// playback clock even one floating-point step earlier uses the prior sample.
function sourceMillis(t) {
  const ms = Math.round(t * 1000)
  return ms / 1000 > t ? ms - 1 : ms
}

function field(card, ms, attack, minRange=44, smooth=false) {
  return sceneBoard(card,ms,attack,replayScene(card.events,ms,{smooth}),minRange)
}

function sceneBoard(card,ms,attack,scene,minRange=44) {
  if (!scene.people.length && !scene.ball.length) return null
  const range = Math.max(minRange,...scene.people.map(p=>p.z+5),...scene.people.map(p=>Math.abs(p.x)+5))
  const xy = (x,z) => [range+x,range-z]
  const position = p => xy(p.x,p.z)
  const trail = scene.ball.filter(p => p.ms <= ms).map(position)
  const roles = { batter:'타자', pitcher:'투수', catcher:'포수', umpire:'주심', baseUmpire:'루심' }
  const pins=[], moves=[]
  const players = scene.people.map(p => {
    const offense = p.role === 'batter' || p.fromBatter || p.squad === 'attack'
    const defense = ['pitcher','catcher'].includes(p.role) || p.squad === 'defense'
    const side = offense ? attack : defense ? opposite(attack) : ''
    const label = p.fromBatter ? '타자 주자' : roles[p.role] || (offense ? '주자' : defense ? '야수' : '역할 미확인')
    if (label !== '역할 미확인')
      pins.push({ id:p.id, title:offense ? '공격' : defense ? '수비' : '심판' })
    const path = (p.path || []).filter(q=>q.ms<=ms && q.layout===p.layout)
    if (path.length>1 && p.running) moves.push(path.map(position))
    return { id:p.id, label, side, xy:position(p), ...(p.estimated?{estimated:true,opacity:p.opacity??.84}:{}) }
  })
  return {
    size:[range * 2, range + 6], trail, ball:trail.at(-1), players, pins, moves,
    ...(scene.ball.at(-1)?.estimated?{ballEstimated:true,ballOpacity:scene.ball.at(-1).opacity??.84}:{}),
    time:ms/1000,
    segment:Math.max(0,...card.events.map(e=>e.shotStart??(e.signals?.includes('cutToField')?e.ms:0))),
    relative:scene.people.some(p=>p.layout==='relative'),
    diamond:bases.map(([x,z])=>xy(x,z)), foul:[xy(-range,range), xy(0,0), xy(range,range)]
  }
}

// Use the exact reconstruction shown by field. The pitch is a diagram:
// neither its depth nor a bat/ball intersection is measured in metres.
function plateObservation(c,events,scene,ms) {
  const board=c.board
  if(!board || board.relative || events.some(e=>e.preview || e.review==='reject' || ready(e)>ms))return
  const sample={sport:c.sport,scene:c.scene,key:c.key,known:c.at,segment:board.segment}
  const current=e=>e.startMs>=board.segment && ready(e)===Math.round(c.at*1000)
  const valid=(points,e)=>Array.isArray(points) && points.length>=2 && points.every((p,i)=>p && !p.estimated && !p.cut && !p.obscured &&
    p.ms>=e.startMs && p.ms<=e.endMs && p.ms<=ms && Number.isFinite(p.x) && Number.isFinite(p.y) &&
    (!i || (p.ms>points[i-1].ms && p.ms-points[i-1].ms<=200)))
  const run=events.find(e=>e.kind==='run' && has(e,'batterRun') && current(e))
  if(run) {
    if(!events.some(e=>['swing','contact','bunt'].includes(e.kind) && e.related===run.related &&
      e.startMs>=board.segment && e.ms<=run.ms))return
    const batter=scene.people.find(p=>p.fromBatter && p.running && !p.estimated && p.layout==='plate')
    if(!batter || !valid(run.player,run) || !valid(batter.path,run) ||
       !batter.path.every(p=>p.layout===batter.layout && run.player.some(q=>q.ms===p.ms)))return
    const range=board.size[0]/2
    return {...sample,kind:'departure',moves:[batter.path.map(p=>[range+p.x,range-p.z])]}
  }
  const pitch=events.find(e=>e.kind==='pitch' && e.startMs>=board.segment && ['mound','plate'].includes(e.view))
  if(!pitch || !valid(pitch.ball,pitch) || events.some(e=>e!==pitch && e.ball?.length) ||
     scene.ball.length!==pitch.ball.length || !scene.ball.every((p,i)=>p.ms===pitch.ball[i].ms && !p.estimated))return
  const swing=events.find(e=>e.kind==='swing' && e.related===pitch.id && current(e) &&
    e.ms>=pitch.ms && has(e,'swingArc') && valid(e.player,e))
  if(!swing && !current(pitch))return
  return {...sample,kind:swing?'swing':'pitch',pass:board.trail.map(p=>[...p]),
    times:[scene.ball[0].ms/1000,scene.ball.at(-1).ms/1000]}
}

function playMotion(cue, actions, index, {smooth=false}={}) {
  if (!cue.tracked?.length) return []
  const until = sourceMillis(Math.min(cue.captured ?? cue.t, cue.t ?? cue.captured))
  const events = actions.filter(e=>cue.tracked.includes(e.id) && ready(e)<=until &&
    e.review!=='reject' && !index.blocked(e))
  if(!events.length) return []
  const stop=latest(index.stops,'start',until)
  const end=Math.min(until,Math.max(...events.map(motionEnd)))
  const shot=Math.max(stop?.end || 0, ...events.map(e=>e.shotStart ?? 0))
  const visible=events.filter(e=>e.startMs>=shot)
  if(!visible.length) return []
  const start=Math.max(end-6000,Math.min(...visible.map(e=>e.startMs)))
  const frames=[], card={events:visible}
  let range=44
  for(let ms=end;ms>=start;ms-=50) {
    const board=field(card,ms,cue.attack)
    if(!board) {
      if(frames.length || end-ms>300)break
      continue
    }
    range=Math.max(range,board.size[0]/2)
    frames.push({t:ms/1000,board})
  }
  for(const frame of frames) if(frame.board.size[0]!==range*2)
    frame.board=field(card,Math.round(frame.t*1000),cue.attack,range)
  // Keep the stopped slider on the recorded reconstruction. The playback
  // preview has its own fixed scale and is based only on this confirmed play.
  if(smooth){
    let extent=range
    for(const frame of frames){
      frame.preview=field(card,Math.round(frame.t*1000),cue.attack,range,true)
      if(frame.preview)extent=Math.max(extent,frame.preview.size[0]/2)
    }
    for(const frame of frames)if(frame.preview && frame.preview.size[0]!==extent*2)
      frame.preview=field(card,Math.round(frame.t*1000),cue.attack,extent,true)
  }
  return frames.reverse()
}

function plateDuel(reading) {
  const {side,counts,bases:mask}=reading
  const rival=opposite(side)
  if(!rival || !counts)return
  const [balls,strikes,outs]=counts
  const pair=(hit,batting,pitch,fielding)=>[
    {side,title:hit,why:batting},{side:rival,title:pitch,why:fielding}
  ]
  if (balls===3 && mask===7) return pair('밀어내기 기회','만루에 볼이 셋이에요. 공 하나가 더 빠지면 3루 주자가 들어와요.',
    '볼넷 경계',strikes===2?'풀카운트예요. 타자가 배트를 낼 만한 코스에 넣어야 하죠.':'볼을 더 주기 어려워요. 어떤 코스로 승부할까요?')
  if (outs===2 && mask) return pair('주루 주목',occupied(mask)+' 상황이에요. 두 아웃이라 타구가 나오면 바로 뛸 수 있죠.',
    '아웃 하나','세 번째 아웃을 어디서 잡을지 첫 송구를 보세요.')
  if (outs<2 && (mask&1)) return pair('선행 주자','1루 주자가 스타트를 끊는지 보세요.',
    '병살 가능','땅볼이 나오면 앞선 주자와 타자 주자를 차례로 잡을 수 있어요.')
  if (balls===3 && strikes===2) return pair('볼넷 기회','하나만 빠져도 출루예요. 타자가 배트를 멈출 수 있을까요?',
    '삼진 기회','풀카운트예요. 헛스윙을 끌어낼지 지켜보세요.')
  if (strikes===2) return pair('두 스트라이크','불리한 공을 파울로 버틸 수 있을까요?',
    '삼진 기회','직전과 높이나 코스를 바꾸는지 보세요.')
  if (balls===3) return pair('세 볼','스트라이크존을 좁혀 한 코스만 기다릴 만해요.',
    '볼넷 경계','공 하나가 더 벗어나면 볼넷이에요.')
}

function matchup(c, reading, defence) {
  const {counts, bases: mask} = reading
  if (!counts) return { ...c, wait:'동작 확인 중' }
  const [balls,strikes,outs] = counts
  c.phase = '타석 상황'
  c.source = '자막 기준'
  c.priority = 0
  if (outs === 2 && mask) {
    c.phase = '두 아웃 · 주루 주목'
    c.next = defence ? '아웃 하나면 끝나요. 발 빠른 주자와 싸울지, 타자 주자를 먼저 잡을지 보세요.' :
      '두 아웃이에요. 주자가 타구를 보자마자 출발하는지 보세요.'
  } else if ((mask & 1) && outs < 2) {
    c.phase = '병살 가능 상황'
    c.guide = '병살은 한 플레이에서 공격 선수 두 명을 아웃시키는 거예요. 1루 주자가 있으면 2루에서 시작할 기회가 생기죠.'
    c.next = defence ? '1루에 주자가 있어요. 땅볼이 나오면 누가 2루를 덮으러 갈까요?' :
      '땅볼이면 두 명이 걸릴 수 있어요. 1루 주자가 먼저 움직일까요?'
  } else if (balls === 3 && strikes === 2) {
    c.phase = '풀카운트'
    c.guide = '볼 셋, 스트라이크 둘인 상황이에요. 일반적인 파울이면 이 카운트가 그대로 이어져요.'
    c.next = '볼 하나면 출루, 스트라이크 하나면 삼진이죠. 승부할 코스를 보세요.'
  } else if (strikes === 2) {
    c.phase = '두 스트라이크'
    c.next = '스트라이크가 벌써 둘이에요. 타자가 배트를 짧게 내는지 볼까요?'
  } else if (balls === 3) {
    c.phase = '세 볼'
    c.next = '한 개만 더 빠져도 출루예요. 타자가 기다릴지, 한 코스만 노릴지 궁금하네요.'
  } else {
    return { ...c, wait:'다음 동작 대기' }
  }
  c.key = [c.phase,c.state].join('/')
  return c
}

// Plays whose name says no more than what was seen at the plate.
const seenPlays = ['투구 동작','투구와 스윙','스윙 동작',
  '스윙 후 타자 출발','타석에서 나간 공','번트 자세','번트 자세 후 타자 출발']
// Somebody in motion is a runner only once the uniform belongs to the side at
// bat, or once they have left the batter's box. Until then a play about the
// bases has no name, and neither does a ball that is merely in the air.
const isRunner = e => e.kind === 'run' && (has(e,'batterRun') || e.uniform?.role === 'attack')
function playName({title,events}) {
  const runs = signal => events.some(e => isRunner(e) && (!signal || has(e,signal)))
  const first = runs('batterRun') || runs('firstLane')
  const covered = events.some(e => has(e,'coverSecond') && e.uniform?.role === 'defense')
  const names = {
    '타구 후보와 타자 주루': '타구와 타자 출발',
    '송구와 선수 이동': '송구',
    '1루 주변 움직임과 송구': first && '1루 송구와 주자',
    '1루 주변 플레이': first && '1루 쪽 주루',
    '2루 접근과 커버 움직임': runs('towardSecond') && (covered ? '2루 접근과 커버' : '2루 접근'),
    '2루 접근': runs('towardSecond') && title,
    '슬라이딩 후보': runs('headSlide') && '슬라이딩',
    '주루·수비 이동': runs() && '주루'
  }
  return names[title] || (seenPlays.includes(title) && title) || (events.some(e => e.kind === 'throw') ? '송구' : '')
}
// The catcher usually just gives the ball back, and players walk between
// pitches. The duel at the plate is still the thing to watch.
const betweenPitches = ({events}) =>
  events.some(e => e.kind === 'return') || events.every(e => e.kind === 'walk')

function describe(c,card,ms,reading,defence) {
  const list = card.events
  const from = kind => list.find(e=>e.kind === kind)
  const flag = s => list.find(e=>has(e,s))
  const pitch = from('pitch'), swing = from('swing'), run = flag('batterRun')
  const when = Math.max(...list.map(ready))
  c.at = when / 1000
  c.start = card.start / 1000
  const name = playName(card)
  c.phase = name || card.title
  c.source = card.badge
  c.priority = 2
  c.key = card.phase || card.title + '/' + list[0].id
  c.facts.push(...card.steps.map(p => (p.ms/1000).toFixed(2) + '초 · ' + p.label + ' · ' + p.why))
  if (card.insight) c.facts.push(card.insight)
  c.tracked = list.map(e=>e.id)
  c.attack = reading.side
  const scene=replayScene(list,ms)
  c.board = sceneBoard(card,ms,reading.side,scene)
  const playEvidence=plateObservation(c,list,scene,ms)
  if(playEvidence)c.playEvidence=playEvidence
  const dot = list.flatMap(e=>e.ball || []).filter(p=>p.ms<=ms && ms-p.ms<220).sort((a,b)=>b.ms-a.ms)[0]
  if (dot) c.point = [dot.x/960,dot.y/540]
  c.mapLabel = c.board?.relative ? '카메라 기준 추정 위치' : '동작 위치 추정'
  if (!name) return {...c, priority:1, inconclusive:true}
  if (from('bunt')) {
    c.phase = '번트 자세'
    c.guide = '번트는 배트를 짧게 대서 공을 살짝 굴리는 기술이에요. 주자가 먼저 나갈 시간을 벌기도 해요.'
    c.next = defence ? '배트가 앞으로 나왔어요. 모서리 쪽 내야수가 전진하나요?' :
      '배트를 짧게 내밀었어요. 먼저 움직이는 주자가 있나요? 공이 닿는 순간도 보세요.'
  } else if (name === '송구') {
    c.priority = 1
    c.next = '공을 받을 선수가 어느 베이스에 들어가 있는지 보세요.'
  } else if (name === '2루 접근과 커버') {
    c.next = '2루 쪽에 두 선수가 모여요. 베이스로 향하는 손과 글러브 중 어느 쪽이 먼저일까요?'
    if (defence) c.good = '2루 쪽으로 한 명이 움직일 때 다른 선수도 근처에 있어요. 커버할 위치를 먼저 잡았을까요?'
  } else if (name === '1루 송구와 주자') {
    c.next = defence ? '1루 송구 장면이에요. 포구하는 순간 발이 베이스에 남아 있는지 보세요.' :
      '송구와 주자가 함께 보여요. 글러브가 닫히는 순간과 발이 닿는 순간을 비교해 보세요.'
  } else if (name === '슬라이딩') {
    c.next = '몸을 낮춰 베이스로 들어가요. 손끝과 태그 중 무엇이 먼저인지 보세요.'
  } else if (run && swing && run.ms >= swing.ms) {
    c.guide = '타자 주자는 공을 친 뒤 1루로 향하는 타자예요. 출발 동작과 실제 출루 결과는 따로 확인해요.'
    const seconds = (run.ms - swing.ms) / 1000
    c.facts.unshift('스윙에서 타자 출발까지 ' + seconds.toFixed(2) + '초')
    if (when>ready(run)+1400) {
      c.phase = '후속 주루 움직임'
      c.key='running/'+list[0].id
      c.priority=1
      if (!list.some(e=>e!==run && isRunner(e))) {
        c.facts.unshift('뒤이은 달리기 동작을 포착했어요. 주자와 수비의 구분은 확인이 필요해요.')
        return {...c, inconclusive:true}
      }
      c.next='주자가 계속 달려요. 공이 오는 쪽과 베이스를 지키는 수비를 함께 보세요.'
      return c
    }
    if (seconds <= .55 && !defence) {
      c.good='스윙 뒤 첫발이 빨라요. '+seconds.toFixed(2)+'초 만에 뛰기 시작했어요.'
      c.answers=[{key:'firstStep/'+swing.id,start:run.ms/1000,tone:'good',line:c.good}]
    }
    c.next = defence ? '타자 주자가 출발했어요. 공을 잡는 야수 말고 베이스로 들어가는 선수도 보세요.' :
      '타자가 1루 쪽으로 뛰었어요. 내야를 벗어나는지 공의 다음 위치를 보세요.'
  } else if (['1루 쪽 주루','2루 접근','주루'].includes(name)) {
    c.priority = 1
    c.next = name === '1루 쪽 주루' ? '주자의 발과 송구 중 무엇이 1루에 먼저 닿는지 보세요.' :
      name === '2루 접근' ? '2루에 누가 들어가 공을 기다리는지 보세요.' :
      '공을 잡은 수비가 어느 베이스로 던지는지 보세요.'
  } else if (from('contact')) {
    c.next = '공이 타석에서 멀어져요. 내야수가 앞으로 나올지 뒤로 갈지 보세요.'
  } else if (swing) {
    c.guide = '스윙 뒤에는 배트와 공이 만났는지, 타자가 타석을 떠나는지 차례로 봐요.'
    c.next = '배트가 나왔네요. 공이 맞았다면 타자가 얼마나 빨리 첫발을 뗄지 보세요.'
    c.watchFor={key:'firstStep/'+swing.id,tone:'next',topic:'타자의 첫발'}
    if (pitch && swing.ms >= pitch.ms)
      c.facts.unshift('투구 동작에서 스윙까지 ' + ((swing.ms - pitch.ms)/1000).toFixed(2) + '초')
  } else if (pitch) {
    c.priority = 1
    c.next = pitch.ball?.length ? '공이 타석으로 향해요. 타자가 앞발을 딛는 순간 배트가 나오는지 보세요.' :
      '투수가 던지는 동작에 들어갔어요. 타자가 앞발을 언제 딛는지 보세요.'
    if (pitch.ball?.length) c.facts.unshift('투구 중 공 위치 ' + pitch.ball.length + '회 관측')
  }
  return c
}

// Link one observed delivery to exactly one counter change in the same
// at-bat. A count change alone cannot identify a swing, a strike location,
// a deliberate pitch-out or a runner's result.
function pitchBattle(c, ms, reading, focus, card, stop, index, counts, pitches, sequence) {
  const span = index.spanAt(ms)
  const count = counts?.[span?.countIndex]
  if (!reading.counts || !count || count.confirmed > ms || ms - count.confirmed > 4500 ||
      !Number.isFinite(count.at) || count.at>count.confirmed || card?.start>count.at ||
      card?.events.some(e=>['bunt','contact','run'].includes(e.kind))) return
  const action = latest(pitches,'time',ms)
  const pitch = action?.e
  if (!pitch || pitch.view!=='plate' || !(pitch.ball?.length >= 3) ||
      action.time>count.confirmed || pitch.ms>count.at || count.at-pitch.ms>7000 ||
      pitch.ms < (stop?.end || 0) || index.blocked(pitch)) return
  const previous = index.spanAt(pitch.ms)
  if (!previous || previous.event!==span.event || previous.countIndex+1!==span.countIndex) return
  const before=index.at(pitch.ms), after=index.at(count.confirmed)
  if (!before.counts || !after.counts || !before.side || before.side!==after.side ||
      !before.batter || before.batter!==after.batter ||
      (reading.batter && reading.batter!==after.batter) || (reading.side && reading.side!==after.side)) return
  const [b,s,o]=before.counts, [balls,strikes,outs]=after.counts
  const strike = s+1===strikes && b===balls
  if (o!==outs || (!strike && !(b+1===balls && s===strikes))) return
  if ((balls<2 && strikes<2 && !(strike && b===0)) || (balls===1 && strikes===2 && !strike)) return
  const defense = !focus || focus!==after.side
  const full = balls===3 && strikes===2
  const advantageous = strike && (strikes===2 || balls===0)
  const forced = after.bases===7 && balls===3
  c.side = defense ? opposite(after.side) : after.side
  c.phase = full ? '풀카운트 승부' : advantageous ? (strikes===2?'두 스트라이크 승부':'초구 스트라이크') :
    balls===3 ? '세 볼 승부' : balls===2 && !strikes ? '볼 두 개 선행' : '카운트 싸움'
  c.at=count.confirmed/1000
  c.start=pitch.ms/1000
  c.tracked=[pitch.id]
  c.attack=after.side
  c.mapLabel='직전 투구 · 위치 추정'
  c.key='battle/'+count.confirmed
  c.source='투구 · 카운트 대조'
  c.facts.unshift(`${b}볼 ${s}스트라이크 → ${balls}볼 ${strikes}스트라이크`,
    `같은 타자 ${after.batter} · 투구 중 공 위치 ${pitch.ball.length}회 관측`)
  c.tags.push('투구 전후')
  c.priority=full || forced || (balls===0 && strikes===2) || (balls>=2 && !strikes) ? 2 : 1
  if (full) {
    c.guide='풀카운트는 3볼 2스트라이크예요. 일반적인 파울이면 승부를 이어 가요.'
    if (defense) {
      if (strike) c.good='볼이 하나만 더 나오면 출루인데, 스트라이크를 잡아 풀카운트로 끌고 왔네요.'
      else c.caution='두 스트라이크를 잡고도 풀카운트까지 왔어요. 이제 유인구를 쓰기 부담스럽죠.'
    } else if(!strike) c.good='두 스트라이크에서 풀카운트까지 버텼어요. 투수도 이제 쉽게 빼지 못해요.'
    if (defense && forced) c.caution='만루라 볼 하나면 밀어내기예요. 그렇다고 한가운데 몰리면 더 위험하죠.'
    c.next=outs===2 && (after.bases & 1) ?
      '두 아웃에 풀카운트예요. 투구와 함께 1루 주자가 먼저 출발할까요?' :
      '공을 보낼 코스와 타자가 어디까지 배트를 내는지 같이 보세요.'
  } else if (advantageous) {
    if (strikes===2) {
      if (defense) c.good=balls===0 ? '두 스트라이크로 앞서 가네요. 다음엔 스트라이크존 바깥까지 써 볼 여유가 생겼죠.' :
        balls===1 ? '두 스트라이크를 먼저 잡았어요. 한 번쯤 바깥쪽을 시험할 여유가 생겼죠.' :
        '볼이 앞서던 승부를 2볼 2스트라이크까지 돌려놨어요. 다음 공에 삼진을 노릴 수 있죠.'
      else c.caution='두 스트라이크에 몰렸어요. 바깥으로 흘러나가는 공까지 따라가기 쉬운 카운트죠.'
      c.next='직전과 같은 쪽에서 승부할지, 높이나 방향을 바꿀지 보세요.'
    } else {
      if (defense) c.good='첫 공부터 스트라이크를 잡았어요. 두 번째 공을 고를 여유가 생겼네요.'
      c.next='두 번째 공도 바로 들어올까요? 타자가 어디까지 따라갈지 보세요.'
    }
  } else if (!strike && balls>=2 && strikes<2) {
    if (defense) {
      c.caution=forced ? '만루에 세 볼까지 갔어요. 볼 하나가 더 나오면 밀어내기로 점수를 내줘요.' :
        balls===3 ? '볼이 벌써 셋이에요. 들어올 공 하나만 노리는 타자가 까다로워졌어요.' :
        !strikes ? '스트라이크 없이 볼이 두 개예요. 타자가 마음에 드는 한 코스만 기다릴 수 있죠.' :
        '볼이 한 개 앞서네요. 카운트를 맞추려다 가운데 몰리기 쉬운 때예요.'
    } else c.good='볼이 앞서면서 타자가 코스를 좁혀 기다릴 여유가 생겼어요.'
    c.next='다음 공을 그대로 보낼지, 기다리던 코스가 오면 바로 칠지 보세요.'
  } else {
    c.next=balls===3 ? '볼 하나면 출루예요. 한가운데를 노릴까요, 한 번 더 기다릴까요?' :
      '2볼 2스트라이크가 됐어요. 존에서 승부할까요, 한 번 더 유인할까요?'
  }
  explainPitches(c,sequence,defense,strike,full)
  if (c.good) c.prefer='good'
  return c
}

// Score overlays can disappear briefly while a new reading is stabilizing.
// The previous score is still the last known score. Counts and runners are
// never carried across that gap, nor is a new score attributed to a swing.
function boardMoments(record,index,pitches) {
  const readings=record.events||[]
  const finals=(record.graphics||[]).filter(g=>g.field==='final' && g.value===true)
  return function display(c,ms,reading,card,stop) {
    const span=index.spanAt(ms)
    if(span?.kind==='pending' && ms-span.start<1200){
      const last=latest(readings,'confirmed',ms)
      if(last && last.confirmed>=(stop?.end??0) && index.at(span.start-1).score)c.score=[last.away,last.home]
    }
    if(!reading.score||span?.kind!=='active')return
    const line=readings[span.event], prev=readings[span.event-1]
    if(!line || line.confirmed>ms)return
    const final=reading.final && latest(finals,'confirmed',ms)
    const start=t=> Math.max(0,stop?.end||0,t-2500)/1000
    if(final && final.confirmed>=line.confirmed && final.at>=line.at && final.confirmed>=(stop?.end||0) &&
      index.spanAt(final.confirmed)?.event===span.event && !(latest(pitches,'time',ms)?.e.ms>final.at)){
      const winner=line.away===line.home?null:line.away>line.home?'away':'home'
      const club=c.sides.find(s=>s.id===winner)?.name
      const score=line.away+' 대 '+line.home
      return {...c,at:final.confirmed/1000,start:start(final.at),side:winner||'',key:'final/'+line.confirmed,
        phase:'종료 자막',source:'중계 자막',priority:3, state:'최종 '+score,
        good:club?club+' 승리로 끝났네요. 원정과 홈 점수는 '+score+'입니다.':'동점으로 끝났어요. '+score+'입니다.',
        facts:['종료 표시와 마지막으로 읽은 점수가 같은 화면에 있습니다.']}
    }
    if(!prev || line.type!=='score' || ms-line.confirmed>3300 ||
       line.inning!==prev.inning || line.at<prev.at || line.confirmed-line.at>3000)return
    // The preceding score may have been first seen an inning ago. It is
    // still comparable when it was on the air right before this change.
    const previousSpan=index.spanAt(line.at-1)
    if (previousSpan?.kind!=='active' || previousSpan.event!==span.event-1 ||
        prev.confirmed>=line.at || line.at<=(stop?.end ?? 0))return
    const added=[line.away-prev.away,line.home-prev.home]
    const idx=added[0]>0?0:1, n=added[idx]
    if(added[1-idx]!==0||n<1||n>4)return
    const side=c.sides[idx].id
    if(reading.side && side!==reading.side)return
    const margin=reading.score[idx]-reading.score[1-idx]
    const phase=margin===0?'동점':margin>0&&margin<n?'역전':margin===n?'리드':n+'점 추가'
    const club=c.sides[idx].name
    const ending=margin===0?'동점이에요!':margin>0?'이제 '+margin+'점 차로 앞서요.':'이제 '+(-margin)+'점 차예요.'
    const when=card && card.end<=ms && ms-card.end<2500 ? card.start/1000 : start(line.at)
    return {...c,at:line.confirmed/1000,start:when,side,key:'score/'+line.confirmed,
      phase,priority:3,source:'중계 자막',good:club+' '+n+'점 추가! '+ending,
      facts:[prev.away+' 대 '+prev.home+' → '+line.away+' 대 '+line.home,
        '점수 변화만 확인했어요. 타점과 득점 경위는 별도 확인이 필요해요.']}
  }
}

// Both the timeline and replayScene consume arrays before plateObservation.
// Drop a broken track as a whole instead of bridging a missing sample.
function watchTrack(points) {
  if(!Array.isArray(points))return []
  for(const p of points) {
    if(!Number.isFinite(p?.ms) || !Number.isFinite(p.x) || !Number.isFinite(p.y))return []
  }
  return points
}

// The lamps can go blank while the new count settles. The score overlay,
// batter and batting side must remain continuous even across that interval.
function samePitchWindow(record,index,pitch,row,count,ms) {
  const {spans,counts,graphics=[]}=record
  const first=upper(spans,'start',pitch.startMs)-1
  const start=spans[first]
  const change=counts[count]
  // For replay the entire confirmation, not just first sight of the lamps,
  // must fit the seven-second pitch-to-count window used by pitchBattle.
  if(start?.countIndex!==count-1 || change.confirmed-pitch.ms>7000 ||
     ready(pitch)>=change.confirmed)return false
  for(let i=first;i<spans.length && spans[i].start<=ms;i++) {
    const s=spans[i]
    if(s.kind!=='active' || s.event!==start.event || (i>first && spans[i-1].end!==s.start))return false
    if(s.countIndex==null) {
      if(s.start<change.at || s.start>=change.confirmed)return false
    } else if(s.countIndex!==(s.start>=change.confirmed ? count : count-1))return false
  }
  const before=index.at(pitch.ms)
  const consistent=t=>{
    const r=index.at(t)
    return !r.final && r.batter===row.batter && r.side===before.side && r.bases===before.bases &&
      (!r.pitcher || r.pitcher===row.pitcher) &&
      (r.pitchTally==null || r.pitchTally===row.tally || r.pitchTally===row.tally+1)
  }
  if(!consistent(pitch.startMs) || !consistent(ms))return false
  for(const g of graphics) {
    if(g.confirmed>ms)continue
    if(g.confirmed>pitch.startMs && !consistent(g.confirmed))return false
    if(g.end>pitch.startMs && g.end<=ms && !consistent(g.end))return false
  }
  return true
}

function priorDelivery(record,actions,index,c,ms) {
  const row=c.currentPitch
  if(record.practice || !c.plate || c.wait || c.board || row.id==null)return
  const release=Math.round(row.at*1000)
  const count=index.spanAt(ms).countIndex
  const previous=record.counts[count-1], change=record.counts[count]
  let pitch
  for(const e of actions) {
    // A lead-in is visible before its description or result is confirmed.
    // Never resume this break once another action has begun, even on seek.
    const start=e.startMs??e.ms
    if(start>ms)continue
    if(start>=change.at)return
    if(e.id===row.id) {
      if(pitch || e.kind!=='pitch' || !considered(e) || e.preview || e.hold ||
         !Number.isFinite(e.confirmed) || e.confirmed<release || e.ms!==release)return
      pitch=e
      continue
    }
    if(e.ms<previous.confirmed)continue
    if(['pitch','repeat','finish'].includes(e.kind))return
    if(e.ms<release && ready(e)<release)continue
    // A completed return or isolated flight can precede the count caption.
    if(e.review==='reject' || e.preview || e.hold || ready(e)>=change.at ||
       !['return','flight','swing'].includes(e.kind) ||
       ((e.kind==='swing' || e.related!=null) && e.related!==row.id))return
  }
  if(pitch && samePitchWindow(record,index,pitch,row,count,ms))return pitch
}

export function diamondWatch(record) {
  const { teams = {}, actions:source = [], spans = [], ...rest } = record
  const actions=source.map(e=>{
    const ball=watchTrack(e.ball), player=watchTrack(e.player)
    return ball===e.ball && player===e.player ? e : {...e,ball,player}
  })
  const index = indexReport({ events:[],counts:[],...rest,spans })
  const play = baseballTimeline(actions,spans)
  const sequence=pitchSequence({...record,actions},index)
  const pitches=actions.filter(e=>e.kind==='pitch'&&e.review!=='reject').map(e=>({time:ready(e),e})).sort((a,b)=>a.time-b.time)
  const scoreAt = boardMoments(record,index,pitches)
  const repeats=actions.filter(e=>e.kind==='repeat'&&e.review!=='reject').map(e=>({time:ready(e)})).sort((a,b)=>a.time-b.time)
  const sides = [{id:'away',name:teams.away || '원정팀',color:'#5aceba'},
    {id:'home',name:teams.home || '홈팀',color:'#f59651'}]
  let miniPlay
  function repeating(ms,stop,card) {
    const repeated=latest(repeats,'time',ms)
    if(!repeated || ms-repeated.time>=2200 || repeated.time<(stop?.end||0))return false
    if(card===undefined) {
      miniPlay ??= baseballTimeline(actions,spans)
      card=miniPlay(ms)
    }
    return !card || card.start<=repeated.time
  }
  function readCue(t,focus,timeline) {
    const ms=sourceMillis(t)
    const at=index.at(ms)
    const stop=latest(index.stops,'start',ms)
    const c={ t, at:t, start:t, sport:'baseball', sides, side:focus || at.side || '',
      score:at.score, scene:stop?.start ?? -1, tags:[], facts:[] }
    if (stop && hardStops.has(stop.kind) && ms < stop.end) return {...c,wait:paused[stop.kind]}
    const inning=at.inning ? at.inning+'회' + (at.side === 'home'?'말':at.side==='away'?'초':'') : ''
    c.state = [inning,
      at.counts && at.counts[0]+'볼 '+at.counts[1]+'스트라이크 '+at.counts[2]+'아웃',
      at.bases != null && occupied(at.bases)].filter(Boolean).join(' · ')
    if (c.state) c.facts.push(c.state)
    if (at.batter) c.facts.push('타석 자막 · ' + at.batter)
    const defence=!!(focus && at.side && focus!==at.side)
    const card=timeline(ms)
    if(repeating(ms,stop,card))
      return {...c,wait:'반복 화면 의심'}
    c.situation = c.state
    if(!at.final && at.inning && (at.counts || at.bases!=null)) {
      c.diamondState={inning,counts:at.counts,bases:at.bases}
    }
    const value=scoreAt(c,ms,at,card,stop) ||
      pitchBattle(c,ms,at,focus,card,stop,index,record.counts,pitches,sequence) ||
      (card && !(betweenPitches(card) && !playName(card)) ? describe(c,card,ms,at,defence) : matchup(c,at,defence))
    // Finish a readable sentence while the same batter is still verified.
    // Missing graphics or a signal break must never bridge two at-bats.
    if (at.inning && at.side && at.batter) {
      value.plate=JSON.stringify([at.inning,at.side,at.batter])
      if(value.wait && index.spanAt(ms)?.kind==='active')value.soft=true
    }
    if (!value.wait && value.priority<3 && at.side) {
      const when=index.at(sourceMillis(value.at))
      const duel=when.side===at.side && plateDuel(when)
      if(duel)value.duel=duel
    }
    if (record.practice && !value.wait) {
      value.tags = ['가상 자막']
      value.facts.push('실제 타격 영상에 가상 선수·카운트·결과를 입힌 연습 자료입니다.')
    }
    return value
  }
  let past
  function read(t,focus) {
    const c=readCue(t,focus,play)
    if(!c.currentPitch)return c
    const pitch=priorDelivery(record,actions,index,c,sourceMillis(t))
    if(!pitch)return c
    for(const smooth of [false,true]) {
      const frame=read.frame(t,smooth)
      if(!frame || frame.people.length || frame.ball.length)return c
    }
    // Independent timeline and no recursive review lookup. A seek or a new
    // count must never inherit a previous board or the live cue's evidence.
    past ??= baseballTimeline(actions,spans)
    const prior=readCue(ready(pitch)/1000,focus,past)
    if(prior.t!==prior.at || prior.scene!==c.scene || prior.plate!==c.plate ||
       !prior.tracked?.includes(pitch.id) || !['pitch','swing'].includes(prior.playEvidence?.kind) ||
       !observedTactic(prior))return c
    return {...c,priorPlay:prior,reviewBreak:'pitch/'+pitch.id}
  }
  // The camera may show positions already observed before a play's result is known.
  // Only the original commentary path determines what can be said about a play.
  const tracked = actions.filter((e) => e.review !== 'reject' && e.kind !== 'repeat' && !e.preview)
  read.frame = (t, smooth, live) => {
    const ms = sourceMillis(t)
    const stop = latest(index.stops, 'start', ms)
    if (stop && ms < stop.end) return null
    // A null live sample is a real gap. A recorded replay omits the argument.
    // Allow the short display delay and the independent scoreboard sampling
    // interval, but never bridge a break or keep an old detection indefinitely.
    if (live !== undefined) {
      if (!live || !Number.isFinite(live.ms) || live.ms > ms || ms - live.ms > 3 * displayDelay) return null
      return stop && live.ms < stop.end ? null : live
    }
    if (repeating(ms, stop)) return null
    return replayScene(visibleEvents(tracked, spans, ms), ms, { smooth })
  }
  read.motion = (cue,options)=>playMotion(cue,actions,index,options)
  return read
}
