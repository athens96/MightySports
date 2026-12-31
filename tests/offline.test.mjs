import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { review } from '../tools/review.mjs'
import { compare } from '../tools/compare.mjs'
import { view, displayClock } from './offline-view.mjs'
import { bb, foot, moduleAt } from './fixtures.mjs'
import { voiceLines } from '../web/voice-track.mjs'

test('저장된 중계 자막은 음성 모델과 원본이 없는 오프라인 수집 재생에서도 시각을 따른다', async (t) => {
  const raw = JSON.parse(await readFile(resolve(foot, 'kick.json'), 'utf8'))
  const lines = voiceLines([
    { start: 2, end: 2.5, text: '프리킥' },
    { start: 2.8, end: 3.3, text: '슈팅입니다.' }
  ], 0, 7.2)
  raw.broadcastSpeech = { version: 1, language: 'ko', lines, audio: 'omitted-raw-speech-audio' }
  const folder = await mkdtemp(resolve(tmpdir(), 'sports-review-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const file = resolve(folder, 'game.json')
  await writeFile(file, JSON.stringify(raw))
  const html = await review({ files: [file] })
  assert.ok(!html.includes('omitted-raw-speech-audio'))
  const { w, get } = view(t, html)
  assert.match(get('#source').textContent, /중계 자막/)
  assert.equal(get('#voiceStart').hidden, true)
  assert.equal(get('#voiceCaption').hidden, true)
  assert.equal(get('video').getAttribute('src'), null)
  const bar = get('.simulation input')
  assert.equal(+bar.value, +bar.min)
  bar.value = '2.6'
  bar.dispatchEvent(new w.Event('input'))
  assert.equal(get('#voiceCaption b').textContent, '프리킥')
  get('#voiceJump').click()
  assert.equal(Number(bar.value), 3.3)
  assert.equal(get('#voiceCaption b').textContent, '프리킥 슈팅입니다.')
  get('#voiceHistory').click()
  assert.equal(get('#voiceLines').children.length, 1)
})

test('실제 무음 예제와 양 종목의 좌표를 캔버스에 함께 그린다', async () => {
  const { canvas, baseballStatus, soccerStatus } = await compare()
  assert.equal(canvas.width, 1376)
  assert.match(soccerStatus, /RTMO-s/)
  assert.match(baseballStatus, /공 경로 [1-9][0-9]*점/)
  const p = canvas.getContext('2d')
  for (const [x, y] of [
    [140, 265],
    [1038, 309],
    [450, 720],
    [1040, 852]
  ]) {
    const rgb = p.getImageData(x, y, 60, 60).data
    assert.ok(new Set(rgb).size > 50)
  }
})

test('좌표만 있는 기록은 화면 주기로 진행하고 탐색과 순서 재생은 연속 재생을 멈춘다', async (t) => {
  const { w, get } = view(t, await review({ files: [resolve(foot, 'kick.json')] }))
  const raf = displayClock(w)
  const bar = get('.simulation input'),
    flow = get('.continuous-play')
  function seek(n) {
    bar.value = String(n)
    bar.dispatchEvent(new w.Event('input'))
  }
  assert.equal(get('video').getAttribute('src'), null)
  seek(2.5)
  flow.click()
  assert.equal(flow.getAttribute('aria-pressed'), 'true')
  raf.frame(1000)
  raf.frame(1017)
  assert.ok(Math.abs(+bar.value - 2.517) < 1e-6)
  assert.doesNotMatch(get('.replay-feed').textContent, /슈팅 후보/)
  flow.click()
  assert.equal(raf.size(), 0)
  flow.click()
  raf.frame(2000)
  raf.frame(2016)
  assert.ok(Math.abs(+bar.value - 2.533) < 1e-6)
  seek(3.72)
  assert.equal(raf.size(), 0)
  assert.match(get('.replay-feed').textContent, /슈팅 후보/)
  flow.click()
  const steps = get('.replay-controls .main-action')
  steps.click()
  assert.equal(raf.size(), 0)
  assert.equal(flow.getAttribute('aria-pressed'), 'false')
  assert.equal(steps.textContent, '일시 정지')
  flow.click()
  assert.equal(steps.textContent, '순서대로 재생')
  seek(+bar.max - 0.01)
  flow.click()
  raf.frame(3000)
  raf.frame(3016)
  assert.equal(bar.value, bar.max)
  assert.equal(raf.size(), 0)
  flow.click()
  assert.equal(+bar.value, +bar.min)
  flow.click()
  assert.equal(raf.size(), 0)
})

test('영상을 연결하면 미디어 시각만 따라가고 종목 전환 때 이전 재생 루프를 해제한다', async (t) => {
  const { w, get } = view(t, await review({ examples: true }))
  const video = get('video'),
    flow = get('.continuous-play'),
    bar = get('.simulation input')
  const raf = displayClock(w)
  let paused = true
  Object.defineProperty(video, 'paused', { get: () => paused })
  video.play = async () => {
    paused = false
    video.dispatchEvent(new w.Event('play'))
  }
  video.pause = () => {
    paused = true
    video.dispatchEvent(new w.Event('pause'))
  }
  video.dispatchEvent(new w.Event('loadedmetadata'))
  flow.click()
  assert.equal(paused, false)
  video.currentTime = 3.03
  raf.frame(1000)
  raf.frame(1600)
  assert.equal(+bar.value, 3.03)
  video.currentTime = 3.034
  raf.frame(1617)
  assert.equal(+bar.value, 3.034)
  video.currentTime = 3.061
  flow.click()
  assert.equal(paused, true)
  assert.equal(+bar.value, 3.061)
  assert.equal(raf.size(), 0)
  await video.play()
  assert.equal(raf.size(), 1)
  video.currentTime = 3.09
  video.pause()
  assert.equal(+bar.value, 3.09)
  assert.equal(raf.size(), 0)
  await video.play()
  get('#picks button:nth-child(2)').click()
  assert.equal(paused, true)
  assert.equal(raf.size(), 0)
})

test('오프라인 검토본 · 영상→시간표와 시간표→영상, 다른 종목 이동과 원래 위치 복원', async (t) => {
  const html = await review({ examples: true })
  assert.equal((html.match(/type="text\/plain" id="sample/g) || []).length, 3)
  assert.ok(html.includes('beIN SPORTS Türkiye') && html.includes('巨人 坂本'))
  const { w, get } = view(t, html)
  const video = get('video')
  video.dispatchEvent(new w.Event('loadedmetadata'))
  assert.equal(video.currentTime, 2.9)
  assert.match(get('.phase-summary').textContent, /수비벽/)
  assert.doesNotMatch(get('.phase-summary').textContent, /슈팅/)
  assert.ok(get('.replay-feed').textContent.includes('접촉 후보'))
  assert.doesNotMatch(get('.replay-feed').textContent, /슈팅/)
  video.currentTime = 3.71
  video.dispatchEvent(new w.Event('seeked'))
  assert.match(get('.replay-feed').textContent, /슈팅/)
  get('.replay-feed .at-action').click()
  assert.equal(video.currentTime, 2.8)
  assert.doesNotMatch(get('.replay-feed').textContent, /슈팅/)
  const type = get('.scene-search select')
  type.value = 'shot'
  type.dispatchEvent(new w.Event('change'))
  get('.scene-search button:last-child').click()
  assert.equal(video.currentTime, 3.7)
  assert.match(get('.phase-summary').textContent, /슈팅 판독/)
  get('.phase-buttons button:nth-child(3)').click()
  assert.equal(video.currentTime, 3.1)
  assert.doesNotMatch(get('.phase-summary').textContent, /슈팅 판독/)
  get('.scene-search button:last-child').click()
  assert.equal(video.currentTime, 3.7)
  get('#picks button:nth-child(2)').click()
  assert.equal(video.getAttribute('src'), null)
  assert.match(get('#body').textContent, /가상의 팀명과 점수판/)
  assert.equal(get('.replay-heading b').textContent, '2 – 2')
  // The stub is still 7.2 s. Reject this mismatch to the 16 s game.
  get('video').dispatchEvent(new w.Event('loadedmetadata'))
  assert.match(get('.signal-error').textContent, /영상 길이/)
  assert.ok(get('.evidence-movie').hidden)
  get('.scene-search button:last-child').click()
  assert.equal(get('.replay-heading b').textContent, '2 – 4')
  get('#picks button:nth-child(3)').click()
  assert.match(get('#body').textContent, /에버턴/)
  get('#picks button:first-child').click()
  assert.equal(+get('.simulation input').value, 3.7)
  assert.equal(get('#outcome').open, false)
})

test('임의의 경기 기록은 영상을 넣지 않고 이름을 HTML로 실행하지 않는다', async (t) => {
  const raw = JSON.parse(await readFile(resolve(foot, 'kick.json'), 'utf8'))
  const unsafe = '</script><img src=x onerror=1>'
  raw.settings.home = unsafe
  const folder = await mkdtemp(resolve(tmpdir(), 'sports-review-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const filename = resolve(folder, 'game.json')
  await writeFile(filename, JSON.stringify(raw))
  const html = await review({ files: [filename] })
  assert.ok(!html.includes(unsafe))
  const { get } = view(t, html)
  assert.equal(get('[id^=sample-]'), null)
  assert.equal(get('img'), null)
  assert.ok(get('.replay-heading').textContent.includes(unsafe))
  assert.equal(get('video').getAttribute('src'), null)
})

test('검토 판독이 공개되는 시각 전에는 정정과 선수 번호를 노출하지 않는다', async (t) => {
  const raw = JSON.parse(await readFile(resolve(foot, 'kick.json'), 'utf8'))
  const patch = { ...raw.events[0], type: 'pass', known: 4.1, no: '11', note: '화면 확인', reviewed: true }
  raw.edits = { patches: [patch], players: {}, skip: [], hidden: [] }
  const folder = await mkdtemp(resolve(tmpdir(), 'sports-compare-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const path = resolve(folder, 'game.json')
  await writeFile(path, JSON.stringify(raw))
  const { get } = view(t, await review({ files: [path] }))
  const details = get('.decisions')
  assert.ok(!details.hidden)
  details.open = true
  assert.doesNotMatch(details.textContent, /#11/)
  get('.decisions .scene-search button:last-child').click()
  assert.equal(+get('.simulation input').value, 4.1)
  assert.match(details.textContent, /슈팅 → 패스 · #11/)
  assert.match(get('.replay-feed').textContent, /슈팅 후보/)
  get('.decision-times button:last-child').click()
  assert.equal(+get('.simulation input').value, 3.7)
  assert.doesNotMatch(details.textContent, /#11/)
  get('.decisions .scene-search button:last-child').click()
  get('.decision-times button:first-child').click()
  assert.equal(+get('.simulation input').value, 2.8)
  assert.doesNotMatch(get('.replay-feed').textContent, /슈팅 후보/)
})

test('보관함의 전체창은 같은 재생 시각을 쓰고 새 경기에서 떠난 경기의 해설을 정리한다', async t => {
  const { w, get } = view(t, await review({ examples: true }))
  const clock = get('.simulation input')
  const video = get('video')
  assert.ok(get('#watchEnter'), '기본 화면의 옆자리 해설')
  assert.match(get('#watchDeskPhase').textContent, /프리킥/)
  video.dispatchEvent(new w.Event('loadedmetadata'))
  get('#watchEnter').click()
  assert.equal(video, get('video'))
  assert.equal(get('#watchBroadcast').hidden, false)
  assert.ok(get('.evidence').classList.contains('sv-watching'))
  assert.equal(clock.value, '2.9')
  assert.equal(get('.watch-seek').value, clock.value)
  get('.watch-seek').value = '1.8'
  get('.watch-seek').dispatchEvent(new w.Event('input'))
  assert.equal(clock.value, '1.8')
  assert.equal(video.currentTime, 1.8)
  assert.doesNotMatch(get('#watchSpeech').textContent, /프리킥|슈팅 판독/)
  get('#picks button:nth-child(2)').click()
  assert.ok(!get('html').classList.contains('sv-in-watch'))
  assert.equal(get('#picks').closest('[inert]'), null)
  assert.equal(w.document.querySelectorAll('#watchEnter').length, 1)
  assert.doesNotMatch(get('#watchDesk').textContent, /프리킥/)
  get('#watchEnter').click()
  assert.equal(get('#watchScore').textContent, '2 : 2')
  get('#watchLeave').click()
  assert.equal(get('#watchDesk').hidden, false)
  assert.equal(get('.simulation input').value, '4.2')
})

test('원본이 없는 보관 기록에서도 같은 경기장에서 원투패스와 장면 시작을 복기한다', async t => {
  const { w, get } = view(t, await review({ files: [resolve(foot, 'demo.json')] }))
  const bar = get('.simulation input')
  bar.value = '19.8'
  bar.dispatchEvent(new w.Event('input'))
  assert.ok(get('.evidence-movie').hidden)
  assert.match(get('#watchDeskPhase')?.textContent ?? '', /원투패스/)
  get('#watchEnter').click()
  assert.ok(!get('#watchSpeech').hidden)
  assert.equal(get('#watchPhase').textContent, get('#watchDeskPhase').textContent)
  get('#watchAgain').click()
  assert.ok(+bar.value < 19.8)
  assert.ok(get('#watchBroadcast').textContent.indexOf('원투패스') === -1)
  get('#watchLeave').click()
  assert.ok(!get('html').classList.contains('sv-in-watch'))
})

test('관전 체험판은 서버 없이 모든 종목에서 같은 해설과 복기를 열며 종목을 바꿔도 이전 키 입력이 남지 않는다',async t=>{
  const {watchTour}=await import('../tools/watch-tour.mjs')
  const content=await watchTour()
  assert.ok(content.includes('CC BY 3.0'))
  assert.equal((content.match(/data:video\/mp4;base64,/g)||[]).length,3)
  const {w,get}=view(t,content)
  w.scrollTo=()=>{}
  displayClock(w)
  const open=async(name,phase)=>{
    get('[data-tour="'+name+'"]').click()
    await new Promise(r=>w.setTimeout(r,5))
    assert.equal(get('#tourNotice').textContent,'')
    assert.equal(w.document.querySelectorAll('#watchDesk').length,1)
    assert.match(get('#watchDeskPhase').textContent,phase)
    get('#tourWatch').click()
    assert.ok(get('html').classList.contains('sv-in-watch'))
    assert.match(get('#watchPhase').textContent,phase)
    get('#watchWhy').click()
    assert.ok(!get('#watchFacts').hidden)
    assert.ok(!get('#watchMotion').hidden)
    assert.equal(get('#watchMini').hidden, false)
    const time = get('#watchClock').textContent
    const text = get('#watchComment').textContent
    for (const mode of ['tilt', 'follow', 'real', 'flat']) {
      get('[data-watch-view="' + mode + '"]').click()
      assert.equal(get('#watchMini').dataset.camera, mode)
      if (['demo', 'practice', 'basketball', 'tennis', 'doubles'].includes(name)) {
        assert.equal(get('#watchMini').dataset.rendering, mode, name + ' / ' + mode)
        assert.equal(get('#watchMap').hidden, false)
      }
      assert.equal(get('#watchClock').textContent, time)
      assert.equal(get('#watchComment').textContent, text)
      assert.equal(get('#watchFacts').hidden, false)
    }
    get('#watchLeave').click()
    assert.ok(!get('#watchDesk').hidden)
    assert.ok(!get('html').classList.contains('sv-in-watch'))
    w.dispatchEvent(new w.Event('resize'))
  }
  await open('demo',/원투패스/)
  await open('basketball',/킥아웃/)
  assert.ok(get('#screen').hidden)
  await open('practice',/출발/)
  assert.match(get('#watchDeskTags').textContent,/가상/)
  await open('tennis',/다운더라인/)
  await open('doubles',/포치/)
  for(const [id,pitch] of [['nextpitch',/포심/],['streak',/커터/]]) {
    await open(id,/카운트 싸움/)
    assert.equal(get('#watchDeskLock').hidden,false)
    get('#watchDeskFollow').click()
    const row=get('#watchDeskChoice')
    assert.match(row.textContent,pitch)
    assert.equal(row.querySelectorAll('button').length,2)
    assert.doesNotMatch(get('#tourHint').textContent,/슬라이더|커터로|결과|실제 패스/)
  }
  await open('battle',/풀카운트/)
  assert.equal(get('#watchDeskFlow').querySelectorAll('.sv-pitch-list button').length,5)
  assert.match(get('#watchDeskFlow').textContent,/커터 4구 연속/)
  await open('tempo',/풀카운트/)
  assert.equal(get('#watchDeskFlow').querySelectorAll('.sv-pitch-list button').length,2)
  assert.match(get('#watchDeskFlow').textContent,/완급 변화.*21km.*150.*129/)
  await open('kick',/프리킥/)
  assert.match(get('#watchDeskFacts').textContent,/수비벽/)
  assert.match(get('#tourAbout').textContent,/SkillCorner/)
  assert.match(get('#tourAbout').textContent,/TrackNet/)
  await open('closeout',/페인트존/)
  assert.equal(get('#tourType').textContent,'경기 좌표')
  assert.match(get('#sourceTag').textContent,/경기 좌표/)
  await open('fastbreak',/속공/)
  await open('roll',/픽앤롤/)
  await open('carrypass',/백코트 전개/)
  assert.match(get('#watchDeskLines').textContent,/9\.7m/)
  await open('openman',/하프코트 공격/)
  assert.match(get('#watchDeskLines').textContent,/5\.1m/)
  await open('cross',/다운더라인/)
  assert.equal(get('#tourType').textContent,'영상 분석')
  assert.match(get('#watchDeskLines').textContent,/3\.6m/)
  await open('again',/다운더라인/)
  assert.match(get('#watchDeskLines').textContent,/5\.2m/)
  await open('demo',/원투패스/)
  assert.equal(get('#tourPicks').querySelectorAll('button').length,18)
  const event=new w.KeyboardEvent('keydown',{key:'ArrowRight',cancelable:true,bubbles:true})
  w.document.body.dispatchEvent(event)
  assert.equal(event.defaultPrevented,false)
})

test('발췌 영상에서는 중계 원래 시각으로 탐색하고 원본 연결 시에는 앞부분을 빼지 않는다', async t=>{
  const {watchTour} = await import('../tools/watch-tour.mjs')
  const html = await watchTour()
  const cropped = html.replace(/(<script type="application\/json" id="tourGames">)([\s\S]+?)(<\/script>)/,
    (_,before,raw,after)=>{
      const [demo] = JSON.parse(raw)
      Object.assign(demo.data,{start:18,end:25.2,excerpt:true})
      return before+JSON.stringify([demo])+after
    })
  const {w,get}=view(t,cropped)
  const video=get('video'),bar=get('.simulation input')
  const tick=type=>video.dispatchEvent(new w.Event(type))
  tick('loadedmetadata')
  assert.equal(get('.signal-error').textContent,'')
  assert.ok(Math.abs(video.currentTime-1.8)<.00001)
  assert.equal(+bar.value,19.8)
  assert.match(get('#watchDeskPhase').textContent,/원투패스/)
  video.currentTime=5.27
  tick('seeked')
  assert.equal(+bar.value,23.27)
  bar.value='20'
  bar.dispatchEvent(new w.Event('input'))
  assert.equal(video.currentTime,2)
  video.currentTime=7.2
  tick('ended')
  assert.equal(+bar.value,25.2)
  // The same recording in full has a different media origin.
  const input=get('.evidence-actions input[type=file]')
  w.URL.createObjectURL=()=>'blob:test'
  w.URL.revokeObjectURL=()=>{}
  Object.defineProperty(input,'files',{value:[{}]})
  input.dispatchEvent(new w.Event('change'))
  Object.defineProperty(video,'duration',{value:70.3})
  tick('loadedmetadata')
  assert.equal(get('.signal-error').textContent,'')
  assert.equal(video.currentTime,25.2)
  video.currentTime=20.4
  tick('seeked')
  assert.equal(+bar.value,20.4)
})

test('방송 발췌는 앞의 점수와 누적을 이어가고 범위 밖의 장면·미래 정정·검토 정보는 배포하지 않는다',async ()=>{
  const {soccerWindow}=await import('../tools/watch-tour.mjs')
  const source={
    start:0, end:92, labels:['장면'], reviews:[{note:'메모'}], order:'홈 – 원정',
    frames:[
      {time:1,stats:[2],score:[1,0],items:['과거']},
      {time:5,stats:[3],score:[1,0]},
      {time:10,stats:[4],score:[1,1]},
      {time:12,stats:[5],score:[2,1]}],
    visual:{
      info:{duration:92},settings:{start:0,end:92}, projection:{method:'tripod'},
      frames:[1,5,6,7,8,9,10].map(t=>({t})),
      events:[{t:1,type:'pass'},{t:2,type:'score',score:[1,0],known:4},
        {t:8,type:'pass',known:8.4},{t:9.8,type:'goal',known:10.2,score:[2,0]}]
    }
  }
  const data=soccerWindow(source,5,10,true)
  assert.deepEqual(data.before,{stats:[2],score:[1,0]})
  assert.equal(data.excerpt,true)
  assert.deepEqual(data.frames.map(q=>q.time),[5])
  assert.deepEqual(data.visual.events.map(q=>q.t),[2,8])
  assert.deepEqual(data.visual.frames.map(q=>q.t),[5,6,7,8,9])
  assert.equal(data.visual.info.duration,92)
  assert.equal(data.visual.settings.end,10)
  assert.deepEqual(data.reviews,[])
  assert.equal(source.visual.settings.start,0)
  assert.throws(()=>soccerWindow(source,40,51,true))
})

test('MS-58 1루 경합은 만루 승부의 기록을 재사용하고 네 시점에서 같은 시각으로 재시작한다',async t=>{
  const {watchTour}=await import('../tools/watch-tour.mjs')
  const html=await watchTour()
  const games=JSON.parse(html.match(/id="tourGames">(.*?)<\/script>/)[1])
  const scene=games.find(g=>g.id==='firstbase')
  assert.equal(scene.record,'battle')
  assert.equal(scene.at,6004.85)
  assert.deepEqual(games.filter(g=>g.item?.id==='13125').map(g=>g.id),['battle'])
  for (const key of ['item','data','clip']) assert.ok(!(key in scene))
  const {diamondWatch}=await moduleAt(bb,'diamond-watch.mjs')
  const {board,events,spans}=games.find(g=>g.id===scene.record).data.visual
  const frame=diamondWatch({...board,actions:events,spans}).frame(scene.at,false)
  assert.equal(frame.people.length,3)
  assert.ok(frame.people.some(p=>p.squad==='attack'))
  assert.ok(frame.people.some(p=>p.squad==='defense'))
  assert.ok(frame.ball.length && frame.ball.every(p=>p.ms<=scene.at*1000))
  const {w,get}=view(t,html)
  w.scrollTo=()=>{}
  w.matchMedia=query=>({matches:query.includes('reduce')})
  const clock=displayClock(w,2)
  w.location.hash='#firstbase'
  await new Promise(resolve=>w.addEventListener('hashchange',resolve,{once:true}))
  assert.equal(get('#tourPicks [aria-pressed=true]').textContent,'1루 경합')
  assert.equal(get('#tourType').textContent,'실제 좌표')
  for (const mode of ['flat','tilt','follow','real']) {
    get('#tourWatch').click()
    const seek=get('.watch-seek')
    const comment=get('#watchComment').textContent
    get('[data-watch-view="'+mode+'"]').click()
    assert.equal(get('#watchMini').dataset.rendering,mode)
    assert.equal(get('#watchMap').hidden,false)
    assert.equal(+seek.value,scene.at)
    assert.equal(get('#watchComment').textContent,comment)
    get('#watchWhy').click()
    assert.match(get('#watchFacts').textContent,/6회초 · 1볼 2스트라이크/)
    get('#watchWhy').click()
    const play=get('.continuous-play')
    play.click()
    clock.frame(1000)
    clock.frame(1100)
    play.click()
    assert.equal(play.getAttribute('aria-pressed'),'false')
    assert.ok(Math.abs(+seek.value-scene.at-0.1)<1e-6)
    get('#tourAgain').click()
    assert.equal(+get('.watch-seek').value,scene.at)
    assert.equal(get('#watchDeskPhase').textContent,'투구와 스윙')
  }
})

test('관전 예시는 종목별로 마지막 장면을 기억하고 장면 주소를 열면 해당 재생기만 보인다',async t=>{
  const {watchTour}=await import('../tools/watch-tour.mjs')
  const html=await watchTour()
  const {w,get}=view(t,html)
  const wait=()=>new Promise(resolve=>w.setTimeout(resolve,15))
  w.scrollTo=()=>{}
  displayClock(w)
  const sports=[...w.document.querySelectorAll('#tourSports button')]
  const visible=()=>[...w.document.querySelectorAll('#tourPicks [data-tour]')].filter(el=>!el.hidden).map(el=>el.dataset.tour)
  const pick=id=>get('[data-tour="'+id+'"]')
  const active=()=>get('#tourPicks [aria-pressed=true]').dataset.tour
  const choose=sport=>get('#tourSports [data-sport="'+sport+'"]').click()
  assert.equal(sports.length,4)
  assert.deepEqual(visible(),['demo','kick'])
  pick('kick').click()
  assert.equal(w.location.hash,'#kick')
  assert.match(get('#tourPicks').getAttribute('aria-label'),/축구/)
  const scene=get('#watchDesk')
  pick('kick').click()
  assert.equal(get('#watchDesk'),scene)
  get('#tourAgain').click()
  assert.notEqual(get('#watchDesk'),scene)
  choose('tennis')
  await wait()
  assert.deepEqual(visible(),['tennis','doubles','cross','again'])
  pick('doubles').click()
  await wait()
  assert.equal(w.location.hash,'#doubles')
  choose('soccer')
  assert.equal(active(),'kick')
  choose('tennis')
  await wait()
  assert.equal(active(),'doubles')
  assert.equal(get('#tourSports [aria-pressed=true]').dataset.sport,'tennis')
  w.location.hash='#battle'
  await wait()
  assert.equal(active(),'battle')
  assert.deepEqual(visible(),['practice','firstbase','nextpitch','streak','battle','tempo'])
  assert.match(get('#watchDeskPhase').textContent,/풀카운트/)
  assert.equal(w.document.querySelectorAll('#watchDesk').length,1)
  assert.equal(get('#tourNotice').textContent,'')
  w.location.hash='#not-a-game'
  await wait()
  assert.equal(active(),'demo')
  assert.equal(get('#tourNotice').textContent,'')
})

test('좌표 복기에서 예상마다 멈춤은 다음 공 확인 전 한 번 멈추고 건너뛰어도 이어서 재생한다',async t=>{
  const {watchTour}=await import('../tools/watch-tour.mjs')
  const {w,get}=view(t,await watchTour())
  w.scrollTo=()=>{}
  const clock=displayClock(w,2)
  get('[data-tour="nextpitch"]').click()
  const bar=get('.simulation input')
  bar.value='479'
  bar.dispatchEvent(new w.Event('input'))
  const menu=get('#watchDeskLevel')
  menu.value='freeze'
  menu.dispatchEvent(new w.Event('change'))
  assert.equal(menu.value,'freeze')
  const play=get('.continuous-play')
  play.click()
  let n=0
  while(n<120 && play.getAttribute('aria-pressed')==='true'){
    clock.frame(1000+n++*100)
    await Promise.resolve()
  }
  assert.equal(play.getAttribute('aria-pressed'),'false')
  assert.ok(+bar.value>=484.25 && +bar.value<495,bar.value)
  assert.equal(clock.size(),0)
  assert.match(get('#watchDeskChoice').textContent,/포심/)
  assert.doesNotMatch(get('#watchDeskChoice').textContent,/슬라이더/)
  const held=+bar.value
  play.click()
  for(let i=0;i<=12;i++){
    clock.frame(35000+i*100)
    await Promise.resolve()
  }
  assert.equal(play.getAttribute('aria-pressed'),'true')
  assert.ok(+bar.value>held+1)
  get('[data-tour="openman"]').click()
  await new Promise(done=>w.setTimeout(done,10))
  assert.equal(get('#watchDeskLevel').value,'all')
  assert.ok(get('#watchDeskLevel option[value="freeze"]'))
})
