import test from 'node:test'
import assert from 'node:assert/strict'
import { diamondWatch } from '../public/diamond-watch.mjs'
import { watchExamples } from '../public/watch-examples.mjs'

test('타석 실측 · 스윙과 출발은 확인 뒤에만 보이고 가상 점수가 먼저 바뀌지 않는다', () => {
  const read = diamondWatch(watchExamples.practice)
  const swing = read(4.3)
  assert.match(swing.phase, /스윙/)
  assert.match(swing.guide, /배트|스윙/)
  assert.match(read(6.1).guide, /1루/)
  assert.deepEqual(swing.board.players.map(p=>p.label),['타자','포수','투수'])
  const run = read(6.35)
  const batter = run.board.players.find(p=>p.id==='batter')
  assert.equal(batter.label,'타자 주자')
  assert.equal(batter.side, 'home')
  assert.ok(run.board.moves.some(line=>line.length>1))
  assert.ok(run.board.players.some(p=>!p.side && p.label==='역할 미확인'))
  assert.deepEqual(run.board.pins.map(p=>p.id),['batter'])
  assert.match(run.situation,/9회말.*2루 주자/)
  assert.equal(read(8.5).situation.includes('2루 주자'),false)
  assert.doesNotMatch(JSON.stringify(read(4.2)),/스윙 후 타자 출발|주루 성공/)
  assert.match(read(6.1).phase, /출발/)
  assert.deepEqual(read(7.9).score,[2,2])
  assert.notDeepEqual(read(8.4).score, [2,4])
  assert.deepEqual(read(8.5).score,[2,4])
  assert.deepEqual(read(1).score,[2,2])
  assert.doesNotMatch(JSON.stringify(read(4.2)),/스윙 후 타자 출발|홈런|세이프/)
  assert.match(read(1).state, /2루/)
})

test('야구 · 광고, 정지, 수동 제외와 검토 구간을 가로지르는 해설은 재개하지 않는다', () => {
  for (const kind of ['advert', 'manual','review','frozen','channelBreak','intermission','panel']) {
    const record = { ...watchExamples.practice, spans:[{ start:4200, end:4700,kind }] }
    const read = diamondWatch(record)
    assert.ok(read(4.4).wait)
    assert.ok(!read(4.4).board)
    assert.doesNotMatch(JSON.stringify(read(4.8)),/투구와 스윙/)
  }
})

test('야구 · 점수판 없는 투구 예시에서 이동을 읽되 투구 결과나 중복 투구를 선언하지 않는다', () => {
  const read = diamondWatch(watchExamples.pitching)
  const pitch = read(3.5)
  assert.match(pitch.phase,/투구/)
  assert.ok(!pitch.score)
  assert.ok(pitch.facts.some(v => v.includes('공')))
  assert.ok(read(10.1).wait)
})

test('타자 첫발을 후속 주루에 반복하지 않고 점수와 종료 자막은 각각 확인된 뒤에만 해설한다',()=>{
 const sample = watchExamples.practice
 const read=diamondWatch(sample)
 const start=read(6.2)
 assert.match(start.good,/스윙/)
 assert.doesNotMatch(start.good,/안타|치고 나서|타구|홈런/)
 assert.equal(start.priority,2)
 const pending=read(8.4)
 assert.deepEqual(pending.score,[2,2])
 assert.doesNotMatch(pending.phase,/득점|리드|앞서|종료|출발/)
 const update=read(8.5)
 assert.deepEqual(update.score,[2,4])
 assert.equal(update.at,8.5)
 assert.equal(update.priority,3)
 assert.match(update.phase,/리드|점 추가/)
 assert.match(update.good,/2점/)
 assert.doesNotMatch(JSON.stringify(update),/끝내기|홈런|한이준.*타점/)
 assert.ok(update.tags.includes('가상 자막'))
 assert.doesNotMatch(read(12.49).phase,/종료|타자 출발/)
 const end=read(12.5)
 assert.match(end.phase,/종료/)
 assert.match(end.good,/해솔/)
 assert.equal(end.at,12.5)
 assert.doesNotMatch(JSON.stringify(read(7.1)),/종료|2점 추가/)
 const noBoard=diamondWatch({...sample,spans:[],graphics:[],events:[],counts:[]})
 const follow=noBoard(10.5)
 assert.doesNotMatch(follow.phase,/출발/)
 assert.match(follow.phase,/주루|이동/)
 assert.ok(!follow.score&&!follow.good)
})

test('반복 투구로 확인되면 자막이 남아 있어도 플레이 해설은 끊긴다',()=>{
 const read=diamondWatch({...watchExamples.practice,actions:watchExamples.pitching.actions})
 assert.doesNotMatch(read(9.99).wait || '',/반복/)
 assert.match(read(10).wait,/반복/)
 assert.ok(!read(10.1).phase)
 assert.ok(!read(10.1).board)
})

test('점수 정정이나 광고를 끼고 있는 점수 차이를 새 득점으로 발표하지 않는다',()=>{
 const d=watchExamples.practice
 const correction=diamondWatch({...d,events:[d.events[0],{...d.events[1],home:1}]})
 assert.doesNotMatch(correction(8.5).phase||'',/리드|점 추가|득점/)
 const cut=diamondWatch({...d,spans:[d.spans[0],{...d.spans[1],end:7100},{start:7100,end:7950,kind:'advert'},...d.spans.slice(2)]})
 assert.equal(cut(7.4).wait,'광고')
 assert.doesNotMatch(cut(8.5).phase||'',/리드|득점|점 추가/)
})

test('야구 맞대결은 기록에 남은 주자와 아웃 수로 양쪽의 다음 선택을 제시한다',()=>{
  const read=diamondWatch(watchExamples.practice)
  const duel=read(6.35).duel
  assert.deepEqual(duel.map(x=>x.side),['home','away'])
  assert.match(duel[0].why,/2루/)
  assert.match(duel[1].why,/아웃|세 번째/)
  assert.equal(read(12.5).duel,undefined)
  assert.equal(diamondWatch(watchExamples.pitching)(4).duel,undefined)
})

test('정수 구속 자막 두 개의 반올림 오차까지 빼고도 10km/h가 바뀌어야 완급 변화로 짚는다',async()=>{
  const {pitchReading:radar,pitchMix}=await import('../public/watch-pitches.mjs')
  const a=radar('mph',93,'FF')
  assert.equal(a.speed,150)
  assert.equal(a.type,'포심 패스트볼')
  assert.equal(radar('mph',100,'FF'),undefined)
  assert.equal(radar('other',128),undefined)
  assert.equal(radar('kmh',145.7),undefined)
  assert.equal(pitchMix([a]),undefined)
  const from=value=>pitchMix([a,radar('mph',value,'SL')])
  assert.equal(from(87).difference,-10)
  assert.equal(from(87).varied,false)
  assert.equal(from(86).varied,false)
  assert.equal(from(85).varied,true)
  const to=value=>pitchMix([radar('kmh',137),radar('kmh',value)])
  assert.equal(to(147).varied,false)
  assert.equal(to(148).varied,true)
  assert.equal(pitchMix([a,radar('kmh',139)]).varied,false)
  assert.equal(pitchMix([a,radar('kmh',138)]).varied,true)
  assert.equal(pitchMix([a,a,radar('mph',91,'FF')]).repeated,3)
  const unknown=radar('mph',91,'FS')
  assert.equal(unknown.type,undefined)
  assert.equal(pitchMix([a,unknown,a]).repeated,1)
  assert.equal(pitchMix([unknown,unknown]).repeated,0)
})

test('관전 복기는 확인된 동작 안에서만 보정 경로를 만들고 원래 정지 좌표를 따로 둔다',()=>{
  const read=diamondWatch(watchExamples.practice)
  const cue=read(6.35)
  const evidence=structuredClone(cue)
  const frames=read.motion(cue)
  const review=read.motion(cue,{smooth:true})
  assert.deepEqual(review.map(({t,board})=>({t,board})),frames)
  assert.ok(review.some(f=>f.preview && JSON.stringify(f.preview.players)!==JSON.stringify(f.board.players)))
  assert.ok(review.filter(f=>f.preview).every(f=>f.preview.time===f.t && f.t<=cue.t))
  assert.deepEqual(read.motion({...cue,captured:1},{smooth:true}),[])
  assert.deepEqual(cue,evidence)
})

test('미니 야구장은 투구 판정 전에는 위치만 표시하고 입력 중단을 가로지른 추적은 버린다', () => {
  const read = diamondWatch(watchExamples.practice)
  const live = read.frame(3.98, true)
  assert.equal(live.people.length, 3)
  assert.ok(live.ball.length > 2)
  assert.equal(read(3.98).board, undefined)
  assert.doesNotMatch(JSON.stringify(read(3.98)), /스윙|투구 동작/)
  assert.equal(read.frame(4.24, true, live), live)
  assert.equal(read.frame(4.24, true, null), null)
  assert.equal(read.frame(15, true, live), null)
  for (const kind of [
    'advert',
    'manual',
    'channelBreak',
    'panel',
    'intermission',
    'black',
    'frozen',
    'gap',
    'review'
  ]) {
    const paused = diamondWatch({ ...watchExamples.practice, spans: [{ start: 4000, end: 4200, kind }] })
    assert.equal(paused.frame(4.1, false), null)
    assert.equal(paused.frame(4.1, true, live), null)
    assert.equal(paused.frame(4.22, true, live), null)
    assert.equal(paused.frame(4.22, true).ball.length, 0)
  }
})
