import test from 'node:test'
import assert from 'node:assert/strict'
import { soccerReader, soccerMotion } from '../web/commentary.mjs'
import { empty } from '../web/match.mjs'
import { transitionDemo } from '../web/transition-demo.mjs'
import { commentaryClock, currentSelection } from '../../web/watch.mjs'

// No coordinates, touch events or scoreboard. All boxes are in canvas pixels.
const person = (id, side, x, y = 280, h = 64) => [id, side, 'player', x - 14, y - h, x + 14, y]
function feed() {
  const r = transitionDemo()
  delete r.projection
  Object.assign(r.info, { sampleWidth: 960, sampleHeight: 540, duration: 4, source: 'screen' })
  r.settings = { ...r.settings, start: 0, end: 4, skip: [], ocr: false }
  r.events = []
  r.fps = 6
  r.frames = Array.from({ length: 24 }, (_, i) => {
    const x = 400 + i * 4
    return {
      t: +(i / 6).toFixed(4),
      scene: 1,
      state: 'play',
      map: false,
      owner: 1,
      b: [x + 9, 278, 0.52, 'expert'],
      p: [
        person(1, 'H', x),
        person(2, 'H', 730, 240),
        person(5, 'H', 164, 229),
        person(6, 'A', x + 77 - i * 4, 289),
        person(7, 'A', 290, 190),
        person(8, 'A', 632, 188)
      ]
    }
  })
  return r
}
const at = (r, i, who = '', ed = empty()) => soccerReader()(r, ed, r.frames[i].t, who)

test('보정 전에는 발 옆의 공과 같은 높이에서 반복 관측한 상대를 화면 위 기준으로 소개한다', () => {
  const r = feed()
  const c = at(r, 2)
  assert.equal(c.phase, '공 근처 견제')
  assert.equal(c.side, 'H')
  assert.equal(c.source, '화면 관측')
  assert.equal(c.board.screen, true)
  assert.equal(c.board.time, c.at)
  assert.equal(c.board.owner, undefined)
  assert.equal(c.board.pins.length, 2)
  assert.deepEqual(
    c.board.pins.map((p) => p.id),
    [1, 6]
  )
  assert.match(c.caution, /상대|수비/)
  assert.match(c.facts.join(' '), /거리.+보류|거리.+알 수/)
  assert.doesNotMatch(JSON.stringify(c), /\dm|포메이션|패스 성공|점유 확정/)
  assert.ok(!c.plan && !c.direction && !c.tactics && !c.passIds && !c.board.option)
  assert.equal(currentSelection(c), c)
  const defending = at(r, 3, 'A')
  assert.equal(defending.side, 'A')
  assert.match(defending.next, /공/)
  const before = at(r, 0)
  assert.ok(!commentaryClock()(before).view)
  assert.equal(soccerMotion(r, empty(), c).at(-1).t, c.at)
  assert.ok(soccerMotion(r, empty(), c).every((f) => f.board.screen))
})

test('공과 선수의 불안정한 겹침, 공중 투영, 광고, 정정, 누락 구간은 압박 판단을 보류한다', () => {
  for (const cause of [
    'identity',
    'team',
    'overlap',
    'height',
    'copy',
    'air',
    'flow',
    'missing',
    'low',
    'change',
    'manual',
    'crop',
    'frame',
    'skip',
    'skip-edit',
    'skip-settings',
    'close',
    'black',
    'repeat',
    'gap',
    'frozen',
    'off'
  ]) {
    const r = feed(),
      ed = empty(),
      p = r.frames[1],
      f = r.frames[2]
    if (cause === 'identity') p.p[3][0] = 230
    else if (cause === 'team') f.p[3][1] = 'H'
    else if (cause === 'overlap') f.p[3] = person(6, 'A', 410)
    else if (cause === 'height') f.p[3] = person(6, 'A', 470, 165, 32)
    else if (cause === 'copy') f.p.push([...f.p[3]])
    else if (['air', 'flow'].includes(cause)) f.b[3] = cause
    else if (cause === 'missing') p.b = []
    else if (cause === 'low') p.b[2] = 0.08
    else if (cause === 'change') p.scene = 6
    else if (cause === 'manual') ed.balls = { [p.t]: [410, 280] }
    else if (cause === 'crop') r.info.sampleHeight = 0
    else if (cause === 'frame') f.owner = 7
    else if (cause === 'skip-edit') ed.skip = [[p.t, f.t]]
    else if (cause === 'skip-settings') r.settings.skip = [[p.t, f.t]]
    else f.state = cause
    const c = at(r, 2, '', ed)
    assert.notEqual(c.phase, '공 근처 견제', cause)
    if (f.state !== 'play') assert.equal(c.board, undefined, cause)
  }
})

function carried(change) {
  const r = feed()
  for (const [i, f] of r.frames.entries()) {
    const move = change === 'pan' ? 5 * i : 0
    const z = change === 'zoom' ? 1 + i * 0.016 : 1
    const scaled = (id, s, x, y) => person(id, s, 480 + (x - 480) * z + move, 270 + (y - 270) * z, 64 * z)
    const x = change === 'pan' || change === 'zoom' ? 0 : i * 21
    f.p = [
      scaled(1, 'H', 430, 280),
      scaled(2, 'H', 715 + x, 245),
      scaled(5, 'H', 124 + x, 220),
      scaled(6, 'A', 520 + x, 184),
      scaled(7, 'A', 188 + x, 277),
      scaled(8, 'A', 647 + x, 166)
    ]
    f.b = [480 - 60 * z + move, 270 + 9 * z, 0.52, 'expert']
    if (change === 'few') f.p.splice(2, 3)
    if (i === 2) {
      if (change === 'owner') f.owner = 5
      if (change === 'crop') f.p.shift()
      if (change === 'scene') f.scene = 8
      if (change === 'ball') f.b = [90, 330, 0.74, 'expert']
    }
  }
  return r
}

test('카메라가 따라가는 운반 장면은 다른 선수들과의 상대 이동이 생긴 뒤에만 소개한다', () => {
  const r = carried()
  const c = at(r, 3)
  assert.equal(c.phase, '발밑의 공')
  assert.doesNotMatch(c.next, /더 몰|몰고 왔|몰았|옮겼/)
  assert.equal(c.side, 'H')
  assert.match(c.next, /몰|내줄/)
  assert.equal(c.board.pins[0].id, 1)
  assert.equal(c.screenReading.kind, 'carry')
  assert.equal(c.board.owner, undefined)
  assert.ok(c.screenReading.reference.length >= 3)
  assert.equal(c.start, 0)
  assert.ok(!at(r, 2).phase)
  assert.equal(at(r, 3, 'A').side, 'A')
  for (const bad of ['pan', 'zoom', 'owner', 'few', 'crop', 'scene', 'ball']) {
    const z = at(carried(bad), 3)
    assert.notEqual(z.screenReading?.kind, 'carry', bad)
  }
})

function pair(mode = 'in') {
  const r = feed()
  r.frames.forEach((f, i) => {
    const x = (mode === 'pan' || mode === 'out' ? 420 : 550) - 36 * i
    f.owner = null
    f.b = []
    f.p[0] = person(1, 'H', 300 + 5 * i, 320)
    f.p[3] = person(6, 'A', mode === 'pan' ? 420 + 5 * i : mode === 'out' ? 365 + 45 * i : x + 5 * i, 324)
    if (mode === 'far') f.p[3] = person(6, 'A', x + 5 * i, 380)
    if (mode === 'flip' && i === 2) f.p[3][1] = 'H'
    if (mode === 'zoom') {
      const z = 1 + 0.04 * i
      f.p[0] = person(1, 'H', 480 - 180 * z, 270 + 50 * z, 64 * z)
      f.p[3] = person(6, 'A', 480 - 115 * z, 270 + 54 * z, 64 * z)
    }
    if (mode === 'cut' && i === 2) f.scene = 7
    if (mode === 'jump' && i === 3) f.p[0] = person(1, 'H', 152, 320)
  })
  return r
}

test('공을 못 본 장면은 같은 두 선수의 수평 간격만 비교하고 전술판에 이어 표시한다', () => {
  for (const [mode, key] of [
    ['in', 'closing'],
    ['out', 'widening']
  ]) {
    const r = pair(mode)
    const c = at(r, 5, 'A')
    assert.equal(c.screenReading.kind, key)
    assert.equal(c.side, 'A')
    assert.equal(c.board.pins[0].id, 6)
    assert.deepEqual(c.board.lines, [[c.board.players[3].xy, c.board.players[0].xy]])
    assert.match(c.facts.join(' '), /공.+보류/)
    assert.match(c.next, /화면/)
    assert.doesNotMatch(c.next, /성공|잘했|확실|압박을 벗어|드리블|돌파/)
    assert.equal(c.board.ball, null)
    assert.ok(!c.good && !c.caution && !c.watchFor)
    const history = soccerMotion(r, empty(), c)
    assert.ok(history.every((q) => q.board.lines?.length === 1))
  }
  for (const mode of ['pan', 'zoom', 'cut', 'jump', 'flip', 'far'])
    assert.ok(!at(pair(mode), 5).screenReading, mode)
})

test('화면 간격이 일정할 때는 요청한 시점의 배치만 확인하고 자동 멘트는 쉬게 한다', () => {
  const r = pair('pan')
  const c = at(r, 5, 'A')
  assert.equal(c.wait, '경기장 기준점 부족')
  assert.match(c.waitDetail,/화면 속 위치.*경기장 선.*실제 거리와 패스/)
  assert.equal(c.board.pins.length, 0)
  const now = currentSelection(c)
  assert.ok(now?.passive)
  assert.equal(now.phase, '화면 속 두 선수')
  assert.equal(now.side, 'A')
  assert.equal(now.screenReading.kind, 'pair')
  assert.deepEqual(
    now.board.pins.map((q) => q.id),
    [6, 1]
  )
  assert.equal(now.board.lines.length, 1)
  assert.equal(c.board.lines, undefined)
  assert.ok(now.board.screen && !now.good && !now.caution)
  assert.doesNotMatch(now.facts.join(' '), /\dm|우세|압박 성공|맨마킹/)
  assert.equal(commentaryClock()(c).view, null)
  assert.equal(currentSelection(at(r, 1)), undefined)
  const edits = empty()
  edits.skip = [[0.4, 0.72]]
  assert.equal(currentSelection(at(r, 5, 'A', edits)), undefined)
})

function screenLink(other='H') {
  const r=feed()
  r.settings.end=r.info.duration=6
  r.frames=Array.from({length:36},(_,i)=>{
    const pan=543-i*11
    const initial=i<=3,arrived=i>=7 && i<10
    const x=initial ? pan+7 : arrived ? pan+207 : pan+54*(i-3)
    return {t:+(i/6).toFixed(4),scene:1,state:'play',map:false,
      b:i<10?[x,277,.65,'expert']:[],owner:initial?1:arrived?2:null,
      p:[person(1,'H',pan),person(2,other,pan+214),person(6,'A',pan+66),
        person(3,'H',pan-108,194),person(4,'A',820,167)]
    }
  })
  return r
}

test('기준점이 없으면 두 동료의 발 사이를 지나간 공의 화면상 변화만 보여 준다',()=>{
  const r=screenLink(), c=at(r,8)
  assert.equal(c.screenReading?.kind,'link')
  assert.deepEqual(c.board.pins.map(p=>p.id),[1,2])
  assert.equal(c.board.ball[0],r.frames[8].b[0]/60)
  assert.equal(c.board.owner,undefined)
  assert.ok(!c.board.trail.length && !c.direction && !c.distance && !c.passIds)
  assert.match(c.good,/동료/)
  assert.match(c.guide,/움직|원투/)
  assert.doesNotMatch(JSON.stringify(c),/패스 성공|소유권|회수|전진 거리|\dm/)
  assert.match(at(r,8,'A').caution,/상대/)
  assert.notEqual(at(r,7).screenReading?.kind,'link')
  assert.deepEqual(soccerMotion(r,empty(),c).map(q=>q.t),r.frames.slice(0,9).map(f=>f.t))
  const contest=at(screenLink('A'),8)
  assert.equal(contest.screenReading?.kind,'contest')
  assert.match(contest.caution,/상대/)
  assert.doesNotMatch(contest.caution,/가로챘|빼앗|되찾/)
  const same=structuredClone(r)
  same.frames.splice(9)
  assert.deepEqual(at(same,8),c)
})

test('화면에서 공이 중간을 통과하지 않거나, 카메라가 바뀌거나, 선수가 겹치면 두 발을 잇지 않는다',()=>{
  const cases=[
    r=>{for(const f of r.frames.slice(4,7))f.b=[]},
    r=>{for(const f of r.frames.slice(4,7))f.b[3]='flow'},
    r=>r.frames[4].state='gap',
    r=>r.frames[6].scene=8,
    r=>r.frames[5].b[1]-=88,
    r=>r.frames[4].owner=6,
    r=>r.frames[5].p[0][1]='?',
    r=>r.frames[6].p.push(person(8,'A',r.frames[6].p[1][3]+15)),
    r=>r.frames[7].map=true,
    r=>r.frames[7].b[3]='manual',
    r=>r.frames[7].b[2]=.03,
    r=>r.settings.skip=[[.57,.69]],
    r=>{for(const f of r.frames.slice(4,7))f.b[0]=f.p[0][3]+14}
  ]
  for(const change of cases){
    const r=screenLink()
    change(r)
    assert.ok(!['link','contest'].includes(at(r,8).screenReading?.kind),String(change))
  }
})

test('화면에서 공 근처 견제를 실제로 봤을 때만 공이 누구 쪽으로 흘렀는지 이어서 설명한다',()=>{
  const r=screenLink(),reader=soccerReader(),ed=empty()
  const play=skip=>{
    const advance=commentaryClock()
    return r.frames.map(f=>advance(reader(r,ed,f.t),true,'all',f.t>=skip).view)
  }
  const seen=play(0)
  const prompt=seen.find(v=>v?.cue.screenReading?.kind==='duel')
  const answer=seen.find(v=>v?.cue.reply)
  assert.ok(prompt && answer)
  assert.equal(answer.cue.reply.at,prompt.shown)
  assert.equal(answer.cue.reply.before.board.screen,true)
  assert.equal(answer.cue.board.time,r.frames[8].t)
  assert.equal(answer.cue.screenReading.kind,'link')
  assert.ok(!play(1).some(v=>v?.cue.reply))
})

test('동료에게 공이 이동해도 직전의 선수가 다른 검출과 합쳐지면 두 사람의 연결을 보류한다',()=>{
  const r=screenLink()
  for(let i=2;i<8;i++){
    const now=r.frames[i],p=now.p[0]
    const x=(p[3]+p[5])/2
    p[3]=x-24
    p[5]=x+24
    const near=person(11,'A',x-34)
    near[3]-=9
    near[5]+=9
    now.p.push(near)
  }
  assert.notEqual(at(r,8).screenReading?.kind,'link')
})

function afterGoal(mode) {
  const r=feed()
  r.settings.end=r.info.duration=10
  r.settings.ocr=true
  r.events=[{source:'caption',type:'goal',side:'H',score:[1,0],id:'c',t:0,known:.5,period:'후반',minute:'28:02'}]
  const origin=r.frames[0]
  r.frames=Array.from({length:60},(_,i)=>{
    const t=+(i/6).toFixed(4),row=structuredClone(origin)
    const k=Math.min(6,Math.max(0,i-36))
    const dx=mode==='pan'?k*42:0
    const zoom=mode==='zoom'?1+k*.03:1
    for(const p of row.p){
      for(const j of [3,4,5,6])p[j]=Math.round(p[j]*zoom+([3,5].includes(j)?dx:0))
    }
    row.b=[400+(mode==='jump'?(k>=3?315:0):mode==='zoom'?400*(zoom-1):42*k),280*zoom,.75,mode==='ghost'?'flow':'expert']
    row.owner=null
    if(mode==='skip' && i===39)row.state='repeat'
    if(mode==='cut' && i>=39)row.scene=2
    if(mode==='crowd')row.p=row.p.filter(p=>p[1]==='H')
    if(mode==='single' && i!==36 && i!==42)row.b=[]
    if(mode==='high')row.b[1]=48
    return {...row,t,clockAt:.5,clock:'28:02',period:'후반'}
  })
  return r
}

test('a score graphic can release uncalibrated commentary after a continuous traverse past both kits',()=>{
  const r=afterGoal()
  const read=soccerReader()
  assert.match(read(r,empty(),5).wait,/재개/)
  const ed=empty()
  assert.match(read(r,ed,6.33).wait,/재개/)
  const live=read(r,ed,7.16)
  assert.doesNotMatch(live.wait||'',/재개/)
  assert.ok(live.board?.screen && !live.passIds && !live.tactics)
  assert.match(read(r,ed,5).wait,/재개/)
  assert.doesNotMatch(soccerReader()(r,ed,7).wait||'',/재개/)
  assert.match(soccerReader()(r,{...ed,skip:[[6.34,6.56]]},7).wait,/재개/)
})

test('unmapped post-goal cameras ignore camera motion, an unseen ball, jumps and discontinuities',()=>{
  for(const mode of ['pan','zoom','jump','ghost','skip','cut','crowd','single','high']){
    const r=afterGoal(mode)
    assert.match(soccerReader()(r,empty(),7.16).wait,/재개/,mode)
  }
  const r=afterGoal()
  r.events=[]
  r.endHint={t:.5,score:[1,0]}
  for(const f of r.frames)f.clock='00:00'
  assert.match(soccerReader()(r,empty(),7.16).wait,/재개/)
})

test('a 6 Hz image reported to milliseconds starts the wait at the confirming image, not the prior cut',()=>{
  const r=afterGoal('pan')
  r.events[0].known=.833
  for(const f of r.frames){
    if(f.t<.833){
      f.scene=0
      delete f.clock
      delete f.clockAt
    } else f.clockAt=.8333
  }
  const ed=empty(),read=soccerReader()
  assert.notEqual(read(r,ed,.832).priority,3)
  const c=read(r,ed,.8333)
  assert.equal(c.priority,3)
  assert.equal(c.scene,1)
  assert.match(read(r,ed,6).wait,/재개/)
  const before={...r,frames:r.frames.filter(f=>f.t<.833)}
  const prior=soccerReader()(before,ed,.833)
  assert.equal(soccerReader()(r,ed,.833).priority,prior.priority)
})

function footAgain(other='H'){
  const r=feed()
  r.settings.end=r.info.duration=5
  for(let i=24;i<30;i++)r.frames.push({...structuredClone(r.frames.at(-1)),t:+(i/6).toFixed(4)})
  for(const [i,f] of r.frames.entries()){
    if(i<=3)continue
    if(i>=9 && i<13){
      const id=other==='H'?2:8
      const p=f.p.find(q=>q[0]===id)
      f.b=[(p[3]+p[5])/2,p[6]-3,.74,'expert']
      f.owner=id
    }else{
      f.b=[]
      f.owner=null
    }
  }
  return r
}
function screenAnswers(r,focus='',start=0){
  const advance=commentaryClock(),read=soccerReader(),ed=empty()
  return r.frames.map((f,i)=>advance(read(r,ed,f.t,focus),true,'all',i>=start))
    .map(s=>s.view).find(v=>v?.cue.reply)
}

test('발밑 비교는 두 순간의 유니폼과 공만 말하고, 중간 패스나 터치를 만들어 내지 않는다',()=>{
  const r=footAgain(),v=screenAnswers(r)
  assert.equal(v?.cue.screenReading?.kind,'foot')
  const c=v.cue
  assert.equal(c.reply.at,r.frames[2].t)
  assert.equal(c.board.time,r.frames[11].t)
  assert.equal(c.board.pins[0].id,2)
  assert.equal(c.reply.before.board.pins[0].id,1)
  assert.match(c[v.tone],/동료|같은 색/)
  assert.equal(c.reply.result,true)
  assert.equal(c.board.owner,undefined)
  assert.match(c.facts.join(' '),/두 순간/)
  assert.doesNotMatch(c[v.tone],/성공|가로채|뺏|넘겼|빼앗/)
  assert.deepEqual(r.events,[])
  const against=screenAnswers(footAgain('A'))
  assert.match(against.cue[against.tone],/상대/)
  const forUs=screenAnswers(footAgain('A'),'A')
  assert.match(forUs.cue[forUs.tone],/우리/)
})

test('발밑 비교는 해설이 없었거나 관측이 부족하거나 장면이 끊기면 그만둔다',()=>{
  assert.ok(!screenAnswers(footAgain(),' ',6))
  for(const change of [
    r=>r.frames[6].state='repeat',
    r=>r.frames[6].state='gap',
    r=>r.frames[6].scene=12,
    r=>r.frames[6].ballReviewed=true,
    r=>r.frames[6].map=true,
    r=>r.frames[10].b[3]='air',
    r=>r.frames[11].b[2]=.1,
    r=>r.frames[11].p.push(person(11,'A',730,240)),
    r=>r.frames[11].p.find(p=>p[0]===2)[1]='A'
  ]){
    const r=footAgain()
    change(r)
    assert.equal(screenAnswers(r),undefined,String(change))
  }
})

function screened(active=true){
  const r=feed()
  for(const f of r.frames) {
    f.p[1]=person(2,'H',730,254)
    f.p[3]=person(6,'A',579,268)
    if(!active){f.b=[]; f.owner=null}
  }
  return r
}

test('화면에서 유니폼 셋의 길목이 겹치면 패스 각도만 묻고 실측이나 차단 성공은 보류한다',()=>{
  const r=screened(), c=at(r,3)
  assert.equal(c.screenReading?.kind,'lane')
  assert.equal(c.screenReading.rival,6)
  assert.deepEqual(c.board.pins.map(p=>p.id),[1,2,6])
  assert.match(c.caution,/사이|길목/)
  assert.match(c.facts.join(' '),/세 선수/)
  assert.doesNotMatch(c.caution,/차단했|막았|소유|전진/)
  assert.ok(c.board.screen && !c.board.owner && !c.board.option)
  assert.equal(c.board.lines.length,1)
  assert.equal(c.watchFor.topic,'패스 길목')
  assert.match(at(r,3,'A').good,/우리/)
  assert.equal(at(r,3,'A').side,'A')
  assert.ok(!at(r,1).screenReading)
  assert.deepEqual(at({...r,frames:r.frames.slice(0,4)},3),c)
})

test('공과 무관한 세 선수의 배치는 요청해야만 보이고 수신자나 공격팀은 정하지 않는다',()=>{
  const r=screened(false),quiet=at(r,5)
  assert.equal(quiet.layout?.screenReading.kind,'between')
  const c=currentSelection(quiet)
  assert.equal(c.passive,true)
  assert.ok(!commentaryClock()(quiet).view)
  assert.ok(!c.board.ball && !c.board.owner && c.board.lines.length===1)
  assert.ok(!c.watchFor)
  assert.match(c.facts.join(' '),/실제.*거리/)
  const frames=soccerMotion(r,empty(),c)
  assert.deepEqual(frames.at(-1).board.lines,c.board.lines)
  assert.equal(at(r,2).layout,undefined)
})

test('길목 비교에는 지속 시간, 세 사람의 안정된 추적과 높이, 발밑 공이 필요하다',()=>{
  for(const change of [
    r=>r.frames[2].p[3]=person(6,'A',579,345),
    r=>r.frames[2].p[3][1]='H',
    r=>r.frames[2].p[3][0]=12,
    r=>r.frames[2].p[3]=person(6,'A',779,260),
    r=>r.frames[2].p[3]=person(6,'A',579,267,30),
    r=>r.frames[2].p.push(person(21,'A',581,267)),
    r=>r.frames[2].b[3]='flow',
    r=>r.frames[2].state='repeat',
    r=>r.frames[2].scene=55
  ]){
    const r=screened()
    change(r)
    assert.notEqual(at(r,3).screenReading?.kind,'lane',String(change))
  }
})

function closeAgain(mode) {
  const start=mode==='recover'||mode==='space'?'out':'in'
  const r=pair(start)
  r.settings.end=r.info.duration=6
  while(r.frames.length<36)r.frames.push({...structuredClone(r.frames.at(-1)),t:+(r.frames.length/6).toFixed(4)})
  for(const [i,f] of r.frames.entries()) {
    if(i<6)continue
    const after=i-5
    const x=300+5*i
    const gap=mode==='recover'?Math.max(75,265-26*after):
      mode==='space'?265:mode==='open'?Math.min(290,70+25*after):70
    f.p[0]=person(1,'H',x,320)
    f.p[3]=person(6,'A',x+gap,324)
  }
  return r
}

test('관중이 본 두 선수의 간격 질문에만 같은 두 사람의 후속 움직임으로 답한다',()=>{
  for(const [mode,expected,message] of [
    ['near','stayedNear',/잠시 더|계속/],['open','spread',/벌어/],
    ['recover','rejoined',/좁|붙/],['space','stayedApart',/남아|유지/]
  ]) {
    const r=closeAgain(mode)
    const v=screenAnswers(r,'A')
    assert.equal(v?.cue.screenReading?.kind,expected,mode)
    const c=v.cue
    assert.equal(c.side,'A')
    assert.equal(c.reply.result,true)
    assert.equal(c.reply.topic,'두 선수의 간격')
    assert.ok(c.board.time>c.reply.at+.6 && c.board.time<=v.shown)
    assert.equal(c.board.screen,true)
    assert.deepEqual(c.board.pins.map(q=>q.id),[6,1])
    assert.deepEqual(c.reply.before.board.pins.map(q=>q.id),[6,1])
    assert.equal(c.board.lines.length,1)
    assert.ok(!c.board.owner && !c.passIds && !c.plan && !c.direction)
    assert.match(c[v.tone],message)
    assert.doesNotMatch(c[v.tone],/성공|미터|확실|패스를 했|돌파했|m\b/)
    assert.match(c.facts.join(' '),/화면/)
    assert.equal(screenAnswers(r,'A',18),undefined)
  }
})

test('두 선수의 후속 비교는 끊긴 추적이나 확대, 가림, 다른 장면을 건너뛰지 않는다',()=>{
  for (const change of [
    f=>f.p.splice(3,1),f=>f.p[3][0]=333,f=>f.p[0][1]='A',
    f=>f.p[3]=person(6,'A',390,410),
    f=>f.p[0]=person(1,'H',335,320,100),
    f=>f.p.push(person(77,'H',397,324)),
    f=>f.scene=18,f=>f.state='repeat',f=>f.state='gap',f=>f.ballReviewed=true
  ]){
    const r=closeAgain('near')
    change(r.frames[7])
    assert.equal(screenAnswers(r),undefined,String(change))
  }
})

test('두 선수의 위치가 계속 잡히면 해설 다음 화면에서도 두 역할이 유지된다',async()=>{
  const {playerLabels}=await import('../../web/watch.mjs')
  const picture={width:1920,height:1080,left:0,top:0}
  const opts={box:picture,media:p=>({picture,point:p.spot}),requested:true}
  for(const change of ['none','gap','cross','hidden','shirt']){
    const place=playerLabels(), r=closeAgain('near')
    const first=at(r,5)
    const entry={cue:first,shown:first.t}
    assert.equal(place(entry,first,opts).length,2)
    const f=r.frames[7]
    if(change==='gap')f.state='gap'
    if(change==='cross')f.p[3]=person(6,'A',321,319)
    if(change==='hidden')f.p.splice(3,1)
    if(change==='shirt')f.p[3][1]='H'
    const c=at(r,9)
    assert.equal(c.wait,'경기장 기준점 부족')
    const expected=change==='none'?2:0
    assert.equal(place(entry,c,opts).length,expected,change)
    assert.equal(place(entry,at(r,11),opts).length,expected,change)
    assert.equal(place(entry,{...at(r,12),soft:false,wait:'경기 외 화면'},opts).length,0)
  }
})

function sideSupport(kind='support'){
  const r=feed()
  for(const [i,f] of r.frames.entries()){
    const x=410+3*i
    const step=Math.min(5,i)
    f.p[0]=person(1,'H',x,286)
    f.b=[x+3,283,.82,'expert']
    f.p[1]=person(2,'H',x+(kind==='closer'?291-25*step:kind==='wider'?125+24*step:169),292)
    f.p[2]=person(5,'H',x-164,kind==='bothSides'?279:158)
    f.p[3]=person(6,'A',kind==='covered'?x+214:130,kind==='covered'?289:302)
    f.p[4]=person(7,'A',665,167)
    f.p[5]=person(8,'A',129,424)
  }
  return r
}
test('공 근처 동료가 양쪽에 있거나 받는 쪽에 이미 상대가 붙은 상황을 나눠 설명한다',()=>{
  for(const mode of ['support','bothSides','covered','closer','wider']){
    const r=sideSupport(mode), q=at(r,5)
    assert.equal(q.screenReading?.kind,mode)
    assert.ok(q.board.screen && !q.passIds && !q.tactics && !q.board.option && !q.board.owner)
    assert.ok(q.facts.some(v=>v.includes('화면')))
    assert.equal(q.board.pins[0].id,1)
    const line=q[q.watchFor.tone]
    assert.match(line,mode==='bothSides'?/양쪽|양옆/:/오른쪽/)
    assert.doesNotMatch(line,/성공|골문|확정|빈 공간|미터|막아 냈|n분/)
    assert.equal(q.watchFor.tone,mode==='covered'?'caution':'good')
    if(mode==='covered')assert.ok(q.board.pins.some(p=>p.id===6))
    if(mode==='bothSides')assert.equal(q.board.pins.length,3)
    if(mode==='closer')assert.match(q.good,/가까|좁/)
    if(mode==='wider')assert.match(q.good,/넓|벌/)
    const other=at(r,5,'A')
    assert.equal(other.side,'A')
    assert.equal(other.watchFor.tone,mode==='covered'?'good':'caution')
    const early=at({...r,frames:r.frames.slice(0,6)},5)
    assert.deepEqual(early,q)
  }
})
test('지원을 말할 때 화면상의 거리, 유니폼, 가림, 화면 경계, 공의 관측이 모호하면 보류한다',()=>{
  for(const edit of [
    f=>f.p[1][1]='A',f=>f.p[1][0]=17,f=>f.p[1]=person(2,'H',602,412),
    f=>f.p.push(person(9,'H',595,292)),f=>f.p[1]=person(2,'H',947,292),
    f=>f.b[3]='flow',f=>f.ballReviewed=true,f=>f.scene=22,f=>f.state='off'
  ]){
    const r=sideSupport()
    edit(r.frames[4])
    assert.ok(!['support','bothSides','covered','closer','wider'].includes(at(r,5).screenReading?.kind),String(edit))
  }
  const avoided=sideSupport()
  for(const f of avoided.frames)f.p[3]=person(6,'A',540,295)
  assert.notEqual(at(avoided,5).screenReading?.kind,'support')
})

test('두 장에서 다른 색이 잡히면 그 선수에 대한 팀 해설만 잠시 보류한다',()=>{
  for(const id of [1,2]){
    const r=sideSupport()
    r.frames[3].kitDoubts=[id]
    assert.equal(at(r,5).screenReading?.kind,'support')
    r.frames[5].kitDoubts=[id]
    const check=at(r,5)
    assert.notEqual(check.screenReading?.kind,'support')
    assert.equal(check.board.players.find(p=>p.id===id).unstable,true)
    assert.ok(!check.board.players.find(p=>p.id===6).unstable)
    if(id===1)assert.ok(!check.screenFoot)
    assert.equal(at(r,10).screenReading?.kind,'support')
    const ed=empty()
    ed.players[id]={name:'골키퍼 후보'}
    assert.notEqual(at(r,5,'',ed).screenReading?.kind,'support')
    ed.players[id].side='H'
    assert.equal(at(r,5,'',ed).screenReading?.kind,'support')
    assert.equal(at(r,5,'',{...empty(),swap:true}).screenReading?.kind,undefined)
  }
  const lingering=sideSupport()
  lingering.frames[3].kitDoubts=[2]
  lingering.frames[4].kitDoubts=[2]
  assert.equal(at(lingering,5).board.players.find(p=>p.id===2).unstable,true)
  assert.equal(at(lingering,6).board.players.find(p=>p.id===2).unstable,false)
  const unrelated=sideSupport()
  for(const f of unrelated.frames)f.kitDoubts=[6,7]
  assert.equal(at(unrelated,5).screenReading?.kind,'support')
})

test('팀 판독이 모호한 선수의 목록은 같은 장면의 추적 번호로만 저장한다',async()=>{
  const {validate}=await import('../web/match.mjs')
  const r=sideSupport()
  r.frames[3].kitDoubts=[1,2]
  assert.doesNotThrow(()=>validate(r))
  for(const bad of [true,'2',[-11],[1,1],[1001],['2'],[{}]]){
    r.frames[3].kitDoubts=bad
    assert.throws(()=>validate(r))
  }
})

function laneShift(away=false, flip=false) {
  const r=feed()
  for(const [i,f] of r.frames.entries()){
    const u=Math.min(i,7)/7
    const x=251+5*i, n=.49-(away?1-u:u)*.31
    f.owner=null
    f.b=[]
    f.p=[
      person(1,'H',x),person(2,'H',x+364),
      person(6,'A',x+364*(flip?1-n:n),282),
      person(5,'H',118,424),person(8,'A',698,145)
    ]
  }
  return r
}

test('두 동료 사이의 한 선수가 한쪽에 가까워지거나 가운데로 멀어지는 변화를 구별한다',()=>{
  for(const [inward,flip] of [[true,false],[true,true],[false,false],[false,true]]){
    const r=laneShift(inward,flip)
    const c=at(r,7)
    const key=inward?'towardMiddle':'towardEdge'
    assert.equal(c.screenReading?.kind,key)
    assert.equal(c.screenReading?.rival,6)
    assert.deepEqual([c.screenReading.a,c.screenReading.b],[1,2])
    assert.equal(c.screenReading.horizontal,flip?1:-1)
    assert.equal(c.board.pins.length,3)
    assert.equal(c.board.lines.length,1)
    assert.match(c.caution||c.next,flip?/오른쪽/:/왼쪽/)
    assert.equal(c.side,'H')
    assert.equal(c.priority,0)
    assert.ok(c.board.screen && !c.passIds && !c.tactics && !c.board.owner && !c.board.ball)
    assert.equal(at(r,7,'A').side,'A')
    assert.match(at(r,7,'A').caution||at(r,7,'A').good||at(r,7,'A').next,/우리 선수/)
    const partial={...r,frames:r.frames.slice(0,8)}
    assert.deepEqual(at(partial,7),c)
    const values=soccerMotion(r,empty(),c)
    assert.ok(values.length>=7 && values.at(-1).board.lines?.length)
    assert.equal(at(r,3).screenReading?.kind,undefined)
  }
})

test('한 명이라도 가려지거나 잠깐 중앙에 보일 때 세 선수의 이동을 단정하지 않는다',()=>{
  for(const modify of [
    f=>f.p.splice(2,1), f=>f.p[2][1]='H',
    f=>f.p[2]=person(6,'A',386,193),f=>f.p[2]=person(6,'A',625),
    f=>f.p[0][0]=11,f=>f.p.push(person(7,'H',409,281)),
    f=>f.scene=3,f=>f.state='gap',f=>f.map=true,f=>f.ballReviewed=true,
  ]){
    const r=laneShift()
    modify(r.frames[3])
    assert.notEqual(at(r,7).screenReading?.kind,'towardEdge',String(modify))
  }
  const flags=laneShift()
  flags.frames[4].kitDoubts=[6]
  flags.frames[6].kitDoubts=[6]
  assert.notEqual(at(flags,7).screenReading?.kind,'towardEdge')
  const pan=laneShift()
  for(const [i,f] of pan.frames.entries())f.p[2]=person(6,'A',430+5*i)
  assert.equal(at(pan,7).screenReading?.kind,undefined)
})

test('세 사람의 위치를 켜면 가운데 역할 하나와 발밑 세 곳을 표시하고, 한 명이 빠지면 같이 지운다',async()=>{
  const {playerLabels,playerFeet}=await import('../../web/watch.mjs')
  const picture={left:0,top:0,width:1152,height:648}
  const options={box:picture,media:who=>({picture,point:who.spot}),brief:true,requested:true}
  for(const lost of [null,1,2,6,'swap','kit','scene']){
    const r=laneShift(), first=at(r,7)
    const place=playerLabels(), entry={cue:first,shown:first.t}
    const initial=place(entry,first,options)
    assert.equal(initial.length,3)
    assert.equal(playerFeet(first,first,initial).length,3)
    assert.deepEqual(initial.filter(p=>!p.ringOnly).map(p=>p.note.id),[6])
    const f=r.frames[8]
    if(typeof lost==='number')f.p=f.p.filter(p=>p[0]!==lost)
    if(lost==='swap')f.p[2][1]='H'
    if(lost==='kit'){f.kitDoubts=[2];r.frames[9].kitDoubts=[2]}
    if(lost==='scene')f.scene=2
    assert.equal(place(entry,at(r,10),options).length,lost?0:3,String(lost))
    assert.equal(place(entry,at(r,12),options).length,lost?0:3,String(lost))
  }
})

test('화면 위치 해설은 같은 장면의 처음과 현재를 따로 보관한다',()=>{
  for (const r of [laneShift(),pair(),sideSupport('wider')]){
    const i=r.frames.findIndex((f,i)=>['towardEdge','closing','wider'].includes(at(r,i)?.screenReading?.kind))
    const c=at(r,i)
    const first=c.imageBefore
    assert.equal(first?.board.time,c.screenReading.since)
    assert.ok(first.board.screen && first.scene===c.scene && first.board.time<c.board.time)
    assert.deepEqual(first.board.pins.map(p=>p.id),c.board.pins.map(p=>p.id))
    assert.equal(first.board.lines.length,1)
    assert.equal(c.board.lines.length,1)
    assert.notDeepEqual(first.board.lines,c.board.lines)
    assert.ok(!first.approach && !first.reply && !first.board.option)
    const snapshot=structuredClone(first)
    for(const q of r.frames)q.p[0][3]+=200
    assert.deepEqual(first,snapshot)
  }
  assert.ok(!at(sideSupport(),6).imageBefore)
})

test('같은 번호가 심판·골키퍼이거나 색이 반복해 달라지면 최근 역할이 불분명한 동안 거리를 해설하지 않는다',()=>{
  const unstable=(r,i,ed)=>at(r,i,'',ed).board.players.find(p=>p.id===2).unstable
  for(const role of ['ref','keeper']){
    const r=sideSupport()
    r.frames[0].p[1][2]=role
    r.frames[0].p[1][1]='?'
    assert.equal(unstable(r,5),true)
    assert.notEqual(at(r,5).screenReading?.kind,'support')
    assert.equal(unstable(r,16),false)
    const ed=empty()
    ed.players[2]={side:'H'}
    assert.equal(unstable(r,5,ed),false)
    r.frames[0].scene=8
    assert.equal(unstable(r,5),false)
  }
  const r=sideSupport()
  for(const i of [0,3,6])r.frames[i].kitDoubts=[2]
  assert.equal(unstable(r,5),false)
  assert.equal(unstable(r,7),true)
  assert.equal(unstable(r,18),false)
})

function alongside(mode='near') {
  const r=feed()
  r.settings.end=r.info.duration=6
  while(r.frames.length<36)r.frames.push({...structuredClone(r.frames.at(-1)),t:+(r.frames.length/6).toFixed(4)})
  for(const [i,f] of r.frames.entries()){
    const zoom=mode==='zoom'?1+i*.03:1
    const pan=mode==='pan'?-12:-6
    const travel=['pan','zoom'].includes(mode)?0:12*Math.min(i,6)
    function who(id,side,x,y){
      return person(id,side,480+pan*i+(x-480)*zoom,270+(y-270)*zoom,64*zoom)
    }
    f.p=[
      who(1,'H',380+travel,305),
      who(6,'A',448+(mode==='one'?0:travel)+(mode==='open'?Math.max(0,i-5)*17:0),310),
      who(2,'H',300,175),
      who(3,'H',192,224),
      who(7,'A',705,185),
      who(8,'A',826,151)
    ]
    f.owner=null
    f.b=[]
  }
  return r
}

test('나란히 움직이는 두 선수는 다른 유니폼 세 개 이상과의 상대 이동을 확인한다',async()=>{
  const r=alongside()
  const c=at(r,5,'A')
  assert.equal(c.screenReading?.kind,'shadow')
  assert.equal(c.side,'A')
  assert.deepEqual(c.board.pins.map(p=>p.id),[6,1])
  assert.deepEqual(c.screenReading.reference,[2,3,7,8])
  assert.equal(c.screenReading.horizontal,1)
  assert.match(c.next,/나란히|두 선수/)
  assert.match(c.next,/\?$/)
  assert.match(c.facts.join(' '),/다른 선수 4명/)
  assert.equal(c.imageBefore.board.time,0)
  assert.equal(c.imageBefore.board.lines.length,1)
  assert.equal(c.board.lines.length,1)
  assert.equal(c.board.ball,null)
  assert.ok(!c.direction && !c.passIds && !c.board.option && !c.plan && !c.board.owner)
  assert.ok(!at(r,4,'A').screenReading)
  const {playerPointers}=await import('../../web/watch.mjs')
  assert.equal(playerPointers(c,at(r,10,'A')).length,2)
  r.frames[8].p.splice(1,1)
  assert.equal(playerPointers(c,at(r,10,'A')).length,0)
})

test('나란히 뛰는 듯한 화면 이동이나 확대, 가림, 교차, 기준이 부족한 장면은 보류한다',()=>{
  for(const mode of ['pan','zoom','one'])
    assert.notEqual(at(alongside(mode),5).screenReading?.kind,'shadow',mode)
  for(const change of [
    f=>f.p.splice(0,1), f=>f.p[0][0]=54, f=>f.p[1][1]='H',
    f=>f.p.splice(2,2), f=>f.p[0]=person(1,'H',501,309),
    f=>f.p.push(person(45,'A',394,306)), f=>f.p[0]=person(1,'H',397,420),
    f=>f.scene=99, f=>f.map=true, f=>f.state='gap', f=>f.ballReviewed=true
  ]){
    const r=alongside()
    change(r.frames[2])
    assert.notEqual(at(r,5).screenReading?.kind,'shadow',String(change))
  }
  const r=alongside()
  r.frames[1].kitDoubts=[1]
  r.frames[3].kitDoubts=[1]
  assert.notEqual(at(r,5).screenReading?.kind,'shadow')
})

test('나란히 간 두 선수가 벌어졌는지 추적이 이어질 때만 답한다',()=>{
  for(const [mode,kind,message] of [['near','stayedNear',/나란히|계속/],['open','spread',/벌어/]]){
    const r=alongside(mode)
    const v=screenAnswers(r)
    assert.equal(v?.cue.screenReading?.kind,kind)
    assert.equal(v.cue.reply.at,r.frames[5].t)
    assert.match(v.cue[v.tone],message)
    assert.doesNotMatch(v.cue[v.tone],/돌파|따돌렸|제쳤|패스했/)
    assert.equal(screenAnswers(r,'',17),undefined)
    r.frames[7].scene=3
    assert.equal(screenAnswers(r),undefined)
  }
})

test('둘과 떨어진 공이 계속 보일 때만 시선을 옮기자고 한다',()=>{
  const r=alongside()
  for(const f of r.frames)f.b=[809,399,.5,'expert']
  const c=at(r,5)
  assert.equal(c.screenReading?.kind,'shadow')
  assert.match(c.next,/공 말고|공에서/)
  assert.match(c.facts.join(' '),/공.+화면/)
  assert.doesNotMatch(c.next+c.phase,/뛰|달리|나란히 가|맨마킹|전담/)
  for(const other of [[],[808,392,.24,'expert'],[819,390,.6,'flow'],[419,355,.6,'expert']]){
    r.frames[4].b=other
    const q=at(r,5)
    assert.equal(q.screenReading?.kind,'shadow')
    assert.doesNotMatch(q.next,/공|달리|전담/)
  }
})

function supportShape(lower=false,bySide=false) {
  const r=feed()
  for(const [i,f] of r.frames.entries()) {
    const x=3*i
    f.p=[person(1,'H',208+x),person(2,'H',610+x),person(3,'H',434+x,lower?350:210),
      person(4,'A',(bySide?255:357)+x,274),person(5,'A',764+x,155)]
    f.b=[]
    f.owner=null
  }
  return r
}
test('경기장 선이나 공이 없어도 양쪽 동료 사이의 상대와 비스듬히 선 세 번째 동료를 함께 짚는다',()=>{
  for(const lower of [false,true]) {
    const r=supportShape(lower)
    assert.notEqual(at(r,5).screenReading?.kind,'angle')
    const c=at(r,6)
    assert.equal(c.screenReading?.kind,'angle')
    assert.equal(c.side,'H')
    assert.equal(c.screenReading.mate,3)
    assert.equal(c.screenReading.rival,4)
    assert.equal(c.screenReading.vertical,lower?1:-1)
    assert.deepEqual(c.board.pins.map(q=>q.id),[3,1,2])
    assert.match(c.good,lower?/아래쪽/:/위쪽/)
    assert.match(c.good,/삼각형/)
    assert.match(c.facts.join(' '),/T4/)
    assert.match(c.guide,/원근/)
    assert.ok(!c.passIds && !c.board.option && !c.board.owner && !c.direction)
    const byId=id=>c.board.players.find(p=>p.id===id).xy
    assert.deepEqual(c.board.lines,[[byId(1),byId(3),byId(2),byId(1)]])
    assert.deepEqual(soccerMotion(r,empty(),c).at(-1).board.lines,c.board.lines)
    assert.equal(at(r,6,'A').side,'A')
    assert.match(at(r,6,'A').caution,/꼭짓점|삼각형/)
  }
})
test('겹친 선수, 뒤바뀐 팀, 누락, 평평한 대형, 발 위치가 먼 상대는 화면 삼각형 해설에 쓰지 않는다',()=>{
  for(const change of [
    f=>{f.p[2][1]='A'},f=>{f.p[2][6]=276},f=>{f.p[3][6]=339},
    f=>{f.p.shift()},f=>{f.p[2][2]='ref'},f=>{f.scene=2},
    f=>{f.p[1][0]=95},f=>{f.p[2]=person(3,'H',202,280)}
  ]){
    const r=supportShape()
    change(r.frames[4])
    assert.notEqual(at(r,6).screenReading?.kind,'angle',String(change))
  }
  const r=supportShape()
  for(const f of r.frames)f.kitDoubts=[3]
  assert.notEqual(at(r,6).screenReading?.kind,'angle')
})

function surrounded(){
  const r=feed()
  for(const f of r.frames){
    const x=f.b[0]-9
    f.p[4]=person(7,'A',x-106,286)
  }
  return r
}

test('양옆의 상대가 함께 보일 때 짧게 내주는 쪽과 압박을 나눠 맡을 쪽의 선택을 제시한다',()=>{
  const r=surrounded()
  assert.notEqual(at(r,1).screenReading?.kind,'squeeze')
  const c=at(r,2)
  assert.equal(c.screenReading.kind,'squeeze')
  assert.equal(c.side,'H')
  assert.deepEqual(c.board.pins.map(p=>p.id),[1,7,6])
  assert.deepEqual(c.duel.map(q=>q.side),['H','A'])
  assert.match(c.caution,/양옆/)
  assert.match(c.next,/동료/)
  assert.equal(c.watchFor.tone,'caution')
  assert.doesNotMatch(JSON.stringify(c),/\dm|공을 빼앗|포위 성공|점유 확정/)
  const pressure=at(r,2,'A')
  assert.equal(pressure.side,'A')
  assert.equal(pressure.watchFor.tone,'good')
  assert.match(pressure.good,/양옆/)
  assert.match(pressure.caution,/뒤|같이/)
  assert.equal(commentaryClock()(pressure,true,'all').view.tone,'good')
  assert.deepEqual(at({...r,frames:r.frames.slice(0,3)},2),c)
})

test('깊이가 다른 수비나 한쪽에 몰린 선수, 약한 공 단서로 양쪽 압박을 만들지 않는다',()=>{
  for(const edit of [
    f=>f.p[4][1]='H',f=>f.p[4][0]=18,f=>f.p[4]=person(7,'A',260,354),
    f=>f.p[4]=person(7,'A',536,280),f=>f.p[4]=person(7,'A',290,280,39),
    f=>f.p.push(person(10,'A',300,283)),f=>f.p[4]=person(7,'A',185,288),
    f=>f.owner=6,f=>f.b[2]=.21,f=>f.b[3]='flow',f=>f.ballReviewed=true,
    f=>f.scene=2,f=>f.state='close',f=>f.map=true
  ]){
    const r=surrounded()
    edit(r.frames[1])
    assert.notEqual(at(r,2).screenReading?.kind,'squeeze',String(edit))
  }
  const r=surrounded()
  for(const f of r.frames) f.kitDoubts=[7]
  assert.notEqual(at(r,2).screenReading?.kind,'squeeze')
})

test('추적 번호가 가림 뒤 다른 유니폼으로 돌아오면 곧바로 팀 단서를 붙이지 않는다',()=>{
  const r=surrounded()
  for(const i of [2,3])r.frames[i].p.splice(4,1)
  r.frames[4].kitDoubts=[7]
  const unstable=(i,ed)=>at(r,i,'',ed).board.players.find(p=>p.id===7).unstable
  assert.equal(unstable(4),true)
  assert.equal(unstable(6),true)
  assert.equal(unstable(10),false)
  assert.notEqual(at(r,5).screenReading?.kind,'squeeze')
  const ed=empty()
  ed.players[7]={side:'A'}
  assert.equal(unstable(6,ed),false)
  assert.equal(at(r,5,'',ed).screenReading?.kind,'squeeze')
  // The first appearance may predate the start of reliable team data.
  for(const i of [0,1])r.frames[i].scene=9
  assert.equal(unstable(6),true)
  for(const i of [2,3])r.frames[i].scene=9
  assert.equal(unstable(6),false)
})

test('양옆 중 한쪽이 계속 더 가까워 보일 때만 붙을 쪽과 길목을 맡을 쪽을 짚는다',()=>{
  for(const sign of [-1,0,1]) {
    const r=surrounded()
    for(const f of r.frames) {
      const x=f.b[0]-9
      f.p[3]=person(6,'A',x+(sign<0?140:60),281)
      f.p[4]=person(7,'A',x-(sign>0?140:60),281)
    }
    const c=at(r,3)
    assert.equal(c.screenReading.kind,'squeeze')
    assert.equal(c.screenReading.nearer,sign)
    const d=at(r,3,'A')
    if(sign){
      const near=sign<0?'왼쪽':'오른쪽'
      assert.ok(c.caution.includes(near))
      assert.ok(d.next.includes(near))
      assert.match(d.next,/길목/)
      r.frames[2].p[3]=person(6,'A',xcoord(r.frames[2])+82,281)
      r.frames[2].p[4]=person(7,'A',xcoord(r.frames[2])-82,281)
      assert.equal(at(r,3).screenReading.nearer,0)
    }else assert.doesNotMatch(d.next,/왼쪽|오른쪽/)
  }
  function xcoord(f){return f.b[0]-9}
})

function bothGaps(open=true,scale=()=>1) {
  const r=laneShift()
  for(const [i,f] of r.frames.entries()){
    const t=Math.min(1,i/7),z=scale(t)
    const mid=405+i*4, half=91+67*(open?t:1-t)
    f.p[0]=person(1,'H',mid-half*z,280,64*z)
    f.p[1]=person(2,'H',mid+half*z,280,64*z)
    f.p[2]=person(6,'A',mid,282,64*z)
  }
  return r
}
test('상대 한 명을 사이에 두고 양쪽이 함께 가까워지거나 벌어질 때 세 사람의 전후 위치를 보여 준다',()=>{
  for(const open of [true,false]){
    const r=bothGaps(open)
    const c=at(r,7)
    assert.equal(c.screenReading?.kind,open?'bothWider':'bothCloser')
    assert.deepEqual(c.board.pins.map(p=>p.id),[6,1,2])
    assert.deepEqual(c.imageBefore.board.pins,c.board.pins)
    assert.notDeepEqual(c.imageBefore.board.lines,c.board.lines)
    assert.equal(c.start,0)
    assert.equal(c.imageBefore.board.time,0)
    assert.equal(c.side,'H')
    assert.equal(c.priority,0)
    assert.ok(c.board.screen && !c.passIds && !c.board.owner && !c.board.ball)
    assert.match(c.next||c.good,open?/벌어|넓어/:/좁아/)
    const reverse=at(r,7,'A')
    assert.equal(reverse.side,'A')
    assert.match(reverse.caution,/우리 선수/)
    assert.equal(at({...r,frames:r.frames.slice(0,8)},7).key,c.key)
    assert.notEqual(at(r,5).key,c.key)
  }
})

test('한쪽만 바뀌거나 카메라와 함께 세 사람 크기만 바뀔 때 양쪽 틈 변화를 지어내지 않는다',()=>{
  for(const change of [
    (f,i)=>{f.p[1]=person(2,'H',405+i*4+160)},
    (f,i)=>{const z=1+i*.036;f.p.splice(0,3,person(1,'H',400-186*z,280,64*z),person(2,'H',400+186*z,280,64*z),person(6,'A',400,280,64*z))},
    (f,i)=>{const z=1-i*.032;f.p.splice(0,3,person(1,'H',400-167,280,64*z),person(2,'H',400+167,280,64*z),person(6,'A',400,280,64*z))},
    (f,i)=>{if(i===3)f.p[2][1]='H'},
    (f,i)=>{if(i===3)f.scene=4},
    (f,i)=>{if(i===3)f.p[0][0]=21},
    (f,i)=>{if(i===4||i===5)f.kitDoubts=[2]},
    (f,i)=>{if(i===3)f.ballReviewed=true},
    (f,i)=>{if(i===3)f.p[2]=person(6,'A',408,342)}
  ]){
    const r=bothGaps()
    r.frames.slice(0,8).forEach(change)
    assert.ok(!['bothWider','bothCloser'].includes(at(r,7).screenReading?.kind),String(change))
  }
})

test('전반 정지 시계 뒤 보정 전 화면도 공이 움직이면 재개하며 대기 중 위치는 이월하지 않는다',()=>{
  for(const mode of ['play','pan','zoom','ghost','single']){
    const r=afterGoal(mode)
    r.events=[]
    for(const f of r.frames){
      f.period='전반'
      f.clockAt=Math.min(4,Math.floor(f.t))
      f.clock='00:0'+Math.max(3-f.clockAt,0)
    }
    const ed=empty(), read=soccerReader()
    assert.equal(read(r,ed,5).wait,'전반 재개 확인 중')
    const c=read(r,ed,7.16)
    if(mode==='play'){
      assert.ok(c.board?.screen)
      assert.ok(c.screenPositions.length && c.screenPositions.every(q=>q.t>=6.8333))
    }else assert.equal(c.wait,'전반 재개 확인 중',mode)
  }
})

test('보정이 풀려도 같은 카메라에서 직전에 반복된 유니폼 충돌을 기억한다',()=>{
  for(const boundary of ['mapped','cut','skip','manual']){
    const r=bothGaps()
    for(const [i,f] of r.frames.entries()){
      const t=(i-9)/7
      if(i<9){
        f.map=true
        if(i>=1&&i<=6)f.kitDoubts=[1]
        if(boundary==='cut')f.scene=2
      }
      const half=91+67*Math.min(1,Math.max(0,t))
      f.p[0]=person(1,'H',430-half)
      f.p[1]=person(2,'H',430+half)
      f.p[2]=person(6,'A',430)
      if(f.map)for(const p of f.p)p.push(p[3]/10,p[6]/10)
    }
    const ed=empty()
    if(boundary==='manual')ed.players[1]={side:'H'}
    if(boundary==='skip')ed.skip=[[1.1,1.35]]
    const frame=at(r,16,'',ed)
    assert.equal(frame.screenReading?.kind==='bothWider',boundary!=='mapped',boundary)
    assert.equal(!!at(r,9,'',ed).board.players.find(p=>p.id===1)?.unstable,boundary==='mapped',boundary)
  }
})

test('두 장 이상 놓쳤던 번호가 돌아오는 첫 화면을 간격 변화의 출발점으로 쓰지 않는다',()=>{
  const r=bothGaps()
  const feed=structuredClone(r.frames.slice(0,3))
  for(const f of feed.slice(1))f.p.splice(0,1)
  r.frames.unshift(...feed)
  r.frames.forEach((f,i)=>f.t=+(i/6).toFixed(4))
  assert.notEqual(at(r,10).screenReading?.kind,'bothWider')
  assert.equal(at(r,11).screenReading?.kind,'bothWider')
  assert.ok(at(r,11).start>=r.frames[4].t)
})

test('화면 전환 표시의 형식을 확인하고 일반 화면의 좌표 비교도 재개 때 새로 시작한다',async()=>{
  const {validate}=await import('../web/match.mjs')
  const r=afterGoal()
  r.events=[]
  for(const f of r.frames){delete f.clockAt;delete f.clock}
  r.frames[13].broadcastWipe='yes'
  assert.throws(()=>validate(r))
  r.frames[13].broadcastWipe=true
  r.frames[36].broadcastWipe=true
  assert.doesNotThrow(()=>validate(r))
  assert.match(at(r,27).wait,/리플레이/)
  const back=at(r,37)
  assert.ok(back.board.screen)
  assert.ok(back.screenPositions.every(p=>p.t>=6))
})

function mates(mode) {
  const r=closeAgain(mode)
  for(const f of r.frames)f.p[3][1]='H'
  return r
}

test('공이 보이지 않을 때 같은 팀 두 선수의 좌우 간격으로 펼치고 좁히는 움직임을 설명한다',()=>{
  for(const [mode,kind,tone,verb] of [
    ['near','mateClosing','caution',/좁|한쪽/],['space','mateWidening','good',/벌어|넓/]
  ]) {
    const r=mates(mode)
    const c=at(r,5,'H')
    assert.equal(c.screenReading?.kind,kind)
    assert.match(c[tone],verb)
    assert.match(c[tone],/화면/)
    assert.deepEqual(c.board.pins.map(p=>p.id),[1,6])
    assert.ok(c.board.pins.every(p=>p.title!=='상대'))
    assert.ok(c.imageBefore.board.time<c.at)
    assert.match(c.facts.join(' '),/좌우 간격/)
    assert.ok(!c.board.ball && !c.board.owner && !c.board.option && !c.direction)
    assert.notEqual(at(r,5,'A').screenReading?.kind,kind)
    assert.doesNotMatch(c[tone],/성공|공격권|드리블|패스를 했|미터|m\b/)
  }
})

test('지나간 같은 팀 간격 질문에는 같은 두 선수가 계속 보일 때만 답한다',()=>{
  for(const [mode,expected] of [
    ['open',/다시 벌/],['near',/그대로|계속|나란히/],
    ['recover',/좁|다시 붙/],['space',/유지|남아/]
  ]) {
    const r=mates(mode)
    const v=screenAnswers(r,'H',5)
    assert.equal(v?.cue.reply.topic,'동료 사이의 간격',mode)
    assert.match(v.cue[v.tone],expected)
    assert.equal(v.cue.reply.before.board.time,r.frames[5].t)
    const broken=mates(mode)
    broken.frames[7].p[3][1]='A'
    assert.notEqual(screenAnswers(broken,'H',5)?.cue.reply.at,r.frames[5].t)
  }
})

test('같은 편이라도 카메라 이동, 등번호 겹침, 키만 바뀐 착시, 유니폼 전환은 제외한다',()=>{
  const constant=pair('pan'),zoom=pair('zoom'),shrink=pair('pan')
  for(const [i,f] of shrink.frames.entries()) {
    f.p[0]=person(1,'H',260,320,75-i*3)
    f.p[3]=person(6,'H',426,324,75-i*3)
  }
  for(const r of [constant,zoom,shrink]) {
    for(const f of r.frames)f.p[3][1]='H'
    assert.doesNotMatch(at(r,5,'H').key||'',/mate-/)
  }
  for (const change of [
    f=>f.p[3][1]='A', f=>f.p.splice(3,1), f=>f.state='gap',
    f=>f.p.push(person(99,'A',f.p[3][3]+14,324)),
    f=>f.scene=4, f=>f.ballReviewed=true
  ]) {
    const r=mates('space')
    change(r.frames[2])
    assert.notEqual(at(r,5,'H').screenReading?.kind,'mateWidening')
  }
})

test('두 동료의 비교 시작 전 바로 겹쳤던 상대가 사라지면 옷 색을 신뢰하지 않는다',()=>{
  const r=mates('space')
  // Only the picture immediately before the comparison is ambiguous.
  r.frames[0].p.push(person(91,'A',305,326))
  assert.notEqual(at(r,6,'H').screenReading?.kind,'mateWidening')
  const recovered=mates('space')
  assert.equal(at(recovered,6,'H').screenReading?.kind,'mateWidening')
})

test('공이 안 보이는 장면의 예상은 화면 간격만, 공이 다시 보이면 주변의 색만 비교한다',async()=>{
  const {nextChoice}=await import('../../web/watch-choice.mjs')
  for (const [r,i,expected,words] of [
    [closeAgain('recover'),5,0,/좁아/],[closeAgain('space'),5,1,/틈/],
    [mates('near'),5,0,/가까/],[mates('open'),5,1,/벌어/],
    [footAgain(),2,0,/같은 색/]
  ]) {
    const play=commentaryClock(), reader=soccerReader(), choice=nextChoice(),ed=empty()
    const start=r.frames[i].t
    let answer
    for (const f of r.frames.slice(i)) {
      const c=reader(r,ed,f.t),frame=play(c)
      choice.update(c,frame)
      if(f.t===start) {
        assert.ok(choice.choose(expected,f.t),c.key)
        assert.match(choice.display().options[expected],words)
      }else if(frame.view?.cue.reply) {
        answer=choice.display()
        break
      }else assert.equal(choice.display()?.actual,undefined)
    }
    assert.ok(answer?.agrees,JSON.stringify(answer))
    assert.equal(answer.actual,expected)
    assert.doesNotMatch(answer.options.join(' '),/패스|탈취|드리블|성공|소유/)
  }
})

async function offered(r,i,j,edit) {
  const {nextChoice}=await import('../../web/watch-choice.mjs')
  const play=commentaryClock(),reader=soccerReader(),choice=nextChoice(),ed=empty()
  let original
  for(let ix=i;ix<=j;ix++){
    const c=reader(r,ed,r.frames[ix].t)
    if(ix!==i)edit?.(c,ix)
    choice.update(c,play(c))
    if(ix===i)original=choice.display()
    if(ix===j)return {choice,original,t:c.t}
  }
}

test('두 사람을 계속 보거나 공을 기다리는 동안 질문을 지우지 않아 생각할 시간을 준다',async()=>{
  for(const [r,i,j] of [[closeAgain('space'),5,10],[closeAgain('near'),5,9],[footAgain(),2,7]]) {
    const {choice,original,t}=await offered(r,i,j)
    assert.ok(original)
    assert.equal(choice.display()===original,true,original.kind)
    assert.ok(t-original.asked>.55)
    assert.equal(choice.choose(0,t),true)
  }
})

test('다른 발 앞에 공이 보이기 시작하거나 간격 비교가 끊기면 더는 답을 고를 수 없다',async()=>{
  const cases=[
    [footAgain(),2,9],
    [closeAgain('recover'),5,12],
    [closeAgain('space'),5,10,(c,ix)=>{if(ix===7)c.screenPositions.at(-1).people=[]}],
    [footAgain(),2,7,(c,ix)=>{if(ix===4)c.screenPositions.at(-1).near=98}],
    [closeAgain('space'),5,10,(c,ix)=>{if(ix===7)c.board.players.find(p=>p.id===6).unstable=true}]
  ]
  for(const [r,i,j,edit] of cases) {
    const {choice,original,t}=await offered(r,i,j,edit)
    assert.ok(original)
    assert.equal(choice.choose(0,t),false,original.kind+' '+j+' '+String(edit))
    assert.equal(choice.history().length,0)
  }
})
