// Optional local release check. Provide the three source files, never an arbitrary executable HTML file.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { foot } from '../tools/sources.mjs'
import { watchTour } from '../tools/watch-tour.mjs'
import { view, displayClock } from './offline-view.mjs'

const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')

function checkClips(html,screen) {
  const durations = { kick: 7.2, practice: 16, demo: 70.32, belmont: 22, keeper: 22, width: 26, inside: 20, contest: 15, compare: 36 }
  if(screen)Object.assign(durations,{spacing:14,angle:14,squeeze:14})
  const expected = new Set(Object.keys(durations))
  const clips = html.matchAll(/id="sample-([a-z]+)">data:video\/mp4;base64,([^<]+)<\/script>/g)
  for (const [, name, encoded] of clips) {
    assert.ok(expected.delete(name), name)
    const { streams } = JSON.parse(
      execFileSync('ffprobe', ['-v', 'error', '-of', 'json', '-count_frames', '-show_streams', 'pipe:0'], {
        input: Buffer.from(encoded, 'base64')
      })
    )
    assert.deepEqual(
      streams.map((s) => s.codec_type),
      ['video']
    )
    assert.equal(streams[0].codec_name, 'h264')
    assert.ok(+streams[0].nb_frames > 0)
    assert.equal(streams[0].nb_read_frames, streams[0].nb_frames)
    assert.equal(+streams[0].duration, durations[name])
  }
  assert.equal(expected.size, 0)
}

function mapPixels(w) {
  const stub = w.HTMLCanvasElement.prototype.getContext
  const backing = new WeakMap()
  w.HTMLCanvasElement.prototype.getContext = function (type) {
    if (this.width !== 456 || this.height !== 296) return stub.call(this, type)
    if (!backing.has(this)) backing.set(this, createCanvas(this.width, this.height))
    return backing.get(this).getContext(type)
  }
  return (node) => createHash('sha256').update(backing.get(node).toBuffer('image/png')).digest('hex')
}

function excerptPlayer(w, video, duration=22,offset=9.8) {
  let paused = true
  const emit = (type) => video.dispatchEvent(new w.Event(type))
  Object.defineProperties(video, { duration: { value: duration }, paused: { get: () => paused } })
  video.play = async () => {
    paused = false
    emit('play')
  }
  video.pause = () => {
    paused = true
    emit('pause')
  }
  emit('loadedmetadata')
  emit('seeked')
  assert.ok(Math.abs(video.currentTime - offset) < 0.0001)
}

test('실경기 장면에서 문답과 골 직전 복기를 재생하고 두 모드의 전술판 확대와 위치를 대조한다', async (t) => {
  const { WATCH_METRICA: metrica, WATCH_BELMONT: belmont, WATCH_VIDEO: video, WATCH_SCREEN: screen } = process.env
  assert.ok(metrica && belmont && video, 'WATCH_METRICA, WATCH_BELMONT, WATCH_VIDEO 원본 경로를 지정하세요.')
  const html = await watchTour({ metrica, belmont, video, screen })
  checkClips(html,screen)
  const { w, get } = view(t, html)
  const pixels = mapPixels(w),
    timer = displayClock(w, 2)
  let now = 0
  w.scrollTo = () => {}
  Object.defineProperty(w.document, 'hidden', {value: false})
  w.performance.now = () => now
  const el = (id) => get('#watch' + id)
  const cases = [
    ['belmont', 3499.8, /짧게.*멀리/, /길게.*수비/, /24\.\dm/],
    ['flank', 144.2, /수비.*몇 명/, /수비.*1명.*안으로/, /12\.6m/],
    ['triangle', 560.12, /수비.*두 번/, /첫 패스/, /12\.5m/],
    ['choice',596.12,/중앙 동료/,/다른 쪽.*15\.1m/,/15\.1m/],
    ['carry', 3160.8, /수비.*두 번/, /움직이더니.*한 번/, /7\.0m/]
  ]
  if(screen)cases.push(['spacing',5170.5,/화면.*간격|화면.*틈/,/틈이 잠시 더 남아/,/연속 관측/])
  for (const [id, start, question, answer, stat] of cases) {
    const spacing=id==='spacing', offset=spacing?5.5:9.8
    get('[data-tour=' + id + ']').click()
    const media = ['flank','triangle','carry','choice'].includes(id) ? null : get('video')
    if (media) {
      excerptPlayer(w, media,spacing?14:22,offset)
      const picture={left:22,top:41,width:854,height:480}
      media.getBoundingClientRect=()=>picture
      el('Broadcast').getBoundingClientRect=()=>picture
      Object.defineProperties(media,{
        readyState:{value:3,configurable:true},videoWidth:{value:854},videoHeight:{value:480}
      })
    }
    assert.equal(get('#tourNotice').textContent, '')
    get('#tourWatch').click()
    const bar = get('.simulation input')
    assert.equal(+bar.value, start)
    assert.match(el('Comment').textContent, question)
    assert.equal(el('Speech').hidden, false)
    assert.equal(el('BallToggle').hidden,!media)
    if(id==='choice') {
      assert.match(el('Choice').textContent,/T3/)
      el('Choice').querySelectorAll('button')[1].click()
      assert.match(el('Choice').textContent,/내 예상.*다른 동료/)
    }
    if(spacing || id==='belmont') {
      const button=el('Choice').querySelectorAll('button')[1]
      assert.equal(button.textContent,spacing?'틈 유지':'길게')
      button.click()
      assert.doesNotMatch(el('Choice').textContent,/실제/)
    }
    if(spacing){
      assert.ok(el('Feet').hidden)
      el('Locate').click()
      assert.equal(el('Feet').querySelectorAll('ellipse').length,2)
      assert.ok(el('Feet').querySelector('line'))
      assert.match(el('MapCaption').textContent,/해설 시점/)
    }else if(media){
      el('BallToggle').click()
      assert.equal(el('Ball').hidden,false)
      assert.ok(Math.abs(parseInt(el('Ball').style.left)-428)<=1)
      assert.ok(Math.abs(parseInt(el('Ball').style.top)-330)<=1)
      assert.ok(el('Feet').hidden)
      el('Locate').click()
      const markers=el('Feet').querySelectorAll('ellipse')
      assert.equal(markers.length,2)
      assert.equal(el('Marks').children.length,2)
      assert.ok(el('Feet').querySelector('line'))
      for(const [i,[x,y]] of [[467,333],[522,323]].entries()){
        assert.ok(Math.abs(+markers[i].getAttribute('cx')-x)<=1)
        assert.ok(Math.abs(+markers[i].getAttribute('cy')-y)<=1)
      }
    }
    get('.continuous-play').click()
    let origin = now + 1000
    let seen = false
    for (let i = 0; i <= 130; i++) {
      if (media) media.currentTime = offset + i / 30
      now = origin + i * (1000 / 30)
      timer.frame(now)
      if (i === 31) {
        get('.continuous-play').click()
        assert.equal(timer.size(), 0)
        assert.match(el('Comment').textContent, question)
        origin += 15000
        now += 15000
        get('.continuous-play').click()
      }
      const text = el('Speech').hidden ? '' : el('Comment').textContent
      if (!seen && answer.test(text)) {
        if(id==='choice')assert.match(el('Choice').textContent,/예상대로.*다른 동료.*실제.*T1/)
        if(id==='belmont'||spacing)assert.match(el('Choice').textContent,spacing?/예상대로.*실제.*틈 유지/:/예상대로.*실제.*길게/)
        assert.ok(+bar.value >= start + 3.5)
        seen = true
      }
    }
    assert.ok(seen)
    if(media){
      assert.equal(el('Feet').querySelector('line'),null)
      el('Locate').click()
      assert.ok(el('Feet').hidden)
    }
    el('Why').click()
    assert.match(el('Prompt').textContent, question)
    const latest = +bar.value
    el('History').click()
    const notes = el('Notes')
    if (!notes.open) notes.querySelector('summary').click()
    const records = [...notes.querySelectorAll('[data-note]')]
    assert.ok(records.some(row=>question.test(row.textContent)))
    const response = records.find(row=>answer.test(row.textContent))
    assert.ok(response)
    response.click()
    assert.equal(+bar.value, latest)
    assert.match(el('Prompt').textContent, question)
    assert.equal(el('Facts').hidden, false)
    el('Leave').click()
    assert.match(el('DeskCall').textContent, question)
    assert.match(el('DeskFacts').textContent, stat)
    assert.equal(el('DeskPair').hidden, false)
    // The two triangle candidates and the actual receiver span both sides of the field.
    assert.equal(el('DeskZoom').hidden, spacing || id==='triangle')
    const pair = [...el('DeskPair').querySelectorAll('canvas')].map(pixels)
    assert.equal(pair.length, 2)
    assert.notEqual(pair[0], pair[1])
    el('Enter').click()
    assert.equal(el('Pair').hidden, false)
    el('Before').click()
    assert.equal(pixels(el('Still')), pair[0])
    assert.equal(el('Motion').hidden, true)
    el('After').click()
    assert.equal(pixels(el('Still')), pair[1])
    const overlay=['triangle','carry','choice'].includes(id)
    assert.equal(el('Overlay').hidden,!overlay)
    if(overlay) {
      el('Overlay').click()
      assert.equal(el('Overlay').getAttribute('aria-pressed'),'true')
      assert.match(el('StillLabel').textContent,/점선.*제안.*노란 실선.*실제/)
      if(id==='carry')assert.match(el('StillLabel').textContent,/초록/)
      if(id==='choice')assert.match(el('StillLabel').textContent,/제안 T4 → T3.*실제 T4 → T1/)
      const both=pixels(el('Still'))
      assert.ok(!pair.includes(both))
      assert.ok(el('Motion').hidden)
      el('Leave').click()
      assert.equal(el('DeskOverlay').getAttribute('aria-pressed'),'true')
      assert.equal(el('DeskPair').querySelectorAll('canvas').length,1)
      assert.equal(pixels(el('DeskPair').querySelector('canvas')),both)
      el('DeskOverlay').click()
      assert.deepEqual([...el('DeskPair').querySelectorAll('canvas')].map(pixels),pair)
      el('DeskOverlay').click()
      el('Enter').click()
      assert.equal(pixels(el('Still')),both)
      el('After').click()
      assert.equal(pixels(el('Still')),pair[1])
    }
    el('Leave').click()
  }
  for(const [id,length,offset] of [['contest',15,6.2],['compare',36,7.9]]){
    get('[data-tour="'+id+'"]').click()
    const player=get('video')
    excerptPlayer(w,player,length,offset)
    get('#tourWatch').click()
    if(id==='compare'){
      assert.equal(el('Repeat').hidden,true)
      el('Choice').querySelector('button').click()
      get('.continuous-play').click()
      const origin=now+1500
      let checked=false
      for(let i=0;i<=636;i++){
        player.currentTime=offset+i/30
        now=origin+i*1000/30
        timer.frame(now)
        if(!checked && !el('PickReview').hidden){
          checked=true
          const time=player.currentTime
          el('PickReview').click()
          assert.match(el('ProofLabel').textContent,/나중에 확인한 패스/)
          assert.match(el('ProofContent').textContent,/중간 점유 미확인.*16\.3m/)
          assert.ok(el('Pair').hidden)
          el('ProofClose').click()
          assert.equal(player.currentTime,time)
        }
      }
      assert.ok(checked)
      assert.equal(el('Repeat').hidden,false)
      assert.match(el('Repeat').textContent,/압박.*2회 비교/)
      el('Repeat').click()
      assert.match(el('Before').textContent,/지난번.*10:58/)
      assert.match(el('After').textContent,/이번.*11:19/)
      assert.match(el('ProofContent').textContent,/5분 안에.*2번/)
      assert.ok(el('Motion').hidden && el('Overlay').hidden)
    }else{
      assert.match(el('Phase').textContent,/발밑 경합/)
      el('Why').click()
      assert.match(el('Before').textContent,/직전/)
      assert.match(el('After').textContent,/경합/)
      assert.match(el('ProofContent').textContent,/2\.5m.*1\.7m/)
      assert.equal(el('Zoom').hidden,false)
    }
    const after=pixels(el('Still'))
    el('Before').click()
    const before=pixels(el('Still'))
    assert.notEqual(before,after)
    el('After').click()
    el('Leave').click()
    assert.deepEqual([...el('DeskPair').querySelectorAll('canvas')].map(pixels),[before,after])
    if(id==='compare')get('.continuous-play').click()
  }
  if(screen){
    get('[data-tour="squeeze"]').click()
    const squeeze=get('video')
    excerptPlayer(w,squeeze,14,5.7)
    const size={left:22,top:41,width:854,height:480}
    squeeze.getBoundingClientRect=()=>size
    el('Broadcast').getBoundingClientRect=()=>size
    Object.defineProperties(squeeze,{
      readyState:{value:3,configurable:true},videoWidth:{value:854},videoHeight:{value:480}
    })
    assert.match(el('DeskDuel').textContent,/짧게 내주기.*압박 분담/)
    get('#tourWatch').click()
    assert.match(el('Comment').textContent,/양옆.*왼쪽.*동료/)
    assert.equal(el('Tone').textContent,'주의할 점')
    if(el('Locate').getAttribute('aria-pressed')!=='true')el('Locate').click()
    assert.equal(el('Feet').querySelectorAll('ellipse').length,3)
    assert.equal(el('Marks').textContent,'공 근처')
    el('Team').value='A'
    el('Team').dispatchEvent(new w.Event('change'))
    assert.match(el('Comment').textContent,/공 양옆.*왼쪽.*먼저/)
    el('Leave').click()
    assert.match(el('DeskLines').textContent,/뒤에 남을.*길목/)
    get('[data-tour="angle"]').click()
    const media=get('video')
    excerptPlayer(w,media,14,6.5)
    const picture={left:22,top:41,width:854,height:480}
    media.getBoundingClientRect=()=>picture
    el('Broadcast').getBoundingClientRect=()=>picture
    Object.defineProperties(media,{
      readyState:{value:3,configurable:true},videoWidth:{value:854},videoHeight:{value:480}
    })
    get('#tourWatch').click()
    assert.match(el('Comment').textContent,/위쪽.*삼각형/)
    el('Locate').click()
    assert.equal(el('Feet').querySelectorAll('ellipse').length,3)
    assert.equal(el('Feet').querySelectorAll('line').length,2)
    assert.equal(el('Marks').textContent,'위쪽 꼭짓점')
    get('.continuous-play').click()
    const origin=now+1000
    for(let i=0;i<=60;i++){
      media.currentTime=6.5+i/30
      now=origin+i*(1000/30)
      timer.frame(now)
    }
    assert.equal(el('Feet').querySelectorAll('ellipse').length,3)
    el('Why').click()
    assert.match(el('ProofContent').textContent,/원근/)
    assert.match(el('ProofContent').textContent,/상대 팀 T/)
    el('Leave').click()
  }
  get('[data-tour="inside"]').click()
  {
    const video=get('video')
    excerptPlayer(w,video,20,9.8)
    get('#tourWatch').click()
    assert.match(el('Comment').textContent,/안쪽.*동료/)
    el('Choice').querySelector('button').click()
    get('.continuous-play').click()
    const origin=now+1000
    let answer=false,asked=false
    for(let i=0;i<=126;i++){
      video.currentTime=9.8+i/30
      now=origin+i*(1000/30)
      timer.frame(now)
      if(!el('Past').hidden && el('Comment').textContent.includes('동료'))asked=true
      if(el('Comment').textContent.includes('잠시 뒤')){
        answer=true
        assert.ok(i/30>=3.5)
        assert.match(el('Comment').textContent,/공.*안쪽/)
        assert.doesNotMatch(el('Comment').textContent,/받았|전달|연결|성공/)
        assert.equal(el('Tone').textContent,'공 위치')
        assert.match(el('Choice').textContent,/보류.*공만.*미확인/)
        assert.doesNotMatch(el('Choice').textContent,/실제|다른 선택/)
        break
      }
    }
    assert.ok(asked && answer)
    el('History').click()
    const notes=el('Notes')
    if(!notes.open)notes.querySelector('summary').click()
    assert.ok(!el('NotesPairs').hidden)
    el('NotesPairs').click()
    const rows=notes.querySelectorAll('button[data-note]')
    assert.equal(rows.length,1)
    assert.match(rows[0].textContent,/제안 뒤 공 위치.*동료.*공은 더 안쪽/)
    rows[0].click()
    assert.match(el('Prompt').textContent,/안쪽.*동료/)
    assert.match(el('ProofContent').textContent,/패스 성공 여부/)
    assert.equal(el('Pair').hidden,false)
    assert.equal(el('Overlay').hidden,true)
    el('Leave').click()
    assert.match(el('DeskCall').textContent,/안쪽.*동료/)
    assert.equal(el('DeskPair').querySelectorAll('canvas').length,2)
  }
  get('[data-tour="repeat"]').click()
  assert.equal(w.location.hash,'#repeat')
  assert.match(el('DeskFlow').textContent,/왼쪽 집중.*5\.2m.*8\.4m.*6\.3m.*2\.0m/)
  get('#tourWatch').click()
  assert.match(el('Pulse').textContent,/왼쪽 집중 4\/5.*이번엔 수비 2\.0m/)
  assert.match(el('Comment').textContent,/왼쪽.*반대편/)
  el('Why').click()
  assert.match(el('ProofContent').textContent,/4m 이상 3회.*2\.5m 이내 1회/)
  el('ProofClose').click()
  get('.continuous-play').click()
  const startTime=now+500
  for(let i=0;i<=90;i++){
    now=startTime+i*100
    timer.frame(now)
  }
  assert.match(el('Comment').textContent,/반대편 오른쪽.*6\.5m.*왼쪽/)
  el('Why').click()
  assert.match(el('ProofContent').textContent,/왼쪽 2\.0m → 오른쪽 6\.5m/)
  el('ProofClose').click()
  el('Leave').click()
  for (const [id,start,duration,at,headline,board,rewind] of [
    ['keeper',974,22,988.7,/선제골.*골키퍼/,982,980],
    ['width',4904,26,4922.3,/동점골.*반대편/,4911.3,4909.3]
  ]) {
    get('[data-tour='+id+']').click()
    const media=get('video')
    excerptPlayer(w,media,duration,at-start)
    get('#tourWatch').click()
    const bar=get('.simulation input')
    assert.equal(+bar.value,at)
    assert.match(el('Comment').textContent,headline)
    // The score banner describes an earlier play. Never use its historic
    // diagram as live coordinates. The mini camera is at the current frame.
    assert.equal(el('Map').hidden, false)
    assert.equal(el('Canvas').hidden, true)
    assert.equal(el('Scene').hidden, false)
    const clock = Math.floor(at / 60) + ':' + String(Math.floor(at % 60)).padStart(2,'0')
    assert.equal(el('MapCaption').textContent, '현재 영상 · ' + clock)
    el('Why').click()
    assert.equal(el('Mini').hidden, false)
    assert.match(el('ProofAgain').textContent,/골 직전/)
    assert.equal(el('Zoom').hidden,false)
    const zoom=pixels(el('Still'))
    el('Zoom').click()
    assert.notEqual(zoom,pixels(el('Still')))
    el('Zoom').click()
    assert.equal(zoom,pixels(el('Still')))
    assert.equal(el('Motion').hidden,false)
    assert.ok(el('StillLabel').textContent.includes('득점 자막 전'))
    el('Leave').click()
    const target=id==='keeper'?el('DeskPair').querySelectorAll('canvas')[1]:el('DeskActors').querySelector('canvas')
    assert.equal(target.hidden,false)
    assert.equal(pixels(target),zoom)
    el('Enter').click()
    el('ProofAgain').click()
    assert.equal(+bar.value,rewind)
    assert.ok(+bar.value<board)
    assert.ok(Math.abs(media.currentTime-(rewind-start))<.0001)
    assert.ok(el('Speech').hidden || !headline.test(el('Comment').textContent))
    el('Leave').click()
  }
  for(const [id,start,at,expected] of [
    ['nextpitch',484.25,498.25,/포심.*실제.*슬라이더/],
    ['streak',4625.25,4647,/커터.*실제.*커터/]
  ]){
    get('[data-tour="'+id+'"]').click()
    get('#tourWatch').click()
    const bar=get('.simulation input')
    assert.equal(+bar.value,start)
    el('Choice').querySelector('button').click()
    assert.doesNotMatch(el('Choice').textContent,/실제/)
    get('.continuous-play').click()
    for(let i=0;i<350&&!expected.test(el('Choice').textContent);i++){
      now+=100
      timer.frame(now)
      if(+bar.value<at)assert.doesNotMatch(el('Choice').textContent,/실제/)
    }
    assert.match(el('Choice').textContent,expected,id)
    assert.equal(el('Choice').dataset.state,id==='streak'?'matched':'different')
    el('Why').click()
    assert.match(el('ProofContent').textContent,expected)
    el('Leave').click()
  }
  for(const [id,question,answer,roles] of [
    ['carrypass',/B1.*9\.7m/,/B2.*0\.8m.*3\.2m/,/제안 B3 → B1.*실제 B3 → B2.*초록/],
    ['openman',/B1.*5\.1m/,/다른 쪽을 잘.*4\.1m/,/제안 B4 → B1.*실제 B4 → B3/],
    ['cross',/직선.*3\.6m.*대각선/,/대각선.*3\.8m/,/하늘색.*다운더라인.*노란색.*크로스코트.*흰 점/],
    ['again',/직선.*5\.2m.*대각선/,/직선으로 한 번 더.*반대쪽/,/하늘색.*다운더라인.*노란색.*다운더라인.*흰 점/]
  ]){
    get('[data-tour='+id+']').click()
    await new Promise(done=>w.setTimeout(done,15))
    assert.ok(!get('#tourWatch').disabled)
    get('#tourWatch').click()
    assert.match(el('Comment').textContent,question)
    const expected={carrypass:/실제.*B2/,openman:/실제.*B3/,cross:/실제.*대각선/,again:/실제.*직선/}[id]
    assert.equal(el('Choice').querySelectorAll('button').length,2,id)
    el('Choice').querySelector('button').click()
    assert.doesNotMatch(el('Choice').textContent,/실제/)
    get('#play').click()
    for(let i=0;i<88&&!answer.test(el('Comment').textContent);i++){
      now+=80
      timer.frame(now)
    }
    assert.match(el('Comment').textContent,answer,id)
    assert.match(el('Choice').textContent,expected,id)
    assert.equal(el('Choice').dataset.state,id==='again'?'matched':'different')
    el('Why').click()
    assert.match(el('Prompt').textContent,question)
    const shown=+get('#timebar').value
    assert.equal(el('Overlay').hidden,false)
    el('Overlay').click()
    assert.match(el('StillLabel').textContent,roles)
    const merged=pixels(el('Still'))
    el('Leave').click()
    assert.equal(pixels(el('DeskPair').querySelector('canvas')),merged)
    assert.equal(+get('#timebar').value,shown)
    el('DeskOverlay').click()
    assert.equal(el('DeskPair').querySelectorAll('canvas').length,2)
    assert.match(el('DeskFacts').textContent,
      id==='cross'||id==='again' ? /다음 타구 코스.*타점 위치/ : /패스 출발 때/)
    get('#play').click()
  }
})
