import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { JSDOM } from 'jsdom'
import { foot, bb, web, read, moduleAt } from './fixtures.mjs'
import { createWatch } from '../web/watch.mjs'
import { watchScene } from '../web/watch-map.mjs'
import { CourtHistory } from '../web/court-analysis.mjs'
import { courtWatch } from '../web/court-watch.mjs'
import { readCourt } from '../web/court-schema.mjs'
import { renderCourt, viewAt, liveCourtMap } from '../web/court-render.mjs'

const { createCanvas } = createRequire(foot + '/index.mjs')('@napi-rs/canvas')

function mount(test, sport = 'basketball', miniature) {
  const dom = new JSDOM('<main><article><section></section></article></main>', {
    pretendToBeVisual: true,
    url: 'https://test.invalid'
  })
  const win = dom.window,
    doc = win.document
  let now = 0,
    serial = 0,
    reduced = false,
    reads = 0
  const pending = new Map()
  win.performance.now = () => now
  win.matchMedia = (query) => ({ matches: reduced && query.includes('reduce') })
  win.requestAnimationFrame = (cb) => (pending.set(++serial, cb), serial)
  win.cancelAnimationFrame = (id) => pending.delete(id)
  const canvases = new WeakMap(),
    dots = {}
  win.HTMLCanvasElement.prototype.getContext = function () {
    if (!canvases.has(this)) {
      const ctx = createCanvas(this.width, this.height).getContext('2d')
      canvases.set(this, ctx)
      const draw = ctx.drawImage.bind(ctx)
      ctx.drawImage = (other, ...args) => draw(canvases.get(other)?.canvas ?? other, ...args)
      if (this.id === 'watchCanvas') {
        const arc = ctx.arc.bind(ctx)
        ctx.arc = (x, y, ...args) => {
          if (y === 3) dots.player = x
          if (y === 6) dots.ball = x
          arc(x, y, ...args)
        }
      }
    }
    return canvases.get(this)
  }
  const watch = createWatch({
    doc,
    sport,
    miniature,
    player: doc.querySelector('article'),
    stage: doc.querySelector('section'),
    seek() {}
  })
  test.after(() => {
    watch.dispose()
    win.close()
  })
  function update(t, options = {}, patch = {}) {
    const time = Math.floor(t * 10 + 1e-6) / 10
    const players = [{ id: 1, side: 'A', label: '1', xy: [5 + time * 3, 3] }]
    const board = { time, size: [28, 15], players, ball: [6 + time * 4, 6], pins: [], trail: [] }
    const cue = {
      sport,
      t,
      at: t,
      scene: 1,
      sides: [],
      facts: [],
      tags: [],
      priority: 1,
      phase: '전개',
      board,
      ...patch
    }
    const visual = {
      time: t,
      frame: {
        scene: cue.scene,
        status: 'play',
        players: [{ id: 1, side: 'A', x: 5 + t * 3, y: 3 }],
        ball: { x: 6 + t * 4, y: 6 }
      }
    }
    watch.update(
      t,
      () => {
        reads++
        return cue
      },
      { playing: true, smooth: true, liveMap: (c) => liveCourtMap(c, visual), ...options }
    )
    if (!watch.active) watch.enter(false)
  }
  return {
    watch,
    update,
    dots,
    pending,
    doc,
    mode: (mode) => doc.querySelector('[data-watch-view=' + mode + ']').click(),
    image: (id) => canvases.get(doc.getElementById(id)).canvas.toBuffer('image/png').toString('base64'),
    get reads() {
      return reads
    },
    reduce() {
      reduced = true
    },
    tick(ms) {
      now = ms
      for (const [id, cb] of [...pending]) if (pending.delete(id)) cb(now)
    }
  }
}

for (const steps of [[15], [6], [6, 12, 7, 15, 9], [1]])
  test('실제 관전 코트 미니맵 갱신 간격 ' + steps, (t) => {
    const ui = mount(t)
    let next = 0,
      samples = 0,
      time,
      maxLag = 0
    const frames = []
    for (let i = 0; i <= 180; i++) {
      ui.tick((i * 1000) / 60)
      if (i === next) {
        time = i / 60
        ui.update(time)
        next += steps[samples++ % steps.length]
      }
      assert.ok(ui.pending.size <= 1)
      frames.push({ ...ui.dots })
      maxLag = Math.max(maxLag, time - (ui.dots.player - 5) / 3)
    }
    for (const key of ['player', 'ball']) {
      const xs = frames.map((f) => f[key])
      let still = 0,
        max = 0,
        back = 0,
        initial = 0
      for (let i = 1; i < xs.length; i++) {
        still = xs[i] === xs[i - 1] ? still + 1 : 0
        if (xs[i] === xs[0]) initial++
        else max = Math.max(max, still)
        if (xs[i] < xs[i - 1] - 1e-6) back++
      }
      const unique = new Set(xs).size
      t.diagnostic(
        JSON.stringify({
          key,
          unique,
          back,
          initialMs: Math.round(((initial + 1) * 1000) / 60),
          maxMs: Math.round(((max + 1) * 1000) / 60),
          lagMs: Math.round(maxLag * 1000),
          reads: ui.reads
        })
      )
      assert.ok(unique > 130 && back === 0 && max <= 8 && maxLag < 0.34)
      if (steps[0] === 1) assert.ok(unique === 181 && maxLag < 1e-6 && ui.reads < 50)
    }
  })

test('같은 표본을 다시 그리거나 다음 표본이 일찍 와도 표시 시각은 계속 전진한다', (t) => {
  const ui = mount(t)
  ui.update(0)
  ui.tick(200)
  ui.update(0.2)
  ui.tick(280)
  const x = ui.dots.player
  assert.ok(x > 5 && x < 5.6)
  for (let n = 0; n < 12; n++) {
    ui.update(0.2)
    ui.watch.refreshMini()
  }
  assert.equal(ui.reads, 2)
  assert.equal(ui.pending.size, 1)
  assert.equal(ui.dots.player, x)
  ui.update(0.3)
  assert.equal(ui.dots.player, x)
  ui.tick(310)
  assert.ok(ui.dots.player > x && ui.dots.player < 5.6)
  ui.tick(550)
  assert.equal(ui.dots.player, 5.9)
  assert.equal(ui.pending.size, 0)
})

test('전환과 종료가 예약을 취소하고 이미 전달된 콜백도 이전 장면을 덮어쓰지 않는다', (t) => {
  const ui = mount(t)
  for (const stop of [
    () => ui.update(0.2, {}, { scene: 2 }),
    () => ui.update(0.2, {}, { revision: 2 }),
    () => ui.update(0.2, {}, { obscured: true }),
    () => ui.update(0.2, {}, { gapped: true }),
    () => ui.update(0.2, {}, { board: null, wait: '광고' }),
    () => ui.update(0.04),
    () => ui.update(0.5),
    () => ui.update(0.1, { endLabel: '끝' }),
    () => ui.update(0.1, { smooth: false }),
    () => ui.update(0.1, { playing: false }),
    () => ui.watch.reset(),
    () => ui.watch.leave()
  ]) {
    ui.tick(0)
    ui.update(0, { discontinuity: true })
    ui.tick(100)
    ui.update(0.1)
    const [old] = ui.pending.values()
    assert.equal(ui.pending.size, 1)
    stop()
    assert.equal(ui.pending.size, 0, String(stop))
    const x = ui.dots.player
    old(120)
    assert.equal(ui.dots.player, x)
    assert.equal(ui.pending.size, 0)
  }
})

test('재생 도중 동작 줄이기를 켜면 마지막 입력에서 멈춘다', (t) => {
  const ui = mount(t)
  ui.update(0)
  ui.tick(100)
  ui.update(0.1)
  ui.reduce()
  ui.tick(130)
  assert.equal(ui.dots.player, 5.3)
  assert.equal(ui.pending.size, 0)
  ui.tick(200)
  ui.update(0.2)
  assert.equal(ui.pending.size, 0)
})

for (const sport of ['basketball', 'tennis', 'baseball'])
  test(sport + ' 리얼 3D는 동작 줄이기와 정지 상태를 반영하고 시점 변경 시 해설을 다시 읽지 않는다', (t) => {
    const calls = []
    const ui = mount(t, sport, (canvas, mode, view) => {
      calls.push({ mode, t: view.t, playing: view.playing, smooth: view.smooth })
      return '현재 위치'
    })
    ui.update(1)
    const reads = ui.reads
    ui.mode('real')
    assert.deepEqual(calls.at(-1), { mode: 'real', t: 1, playing: true, smooth: true })
    ui.mode('follow')
    ui.mode('real')
    assert.equal(ui.reads, reads)
    ui.reduce()
    ui.update(1.2)
    assert.deepEqual(calls.at(-1), { mode: 'real', t: 1.2, playing: true, smooth: false })
    ui.update(1.2, { playing: false })
    assert.deepEqual(calls.at(-1), { mode: 'real', t: 1.2, playing: false, smooth: false })
    assert.equal(ui.pending.size, 0)
  })

test('코트의 보간 중에는 새 표본의 전술 표시와 카메라 기준점을 앞당기지 않는다', () => {
  let now = 0, tick, shown
  const win = {
    performance: { now: () => now },
    requestAnimationFrame: (fn) => (tick = fn),
    cancelAnimationFrame: () => {}
  }
  const scene = watchScene(
    win,
    {},
    (canvas, mode, view) => {
      shown = view
      return '코트'
    },
    () => ({ id: 1 })
  )
  const drawTactics = () => {}
  for (const t of [1, 1.2]) {
    now = t * 1000
    const cue = { sport: 'tennis', scene: 1, t, at: t, board: { time: t, size: [23.77, 10.97] } }
    scene.show('real', { cue, t, playing: true, smooth: true, drawTactics })
  }
  tick(1300)
  assert.ok(shown.t > 1 && shown.t < 1.2)
  assert.equal(shown.drawTactics, undefined)
  tick(1400)
  assert.equal(shown.drawTactics, drawTactics)
  now = 1400
  const cue = { ...shown.cue, t: 1.4, at: 1.4, board: { ...shown.cue.board, time: 1.4 } }
  scene.show('real', { cue, t: 1.4, playing: true, smooth: true, drawTactics })
  const pending = tick
  scene.show('real', { cue, t: 1, replay: true, playing: false, smooth: false })
  pending(1500)
  assert.equal(shown.t, 1)
  assert.equal(shown.pointed, null)
  assert.equal(shown.drawTactics, undefined)
})

test('축구 킥 예시에서 자동 확대와 3D·근접 시점을 별도 해설 호출 없이 갱신한다', async (t) => {
  const record = JSON.parse(read(foot, 'kick.json'))
  const { empty } = await moduleAt(foot, 'match.mjs')
  const { soccerReader } = await moduleAt(foot, 'commentary.mjs')
  const { liveSoccerMap, watchPitch } = await moduleAt(foot, 'pitch.mjs')
  const edits = empty(),
    reader = soccerReader()
  const ui = mount(t, 'soccer', (canvas, mode, state) => watchPitch(canvas, record, edits, mode, state))
  let reads = 0
  const update = (time) => {
    ui.watch.update(
      time,
      (at) => {
        reads++
        return reader(record, edits, at)
      },
      {
        playing: true,
        live: true,
        smooth: true,
        sampleAt: time,
        liveMap: (c) => liveSoccerMap(record, edits, time, c)
      }
    )
    if (!ui.watch.active) ui.watch.enter(false)
  }
  update(2.5)
  for (const [i, mode] of ['flat', 'tilt', 'follow'].entries()) {
    if (i) ui.mode(mode)
    ui.tick(200 * (i + 1))
    update(2.6 + i / 10)
    const id = mode === 'flat' ? 'watchCanvas' : 'watchScene'
    assert.equal(ui.doc.getElementById(id).hidden, false)
    const images = new Set()
    for (let k = 0; k < 6; k++) {
      images.add(ui.image(id))
      assert.equal(ui.pending.size, 1)
      ui.tick(200 * (i + 1) + (k + 1) * 16)
    }
    assert.ok(images.size >= 5, mode + ' ' + images.size)
  }
  assert.equal(reads, 4)
  ui.watch.dispose()
  assert.equal(ui.pending.size, 0)
})

for (const file of ['court-teamtrack.json', 'court-davis.json'])
  test(file + ' 실제 코트 표본의 시점 전환', (t) => {
    const record = readCourt(JSON.parse(read(web, file)))
    const history = new CourtHistory(record)
    const opts = { playing: true, playback: true, smooth: true }
    let visual
    const ui = mount(t, record.sport, (canvas, mode, { t: at }) => {
      const view = renderCourt(canvas, history, at, {
        ...opts,
        camera: mode,
        view: at === visual.time ? visual : undefined
      })
      return view ? '코트' : null
    })
    const frames = history.frames.filter((f, i) => i % 3 === 0 && courtWatch(history, f.t, '').board)
    const index = frames.findIndex(
      (f, i) => frames[i + 2]?.scene === f.scene && frames[i + 2].t - f.t <= 0.5 && frames[i + 1].t - f.t >= 0.075
    )
    assert.ok(index >= 0)
    for (let i = 0; i < 3; i++) {
      const at = frames[index + i].t
      visual = viewAt(history, at, opts)
      ui.tick(i * 200)
      ui.watch.update(at, (t) => courtWatch(history, t, ''), {
        playing: true,
        smooth: true,
        liveMap: (c) => liveCourtMap(c, visual)
      })
      if (!i) ui.watch.enter(false)
      else {
        const before = ui.image('watchScene')
        ui.tick(i * 200 + 50)
        assert.notEqual(ui.image('watchScene') === before, true)
      }
      ui.mode(['tilt', 'follow', 'flat'][i])
    }
    assert.equal(ui.doc.getElementById('watchCanvas').hidden, false)
    assert.equal(ui.pending.size, 0)
  })

test('야구 기본 근접은 점수판과 무관하게 실제 LiveScene 표본을 지연 없이 표시한다', async (t) => {
  const { LiveScene } = await moduleAt(bb, 'park-scene.mjs')
  const { watchPark } = await moduleAt(bb, 'park-renderer.mjs')
  const live = new LiveScene({ smooth: true })
  let frame
  for (let ms = 0; ms <= 600; ms += 50)
    frame = live.update({
      ms,
      view: 'running',
      camera: { start: 0 },
      people: [{ id: 8, role: 'moving', x: 180 + ms * 0.12, y: 215, w: 33, h: 110 }],
      ball: []
    })
  const ui = mount(t, 'baseball', (canvas, mode) => watchPark(canvas, mode, frame))
  ui.update(0.6, { liveMap: null }, { board: null })
  assert.equal(ui.doc.getElementById('watchMini').dataset.camera, 'follow')
  const images = new Set()
  for (let ms = 300; ms < 450; ms += 16) {
    frame = live.present(ms)
    ui.watch.refreshMini()
    images.add(ui.image('watchScene'))
  }
  assert.ok(images.size >= 8)
  assert.equal(ui.reads, 1)
  assert.equal(ui.pending.size, 0)
  frame = live.update({ ms: 650, view: 'blocked' })
  ui.watch.refreshMini()
  assert.ok(ui.doc.getElementById('watchMap').hidden)
})

test('보정과 추적 불안정 표시를 보존하고 확인되지 않은 경로를 만들지 않는다', async () => {
  const { tweenWatchMap } = await import('../web/watch-map.mjs')
  function scene(t, patch = {}) {
    const cue = {
      sport: 'basketball',
      t,
      scene: 1,
      board: { time: t, size: [28, 15], players: [{ id: 1, side: 'A', xy: [5 + t, 3] }] }
    }
    const frame = {
      scene: 1,
      status: 'play',
      attack: 1,
      players: [{ id: 1, side: 'A', x: 5 + t, y: 3, ...patch }],
      ball: { x: 7 + t, y: 6, ...patch }
    }
    return { ...cue, board: liveCourtMap(cue, { time: t, frame }) }
  }
  const a = scene(0),
    b = scene(0.2)
  const initial = structuredClone([a, b])
  const mid = tweenWatchMap(a, b, 0.5)
  assert.deepEqual(mid.players[0].xy, [5.1, 3])
  assert.deepEqual(mid.ball, [7.1, 6])
  assert.deepEqual([a, b], initial)
  for (const patch of [{ corrected: true }, { unstable: true }, { estimated: true }]) {
    const end = scene(0.2, patch)
    assert.deepEqual(tweenWatchMap(a, end, 0.5), end.board)
  }
  const switched = { ...b, board: { ...b.board, attack: -1 } }
  assert.equal(tweenWatchMap(a, switched, 0.5), switched.board)
})

test('근접에서 2D로 바꿀 때 직전 관측을 잠깐만 남기고 표시 시각으로 연장하지 않는다', (t) => {
  const ui = mount(t, 'basketball', (_, mode, { cue }) => (cue.board ? '코트' : null))
  ui.update(0.09)
  ui.mode('follow')
  const wait = { soft: true, wait: '선수 위치 미확인', board: null }
  ui.update(0.2, {}, wait)
  ui.mode('flat')
  assert.equal(ui.doc.getElementById('watchMap').hidden, false)
  assert.match(ui.doc.getElementById('watchMapCaption').textContent, /직전/)
  ui.update(0.28, {}, wait)
  assert.equal(ui.doc.getElementById('watchMap').hidden, true)
})

test('저속 축구에서 표시용 확대도 원래 두 구도 사이로 움직인다', async () => {
  const { watchRadar } = await import('../web/watch-map.mjs')
  const canvas = createCanvas(456, 296)
  const ctx = canvas.getContext('2d')
  const translate = ctx.translate.bind(ctx)
  let offset,
    pending,
    now = 0
  ctx.translate = (x, y) => {
    if (y !== 0) offset = x
    translate(x, y)
  }
  const radar = watchRadar(
    {
      performance: { now: () => now },
      requestAnimationFrame(cb) {
        pending = cb
        return 1
      },
      cancelAnimationFrame() {
        pending = null
      }
    },
    canvas
  )
  function send(time) {
    now = time * 1000
    const players = Array.from({ length: 8 }, (_, id) => ({
      id,
      side: id % 2 ? 'H' : 'A',
      xy: [15 + id * 3 + time * 10, 25 + id]
    }))
    const observedBoard = { players, time, size: [105, 68], ball: [25 + time * 10, 28] }
    radar({ t: time, scene: 1, sport: 'soccer', sides: [], board: { ...observedBoard, observedBoard } }, true)
  }
  send(0)
  const start = offset
  send(0.2)
  assert.equal(offset, start)
  pending(300)
  const mid = offset
  pending(400)
  assert.ok(start > mid && mid > offset, JSON.stringify({ start, mid, offset }))
})
