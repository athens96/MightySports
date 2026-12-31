import test from 'node:test'
import assert from 'node:assert/strict'
import {
  imageSize,
  relativePoint,
  grabClient,
  streamFrames,
  alignOverlay,
  Reader,
  sampleTimes
} from '../web/court-capture.mjs'

test('sample dimensions, pointer location and guide overlays respect video letterboxing', () => {
  assert.deepEqual(imageSize(6243, 1080, 'auto'), [2048, 354])
  assert.deepEqual(imageSize(720, 1280, 'fast'), [720, 1280])
  const rect = { left: 10, top: 60, width: 640, height: 360 }
  assert.deepEqual(relativePoint(rect, 330, 240), [0.5, 0.5])
  assert.equal(relativePoint(rect, 651, 220), null)
  assert.deepEqual(alignOverlay(1000, 720, 1600, 900), { x: 0, y: 78.75, width: 1000, height: 562.5 })
})

test('capture cadence starts at the calibration frame and clips to [start,end)', () => {
  assert.deepEqual([...sampleTimes(1.04, 1.35, 10)], [1.04, 1.14, 1.24, 1.34])
  assert.equal([...sampleTimes(0, 2, 25)].length, 50)
  assert.throws(() => [...sampleTimes(1, 1, 5)])
})

test('file capture waits for each reply, closes once and retains valid samples on failure', async () => {
  const log = [],
    kept = []
  const client = {
    async start() {
      log.push('start')
      return 'topic'
    },
    async frame(k, t, blob) {
      log.push('post ' + k + ' ' + t)
      assert.equal(blob, t)
      if (t >= 0.3) throw Error('lost')
      return { t }
    },
    async stop(k) {
      log.push('stop ' + k)
    }
  }
  const source = {
    type: 'file',
    async grab(t) {
      log.push('video ' + t)
      return t
    }
  }
  const run = { client, source, config: { fps: 10 }, start: 0.1, end: 0.5, onSample: (r) => kept.push(r.t) }
  await assert.rejects(() => streamFrames(run), /lost/)
  assert.deepEqual(kept, [0.1, 0.2])
  assert.deepEqual(log, [
    'start',
    'video 0.1',
    'post topic 0.1',
    'video 0.2',
    'post topic 0.2',
    'video 0.3',
    'post topic 0.3',
    'stop topic'
  ])
})

test('screen analysis consumes real elapsed time without queuing stale frames or recording audio', async () => {
  let now = 0,
    stops = 0
  const ticks = [],
    abort = new AbortController()
  const client = {
    start: async () => 1,
    frame: async (k, t) => {
      now += 0.29
      return { t }
    },
    stop: async () => stops++
  }
  await streamFrames({
    client,
    config: { fps: 8 },
    signal: abort.signal,
    now: () => now,
    source: { type: 'screen', grab: async (t) => t },
    onSample: (r) => {
      ticks.push(r.t)
      if (ticks.length === 4) abort.abort()
    }
  })
  assert.deepEqual(ticks, [0, 0.29, 0.58, 0.87])
  assert.equal(stops, 1)
  const mock = {
    srcObject: { getTracks: () => [{ stop: () => stops++ }] },
    pause() {},
    removeAttribute() {},
    load() {}
  }
  const reader = new Reader(mock, {})
  reader.stop()
  assert.equal(mock.srcObject, null)
  assert.equal(stops, 2)
})

test('local frame exchange uses image blobs and bounded same-origin routes', async () => {
  const calls = []
  const client = grabClient(async (url, init) => {
    calls.push([url, init])
    return { ok: true, json: async () => ({ id: 'a'.repeat(24), t: 0 }) }
  })
  const id = await client.start({ sport: 'basketball' })
  const blob = { type: 'image/jpeg' }
  await client.frame(id, 0.125, blob)
  await client.stop(id)
  assert.ok(calls.every(([url, opt]) => url.startsWith('/studio/court/') && opt.headers['X-Court-Local'] === '1'))
  assert.equal(calls[1][1].body, blob)
  assert.equal(calls[1][1].headers['X-Time'], '0.125')
  assert.equal(calls[1][1].headers['Content-Type'], 'image/jpeg')
  assert.ok(!calls[0][1].body)
})

test('the frozen calibration image and live stream use one resolution, even in detail mode', async () => {
  const sizes = []
  function canvas() {
    return {
      getContext: () => ({ drawImage() {} }),
      toBlob(cb) {
        sizes.push([this.width, this.height])
        cb({})
      }
    }
  }
  const source = new Reader(
    { videoWidth: 2880, videoHeight: 1536, ownerDocument: { createElement: canvas } },
    canvas()
  )
  source.type = 'screen'
  source.freeze()
  await source.grab(0, 'detail')
  await source.grab(1, 'detail')
  assert.deepEqual(sizes, [
    [2880, 1536],
    [2880, 1536]
  ])
})

test('a selected shirt uses an area median so a single bright pixel cannot set its color', async () => {
  const { shirtAt } = await import('../web/court-capture.mjs')
  const c = {
    width: 260,
    height: 150,
    getContext: () => ({
      getImageData: (x, y, w, h) => {
        assert.ok(x >= 0 && y >= 0 && w * h >= 4 && w + x <= 260 && h + y <= 150)
        return {
          data: [
            255,
            255,
            255,
            255,
            ...Array(w * h - 1)
              .fill([24, 47, 165, 255])
              .flat()
          ]
        }
      }
    })
  }
  assert.equal(shirtAt(c, [1, 0]), '#182fa5')
})

test('file capture at 60 Hz on 25 fps media sends each decoded presentation time only once', async () => {
  const ticks = []
  const source = {
    type: 'file',
    async grab(t) {
      this.sourceTime = Math.floor(25 * t + 1e-5) / 25
      return 'jpeg'
    }
  }
  const client = { start: async () => 1, frame: async (k, t) => t, stop: async () => {} }
  const run = { client, source, config: { fps: 60 }, end: 1.28, onSample: (t) => ticks.push(t) }
  await streamFrames(run)
  assert.deepEqual(ticks, [...sampleTimes(0, 1.28, 25)])
  ticks.length = 0
  await streamFrames({ ...run, start: 0.101, end: 0.201 })
  assert.deepEqual(ticks, [0.101, 0.12, 0.16])
})

test('a fresh file waits for its own first frame and releases each decoded image after copying', async () => {
  const log = []
  class Decoded {
    constructor() {
      this.timestamp = 120000
      this.displayWidth = 640
      this.displayHeight = 360
    }
    close() {
      log.push('close')
    }
  }
  const video = Object.assign(new EventTarget(), {
    ownerDocument: { defaultView: { VideoFrame: Decoded } },
    duration: 2,
    readyState: 2,
    pause() {},
    removeAttribute() {},
    load() {
      if (this.src) queueMicrotask(() => this.dispatchEvent(new Event('loadeddata')))
    }
  })
  let clock = 0
  Object.defineProperty(video, 'currentTime', {
    get() {
      return clock
    },
    set(t) {
      clock = t
      log.push(t)
      queueMicrotask(() => this.dispatchEvent(new Event('seeked')))
    }
  })
  const canvas = {
    getContext: () => ({
      drawImage(source) {
        log.push(source instanceof Decoded ? 'decoded' : 'stale')
      }
    }),
    toBlob(cb) {
      cb({})
    }
  }
  const reader = new Reader(video, canvas)
  try {
    await reader.file(new Blob(['video']))
    await reader.grab(0.125, 'auto')
    assert.deepEqual(log, [0, 0.125, 'decoded', 'close'])
    assert.equal(reader.sourceTime, 0.12)
  } finally {
    reader.stop()
  }
  assert.equal(reader.sourceTime, null)
})

test('a frozen screen for calibration never becomes a live observation or consumes match time', async () => {
  const posted = [],
    included = []
  const capture = { videoWidth: 640, videoHeight: 360, ownerDocument: { createElement: canvas } }
  function canvas() {
    let from
    return {
      getContext: () => ({
        drawImage(x) {
          from = x
        }
      }),
      toBlob(cb) {
        cb(from === capture ? 'live' : 'calibration')
      }
    }
  }
  const source = new Reader(capture, canvas())
  source.type = 'screen'
  source.freeze()
  let elapsed = 30
  const abort = new AbortController()
  const client = {
    start: async () => 1,
    stop: async () => {},
    reference: async (k, blob) => {
      posted.push(blob)
      elapsed += 5
    },
    frame: async (k, t, blob) => {
      posted.push(blob)
      elapsed += 0.2
      return t
    }
  }
  await streamFrames({
    client,
    source,
    signal: abort.signal,
    config: {
      fps: 5,
      anchors: [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1]
      ]
    },
    now: () => elapsed,
    onSample: (t) => {
      included.push(t)
      if (included.length === 2) abort.abort()
    }
  })
  assert.deepEqual(posted, ['calibration', 'live', 'live'])
  assert.deepEqual(included, [0, 0.2])
})

test('a delayed decoder recovers at the requested time without using the previous frame', async () => {
  let decodes = 0,
    draws = 0
  class LateFrame {
    constructor() {
      if (++decodes === 1) throw new DOMException('not presented', 'InvalidStateError')
      this.timestamp = 200000
      this.displayWidth = 640
      this.displayHeight = 360
    }
    close() {}
  }
  const video = { ownerDocument: { defaultView: { VideoFrame: LateFrame } } }
  const reader = new Reader(video, {
    getContext: () => ({
      drawImage(d) {
        assert.ok(d instanceof LateFrame)
        draws++
      }
    }),
    toBlob(cb) {
      cb('ok')
    }
  })
  reader.type = 'file'
  const seeks = []
  reader.seek = async (t, s, force = false) => seeks.push([t, force])
  assert.equal(await reader.grab(0.21, 'fast'), 'ok')
  assert.deepEqual(seeks, [
    [0.21, false],
    [0.21, true]
  ])
  assert.equal(reader.sourceTime, 0.2)
  assert.equal(draws, 1)
})

function streamView(type='screen') {
  const frames=[],callbacks=new Map(),displays=[]
  let counter=0,at=9
  const win={
    performance:{now:()=>at*1000},
    requestAnimationFrame(f){callbacks.set(++counter,f);return counter},
    cancelAnimationFrame(i){callbacks.delete(i)}
  }
  const surface=()=>({
    hidden:true,width:0,height:0,
    getContext(){return {drawImage:image=>{this.when=image.when}}}
  })
  const shown=surface(), video={readyState:3,videoWidth:1920,videoHeight:1080}
  const reader={type,video,canvas:{width:1600,height:900,when:-1}}
  const doc={defaultView:win,createElement(){const v=surface();frames.push(v);return v}}
  const tick=t=>{
    at=9+t
    video.when=video.currentTime=t
    const painting=Array.from(callbacks.values())
    callbacks.clear()
    for(const f of painting) f(at*1000)
  }
  return {doc,shown,frames,callbacks,reader,tick,displays,paint:v=>displays.push({...v,shown:shown.when})}
}

test('공유 분석이 늦어져도 자취가 영상보다 먼저 뛰지 않으며 버퍼는 종료 시 비워진다',async()=>{
  const {courtStream}=await import('../web/court-capture.mjs')
  const mock=streamView()
  let smooth=true
  const track=courtStream({...mock,fps:10,smooth:()=>smooth})
  track.setDetection(true)
  track.start(9)
  for(let i=0;i<160;i++){
    const t=i/60
    mock.tick(t)
    if(i%6===4)track.sample((i-4)/60)
  }
  const drawn=mock.displays.filter(p=>p.synced && p.at>1)
  assert.ok(drawn.length>28,'분석 표본 사이에도 원본 영상을 그립니다')
  assert.ok(drawn.every((p,i)=> p.at<=p.latest && p.at<=p.shown+1e-6 && p.shown-p.at<.06 &&
    (!i || p.at+1e-6>=drawn[i-1].at)))
  assert.ok(mock.frames.length>2 && mock.frames.length<=20)
  assert.ok(mock.frames.every(c=>c.width<=1280 && c.height<=720))
  mock.tick(4)
  assert.equal(mock.displays.at(-1).synced,false)
  assert.equal(mock.shown.hidden,true)
  track.pause()
  assert.equal(mock.callbacks.size,0)
  assert.ok(mock.frames.every(c=>c.width===0 && c.height===0))
  smooth=false
  track.setDetection(false)
  track.sample(4)
  assert.equal(mock.displays.at(-1).at,4)
  assert.equal(mock.callbacks.size,0)
  track.stop()
  const count=mock.displays.length
  track.sample(6)
  mock.tick(7)
  assert.equal(mock.displays.length,count)
})

test('파일 분석은 방금 판독한 그림을 유지하고 전술판은 두 표본 사이를 여러 번 그린다',async()=>{
  const {courtStream}=await import('../web/court-capture.mjs')
  const mock=streamView('file')
  const track=courtStream({...mock,fps:10,smooth:()=>true})
  track.start(9)
  mock.reader.canvas.when=4
  track.sample(4)
  mock.tick(.25)
  mock.reader.canvas.when=4.1
  track.sample(4.1)
  mock.reader.canvas.when=4.2
  for(let i=1;i<=18;i++)mock.tick(.25+i/60)
  assert.ok(mock.displays.filter(p=>4<p.at && p.at<4.1).length>=4)
  assert.equal(mock.displays.at(-1).at,4.1)
  assert.equal(mock.shown.when,4.1)
  assert.equal(mock.callbacks.size,0)
  track.stop()
  assert.ok(mock.shown.hidden && !mock.shown.width && !mock.shown.height)
})

test('공유 원본과 분석에 같은 시작 시각을 전달한다',async()=>{
  const sequence=[],abort=new AbortController()
  await streamFrames({
    source:{type:'screen',grab:async t=>{sequence.push(['grab',t]);return t}},
    client:{async start(){return 'job'},async frame(id,t){return {t}},async stop(){}},
    onClock:origin=>sequence.push(['clock',origin]),now:()=>80,
    onSample(){abort.abort()},config:{fps:10},signal:abort.signal
  })
  assert.deepEqual(sequence,[['clock',80],['grab',0]])
})

test('원본 위 표시는 현재 표시한 영상 프레임을 따르고 취소된 영상의 콜백은 무시한다',async()=>{
  const {pictureClock}=await import('../web/watch-motion.mjs')
  let next
  const callbacks=new Set()
  const video={
    requestVideoFrameCallback(fn){next=fn;callbacks.add(fn);return fn},
    cancelVideoFrameCallback(fn){callbacks.delete(fn)},
    readyState:4,
    seeking:false
  }
  function display(mediaTime){
    callbacks.delete(next)
    next(4,{mediaTime})
  }
  const clock=pictureClock(video)
  clock.start()
  assert.equal(callbacks.size,1)
  display(10.01665)
  assert.equal(clock.at(10.032),10.01665)
  assert.equal(clock.at(10.55),10.55)
  video.seeking=true
  assert.equal(clock.at(10.028),10.028)
  video.seeking=false
  const previous=next
  clock.stop()
  assert.equal(callbacks.size,0)
  clock.start()
  previous(5,{mediaTime:15.6})
  assert.equal(clock.at(15.61),15.61)
  assert.equal(callbacks.size,1)
  display(16.323)
  clock.stop()
  assert.equal(clock.at(16.35),16.35)
  const plain=pictureClock({})
  plain.start()
  assert.equal(plain.at(10.11),10.11)
  plain.stop()
})

test('공유 응답이 간헐적으로 늦어져도 화면과 표시가 함께 기다리며 깜빡이지 않는다', async () => {
  const { courtStream } = await import('../web/court-capture.mjs')
  for (const durations of [
    [7, 6, 6, 8, 8, 7, 7, 7, 7, 7, 17, 8, 9, 11, 7, 7],
    [16, 12, 10, 13, 18, 12, 11],
    [21, 24, 20, 21]
  ]) {
    const mock = streamView()
    const track = courtStream({ ...mock, fps: 10, smooth: () => true })
    track.setDetection(true)
    track.start(9)
    let index = 0,
      captured = 0,
      last = 0,
      off = 0,
      changes = 0
    const gaps = []
    for (let i = 0; i < 900; i++) {
      mock.tick(i / 60)
      if (i - captured === durations[index % durations.length]) {
        track.sample(captured / 60)
        index++
        captured = i
      }
      if (i < 80) continue
      if (mock.shown.hidden) off++
      if (!mock.shown.hidden && mock.shown.when !== last) {
        if (last) gaps.push(mock.shown.when - last)
        last = mock.shown.when
        changes++
      }
    }
    const draws = mock.displays.filter((v) => v.synced)
    assert.equal(off, 0, '짧은 지연에 공유 화면과 보정 화면을 전환했습니다')
    assert.ok(changes > 260, '화면이 계속 멈춰 있습니다')
    assert.ok(Math.min(...gaps) > 0)
    assert.ok(
      draws.every(
        (p, i) =>
          p.at <= p.latest &&
          p.at <= p.shown + 1e-6 &&
          p.shown - p.at < 0.06 &&
          (!i || p.at + 1e-6 >= draws[i - 1].at)
      )
    )
    assert.ok(mock.frames.length <= 19)
    track.stop()
  }
})

test('공유 영상이 멎는데 분석 응답만 돌아오면 기존 상자가 사라지고 새 영상부터 이어진다', async () => {
  const { courtStream } = await import('../web/court-capture.mjs')
  const mock = streamView()
  const track = courtStream({ ...mock, fps: 10, smooth: () => true })
  track.setDetection(true)
  let t = 0
  Object.defineProperty(mock.reader.video, 'currentTime', {
    get() {
      return t >= 1 && t < 2 ? 1 : t
    },
    set() {}
  })
  track.start(9)
  for (let i = 0; i <= 180; i++) {
    t = i / 60
    mock.tick(t)
    if (i % 6 === 4) track.sample((i - 4) / 60)
    if (i === 55 || i === 178) assert.equal(mock.shown.hidden, false)
    if (i === 103) {
      assert.equal(mock.shown.hidden, true)
      assert.equal(mock.displays.at(-1).synced, false)
    }
  }
  assert.ok(mock.displays.at(-1).at > 2.6)
  track.stop()
})

test('첫 모델을 불러오는 동안 생긴 지연을 이후 경기 전체에 떠넘기지 않는다', async () => {
  const { courtStream } = await import('../web/court-capture.mjs')
  const mock = streamView()
  const track = courtStream({ ...mock, fps: 10, smooth: () => true })
  track.setDetection(true)
  track.start(9)
  for (let i = 0; i <= 300; i++) {
    mock.tick(i / 60)
    if (i === 29) track.sample(0)
    if (i >= 34 && (i - 34) % 6 === 0) track.sample((i - 5) / 60)
  }
  const q = mock.displays.filter((p) => p.synced)
  assert.ok(q.length > 85)
  assert.ok(mock.displays.slice(mock.displays.indexOf(q[0])).every((row) => row.synced))
  assert.ok(q.every((p, i) => !i || p.at >= q[i - 1].at))
  assert.ok(5 - q.at(-1).at < 0.31)
  track.stop()
})

test('화면 공유는 목표와 실제 수집 속도, 보정 화면의 지연, 공이 나온 표본 수를 구분한다', async () => {
  const { captureHealth } = await import('../web/court-capture.mjs')
  const frames = Array.from({ length: 40 }, (_, i) => ({
    t: i * 0.2,
    scene: 1,
    status: 'play',
    players: [{ id: 'A1' }],
    ball: i % 2 ? null : { q: 0.91 }
  }))
  const config = { fps: 25, sport: 'tennis', mode: 'detail' }
  const health = (extra = {}) => captureHealth({ frames, config, at: 6, clock: 6.36, synced: true, ...extra })
  const slow = health()
  assert.equal(slow.label, '목표보다 느림')
  assert.match(slow.source, /5.0장\/초/)
  assert.match(slow.detail, /목표 25장\/초/)
  assert.match(slow.detail, /표시 지연 약 0.4초/)
  assert.match(slow.detail, /빠르게/)
  assert.match(slow.sample, /공 8\/16장/)
  assert.doesNotMatch(health({ synced: false }).detail, /표시 지연 약/)
  const normal = health({ config: { ...config, fps: 5, mode: 'fast' } })
  assert.equal(normal.label, '')
  assert.doesNotMatch(normal.detail, /빠르게/)
  for (const f of frames.slice(31)) {
    f.scene = 2
    f.status = 'cut'
    f.ball = { q: 0.8 }
  }
  assert.deepEqual(health(), slow)
  assert.match(health({ at: 7, clock: 7.3 }).label, /코트/)
  const resumed = health({ since: 6 })
  assert.doesNotMatch(resumed.source, /5.0장/)
  assert.equal(resumed.label, '')
  assert.ok(!resumed.sample.includes('16장'))
})

test('화면 공유가 정지되거나 중계가 끊긴 동안에는 오래된 수치를 사용하지 않는다', async () => {
  const { captureHealth } = await import('../web/court-capture.mjs')
  const config = { fps: 10, sport: 'basketball', mode: 'auto' }
  const frames = Array.from({ length: 21 }, (_, i) => ({ t: i / 10, status: 'play', players: [] }))
  const health = (extra = {}) => captureHealth({ frames, config, clock: 2.2, at: 2, synced: false, ...extra })
  assert.match(health({ clock: 5 }).label, /응답 대기/)
  assert.doesNotMatch(health({ clock: 5 }).source, /10.0장/)
  frames.push({ t: 10, status: 'play', scene: 2, players: [] })
  assert.doesNotMatch(health({ clock: 10.3, at: 10 }).source, /10.0장/)
  frames.push({ t: 10.2, status: 'off', scene: 3, players: [] })
  assert.match(health({ clock: 10.3, at: 10.2 }).label, /경기 대기/)
})

test('공유 탭의 영상 시계가 멈춰도 새 분석은 미니 화면에 전달하고 원본 상자만 숨긴다', async () => {
  const { courtStream } = await import('../web/court-capture.mjs')
  const mock = streamView()
  const video = mock.reader.video
  let live = false
  Object.defineProperty(video, 'currentTime', {
    get() { return live ? video.when : 0 },
    set() {}
  })
  const track = courtStream({ ...mock, fps: 10, smooth: () => true })
  track.setDetection(true)
  track.start(9)
  for (let i = 0; i <= 150; i++) {
    live = i >= 90
    mock.tick(i / 60)
    if (i % 6 === 4) {
      const t = (i - 4) / 60
      track.sample(t)
      if (i >= 28 && !live) {
        const latest = mock.displays.at(-1)
        assert.equal(latest.at, t)
        assert.equal(latest.stalled, 'video')
        assert.equal(latest.synced, false)
        assert.equal(mock.shown.hidden, true)
      }
    }
  }
  assert.ok(mock.displays.at(-1).synced)
  assert.ok(mock.displays.at(-1).at > 2)
  assert.ok(mock.displays.every((item, i, arr) => !i || item.at >= arr[i - 1].at))
  track.stop()
})

test('느린 테니스 공유에서도 현재 공을 판독할 때 직전 두 장을 함께 보내고 기록은 한 번만 한다', async () => {
  for (const [sport, supported] of [
    ['tennis', true],
    ['tennis', false],
    ['basketball', true]
  ]) {
    const sent = [],
      observed = [],
      abort = new AbortController()
    let time = 0
    const client = grabClient(async (url, opts) => {
      if (url.endsWith('/frame')) {
        sent.push(opts)
        time += 0.25
      }
      return {
        ok: true,
        json: async () => ({
          id: 'f'.repeat(24),
          tennisHistory: supported,
          t: Number(opts.headers['X-Time'])
        })
      }
    })
    await streamFrames({
      client,
      config: { sport, fps: 25 },
      source: { type: 'screen', grab: async () => new Blob(['now'], { type: 'image/jpeg' }) },
      now: () => time,
      signal: abort.signal,
      recent: (t) => {
        assert.equal(sport, 'tennis')
        assert.ok(supported && t >= 0.24)
        return new Blob(['previous'], { type: 'image/jpeg' })
      },
      onSample(frame) {
        observed.push(frame.t)
        if (observed.length === 2) abort.abort()
      }
    })
    assert.deepEqual(observed, [0, 0.25])
    assert.equal(sent.length, 2)
    assert.equal(await sent[0].body.text(), 'now')
    const include = sport === 'tennis' && supported
    assert.equal(await sent[1].body.text(), include ? 'nowprevious' : 'now')
    assert.equal(sent[1].headers['X-Tennis-History'], include ? '8' : undefined)
  }
})

test('공 보조 영상은 같은 공유에서 최근 두 장만 쓰고 지연·정지·종료 시 버린다', async () => {
  const { courtStream } = await import('../web/court-capture.mjs')
  for (const smooth of [true, false]) {
    const mock = streamView()
    const make = mock.doc.createElement
    mock.doc.createElement = (...args) => {
      const sheet = make(...args)
      const layers = []
      sheet.getContext = () => ({
        drawImage(p) {
          sheet.when = p.when
          layers.push(p.when)
        }
      })
      sheet.toBlob = (done) => done(new Blob([JSON.stringify(layers.slice(-2))], { type: 'image/jpeg' }))
      return sheet
    }
    const track = courtStream({ ...mock, fps: 25, smooth: () => smooth })
    track.start(9, true)
    assert.equal(await track.recent(0), null)
    track.sample(0)
    for (let num = 1; num <= 15; num++) mock.tick(num / 60)
    const [prev, older] = JSON.parse(await (await track.recent(0.25)).text())
    assert.ok(prev > older && prev < 0.25 && older >= 0.13)
    mock.reader.video.videoWidth = 1200
    assert.equal(await track.recent(0.25), null)
    mock.reader.video.videoWidth = 1920
    assert.equal(await track.recent(0.65), null)
    track.pause()
    assert.equal(await track.recent(0.28), null)
    track.stop()
    assert.equal(mock.callbacks.size, 0)
    assert.ok(mock.frames.every((c) => !c.width && !c.height))
  }
})

test('테니스 공을 자주 놓치면 처리 속도보다 원본 영상 크기와 선명도를 먼저 안내한다', async () => {
  const { captureHealth } = await import('../web/court-capture.mjs')
  const frames = Array.from({ length: 14 }, (_, i) => ({
    t: i / 5,
    scene: 1,
    status: 'unmapped',
    players: [{}, {}],
    ball: i === 3 ? { q: 0.88 } : null
  }))
  const check = (sport, at = 2.6) =>
    captureHealth({ frames, config: { fps: 25, mode: 'auto', sport }, at, clock: at + 0.2, synced: true })
  assert.match(check('tennis').detail, /공 1\/14장.*원본.*크게/)
  assert.doesNotMatch(check('tennis').detail, /빠르게/)
  assert.doesNotMatch(check('tennis', 1.8).detail, /크게/)
  assert.match(check('basketball').detail, /빠르게/)
  frames.at(-1).status = 'cut'
  assert.doesNotMatch(check('tennis').detail, /크게/)
})

test('보조 영상 인코딩이 실패해도 현재 공유 화면을 한 번 보내고 다음 표본에서 회복한다', async () => {
  const sent = [],
    abort = new AbortController()
  let n = 0
  const client = {
    start: async () => 'match',
    stop: async () => {},
    supportsHistory: () => true,
    frame: async (_, t, current, signal, history) => {
      sent.push([current, history ?? null])
      return { t }
    }
  }
  await streamFrames({
    client,
    source: { type: 'screen', grab: async (t) => t },
    config: { sport: 'tennis', fps: 25 },
    now: () => n * 0.2,
    signal: abort.signal,
    recent: () => {
      if (n === 1) throw Error('no buffer')
      if (n === 2) return Promise.reject(Error('image encoding unavailable'))
      return 'ready'
    },
    onSample() {
      if (++n === 4) abort.abort()
    }
  })
  assert.deepEqual(sent, [
    [0, null],
    [0.2, null],
    [0.4, null],
    [0.6, 'ready']
  ])
})

for (const sport of ['basketball', 'tennis'])
  test(sport + ' · 원본 관전은 표시 버퍼를 쓰지 않고 전환·정지 후에는 새 영상에만 표시한다', async () => {
    const { courtStream } = await import('../web/court-capture.mjs')
    const mock = streamView()
    const history = sport === 'tennis'
    const crops = []
    mock.reader.region = [0.25, 0.25, 0.5, 0.5]
    const create = mock.doc.createElement
    mock.doc.createElement = () => {
      const sheet = create()
      sheet.getContext = () => ({
        drawImage(image, ...rect) {
          if (image === mock.reader.video) crops.push(rect.slice(0, 4))
          sheet.when = image.when
        }
      })
      return sheet
    }
    const stream = courtStream({ ...mock, fps: 10, smooth: () => true })
    stream.start(9, history)
    const run = (from, to) => {
      for (let i = from; i < to; i++) {
        mock.tick(i / 60)
        if (i % 6 === 2) stream.sample((i - 2) / 60)
      }
    }
    run(0, 120)
    assert.equal(mock.displays.length, 20)
    assert.ok(mock.displays.every((p) => !p.synced && p.shown == null))
    assert.equal(mock.frames.length, history ? 5 : 0)
    assert.equal(mock.callbacks.size, history ? 1 : 0)
    assert.ok(mock.shown.hidden)
    stream.setDetection(true)
    run(120, 240)
    assert.ok(mock.displays.some((p) => p.synced && p.shown >= 2 && p.shown - p.at < 0.06))
    assert.ok(crops.length > 0)
    for (const rect of crops) assert.deepEqual(rect, [480, 270, 960, 540])
    stream.setDetection(false)
    assert.equal(mock.shown.width, 0)
    assert.ok(mock.shown.hidden)
    assert.equal(mock.frames.filter((c) => c.width).length, history ? 5 : 0)
    const last = mock.shown.when
    run(240, 300)
    assert.equal(mock.shown.when, last)
    assert.equal(mock.displays.at(-1).synced, false)
    stream.pause()
    stream.setDetection(true)
    assert.equal(mock.callbacks.size, 0)
    assert.ok(mock.frames.every((c) => !c.width))
    run(360, 420)
    assert.ok(mock.shown.when >= 6)
    stream.stop()
    assert.ok(mock.shown.hidden)
    assert.equal(mock.callbacks.size, 0)
  })

test('중계 창 승인이 취소 뒤 도착하면 오디오와 영상 모두 재생 전에 해제한다', async () => {
  let approve, request, stopped = 0
  const mediaDevices = {
    getDisplayMedia(options) {
      request = options
      return new Promise((resolve) => { approve = resolve })
    }
  }
  const video = {
    ownerDocument: { defaultView: { navigator: { mediaDevices } } },
    load() {}, pause() {}, removeAttribute() {}
  }
  const reader = new Reader(video, {})
  const opening = reader.screen(() => assert.fail())
  assert.deepEqual(request, { video: true, audio: false })
  reader.stop()
  const stop = () => stopped++
  approve({ getTracks: () => [{ stop }, { stop }] })
  await opening
  assert.equal(stopped, 2)
  assert.equal(video.srcObject, null)
  assert.equal(reader.type, null)
})

test('중계 창 원본은 무음으로 재생하고 브라우저에서 연결 종료 시 모든 트랙을 해제한다', async () => {
  let stops = 0
  const track = Object.assign(new EventTarget(), { stop() { stops++ } })
  const stream = { getTracks: () => [track, { stop() { stops++ } }], getVideoTracks: () => [track] }
  const mediaDevices = { getDisplayMedia: async () => stream }
  const video = Object.assign(new EventTarget(), {
    ownerDocument: { defaultView: { navigator: { mediaDevices } } },
    load() {}, pause() {}, removeAttribute() {},
    play() {
      assert.equal(this.muted, true)
      assert.equal(this.srcObject, stream)
      this.dispatchEvent(new Event('loadeddata'))
    }
  })
  const reader = new Reader(video, {})
  await reader.screen(() => reader.stop(), { audio: true })
  assert.equal(reader.type, 'screen')
  track.dispatchEvent(new Event('ended'))
  assert.equal(stops, 2)
  assert.equal(video.srcObject, null)
  assert.equal(reader.type, null)
})
