import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { createWatch } from '../web/watch.mjs'

function mounted(t,options={}) {
  const dom = new JSDOM('<main><button id="other">메뉴</button><article><section></section><button id="play">재생</button></article></main>', { pretendToBeVisual: true, url: 'https://test.invalid' })
  const { window } = dom
  const doc = window.document
  const $ = id => doc.getElementById(id)
  const player = doc.querySelector('article')
  const stage = doc.querySelector('section')
  const calls = []
  const watch = createWatch({ doc, player, stage, sport: 'soccer', seek: t => calls.push(t), ...options })
  function cue(time, key, extra = {}, options = {}) {
    watch.update(time, (t, focus) => ({
      t, at: t, start: Math.max(t - 2, 0), sport: 'soccer', scene: 2,
      sides: [{ id: 'H', name: '블루' }, { id: 'A', name: '옐로' }],
      side: focus || 'H', state: '공격', key, phase: key, priority: 1,
      good: key + ' 좋아요', caution: key + ' 아쉬워요', next: '왼쪽을 보세요',
      facts: [key + ' 근거'], ...extra
    }), { playing: true, ...options })
  }
  t.after(() => window.close())
  return { $, doc, stage, player, watch, cue, calls, window }
}

test('짧은 흔들림에 문장을 바꾸지 않고 결정적 전개, 광고, 되감기는 바로 반영한다', t => {
  const { $, watch, cue } = mounted(t)
  cue(10, '측면')
  watch.enter(false)
  cue(10.45, '중앙')
  assert.match($('watchComment').textContent, /측면/)
  cue(10.8, '압박 탈출', { priority: 3 })
  assert.match($('watchComment').textContent, /압박 탈출/)
  cue(11.1, '광고', { wait: '경기 외 화면', scene: null })
  assert.ok($('watchSpeech').hidden)
  assert.doesNotMatch($('watchBroadcast').textContent, /압박 탈출/)
  cue(7.2, '첫 패스')
  assert.doesNotMatch($('watchDesk').textContent, /측면|중앙|압박 탈출/)
  assert.match($('watchComment').textContent, /첫 패스/)
})

test('브라우저 전체화면이 거절돼도 창 안에서 관전하고 Esc로 원래 조작 위치로 돌아간다', async t => {
  const { $, doc, watch, cue, player, window } = mounted(t)
  cue(5, '측면')
  player.requestFullscreen = async () => { throw Error('denied') }
  $('watchEnter').focus()
  $('watchEnter').click()
  await Promise.resolve()
  assert.equal(watch.active, true)
  assert.equal($('other').hasAttribute('inert'), true)
  assert.equal($('watchDesk').hidden, true)
  doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  assert.equal(watch.active, false)
  assert.equal($('other').hasAttribute('inert'), false)
  assert.equal(doc.activeElement, $('watchEnter'))
})

test('관전석을 바꿔도 같은 시각을 유지하고 경기 데이터는 문자열로 표시한다', t => {
  const { $, watch, cue, calls, doc, window } = mounted(t)
  cue(12, '<img src=x onerror=alert(1)>')
  watch.enter(false)
  assert.equal(doc.querySelector('img'), null)
  $('watchTeam').value = 'A'
  $('watchTeam').dispatchEvent(new window.Event('change'))
  assert.equal($('watchClub').textContent, '옐로')
  $('watchAgain').click()
  assert.deepEqual(calls, [10])
})

test('전술 변화는 곧바로 표시하되 해설 문장을 끝까지 읽을 수 있고 소유가 잠깐 끊겨도 다시 말하지 않는다', t => {
  const { $, watch, cue } = mounted(t)
  cue(2, '첫 전개')
  watch.enter(false)
  cue(2.3, '', {wait:'소유 미확인',soft:true})
  assert.match($('watchComment').textContent,/첫 전개/)
  cue(2.6, '반대편 전환', {priority:2})
  assert.match($('watchPulse').textContent,/반대편 전환/)
  assert.match($('watchComment').textContent,/첫 전개/)
  cue(3.4, '반대편 전환',{priority:2})
  cue(4.7, '반대편 전환',{priority:2})
  cue(5.9, '반대편 전환',{priority:2})
  assert.match($('watchComment').textContent,/반대편 전환/)
  const first = $('watchComment').textContent
  const shown = new Set()
  let short = 0, last = 5.9, sentence = first
  for (let i=1;i<=150;i++) {
    const at=5.9+i/10
    cue(at,'반대편 전환',{priority:2})
    const text = $('watchComment').textContent
    if (text !== sentence) {
      if (sentence && at-last<3) short++
      if (text) assert.ok(!shown.has(text) && text!==first)
      shown.add(text)
      last=at
      sentence=text
    }
  }
  assert.equal(short,0)
})

test('해설을 읽는 중 연달아 확인한 주요 전개도 시간순으로 기록하며 광고 위에 지난 내역을 남기지 않는다', t => {
  const { $, cue, watch, calls } = mounted(t)
  cue(21,'전개')
  watch.enter(false)
  cue(21.6,'첫 패스',{priority:2,at:21.52})
  cue(22.1,'원투패스',{priority:2,at:22.05})
  cue(22.4,'원투패스',{priority:2,at:22.05})
  assert.match($('watchComment').textContent,/전개/)
  $('watchHistory').click()
  const log=$('watchLog')
  assert.ok(!log.hidden)
  assert.match(log.textContent,/원투패스.*첫 패스/)
  assert.equal(log.querySelectorAll('button').length,2)
  log.querySelectorAll('button')[1].click()
  assert.deepEqual(calls,[21.52])
  cue(22.7,'대기',{scene:null,wait:'광고'})
  assert.ok(log.hidden)
  assert.doesNotMatch($('watchBroadcast').textContent,/첫 패스|원투패스/)
  cue(23,'다음 공격',{scene:3})
  assert.match($('watchRecent').textContent,/첫 패스/)
  cue(19,'되감기')
  assert.equal($('watchRecent').textContent,'')
})

test('해설과 지도 아래의 공은 레터박스를 제외한 실제 영상 위치로 검사하고 중앙에서 위치를 유지한다', async () => {
  const { watchDock } = await import('../web/watch.mjs')
  const rect = (left,top,width,height) => ({left,top,width,height})
  const screen = {
    picture: rect(0,0,1200,900), aspect:16/9,
    first:120, last:872, height:170,
    cards:[rect(22,702,620,170),rect(932,720,242,152)]
  }
  // y = 112.5 + 0.81 * 675 = 659.25, just above the commentary.
  assert.equal(watchDock(screen,[.30,.81],false),false)
  assert.equal(watchDock(screen,[.30,.94],false),true)
  assert.equal(watchDock(screen,[.65,.94],false),false)
  assert.equal(watchDock(screen,[.83,.96],false),true)
  assert.equal(watchDock(screen,[.20,.50],true),true)
  assert.equal(watchDock(screen,[.20,.11],true),false)
  assert.equal(watchDock(screen,null,true),true)
  assert.equal(watchDock(screen,[NaN,.9],false),false)
  assert.equal(watchDock(screen,[-.1,1],false),false)
  const portrait={...screen,picture:rect(0,0,390,740),first:124,last:720,cards:[rect(10,550,370,170)]}
  assert.equal(watchDock(portrait,[.14,.96],false),false)
  const small={...screen,first:95,last:235,height:132,cards:[rect(10,103,335,132)]}
  assert.equal(watchDock(small,[.1,.04],false),false)
})

test('기본 모드로 나와서도 관전 팀을 기억하며 분석 정정과 광고 뒤에 설정을 잃지 않는다', t => {
  const {watch,$,window,cue}=mounted(t)
  cue(4,'침투')
  $('watchDeskTeam').value='A'
  $('watchDeskTeam').dispatchEvent(new window.Event('change'))
  watch.enter(false)
  $('watchClean').click()
  assert.ok($('watchSpeech').hidden)
  watch.leave()
  assert.equal($('watchDeskTeam').value,'A')
  watch.reset()
  cue(5,'대기',{sides:[],wait:'광고'})
  cue(6,'압박')
  assert.equal(watch.focus,'A')
  assert.equal($('watchDeskClub').textContent,'옐로')
  watch.enter(false)
  assert.ok(!$('watchSpeech').hidden)
  assert.equal($('watchClean').getAttribute('aria-pressed'),'false')
  watch.reset(true)
  cue(7,'새 경기')
  assert.equal(watch.focus,'')
})

test('경기 장면을 놓치지 않도록 생중계 복귀는 해설이 꺼져 있거나 끊겨도 사용할 수 있다', t => {
  const { player,stage,doc,window } = mounted(t)
  const host = doc.createElement('article')
  const screen = doc.createElement('section')
  host.append(screen)
  player.after(host)
  let count = 0
  const other = createWatch({doc,player:host,stage:screen,sport:'soccer',follow:()=>count++})
  other.update(12,t=>({t,wait:'소유 확인 중'}),{canReturn:true})
  other.enter(false)
  const target=screen.querySelector('#watchReturn')
  assert.equal(target.closest('[hidden]'),null)
  target.click()
  assert.equal(count,1)
  screen.querySelector('#watchClean').click()
  assert.equal(target.hidden,true)
  screen.querySelector('#watchClean').click()
  assert.equal(target.hidden,false)
  other.dispose()
  assert.equal(stage.closest('[inert]'),null)
  window.document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape'}))
  assert.equal(other.active,false)
})

test('한 문장을 읽는 동안 기본 모드에는 현재 장면의 상세 근거를 보이고 대기 중에는 바로 직전 주요 작전을 설명한다', t => {
  const {watch,$,cue,calls}=mounted(t)
  cue(1,'중앙 전개')
  watch.enter(false)
  cue(2.1,'원투패스',{priority:2,start:1.4,at:2.1,good:'둘이서 바로 벗겨 냈어요.',caution:''})
  assert.match($('watchPhase').textContent,/중앙 전개/)
  assert.match($('watchDeskPhase').textContent,/원투패스/)
  cue(2.8,'다시 연결')
  cue(3.7,'다시 연결')
  cue(4.7,'다시 연결')
  assert.match($('watchPhase').textContent,/원투패스/)
  assert.match($('watchBasis').textContent,/방금/)
  assert.match($('watchDeskPhase').textContent,/다시 연결/)
  $('watchAgain').click()
  $('watchDeskAgain').click()
  assert.deepEqual(calls,[1.4,2.7])
  watch.leave()
  assert.ok(!$('watchDeskScene').hidden)
})

test('평범한 상황이 오래 이어져도 같은 말을 반복하지 않고 기본 모드에서는 최신 근거를 계속 읽을 수 있다', t => {
  const {watch,$,cue}=mounted(t)
  watch.enter(false)
  const notes = []
  for(let i=0;i<60;i++) {
    const msg = '선수가 '+(i+1)+'m 전진했어요.'
    cue(i+.2,'전진',{good:msg,caution:'',next:'',facts:['전진 '+i+'m']})
    if(!$('watchSpeech').hidden) notes.push($('watchComment').textContent)
  }
  assert.deepEqual([...new Set(notes)],['선수가 1m 전진했어요.'])
  assert.equal($('watchDeskFirst').textContent,'전진 59m')
  assert.ok(!$('watchDeskScene').hidden)
  assert.ok($('watchSpeech').hidden)
})

test('단절이나 다른 소유권 장면으로 넘어가면 늦춰 둔 조언을 꺼내지 않는다', t=>{
  const {watch,$,cue}=mounted(t)
  cue(1,'첫 작전')
  watch.enter(false)
  cue(1.7,'제3자 침투',{priority:2})
  cue(2.1,'중단',{wait:'채널 전환'})
  cue(3.1,'정지',{wait:'중단'})
  cue(4,'수비',{scene:7,side:'A'})
  cue(4.9,'수비',{scene:7,side:'A'})
  assert.doesNotMatch($('watchSpeech').textContent,/침투/)
})

test('왜요를 연 때의 근거와 재생 버튼은 고정하고 다음 해설은 계속 보여 준다',t=>{
 const {$,watch,cue,calls}=mounted(t)
 cue(3,'측면 추월',{priority:2,at:2.8,start:1.2})
 watch.enter(false)
 $('watchWhy').click()
 assert.ok(!$('watchFacts').hidden)
 assert.match($('watchFacts').textContent,/측면 추월 근거/)
 assert.ok(!$('watchSpeech').contains($('watchFacts')))
 for(let i=4;i<=7;i++)cue(i,'압박 탈출',{priority:2,start:3.5,at:3.9})
 assert.match($('watchPhase').textContent,/압박 탈출/)
 assert.match($('watchFacts').textContent,/측면 추월 근거/)
 assert.doesNotMatch($('watchFacts').textContent,/압박 탈출 근거/)
 $('watchProofAgain').click()
 assert.deepEqual(calls,[2.8])
 assert.ok($('watchFacts').hidden)
 $('watchWhy').click()
 assert.match($('watchFacts').textContent,/압박 탈출 근거/)
 $('watchHistory').click()
 assert.ok($('watchFacts').hidden)
 assert.ok(!$('watchLog').hidden)
 $('watchHistory').click()
 $('watchWhy').click()
 cue(7.4,'중단',{wait:'광고'})
 assert.ok($('watchFacts').hidden)
 assert.doesNotMatch($('watchBroadcast').textContent,/압박 탈출 근거/)
})

test('중계에서 실제로 했던 조언만 관측 결과와 연결하고 바로 건너뛴 장면은 단정하지 않는다', async()=>{
  const {commentaryClock}=await import('../web/watch.mjs')
  const {foot,read,moduleAt}=await import('./fixtures.mjs')
  const {soccerReader}=await moduleAt(foot,'commentary.mjs')
  const {empty}=await moduleAt(foot,'match.mjs')
  const r=JSON.parse(read(foot,'demo.json')),ed=empty(),observe=soccerReader(),talk=commentaryClock()
  const said=[],seen=[]
  let prior
  for(const f of r.frames){
    const {view,detail}=talk(observe(r,ed,f.t))
    if(view && view!==prior)said.push(view)
    if(detail?.reply)seen.push(detail)
    prior=view
  }
  const start=said.find(v=>v.cue.phase==='패스 연결')
  assert.match(start.cue[start.tone],/돌려줄/)
  const finish=said.find(v=>v.cue.phase==='원투패스')
  assert.ok(finish,'짧게 지나간 원투패스의 결과를 다시 들려준다')
  assert.match(finish.cue[finish.tone],/돌려줬|다시 받/)
  assert.equal(finish.cue.reply.at,start.shown)
  assert.ok(finish.shown>=19.6667 && finish.shown<24)
  assert.ok(seen.length && seen.every(c=>c.t>=19.6667))
  const jump=talk(observe(r,ed,19.8),false)
  assert.ok(!jump.view.cue.reply)
  assert.doesNotMatch(jump.view.cue.good,/\dm/)
  assert.ok(jump.view.cue.facts.some(f=>/4\.1m/.test(f)))
})

test('앞서 본 경로와 다른 선수, 뒤늦게 한 제안, 다른 장면에서는 맞았다고 하지 않는다',async()=>{
  const {commentaryClock}=await import('../web/watch.mjs')
  const first={sport:'soccer',scene:1,side:'A',phase:'제안',t:10,at:10,start:9,
    next:'빈 쪽을 보세요.',watchFor:{key:'lane/2/8',tone:'next',topic:'패스 후보'}}
  const pass={sport:'soccer',scene:1,side:'A',phase:'패스',priority:2,t:11,at:11,start:10.1,good:'연결했어요.'}
  const answer={key:'lane/2/8',tone:'good',line:'방금 짚은 선수에게 줬네요.',start:10.1}
  for (const [side,scene,change,yes] of [
    ['A',1,{},true],['A',1,{start:9.95},false],['A',1,{key:'lane/3/8'},false],['H',1,{},false],['A',2,{},false]
  ]){
    const talk=commentaryClock()
    talk(first)
    const c=talk({...pass,side,scene,answers:[{...answer,...change}]}).detail
    assert.equal(Boolean(c.reply),yes)
  }
  const muted=commentaryClock()
  muted(first,true,'key')
  assert.ok(!muted({...pass,answers:[answer]},true,'key').detail.reply)
})

test('25fps 영상에서 추린 10Hz 좌표는 건너뛰지 않고 60Hz 화면 재생에서는 필요한 시점만 분석한다',t=>{
  const {watch}=mounted(t)
  const times=[.04,.12,.2,.32,.4,.52,.6,.72,.8,.92,1,1.12]
  const samples=[]
  const read=t=>{samples.push(t);return {t,wait:'대기'}}
  for (const at of times)watch.update(at,read,{playing:true,live:true})
  assert.deepEqual(samples,times)
  watch.reset()
  samples.length=0
  for(let i=0;i<600;i++)watch.update(i/60,read,{playing:true})
  assert.ok(samples.length>=95 && samples.length<=135)
  const end=samples.at(-1)
  watch.update(end+.01,read,{playing:false})
  assert.equal(samples.at(-1),end+.01)
})

test('계속 떠 있는 득점 자막은 한 번만 알리고 다른 득점과 되감기는 즉시 반영한다',t=>{
  const {cue,$,watch}=mounted(t)
  const show=(ts,id='첫 득점',at=12)=>cue(ts,id,{priority:3,at,start:at-1})
  show(12)
  watch.enter(false)
  assert.match($('watchComment').textContent,/첫 득점/)
  for(let i=121;i<=290;++i) {
    show(i/10)
    if(i>190)assert.ok($('watchSpeech').hidden)
  }
  assert.equal($('watchRecent').querySelectorAll('button').length,1)
  show(29.2,'두 번째 득점',29.2)
  assert.match($('watchComment').textContent,/두 번째/)
  show(12)
  assert.match($('watchComment').textContent,/첫 득점/)
})

test('좌표 한 장만 남아도 근거 그림을 유지하고, 실시간 이력은 원본을 되감지 않고 그때의 근거를 연다',t=>{
  const {$,watch,cue,calls,window}=mounted(t)
  window.HTMLCanvasElement.prototype.getContext=()=>null
  const board={size:[105,68],players:[]}
  cue(22,'수비 전환',{priority:2,board},{seekable:false})
  watch.enter(false)
  $('watchWhy').click()
  assert.ok(!$('watchStill').hidden)
  assert.ok($('watchMotion').hidden)
  $('watchProofClose').click()
  cue(22.5,'압박 성공',{priority:3,board},{seekable:false})
  $('watchHistory').click()
  const buttons=$('watchLog').querySelectorAll('button')
  assert.equal(buttons.length,2)
  buttons[1].click()
  assert.ok(!$('watchFacts').hidden)
  assert.match($('watchFacts').textContent,/수비 전환 근거/)
  assert.ok(!$('watchStill').hidden)
  assert.ok($('watchProofAgain').hidden)
  assert.ok($('watchLog').hidden)
  assert.match($('watchComment').textContent,/압박 성공/)
  assert.deepEqual(calls,[])
  cue(23,'경기 외',{wait:'광고'},{seekable:false})
  assert.ok($('watchFacts').hidden)
  assert.doesNotMatch($('watchBroadcast').textContent,/수비 전환/)
})

test('관전 중 열어 둔 이력의 순서와 포커스가 새 플레이에 밀리지 않는다', t=>{
  const { $, doc, cue, watch }=mounted(t)
  cue(35,'스크린',{priority:2})
  watch.enter(false)
  $('watchHistory').click()
  const target=$('watchLog').querySelector('button')
  assert.equal(doc.activeElement,target)
  cue(35.5,'픽앤롤',{priority:2})
  assert.equal(doc.activeElement,target)
  assert.equal($('watchLog').querySelector('button'),target)
  $('watchHistory').click()
  $('watchHistory').click()
  assert.match($('watchLog').querySelector('button').textContent,/픽앤롤/)
})

test('대표 흐름은 기본 모드에 패스별 근거, 전체창에 한 줄만 남기고 광고나 해설 끄기에는 사라진다', t=>{
  const {$,watch,window,cue}=mounted(t)
  const flow={title:'오른쪽 집중',caption:'최근 패스 5개 중 4개 · 측면 수신',next:'반대편도 보세요.', matches:[true,false,true,true,true]}
  cue(62,'측면 전개',{flow},{playing:false})
  assert.match($('watchDeskFlow').textContent,/오른쪽 집중.*5개 중 4개/)
  assert.equal($('watchDeskFlow').querySelectorAll('[data-hit=yes]').length,4)
  assert.equal($('watchDeskFlow').querySelectorAll('[data-hit=no]').length,1)
  watch.enter(false)
  assert.match($('watchPulse').textContent,/블루.*오른쪽 집중.*4\/5/)
  assert.doesNotMatch($('watchPulse').textContent,/수신/)
  $('watchWhy').click()
  assert.match($('watchProofContent').textContent,/반대편도/)
  cue(62.4,'광고',{wait:'경기 외 화면'})
  assert.equal($('watchDeskFlow').hidden,true)
  assert.equal($('watchPulse').hidden,true)
  assert.equal($('watchFacts').hidden,true)
  cue(65,'측면 전개',{flow},{playing:false})
  $('watchLevel').value='off'
  $('watchLevel').dispatchEvent(new window.Event('change'))
  assert.equal($('watchPulse').hidden,true)
  assert.ok($('watchDeskFlow').hidden)
})

test('최근 흐름의 번호로 확인 당시로 이동하고 실시간에는 되감기 버튼을 만들지 않는다',t=>{
  const {$,watch,cue,calls}=mounted(t)
  const flow={title:'짧은 패스',caption:'5개 중 4개',matches:[true,false,true,true,true],
    samples:[3,4,5,6,7].map((at,i)=>({at,from:'T'+i,to:'T'+(i+1)}))}
  cue(8,'측면',{flow},{playing:false,seekable:true})
  const item=$('watchDeskFlow').querySelectorAll('button')[1]
  assert.match(item.title,/T1 → T2/)
  item.click()
  watch.enter(false)
  $('watchWhy').click()
  $('watchProofContent').querySelectorAll('button')[3].click()
  assert.deepEqual(calls,[4,6])
  assert.equal($('watchFacts').hidden,true)
  cue(8,'측면',{flow},{playing:false,seekable:false,force:true})
  assert.equal($('watchDeskFlow').querySelectorAll('button').length,0)
  $('watchWhy').click()
  assert.equal($('watchProofContent').querySelectorAll('button').length,0)
})

test('진단 모드에서 동일 카메라의 좌표 한 장이 빠져도 직전 선수 위치를 짧게 표시한다. 컷이나 수동 정지에서는 지운다', t=>{
  const {$,watch,window,cue}=mounted(t)
  window.HTMLCanvasElement.prototype.getContext=()=>null
  const board={size:[105,68],players:[{id:1,xy:[34,22],side:'H'}],ball:[3,3]}
  const wait={soft:true,wait:'선수 위치 미확인'}
  cue(3,'연결',{board})
  watch.enter(false)
  $('watchLayoutStatus').click()
  cue(3.1,'',wait)
  assert.equal($('watchMap').hidden,false)
  assert.match($('watchMapCaption').textContent,/직전 선수 위치/)
  cue(3.3,'',wait)
  assert.equal($('watchMap').hidden,true)
  cue(4,'연결',{board})
  cue(4.1,'',wait,{playing:false})
  assert.equal($('watchMap').hidden,true)
  cue(4.3,'연결',{board})
  cue(4.4,'',{...wait,scene:3})
  assert.equal($('watchMap').hidden,true)
  cue(4.7,'연결',{board})
  cue(4.8,'',{wait:'광고'})
  assert.equal($('watchMap').hidden,true)
  cue(5,'연결',{board})
  $('watchMapToggle').click()
  assert.equal($('watchMap').hidden,true)
  watch.dispose()
})

test('영상만 켜 놓은 동안 보지 않은 질문의 답을 아는 척하지 않고 실제로 본 주요 장면은 찾을 수 있다',t=>{
  const {$,watch,cue}=mounted(t)
  cue(10,'전개',{priority:2})
  watch.enter(false)
  $('watchClean').click()
  cue(10.4,'제안',{priority:3,good:'받으러 갈까요?',caution:null,watchFor:{key:'q',tone:'good',topic:'틀기'}})
  cue(11,'응답',{priority:2,good:'확인했어요.',caution:null,answers:[{key:'q',tone:'good',line:'아까 말했죠!'}]})
  $('watchClean').click()
  cue(11.5,'응답',{priority:2,good:'확인했어요.',caution:null,answers:[{key:'q',tone:'good',line:'아까 말했죠!'}]})
  assert.doesNotMatch($('watchComment').textContent,/아까|받으러/)
  $('watchHistory').click()
  assert.match($('watchLog').textContent,/전개/)
})

test('마우스 관전 중 몇 초 지나면 상단 메뉴만 접고 움직이거나 멈추면 다시 편다',t=>{
 const {$,window,watch,player,cue}=mounted(t)
 let ms=100
 window.performance.now=()=>ms
 window.matchMedia=query=>({matches:query.includes('hover: hover')})
 cue(12,'전개')
 watch.enter(false)
 const shell=$('watchBroadcast')
 ms+=4900
 cue(12.4,'전개')
 assert.ok(shell.classList.contains('sv-quiet-tools'))
 assert.equal($('watchSpeech').hidden,false)
 player.dispatchEvent(new window.Event('pointermove'))
 assert.ok(!shell.classList.contains('sv-quiet-tools'))
 ms+=5200
 cue(13,'전개')
 assert.ok(shell.classList.contains('sv-quiet-tools'))
 cue(13.1,'현재',{},{playing:false})
 assert.ok(!shell.classList.contains('sv-quiet-tools'))
})

test('양쪽 전술은 전체창에서 짧게, 기본 분석과 고정 근거에서는 팀별 관측까지 보여준다',async t=>{
  const { $,watch,cue,window }=mounted(t)
  const duel=[
    {side:'A',title:'짧은 지원',why:'볼 주변에 동료 3명이 보여요.'},
    {side:'H',title:'밀착 견제',why:'수비 2명이 가까이 붙었어요.'}
  ]
  cue(5,'측면',{duel},{playing:false})
  const desk=$('watchDeskDuel')
  assert.match(desk.textContent,/옐로.*짧은 지원.*동료 3명.*블루.*밀착 견제.*수비 2명/)
  await watch.enter(false)
  const strip=$('watchDuel')
  assert.match(strip.textContent,/짧은 지원.*밀착 견제/)
  assert.doesNotMatch(strip.textContent,/동료 3명|수비 2명/)
  $('watchWhy').click()
  assert.match($('watchProofContent').textContent,/수비 2명/)
  cue(5.6,'중앙',{}, {playing:false})
  assert.equal(strip.hidden,true)
  assert.equal(desk.hidden,true)
  assert.match($('watchProofContent').textContent,/수비 2명/)
  cue(6,'광고',{wait:'경기 외 화면',scene:3})
  assert.equal($('watchFacts').hidden,true)
  assert.equal($('watchDuel').hidden,true)
  cue(9,'패스',{duel})
  $('watchLevel').value='off'
  $('watchLevel').dispatchEvent(new window.Event('change'))
  assert.equal($('watchDeskDuel').hidden,true)
  assert.equal($('watchDuel').hidden,true)
  watch.dispose()
})

test('장면 번호가 없는 첫 입력이나 일시적인 관측 공백도 직전 데이터 없이 시작할 수 있다',t=>{
  const { watch,cue,$ }=mounted(t)
  cue(1,'대기',{scene:undefined,wait:'위치 확인 중',soft:true})
  assert.match($('watchDeskWait').textContent,/위치 확인/)
  cue(1.2,'측면',{scene:undefined})
  assert.match($('watchComment').textContent,/측면/)
  watch.dispose()
})

test('같은 타석에서만 직전 문장을 유지하고 다른 타자로 바뀌면 이전 조언을 걷는다',t=>{
  const {watch,cue,$}=mounted(t)
  cue(3,'투구',{plate:'A'})
  watch.enter(false)
  cue(3.2,'',{plate:'A',wait:'다음 동작 대기',soft:true})
  assert.equal($('watchSpeech').hidden,false)
  assert.ok($('watchSpeech').classList.contains('sv-previous'))
  cue(3.4,'',{plate:'B',wait:'다음 동작 대기',soft:true})
  assert.ok($('watchSpeech').hidden)
  assert.ok($('watchDeskScene').hidden)
  watch.dispose()
})

test('중계 시각은 영상 시각과 구분하고 직전 시계가 화면 전환 뒤에 남지 않는다',async t=>{
  const {watch,cue,$}=mounted(t)
  cue(4,'원투패스',{clock:'전반 18:45',clockAt:3.7})
  await watch.enter(false)
  assert.equal($('watchClock').textContent,'전반 18:45')
  assert.match($('watchClock').title,/중계.*영상.*00:04/)
  assert.match($('watchDeskAt').textContent,/전반 18:45.*00:04/)
  cue(4.2,'광고',{scene:3,wait:'경기 외 화면'})
  assert.equal($('watchClock').textContent,'00:04')
  assert.doesNotMatch($('watchClock').title,/전반/)
  watch.dispose()
})

test('소유 전환의 첫 패스는 그 전에 물어본 경우에만 이어서 말한다',async()=>{
  const {moduleAt,foot}=await import('./fixtures.mjs')
  const {transitionDemo}=await moduleAt(foot,'transition-demo.mjs')
  const {soccerReader}=await moduleAt(foot,'commentary.mjs')
  const {empty}=await moduleAt(foot,'match.mjs')
  const {commentaryClock}=await import('../web/watch.mjs')
  const record=transitionDemo(),ed=empty()
  function watch(from){
    const read=soccerReader(),tell=commentaryClock()
    const out=[]
    for(const f of record.frames.filter(f=>f.t>=from && f.t<25)){
      const {view}=tell(read(record,ed,f.t,'A'))
      if(view && out.at(-1)!==view)out.push(view)
    }
    return out
  }
  const [first,...others]=watch(20.2)
  assert.equal(first.tone,'next')
  const reply=others.find(row=>row.cue.reply)
  assert.ok(reply)
  assert.equal(reply.cue.reply.at,20.2)
  assert.ok(reply.shown>=22.8)
  assert.match(reply.cue[reply.tone],/측면|바깥/)
  assert.ok(!watch(21.8).some(row=>row.cue.reply))
})

test('같은 문장을 여러 번 듣게 되는 장시간 관전에서는 알림을 더 띄워 놓고 다른 전개를 기다린다',async()=>{
  const {commentaryClock}=await import('../web/watch.mjs')
  const talk=commentaryClock()
  const shown=[]
  for(let t=0;t<540;t++){
    const c={t,at:t,scene:3,side:'H',sport:'soccer',priority:2,key:'연계'+Math.floor(t/8),phase:'연계',
      good:'패스가 '+(t%4+2)+'번 이어졌어요.'}
    const {view}=talk(c)
    if(view && view.shown===t)shown.push(t)
  }
  assert.ok(shown.length>=2 && shown.length<6,shown)
  const rare={t:540,at:540,scene:3,side:'A',sport:'soccer',priority:3,phase:'득점',good:'골이에요!'}
  assert.equal(talk(rare).view.cue.phase,'득점')
})

test('마지막 소유가 이어진 시간 안에서만 질문과 답을 연결한다',async()=>{
  const {commentaryClock}=await import('../web/watch.mjs')
  const cue=t=>({t,at:t,scene:1,side:'H',key:'trap',phase:'압박',caution:'수비 두 명',
      watchFor:{tone:'caution',key:'release/1',topic:'압박 탈출'}})
  function response(since) {
    const clock=commentaryClock()
    clock(cue(.2))
    clock(cue(.8))
    return clock({...cue(1.6),key:'p2',phase:'패스',priority:2,
       answers:[{key:'release/1',tone:'good',line:'패스로 빠져나왔어요.',start:.8,since}]}).detail
  }
  assert.equal(response(.2).reply.topic,'압박 탈출')
  assert.equal(response(.6).reply,undefined)
})

test('해설과 응답을 함께 읽고 그 때부터 복기할 수 있다. 이번 장면 근거는 그대로 유지한다',t=>{
  const {$,watch,cue,calls}=mounted(t)
  const tip={tone:'next',key:'play/12',topic:'측면 전환'}
  const prompt='저쪽 12번이 비었네요. 넘어갈까요?'
  cue(10,'측면 열림',{next:prompt,prefer:'next',watchFor:tip})
  watch.enter(false)
  assert.equal($('watchComment').textContent,prompt)
  cue(11,'전환하기 전')
  cue(12,'안쪽으로')
  const result={priority:2,start:11.5,at:13,answers:[{key:tip.key,start:12.2,tone:'good',line:'12번에게 건넸어요!'}]}
  cue(13,'방향 전환',result)
  assert.match($('watchDesk').textContent,/저쪽 12번/)
  cue(14,'방향 전환',result)
  assert.match($('watchComment').textContent,/건넸어요/)
  $('watchWhy').click()
  assert.match($('watchFacts').textContent,/저쪽 12번/)
  assert.match($('watchFacts').textContent,/12번에게 건넸어요/)
  assert.ok(!$('watchEarlier').hidden)
  cue(15,'다른 장면')
  $('watchEarlier').click()
  assert.ok($('watchFacts').hidden)
  $('watchAgain').click()
  assert.deepEqual(calls,[10,10])
})

test('연결한 해설도 중계 시점으로 이동할 수 없으면 이동 단추가 보이지 않는다',t=>{
  const {$,watch,cue,calls}=mounted(t)
  const live={seekable:false}
  cue(10,'압박',{watchFor:{tone:'caution',key:'free',topic:'탈출'}},live)
  watch.enter(false)
  for(let t=11;t<=14;t++)cue(t,'전환',{at:11,priority:2,answers:[{key:'free',tone:'good',line:'잘 빼냈네요.'}]},live)
  $('watchWhy').click()
  assert.match($('watchFacts').textContent,/압박 아쉬워요/)
  assert.ok($('watchEarlier').hidden)
  $('watchEarlier').click()
  $('watchAgain').click()
  assert.deepEqual(calls,[])
})

test('전후반을 넘어간 장면에서 이전 작전의 결과를 만들지 않는다',async()=>{
  const {commentaryClock}=await import('../web/watch.mjs')
  const talk=commentaryClock()
  const first={t:5,at:5,period:1,scene:5,side:'H',phase:'대기',next:'돌려줄까요?',
      watchFor:{tone:'next',key:'return',topic:'되돌리기'}}
  talk(first)
  const shot=talk({...first,t:6,at:6,period:2,phase:'패스',answers:[{key:'return',tone:'good',line:'돌려줬네요'}]})
  assert.equal(shot.cue.reply,undefined)
  assert.notEqual(shot.view?.cue.period,1)
})

test('해설 정정이 들어온 경우 화면에 고정한 이전 해설과 최근 이력도 바꾼다',t=>{
 const {$,cue}=mounted(t)
 cue(10,'홈 득점',{revision:0,good:'홈이 앞서 갑니다.',priority:3})
 $('watchWhy').click()
 assert.ok(!$('watchFacts').hidden)
 cue(10.2,'홈 득점',{revision:0,good:'홈이 앞서 갑니다.',priority:3})
 assert.ok(!$('watchFacts').hidden)
 cue(10.3,'원정 득점',{revision:1,good:'원정이 앞서 갑니다.',priority:3})
 assert.ok($('watchFacts').hidden)
 assert.match($('watchComment').textContent,/원정/)
 assert.doesNotMatch($('watchRecent').textContent,/홈 득점/)
 assert.doesNotMatch($('watchProofContent').textContent,/홈이/)
})

test('기본 화면에서 근거를 읽는 동안 선택한 장면은 고정되고 현재 영상 상태와 복귀가 보인다',t=>{
  const {cue,$,calls}=mounted(t)
  cue(4,'삼각 지원')
  $('watchDeskWhy').click()
  cue(5,'압박 도착',{priority:2})
  cue(6,'슈팅',{priority:2})
  assert.equal($('watchDeskPhase').textContent,'삼각 지원')
  assert.match($('watchDeskFacts').textContent,/삼각 지원 근거/)
  assert.ok(!$('watchDeskLock').hidden)
  assert.match($('watchDeskLock').textContent,/고정.*00:04/)
  assert.match($('watchDeskNow').textContent,/슈팅/)
  $('watchDeskAgain').click()
  assert.deepEqual(calls,[2])
  $('watchDeskFollow').click()
  assert.ok($('watchDeskLock').hidden)
  assert.equal($('watchDeskPhase').textContent,'슈팅')
  assert.equal($('watchDeskWhy').getAttribute('aria-expanded'),'false')
  assert.ok($('watchDeskFacts').hidden)
})

test('되감기, 정정, 분석 중단과 광고를 만날 때 기본 화면의 이전 근거를 지운다', t=>{
  const {cue,$,watch}=mounted(t)
  for(const [time,extra] of [[4,{}],[5.3,{revision:1}],[5.3,{wait:'광고',scene:null}]]){
    watch.reset(true)
    cue(5,'고정된 근거')
    $('watchDeskWhy').click()
    cue(time,'다른 장면',extra)
    assert.ok($('watchDeskLock').hidden)
    assert.doesNotMatch($('watchDeskFacts').textContent,/고정된 근거/)
  }
  cue(6,'경기 재개')
  $('watchDeskWhy').click()
  watch.reset()
  assert.ok($('watchDeskLock').hidden)
})

test('원본을 되감을 수 없는 생방송도 기본 화면에서 주요 장면을 골라 근거를 본다', t=>{
 const {cue,$,calls}=mounted(t)
 cue(13,'패스 차단',{priority:2},{seekable:false})
 cue(14,'역습',{priority:2},{seekable:false})
 $('watchRecent').querySelectorAll('button')[1].click()
 assert.equal($('watchDeskPhase').textContent,'패스 차단')
 assert.equal($('watchDeskWhy').getAttribute('aria-expanded'),'true')
 assert.ok($('watchDeskAgain').hidden)
 assert.deepEqual(calls,[])
})

test('관전 마무리에는 해당 시청 구간에 실제 표시한 해설만 모은다',t=>{
  const {cue,$,watch,calls}=mounted(t)
  cue(2,'압박')
  watch.enter(false)
  cue(2.4,'스쳐 간 상황')
  cue(3,'득점',{priority:3,caution:null})
  cue(3.8,'득점',{priority:3,caution:null})
  cue(4,'녹화 종료',{wait:'경기 외 화면',scene:null},{playing:false,endLabel:'영상 끝',startTime:1})
  const panel=$('watchWrapup')
  assert.equal(panel.closest('section').id,'watchBroadcast')
  assert.ok(!panel.hidden)
  assert.ok($('watchWrapList').hidden)
  $('watchWrapToggle').click()
  assert.match(panel.textContent,/압박 아쉬워요/)
  assert.match(panel.textContent,/득점 좋아요/)
  assert.doesNotMatch(panel.textContent,/스쳐 간|압박 좋아요|경기 종료/)
  $('watchWrapList').querySelector('button').click()
  assert.equal(calls.length,1)
  $('watchWrapStart').click()
  assert.deepEqual(calls.slice(-1),[1])
  cue(1,'새 관전')
  assert.ok(panel.hidden)
  assert.doesNotMatch(panel.textContent,/득점/)
})

test('기본 화면은 요약을 펼치고 연결한 영상이 없어도 직접 근거를 연다', t=>{
  const {cue,$,calls,window}=mounted(t)
  cue(2,'침투',{caution:null},{seekable:false})
  cue(2.8,'도움',{priority:2},{seekable:false})
  cue(3,'수집 구간 끝',{}, {playing:false,seekable:false,endLabel:'수집 구간 끝',startTime:0})
  assert.ok(!$('watchWrapup').hidden)
  assert.ok(!$('watchWrapList').hidden)
  assert.ok($('watchWrapStart').hidden)
  $('watchWrapList').querySelector('button').click()
  assert.ok(!$('watchDeskLock').hidden)
  assert.deepEqual(calls,[])
  $('watchDeskLevel').value='off'
  $('watchDeskLevel').dispatchEvent(new window.Event('change'))
  assert.ok($('watchWrapup').hidden)
})

test('화면에서 정보를 숨겼거나 되감은 구간의 해설이 마무리에 섞이지 않는다',t=>{
  const {cue,$,watch}=mounted(t)
  cue(20,'미래 장면')
  watch.enter(false)
  cue(1,'현재 장면')
  $('watchClean').click()
  cue(1.5,'영상만',{priority:3})
  cue(1.8,'다른 과정')
  $('watchClean').click()
  cue(2,'끝',{wait:'일시 정지'},{endLabel:'마지막 프레임',playing:false})
  assert.doesNotMatch($('watchWrapList').textContent,/미래 장면|영상만/)
})

function playerFilm(t){
  const stageBox={left:0,top:0,width:800,height:600,right:800,bottom:600}
  const node={getBoundingClientRect:()=>stageBox,videoWidth:1600,videoHeight:900}
  const film=mounted(t,{image:(c,p)=>({node,point:p?.spot||null})})
  film.window.HTMLCanvasElement.prototype.getContext=()=>null
  film.$('watchBroadcast').getBoundingClientRect=()=>stageBox
  const feed=(at,x,changes={},options={})=>{
    const board={time:at,size:[105,68],players:[{id:17,label:'T17',side:'H',xy:[40,21],spot:[x,.2]},
      {id:29,label:'T29',side:'A',xy:[39,21],spot:[.72,.4]}],owner:17,
      pins:[{id:17,title:'공 근처',kind:'owner'},{id:29,title:'근접 수비'}]}
    film.cue(at,'압박',{priority:2,board,...changes},options)
  }
  return {...film,feed}
}

test('전체창 선수 표시는 요청한 관중에게만 같은 화면의 인물을 따라가고 공백 뒤에 튀지 않는다',t=>{
 const {$,watch,feed}=playerFilm(t)
 feed(9,.44)
 watch.enter(false)
 assert.equal($('watchLocate').hidden,false)
 assert.equal($('watchMarks').hidden,true)
 $('watchLocate').click()
 assert.equal($('watchLocate').getAttribute('aria-pressed'),'true')
 assert.equal($('watchMarks').children.length,2)
 const first=$('watchMarks').firstElementChild
 assert.match(first.textContent,/공 근처/)
 assert.equal(first.style.left,'352px')
 assert.equal(first.style.top,'165px')
 feed(9.1,.48)
 assert.equal(first.style.left,'384px')
 feed(9.2,.2,{board:null})
 assert.ok($('watchMarks').hidden)
 feed(9.3,.6)
 assert.ok($('watchMarks').hidden)
 feed(10,.3,{scene:7})
 assert.ok($('watchMarks').hidden)
 feed(11,.3,{wait:'광고',scene:8})
 assert.ok($('watchMarks').hidden)
})
test('해설 중 다른 팀으로 바뀐 추적 번호와 무효화된 패스 후보는 원본 위에 붙이지 않는다',t=>{
 const {$,watch,feed}=playerFilm(t)
 const option={time:6,size:[105,68],players:[{id:17,label:'동료',spot:[.42,.32],xy:[30,25],side:'H'},
 {id:29,spot:[.63,.33],label:'수비',side:'A',xy:[34,20]}],pins:[{id:17,kind:'option',title:'패스 후보'},{id:29,title:'근접 수비'}],option:[[12,12],[30,25]]}
 feed(6,.42,{board:option})
 watch.enter(false)
 $('watchLocate').click()
 assert.equal($('watchMarks').children.length,2)
 const changed={...option,time:6.1,option:null,players:[option.players[0],{...option.players[1],side:'H'}]}
 feed(6.1,.42,{board:changed})
 assert.ok($('watchMarks').hidden)
 $('watchWhy').click()
 assert.ok($('watchMarks').hidden)
 $('watchProofClose').click()
 feed(1.5,.44)
 $('watchClean').click()
 assert.ok($('watchMarks').hidden)
 watch.leave()
 assert.ok($('watchMarks').hidden)
})

test('새 해설의 역할은 이어 관측한 선수에게만 표시한다. 카메라 간에 위치 전환 애니메이션이 없다',t=>{
  const {watch,feed,$}=playerFilm(t)
  feed(1,.3)
  watch.enter(false)
  $('watchLocate').click()
  const old=$('watchMarks').firstElementChild
  feed(1.5,.6,{scene:4,key:'침투',good:'이 선수를 보세요',caution:null})
  assert.ok(!old.isConnected && $('watchMarks').hidden)
  feed(1.6,.61,{scene:4,board:null})
  feed(1.7,.63,{scene:4})
  assert.ok($('watchMarks').hidden)
  feed(2.1,.3,{scene:5,key:'수비',good:'두 수비를 보세요',caution:null})
  feed(2.3,.32,{scene:5,key:'수비',good:'두 수비를 보세요',caution:null})
  assert.equal($('watchMarks').children.length,2)
  feed(2.4,.85,{scene:5})
  assert.equal($('watchMarks').children.length,1)
})

test('선수의 검출 높이가 갑자기 줄어들면 등 뒤 다른 선수를 따라가지 않는다',t=>{
 const {watch,feed,$}=playerFilm(t)
 const at=(time,h)=>feed(time,.4,{board:{time,size:[105,68],owner:17,pins:[{id:17,title:'받은 선수'}],
   players:[{id:17,xy:[50,29],spot:[.6,.5],side:'H',spotHeight:h}]}})
 at(5,.16)
 watch.enter(false)
 $('watchLocate').click()
 assert.equal($('watchMarks').children.length,1)
 at(5.15,.105)
 at(5.3,.135)
 assert.ok($('watchMarks').hidden)
})

test('같은 장면의 전술은 기본 화면에서 고정해 비교하고 전체창은 근거를 열 때만 비교한다',t=>{
 const {$,watch,cue}=mounted(t)
 const tactics=[
  {id:'giveGo',title:'패스 앤 무브',description:'공을 주고 빈 공간으로 움직여요.',criteria:[
    {label:'패스 후 이동',pass:true,fact:'8.9m'}, {label:'두 번 연결',pass:true,fact:'A → B → A'}]},
  {id:'escape',title:'패스로 압박 탈출',description:'상대와 벌어진 거리를 봐요.',criteria:[
    {label:'압박에서 벗어남',pass:true,fact:'1.3m → 4.1m'},{label:'뒤에서 지원',pass:false,fact:'16m 안 0명'},
    {label:'골문 쪽 전진',pass:null,fact:'공격 방향 필요'}]}]
 cue(20,'원투패스',{tactics,approximate:true,priority:2})
 const host=$('watchDeskTactics')
 const buttons=host.querySelectorAll('button')
 assert.equal(buttons.length,2)
 assert.match(buttons[1].textContent,/1\/3/)
 assert.doesNotMatch(host.textContent,/16m 안 0명/)
 buttons[1].click()
 assert.equal(buttons[1].getAttribute('aria-expanded'),'true')
 assert.equal($('watchDeskLock').hidden,false)
 assert.match(host.textContent,/1\.3m → 4\.1m/)
 assert.match(host.textContent,/다름.*16m 안 0명/)
 assert.match(host.textContent,/미확인.*공격 방향/)
 assert.match(host.textContent,/추정/)
 cue(21,'역습')
 assert.equal($('watchDeskPhase').textContent,'원투패스')
 buttons[0].click()
 assert.match(host.textContent,/8\.9m/)
 assert.doesNotMatch(host.textContent,/1\.3m/)
 $('watchDeskFollow').click()
 assert.equal(host.hidden,true)
 cue(9,'원투패스',{tactics,priority:2})
 watch.enter(false)
 assert.ok(!$('watchProofContent').childElementCount)
 $('watchWhy').click()
 const proof=$('watchProofContent')
 assert.match(proof.textContent,/8\.9m/)
 proof.querySelectorAll('.sv-tactics button')[1].click()
 assert.match(proof.textContent,/16m 안 0명/)
 $('watchProofClose').click()
 assert.doesNotMatch(proof.textContent,/8\.9m|4\.1m/)
})

test('전술 근거를 읽으며 두 모드 사이를 오갈 때 선택한 전술과 시점을 지킨다',t=>{
 const {cue,$,watch,calls}=mounted(t)
 const tactics=['바깥 전개','압박 탈출'].map((title,i)=>({id:'view-'+i,title,criteria:[
   {label:'맞은 단서',fact:'관측값 '+i,pass:true}]}))
 cue(18,'원투패스',{priority:2,tactics},{seekable:false})
 watch.enter(false)
 $('watchWhy').click()
 $('watchProofContent').querySelectorAll('.sv-tactics button')[1].click()
 cue(19,'다음 수비',{priority:2},{seekable:false})
 $('watchLeave').click()
 assert.equal(watch.active,false)
 assert.equal($('watchDeskPhase').textContent,'원투패스')
 assert.ok(!$('watchDeskLock').hidden)
 assert.match($('watchDeskHeld').textContent,/00:18/)
 assert.match($('watchDeskNow').textContent,/다음 수비/)
 assert.match($('watchDeskTactics').textContent,/관측값 1/)
 assert.doesNotMatch($('watchDeskTactics').textContent,/관측값 0/)
 cue(20,'더 늦은 장면',{priority:2,scene:3},{seekable:false})
 watch.enter(false)
 assert.equal($('watchFacts').hidden,false)
 assert.match($('watchProofLabel').textContent,/고정.*00:18.*원투패스/)
 assert.match($('watchProofContent').textContent,/관측값 1/)
 assert.equal($('watchProofAgain').hidden,true)
 assert.deepEqual(calls,[])
 $('watchProofClose').click()
 watch.leave()
 assert.ok($('watchDeskLock').hidden)
 assert.equal($('watchDeskPhase').textContent,'더 늦은 장면')
})
test('전체창에서 광고로 닫힌 해설은 기본 모드로 가져오지 않는다',t=>{
 const {cue,$,watch}=mounted(t)
 cue(13,'슛 시도')
 watch.enter(false)
 $('watchWhy').click()
 cue(14,'광고',{wait:'광고',scene:null})
 watch.leave()
 assert.equal($('watchDeskLock').hidden,true)
 assert.ok(!$('watchDeskWait').hidden)
 assert.equal($('watchDeskWait').textContent,'광고')
})

test('공격 팀과 수비 팀의 이름과 서로 다른 전술 단서를 나란히 읽는다',t=>{
 const {cue,$,watch}=mounted(t)
 cue(22.9,'상대 전진',{tactics:[{title:'동반 압박',id:'press',criteria:[{pass:true,label:'접근',fact:'두 명'}]}],
   opposing:{title:'빠른 역습',id:'counter',side:'A',approach:'중앙을 막아야겠죠.',criteria:[{pass:true,label:'즉시 전진',fact:'16m 앞'}]}})
 const desk=$('watchDeskTactics')
 assert.match(desk.textContent,/옐로.*빠른 역습/)
 desk.querySelectorAll('button')[1].click()
 assert.match(desk.textContent,/16m 앞/)
 assert.match(desk.textContent,/중앙을 막아야/)
 assert.match(desk.textContent,/00:22\.9/)
 assert.doesNotMatch(desk.textContent,/두 명/)
 watch.enter(false)
 assert.match($('watchProofContent').textContent,/옐로.*빠른 역습/)
 assert.match($('watchProofContent').textContent,/16m 앞/)
})

test('이전 패스의 확정 시각과 질문 후 확인한 선수 움직임의 시각을 섞지 않는다',async()=>{
 const {commentaryClock}=await import('../web/watch.mjs')
 const advance=commentaryClock()
 const cue={t:8,at:7,side:'A',scene:2,key:'long',phase:'패스 연결',next:'수비는 몇 명이 따라올까요?',observation:{topic:'수비 이동',key:'at8',tone:'next'}}
 advance(cue)
 const changes=[{result:true,key:'at8',at:9.3,line:'세 명이 이쪽으로 왔어요.',fact:'3명',phase:'측면 이동',tone:'next'}]
 advance({...cue,t:9})
 assert.ok(!advance({...cue,t:9.2,changes}).cue.reply)
 const answer=advance({...cue,t:9.35,changes})
 assert.equal(answer.cue.at,9.3)
 assert.match(answer.cue.facts[0],/1\.3초 뒤/)
 assert.equal(answer.cue.reply?.topic,'수비 이동')
 const held=advance({...cue,t:10.1,at:10.1,changes:[]})
 assert.equal(held.cue.at,9.3)
})

function initialPair(t) {
 const film=mounted(t)
 const {$,watch,cue,window}=film
 window.HTMLCanvasElement.prototype.getContext=()=>null
 const snapshot=(time,x,segment=1)=>({
   time,segment,size:[105,68],players:[{id:1,side:'H',xy:[x,28]}],pins:[{id:1,title:'공 근처'}],
   ball:[x,28],owner:1,trail:[]
 })
 const first=snapshot(10,45)
 first.option=[[45,28],[58,24]]
 const q={board:first,watchFor:{key:'out/2',topic:'패스 선택',tone:'next'},next:'옆으로 보낼까요?',prefer:'next'}
 const answer={at:13,priority:2,board:snapshot(13,56),
  answers:[{key:'out/2',start:11.3,tone:'good',line:'반대편으로 연결했어요.'}]}
 const play=(options={})=>{
  const live={seekable:false}
  cue(10,'선택지',q,live)
  watch.enter(false)
  cue(11,'운반 중',{},live)
  cue(12,'패스 중',{},live)
  cue(13,'반대편',{...answer,...options},live)
  cue(14,'반대편',{...answer,...options,board:{...(options.board||answer.board),time:14}},live)
  $('watchWhy').click()
 }
 return {...film,play,q,answer,snapshot}
}

test('되감을 수 없는 중계도 처음 고른 순간과 확인 순간을 비교한다. 기본 모드에서는 두 장면이 나란히 남는다',t=>{
 const {$,play,watch,cue,calls}=initialPair(t)
 play()
 assert.equal($('watchPair').hidden,false)
 assert.equal($('watchEarlier').hidden,true)
 assert.ok(!$('watchZoom').hidden)
 assert.equal($('watchZoom').getAttribute('aria-pressed'),'true')
 $('watchZoom').click()
 assert.equal($('watchZoom').getAttribute('aria-pressed'),'false')
 assert.match($('watchBefore').textContent,/00:10\.0/)
 assert.match($('watchAfter').textContent,/00:13\.0/)
 assert.equal($('watchAfter').getAttribute('aria-pressed'),'true')
 $('watchBefore').click()
 assert.match($('watchStillLabel').textContent,/점선.*제안/)
 assert.equal($('watchBefore').getAttribute('aria-pressed'),'true')
 cue(15,'바뀐 동작',{}, {seekable:false})
 assert.equal($('watchBefore').getAttribute('aria-pressed'),'true')
 $('watchAfter').click()
 assert.doesNotMatch($('watchStillLabel').textContent,/점선/)
 watch.leave()
 assert.ok(!$('watchDeskPair').hidden)
 assert.equal($('watchDeskPair').querySelectorAll('canvas').length,2)
 assert.equal($('watchDeskZoom').getAttribute('aria-pressed'),'false')
 $('watchDeskZoom').click()
 assert.match($('watchDeskPair').textContent,/근접/)
 assert.equal($('watchDeskZoom').getAttribute('aria-pressed'),'true')
 assert.match($('watchDeskPair').textContent,/00:10\.0.*00:13\.0/s)
 assert.match($('watchDeskPair').textContent,/선택지.*반대편/s)
 assert.deepEqual(calls,[])
 $('watchDeskFollow').click()
 assert.ok($('watchDeskPair').hidden)
 assert.doesNotMatch($('watchDeskPair').textContent,/선택지/)
})

test('과거 위치가 다르거나 새 카메라로 바뀌면 두 시점 비교를 제공하지 않는다',t=>{
 const {$,play,snapshot}=initialPair(t)
 play({board:snapshot(13,30,2)})
 assert.ok($('watchPair').hidden)
 assert.ok($('watchZoom').hidden)
 $('watchLeave').click()
 assert.ok($('watchDeskPair').hidden)
})

test('먼저 확인해 둔 결과를 나중에 읽어도 전술판과 느린 복기의 끝은 첫 관측에서 멈춘다',async()=>{
 const {commentaryClock}=await import('../web/watch.mjs')
 const {comparisonArea}=await import('../web/watch-map.mjs')
 const clock=commentaryClock()
 const q=t=>({t,at:t,key:'flank',side:'H',sport:'soccer',sides:[{id:'H',name:'홈'}],scene:1,
   phase:'측면',next:'누가 따라올까요?',observation:{key:'shift',tone:'next'},
   board:{players:[],ball:[50,24],size:[105,68],time:t}})
 clock(q(0))
 clock(q(1))
 const change={key:'shift',tone:'next',phase:'수비 이동',at:1.4,result:true,line:'한 명이 움직였어요.'}
 for(const t of [1.4,2.2,3.1])clock({...q(t),key:'after',changes:[change]})
 const {view}=clock({...q(4),key:'later'})
 assert.equal(view.cue.at,1.4)
 assert.equal(view.cue.board.time,1.4)
 assert.equal(view.cue.captured,1.4)
 assert.ok(comparisonArea(view.cue))
})

test('중간에 멈춰도 읽고 있던 질문과 관찰 시작 시각을 유지하고 재생하면 같은 움직임의 답을 보여 준다',async()=>{
  const {commentaryClock}=await import('../web/watch.mjs')
  const clock=commentaryClock()
  const turn=(t,phase='지원',extra={})=>({t,at:t,side:'A',scene:4,key:phase,phase,good:phase+' 관측',...extra})
  const first=turn(9,'압박',{good:'둘이 달라붙었죠. 누구에게 보낼까요?',watchFor:{key:'press',tone:'good',topic:'압박 탈출'}})
  const line=clock(first).view
  clock(turn(10))
  for(const t of [10.07,10.07])assert.equal(clock(turn(t),false,'all',true,true).view,line)
  const result=t=>turn(t,'연결',{at:11,priority:2,answers:[{key:'press',tone:'good',line:'이쪽으로 빼냈네요!',start:9.8}]})
  assert.equal(clock(result(11)).cue.reply?.at,9)
  clock(result(11.1),false,'all',true,true)
  clock(result(12))
  const answer=clock(result(13)).view
  assert.equal(answer.cue.reply.at,9)
  assert.equal(answer.cue.good,'이쪽으로 빼냈네요!')
  assert.equal(clock(result(13),false).view,answer)
})

test('멈춘 다음 다른 장면을 탐색하면 이전 질문의 응답을 만들지 않는다',async()=>{
  const {commentaryClock}=await import('../web/watch.mjs')
  const clock=commentaryClock()
  const cue=(t,k)=>({t,at:t,side:'A',scene:4,key:k,phase:k,good:k})
  clock({...cue(9,'누구에게 보낼까요?'),watchFor:{key:'q',tone:'good',topic:'압박'}})
  clock(cue(9.02,'밀착'),false,'all',true,true)
  clock(cue(9.15,'돌파'),false)
  const answer=clock({...cue(10,'패스'),answers:[{key:'q',tone:'good',line:'아까 봤죠?'}]})
  assert.equal(answer.cue.reply,undefined)
  assert.equal(answer.view.cue.good,'돌파')
})

test('관찰 결과인 답변은 제안과 구별해서 두 모드 모두 실제 전개로 표시한다',t=>{
  const {cue,watch,$}=mounted(t)
  cue(5,'압박',{watchFor:{key:'q',topic:'압박',tone:'caution'}})
  watch.enter(false)
  for(let t=6;t<=9;t++)cue(t,'패스',{at:6,priority:2,answers:[
   {key:'q',topic:'압박 뒤 선택',line:'짧게 내줬어요.',tone:'next',result:true}
  ]})
  assert.equal($('watchTone').textContent,'실제 전개')
  assert.match($('watchDeskLines').textContent,/실제 전개짧게/)
  assert.match($('watchDeskFacts').textContent,/압박 뒤 선택/)
  $('watchWhy').click()
  assert.match($('watchProofContent').textContent,/실제 전개짧게/)
})

test('전체창에서 지나간 일상 해설도 다시 읽고 실제 시계를 돌리지 않고 근거를 연다',async t=>{
 const {$,watch,cue,calls,doc}=mounted(t)
 cue(1,'압박',{caution:'가까운 수비를 한 번 더 봐요.'})
 watch.enter(false)
 for(let i=2;i<9;i++)cue(i,'압박')
 assert.ok($('watchSpeech').hidden)
 assert.equal($('watchHistory').hidden,false)
 $('watchHistory').click()
 const notes=$('watchNotes')
 assert.equal(notes.parentElement,$('watchLog'))
 assert.ok(notes.open)
 const rows=notes.querySelectorAll('button[data-note]')
 assert.equal(rows.length,1)
 assert.match(rows[0].textContent,/00:01.0.*아쉬운 점.*가까운 수비/)
 rows[0].click()
 assert.equal($('watchFacts').hidden,false)
 assert.equal(doc.activeElement,$('watchProofClose'))
 assert.match($('watchProofContent').textContent,/가까운 수비.*압박 근거/)
 assert.equal($('watchClock').textContent,'00:08')
 assert.deepEqual(calls,[])
})

test('기본 모드에서 팀과 평가별로 한마디를 찾고 갱신하기 전에는 새 해설이 단추 위치를 바꾸지 않는다',t=>{
 const {$,watch,cue,calls,window}=mounted(t)
 cue(10,'전방 압박',{priority:2,caution:'틈이 벌어져요'})
 cue(11,'역습',{priority:2,side:'A',caution:'간격을 봐요'})
 cue(12,'돌파',{priority:2,side:'A',prefer:'good',good:'공을 잘 지키네요'})
 const notes=$('watchNotes')
 assert.equal(notes.parentElement,$('watchDesk'))
 assert.equal(notes.nextElementSibling,$('watchDeskScene'))
 const buttons=()=>[...notes.querySelectorAll('button[data-note]')]
 notes.querySelector('summary').click()
 assert.equal(buttons().length,3)
 for (const [id,value] of [['Team','A'],['Tone','caution']]){
  $('watchNotes'+id).value=value
  $('watchNotes'+id).dispatchEvent(new window.Event('change'))
 }
 assert.equal(buttons().length,1)
 const button=buttons()[0]
 assert.match(button.textContent,/옐로.*역습.*간격을 봐요/)
 cue(13,'마무리',{priority:2,side:'A'})
 assert.equal(buttons()[0],button)
 assert.match($('watchNotesNew').textContent,/새 해설 1/)
 assert.ok($('watchNotesNew').previousElementSibling.contains(button))
 $('watchNotesNew').click()
 assert.equal(buttons().length,2)
 buttons()[1].click()
 assert.ok(!notes.open)
 assert.equal($('watchDeskPhase').textContent,'역습')
 assert.match($('watchDeskNow').textContent,/마무리/)
 assert.deepEqual(calls,[])
 $('watchDeskFollow').click()
 assert.equal($('watchDeskPhase').textContent,'마무리')
 watch.reset(true)
 assert.ok(!$('watchNotes')||$('watchNotes').hidden)
 assert.doesNotMatch($('watchDesk').textContent,/역습|압박/)
})

test('최근 해설은 같은 장면의 숫자 흔들림을 중복 기록하지 않고 이전 경기와 숨긴 화면을 제외한다',t=>{
 const {$,watch,cue,window}=mounted(t)
 for(let i=0;i<30;i++)cue(i*.15,'선수 간격',{caution:'상대까지 '+i+'m'})
 $('watchNotes').querySelector('summary').click()
 assert.equal($('watchNotes').querySelectorAll('button[data-note]').length,1)
 cue(6,'새 구간',{priority:2})
 assert.doesNotMatch($('watchNotes').textContent,/선수 간격/)
 watch.enter(false)
 $('watchClean').click()
 cue(7,'숨긴 전개',{priority:2})
 cue(8,'숨긴 점수',{priority:3})
 cue(9,'다른 장면')
 $('watchClean').click()
 $('watchHistory').click()
 const root=$('watchNotes')
 if(!root.open)root.querySelector('summary').click()
 assert.doesNotMatch(root.textContent,/숨긴/)
 cue(10,'광고',{wait:'광고',scene:0})
 assert.ok($('watchLog').hidden)
 assert.doesNotMatch($('watchBroadcast').textContent,/새 구간|숨긴/)
 cue(11,'재개',{revision:2})
 $('watchLevel').value='off'
 $('watchLevel').dispatchEvent(new window.Event('change'))
 assert.ok($('watchHistory').hidden)
 assert.doesNotMatch($('watchDesk').textContent,/새 구간|재개/)
})

test('0.1초 뒤로 탐색한 정지 화면과 일시 정지 직후 도착한 마지막 프레임을 구별한다', t=>{
  for(const pausedHere of [false,true]){
    const {$,watch,cue}=mounted(t)
    cue(8,'압박',{watchFor:{key:'a',topic:'압박',tone:'caution'}})
    watch.enter(false)
    cue(8.1,'몸싸움',{},{playing:false,pausedHere})
    assert.match($('watchComment').textContent,pausedHere?/압박/:/몸싸움/)
    cue(9,'탈출',{priority:2,answers:[{key:'a',tone:'good',line:'잘 빠져나갔어요.'}]})
    assert.equal(!$('watchDeskCall').hidden,pausedHere)
  }
})

test('중계의 방향 표시는 관전 팀을 따르고 기본 분석은 해설 팀을 따르며 근거 시각을 고정할 수 있다', t=>{
 const {$,window,watch,cue}=mounted(t)
 window.HTMLCanvasElement.prototype.getContext=()=>null
 const board={size:[105,68],players:[{id:1,xy:[32,26],side:'H'}],ball:[33,24]}
 const direction={home:1,source:'대형 추정',detail:'최근 다섯 구간'}
 cue(3,'측면',{board,direction,side:'A'})
 assert.match($('watchDeskDirection').textContent,/공격 ←.*대형 추정/)
 assert.equal($('watchDeskDirection').title,direction.detail)
 watch.enter(false)
 assert.match($('watchMapDirection').textContent,/블루.*공격 →.*대형 추정/)
 $('watchTeam').value='A'
 $('watchTeam').dispatchEvent(new window.Event('change'))
 assert.match($('watchMapDirection').textContent,/옐로.*공격 ←/)
 $('watchLeave').click()
 $('watchDeskWhy').click()
 cue(4,'중앙',{board,direction:{home:-1,source:'골키퍼 추정',detail:'골키퍼 위치'},side:'A'})
 assert.match($('watchDeskDirection').textContent,/공격 ←/)
 $('watchDeskFollow').click()
 assert.match($('watchDeskDirection').textContent,/공격 →.*골키퍼 추정/)
 watch.enter(false)
 cue(5,'미확인',{board})
 assert.ok($('watchMapDirection').hidden)
 assert.doesNotMatch($('watchMapDirection').textContent,/←|→/)
})

test('지금 전술은 직전 해설과 별개로 누른 순간을 고정하고 중계의 진행과 복귀에 간섭하지 않는다', t => {
  const { $, watch, cue, calls, doc } = mounted(t)
  cue(10,'중원 경합')
  watch.enter(false)
  cue(10.4,'우측 전개')
  assert.match($('watchComment').textContent,/중원 경합/)
  assert.equal($('watchNow').hidden,false)
  $('watchNow').click()
  assert.equal($('watchFacts').hidden,false)
  assert.match($('watchProofLabel').textContent,/10\.4.*우측 전개/)
  assert.match($('watchProofContent').textContent,/우측 전개 좋아요/)
  assert.equal($('watchNow').getAttribute('aria-expanded'),'true')
  assert.equal($('watchWhy').getAttribute('aria-expanded'),'false')
  cue(11.1,'중앙 침투')
  assert.match($('watchProofContent').textContent,/우측 전개 아쉬워요/)
  assert.equal($('watchRefresh').disabled,false)
  $('watchRefresh').click()
  assert.match($('watchProofContent').textContent,/중앙 침투 아쉬워요/)
  assert.equal($('watchRefresh').disabled,true)
  cue(11.9,'공격 전환')
  $('watchProofClose').click()
  assert.equal(doc.activeElement,$('watchNow'))
  assert.equal($('watchFacts').hidden,true)
  assert.equal($('watchNow').getAttribute('aria-expanded'),'false')
  assert.deepEqual(calls,[])
})
test('지금 전술은 핵심만에서도 직접 볼 수 있고 자동 기록을 만들지 않는다', async t=>{
  const { $, window, watch, cue }=mounted(t,{seek:null})
  cue(0,'역습')
  watch.enter(false)
  $('watchLevel').value='key'
  $('watchLevel').dispatchEvent(new window.Event('change'))
  cue(.3,'후방 빌드업')
  assert.equal($('watchSpeech').hidden,true)
  $('watchNow').click()
  cue(.8,'왼쪽 전진')
  assert.match($('watchProofLabel').textContent,/후방 빌드업/)
  assert.ok($('watchProofAgain').hidden)
  assert.ok($('watchHistory').hidden)
  await watch.leave()
  assert.equal($('watchDeskFacts').hidden,false)
  assert.match($('watchDeskHeld').textContent,/00\.3/)
  await watch.enter(false)
  assert.match($('watchProofContent').textContent,/후방 빌드업/)
  assert.ok($('watchHistory').hidden)
})
test('지금 전술은 광고·관측 공백·미래 시각·해설 끄기에서 오래된 장면을 보여주지 않는다',t=>{
  const { $, window, watch, cue }=mounted(t)
  cue(3,'첫 전개')
  watch.enter(false)
  $('watchNow').click()
  cue(3.1,'대기',{wait:'관측 중',soft:true})
  assert.ok($('watchRefresh').disabled)
  $('watchRefresh').click()
  assert.match($('watchProofLabel').textContent,/첫 전개/)
  $('watchProofClose').click()
  $('watchNow').click()
  assert.ok($('watchFacts').hidden)
  cue(3.5,'광고',{wait:'광고',scene:null})
  assert.ok($('watchNow').hidden)
  cue(3.8,'미래',{at:8})
  $('watchNow').click()
  assert.ok($('watchFacts').hidden)
  cue(4,'복귀')
  $('watchClean').click()
  assert.ok($('watchNow').hidden)
  $('watchClean').click()
  assert.equal($('watchNow').hidden,false)
  $('watchLevel').value='off'
  $('watchLevel').dispatchEvent(new window.Event('change'))
  assert.ok($('watchNow').hidden)
})

test('한 선수 고정은 숫자 0번도 포함해 두 화면을 오가고 같은 시각에서 출발한 복기와 광고를 구분한다',async t=>{
 const frames=Array.from({length:21},(_,i)=>({t:8+i/10,board:{
   size:[105,68],time:8+i/10,owner:0,
   players:[{id:0,xy:[25+.4*i,21],side:'H',label:'T19'},{id:2,xy:[35,21],side:'A',label:'T50'}],
   pins:[{id:0,title:'공 근처'},{id:2,title:'견제'}]
 }}))
 let loads=0
 const {watch,cue,$,window,calls}=mounted(t,{motion:()=>{loads++;return frames}})
 window.HTMLCanvasElement.prototype.getContext=()=>null
 cue(10,'측면',{board:frames.at(-1).board,direction:{home:1},at:9})
 await watch.enter(false)
 assert.equal(loads,0)
 $('watchNow').click()
 assert.match($('watchProofLabel').textContent,/00:10\.0/)
 const target=$('watchPinKey')
 const picks=target.querySelectorAll('button')
 assert.equal(picks.length,2)
 picks[0].click()
 assert.match(target.textContent,/공격.*8\.0m/)
 assert.match(target.textContent,/T50.*10\.0.*2\.0m/)
 assert.equal(picks[0].getAttribute('aria-pressed'),'true')
 const motion=$('watchMotionAt')
 motion.value=0
 motion.dispatchEvent(new window.Event('input'))
 assert.doesNotMatch(target.textContent,/공격.*8\.0m/)
 motion.value=motion.max
 motion.dispatchEvent(new window.Event('input'))
 assert.match(target.textContent,/공격.*8\.0m/)
 await watch.leave()
 const actors=$('watchDeskActors')
 assert.ok(!actors.hidden)
 assert.match(actors.textContent,/공격.*8\.0m/)
 assert.equal(actors.querySelector('canvas').hidden,false)
 actors.querySelectorAll('button')[1].click()
 assert.match(actors.textContent,/자리를 지켰어요/)
 const n=loads
 cue(10.55,'다른 장면')
 assert.equal(loads,n)
 await watch.enter(false)
 assert.match(target.textContent,/자리를 지켰어요/)
 assert.deepEqual(calls,[])
 cue(11,'광고',{wait:'경기 외 화면'})
 assert.equal(target.textContent,'')
 assert.equal(actors.textContent,'')
})

test('배치만 확인돼도 지금 전술에서 볼 수 있고 자동 해설·기록은 만들지 않는다',async t=>{
 const {$,cue,watch,window,calls}=mounted(t)
 window.HTMLCanvasElement.prototype.getContext=()=>null
 const setup={wait:'대형 관측 중',key:'loose',soft:true}
 const moment=at=>({t:at,at,start:at-.6,scene:2,side:'H',sides:[{id:'H',name:'블루'},{id:'A',name:'옐로'}],
   sport:'soccer',passive:true,phase:'중앙 배치 · 3 대 2',next:'수비가 좁힐까요?',facts:['같은 구역에 계속 보인 선수']})
 cue(4,'움직임', {...setup,layout:moment(4)})
 assert.match($('watchDeskPhase').textContent,/중앙 배치/)
 assert.equal($('watchDeskWait').hidden,true)
 assert.equal($('watchNotes'),null)
 await watch.enter(false)
 assert.ok(!$('watchNow').disabled && !$('watchNow').hidden)
 assert.ok($('watchHistory').hidden && $('watchSpeech').hidden)
 $('watchNow').click()
 assert.match($('watchProofLabel').textContent,/중앙 배치/)
 assert.match($('watchProofContent').textContent,/수비가 좁힐까요/)
 cue(4.5,'보류',setup)
 assert.ok($('watchRefresh').disabled)
 $('watchProofClose').click()
 assert.ok(!$('watchNow').hidden)
 assert.ok($('watchNow').disabled)
 cue(4.7,'다른 장면',{...setup,layout:moment(5.1)})
 $('watchNow').click()
 assert.ok($('watchFacts').hidden)
 cue(4.9,'광고',{...setup,wait:'광고',soft:false,layout:moment(4.9)})
 assert.ok($('watchNow').hidden)
 assert.equal($('watchDeskPhase').textContent,'')
 assert.deepEqual(calls,[])
})
test('같은 폭 안에서 배치만 바뀔 때는 기본 모드 정보가 매 프레임 깜빡이지 않는다',t=>{
 const {cue,$}=mounted(t)
 const show=(t,phase,extra={},playing=true)=>cue(t,'관측 중',{wait:'대형 관측 중',key:'loose',soft:true,
    layout:{phase,side:'H',sides:[{id:'H',name:'홈'}],t,at:t,scene:2,passive:true,next:'지켜보세요'},...extra},{playing})
 show(2,'한쪽')
 show(2.2,'반대쪽')
 assert.equal($('watchDeskPhase').textContent,'한쪽')
 show(3.2,'반대쪽')
 assert.equal($('watchDeskPhase').textContent,'반대쪽')
 show(3.4,'정지',{},false)
 assert.equal($('watchDeskPhase').textContent,'정지')
 show(3.5,'가림',{obscured:true})
 assert.equal($('watchDeskPhase').textContent,'')
})

test('공유 영상 시차는 위치 판정이 어려워도 보이고 기본 모드에서 대기 이유를 풀어 쓴다', t => {
  const { $, watch, cue }=mounted(t)
  const wait={wait:'경기장 기준점 부족',soft:true,situation:'화면 위치만 표시',
    waitDetail:'경기장 선이 잘 보이면 실제 거리와 패스도 짚어 드릴게요.'}
  const live={live:true,source:'공유 · 1.3초 전'}
  cue(2,'',wait,live)
  assert.match($('watchDeskWait').textContent,/실제 거리와 패스/)
  assert.equal($('watchDeskFeed').textContent,live.source)
  assert.equal($('watchDeskFeed').hidden,false)
  watch.enter(false)
  assert.equal($('watchStatus').textContent,live.source)
  assert.equal($('watchPulse').textContent,wait.situation)
  cue(3,'광고',{wait:'광고',scene:null},live)
  assert.equal($('watchStatus').textContent,'광고')
  assert.ok($('watchPulse').hidden)
  watch.leave()
  cue(4,'공간 확보',{},live)
  assert.equal($('watchDeskFeed').textContent,live.source)
  cue(5,'전방 압박',{}, {source:'다시보기'})
  assert.equal($('watchStatus').textContent,'다시보기')
  assert.ok($('watchDeskFeed').hidden)
  assert.equal($('watchDeskFeed').textContent,'')
})

test('골 직전 전술판은 해설 근거에서만 보이고, 득점이 확인된 현재 영상에 과거 위치를 씌우지 않는다',async t=>{
 const frames=Array.from({length:15},(_,i)=>({t:3.6+i/10,board:{
  size:[105,68],time:3.6+i/10,owner:11,
  players:[{id:11,xy:[18-i*.4,31],side:'H',label:'T11'},{id:12,xy:[7,32],side:'A',label:'T12'}],
  pins:[{id:11,title:'공 근처'},{id:12,title:'골키퍼 추정'}]
 }}))
 const tapped=[]
 const {watch,cue,$,window,calls}=mounted(t,{motion:c=>{tapped.push(c.t);return frames}})
 window.HTMLCanvasElement.prototype.getContext=()=>null
 const leadIn={t:5,scene:2,start:3.4,at:5,board:frames.at(-1).board,mapLabel:'득점 자막 전 · 골문 앞 배치',
   sport:'soccer',side:'H',sides:[{id:'H',name:'파랑'},{id:'A',name:'빨강'}]}
 leadIn.approach={...leadIn,t:3.6,board:frames[0].board}
 cue(12,'득점 장면',{priority:3,start:3.4,leadIn})
 await watch.enter(false)
 assert.deepEqual(tapped,[])
 assert.ok($('watchMap').hidden)
 $('watchWhy').click()
 assert.deepEqual(tapped,[5])
 assert.match($('watchProofLabel').textContent,/00:12/)
 assert.match($('watchMotionTime').textContent,/00:05\.0/)
 assert.match($('watchStillLabel').textContent,/득점 자막 전/)
 assert.ok(!$('watchZoom').hidden)
 assert.match($('watchAfter').textContent,/골문 앞.*00:05/)
 $('watchBefore').click()
 assert.match($('watchBefore').textContent,/접근.*00:03/)
 assert.equal($('watchMotion').hidden,true)
 $('watchAfter').click()
 assert.ok(!$('watchStill').hidden && !$('watchMotion').hidden)
 assert.ok($('watchMarks').hidden)
 await watch.leave()
 const panel=$('watchDeskActors')
 const pair=$('watchDeskPair')
 assert.equal(pair.querySelectorAll('canvas').length,2)
 assert.match(pair.textContent,/접근.*00:03.*골문 앞.*00:05/)
 assert.ok(!panel.hidden)
 assert.match(panel.textContent,/00:05\.0.*득점 자막 전/)
 assert.equal(panel.querySelector('canvas').hidden,true)
 assert.deepEqual(calls,[])
 $('watchDeskAgain').click()
 assert.deepEqual(calls,[3.4])
})

test('전체창 공유 제어는 기록만 멈췄다 계속하며, 모드 전환이나 닫기와 공유 종료를 구분한다',async t=>{
 let paused=false, running=true, toggles=0, stops=0
 const token={}
 const {watch,cue,$,window,doc}=mounted(t,{capture:()=>running?{
   token,paused, pause(){paused=!paused;toggles++},stop(){running=false;stops++}
 }:null})
 const changed=()=>new Promise(resolve=>window.setTimeout(resolve,0))
 cue(34,'압박')
 assert.ok($('watchShare').hidden)
 await watch.enter(false)
 assert.equal($('watchShare').hidden,false)
 assert.match($('watchShare').textContent,/연결됨/)
 $('watchShare').click()
 assert.equal($('watchSharePanel').hidden,false)
 assert.match($('watchShareHelp').textContent,/연결.*계속/)
 $('watchSharePause').click()
 await changed()
 assert.equal(toggles,1)
 assert.match($('watchShare').textContent,/멈춤/)
 assert.match($('watchSharePause').textContent,/계속/)
 assert.equal($('watchSpeech').hidden,true)
 assert.equal($('watchMap').hidden,true)
 assert.ok($('watchFacts').hidden)
 assert.ok($('watchSharePanel').hidden)
 assert.ok(watch.active)
 $('watchShare').click()
 doc.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}))
 assert.ok($('watchSharePanel').hidden)
 assert.equal(doc.activeElement,$('watchShare'))
 assert.equal(stops,0)
 await watch.leave()
 assert.equal(stops,0)
 assert.ok(paused)
 await watch.enter(false)
 $('watchShare').click()
 $('watchSharePause').click()
 await changed()
 assert.equal(toggles,2)
 assert.equal(paused,false)
 assert.ok($('watchSpeech').hidden)
 assert.match($('watchStatus').textContent,/분석 재개/)
 cue(37,'탈압박')
 assert.match($('watchComment').textContent,/탈압박/)
 $('watchClean').click()
 assert.ok(!$('watchShare').hidden)
 $('watchShare').click()
 $('watchShareStop').click()
 await changed()
 assert.equal(stops,1)
 assert.ok(!$('watchDesk').hidden)
 assert.equal(watch.active,false)
 assert.ok($('watchShare').hidden)
})

test('전체창 공유 중 중복 명령과 새 공유에 이전 메뉴를 적용하는 일을 막고, 실패해도 제어를 복구한다', async t=>{
 let token={},pending,actions=0
 const {watch,cue,$,window}=mounted(t,{capture:()=>({
  token,paused:false,stop:async()=>{actions++;await new Promise(r=>{pending=r});throw Error('local failure')}
 })})
 cue(4,'테니스')
 await watch.enter(false)
 $('watchShare').click()
 assert.ok($('watchSharePause').hidden)
 token={}
 $('watchShareStop').click()
 assert.equal(actions,0)
 assert.ok($('watchSharePanel').hidden)
 $('watchShare').click()
 $('watchShareStop').click()
 $('watchShareStop').click()
 assert.equal(actions,1)
 assert.ok($('watchShareStop').disabled)
 pending()
 await new Promise(r=>window.setTimeout(r,0))
 assert.ok(watch.active)
 assert.equal($('watchShareStop').disabled,false)
 assert.match($('watchShareHelp').textContent,/종료.*다시|종료.*실패/)
 assert.doesNotMatch($('watchBroadcast').textContent,/local failure/)
})

test('전체창 공유 메뉴는 일반 다시보기에 나타나지 않고 일시정지한 공유의 이전 장면은 복기를 허용한다', async t=>{
 let sharing=false
 const {watch,cue,$}=mounted(t,{capture:()=>sharing?{token:'old',paused:true,reviewing:true,stop(){}}:null})
 cue(10,'다시보기')
 await watch.enter(false)
 assert.ok($('watchShare').hidden && $('watchSharePanel').hidden)
 sharing=true
 cue(11.1,'이전 시점')
 assert.ok(!$('watchShare').hidden)
 assert.equal($('watchSpeech').hidden,false)
 $('watchShare').click()
 sharing=false
 cue(11.6,'다시보기')
 assert.ok($('watchShare').hidden && $('watchSharePanel').hidden)
})

test('선수 위치는 보이고 공만 놓쳤다면 앞서 확인한 질문의 답은 그 시점에 묶어 보여 준다',async()=>{
  const {commentaryClock}=await import('../web/watch.mjs')
  const shot=t=>({sport:'soccer',scene:4,period:1,t,at:t,side:'A',sides:[{id:'A'}],
    board:{time:t,size:[105,68],players:[{id:12,side:'A',xy:[34+t,25]}]}})
  const run=(other={},held=false)=>{
    const clock=commentaryClock()
    const prompt={...shot(1),key:'press',phase:'수비 접근',caution:'옆에 수비가 붙었어요.',
        watchFor:{key:'release/12',topic:'압박',tone:'caution'}}
    const reply={...shot(1.8),key:'pass',phase:'패스 연결',priority:2,
        answers:[{key:'release/12',start:1.2,since:.9,tone:'good',line:'짧게 풀었어요.'}]}
    clock(prompt)
    clock(reply)
    const loose=t=>({...shot(t),wait:'대형 관측 중',key:'loose',soft:true})
    for(let t=2;t<=4.5;t+=.25)clock(loose(t))
    return clock({...loose(4.8),...other},true,'all',!held)
  }
  const v=run()
  assert.equal(v.view?.cue.good,'짧게 풀었어요.')
  assert.equal(v.view.cue.reply.at,1)
  assert.equal(v.view.cue.board.time,1.8)
  assert.equal(v.view.cue.captured,1.8)
  assert.equal(v.view.cue.delayed,true)
  assert.equal(v.cue.board.time,4.8)
  assert.equal(v.view.cue.start,1)
  for(const other of [{scene:5},{period:2},{obscured:true},{board:null},{key:'cut'},
      {wait:'광고',soft:false},{board:{time:4.1,size:[105,68]}},{board:{time:4.8,size:[105,68],screen:true}}]){
    assert.ok(!run(other).view?.cue.reply)
  }
  assert.ok(!run({},true).view)
})

function crossingPlayers(t) {
  const view=playerFilm(t)
  const at=(time,x,label='T17')=>view.feed(time,.4,{board:{
    time,size:[105,68],aspect:16/9,owner:17,pins:[{id:17,title:'공 근처',kind:'owner'}],
    players:[{id:17,label,xy:[50,29],spot:[.46,.47],side:'H',spotHeight:.09},
      {id:52,label:'T52',xy:[52,30],spot:[x,.47],side:'A',spotHeight:.096}]
  }})
  at(3,.68)
  view.watch.enter(false)
  return {...view,at}
}

test('선수가 서로 가리면 추적 번호를 그대로 받아도 역할 표시는 그 자리에서 끝난다',t=>{
  const {$,at}=crossingPlayers(t)
  $('watchLocate').click()
  assert.equal($('watchMarks').children.length,1)
  at(3.1,.475)
  assert.ok($('watchMarks').hidden)
  at(3.2,.6)
  $('watchWhy').click()
  assert.ok($('watchMarks').hidden)
  $('watchProofClose').click()
  $('watchLocate').click()
  $('watchLocate').click()
  assert.ok($('watchMarks').hidden)
})

test('표시를 나중에 켜도 계속 관측한 선수만 짚는다. 끊긴 역할은 재등장시 따라가지 않는다',t=>{
  const {$,at}=crossingPlayers(t)
  at(3.1,.67)
  at(3.2,.68)
  $('watchLocate').click()
  assert.equal($('watchMarks').children.length,1)
  $('watchLocate').click()
  at(3.3,.475)
  at(3.4,.66)
  $('watchLocate').click()
  assert.ok($('watchMarks').hidden)
})

test('팀과 추적 번호가 같아도 등번호 표기가 달라지면 새 사람에게 이전 역할을 붙이지 않는다',t=>{
  const {$,at}=crossingPlayers(t)
  $('watchLocate').click()
  at(3.15,.66,'#11')
  assert.ok($('watchMarks').hidden)
})

for(const merge of ['등장','사라짐','유지','분리'])test('선수 상자 사이의 겹침과 분리를 함께 본다 · '+merge,t=>{
  const {watch,feed,$}=playerFilm(t)
  const body={spotHeight:.1,spotWidth:.04}
  const frame=(ts,other,small=false)=>{
    const b={time:ts,size:[105,68],aspect:16/9,owner:17,
      players:[{id:17,...body,label:'T17',side:'H',xy:[35,25],spot:[.4,.32]}],
      pins:[{id:17,title:'받은 선수'}]}
    if(other)b.players.push({id:27,...body,side:'A',xy:[36,27],spot:[small ? .422:.43,.32],spotWidth:small ? .007:.04})
    feed(ts,.4,{board:b})
  }
  frame(4,merge!=='등장',merge==='분리')
  watch.enter(false)
  $('watchLocate').click()
  assert.equal($('watchMarks').children.length,1)
  frame(4.17,merge==='등장' || merge==='유지')
  assert.equal($('watchMarks').hidden,merge==='등장' || merge==='사라짐')
})

test('공유 지연은 관전 제어와 기본 모드에 표시하되 멈춤과 복기 중에는 실시간 경고를 숨긴다',async t=>{
  let paused=false,reviewing=false
  const token={},health={label:'분석 지연',detail:'화면이 3.1초 늦어요.',source:'공유 · 3.1초 전'}
  const {watch,cue,$}=mounted(t,{capture:()=>({token,health,paused,reviewing,pause(){},stop(){}})})
  cue(5,'압박')
  await watch.enter(false)
  assert.match($('watchShare').textContent,/분석 지연/)
  $('watchShare').click()
  assert.match($('watchShareHelp').textContent,/3\.1초/)
  paused=true
  cue(6,'멈춤')
  assert.doesNotMatch($('watchShareHelp').textContent,/3\.1초/)
  assert.equal($('watchShare').textContent,'분석 멈춤')
  paused=false
  reviewing=true
  cue(7,'이전')
  assert.doesNotMatch($('watchShare').textContent,/분석 지연/)
  reviewing=false
  cue(9,'압박')
  await watch.leave()
  assert.match($('watchDeskFeed').textContent,/분석 지연/)
})

test('공 강조는 켜고 끌 수 있으며 해설 사이에도 실제 영화 크기와 표시 시각을 따른다',async t=>{
  const picture={left:70,top:100,width:1000,height:700}
  const node={getBoundingClientRect:()=>picture,videoWidth:1280,videoHeight:720}
  const {watch,cue,$}=mounted(t,{image:()=>({node})})
  const box=$('watchBroadcast')
  box.getBoundingClientRect=()=>({left:20,top:50,width:1100,height:820})
  let times=[]
  const ballLight=(at,playing)=>{
    times.push([at,playing])
    return at>=5.04?null:{time:at,point:[.2,.4],radius:18/1280}
  }
  cue(4,'첫 장면')
  await watch.enter(false)
  const button=$('watchBallToggle'),spot=$('watchBall')
  assert.ok(button.hidden && spot.hidden)
  cue(5,'패스',{}, {ballLight})
  assert.ok(!button.hidden && spot.hidden)
  assert.deepEqual(times,[])
  button.click()
  assert.equal(button.getAttribute('aria-pressed'),'true')
  assert.equal(spot.hidden,false)
  assert.equal(spot.style.left,'250px')
  assert.equal(spot.style.top,'344px')
  assert.deepEqual(times.at(-1),[5,true])
  $('watchWhy').click()
  assert.equal(spot.hidden,true)
  $('watchProofClose').click()
  assert.equal(spot.hidden,false)
  $('watchHistory').click()
  assert.equal(spot.hidden,true)
  $('watchHistory').click()
  assert.equal(spot.hidden,false)
  cue(5.04,'패스',{}, {ballLight})
  assert.ok(spot.hidden)
  assert.equal(button.getAttribute('aria-pressed'),'true')
  cue(4.1,'압박',{}, {ballLight,playing:false})
  assert.equal(spot.hidden,false)
  $('watchClean').click()
  assert.equal(spot.hidden,true)
  $('watchClean').click()
  assert.equal(spot.hidden,false)
  button.click()
  assert.ok(spot.hidden)
  assert.equal(button.getAttribute('aria-pressed'),'false')
  button.click()
  await watch.leave()
  assert.ok(spot.hidden)
})

test('score context keeps tradeoffs in the desk and one short line over the broadcast',t=>{
  const {$,watch,cue}=mounted(t)
  const stakes={label:'한 골 앞선 상황',detail:'여기서 공을 지키면 뒤에서 다시 설 시간이 생겨요.',tone:'caution',
    line:'한 골 앞서죠. 여기서 무리할 필요가 있을까요?',margin:1}
  cue(10,'압박',{stakes})
  assert.match($('watchDeskLines').textContent,/한 골 앞서죠/)
  assert.match($('watchDeskStakes').textContent,/한 골 앞.*다시 설 시간/)
  watch.enter(false)
  assert.match($('watchSpeech').textContent,/한 골 앞서죠/)
  assert.doesNotMatch($('watchSpeech').textContent,/다시 설 시간/)
  $('watchWhy').click()
  assert.match($('watchFacts').textContent,/다시 설 시간/)
})

test('confirming shirts is optional, explicit and independent of focus, filters or score',t=>{
  const {$,watch,cue,window}=mounted(t), choices=[]
  const colors=[{id:'H',name:'블루',color:'#1019af'},{id:'A',name:'옐로',color:'#ffd209'}]
  const opts={kits:{confirm:swap=>choices.push(swap),confirmed:false}}
  cue(0,'준비')
  assert.ok($('watchDeskKits').hidden)
  cue(.4,'패스',{sides:colors,score:[1,0]},opts)
  assert.equal($('watchDeskKits').hidden,false)
  $('watchDeskKits').click()
  assert.match($('watchDeskKitPanel').textContent,/블루.*옐로/s)
  $('watchDeskKitCancel').click()
  assert.deepEqual(choices,[])
  $('watchDeskKits').click()
  $('watchDeskKitKeep').click()
  assert.deepEqual(choices,[false])
  watch.enter(false)
  assert.ok(!$('watchKits').hidden)
  $('watchKits').click()
  assert.ok(!$('watchKitPanel').hidden)
  window.document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))
  assert.ok($('watchKitPanel').hidden && watch.active)
  $('watchKits').click()
  $('watchKitReverse').click()
  assert.deepEqual(choices,[false,true])
  assert.equal($('watchTeam').value,'')
  assert.match($('watchScore').textContent,/1.*0/)
  cue(.9,'패스',{sides:colors},{kits:{...opts.kits,confirmed:true}})
  assert.ok($('watchKits').hidden)
  $('watchTeam').value='kits'
  $('watchTeam').dispatchEvent(new window.Event('change'))
  assert.equal($('watchTeam').value,'')
  assert.equal($('watchKitPanel').hidden,false)
  watch.reset(true)
  assert.ok($('watchKitPanel').hidden && $('watchDeskKits').hidden)
  assert.deepEqual(choices,[false,true])
})

test('kit choices tolerate small colour drift but never outlive the displayed team names',t=>{
  const {$,cue}=mounted(t)
  const opts={kits:{confirm:()=>assert.fail(),confirmed:false}}
  const kits=(name,color)=>[{id:'H',name,color},{id:'A',name:'TWO',color:'#ffffcc'}]
  cue(10,'시작',{sides:kits('ONE','#336699')},opts)
  $('watchDeskKits').click()
  const item=$('watchDeskTeam').options[1]
  cue(10.3,'관전',{sides:kits('ONE','#326897')},opts)
  assert.equal(item,$('watchDeskTeam').options[1])
  assert.equal($('watchDeskKitPanel').hidden,false)
  cue(10.6,'관전',{sides:kits('다른 팀','#326897')},opts)
  assert.ok($('watchDeskKitPanel').hidden)
  $('watchDeskKitKeep').click()
})

test('compact settings isolate the inner Escape and keep the broadcast and review time',t=>{
  const {$,watch,cue,window,calls}=mounted(t)
  cue(13,'전환',{priority:2})
  watch.enter(false)
  const menu=$('watchSettings'),panel=$('watchSettingsPanel')
  assert.equal(menu.getAttribute('aria-controls'),panel.id)
  for(const id of ['watchTeam','watchLevel','watchBallToggle','watchMapToggle'])assert.ok(panel.contains($(id)))
  for(const id of ['watchClean','watchHistory','watchLeave'])assert.ok(!panel.contains($(id)))
  menu.click()
  assert.equal(menu.getAttribute('aria-expanded'),'true')
  $('watchLevel').value='key'
  $('watchLevel').dispatchEvent(new window.Event('change'))
  assert.equal(menu.getAttribute('aria-expanded'),'true')
  assert.equal($('watchDeskLevel').value,'key')
  $('watchLevel').dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))
  assert.equal(menu.getAttribute('aria-expanded'),'false')
  assert.ok(watch.active)
  menu.click()
  $('watchClock').dispatchEvent(new window.Event('pointerdown',{bubbles:true}))
  assert.equal(menu.getAttribute('aria-expanded'),'false')
  menu.click()
  $('watchClean').click()
  assert.equal(menu.getAttribute('aria-expanded'),'false')
  $('watchClean').click()
  menu.click()
  $('watchLeave').click()
  assert.equal(menu.getAttribute('aria-expanded'),'false')
  assert.equal($('watchDeskLevel').value,'key')
  assert.deepEqual(calls,[])
})

function duelFilm(t,screen=false){
  const view=playerFilm(t)
  const {watch,cue,$}=view
  function at(time,opts={},options={}){
    const {u=.5,v=.569,sep=.41,offset=0,duel=true,other=8,screenPair=7,tip='track'}=opts
    const board={time:time-offset,aspect:16/9,size:[105,68],owner:7,screen,
      players:[{id:7,spot:[u,.4],spotHeight:.14,spotWidth:.035,xy:[34,22],label:'T7',side:'H'},
        {id:other,spot:[v,sep],spotHeight:.13,spotWidth:.054,xy:[35.5,22.7],label:'T8',side:'A'}],
      pins:[{id:7,kind:screen?'track':'owner',title:'공 근처'},{id:other,title:'근접 수비',kind:tip}]}
    if(duel && !screen)board.duel=[7,other]
    if(tip==='option')board.option=[[34,22],[35,22]]
    const screenReading=screen?{kind:'duel',a:screenPair,b:other}:undefined
    cue(time,'pressure',{priority:2,board,screenReading},options)
  }
  at(12)
  watch.enter(false)
  return {...view,at,rings:()=>$('watchFeet').querySelectorAll('ellipse'),gap:()=>$('watchFeet').querySelector('line')}
}

test('발밑 지점은 요청할 때만 같은 영상 위에 놓고 가까운 두 역할은 따로 읽힌다',t=>{
  const {$,at,rings,gap}=duelFilm(t)
  assert.ok($('watchFeet').hidden)
  $('watchLocate').click()
  assert.equal($('watchFeet').hidden,false)
  assert.match($('watchLocate').getAttribute('aria-controls'),/watchFeet/)
  const pins=$('watchMarks').children
  assert.equal(pins.length,2)
  assert.ok(parseFloat(pins[1].style.left)-parseFloat(pins[0].style.left)>=74)
  for(const [i,x] of [400,455].entries()){
    const pin=pins[i],boot=rings()[i]
    assert.equal(parseFloat(pin.style.left)+parseFloat(pin.style.getPropertyValue('--tip-offset')),x)
    assert.equal(+boot.getAttribute('cx'),x)
    assert.ok(Math.abs(+boot.getAttribute('cy')-318)<1,'세로 여백 75 + 원본 450 × .54')
    assert.ok(+boot.getAttribute('ry')>=3)
  }
  assert.ok(+gap().getAttribute('x1')>400 && +gap().getAttribute('x2')<455)
  assert.ok(+gap().getAttribute('x1')<+gap().getAttribute('x2'))
  const first=rings()[0]
  at(12.1,{u:.49})
  assert.equal(rings()[0],first)
  assert.equal(+first.getAttribute('cx'),392)
  $('watchLocate').click()
  assert.ok($('watchFeet').hidden)
  assert.ok($('watchMarks').hidden)
})

test('압박 간격은 현재도 같은 짝으로 관측된 순간에만 표시한다',t=>{
  const {$,at,rings,gap}=duelFilm(t)
  $('watchLocate').click()
  assert.ok(gap())
  at(12.1,{duel:false})
  assert.equal(rings().length,2)
  assert.equal(gap(),null)
  at(12.2,{other:14})
  assert.equal(rings().length,1)
  assert.equal(gap(),null)
  at(12.3)
  assert.equal(rings().length,1)
  at(12.4,{offset:.24})
  assert.ok($('watchFeet').hidden)
})

test('두 발밑 지점은 원본이 준비되지 않았거나 선수가 겹치는 동안 지운다',t=>{
  const {$,at}=duelFilm(t)
  $('watchLocate').click()
  assert.equal($('watchFeet').hidden,false)
  at(12.1,{}, {pictureReady:false})
  assert.ok($('watchFeet').hidden && $('watchMarks').hidden)
  at(12.2)
  assert.equal($('watchFeet').hidden,false)
  at(12.3,{v:.507})
  assert.ok($('watchFeet').hidden)
  at(12.4)
  assert.ok($('watchFeet').hidden)
})

test('화면 속 간격도 추정 패스나 다른 선수에게 옮겨 붙지 않는다',t=>{
  const {$,at,gap}=duelFilm(t,true)
  $('watchLocate').click()
  assert.ok(gap())
  at(12.1,{screenPair:4})
  assert.equal(gap(),null)
  at(12.2,{tip:'option'})
  assert.equal(gap(),null)
  $('watchClean').click()
  assert.ok($('watchFeet').hidden)
})

test('두 표본 사이 선수의 좌우가 뒤집히고 몸통이 교차하면 같은 번호도 따라가지 않는다',t=>{
  for(const height of [.42,.62]) {
    const {watch,feed,$}=playerFilm(t)
    const at=(time,swap)=>{
      const board={time,aspect:16/9,size:[105,68],owner:17,pins:[{id:17,kind:'owner',title:'공 근처'}],
        players:[{id:17,label:'T17',side:'H',spot:[swap?.452:.5,.4],spotHeight:.12,spotWidth:.044},
          {id:29,label:'T29',side:'A',spot:[swap?.5:.452,height],spotHeight:.12,spotWidth:.044}]}
      feed(time,.4,{board})
    }
    at(9,false)
    watch.enter(false)
    $('watchLocate').click()
    assert.ok(!$('watchMarks').hidden)
    at(9.16,true)
    assert.equal($('watchMarks').hidden,height<.5)
    at(9.32,true)
    assert.equal($('watchMarks').hidden,height<.5)
  }
})

test('화면 속 관계를 고르면 전술판은 질문 순간을 명시한다. 가려진 선수는 영상에 다시 붙이지 않는다',t=>{
  const film=duelFilm(t,true)
  const {$,watch,at,cue}=film
  assert.ok($('watchMini').hidden)
  $('watchLayoutStatus').click()
  const live=$('watchCanvas').getAttribute('aria-label')
  assert.doesNotMatch($('watchMapCaption').textContent,/해설 시점/)
  $('watchLocate').click()
  assert.match($('watchMapCaption').textContent,/해설 시점.*0:12/)
  assert.match($('watchCanvas').getAttribute('aria-label'),/해설 시점/)
  const board={time:12.3,screen:true,aspect:16/9,size:[105,68],pins:[],players:[]}
  cue(12.3,'',{wait:'경기장 기준점 부족',soft:true,board})
  assert.equal($('watchFeet').hidden,true)
  assert.equal($('watchMarks').hidden,true)
  assert.match($('watchMapCaption').textContent,/해설 시점.*0:12/)
  $('watchMapToggle').click()
  assert.ok($('watchMap').hidden)
  $('watchMapToggle').click()
  assert.match($('watchMapCaption').textContent,/해설 시점/)
  $('watchLocate').click()
  assert.equal($('watchCanvas').getAttribute('aria-label'),live)
  assert.doesNotMatch($('watchMapCaption').textContent,/해설 시점/)
  $('watchLocate').click()
  cue(12.4,'',{wait:'광고',scene:7})
  assert.ok($('watchMap').hidden)
  assert.ok(!$('watchMap').classList.contains('sv-cue-map'))
  at(18)
  watch.leave()
  assert.ok($('watchMap').hidden)
})

for(const kind of ['towardMiddle','bothCloser','bothWider'])
test('전체창에서 세 위치와 역할 하나만 표시하고 순간 가림도 놓치지 않는다 · '+kind,t=>{
  const {cue,watch,$}=playerFilm(t)
  const players=[
    {id:7,spot:[.25,.4],spotHeight:.14,spotWidth:.035,xy:[4,5],label:'T7',side:'H'},
    {id:8,spot:[.75,.4],spotHeight:.14,spotWidth:.035,xy:[12,5],label:'T8',side:'H'},
    {id:9,spot:[.5,.4],spotHeight:.14,spotWidth:.035,xy:[8,5],label:'T9',side:'A'}
  ]
  const board={time:12,screen:true,size:[16,9],aspect:16/9,players,
    pins:[{id:9,title:'사이의 선수'},{id:7,title:'왼쪽'},{id:8,title:'오른쪽'}]}
  const people=players.map(p=>[p.id,p.spot[0]*800,243,63])
  const screenPositions=[{t:12,people}]
  const screenReading={kind,a:7,b:8,rival:9,since:11,horizontal:-1}
  cue(12,'길목',{board,screenReading,screenPositions,priority:0})
  watch.enter(false)
  assert.ok($('watchFeet').hidden && $('watchMarks').hidden)
  $('watchLocate').click()
  const rings=()=>[...$('watchFeet').querySelectorAll('ellipse')].map(node=>+node.getAttribute('cx')).sort()
  assert.deepEqual(rings(),[200,400,600])
  assert.equal($('watchMarks').children.length,1)
  assert.equal($('watchMarks').textContent,'사이의 선수')
  assert.ok(!$('watchFeet').querySelector('line'))
  function update(at,extra){
    screenPositions.push(...extra,{t:at,people})
    cue(at,'',{board:{...board,time:at,pins:[]},screenPositions,soft:true,wait:'경기장 기준점 부족'})
  }
  update(12.3,[])
  assert.equal(rings().length,3)
  update(12.7,[{t:12.5,people:people.slice(1)}])
  assert.equal(rings().length,0)
  assert.ok($('watchMarks').hidden)
  update(12.8,[])
  assert.equal(rings().length,0)
})

test('선수 간격은 기본 모드와 전체창에서 동일한 두 시점으로 비교하고 결과로 부르지 않는다',t=>{
  const {cue,watch,$}=playerFilm(t)
  const board={time:22,screen:true,size:[16,9],aspect:16/9,pins:[],players:[]}
  const start={sport:'soccer',side:'H',scene:2,phase:'위치 변화 전',t:21,board:{...board,time:21}}
  cue(22,'갈라진 간격',{board,imageBefore:start})
  $('watchDeskWhy').click()
  assert.equal($('watchDeskPair').hidden,false)
  assert.equal($('watchDeskPair').querySelectorAll('canvas').length,2)
  assert.match($('watchDeskPair').textContent,/처음.*0:21.*해설 시점.*0:22/)
  watch.enter(false)
  $('watchWhy').click()
  assert.ok(!$('watchBefore').hidden && !$('watchAfter').hidden)
  assert.match($('watchBefore').textContent,/처음.*0:21/)
  assert.match($('watchAfter').textContent,/해설 시점.*0:22/)
  $('watchBefore').click()
  assert.equal($('watchBefore').getAttribute('aria-pressed'),'true')
  $('watchAfter').click()
  assert.equal($('watchAfter').getAttribute('aria-pressed'),'true')
})

test('반복 경로의 수신별 간격은 기본 화면에, 전체창에는 한 줄 비교를 보여 준다',async t=>{
  const {$,watch,cue,calls}=mounted(t)
  const flow={title:'왼쪽 집중',matches:[true,true,false,true,true],
    caption:'최근 패스 5개 중 4개 · 왼쪽 측면',
    samples:[4,5.1,6.2,7.3,8.4].map((at,i)=>({at,from:'T1',to:'T2',
      receipt:i===2||i===0?undefined:{at:at-.1,gap:i===4?1.84:5.24,label:'T9',marker:9,seen:7}})),
    space:{kind:'closed',short:'이번엔 수비 1.8m',explanation:'4개 중 3개에서 수신 간격을 확인했어요.'}}
  cue(9,'측면',{flow},{playing:false,seekable:true})
  const host=$('watchDeskFlow')
  const rows=[...host.querySelectorAll('.sv-flow-bars button')]
  assert.equal(rows.length,5)
  assert.match(rows[0].title,/간격 미확인/)
  assert.equal(rows[2].dataset.hit,'no')
  assert.doesNotMatch(rows[2].title,/수비|간격/)
  assert.match(rows[4].title,/T2.*T9.*1\.8m/)
  assert.match(rows[4].getAttribute('aria-label'),/1\.8m/)
  assert.match(rows[4].textContent,/1\.8m/)
  assert.match(host.textContent,/4개 중 3개에서/)
  rows[4].click()
  assert.deepEqual(calls,[8.4])
  await watch.enter(false)
  assert.match($('watchPulse').textContent,/왼쪽 집중 4\/5.*이번엔 수비 1\.8m/)
  assert.doesNotMatch($('watchPulse').textContent,/3개에서|T9/)
  $('watchWhy').click()
  assert.match($('watchProofContent').textContent,/4개 중 3개에서/)
  cue(10,'광고',{wait:'경기 외 화면',scene:3})
  assert.ok($('watchPulse').hidden)
  assert.ok($('watchFacts').hidden)
})

test('연결 후 주의할 점과 다른 아쉬운 장면은 지난 해설의 별도 항목으로 찾을 수 있다',t=>{
  const {$,cue,window}=mounted(t)
  cue(10,'전방 압박',{priority:2,caution:'틈이 벌어져요.'})
  cue(11,'패스 연결',{priority:2,caution:'연결은 됐는데 수비와 간격이 줄었어요.',
    reply:{at:10,topic:'패스 후보',line:'연결할까요?',delivery:{matched:true,nearest:1.8}}})
  const notes=$('watchNotes')
  notes.querySelector('summary').click()
  const tone=$('watchNotesTone')
  assert.equal(tone.options.length,3)
  assert.deepEqual(new Set([...tone.options].map(o=>o.textContent)),new Set(['모든 해설','주의할 점','아쉬운 점']))
  tone.value='alert'
  tone.dispatchEvent(new window.Event('change'))
  assert.equal(notes.querySelectorAll('button[data-note]').length,1)
  assert.match(notes.querySelector('button[data-note]').textContent,/주의할 점.*패스 연결/)
})

test('삼각형 표시는 꼭짓점의 이름과 발밑 세 곳, 양쪽으로 벌어지는 두 선을 함께 보여 준다',t=>{
  const {cue,watch,$}=playerFilm(t)
  const players=[7,8,9].map((id,i)=>({
    id,side:'H',label:'T'+id,spot:[[.25,.4],[.75,.4],[.5,.26]][i],
    spotHeight:.14,spotWidth:.035,xy:[[4,5],[12,5],[8,4]][i]
  }))
  const board={time:12,screen:true,size:[16,9],aspect:16/9,players,
    pins:[{id:9,title:'위쪽 꼭짓점'},{id:7,title:'왼쪽'},{id:8,title:'오른쪽'}]}
  const people=players.map(p=>[p.id,p.spot[0]*800,(p.spot[1]+.14)*450,63])
  const screenPositions=[{t:12,people}]
  const screenReading={kind:'angle',a:7,b:8,mate:9,rival:10,since:11,vertical:-1}
  cue(12,'삼각형 대형',{board,screenReading,screenPositions})
  watch.enter(false)
  assert.ok($('watchFeet').hidden)
  $('watchLocate').click()
  const lines=()=>[...$('watchFeet').querySelectorAll('line')]
  assert.equal($('watchFeet').querySelectorAll('ellipse').length,3)
  assert.equal($('watchMarks').textContent,'위쪽 꼭짓점')
  assert.equal(lines().length,2)
  assert.ok(lines().every(s=>+s.getAttribute('y1')<+s.getAttribute('y2')))
  function update(at,extra) {
    screenPositions.push(...extra,{t:at,people})
    cue(at,'',{board:{...board,time:at,pins:[]},screenPositions,soft:true,wait:'경기장 기준점 부족'})
  }
  update(12.3,[])
  assert.equal(lines().length,2)
  update(12.7,[{t:12.5,people:people.map(([id,x,y,h])=>[id,x,243,h])}])
  assert.equal(lines().length,0)
  assert.ok($('watchFeet').hidden && $('watchMarks').hidden)
  update(12.8,[])
  assert.equal(lines().length,0)
})

test('양옆 압박 표시는 공과 세 선수가 보일 때만 유지하고 중간에 공이 사라지면 뒤늦게 다시 붙이지 않는다',t=>{
  const {cue,watch,$}=playerFilm(t)
  const players=[7,8,9].map((id,i)=>({
    id,side:i?'A':'H',label:'T'+id,spot:[[.5,.4],[.38,.4],[.65,.4]][i],
    spotHeight:.14,spotWidth:.035,xy:[[8,5],[6,5],[10,5]][i]
  }))
  const board={time:12,screen:true,size:[16,9],aspect:16/9,players,ball:[8,5],
    pins:[{id:7,title:'공 근처'},{id:8,title:'왼쪽 견제'},{id:9,title:'오른쪽 견제'}]}
  const people=players.map(p=>[p.id,p.spot[0]*800,(p.spot[1]+.14)*450,63])
  const screenPositions=[{t:12,people,near:7}]
  const screenReading={kind:'squeeze',a:7,b:8,rival:9,since:11.8}
  cue(12,'양옆의 견제',{board,screenReading,screenPositions})
  watch.enter(false)
  $('watchLocate').click()
  const rings=()=>$('watchFeet').querySelectorAll('ellipse').length
  assert.equal(rings(),3)
  assert.equal($('watchMarks').textContent,'공 근처')
  assert.equal($('watchFeet').querySelectorAll('line').length,0)
  function update(at,extra=[]) {
    screenPositions.push(...extra,{t:at,people,near:7})
    cue(at,'',{board:{...board,time:at,pins:[]},screenPositions,soft:true,wait:'경기장 기준점 부족'})
  }
  update(12.3)
  assert.equal(rings(),3)
  update(12.7,[{t:12.5,people}])
  assert.ok($('watchFeet').hidden && $('watchMarks').hidden)
  update(12.8)
  assert.equal(rings(),0)
})

function support(at,owner=4,kind='inside') {
  const key=`lane/${owner}/5`
  const players=[4,5,7].map((id,i)=>({side:'H',id,label:'T'+id,xy:[10+i*6,10+i*8],spot:[.2+i*.2,.3]}))
  return {
    key:'support',phase:'안쪽 패스 지원',caution:'',good:'안쪽 동료에게 내줄까요?',
    t:at,scene:2,sport:'soccer',side:'H',at,
    supportMove:{kind,from:owner,to:5},reaction:{key,tone:'good',line:'안쪽 동료에게 내줄까요?'},
    watchFor:{key,tone:'next',topic:'패스 후보',line:'왼쪽을 보세요'},
    board:{time:at,owner,players,size:[105,68],pins:[{id:owner,kind:'owner',title:'공 근처'},
      {id:5,kind:'option',title:'안쪽 후보'}],ball:[10,10],option:[[10,10],[16,18]],passes:[]}
  }
}

test('같은 선수라도 볼 소유자나 패스 방향이 바뀌면 앞서 추천한 위치를 계속 표시하지 않는다',async()=>{
  const {playerPointers}=await import('../web/watch.mjs')
  const before=support(.1)
  const pinned=now=>playerPointers(before,now).some(p=>p.who.id===5)
  assert.ok(pinned(support(.3)))
  assert.ok(!pinned(support(.4,7)))
  assert.ok(!pinned(support(.4,4,'outside')))
  assert.ok(!pinned({...support(.4),watchFor:undefined}))
})

test('패스 구도가 바뀌면 읽고 있던 질문에 직전 장면이라고 표시하고 다시 현재형으로 돌리지 않는다',async t=>{
  const {watch,cue,$,window}=mounted(t)
  window.HTMLCanvasElement.prototype.getContext=()=>null
  cue(5,'측면',support(5))
  await watch.enter(false)
  const old=()=>{
    const past=$('watchSpeech').classList.contains('sv-previous')
    assert.equal($('watchPast').hidden,!past)
    return past
  }
  assert.equal(old(),false)
  cue(5.1,'측면',support(5.1))
  assert.equal(old(),false)
  cue(5.3,'다른 선택',support(5.3,7))
  assert.ok(old())
  assert.match($('watchComment').textContent,/안쪽/)
  cue(5.5,'다시',support(5.5))
  assert.ok(old())
  cue(5.7,'구도 변경',{scene:3,priority:3})
  assert.equal(old(),false)
  assert.doesNotMatch($('watchComment').textContent,/안쪽/)
  watch.dispose()
})

test('기본 모드에서 지나간 문답을 모아 읽고 원본을 돌리지 않아도 그때의 근거를 볼 수 있다',t=>{
  const {watch,cue,$,calls}=mounted(t)
  cue(1,'측면',{caution:'안쪽 동료를 볼까요?'})
  cue(2,'실제 선택',{priority:2,prefer:'good',good:'짧게 연결했네요.',
    reply:{at:1,topic:'패스 후보',line:'안쪽 동료를 볼까요?'}})
  for(let i=3;i<35;i++)cue(i,'다른 전개'+i,{priority:2,caution:'수비 '+String.fromCodePoint(44000+i)})
  const notes=$('watchNotes')
  notes.querySelector('summary').click()
  const rows=()=>[...notes.querySelectorAll('button[data-note]')]
  const pairs=$('watchNotesPairs')
  assert.ok(pairs && !pairs.hidden)
  assert.equal(rows().length,24)
  assert.doesNotMatch(notes.textContent,/짧게 연결/)
  pairs.click()
  assert.equal(pairs.getAttribute('aria-pressed'),'true')
  assert.equal(rows().length,1)
  assert.match(rows()[0].textContent,/00:01.0.*00:02.0.*패스 후보.*안쪽 동료를 볼까요.*짧게 연결/)
  const before=rows()[0]
  cue(35,'결과 추가',{priority:2,caution:'더 좁아졌어요.',reply:{at:33,topic:'수비',line:'누가 붙을까요?'}})
  assert.equal(rows()[0],before)
  $('watchNotesNew').click()
  assert.equal(rows().length,2)
  rows()[1].click()
  assert.deepEqual(calls,[])
  assert.match($('watchDeskCall').textContent,/안쪽 동료/)
  assert.match($('watchDeskFacts').textContent,/실제 선택 근거/)
  watch.reset(true)
  cue(56,'새 중계')
  $('watchNotes').querySelector('summary').click()
  assert.ok($('watchNotesPairs').hidden)
  assert.doesNotMatch($('watchNotes').textContent,/안쪽 동료/)
})

test('전체창에서 질문과 결과를 모아도 같은 답을 다시 세지 않고 잘못된 시각은 따로 묶지 않는다',async t=>{
  const {watch,cue,$}=mounted(t)
  const pair={at:3,topic:'압박 뒤 선택',line:'길게 갈까요?'}
  cue(5,'압박 뒤',{priority:2,caution:'옆 수비가 붙었네요.',reply:pair})
  await watch.enter(false)
  cue(5.3,'압박 뒤',{priority:2,caution:'옆 수비가 붙었네요.',reply:pair})
  cue(6,'다른 답',{priority:3,reply:{at:7,topic:'잘못된 기록',line:'미래'}})
  $('watchHistory').click()
  const notes=$('watchNotes')
  if(!notes.open)notes.querySelector('summary').click()
  $('watchNotesPairs').click()
  assert.equal(notes.querySelectorAll('button[data-note]').length,1)
  assert.doesNotMatch(notes.textContent,/미래/)
  assert.match(notes.textContent,/길게 갈까요.*옆 수비가 붙었네요/)
  notes.querySelector('button[data-note]').click()
  assert.match($('watchPrompt').textContent,/길게 갈까요/)
  assert.equal($('watchFacts').hidden,false)
  assert.equal($('watchClock').textContent,'00:06')
})

test('가려진 해설은 새 문답을 시작하지 않고 근거를 나란히 보는 동안은 계속 듣는다',t=>{
  for(const mode of ['hidden','desk','proof','log','beside']){
    const {$,cue,doc,watch}=mounted(t)
    cue(1,'직전 장면',{priority:2})
    if(mode!=='desk')watch.enter(false)
    if(mode==='hidden')Object.defineProperty(doc,'hidden',{configurable:true,value:true})
    else if(mode==='desk')$('watchDeskWhy').click()
    else {
      Object.defineProperty($('watchBroadcast'),'clientWidth',{value:mode==='beside'?1280:530})
      $(mode==='log'?'watchHistory':'watchWhy').click()
    }
    cue(2,'새 질문',{priority:3,prefer:'next',next:'지금 바꿔 볼까요?',
      watchFor:{tone:'next',key:'switch',topic:'방향 전환'}})
    if(mode==='hidden')delete doc.hidden
    else if(mode==='desk')$('watchDeskWhy').click()
    else $(mode==='log'?'watchHistory':'watchProofClose').click()
    const answer={priority:2,prefer:'good',good:'오른쪽으로 건넸네요.',
      answers:[{key:'switch',tone:'good',line:'아까 그쪽으로 갔어요!',start:2.3}]}
    cue(3,'방향 전환',answer)
    const side=mode==='beside'
    assert.equal($('watchDeskCall').hidden,!side,mode)
    assert.equal($('watchDeskCall').textContent.includes('지금 바꿔'),side,mode)
    if(mode==='desk')watch.enter(false)
    for(let i=4;i<=6;i++)cue(i,'방향 전환',{...answer,at:3})
    assert.equal($('watchComment').textContent.includes('아까 그쪽'),side,mode)
    assert.equal($('watchScore').textContent,'vs',mode)
    watch.dispose()
  }
})

test('전반을 돌아볼 때 기본 모드는 해설을 펼치고 전체창은 접어 둔다. 근거를 열어도 중계는 이어진다', t=>{
  for(const full of [true,false]){
    const {$,watch,cue,calls}=mounted(t)
    cue(1,'공간 활용',{priority:3,period:'전반',caution:null,good:'바깥을 잘 벌렸어요.'})
    if(full)watch.enter(false)
    cue(2,'밀집',{priority:3,period:'전반',caution:'뒤를 비웠어요.'})
    const stop={wait:'전반 재개 확인 중',period:'전반',reviewPeriod:'전반'}
    cue(3,'중간',stop)
    assert.equal($('watchWrapup').hidden,false)
    assert.equal($('watchWrapList').hidden,full)
    assert.match($('watchWrapTitle').textContent,/전반.*내가 본 해설/)
    assert.ok($('watchWrapStart').hidden)
    if(full)$('watchWrapToggle').click()
    const buttons=$('watchWrapList').querySelectorAll('button')
    assert.equal(buttons.length,2)
    assert.match(buttons[0].textContent,/바깥을 잘 벌렸어요/)
    assert.match(buttons[1].textContent,/뒤를 비웠어요/)
    buttons[0].click()
    const proof=$(full?'watchFacts':'watchDeskFacts')
    assert.ok(!proof.hidden)
    assert.match(proof.textContent,/공간 활용 근거/)
    cue(4,'준비',{...stop,period:'후반',wait:'킥오프 확인 중'})
    assert.ok(!proof.hidden)
    assert.match(proof.textContent,/공간 활용 근거/)
    cue(5,'재개',{period:'후반',priority:3})
    assert.ok(proof.hidden && $('watchWrapup').hidden)
    assert.ok(!$(full?'watchSpeech':'watchDeskScene').hidden)
    assert.deepEqual(calls,[])
  }
})

test('되감거나 경기 외 화면이 되면 전반 복기를 거두고 본 해설이 없는 구간에서는 생략한다',t=>{
  const {$,cue,watch}=mounted(t)
  const stop={wait:'전반 재개 확인 중',reviewPeriod:'전반'}
  cue(3,'전반',stop)
  watch.enter(false)
  assert.ok($('watchWrapup').hidden)
  cue(4,'측면')
  cue(5,'전반',stop)
  assert.ok(!$('watchWrapup').hidden)
  cue(6,'광고',{wait:'경기 외 화면',scene:null})
  assert.ok($('watchWrapup').hidden)
  cue(2,'전반',stop)
  assert.ok($('watchWrapup').hidden)
  assert.doesNotMatch($('watchWrapList').textContent,/측면/)
})

test('기본 모드에서 지나가는 관측이 직후의 질문을 가리지 않으며 그 질문만 복기에 남는다',t=>{
  const {$,cue}=mounted(t)
  cue(9.4,'공을 발견',{passive:true,good:null,caution:null,next:'공이 보여요.'})
  cue(9.7,'폭 넓히기',{good:'바깥을 보죠.',caution:null,watchFor:{key:'lane/2/7',tone:'good',topic:'지원'}})
  assert.equal($('watchDeskPhase').textContent,'폭 넓히기')
  assert.match($('watchDeskLines').textContent,/바깥을 보죠/)
  cue(9.9,'다른 관측',{passive:true})
  assert.equal($('watchDeskPhase').textContent,'폭 넓히기')
  cue(10.4,'시간 정지',{reviewPeriod:'전반',wait:'전반 재개 확인 중'})
  assert.match($('watchWrapList').textContent,/바깥을 보죠/)
  assert.doesNotMatch($('watchWrapList').textContent,/공이 보여요/)
})

test('측면 반복 질문을 기본 화면에도 남기되 현재의 짧은 패스 제안과 구별한다',t=>{
  const {$,cue,watch,window}=mounted(t)
  window.HTMLCanvasElement.prototype.getContext=()=>null
  const q={priority:2,phase:'패스 연결',caution:null,good:'하나 넘겼어요.',
    flow:{title:'왼쪽 집중',start:2,at:9,ids:[1,2,3,4],matches:[true,true,true,true],caption:'왼쪽 4/4',space:{kind:'room',covered:4}},
    flank:{known:9,name:'왼쪽',gap:5,id:4,dir:1,y:9,since:0,contact:8.4,
      board:{time:8.9,measured:true,size:[105,68],passes:[],players:[],pins:[]}},passIds:[4],next:'옆으로 줄까요?',
    watchFor:{key:'lane/3/4',topic:'패스 후보',tone:'next',line:'옆으로 줄까요?'},
    proposal:{line:'옆으로 줄까요?',basis:[]},board:{time:9,size:[105,68],players:[],pins:[]}}
  cue(9,'연결',q)
  assert.match($('watchDeskFlow').textContent,/왼쪽.*반대편/)
  assert.match($('watchDeskLines').textContent,/옆으로 줄까요/)
  watch.enter(false)
  assert.match($('watchComment').textContent,/반대편/)
  assert.doesNotMatch($('watchComment').textContent,/옆으로 줄까요/)
})

test('컷 직전 사라진 한마디는 긴 주요 장면 목록 앞에 고정되고 영상을 돌리지 않고 근거를 연다',t=>{
  const { $, watch, cue, calls, doc }=mounted(t)
  cue(7,'골 장면',{priority:3})
  watch.enter(false)
  for(let i=8;i<=14;i++)cue(i,'수비 확인',{wait:'공 확인 중',soft:true})
  cue(15,'삼각형 대형',{good:'윗선 동료가 좋은 각을 만들었죠.',caution:null,next:null},{seekable:false})
  assert.match($('watchComment').textContent,/좋은 각/)
  const cut=at=>cue(at,'다음 카메라',{scene:3,soft:true,wait:'경기장 기준점 부족'},{seekable:false})
  cut(15.4)
  assert.ok($('watchSpeech').hidden)
  $('watchHistory').click()
  const log=$('watchLog'),first=log.querySelector('button')
  assert.equal(doc.activeElement,first)
  assert.match(first.textContent,/방금 해설.*00:15.0.*윗선 동료가 좋은 각/)
  assert.match(log.textContent,/골 장면/)
  for(let i=16;i<34;i++)cut(i)
  assert.equal(log.querySelector('button'),first)
  first.click()
  assert.equal(doc.activeElement,$('watchProofClose'))
  assert.match($('watchProofContent').textContent,/좋은 각.*삼각형 대형 근거/)
  assert.equal($('watchClock').textContent,'00:33')
  assert.deepEqual(calls,[])
  $('watchProofClose').click()
  $('watchHistory').click()
  assert.doesNotMatch(log.textContent,/방금 해설/)
  cut(33.2)
  cue(33.4,'광고',{wait:'경기 외 화면',scene:null})
  assert.doesNotMatch($('watchBroadcast').textContent,/좋은 각/)
})

test('숨긴 채로 연 일시정지 장면은 탭에 돌아오면 같은 시각의 해설을 보여 준다',t=>{
  const {$,cue,watch,doc,window,calls}=mounted(t)
  let hidden=true
  Object.defineProperty(doc,'hidden',{get:()=>hidden})
  cue(3,'패스할 곳',{},{playing:false})
  watch.enter(false)
  assert.ok($('watchSpeech').hidden)
  hidden=false
  doc.dispatchEvent(new window.Event('visibilitychange'))
  assert.equal($('watchSpeech').hidden,false)
  assert.match($('watchComment').textContent,/패스할 곳/)
  assert.equal($('watchClock').textContent,'00:03')
  assert.deepEqual(calls,[])
  assert.equal($('watchNotes'),null)
  watch.dispose()
})

test('숨긴 사이 재생 콜백이 전혀 없어도 이전 질문과 다음 패스를 묶지 않는다',t=>{
 const {$,cue,watch,doc,window}=mounted(t)
 let hidden=false
 Object.defineProperty(doc,'hidden',{get:()=>hidden})
 cue(1,'측면 제안',{next:'바깥으로?',prefer:'next',watchFor:{key:'side',topic:'측면',tone:'next'}})
 watch.enter(false)
 assert.match($('watchComment').textContent,/바깥으로/)
 for(const next of [true,false]) {
   hidden=next
   doc.dispatchEvent(new window.Event('visibilitychange'))
 }
 for(let i=2;i<=6;i++){
   cue(i,'공 연결',{at:2,priority:2,answers:[{key:'side',tone:'good',line:'답이 나왔죠.'}]})
   assert.doesNotMatch($('watchComment').textContent,/답이 나왔/)
 }
})

for(const kind of ['mateClosing','mateWidening'])
test('같은 팀의 좌우 간격을 표시할 때 두 선수가 계속 보일 때만 연결한다 · '+kind,t=>{
  const {cue,watch,$}=playerFilm(t)
  const players=[
    {id:7,spot:[.35,.4],spotHeight:.14,spotWidth:.035,xy:[5.6,5],label:'T7',side:'H'},
    {id:8,spot:[.65,.4],spotHeight:.14,spotWidth:.035,xy:[10.4,5],label:'T8',side:'H'}
  ]
  const board={time:12,screen:true,size:[16,9],aspect:16/9,players,
    pins:[{id:7,title:'주목할 선수'},{id:8,title:'동료'}]}
  const people=players.map(p=>[p.id,p.spot[0]*800,243,63])
  const screenPositions=[{t:12,people}]
  const screenReading={kind,a:7,b:8,since:11}
  cue(12,'간격',{board,screenReading,screenPositions,priority:0})
  watch.enter(false)
  $('watchLocate').click()
  const line=()=>$('watchFeet').querySelector('line')
  assert.ok(line())
  assert.match($('watchMarks').textContent,/동료/)
  function advance(at,...extra) {
    screenPositions.push(...extra,{t:at,people})
    cue(at,'',{board:{...board,time:at,pins:[]},screenPositions,soft:true,wait:'경기장 기준점 부족'})
  }
  advance(12.2)
  assert.ok(line())
  advance(12.6,{t:12.4,people:people.slice(0,1)})
  assert.ok(!line() && $('watchFeet').hidden)
  advance(12.7)
  assert.ok(!line())
})

async function pickFilm(t) {
  const {openScene}=await import('../web/court-scenes.mjs')
  const {CourtHistory}=await import('../web/court-analysis.mjs')
  const {courtWatch}=await import('../web/court-watch.mjs')
  const h=new CourtHistory(await openScene('basketball','openman'))
  const film=mounted(t,{sport:'basketball'})
  film.window.HTMLCanvasElement.prototype.getContext=()=>null
  const at=(time,playing=true,options={})=>film.watch.update(time,(s,focus)=>courtWatch(h,s,focus),{playing,...options})
  return {...film,at}
}

test('일시정지해서 고른 동료를 전체창과 기본 화면, 문답 기록에 같이 보여 준다',async t=>{
  const {$,watch,at,calls}=await pickFilm(t)
  at(6,false)
  const box=$('watchDeskChoice')
  assert.equal(box.hidden,false)
  const options=box.querySelectorAll('button')
  assert.deepEqual([...options].map(b=>b.textContent),['B1','다른 동료'])
  assert.match(box.textContent,/다음 패스/)
  options[0].click()
  options[1].click()
  assert.match(box.textContent,/내 예상.*B1/)
  assert.doesNotMatch(box.textContent,/실제|B3/)
  watch.enter(false)
  const hud=$('watchChoice')
  assert.match(hud.textContent,/내 예상.*B1/)
  for(let i=0;i<=42;i++)at(6+i*.08)
  assert.doesNotMatch(hud.textContent,/실제|B3/)
  for(let i=43;i<=48;i++)at(6+i*.08)
  assert.match(hud.textContent,/내 예상.*B1.*실제.*B3/)
  assert.equal(hud.dataset.state,'different')
  $('watchLeave').click()
  assert.match(box.textContent,/B1.*B3/)
  $('watchNotes').querySelector('summary').click()
  $('watchNotesPairs').click()
  assert.match($('watchNotesRows').textContent,/내 예상.*B1.*실제.*B3/)
  assert.deepEqual(calls,[])
  at(6,false,{discontinuity:true})
  assert.equal(box.querySelectorAll('button').length,2)
  assert.doesNotMatch(box.textContent,/실제|B3/)
})

test('한 수 예상은 중계를 멈추지 않고 참여하고, 가린 동안에는 답을 기록하지 않는다',async t=>{
  const {window,$,watch,at,calls}=await pickFilm(t)
  at(6)
  watch.enter(false)
  const hud=$('watchChoice')
  assert.ok(hud.hidden)
  $('watchLevel').value='play'
  $('watchLevel').dispatchEvent(new window.Event('change'))
  assert.equal($('watchDeskLevel').value,'play')
  assert.equal(hud.hidden,false)
  hud.querySelectorAll('button')[1].click()
  assert.match(hud.textContent,/내 예상.*다른 동료/)
  $('watchClean').click()
  assert.ok(hud.hidden)
  for(let i=0;i<=52;i++)at(6+i*.08)
  $('watchClean').click()
  assert.doesNotMatch(hud.textContent,/내 예상|실제/)
  assert.deepEqual(calls,[])
})

test('재생 중 예상한 다음 수의 결과는 두 화면에서 같다. 고정한 과거 해설에는 버튼을 붙이지 않는다',async t=>{
  const {window,$,watch,at}=await pickFilm(t)
  at(6,false)
  $('watchDeskLevel').value='play'
  $('watchDeskLevel').dispatchEvent(new window.Event('change'))
  const box=$('watchDeskChoice')
  $('watchDeskWhy').click()
  assert.ok(box.hidden)
  $('watchDeskFollow').click()
  assert.ok(!box.hidden)
  box.querySelectorAll('button')[1].click()
  for(let i=0;i<=47;i++)at(6+i*.08)
  assert.equal(box.dataset.state,'matched')
  assert.match(box.textContent,/다른 동료.*실제.*B3/)
  watch.enter(false)
  assert.equal($('watchChoice').dataset.state,'matched')
})

test('멈춘 장면에서 근거를 열면 예상 버튼을 숨기고 덮인 버튼의 입력도 거른다',async t=>{
  const {at,watch,$}=await pickFilm(t)
  at(6,false)
  watch.enter(false)
  const host=$('watchChoice')
  const old=host.querySelector('button')
  assert.ok(old)
  $('watchWhy').click()
  assert.ok(host.hidden)
  old.click()
  $('watchProofClose').click()
  assert.equal(host.querySelectorAll('button').length,2)
  assert.ok(!host.hidden)
  old.click()
  assert.equal(host.querySelectorAll('button').length,2)
})
test('기본 화면에 계속 머물러도 내 예상 결과를 문답에서 다시 읽을 수 있다',async t=>{
  const {at,$}=await pickFilm(t)
  at(6,false)
  $('watchDeskChoice').querySelector('button').click()
  for(let i=0;i<=64;i++)at(6+i*.08)
  $('watchNotes').querySelector('summary').click()
  $('watchNotesPairs').click()
  assert.match($('watchNotesRows').textContent,/내 예상.*B1.*실제.*B3/)
})

test('카메라가 끊긴 예상을 오답에서 빼고 관전 중에 목록을 열어도 선택은 재생 위치를 바꾸지 않는다',async t=>{
  const {at,$,watch,calls}=await pickFilm(t)
  at(6,false)
  $('watchDeskChoice').querySelector('button').click()
  at(6.08)
  watch.update(6.16,time=>({sport:'basketball',t:time,scene:999,wait:'광고'}),{playing:true})
  assert.equal($('watchDeskChoice').hidden,true)
  at(6.24)
  $('watchNotes').querySelector('summary').click()
  const log=$('watchNotesChoices')
  assert.ok(!log.hidden)
  log.click()
  const rows=$('watchNotesRows')
  assert.match(rows.textContent,/확인 보류.*내 예상.*B1.*중계 화면/)
  assert.doesNotMatch(rows.textContent,/틀림|실제 ·|다른 선택/)
  assert.match($('watchNotes').textContent,/확인 보류 1/)
  assert.equal(log.getAttribute('aria-pressed'),'true')
  log.click()
  assert.equal(log.getAttribute('aria-pressed'),'false')
  assert.deepEqual(calls,[])
  watch.reset(true)
  assert.equal($('watchNotes'),null)
})

test('내 예상 모음에서 확정한 전개와 근거를 같은 위치에서 다시 확인한다',async t=>{
  const {at,$,watch,calls}=await pickFilm(t)
  at(6,false)
  watch.enter(false)
  $('watchChoice').querySelectorAll('button')[1].click()
  for(let i=0;i<=47;i++)at(6+i*.08)
  $('watchHistory').click()
  const notes=$('watchNotes')
  if(!notes.open)notes.querySelector('summary').click()
  $('watchNotesChoices').click()
  const row=$('watchNotesRows').querySelector('button')
  assert.match(row.textContent,/00:06.*예상대로.*B1.*내 예상.*다른 동료.*실제.*B3/)
  row.click()
  assert.equal($('watchFacts').hidden,false)
  assert.match($('watchPrompt').textContent,/B1/)
  assert.match($('watchProofContent').textContent,/내 예상.*다른 동료.*실제.*B3/)
  assert.deepEqual(calls,[])
})

for (const full of [false,true])test('야구 내 예상으로 다음 공이 확인된 시점의 근거를 연다 · '+(full?'전체창':'기본'),async t=>{
  const {game,bb,moduleAt}=await import('./fixtures.mjs')
  const {diamondWatch}=await moduleAt(bb,'diamond-watch.mjs')
  const data=await game('league')
  const read=diamondWatch({...data,actions:data.analysis.vision.events})
  const {$,watch,calls,window}=mounted(t,{sport:'baseball'})
  window.HTMLCanvasElement.prototype.getContext=()=>null
  watch.update(484.25,read,{playing:false})
  if(full)watch.enter(false)
  $(full?'watchChoice':'watchDeskChoice').querySelector('button').click()
  for(let i=0;i<=62;i++)watch.update(484.25+i*.25,read,{playing:true})
  if(full)$('watchHistory').click()
  const notes=$('watchNotes')
  if(!notes.open)notes.querySelector('summary').click()
  $('watchNotesChoices').click()
  const row=$('watchNotesRows').querySelector('button')
  assert.match(row.textContent,/다른 선택.*내 예상.*포심.*실제.*슬라이더/)
  row.click()
  assert.match($(full?'watchProofLabel':'watchDeskAt').textContent,/08:18/)
  assert.match($(full?'watchProofContent':'watchDeskFacts').textContent,/내 예상.*포심.*실제.*슬라이더/)
  assert.deepEqual(calls,[])
})

test('목록을 연 채로 전개가 끊겨도 이미 보던 행은 그대로 두고 새 예상 기록을 알린다',async t=>{
  const {at,$,watch}=await pickFilm(t)
  at(6,false)
  $('watchDeskChoice').querySelector('button').click()
  at(6.08)
  $('watchNotes').querySelector('summary').click()
  const row=$('watchNotesRows').firstChild
  watch.update(6.16,time=>({sport:'basketball',t:time,scene:999,wait:'새 카메라',soft:true}),{playing:true})
  assert.equal($('watchNotesRows').firstChild,row)
  assert.equal($('watchNotesNew').hidden,false)
  assert.match($('watchNotesNew').textContent,/예상/)
  $('watchNotesNew').click()
  $('watchNotesChoices').click()
  assert.match($('watchNotesRows').textContent,/확인 보류/)
  assert.equal($('watchNotesNew').hidden,true)
})

function changeLevel(film,mode) {
  const el=film.$('watchLevel')
  el.value=mode
  el.dispatchEvent(new film.window.Event('change'))
}
test('예상마다 멈춤은 본인이 켜야 하고 같은 질문에서는 한 번만 동작한다',async t=>{
  const film=await pickFilm(t)
  const {at,watch,$}=film
  const stops=[]
  const stop={pauseForChoice:()=>{
    stops.push(6)
    at(6,false,stop)
  }}
  at(6,true,stop)
  await Promise.resolve()
  assert.deepEqual(stops,[])
  watch.enter(false)
  changeLevel(film,'freeze')
  await Promise.resolve()
  assert.equal($('watchDeskLevel').value,'freeze')
  assert.deepEqual(stops,[6])
  assert.equal($('watchChoice').querySelectorAll('button').length,2)
  at(6,true,stop)
  at(6.08,true,stop)
  await Promise.resolve()
  assert.deepEqual(stops,[6])
  at(6,true,{...stop,discontinuity:true})
  await Promise.resolve()
  assert.deepEqual(stops,[6,6])
  $('watchChoice').querySelector('button').click()
  changeLevel(film,'all')
  for(let i=0;i<=48;i++)at(6+i*.08,true,stop)
  assert.match($('watchChoice').textContent,/내 예상.*B1.*실제.*B3/)
  assert.deepEqual(stops,[6,6])
})

test('예상마다 멈춤은 공유, 분석, 화면 전환, 이미 멈춘 장면의 재생을 건드리지 않는다',async t=>{
  const film=await pickFilm(t)
  const {at,$,watch}=film
  const stops=[],stop={pauseForChoice:()=>stops.push(true)}
  const available=()=>!!$('watchLevel').querySelector('option[value=freeze]:not(:disabled)')
  for(const mode of [{},{...stop,live:true},{...stop,seekable:false}]){
    at(6,true,{...mode,discontinuity:true})
    assert.equal(available(),false)
  }
  at(6,false,stop)
  assert.ok(available())
  changeLevel(film,'freeze')
  at(6,true,stop)
  await Promise.resolve()
  at(6,true,{...stop,discontinuity:true})
  at(6,true,{...stop,seekable:false})
  await Promise.resolve()
  assert.equal(available(),false)
  assert.equal($('watchDeskLevel').value,'all')
  at(6,true,stop)
  changeLevel(film,'freeze')
  watch.reset(true)
  await Promise.resolve()
  at(6,true,stop)
  assert.equal($('watchLevel').value,'all')
  changeLevel(film,'freeze')
  watch.dispose()
  await Promise.resolve()
  assert.deepEqual(stops,[])
})

test('예상마다 멈춤은 근거나 지난 해설이 열린 동안에는 실행하지 않는다',async t=>{
  const film=await pickFilm(t)
  const {watch,at,$}=film
  const stops=[],stop={pauseForChoice:()=>stops.push(true)}
  at(6,true,stop)
  watch.enter(false)
  assert.ok(watch.active)
  $('watchWhy').click()
  changeLevel(film,'freeze')
  assert.equal($('watchFacts').hidden,false)
  await Promise.resolve()
  assert.deepEqual(stops,[])
  $('watchProofClose').click()
  changeLevel(film,'all')
  at(6.08,true,stop)
  changeLevel(film,'freeze')
  $('watchHistory').click()
  await Promise.resolve()
  assert.deepEqual(stops,[])
})

function repeatedPressure(cue,t,side='H',n=1,opts={}){
  const player=(id,x,s=side)=>({id,side:s,xy:[x,24],label:'T'+id})
  const board={size:[105,68],time:t,owner:1,ball:[10,24],measured:true,
    players:[player(1,10),player(2,12,side==='H'?'A':'H'),...Array.from({length:n},(_,i)=>player(i+3,15+i*3))]}
  cue(t,'pressure',{board,side,phase:'압박',period:'전반',scene:t,priority:2},opts)
}
function twoPlays(cue){
  repeatedPressure(cue,1)
  for(let i=2;i<25;i++)cue(i,'움직임',{period:'전반',priority:0,passive:true})
  repeatedPressure(cue,25,'H',3)
}

test('다시 나온 전술 · 전체창은 짧은 알림만 보이고 직접 열면 두 전술판과 근거를 비교한다',t=>{
  const {$,cue,watch,calls,window}=mounted(t)
  window.HTMLCanvasElement.prototype.getContext=()=>null
  cue(0,'시작',{passive:true})
  watch.enter(false)
  twoPlays(cue)
  const more=$('watchRepeat')
  assert.equal(more.hidden,false)
  assert.match(more.textContent,/압박.*비교/)
  assert.ok($('watchFacts').hidden)
  more.click()
  assert.equal($('watchFacts').hidden,false)
  assert.match($('watchBefore').textContent,/지난번/)
  assert.match($('watchAfter').textContent,/이번/)
  assert.equal($('watchOverlay').hidden,true)
  assert.match($('watchProofContent').textContent,/1명 → 이번 3명/)
  assert.equal($('watchMotion').hidden,true)
  assert.deepEqual(calls,[])
  $('watchProofClose').click()
  for(let i=26;i<39;i++)cue(i,'공격',{period:'전반'})
  assert.ok(more.hidden)
  $('watchHistory').click()
  const past=$('watchLog').querySelector('button[data-repeat]')
  assert.match(past.textContent,/블루.*압박/)
  past.click()
  assert.equal($('watchEarlier').hidden,false)
  $('watchEarlier').click()
  assert.deepEqual(calls,[1])
  cue(1,'공격',{period:'전반'})
  assert.ok(more.hidden)
  $('watchHistory').click()
  assert.equal($('watchLog').querySelector('[data-repeat]'),null)
})

test('다시 나온 전술 · 기본은 근거와 두 그림을 고정한다. 광고와 다른 하프에선 알리지 않는다',t=>{
  const {$,cue,watch,window}=mounted(t)
  window.HTMLCanvasElement.prototype.getContext=()=>null
  twoPlays(cue)
  assert.ok($('watchRepeat').hidden)
  const list=$('watchDeskRepeats')
  assert.match(list.textContent,/16m.*1명 → 이번 3명/)
  list.querySelector('button').click()
  assert.equal($('watchDeskPair').hidden,false)
  assert.match($('watchDeskPair').textContent,/지난번.*이번/)
  assert.ok($('watchDeskOverlay').hidden)
  assert.equal($('watchDeskLock').hidden,false)
  $('watchDeskFollow').click()
  cue(26,'광고',{wait:'경기 외 화면'})
  assert.ok(list.hidden)
  watch.enter(false)
  assert.ok($('watchRepeat').hidden)
  cue(27,'새 하프',{period:'후반'})
  assert.ok($('watchRepeat').hidden)
  watch.leave()
  assert.ok(list.hidden)
})

test('한 수 예상 · 뒤늦게 패스가 보여도 중간 점유가 끊기면 별도 근거로 열린다',t=>{
  const {window,$,watch,cue,calls}=mounted(t)
  window.HTMLCanvasElement.prototype.getContext=()=>null
  const board=time=>({time,size:[105,68],players:[{id:2,side:'H',xy:[55,30],label:'T2'}],ball:[55,30],owner:2})
  cue(2,'압박',{good:'',caution:'',next:'짧게 줄까요?',period:'전반',board:board(2),watchFor:{key:'release/2',tone:'next'}},{playing:false})
  watch.enter(false)
  $('watchChoice').querySelector('button').click()
  for(let i=3;i<=13;i++){
    const answers=i===4?[{key:'release/2',start:2.9,since:2.7,
      release:{side:'H',owner:2,contact:2.9,received:3.8,length:16.3}}]:[]
    cue(i,'중앙', {answers,period:'전반',board:board(i)})
    if(i<12)assert.ok($('watchPickReview').hidden)
  }
  const alert=$('watchPickReview')
  assert.equal(alert.hidden,false)
  assert.match(alert.textContent,/보류.*패스/)
  alert.click()
  assert.ok(alert.hidden)
  assert.match($('watchProofContent').textContent,/중간 점유.*16\.3m/)
  assert.match($('watchProofLabel').textContent,/0:04.*나중에 확인한 패스/)
  assert.ok($('watchPair').hidden)
  $('watchProofClose').click()
  watch.leave()
  assert.match($('watchDeskPickReview').textContent,/보류.*16\.3m/)
  $('watchDeskPickReview').click()
  assert.match($('watchDeskFacts').textContent,/점유 추적/)
  $('watchDeskFollow').click()
  for(let i=14;i<=21;i++)cue(i,'패스',{period:'전반'})
  assert.ok($('watchDeskPickReview').hidden)
  assert.deepEqual(calls,[])
})

test('영상 시계로 받은 위치는 두 해설 사이에도 갱신하고 정지할 때는 원래의 관측이 돌아온다',async t=>{
  const {watch,$,at}=await pickFilm(t)
  at(6,false)
  watch.enter(false)
  let calls=0
  const liveMap=cue=>{
    calls++
    return {...cue.board,aerial:true}
  }
  at(6,true,{liveMap})
  assert.ok(!$('watchMap').hidden)
  assert.match($('watchMapCaption').textContent,/비행 추정/)
  const prior=calls
  at(6.016,true,{liveMap})
  assert.equal(calls,prior+1)
  at(6.016,false,{liveMap})
  assert.doesNotMatch($('watchMapCaption').textContent,/비행 추정/)
  assert.equal(calls,prior+1)
})

test('축구 관전은 빈 장면과 광고 중에도 해설을 유지하고 미니 경기장은 숨긴다', (t) => {
  const { $, window, watch, cue } = mounted(t)
  window.HTMLCanvasElement.prototype.getContext = () => null
  const board = { size: [105, 68], players: [{ id: 1, side: 'H', xy: [27, 44] }], ball: [28, 44] }
  cue(0, '', { wait: '경기 화면 대기', good: '', phase: '' })
  watch.enter(false)
  function pair(note, hasBoard) {
    assert.equal($('watchMini').hidden, !hasBoard)
    assert.equal($('watchMap').hidden, !hasBoard)
    assert.equal($('watchMiniWait').hidden, true)
    assert.notEqual($('watchSpeech').hidden, $('watchBrief').hidden)
    const face = $('watchSpeech').hidden ? $('watchBrief') : $('watchSpeech')
    assert.match(face.textContent, note)
  }
  pair(/경기 화면 대기/, false)
  cue(1, '역습', { board })
  pair(/역습/, true)
  for (let i = 11; i <= 191; i++) {
    cue(i / 10, '역습', { board })
    pair(/역습|위치|전개/, true)
  }
  assert.equal($('watchSpeech').hidden, true)
  assert.doesNotMatch($('watchBrief').textContent, /좋아요|아쉬워요|왼쪽을 보세요/)
  cue(20, '', { wait: '광고', phase: '', scene: 3 })
  pair(/광고/, false)
  assert.doesNotMatch($('watchBrief').textContent, /역습/)
  assert.equal($('watchMiniState').textContent, '')
  cue(21, '', { wait: '카메라 전환', phase: '', scene: 4 })
  pair(/카메라 전환/, false)
  cue(22, '수비 전환', { board, scene: 5 }, { playing: false })
  pair(/수비 전환/, true)
  $('watchWhy').click()
  assert.equal($('watchFacts').hidden, false)
  pair(/수비 전환/, true)
  $('watchProofClose').click()
  $('watchClean').click()
  for (const id of ['watchMini', 'watchSpeech', 'watchBrief']) assert.equal($(id).hidden, true)
  $('watchClean').click()
  pair(/수비 전환/, true)
  watch.leave()
  assert.equal($('watchBroadcast').hidden, true)
})

test('전체 화면 시점은 재생 시각과 판독을 바꾸지 않고 대기, 해설, 근거 보기와 재진입을 거친다', (t) => {
  const { $, window, watch, calls, doc, player } = mounted(t)
  window.HTMLCanvasElement.prototype.getContext = () => null
  let reads = 0
  const read = (t) => {
    reads++
    return { t, scene: 3, sport: 'soccer', wait: '카메라 전환' }
  }
  watch.update(2, read, { playing: true })
  doc.fullscreenElement = null
  player.requestFullscreen = async () => {
    doc.fullscreenElement = player
    doc.dispatchEvent(new window.Event('fullscreenchange'))
  }
  doc.exitFullscreen = async () => {
    doc.fullscreenElement = null
  }
  return watch.enter(true).then(async () => {
    assert.equal(doc.fullscreenElement, player)
    const buttons = [...$('watchViews').querySelectorAll('button')]
    assert.deepEqual(
      buttons.map((b) => b.textContent.trim()),
      ['2D', '3D', '근접', '리얼 3D']
    )
    $('watchLayoutStatus').click()
    const before = reads
    for (const i of [1, 2, 0, 2]) {
      buttons[i].click()
      assert.deepEqual(
        buttons.map((b) => b.getAttribute('aria-pressed')),
        buttons.map((_, j) => String(i === j))
      )
      assert.equal($('watchMini').dataset.camera, ['flat', 'tilt', 'follow'][i])
      assert.equal($('watchMini').hidden, false)
      assert.equal($('watchBrief').hidden, false)
    }
    assert.equal(reads, before)
    assert.deepEqual(calls, [])
    $('watchMapToggle').click()
    assert.equal($('watchMini').hidden, true)
    $('watchMapToggle').click()
    assert.equal($('watchMini').hidden, false)
    await watch.leave()
    await watch.enter(false)
    assert.equal($('watchMini').dataset.camera, 'follow')
    assert.equal($('watchMini').hidden, false)
    assert.deepEqual(calls, [])
    watch.dispose()
  })
})

// The test DOM parses container rules but does not run a layout engine. Resolve
// the HUD container dimensions explicitly before checking the actual cascade.
for (const [width, height] of [
  [1440, 820],
  [820, 345],
  [390, 710],
  [480, 274],
  [320, 240]
]) {
  test(
    '전체 화면 고정 표시 · ' +
      width +
      '×' +
      height +
      '에서 자동 숨김, 근거와 종료 요약이 해설과 카메라를 가리지 않는다',
    async (t) => {
      const { readFileSync } = await import('node:fs')
      const { $, doc, watch, window, cue } = mounted(t)
      window.HTMLCanvasElement.prototype.getContext = () => null
      const el = doc.createElement('style')
      el.textContent = readFileSync(new URL('../web/watch.css', import.meta.url), 'utf8')
      doc.head.append(el)
      const applies = (query) =>
        query.split(' or ').some((group) =>
          group.split(' and ').every((term) => {
            const q = term.match(/\((max|min)-(width|height):\s*(\d+)px\)/)
            if (!q) return false
            const size = q[2] === 'width' ? width : height
            return q[1] === 'max' ? size <= Number(q[3]) : size >= Number(q[3])
          })
        )
      el.textContent = Array.from(el.sheet.cssRules, (r) => {
        if (!r.cssText.startsWith('@container')) return r.cssText
        return r.conditionText.startsWith('svHud ') && applies(r.conditionText)
          ? Array.from(r.cssRules, (v) => v.cssText).join('\n')
          : ''
      }).join('\n')
      const shown = (node) => {
        for (let p = node; p && p !== doc.body; p = p.parentElement) {
          const css = window.getComputedStyle(p)
          assert.ok(
            !p.hidden && css.display !== 'none' && css.visibility !== 'hidden' && css.opacity !== '0',
            node.id + ' hidden by ' + (p.id || p.className)
          )
        }
      }
      function shownPair(comment, field) {
        shown($(comment))
        shown($(field))
        shown($('watchViews'))
        for (const b of $('watchViews').querySelectorAll('button'))
          assert.equal(window.getComputedStyle(b).pointerEvents, 'auto')
      }
      const board = { size: [105, 68], players: [{ id: 1, side: 'H', xy: [20, 23] }], ball: [17, 23] }
      cue(3, '중원 돌파', { board, priority: 3 })
      await watch.enter(false)
      $('watchBroadcast').classList.add('sv-quiet-tools')
      shownPair('watchSpeech', 'watchMap')
      $('watchBroadcast').classList.remove('sv-quiet-tools')
      assert.equal(window.getComputedStyle($('watchSettingsPanel')).display, 'none')
      $('watchSettings').click()
      shown($('watchMore'))
      $('watchMore').click()
      assert.equal($('watchMore').getAttribute('aria-pressed'), 'true')
      shown($('watchLayout'))
      $('watchLayout').click()
      const editor = $('watchLayoutPanel')
      shown(editor)
      assert.equal(window.getComputedStyle(editor).pointerEvents, 'auto')
      for (const id of ['watchLayoutSize', 'watchLayoutTransparency', 'watchLayoutDone']) shown($(id))
      const select = editor.querySelector('[data-layout-card="mini"]')
      select.click()
      // Give the layout engine a non-zero placement area in JSDOM.
      const lower = $('watchBroadcast').querySelector('.sv-hud-bottom')
      Object.defineProperties(lower, { offsetWidth: { value: width }, offsetHeight: { value: height - 80 } })
      const mini = $('watchMini')
      Object.defineProperty(mini, 'offsetWidth', { value: 150 })
      editor.querySelector('[data-anchor="1,0"]').click()
      assert.equal(select.getAttribute('aria-pressed'), 'true')
      assert.equal(window.getComputedStyle($('watchMini')).position, 'absolute')
      $('watchLayoutSide').click()
      assert.ok(editor.classList.contains('sv-layout-left'))
      $('watchLayoutDone').click()
      assert.ok(editor.hidden)
      shownPair('watchSpeech', 'watchMap')
      $('watchWhy').click()
      shown($('watchFacts'))
      shownPair('watchSpeech', 'watchMap')
      $('watchProofClose').click()
      const position = () => [mini.style.left, mini.style.top]
      const before = position()
      assert.deepEqual(before, [width - 150 + 'px', '0px'])
      cue(3.2, '', { wait: '광고' }, { soccerField: false })
      shown($('watchBrief'))
      assert.match($('watchBrief').textContent, /광고/)
      assert.ok(mini.hidden && $('watchMiniWait').hidden)
      assert.equal($('watchViews').closest('[hidden]'), mini)
      cue(4, '다시 공격', { board, priority: 3 }, { soccerField: true })
      shownPair('watchSpeech', 'watchMap')
      assert.deepEqual(position(), before)
      cue(4.6, '끝', { board }, { playing: false, endLabel: '영상 끝', startTime: 0 })
      shownPair('watchWrapup', 'watchMap')
      watch.dispose()
    }
  )
}

test('영상 모서리의 화면 확대는 해설과 미니 경기장을 함께 열고 새 영상 준비 중에도 자리를 지킨다', async (t) => {
  const { $, window, cue, watch, stage, player, doc } = mounted(t, { sport: 'tennis' })
  const expand = stage.querySelector('[aria-label="화면 확대"]')
  assert.ok(expand)
  assert.equal(expand.hidden, true)
  player.requestFullscreen = async () => {
    doc.fullscreenElement = player
  }
  doc.exitFullscreen = async () => {
    doc.fullscreenElement = null
  }
  window.HTMLCanvasElement.prototype.getContext = () => null
  cue(0, '반격', { board: { players: [], size: [26, 12] }, mapLabel: '이전 장면' })
  assert.equal(expand.hidden, false)
  expand.focus()
  expand.click()
  assert.equal(doc.fullscreenElement, player)
  assert.equal(expand.hidden, true)
  assert.equal($('watchMini').hidden, false)
  assert.match($('watchMapCaption').textContent, /이전 장면/)
  watch.reset(true)
  assert.equal($('watchMini').hidden, false)
  assert.equal($('watchBrief').hidden, false)
  assert.equal($('watchMiniWait').hidden, false)
  assert.equal($('watchMapCaption').textContent, '')
  assert.doesNotMatch($('watchBrief').textContent, /반격/)
  cue(2, '서브')
  await watch.leave()
  assert.equal(expand.hidden, false)
  assert.equal(doc.activeElement, expand)
  watch.reset()
  assert.equal(expand.hidden, true)
  watch.dispose()
  assert.equal(expand.isConnected, false)
})

test('진단 모드에서 경기장 보정이 풀리면 3D 선택을 유지하고 화면 위치만 표시하다가 보정 즉시 복귀한다', (t) => {
  const { $, cue, window, watch } = mounted(t, {
    miniature: (canvas, mode, { cue }) => (cue.board?.screen || !cue.board ? null : '경기장 위치')
  })
  window.HTMLCanvasElement.prototype.getContext = () => null
  const board = { screen: true, size: [16, 9], players: [{ id: 1, xy: [2, 2] }], ball: [3, 3] }
  cue(0, '돌파', { board }, { playing: false })
  watch.enter(false)
  assert.ok($('watchMini').hidden)
  $('watchLayoutStatus').click()
  const [flat, tilt, close] = $('watchViews').querySelectorAll('button')
  tilt.click()
  assert.equal($('watchMini').dataset.rendering, 'flat')
  assert.equal(tilt.getAttribute('aria-pressed'), 'true')
  assert.match($('watchMapCaption').textContent, /2D/)
  close.click()
  assert.equal($('watchMini').dataset.rendering, 'follow')
  assert.equal($('watchCanvas').hidden, false)
  assert.match($('watchMapCaption').textContent, /화면.*근접/)
  flat.click()
  assert.equal($('watchMini').dataset.rendering, 'flat')
  tilt.click()
  cue(0.5, '역습', { board: { ...board, screen: false, size: [105, 68] } })
  assert.equal(tilt.getAttribute('aria-pressed'), 'true')
  assert.equal($('watchMini').dataset.rendering, 'tilt')
  assert.equal($('watchScene').hidden, false)
  assert.equal($('watchMapCaption').textContent, '경기장 위치')
})

test('농구 공 소유가 불확실하면 선수 수를 한 번만 전하고 관전 포인트를 설명한다', (t) => {
  const { $, window, watch, cue } = mounted(t, { sport: 'basketball' })
  window.HTMLCanvasElement.prototype.getContext = () => null
  const board = { size: [28, 15], players: Array.from({ length: 10 }, (_, i) => ({ id: i, xy: [i, 5] })) }
  cue(14, '제어 확인 중', {
    sport: 'basketball',
    wait: '공을 잡은 선수 확인 중',
    soft: true,
    facts: ['관측 선수 10명'],
    board,
    state: '',
    good: '',
    caution: '',
    next: ''
  })
  watch.enter(false)
  const card = $('watchBrief')
  assert.equal(card.hidden, false)
  assert.equal(card.textContent.split('10명').length - 1, 1)
  assert.match($('watchBriefLine').textContent, /수비|골밑|패스/)
  assert.doesNotMatch(card.textContent, /제어 확인|득점|성공/)
})

test('영상 두 번 클릭은 전체 관전 화면을 열고 끊긴 재생 구간의 위치를 이어 붙이지 않는다', (t) => {
  const { $, window, stage, cue, watch } = mounted(t)
  window.HTMLCanvasElement.prototype.getContext = () => null
  const video = window.document.createElement('video')
  stage.append(video)
  const doubleClick = () =>
    video.dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true, cancelable: true }))
  assert.equal(doubleClick(), true)
  cue(1, '수비', { board: { size: [105, 68], players: [{ id: 1, xy: [18, 33] }] } })
  assert.equal(doubleClick(), false)
  assert.equal(watch.active, true)
  assert.equal($('watchMap').hidden, false)
  cue(1.1, '', { wait: '공 소유 확인', soft: true }, { discontinuity: true })
  assert.equal($('watchMap').hidden, true)
  assert.ok($('watchMini').hidden && $('watchMiniWait').hidden)
  assert.equal(doubleClick(), false)
  assert.equal(watch.active, false)
  watch.dispose()
  assert.equal(doubleClick(), true)
})

test('멈춘 화면에서 질문을 고른 뒤 같은 영상을 다시 그려도 점수 차를 짚은 질문이 바뀌지 않는다', t => {
  const { $, window, cue, watch } = mounted(t)
  window.HTMLCanvasElement.prototype.getContext = () => null
  const line = '한 골 뒤졌죠. 짧게 줄까요, 멀리 보낼까요?'
  const question = {
    board: { time: 10, size: [105, 68], players: [{id: 3, xy: [15, 33], side: 'H'}], owner: 3, ball: [15, 33] },
    watchFor: { key: 'release/3', tone: 'next' },
    good: '', caution: '', next: '압박이 심하네요. 짧게 풀까요, 길게 보낼까요?',
    stakes: { tone: 'next', line, margin: -1, label: '한 골 뒤진 상황', detail: '남은 시간을 확인해요.' }
  }
  const paused = { playing: false, force: true }
  cue(10, '압박', question, paused)
  watch.enter(false)
  assert.equal($('watchComment').textContent, line)
  $('watchChoice').querySelectorAll('button')[1].click()
  $('watchViews').querySelector('[data-watch-view="follow"]').click()
  cue(10, '압박', question, paused)
  assert.equal($('watchComment').textContent, line)
  assert.match($('watchChoice').textContent, /내 예상.*길게/)
  cue(10, '압박', question, {playing:true})
  assert.equal($('watchComment').textContent, line)
})

test('미니 설명은 코트 밖으로 투영된 공을 확인된 경기장 위치로 소개하지 않는다', t => {
  const { $, window, cue, watch } = mounted(t, { sport: 'basketball' })
  window.HTMLCanvasElement.prototype.getContext = () => null
  const sample = (at, ball, point) => cue(at, '', {
    sport: 'basketball', wait: '공을 잡은 선수 확인 중', soft: true, point,
    board: { size: [28,15], players: [], ball }
  })
  sample(0, [11, -4], [.34,.4])
  watch.enter(false)
  assert.equal($('watchBriefDetail').textContent, '영상 속 공 후보')
  sample(1, [11, -4], null)
  assert.equal($('watchBriefDetail').textContent, '')
  sample(2, [11, 6], [.34,.4])
  assert.equal($('watchBriefDetail').textContent, '공 위치 추정')
})

test('실시간 테니스는 요청하면 보정 전에도 공을 강조하고 일시 정지와 사용자 숨김을 따른다', async (t) => {
  const node = {
    getBoundingClientRect: () => ({ left: 50, top: 30, width: 800, height: 500 }),
    videoWidth: 1280,
    videoHeight: 720
  }
  const { watch, cue, $, window } = mounted(t, { sport: 'tennis', image: () => ({ node }) })
  window.HTMLCanvasElement.prototype.getContext = () => null
  $('watchBroadcast').getBoundingClientRect = () => ({ left: 10, top: 10, width: 900, height: 600 })
  const button = $('watchBallToggle'),
    halo = $('watchBall')
  const before = {
    sport: 'tennis',
    wait: '화면 위치 추적',
    board: { screen: true, size: [16, 9], players: [], ball: [4, 4] }
  }
  const opts = {
    liveBall: true,
    ballLight: (time) => ({ time, point: [0.25, 0.5], radius: 0.012, estimated: time > 1.02 })
  }
  cue(1, '시작', before, opts)
  await watch.enter(false)
  assert.equal(button.getAttribute('aria-pressed'), 'false')
  assert.ok(halo.hidden)
  button.click()
  assert.equal(button.getAttribute('aria-pressed'), 'true')
  assert.ok(!halo.hidden)
  assert.equal(halo.style.left, '240px')
  assert.equal(halo.style.top, '270px')
  assert.equal(halo.classList.contains('sv-estimated'), false)
  cue(1.04, '시작', before, opts)
  assert.ok(halo.classList.contains('sv-estimated'))
  cue(1.08, '원본', before, {...opts, pictureReady:false})
  assert.ok(halo.hidden && watch.detectionRequested)
  // A player can leave the picture while the ball remains in flight.
  cue(1.14, '선수 대기', { sport: 'tennis', wait: '선수 위치 확인 중' }, opts)
  assert.ok(!halo.hidden)
  cue(1.24, '가림', { ...before, obscured: true }, opts)
  assert.ok(halo.hidden)
  cue(1.34, '일시 정지', before, { ...opts, playing: false, ballLight: () => null })
  assert.ok(halo.hidden)
  cue(1.44, '계속', before, opts)
  assert.ok(!halo.hidden)
  button.click()
  cue(1.54, '새 장면', before, opts)
  assert.ok(halo.hidden && button.getAttribute('aria-pressed') === 'false')
})

function quietSoccer() {
  return {
    wait: '대형 관측 중',
    soft: true,
    good: '',
    caution: '',
    next: '',
    state: '소유 미확인',
    facts: ['카메라 기준점'],
    board: { players: [], size: [105, 68] },
    playStory: {
      shape: true,
      side: 'A',
      title: '삼각 지원',
      lead: '노란 팀 세 명이 삼각형으로 섰어요.',
      good: '왼쪽으로도 내줄 수 있어요.',
      caution: '둘이 붙으면 길이 줄어요.',
      ids: [3, 6, 7],
      from: 9.6
    }
  }
}

test('공 소유가 불명확해도 기본 화면은 전술과 장단점을, 전체창은 같은 장면의 짧은 해설을 보여 준다', (t) => {
  const { $, watch, cue, window } = mounted(t)
  window.HTMLCanvasElement.prototype.getContext = () => null
  const data = quietSoccer()
  cue(10, 'loose', data)
  assert.equal($('watchDeskScene').hidden, false)
  assert.equal($('watchDeskWait').hidden, true)
  assert.equal($('watchDeskClub').textContent, '옐로')
  assert.match($('watchDeskPhase').textContent, /삼각 지원/)
  assert.match($('watchDeskLead').textContent, /삼각형/)
  assert.match($('watchDeskLines').textContent, /왼쪽.*붙으면/)
  assert.doesNotMatch($('watchDeskFirst').textContent, /기준점/)
  assert.equal($('watchRecent').hidden, true)
  watch.enter(false)
  assert.equal($('watchBrief').hidden, false)
  assert.match($('watchBriefLine').textContent, /삼각형/)
  assert.match($('watchBriefAngle').textContent, /붙으면/)
  assert.doesNotMatch($('watchStatus').textContent, /관측/)
  cue(10.3, 'loose', { ...data, playStory: undefined })
  assert.match($('watchBriefDetail').textContent, /직전/)
  cue(10.6, 'loose', { ...data, scene: 3, playStory: undefined })
  assert.doesNotMatch($('watchBrief').textContent, /삼각형|붙으면/)
  assert.equal($('watchDeskLead').textContent, '')
})

test('득점 전개는 장면 처음과 연결되고 전체창·기본 화면에서 공격의 득과 위험을 읽을 수 있다', (t) => {
  const { $, watch, cue, calls } = mounted(t)
  const playStory = {
    title: '득점 전개',
    side: 'H',
    result: true,
    lead: '선제골! 중앙 진입이 좋았어요.',
    steps: ['원투패스', '중앙 진입', '슈팅 후보', '득점 확인'],
    good: '수비를 둘로 나눴어요.',
    caution: '키퍼가 나올 수 있었어요.'
  }
  cue(20, 'goal/1', {
    priority: 3,
    start: 14,
    phase: '득점 장면',
    good: playStory.lead,
    next: playStory.good,
    caution: '',
    playStory
  })
  assert.match($('watchDeskSteps').textContent, /원투패스.*슈팅 후보.*득점 확인/)
  assert.match($('watchDeskLines').textContent, /수비를.*키퍼/)
  assert.equal($('watchDeskAgain').hidden, false)
  $('watchDeskAgain').click()
  assert.deepEqual(calls, [14])
  watch.enter(false)
  assert.match($('watchSpeechSteps').textContent, /원투패스.*득점 확인/)
  assert.match($('watchComment').textContent, /선제골/)
  assert.match($('watchAngle').textContent, /수비를/)
  cue(20.2, 'break', { wait: '광고', scene: null })
  for (const id of ['watchSpeechSteps', 'watchDeskSteps', 'watchDeskLead', 'watchAngle'])
    assert.equal($(id).textContent, '')
})

test('전술 배치가 바뀌어도 한 문장을 읽을 시간을 두고 직전 시각과 새 슈팅을 구분한다', (t) => {
  const { $, cue, watch, window } = mounted(t)
  window.HTMLCanvasElement.prototype.getContext = () => null
  const old = quietSoccer(),
    current = quietSoccer()
  current.playStory = { ...old.playStory, side: 'H', title: '바깥 지원', lead: '오른쪽을 넓게 쓰고 있어요.' }
  cue(10, 'loose', old)
  watch.enter(false)
  for (const t of [10.1, 10.6, 11.4, 12.3]) {
    cue(t, 'loose', current)
    assert.match($('watchBriefLine').textContent, /삼각형/)
    assert.match($('watchBriefDetail').textContent, /직전.*00:10/)
    assert.match($('watchDeskSource').textContent, /직전/)
  }
  cue(13.4, 'loose', current)
  cue(14.3, 'loose', current)
  assert.match($('watchBriefLine').textContent, /오른쪽/)
  cue(14.5, '짧은 연결')
  assert.match($('watchComment').textContent, /짧은 연결/)
  cue(14.7, 'shot', {
    priority: 2,
    phase: '골문 방향 슈팅',
    prefer: 'good',
    good: '중앙에서 슈팅 동작!',
    playStory: {
      title: '슈팅 전개',
      attempt: true,
      lead: '중앙에서 슈팅 동작!',
      steps: ['중앙 진입', '슈팅 후보']
    }
  })
  assert.match($('watchComment').textContent, /중앙에서 슈팅/)
  assert.doesNotMatch($('watchSpeech').textContent, /득점 확인/)
  cue(14.9, 'goal', {
    priority: 3,
    phase: '득점 장면',
    good: '동점골!',
    caution: '',
    playStory: {
      title: '득점 전개',
      result: true,
      lead: '동점골!',
      steps: ['중앙 진입', '슈팅 후보', '득점 확인']
    }
  })
  assert.match($('watchComment').textContent, /동점골/)
  cue(15, 'loose', old)
  cue(15.3, 'loose', { ...current, period: '후반', scene: 4 })
  assert.doesNotMatch($('watchBrief').textContent, /직전|삼각형/)
})

test('선수 배치에 관한 해설은 정지 화면에서도 인식 안내보다 먼저 나온다', (t) => {
  const { $, cue, watch, window } = mounted(t)
  window.HTMLCanvasElement.prototype.getContext = () => null
  const quiet = {
    ...quietSoccer(),
    wait: null,
    inconclusive: true,
    passive: true,
    phase: '공 움직임 확인 중',
    next: '공 위치를 확인하고 있어요.'
  }
  cue(10, 'sighting', quiet, { playing: false })
  watch.enter(false)
  assert.ok(!$('watchBrief').hidden)
  assert.match($('watchBriefLine').textContent, /삼각형/)
  assert.ok($('watchSpeech').hidden)
})

test('같은 선수의 같은 배치가 재확인되면 과거 표시를 걷고 다른 선수로 바뀌면 직전 시각을 지킨다', (t) => {
  const { $, cue, watch, window } = mounted(t)
  window.HTMLCanvasElement.prototype.getContext = () => null
  const data = quietSoccer()
  cue(10, 'loose', data)
  watch.enter(false)
  cue(10.3, 'loose', { ...data, playStory: undefined })
  assert.match($('watchBriefDetail').textContent, /직전/)
  cue(10.8, 'loose', data)
  assert.doesNotMatch($('watchBriefDetail').textContent, /직전/)
  assert.doesNotMatch($('watchDeskSource').textContent, /직전/)
  cue(11, 'loose', { ...data, playStory: { ...data.playStory, ids: [20, 30, 40] } })
  assert.match($('watchBriefDetail').textContent, /직전.*00:10/)
  cue(11.4, 'loose', { ...data, period: '후반', playStory: undefined })
  assert.doesNotMatch($('watchBriefLine').textContent, /삼각형/)
})

test('연속해서 확인한 새 전술은 현재 표시에서 먼저 알리고 짧은 잡음에는 전환하지 않는다', (t) => {
  const { $, cue, watch, window } = mounted(t)
  window.HTMLCanvasElement.prototype.getContext = () => null
  const a = quietSoccer()
  const b = {
    ...a,
    playStory: { ...a.playStory, side: 'H', title: '좌우 전환', lead: '동료가 양쪽으로 벌려 서요.', ids: [4, 8] }
  }
  cue(10, 'loose', a)
  watch.enter(false)
  cue(10.1, 'loose', b)
  assert.doesNotMatch($('watchPulse').textContent, /좌우 전환/)
  cue(10.2, 'loose', a)
  for (const n of [10.3, 10.5, 10.7, 10.9, 11.1]) cue(n, 'loose', b)
  assert.match($('watchBriefLine').textContent, /삼각형/)
  assert.match($('watchBriefDetail').textContent, /직전/)
  assert.match($('watchPulse').textContent, /지금.*블루.*좌우 전환/)
  assert.ok($('watchBriefDetail').classList.contains('sv-past-reading'))
  assert.ok($('watchDeskSource').classList.contains('sv-past-reading'))
  for (let n = 11.3; n < 13.3; n += 0.2) cue(n, 'loose', b)
  assert.match($('watchBriefLine').textContent, /벌려/)
  assert.doesNotMatch($('watchBriefDetail').textContent, /직전/)
  assert.ok(!$('watchDeskSource').classList.contains('sv-past-reading'))
  cue(13.4, 'loose', { ...b, playStory: undefined, scene: 4 })
  assert.doesNotMatch($('watchPulse').textContent, /전환|삼각/)
})

test('전체창 대화는 새 해설만 아래에 넣고 대기 중에도 앞선 문장과 현재 근거를 구분한다', async t => {
  const { $, watch, cue, window, calls } = mounted(t)
  let reduced = false
  const animated = []
  window.matchMedia = query => ({ matches: !reduced && query.includes('no-preference') })
  window.Element.prototype.animate = function () { animated.push(this.id) }
  const say = (at, key, extra = {}, options = {}) => cue(at, key, { priority: 3, ...extra }, options)
  const past = () => [...$('watchPastLines').children].map(p => p.textContent)
  say(3, '전진')
  await watch.enter(false)
  const first = $('watchComment').textContent
  say(3.2, '돌파')
  assert.deepEqual(past(), [first])
  const second = $('watchComment').textContent
  const count = animated.length
  assert.ok(animated.includes('watchPastLines') && animated.includes('watchComment'))
  say(3.3, '새 판독', {caution:second}, { force: true })
  assert.equal($('watchComment').textContent, second)
  assert.deepEqual(past(), [first])
  assert.equal(animated.length, count)
  say(3.4, '대기', { wait: '선수 위치 확인 중', scene:null })
  assert.deepEqual(past(), [first, second])
  assert.ok($('watchSpeech').hidden)
  assert.equal($('watchBriefLine').getAttribute('aria-live'), 'off')
  reduced = true
  say(3.6, '크로스')
  const third = $('watchComment').textContent
  assert.deepEqual(past(), [first, second])
  assert.equal(animated.length, count)
  say(3.8, '슈팅')
  assert.deepEqual(past(), [second, third])
  assert.equal($('watchComment').getAttribute('aria-live'), 'polite')
  assert.equal($('watchPastLines').querySelector('button,[aria-live]'), null)
  $('watchWhy').click()
  assert.match($('watchProofContent').textContent, /슈팅 근거/)
  $('watchProofClose').click()
  $('watchAgain').click()
  assert.deepEqual(calls, [3.8 - 2])
  say(2, '다시')
  assert.deepEqual(past(), [])
  say(2.2, '장면 변경', {scene: 5})
  assert.deepEqual(past(), [])
  say(2.4, '장면 유지', {scene: 5})
  assert.equal(past().length, 1)
  say(2.6, '탐색', {scene: 5}, {discontinuity: true})
  assert.deepEqual(past(), [])
})

test('영상만·해설 끄기·종료·새 소스·창 이탈은 대화 기록을 비운다', async t => {
  const { $, watch, cue, window, doc } = mounted(t)
  const count = () => $('watchPastLines').childElementCount
  let at = 1
  function pair() {
    cue(at, '첫 문장', {priority:3}, {discontinuity:true})
    cue(at + .2, '둘째 문장', {priority:3})
    assert.equal(count(), 1)
    at++
  }
  cue(0, '시작')
  await watch.enter(false)
  pair()
  $('watchClean').click()
  assert.equal(count(), 0)
  $('watchClean').click()
  pair()
  for (const mode of ['off','all']) {
    $('watchLevel').value = mode
    $('watchLevel').dispatchEvent(new window.Event('change'))
    assert.equal(count(), 0)
  }
  pair()
  cue(at, '끝', {}, {endLabel:'영상 끝'})
  assert.equal(count(), 0)
  pair()
  watch.reset(true)
  assert.equal(count(), 0)
  pair()
  Object.defineProperty(doc, 'hidden', {value:true, configurable:true})
  doc.dispatchEvent(new window.Event('visibilitychange'))
  assert.equal(count(), 0)
  Object.defineProperty(doc, 'hidden', {value:false})
  doc.dispatchEvent(new window.Event('visibilitychange'))
  pair()
  await watch.leave()
  assert.equal(count(), 0)
})

test('원본 관전은 디텍션을 명시적으로 요청하고 영상만·종료·새 소스에서 해제한다', async t => {
  const changes = []
  const { $, watch, cue } = mounted(t, {
    image: () => null,
    onDetectionChange(enabled) {
      assert.equal(watch.detectionRequested, enabled)
      changes.push(enabled)
    }
  })
  cue(1, '원본', {wait:'선수 위치 확인 중'}, {ballLight:()=>null})
  await watch.enter(false)
  assert.equal(watch.detectionRequested, false)
  assert.throws(() => { watch.detectionRequested = true }, TypeError)
  $('watchMapToggle').click()
  $('watchMapToggle').click()
  assert.deepEqual(changes, [])
  for (const id of ['watchLocate','watchBallToggle']) {
    assert.ok($('watchSettingsPanel').contains($(id)))
    assert.equal($(id).hidden, false)
    $(id).click()
  }
  $('watchLocate').click()
  assert.deepEqual(changes, [true])
  $('watchClean').click()
  $('watchClean').click()
  assert.deepEqual(changes, [true, false, true])
  await watch.leave()
  assert.equal(watch.detectionRequested, false)
  await watch.enter(false)
  assert.equal(watch.detectionRequested, false)
  $('watchLocate').click()
  watch.reset(true)
  assert.deepEqual(changes, [true, false, true, false, true, false])
})

test('선수 근거를 보는 동안에만 동기화한 영상에 표시를 요청한다', t => {
  const { $, watch, feed } = playerFilm(t)
  feed(9, .4)
  watch.enter(false)
  assert.equal(watch.detectionRequested, false)
  $('watchWhy').click()
  assert.ok(watch.detectionRequested && !$('watchMarks').hidden)
  feed(9.1, .42, {}, {pictureReady:false})
  assert.ok($('watchMarks').hidden)
  $('watchProofClose').click()
  assert.equal(watch.detectionRequested, false)
  $('watchNow').click()
  assert.equal(watch.detectionRequested, false)
})

test('중계 원본에서 농구는 선수, 야구는 통합 인식, 공을 제공하는 종목만 공 찾기를 표시한다', async t => {
  for (const [sport, options, ball] of [
    ['basketball', {}, false], ['baseball', {}, false],
    ['tennis', {liveBall:true}, true], ['soccer', {ballLight:()=>null}, true]
  ]) {
    const changes = []
    const { $, watch, cue } = mounted(t, {sport, onDetectionChange: enabled => changes.push(enabled)})
    cue(1, '원본', {sport, wait:'선수 위치 확인 중'}, options)
    await watch.enter(false)
    assert.equal($('watchBallToggle').hidden, !ball, sport)
    assert.equal($('watchBallToggle').getAttribute('aria-pressed'), 'false')
    assert.equal($('watchLocate').hidden, false)
    assert.equal($('watchLocate').textContent, sport === 'baseball' ? '인식 표시' : '선수 표시')
    assert.deepEqual(changes, [])
    $('watchLocate').click()
    $('watchLocate').click()
    assert.deepEqual(changes, [true, false])
    if (ball) {
      $('watchBallToggle').click()
      assert.equal(watch.detectionRequested, true)
      cue(1.2, '전환', {sport})
      assert.ok($('watchBallToggle').hidden)
      assert.equal(watch.detectionRequested, false)
    }
  }
})

for (const sport of ['basketball', 'tennis']) {
  test(sport + ' · 코트를 잃으면 직전 해설과 지도를 지우고 보정 복귀 때 같은 시점으로 돌아온다', (t) => {
    const draws = []
    const { $, window, watch, cue } = mounted(t, {
      sport,
      miniature(canvas, mode) {
        draws.push(mode)
        return '코트'
      }
    })
    window.HTMLCanvasElement.prototype.getContext = () => null
    const board = { size: [28, 15], players: [{ id: 1, side: 'A', xy: [7, 5] }], ball: [7, 5] }
    cue(1, '공격 시작', { sport, board })
    watch.enter(false)
    assert.ok(!$('watchScene').hidden && !$('watchSpeech').hidden)
    const count = draws.length
    const screen = { screen: true, size: [16, 9], players: [], ball: [8, 4], time: 1.04 }
    cue(1.04, '', { sport, wait: '화면 위치 추적', board: screen }, { courtFrame: { status: 'unmapped' } })
    for (const id of ['Mini', 'Map', 'Scene', 'Speech', 'Brief']) assert.ok($('watch' + id).hidden, id)
    assert.equal($('watchPastLines').textContent, '')
    assert.equal($('watchMapCaption').textContent, '')
    $('watchLayoutStatus').click()
    assert.ok(!$('watchMap').hidden && $('watchScene').hidden)
    $('watchLayoutStatus').click()
    assert.ok($('watchMini').hidden && $('watchBrief').hidden)
    cue(1.2, '', { sport, wait: '선수와 공 탐색 중' })
    assert.equal(draws.length, count)
    cue(1.3, '다시 공격', { sport, board: { ...board, ball: null } })
    assert.ok(!$('watchMini').hidden && !$('watchScene').hidden)
    assert.equal(draws.at(-1), draws[0])
    cue(1.5, '영상 해설', { sport, scene: 'image/3', board: screen, priority: 3 })
    assert.ok($('watchMini').hidden && !$('watchSpeech').hidden)
    assert.match($('watchComment').textContent, /영상 해설/)
  })
}
