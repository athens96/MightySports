import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chooseShare, dimensions, selection } from '../web/screen.mjs'
import { setTimeout as delay } from 'node:timers/promises'

function fixture() {
  const calls = []
  const track = new EventTarget()
  track.muted = false
  track.stop = () => {
    track.stopped = true
  }
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] }
  const devices = {
    getDisplayMedia: async (opts) => {
      calls.push(opts)
      return stream
    }
  }
  const canvas = {
    getContext() {
      return {
        drawImage: (...args) => {
          canvas.input = args.slice(1)
        }
      }
    },
    toBlob(cb) {
      cb(new Blob(['sample'], { type: 'image/jpeg' }))
    }
  }
  const video = {
    videoWidth: 1920,
    videoHeight: 1080,
    readyState: 3,
    ownerDocument: { createElement: () => canvas },
    play: async () => {}
  }
  const actions = []
  const request = async (url, opts) => {
    actions.push({ url, ...opts })
    if (url === '/api/screen') return { fps: 6, id: '44' }
    return { accepted: true, phase: 'running' }
  }
  return { devices, video, canvas, calls, track, actions, request }
}

test('화면 선택은 사용자 입력에서만 이루어지고 소리나 모니터는 요청하지 않는다', async (t) => {
  const { devices, video, calls, track, actions } = fixture()
  const src = await chooseShare(video, devices)
  t.after(() => src.release())
  assert.equal(calls.length, 1)
  assert.equal(calls[0].audio, false)
  assert.equal(calls[0].video, true)
  assert.equal(calls[0].monitorTypeSurfaces, 'exclude')
  assert.equal(calls[0].selfBrowserSurface, 'exclude')
  assert.equal(actions.length, 0)
  assert.deepEqual(dimensions(1920, 1080), [1280, 720])
  assert.deepEqual(dimensions(1280, 1600), [640, 800])
  assert.deepEqual(src.crop(selection([0.75, 0.75], [0.25, 0.25])), [960, 540])
  assert.throws(() => src.crop([0, 0, 0.01, 1]))
  assert.throws(() => src.crop([0.8, 0, 0.3, 0.5]))
  src.release()
  assert.equal(video.srcObject, null)
  assert.equal(track.stopped, true)
})
test('화면 수집은 선택 영역과 실제 시간 슬롯만 쓰고 종료 후 메모리와 트랙을 반환한다', async (t) => {
  const { devices, video, canvas, track, actions, request } = fixture()
  const src = await chooseShare(video, devices)
  t.after(() => src.release())
  src.crop([0.25, 0.25, 0.5, 0.5])
  let end = 0
  await src.start(request, { pose: 'auto', mode: 'standard' }, () => end++)
  await delay(1)
  assert.equal(actions[0].headers['X-Width'], '960')
  assert.equal(actions[0].headers['X-Height'], '540')
  assert.equal(JSON.parse(decodeURIComponent(actions[0].headers['X-Options'])).pose, 'auto')
  assert.deepEqual(canvas.input, [480, 270, 960, 540, 0, 0, 960, 540])
  assert.equal(actions[1].url, '/api/current/44/frame/0')
  assert.equal(actions[1].headers['Content-Type'], 'image/jpeg')
  assert.equal(actions[1].headers['X-Soccer-Local'], '1')
  await src.sample()
  assert.equal(actions.length, 2)
  src.paused = true
  src.begin -= 1000
  await src.sample()
  assert.equal(actions.length, 2)
  src.paused = false
  track.muted = true
  await src.sample()
  assert.equal(actions.length, 2)
  track.muted = false
  for (let i = 0; i < 42; i++) {
    src.begin -= 185
    await src.sample()
  }
  assert.equal(src.recent.size, 30)
  assert.ok(!src.recent.has(0))
  track.dispatchEvent(new Event('ended'))
  assert.equal(end, 1)
  assert.equal(src.alive, false)
  assert.ok(track.stopped)
  assert.equal(src.recent.size, 0)
  assert.equal(canvas.width, 0)
  const n = actions.length
  await src.sample()
  assert.equal(actions.length, n)
})

test('다른 시각의 공유 영상을 좌표 위에 겹치지 않는다', async (t) => {
  const { devices, video, canvas } = fixture()
  const src = await chooseShare(video, devices)
  src.fps = 10
  src.recent.set(20, {})
  let closed = 0,
    refreshed = 0
  const old = globalThis.createImageBitmap
  globalThis.createImageBitmap = async () => ({
    width: 960,
    height: 540,
    close() {
      closed++
    }
  })
  t.after(() => {
    src.release()
    if (old) globalThis.createImageBitmap = old
    else delete globalThis.createImageBitmap
  })
  assert.equal(
    src.present({ t: 2 }, canvas, () => refreshed++),
    false
  )
  await delay(1)
  assert.equal(
    src.present({ t: 2 }, canvas, () => refreshed++),
    true
  )
  assert.equal(
    src.present({ t: 2.1 }, canvas, () => refreshed++),
    false
  )
  assert.equal(
    src.present({ t: 2, state: 'gap' }, canvas, () => refreshed++),
    false
  )
  assert.equal(closed, 1)
  assert.equal(refreshed, 1)
})

test('사용자 취소, 미지원 환경, 미리보기 실패 시 전송하지 않는다', async () => {
  const { video, devices, track } = fixture()
  await assert.rejects(chooseShare(video, {}), /지원/)
  await assert.rejects(
    chooseShare(video, {
      getDisplayMedia: async () => {
        throw new DOMException('cancel', 'NotAllowedError')
      }
    }),
    /취소/
  )
  video.play = async () => {
    throw Error('no video')
  }
  await assert.rejects(chooseShare(video, devices), /열 수 없/)
  assert.equal(track.stopped, true)
})

test('대화상자를 닫은 뒤 도착한 선택 결과와 종료된 영상은 음성 트랙까지 해제한다', async () => {
  for (const cancelled of [true, false]) {
    const { video, track } = fixture()
    const controller = new AbortController()
    let stopped = 0
    const sound = { stop: () => stopped++ }
    const devices = {
      async getDisplayMedia() {
        return { getTracks: () => [track, sound], getVideoTracks: () => [track] }
      }
    }
    const pending = chooseShare(video, devices, { audio: true }, controller.signal)
    if (cancelled) controller.abort()
    else track.readyState = 'ended'
    await assert.rejects(pending)
    assert.equal(video.srcObject, null)
    assert.equal(track.stopped, true)
    assert.equal(stopped, 1)
  }
})

function filmFixture() {
  const { devices, video, track } = fixture()
  const samples = []
  const canvas = () => ({
    width: 0,
    height: 0,
    getContext() {
      return {
        drawImage: (input, ...args) => {
          this.time = input.time
          if (input === video) samples.push(args)
        }
      }
    }
  })
  video.ownerDocument.createElement = canvas
  return { devices, video, samples, track, screen: canvas() }
}

test('공유 관전에서는 분석 완료 시각을 앞지르지 않고 분석 표본 사이의 원본 영상도 보여 준다', async () => {
  const { devices, video, samples, screen } = filmFixture()
  const { ScreenFilm } = await import('../web/screen.mjs')
  const src = await chooseShare(video, devices)
  src.fps = 10
  src.crop([0.25, 0.25, 0.5, 0.5])
  const film = new ScreenFilm(src, screen)
  let head = 0
  const viewed = []
  for (let n = 1; n <= 600; n++) {
    const now = n / 30
    video.time = now
    if (n % 10 === 0) head = Math.max(head, Math.floor((now - 0.18) * 10) / 10)
    const time = film.step(now, head)
    if (time != null) {
      assert.equal(time, screen.time)
      assert.ok(time <= head)
      assert.ok(!viewed.length || time > viewed.at(-1))
      viewed.push(time)
    }
  }
  assert.ok(viewed.length > 540)
  assert.ok(viewed.at(-1) > 19)
  assert.ok(samples.every((a) => a.join(',') === '480,270,960,540,0,0,960,540'))
  assert.ok(film.frames.length <= 72)
  assert.ok(film.frames.length * 960 * 540 * 4 <= 96 * 1024 ** 2)
  assert.equal(src.recent.size, 0)
  assert.equal(src.last, -1)
  film.stop()
  assert.equal(film.frames.length, 0)
  assert.equal(screen.width, 0)
  src.release()
})

test('지연이 길면 관전 영상을 억지로 앞당기지 않고 숨긴다. 멈춤·공유 종료 후 임시 화면을 지운다', async () => {
  const { devices, video, screen } = filmFixture()
  const { ScreenFilm } = await import('../web/screen.mjs')
  const src = await chooseShare(video, devices)
  const film = new ScreenFilm(src, screen)
  for (let n = 1; n <= 90; n++) film.step((video.time = n / 30), n / 30)
  const last = film.time
  assert.ok(last > 2)
  for (let n = 91; n <= 200; n++) film.step((video.time = n / 30), 3)
  assert.ok(film.time == null)
  assert.equal(screen.width, 0)
  for (let n = 201; n <= 260; n++) film.step((video.time = n / 30), n / 30)
  assert.ok(film.time > 7)
  src.paused = true
  film.step(8.8, 8.8)
  assert.equal(film.time, null)
  assert.equal(film.frames.length, 0)
  src.paused = false
  src.film = film
  film.step(9, 9)
  assert.ok(film.frames.length)
  src.release()
  assert.equal(film.frames.length, 0)
  assert.equal(screen.width, 0)
})

test('기본 모드에서 늦게 디코딩된 이전 표본은 탐색한 시각을 덮지 않는다', async (t) => {
  const { devices, video, canvas } = fixture()
  const src = await chooseShare(video, devices)
  src.fps = 10
  src.recent.set(10, {})
  let done,
    refresh = 0,
    closed = 0
  const old = globalThis.createImageBitmap
  globalThis.createImageBitmap = () =>
    new Promise((resolve) => {
      done = resolve
    })
  t.after(() => {
    src.release()
    if (old) globalThis.createImageBitmap = old
    else delete globalThis.createImageBitmap
  })
  src.present({ t: 1 }, canvas, () => refresh++)
  src.present({ t: 10, state: 'gap' }, canvas, () => refresh++)
  done({
    width: 10,
    height: 10,
    close() {
      closed++
    }
  })
  await delay(1)
  assert.equal(refresh, 0)
  assert.equal(closed, 1)
  assert.equal(src.viewAt, null)
})

test('묶음 갱신에서 관전 재생을 한 번만 시작하고 모드 전환 뒤 예약된 프레임과 그림을 남기지 않는다', async (t) => {
  const { devices, video, screen } = filmFixture()
  const src = await chooseShare(video, devices)
  const callbacks = new Map()
  let token = 0,
    wall = 0
  const save = {
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame
  }
  t.after(() => {
    src.release()
    for (const [k, v] of Object.entries(save))
      if (v === undefined) delete globalThis[k]
      else globalThis[k] = v
  })
  globalThis.requestAnimationFrame = (fn) => {
    callbacks.set(++token, fn)
    return token
  }
  globalThis.cancelAnimationFrame = (id) => callbacks.delete(id)
  src.begin = 0
  src.fps = 6
  let head = 0,
    floor = 0
  const observed = []
  for (let i = 0; i < 600; i++) {
    wall = i / 60
    video.time = wall
    if (i % 17 === 0) {
      head = Math.max(0, Math.floor((wall - 0.25) * src.fps) / src.fps)
      if (src.film?.time == null) floor = head
      src.watchFilm(
        screen,
        () => ({ head, floor }),
        (t) => {
          assert.equal(t, screen.time)
          assert.ok(t <= head && t >= floor)
          observed.push(t)
          floor = t
        }
      )
    }
    assert.equal(callbacks.size, 1)
    const cb = callbacks.get(token)
    callbacks.delete(token)
    cb(wall * 1000)
  }
  assert.ok(observed.length >= 245)
  assert.ok(observed.at(-1) >= 9)
  const final = callbacks.get(token)
  const seen = observed.length
  src.stopFilm()
  assert.equal(callbacks.size, 0)
  final(10100)
  assert.equal(callbacks.size, 0)
  assert.equal(observed.length, seen)
  assert.equal(screen.width, 0)
  assert.equal(src.film, null)
})

test('화면이 2초 밀리면 보관 장수는 늘리지 않고 영상 간격을 조절해 긴 정지를 피한다', async () => {
  for (const hz of [4, 6, 10]) {
    const { devices, video, screen } = filmFixture()
    const { ScreenFilm } = await import('../web/screen.mjs')
    const src = await chooseShare(video, devices)
    const film = new ScreenFilm(src, screen)
    let floor = 0,
      frozen = 0,
      shown = 0,
      head = 0
    for (let n = 0; n <= 1800; n++) {
      const t = (video.time = n / 60)
      if (n % 19 === 0) head = Math.max(head, Math.floor((t - 2.05) * hz) / hz)
      const time = film.step(t, head, floor)
      if (time != null) {
        assert.ok(time >= floor && time <= head)
        if (t >= 6 && time - floor > 0.16) frozen++
        floor = time
        shown++
      }
      assert.ok(film.frames.length <= film.limit)
    }
    assert.equal(frozen, 0)
    assert.ok(floor >= 27)
    assert.ok(shown > 335)
    film.stop()
    src.release()
  }
})

test('분석이 계속 진행 중이면 3초 넘는 처리 지연과 한꺼번에 도착한 표본에도 재생이 튀지 않는다', async () => {
  const { ScreenFilm }=await import('../web/screen.mjs')
  for (const rate of [30,60]){
    const {devices,video,screen}=filmFixture()
    const src=await chooseShare(video,devices)
    const film=new ScreenFilm(src,screen)
    let head=0,at=0,last,clears=0,largest=0
    for(let n=0;n<45*rate;n++){
      const t=video.time=n/rate
      if(t>=at){
        const delay=t<15?Math.min(3.2,.4+t*.2):t<24?3.2:Math.max(.3,3.2-(t-24)*.48)
        head=Math.max(head,Math.floor(6*(t-delay))/6)
        at+=.32
      }
      const prior=film.time
      const z=film.step(t,head,last??0)
      if(prior!=null && film.time==null)clears++
      if(z!=null){
        assert.equal(z,screen.time)
        assert.ok(z<=head)
        if(last!=null){
          assert.ok(z>last)
          largest=Math.max(largest,z-last)
        }
        last=z
      }
      assert.ok((film.frames.length+1)*film.width*film.height*4<=96*1024**2)
    }
    assert.equal(clears,0)
    assert.ok(largest<=.16,String(largest))
    assert.ok(last>43)
    film.stop()
    src.release()
  }
})

test('원본으로 전환하면 지연 버퍼를 비우고 선택한 영역만 같은 비디오로 재생한다', async () => {
  const { devices, screen, video, track, samples } = filmFixture()
  const { ScreenFilm } = await import('../web/screen.mjs')
  const source = await chooseShare(video, devices)
  const viewport = { replaceChildren(node) { this.child = node } }
  video.style = {}
  video.remove = () => { viewport.child = null }
  source.crop([0.25, 0.125, 0.5, 0.5])
  source.mount(viewport)
  assert.equal(viewport.hidden, true)
  const film = source.film = new ScreenFilm(source, screen)
  for (let i = 1; i < 45; i++) film.step(video.time = i / 30, i / 30)
  assert.ok(film.time > 0)
  const count = samples.length
  source.paused = true
  source.displayLive(true)
  assert.equal(source.film, null)
  assert.equal(film.frames.length, 0)
  assert.equal(screen.width, 0)
  assert.equal(viewport.hidden, false)
  assert.equal(viewport.child, video)
  assert.equal(video.srcObject, source.stream)
  assert.equal(video.muted, true)
  assert.deepEqual(video.style, { width: '200%', height: '200%', left: '-50%', top: '-25%' })
  track.muted = true
  track.dispatchEvent(new Event('mute'))
  assert.ok(video.hidden)
  track.muted = false
  track.dispatchEvent(new Event('unmute'))
  assert.ok(!video.hidden)
  source.paused = false
  source.displayLive(false)
  assert.ok(viewport.hidden)
  assert.equal(samples.length, count)
  assert.equal(film.step(4, 3.9), undefined)
  source.release()
  assert.equal(viewport.child, null)
  assert.equal(video.srcObject, null)
})

test('일시정지 중 요청한 확인이나 오래 걸린 영상 응답은 새 재개 상태를 덮지 않는다', async t=>{
  const {devices,video,request}=fixture()
  const src=await chooseShare(video,devices)
  t.after(()=>src.release())
  let releaseFrame,releaseBeat
  await src.start((url,o)=>{
    if(url.includes('/frame/'))return new Promise(done=>releaseFrame=done)
    if(url.endsWith('/heartbeat'))return new Promise(done=>releaseBeat=done)
    return request(url,o)
  },{})
  const fresh=()=>src.alive && !src.paused
  clearInterval(src.timer)
  await delay(0)
  assert.ok(releaseFrame)
  src.paused=true
  const check=src.heartbeat()
  src.paused=false
  releaseBeat({phase:'paused'})
  await check
  assert.ok(fresh())
  releaseFrame({accepted:false,phase:'paused'})
  await delay(0)
  assert.ok(fresh())
  src.begin-=300
  const nextSample=src.sample()
  await delay(0)
  releaseFrame({accepted:true,phase:'running'})
  await nextSample
  assert.ok(src.last>0 && fresh())
})

test('중계 일시정지 전의 늦은 압축 표본은 재개 요청 뒤에 전송되지 않는다', async t=>{
  const {devices,video,canvas,request,actions}=fixture()
  const src=await chooseShare(video,devices)
  t.after(()=>src.release())
  let flush
  canvas.toBlob=handler=>flush=handler
  await src.start(request,{})
  clearInterval(src.timer)
  src.paused=true
  src.paused=false
  flush(new Blob(['old'],{type:'image/jpeg'}))
  await delay(0)
  assert.deepEqual(actions.map(a=>a.url),['/api/screen'])
  assert.ok(src.alive)
})

test('중계 따라보기는 화면 버퍼와 분석 지연을 가르고 최근 누락은 표시 시점까지만 센다',async()=>{
  const {screenHealth}=await import('../web/screen.mjs')
  const state=screenHealth()
  const sample=(t,at,head,{lost=[],...extra}={})=>state({t,at,fps:6,
    frames:Array.from({length:39},(_,i)=>({t:head-(38-i)/6,state:lost.includes(i)?'gap':'play'})),
    ...extra})
  assert.equal(sample(10,11.7,11).label,'')
  assert.equal(sample(10,12.5,11,{lost:[36,37]}).gaps,0)
  assert.equal(sample(10.8,13.4,11.5).label,'')
  const lag=sample(11.4,14.3,11.9)
  assert.equal(lag.label,'분석 지연')
  assert.match(lag.source,/2.9초 전/)
  const live=sample(11.9,14.3,11.9,{direct:true})
  assert.equal(live.source,'중계 원본')
  assert.equal(live.label,'분석 지연')
  assert.match(live.detail,/분석이 약 2.4초/)
  assert.equal(sample(12.5,14.4,13.1).label,'분석 지연')
  assert.equal(sample(13.7,14.6,14.1).label,'')
  const gap=sample(19.5,20.7,20,{lost:[0,22,25,38]})
  assert.equal(gap.gaps,2)
  assert.match(gap.detail,/5초.*2장/)
  assert.match(gap.label,/공백/)
  assert.equal(sample(20,21,20.3).label,'')
  assert.equal(sample(20.1,23.7,20.1).label,'분석 지연')
  assert.equal(state(null),null)
  assert.equal(sample(25,25.3,25).label,'')
  assert.equal(sample(20,Infinity,21),null)
})

test('실제로 줄인 분석 항목만 화면 시각 기준으로 설명한다',async()=>{
  const {screenHealth}=await import('../web/screen.mjs')
  const state=screenHealth()
  const frames=Array.from({length:42},(_,i)=>({t:i/6,state:'play'}))
  frames[0].limited=['pose']
  frames[18].limited=['pose','zoom']
  frames[24].limited=['extraPeople']
  frames[40].limited=['shirts']
  const v=state({t:6,at:7,frames,fps:6})
  assert.equal(v.limited,2)
  assert.match(v.detail,/자세/)
  assert.match(v.detail,/공 확대/)
  assert.doesNotMatch(v.detail,/등번호/)
  assert.match(v.label,/보조/)
  const now=state({t:6.8,at:7,frames,fps:6})
  assert.equal(now.limited,3)
  assert.match(now.detail,/등번호/)
})
