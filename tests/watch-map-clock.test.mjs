import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { JSDOM } from 'jsdom'
import { foot, bb, web, read, moduleAt } from './fixtures.mjs'
import { createWatch } from '../web/watch.mjs'
import { watchScene } from '../web/watch-map.mjs'
import { CourtHistory } from '../web/court-analysis.mjs'
import { courtMiniOptions, mountCourt } from '../web/court-app.mjs'
import { perspective } from '../web/court-camera.mjs'
import { courtWatch } from '../web/court-watch.mjs'
import { readCourt } from '../web/court-schema.mjs'
import { renderCourt, viewAt, liveCourtMap } from '../web/court-render.mjs'

const { createCanvas } = createRequire(foot + '/index.mjs')('@napi-rs/canvas')

function canvasContexts(win) {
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
  return { canvases, dots }
}

function mount(test, sport = 'basketball', miniature, reduced = false) {
  const dom = new JSDOM('<main><article><section></section></article></main>', {
    pretendToBeVisual: true,
    url: 'https://test.invalid'
  })
  const win = dom.window,
    doc = win.document
  let now = 0,
    serial = 0,
    reads = 0
  const pending = new Map()
  win.performance.now = () => now
  win.matchMedia = (query) => ({ matches: reduced && query.includes('reduce') })
  win.requestAnimationFrame = (cb) => (pending.set(++serial, cb), serial)
  win.cancelAnimationFrame = (id) => pending.delete(id)
  const { canvases, dots } = canvasContexts(win)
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

for (const sport of ['basketball', 'tennis'])
  test(sport + ' 입체 관전은 3D로 시작하고 동작 줄이기와 직접 선택을 존중한다', (t) => {
    for (const reduced of [false, true]) {
      const ui = mount(t, sport, () => '코트', reduced)
      const selected = () => ui.doc.querySelector('[data-watch-view][aria-pressed=true]').dataset.watchView
      ui.update(1)
      assert.equal(selected(), reduced ? 'flat' : 'tilt')
      ui.mode('flat')
      ui.update(2)
      assert.equal(selected(), 'flat')
      assert.ok(!ui.doc.getElementById('watchCanvas').hidden)
      ui.mode('real')
      ui.watch.leave()
      ui.watch.enter(false)
      assert.equal(selected(), 'real')
    }
    const fallback = mount(t, sport)
    fallback.update(1)
    assert.equal(fallback.doc.getElementById('watchMini').dataset.camera, 'flat')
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

test('코트에서 같은 해설의 후속 표본이 먼저 와도 표시 시각에 확인된 전술만 보여 준다', () => {
  let now = 0, tick, shown
  const win = {
    performance: { now: () => now },
    requestAnimationFrame: (fn) => (tick = fn),
    cancelAnimationFrame: () => {}
  }
  const scene = watchScene(win, {}, (_, mode, view) => (shown = view), () => ({ id: 1 }))
  const old = () => {}, next = () => {}
  function update(t, at, known, drawTactics) {
    now = t * 1000
    const cue = { sport: 'basketball', scene: 1, key: 'pass', t, at, known, board: { time: at, size: [28, 15] } }
    scene.show('tilt', { cue, t, playing: true, smooth: true, drawTactics })
  }
  update(1, 1, 1, old)
  update(1.2, 1.15, 1.2, next)
  tick(1250)
  update(1.25, 1.15, 1.2, next)
  tick(1350)
  assert.ok(shown.t >= 1.15 && shown.t < 1.2)
  assert.equal(shown.drawTactics, old)
  assert.equal(shown.pointed, null)
  tick(1450)
  assert.equal(shown.drawTactics, next)
  assert.equal(shown.pointed.id, 1)
})

test('코트의 장면 변경·공백·정지·시점 전환·숨김은 예약된 입체 화면을 취소한다', (t) => {
  let calls = 0
  const ui = mount(t, 'basketball', () => {
    calls++
    return '코트'
  })
  const frame = (t, scene = 1) => ({ t, scene, status: 'play' })
  for (const stop of [
    () => ui.update(1.14, { courtFrame: frame(1.14, 2) }, { scene: 2 }),
    () => ui.update(1.1, { courtFrame: { ...frame(1.1), attack: 'A' } }),
    () => ui.update(1.2, { courtFrame: frame(0.6) }),
    () => ui.update(1.2, { courtFrame: frame(1.2) }, { gapped: true }),
    () => ui.update(0.5),
    () => ui.update(1.1, { playing: false }),
    () => ui.update(1.2, { smooth: false }),
    () => ui.mode('follow'),
    () => ui.mode('flat'),
    () => ui.watch.leave()
  ]) {
    ui.tick(0)
    ui.update(1, { courtFrame: frame(1), discontinuity: true })
    ui.mode('real')
    ui.tick(100)
    ui.update(1.1, { courtFrame: frame(1.1) })
    const [stale] = ui.pending.values()
    assert.equal(ui.pending.size, 1)
    stop()
    const after = calls
    stale(150)
    assert.equal(calls, after)
    assert.equal(ui.pending.size, 0)
  }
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

for (const [file, start, count] of [['court-teamtrack.json', 1, 391], ['court-davis.json', 0.1, 301]]) {
  test(file + ' 관측 직전에는 공을 숨기고 미보정 영상은 화면 기준 근접만 허용한다', () => {
    const record = readCourt(JSON.parse(read(web, file)))
    for (const screen of [false, true]) {
      const frames = screen ? record.frames.map(f => ({ ...f, status: 'unmapped' })) : record.frames
      const history = new CourtHistory({ ...record, frames })
      const i = history.frames.findIndex((f, i, rows) => i && f.ball && !rows[i-1].ball && rows[i-1].players.length)
      assert.ok(i > 0)
      const at = history.frames[i].t
      const options = { playing: true, smooth: true, playback: true, camera: screen ? 'follow' : 'real', screen }
      const before = at - 1e-8
      const visual = viewAt(history, before, options)
      const settings = courtMiniOptions(history, before, visual, options)
      assert.equal(settings.view.frame.ball, null)
      assert.equal(settings.view.index, i - 1)
      assert.equal(courtMiniOptions(history, at, visual, options), null)
      const current = viewAt(history, at, options)
      assert.ok(courtMiniOptions(history, at, current, options).view.frame.ball)
      if (screen) for (const camera of ['tilt', 'real'])
        assert.equal(courtMiniOptions(history, at, current, { ...options, camera }), null)
    }
  })

  test(file + ' 실제 관전 앱에서 3D로 시작하고 정지한 세 시점의 구도와 공을 유지한다', async (t) => {
    const data = JSON.parse(read(web, file))
    const win = new JSDOM(read(web, 'court.html'), { pretendToBeVisual: true, url: 'https://test.invalid' }).window
    canvasContexts(win)
    const doc = win.document
    const get = (id) => doc.getElementById(id)
    const pending = new Map()
    let now = 0, serial = 0, reduced = false
    win.matchMedia = (query) => ({ matches: reduced && query.includes('reduce') })
    win.performance.now = () => now
    win.requestAnimationFrame = (cb) => (pending.set(++serial, cb), serial)
    win.cancelAnimationFrame = (id) => pending.delete(id)
    win.HTMLMediaElement.prototype.pause = win.HTMLMediaElement.prototype.load = () => {}
    const at = data.sport === 'basketball' ? 6.25 : 0.1
    const app = mountCourt(doc, { sport: data.sport, data, t: at })
    t.after(() => {
      app.dispose()
      win.close()
    })
    await app.ready
    app.watch(true)
    assert.equal(get('watchMini').dataset.rendering, 'tilt')
    const level = get('watchLevel') || get('watchHudLevel')
    level.value = 'off'
    level.dispatchEvent(new win.Event('change'))
    const mode = (camera) => doc.querySelector('[data-watch-view=' + camera + ']').click()
    const seek = (time) => {
      get('timebar').value = time
      get('timebar').dispatchEvent(new win.Event('input'))
    }
    const scene = get('watchScene').getContext('2d').canvas
    const expected = doc.createElement('canvas')
    expected.width = scene.width
    expected.height = scene.height
    const history = new CourtHistory(readCourt(data))
    const view = viewAt(history, at, { playing: true, smooth: true, playback: true })
    assert.ok(view.frame.ball?.aerial)
    function advance() {
      get('play').click()
      for (let i = 0; i < 12; i++) {
        now += 1000 / 60
        for (const [id, fn] of [...pending]) if (pending.delete(id)) fn(now)
      }
      return Buffer.from(scene.data())
    }
    for (const camera of ['tilt', 'follow', 'real']) {
      seek(at)
      mode(camera)
      const first = Buffer.from(scene.data())
      renderCourt(expected, history, at, { view, camera, playing: false, smooth: true, playback: true })
      assert.ok(first.equals(expected.getContext('2d').canvas.data()), camera + ' initial')
      const moving = advance()
      assert.ok(!first.equals(moving))
      get('play').click()
      assert.equal(get('watchMini').dataset.rendering, camera)
      assert.ok(moving.equals(scene.data()), camera + ' pause')
      assert.equal(pending.size, 0)
      win.dispatchEvent(new win.Event('resize'))
      assert.ok(moving.equals(scene.data()), camera + ' paused layout')

      // Leaving the scene must invalidate both the picture and its camera.
      if (camera === 'tilt') {
        app.watch(false)
        app.watch(true)
      } else if (camera === 'follow') {
        mode('flat')
        mode(camera)
      } else {
        const stopped = get('timebar').value
        seek(at)
        seek(stopped)
      }
      const fresh = Buffer.from(scene.data())
      assert.ok(!moving.equals(fresh), camera + ' invalidation')
      const other = camera === 'follow' ? 'tilt' : 'follow'
      mode(other)
      assert.ok(!fresh.equals(scene.data()), camera + ' switch')
      mode(camera)
      assert.ok(fresh.equals(scene.data()), camera + ' return')
      seek(at)
      assert.ok(first.equals(scene.data()), camera + ' seek')
    }

    mode('follow')
    const beforeHide = advance()
    get('play').click()
    get('watchMapToggle').click()
    assert.ok(get('watchScene').hidden)
    get('watchMapToggle').click()
    assert.ok(!beforeHide.equals(scene.data()))
    const beforeReduce = advance()
    reduced = true
    get('play').click()
    assert.ok(!beforeReduce.equals(scene.data()))
    assert.equal(pending.size, 0)
  })

  test(file + ' 리얼 시점은 재생과 정지에서 같은 높이를 쓰고 공이 없는 순간에는 경로도 비운다', (t) => {
    const history = new CourtHistory(readCourt(JSON.parse(read(web, file))))
    const options = { playing: true, playback: true, smooth: true }
    let aerial = 0, gaps = 0, zoom = 0, priorCamera
    for (let i = 0; i < history.record.duration * 60; i++) {
      const time = i / 60
      const visual = viewAt(history, time, options)
      const sample = history.frames[visual.index]
      const settings = courtMiniOptions(history, time, visual, { ...options, camera: 'real', priorCamera })
      const live = settings?.view
      if (!live) {
        priorCamera = null
        assert.ok(!sample || sample.status !== 'play' || sample.t > time || !(sample.players.length || sample.ball))
        continue
      }
      const chart = perspective(history.record.sport, 684, 444, live, settings)
      if (priorCamera?.scene === chart.scene) zoom = Math.max(zoom, Math.abs(chart.scale / priorCamera.scale - 1))
      priorCamera = chart
      const paused = courtMiniOptions(history, time, viewAt(history, time), {
        ...options, camera: 'real', playing: false, priorCamera
      }).view
      assert.deepEqual(paused.frame.ball, live.frame.ball)
      if (!sample.ball) {
        if (visual.frame.ball) gaps++
        assert.equal(live.frame.ball, null)
        assert.deepEqual(live.track, [])
      } else {
        assert.equal(live.frame.ball, visual.frame.ball)
        if (live.frame.ball?.aerial) {
          aerial++
          assert.ok(Number.isFinite(live.frame.ball.z))
          const p = chart.project(live.frame.ball, live.frame.ball.z)
          assert.ok(p.x >= 0 && p.x < 684 && p.y >= 0 && p.y < 444)
        }
      }
    }
    t.diagnostic(JSON.stringify({ aerial, gaps, zoom }))
    assert.ok(zoom < 0.04)
    assert.ok(aerial > 100 && gaps > 0)
  })

  test(file + ' 15Hz 코트는 해설 사이에도 60Hz로 그리며 다른 주기에도 시각이 역행하지 않는다', (t) => {
    const history = new CourtHistory(readCourt(JSON.parse(read(web, file))))
    const options = { playing: true, smooth: true, playback: true }
    for (const steps of [[4], [15], [10], [4, 8, 3, 7, 6], [1]]) {
      let visual, shown, next = 0, reads = 0, inputs = 0, changes = 0, prior, pixels
      const measurePixels = steps.length === 1 && steps[0] === 4
      const small = createCanvas(134, 87).getContext('2d')
      const ui = mount(t, history.record.sport, (canvas, mode, state) => {
        const settings = courtMiniOptions(history, state.t, visual, { ...options, camera: mode, priorCamera: prior })
        const view = settings?.view
        assert.ok(view && state.t <= visual.time)
        shown = view.time
        if (measurePixels) {
          const scene = renderCourt(canvas, history, shown, settings)
          prior = scene.chart
          small.drawImage(canvas.getContext('2d').canvas, 0, 0, 134, 87)
        }
        return '코트'
      })
      let previous = -1
      for (let i = 0; i < count; i++) {
        ui.tick(i * 1000 / 60)
        if (i === next) {
          const time = start + i / 60
          next += steps[inputs++ % steps.length]
          visual = viewAt(history, time, options)
          ui.watch.update(time, (at) => {
            reads++
            return courtWatch(history, at, '')
          }, { ...options, courtFrame: visual.frame, liveMap: (cue) => liveCourtMap(cue, visual) })
          if (!i) {
            ui.watch.enter(false)
            ui.mode('real')
          }
        }
        assert.ok(shown >= previous - 1e-7 && shown <= visual.time)
        const image = measurePixels && small.canvas.data()
        if (measurePixels ? !pixels || !image.equals(pixels) : shown > previous + 1e-7) changes++
        if (measurePixels) pixels = Buffer.from(image)
        previous = shown
      }
      t.diagnostic(JSON.stringify({ steps, inputs, reads, changes, count }))
      assert.ok(changes >= count - Math.max(...steps) - 3)
      assert.ok(reads <= inputs)
      if (measurePixels) assert.equal(reads, Math.ceil(inputs / 2))
    }
  })
}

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

async function baseballGap(t, example = 'practice') {
  const { watchParkAt } = await moduleAt(bb, 'park-renderer.mjs')
  const { diamondWatch } = await moduleAt(bb, 'diamond-watch.mjs')
  const { watchExamples } = await moduleAt(bb, 'watch-examples.mjs')
  const read = diamondWatch(watchExamples[example])
  let reader = read, sequence = 1, drawn
  const ui = mount(t, 'baseball', (canvas, mode, view) => {
    // Capture the renderer's first layer independently of the waiting view.
    const ctx = canvas.getContext('2d')
    const draw = ctx.drawImage
    ctx.drawImage = (image, ...args) => {
      drawn ??= image
      draw(image, ...args)
    }
    drawn = null
    try {
      return watchParkAt(canvas, mode, reader, view, sequence) || false
    } finally {
      ctx.drawImage = draw
    }
  })
  const get = name => ui.doc.getElementById('watch' + name)
  const pixels = node => {
    const small = createCanvas(150, 97)
    small.getContext('2d').drawImage(node.getContext('2d').canvas, 0, 0, 150, 97)
    return small.toBuffer('image/png')
  }
  return {
    ...ui, get, pixels, read,
    floor: () => drawn,
    background: () => get('MiniWait').querySelector('canvas'),
    changeSource(next) { reader = next },
    seek() { sequence++ },
    show(time, options = {}, patch = {}) {
      ui.update(time, { liveMap: null, force: true, ...options }, { ...read(time), ...patch })
    }
  }
}

for (const mode of ['follow', 'tilt', 'real']) {
  test('MS-64 · ' + mode + ' 첫발 공백에는 직전 바닥만 보이고 관측 즉시 복귀한다', async t => {
    const ui = await baseballGap(t)
    ui.show(6.35)
    ui.mode(mode)
    const scene = ui.get('Scene')
    for (const [before, start, end, next] of [
      [6.4, 6.416, 6.466, 6.483],
      [7.066, 7.083, 7.366, 7.383],
      [8.466, 8.483, 8.616, 8.633]
    ]) {
      ui.show(before)
      const floor = ui.floor()
      const clean = ui.pixels(floor)
      assert.notDeepEqual(clean, ui.pixels(scene))
      for (const time of [start, end]) {
        ui.show(time)
        assert.ok(ui.get('Map').hidden && !ui.get('MiniWait').hidden)
        assert.equal(ui.get('MapCaption').textContent, '')
        assert.equal(ui.get('MiniState').textContent, '다음 장면 기다리는 중')
        assert.equal(ui.background(), floor)
        assert.equal(floor.getAttribute('aria-hidden'), 'true')
        assert.deepEqual(ui.pixels(floor), clean)
        assert.ok(!scene.getContext('2d').getImageData(0, 0, scene.width, scene.height).data.some(Boolean))
      }
      ui.show(next)
      assert.equal(ui.background(), null)
      assert.ok(!ui.get('Map').hidden && ui.get('MiniWait').hidden)
      assert.notDeepEqual(ui.pixels(scene), clean)
    }
  })
}

test('MS-64 · 같은 빈 표본을 다시 그려도 매체 시각과 실제 시간 모두 대기를 제한한다', async t => {
  const ui = await baseballGap(t)
  const win = ui.doc.defaultView
  const timers = new Map()
  let serial = 0
  win.setTimeout = (fn, ms) => (timers.set(++serial, {fn, ms}), serial)
  win.clearTimeout = id => timers.delete(id)
  ui.show(7.05)
  ui.show(7.1)
  assert.ok(ui.background())
  const timer = serial
  ui.tick(220)
  ui.watch.refreshMini()
  assert.equal(serial, timer)
  assert.ok(timers.get(timer).ms <= 330)
  timers.get(timer).fn()
  assert.equal(ui.background(), null)
  ui.watch.refreshMini()
  assert.equal(ui.background(), null)
  ui.show(7.04)
  ui.show(7.1)
  assert.ok(ui.background())
  ui.show(7.36)
  assert.equal(ui.get('MiniWait').hidden, false)
  assert.equal(ui.background(), null)
  assert.ok(!timers.has(serial))
  ui.show(7.05)
  ui.tick(600)
  ui.show(7.1)
  assert.equal(ui.background(), null)
})

test('MS-64 · 조작·가림·원본 변경·투구 대기는 장식보다 우선한다', async t => {
  const ui = await baseballGap(t)
  for (const [options, patch] of [
    [{playing: false}], [{live: true}], [{discontinuity: true}], [{smooth: false}], [{seekable: false}],
    [{}, {wait: '광고'}], [{}, {wait: '카메라 전환'}], [{}, {wait: '다음 동작 대기'}],
    [{}, {obscured: true}], [{}, {currentPitch: {}}], [{}, {reviewBreak: 'pitch/1'}], [{}, {scene: 2}],
    [{}, {matchToken: 'changed'}], [{}, {verdict: 'reject'}], [{}, {known: 7.2}]
  ]) {
    ui.show(7.05)
    ui.show(7.1)
    assert.ok(ui.background())
    ui.show(7.12, options, patch)
    assert.equal(ui.background(), null)
    if (patch?.wait === '광고') assert.equal(ui.get('MiniState').textContent, '광고')
  }
  for (const change of [
    () => ui.seek(),
    () => ui.changeSource({frame: ui.read.frame}),
    () => ui.changeSource({frame: () => null}),
    () => ui.changeSource(null),
    () => ui.mode('real'),
    () => ui.reduce()
  ]) {
    ui.changeSource(ui.read)
    ui.show(7.05)
    ui.show(7.1)
    assert.ok(ui.background())
    change()
    ui.show(7.12)
    assert.equal(ui.background(), null)
  }
  const pitch = await baseballGap(t, 'pitching')
  pitch.show(3.8)
  pitch.show(3.85)
  assert.equal(pitch.background(), null)
  assert.ok(!pitch.get('MiniWait').hidden)
})

async function directSoccer(t, mode, sparse = false, patch, fps = 6) {
  const { transitionDemo } = await moduleAt(foot, 'transition-demo.mjs')
  const { empty } = await moduleAt(foot, 'match.mjs')
  const { soccerReader } = await moduleAt(foot, 'commentary.mjs')
  const { liveSoccerMap, sparsePicture, watchPitch } = await moduleAt(foot, 'pitch.mjs')
  const { liveMiniSamples } = await moduleAt(foot, 'screen.mjs')
  function reader() {
    const read = soccerReader()
    if (!patch) return read
    return (record, edits, at, focus) => ({ ...read(record, edits, at, focus), ...patch(Math.round(at * fps)) })
  }
  const record = transitionDemo(),
    edits = empty(),
    read = reader(),
    samples = liveMiniSamples(reader, liveSoccerMap, sparsePicture)
  record.info.source = 'screen'
  record.fps = fps
  record.events = []
  const frames = record.frames.slice(10, 35).map((f, i) => ({ ...f, t: i / fps }))
  if (sparse) {
    delete record.projection
    delete record.exercise
    record.info.sampleWidth = 960
    record.info.sampleHeight = 540
    for (const [i, f] of frames.entries()) {
      const x = 180 + (i % 2) * 30
      Object.assign(f, {
        map: false,
        calibrated: false,
        owner: 1,
        p: [[1, 'H', 'player', x - 10, 120, x + 10, 180]],
        b: i ? [] : [360, 300, 0.8, 'expert']
      })
    }
  }
  record.frames = []
  let view,
    circles,
    shown,
    reads = 0
  const ui = mount(t, 'soccer', (canvas, mode, state) => {
    shown = state.t
    view = state
    if (!sparse) return watchPitch(canvas, record, edits, mode, state)
    circles = []
    const ctx = canvas.getContext('2d'),
      arc = ctx.arc
    ctx.arc = (x, y, ...args) => {
      circles.push([x, y])
      arc.call(ctx, x, y, ...args)
    }
    try {
      return watchPitch(canvas, record, edits, mode, state)
    } finally {
      ctx.arc = arc
    }
  })
  function send(index, options = {}) {
    record.frames.push(...frames.slice(record.frames.length, index + 1))
    const time = frames[index].t
    ui.watch.update(
      time,
      (at, focus) => {
        reads++
        return read(record, edits, at, focus)
      },
      {
        force: true,
        playing: true,
        live: true,
        smooth: true,
        sampleAt: time,
        soccerField: frames[index].state === 'play' && frames[index].map === true,
        soccerScene: frames[index].scene,
        miniSamples: (a, b, focus) => samples(record, edits, focus, a, b),
        liveMap: (c) => liveSoccerMap(record, edits, time, c),
        ...options
      }
    )
    if (!ui.watch.active) ui.watch.enter(false)
  }
  send(0)
  // Image-space motion remains available through the diagnostics preference.
  if (sparse) {
    assert.ok(ui.doc.getElementById('watchMini').hidden)
    ui.doc.getElementById('watchLayoutStatus').click()
  }
  if (mode !== 'flat') ui.mode(mode)
  return {
    ...ui,
    frames,
    edits,
    send,
    view: () => view,
    circles: () => circles,
    shown: () => shown,
    calls: () => reads
  }
}

for (const mode of ['flat', 'tilt', 'follow', 'real']) {
  test('MS-74 · ' + mode + ' 중계 묶음 수신과 같은 시각 갱신', async (t) => {
    const ui = await directSoccer(t, mode)
    const id = mode === 'flat' ? 'watchCanvas' : 'watchScene'
    ui.tick(320)
    ui.send(2)
    const calls = ui.calls()
    const images = new Set()
    for (let i = 1; i <= 6; i++) {
      ui.tick(320 + i * 40)
      images.add(ui.image(id))
      if (mode !== 'flat') assert.ok(Math.abs(ui.shown() - i * 0.04) < 0.001)
      if (i === 2) ui.send(2)
    }
    assert.equal(ui.calls(), calls + 1)
    assert.ok(images.size >= 5, String(images.size))
    ui.tick(635)
    ui.send(5)
    ui.tick(735)
    if (mode !== 'flat') assert.ok(Math.abs(ui.shown() - 0.415) < 0.001)
    assert.equal(ui.pending.size, 1)
    ui.send(5, { playing: false, miniSamples: null })
    assert.equal(ui.pending.size, 0)
    const stopped = ui.image(id)
    ui.tick(1400)
    assert.equal(ui.image(id), stopped)
  })
}

test('MS-74 · 단발, 늦은 응답, 중간 표본 단절, 동작 줄이기', async (t) => {
  const ui = await directSoccer(t, 'tilt')
  ui.tick(420)
  ui.send(1)
  ui.tick(500)
  assert.ok(Math.abs(ui.shown() - 0.08) < 0.001)
  ui.tick(1700)
  ui.send(3)
  assert.equal(ui.shown(), 0.5)
  let i = 3
  for (const patch of [
    { scene: 2 },
    { period: 2 },
    { state: 'gap' },
    { calibrated: false },
    { map: false },
    { t: 15 / 6 }
  ]) {
    Object.assign(ui.frames[i + 1], patch)
    i += 2
    ui.tick(1700 + i * 170)
    ui.send(i)
    assert.equal(ui.shown(), i / 6)
    assert.equal(ui.pending.size, 0)
  }
  ui.edits.skip = [[2.55, 2.6]]
  ui.send(17)
  assert.equal(ui.shown(), 17 / 6)
  ui.reduce()
  ui.send(19)
  assert.equal(ui.shown(), 19 / 6)
  assert.equal(ui.pending.size, 0)
})

for (const mode of ['flat', 'real']) {
  test('MS-74 · ' + mode + ' 누락 표본과 관전 종료', async (t) => {
    const ui = await directSoccer(t, mode)
    ui.frames.splice(1, 1)
    ui.tick(320)
    ui.send(1)
    assert.equal(ui.pending.size, 0)
    ui.tick(640)
    ui.send(3)
    assert.equal(ui.pending.size, 1)
    await ui.watch.leave()
    assert.equal(ui.pending.size, 0)
  })
}

for (const mode of ['tilt', 'flat']) {
  test('MS-74 · ' + mode + ' 기준점 부족은 관측한 선수만 왕복하고 공과 해설을 추정하지 않는다', async (t) => {
    const ui = await directSoccer(t, mode, true)
    ui.tick(320)
    ui.send(2)
    const calls = ui.calls()
    ui.tick(320 + 1000 / 12)
    const { cue, pointed, drawTactics } = ui.view()
    assert.equal(cue.wait, '경기장 기준점 부족')
    assert.ok(!cue.board && !pointed && !drawTactics)
    assert.match(ui.doc.getElementById('watchMapCaption').textContent, /화면 위치.*거리 미측정/)
    assert.deepEqual(ui.circles(), [
      [3.25, 3],
      [6, 5]
    ])
    ui.tick(320 + 1000 / 6)
    assert.deepEqual(ui.circles(), [[3.5, 3]])
    ui.tick(570)
    assert.deepEqual(ui.circles(), [[3.25, 3]])
    assert.equal(ui.calls(), calls)
    ui.send(2)
    assert.deepEqual(ui.circles(), [[3.25, 3]])
    ui.reduce()
    ui.send(2)
    assert.equal(ui.pending.size, 0)
    assert.deepEqual(ui.circles(), [[3, 3]])
  })
}

test('MS-74 · 화면 추적 불연속과 가려진 중간 표본은 이어 그리지 않는다', async (t) => {
  const ui = await directSoccer(t, 'flat', true)
  let i = 0
  for (const patch of [{ scene: 2 }, { state: 'close' }, { map: true }, { p: [] }]) {
    Object.assign(ui.frames[i + 1], patch)
    i += 2
    ui.tick(i * 170)
    ui.send(i)
    assert.equal(ui.pending.size, 0)
    assert.equal(ui.shown(), i / 6)
  }
  for (const patch of [
    [2, 'H', 'player', 200, 120, 220, 180],
    [1, 'H', 'player', 700, 120, 720, 180],
    [1, 'A', 'player', 200, 120, 220, 180],
    [1, 'H', 'keeper', 200, 120, 220, 180]
  ]) {
    ui.frames[i + 1].p = [patch]
    i += 2
    ui.tick(i * 170)
    ui.send(i)
    ui.tick(i * 170 + 80)
    assert.deepEqual(ui.circles(), [[3, 3]])
  }
  ui.edits.skip = [[2.7, 2.75]]
  ui.tick(3060)
  ui.send(18)
  assert.equal(ui.pending.size, 0)
  ui.tick(3400)
  ui.send(20, { miniSamples: null })
  assert.equal(ui.pending.size, 0)
})

test('MS-74 · 기준점 복귀와 재소실 시 이전 화면 예약을 취소한다', async (t) => {
  const ui = await directSoccer(t, 'tilt', true)
  ui.tick(320)
  ui.send(2)
  ui.tick(390)
  assert.equal(ui.pending.size, 1)
  const { transitionDemo } = await moduleAt(foot, 'transition-demo.mjs')
  const field = transitionDemo().frames[10]
  ui.frames[3] = { ...field, t: 0.5 }
  ui.send(3)
  assert.ok(ui.view().cue.board && !ui.view().cue.board.screen)
  assert.equal(ui.pending.size, 0)
  ui.tick(640)
  ui.send(4)
  assert.equal(ui.shown(), 4 / 6)
  assert.equal(ui.pending.size, 0)
  assert.equal(ui.view().cue.wait, '경기장 기준점 부족')
  ui.tick(970)
  ui.send(6)
  assert.equal(ui.pending.size, 1)
  await ui.watch.leave()
  assert.equal(ui.pending.size, 0)
})

for (const mode of ['flat', 'tilt', 'follow', 'real', 'screen']) {
  test('MS-76 · ' + mode + ' 빈 응답 뒤 네 장을 순서대로 그리고 관측 끝에서 멈춘다', async (t) => {
    const ui = await directSoccer(t, mode === 'screen' ? 'flat' : mode, mode === 'screen')
    const id = mode === 'flat' ? 'watchCanvas' : 'watchScene'
    ui.tick(330)
    ui.send(2)
    ui.tick(660)
    ui.send(2)
    ui.tick(820)
    ui.send(6)
    const calls = ui.calls()
    const images = new Set()
    let prior = 2 / 6
    for (let ms = 840; ms <= 1600; ms += 20) {
      ui.tick(ms)
      if (ms % 80 === 0) images.add(ui.image(id))
      if (mode !== 'flat') {
        const at = ui.shown()
        assert.ok(at >= prior - 1e-8 && at <= 1 && at - prior <= 0.03)
        prior = at
      }
    }
    assert.ok(images.size >= (mode === 'screen' ? 3 : 6))
    assert.equal(ui.calls(), calls)
    assert.equal(ui.pending.size, 0)
    if (mode !== 'flat') assert.equal(ui.shown(), 1)
    if (mode === 'screen') assert.ok(!ui.view().cue.board)
  })
}

test('MS-76 · 네 장 중 어느 지점이든 전환이 있거나 다섯 장 이상이면 즉시 최신 화면으로 전환한다', async (t) => {
  const ui = await directSoccer(t, 'tilt')
  for (const [index, patch] of [
    [1, { scene: 2 }],
    [6, { period: 2 }],
    [11, { state: 'gap' }]
  ]) {
    Object.assign(ui.frames[index], patch)
    const end = Math.ceil(index / 4) * 4
    ui.tick(end * 165)
    ui.send(end)
    assert.equal(ui.shown(), end / 6)
    assert.equal(ui.pending.size, 0)
  }
  ui.tick(2800)
  ui.send(17)
  assert.equal(ui.shown(), 17 / 6)
  assert.equal(ui.pending.size, 0)
})

test('MS-76 · 연속 수신에서 마지막 화면과 조회 사이의 시간이 누적되지 않는다', async () => {
  const { miniClock } = await import('../web/watch-motion.mjs')
  let now = 0,
    pending,
    shown = 0
  const clock = miniClock(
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
    {}
  )
  clock.present(0, 0, () => {}, false)
  for (let n = 1; n <= 180; n++) {
    now = (n * 1000) / 3
    const head = n / 3
    clock.present(
      head,
      1 / 3,
      (f) => {
        shown = (n - 1 + f) / 3
      },
      true
    )
    for (let i = 1; i <= 20; i++) {
      const prior = shown
      pending?.(now + (i * 1000) / 60 - 8)
      assert.ok(shown >= prior && shown <= head && shown - prior < 0.025)
    }
    assert.ok(head - shown < 0.1)
  }
  pending?.(now + 1000)
  assert.equal(shown, 60)
})

for (const [hz, interval, delay, delta = 1 / 3] of [
  [60, 1000 / 3, 4],
  [60, 330, 4],
  [24, 1000 / 3, 4],
  [24, 330, 4],
  [24, 1000 / 3, 12],
  [24, 330, 12],
  [24, 1000 / 3, 16],
  [24, 330, 16],
  [30, 1000 / 3, 8],
  [60, 250, 4, 0.25],
  [60, 300, 4, 0.3]
]) {
  test(`MS-76/77 · 화면 갱신 직전에 도착한 묶음도 다음 ${hz}Hz 틱을 잃지 않는다 · ${interval}ms 수신, ${delay}ms 지연`, async () => {
    const { miniClock } = await import('../web/watch-motion.mjs')
    let now = 0,
      pending,
      shown = 0,
      head = 0,
      batch = 1
    const clock = miniClock(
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
      {}
    )
    clock.present(0, 0, () => {})
    for (let tick = 1; tick < 60 * hz; tick++) {
      const wall = (tick * 1000) / hz
      const prior = shown
      if (batch * interval <= wall + 1e-6) {
        now = batch * interval
        const start = head
        head = batch++ * delta
        clock.present(
          head,
          delta,
          (f) => {
            shown = start + f * delta
          },
          true
        )
        assert.ok(Math.abs(shown - prior) < 1e-8)
      }
      now = wall
      const frame = pending
      pending = null
      frame?.(wall - delay)
      assert.ok(shown >= prior - 1e-8 && shown <= head + 1e-8)
      if (wall >= 2000) {
        const rate = (shown - prior) * hz
        assert.ok(Math.abs(rate - 1) < 0.05, JSON.stringify({ tick, rate }))
        assert.ok(head - shown < 0.45)
      }
    }
    // Once drained, the next delivery cannot inherit time spent waiting.
    pending?.(now + 600)
    assert.ok(Math.abs(shown - head) < 1e-8)
    now += 700
    clock.present(
      head + delta,
      delta,
      (f) => {
        shown = head + f * delta
      },
      true
    )
    assert.ok(Math.abs(shown - head) < 1e-8)
    pending?.(now + 16)
    assert.ok(shown > head && shown - head <= 0.02)
    // A stalled tab may still have a pending callback. Discard its elapsed time.
    const beforePause = shown
    now += hz <= 30 ? 16 + 2 * 1000 / hz : 350
    clock.present(head + 2 * delta, delta, f => { shown = head + delta + f * delta }, true)
    pending?.(now + 16)
    assert.ok(shown > beforePause && shown - beforePause <= 0.022)
  })
}

const checkingTeam = { soft: true, wait: '팀 구분 확인 중', board: null }

for (const mode of ['tilt', 'follow', 'real']) {
  test('MS-76 · ' + mode + ' 팀 확인 대기 전후와 중간 표본에서 관측 시계만 이어진다', async (t) => {
    const ui = await directSoccer(t, mode, false, i => [2, 4, 7].includes(i) ? checkingTeam : {})
    let prior = 0
    for (const i of [2, 4, 6, 8]) {
      const now = i * 165
      ui.tick(now)
      ui.send(i)
      const calls = ui.calls()
      for (let ms = 10; ms < 330; ms += 20) {
        ui.tick(now + ms)
        const view = ui.view()
        assert.ok(view.verified && view.checking)
        assert.ok(!view.pointed && !view.drawTactics)
        if (i <= 4) {
          assert.equal(view.cue.wait, checkingTeam.wait)
          assert.ok(!view.cue.board)
        }
        assert.ok(view.t > prior && view.t <= i / 6 && view.t - prior < 0.04)
        prior = view.t
      }
      assert.equal(ui.calls(), calls)
    }
    ui.send(8, { playing: false, miniSamples: null })
    assert.equal(ui.pending.size, 0)
  })
}

test('MS-76 · 팀 확인 중에도 구간 단절이나 불명확한 선수만 있으면 움직임을 연결하지 않는다', async t => {
  const ui = await directSoccer(t, 'tilt', false, i => i % 2 ? checkingTeam : {})
  let i = 0
  for (const change of [
    f => { f.scene++ },
    f => { f.calibrated = false },
    f => { f.map = false },
    f => { f.state = 'gap' },
    f => { f.p = f.p.map(p => [p[0]+1000, ...p.slice(1)]) },
    f => { f.p = f.p.map(p => [p[0], '?', ...p.slice(2)]) },
    f => { f.p = f.p.map(p => p.slice(0, 7)) }
  ]) {
    change(ui.frames[i+1])
    i += 2
    ui.tick(i * 165)
    ui.send(i)
    assert.equal(ui.pending.size, 0)
    assert.equal(ui.shown(), i/6)
  }
})

test('MS-76 · 팀 확인 대기 예외는 같은 중계의 입체 시점에만 적용한다', async t => {
  const flat = await directSoccer(t, 'flat', false, i => i === 1 ? checkingTeam : {})
  flat.tick(330)
  flat.send(2)
  assert.equal(flat.pending.size, 0)
  for (const patch of [{revision: 99}, {matchToken: {}}, {gapped: true}, {wait: '선수 위치 미확인'}]) {
    const ui = await directSoccer(t, 'tilt', false, i => i === 2 ? {...checkingTeam, ...patch} : {})
    ui.tick(330)
    ui.send(2)
    assert.equal(ui.pending.size, 0)
    if (patch.gapped) assert.ok(ui.doc.getElementById('watchMini').hidden)
    else assert.equal(ui.shown(), 2/6)
  }
})

for (const mode of ['flat', 'tilt', 'follow', 'real']) {
  for (const sparse of [false, true]) {
    test(`MS-77 · 정밀 ${mode} ${sparse ? '화면' : '경기장'} 좌표로 다섯 장과 여섯 장을 이어 그린다`, async t => {
      const ui = await directSoccer(t, mode, sparse, undefined, 10)
      const id = sparse || mode !== 'flat' ? 'watchScene' : 'watchCanvas'
      for (const end of [5, 11]) {
        const start = end === 5 ? 0 : 5
        ui.tick(end * 100)
        ui.send(end)
        const images = new Set()
        for (let ms = 25; ms <= 425; ms += 50) {
          ui.tick(end * 100 + ms)
          images.add(ui.image(id))
          if (sparse || mode !== 'flat') assert.ok(ui.shown() > start / 10 && ui.shown() < end / 10)
        }
        assert.ok(images.size >= 4)
        if (sparse) assert.ok(!ui.view().cue.board)
      }
      ui.tick(2000)
      assert.equal(ui.pending.size, 0)
    })
  }
}

for (const fps of [4, 6, 10]) {
  test(`MS-77 · ${fps}Hz 관측에서 시간 또는 장수 한도를 넘으면 연결하지 않는다`, async t => {
    const ui = await directSoccer(t, 'tilt', false, undefined, fps)
    const count = fps === 4 ? 3 : fps === 6 ? 5 : 7
    if (fps !== 4) for (const [i, frame] of ui.frames.entries()) frame.t = (i * 0.67) / count
    ui.tick(750)
    ui.send(count)
    assert.equal(ui.pending.size, 0)
    assert.equal(ui.shown(), ui.frames[count].t)
  })
}

for (const sparse of [false, true]) {
  test(`MS-77 · 정밀 ${sparse ? '화면' : '경기장'} 좌표의 다섯 번째 관측이 지연되면 여섯 장을 연결하지 않는다`, async t => {
    const ui = await directSoccer(t, 'tilt', sparse, i => ({ delayed: i === 5 }), 10)
    ui.tick(600)
    ui.send(6)
    assert.equal(ui.pending.size, 0)
    assert.equal(ui.shown(), 0.6)
  })
}

for (const mode of ['flat', 'tilt', 'follow', 'real']) {
  test('MS-78 · ' + mode + ' 직접 관전에서 기준점 소실 즉시 그리기를 중단하고 같은 시점으로 복귀한다', async t => {
    const ui = await directSoccer(t, mode)
    const $ = id => ui.doc.getElementById('watch' + id)
    ui.tick(330)
    ui.send(2)
    assert.ok(!$('Mini').hidden && ui.pending.size)
    ui.frames[3].map = false
    ui.send(3)
    assert.equal(ui.pending.size, 0)
    assert.ok($('Mini').hidden && $('Map').hidden && $('MiniWait').hidden)
    assert.equal($('MapCaption').textContent, '')
    ui.tick(650)
    ui.watch.refreshMini()
    assert.ok($('Mini').hidden)
    ui.send(4)
    assert.ok(!$('Map').hidden && !$('Mini').hidden)
    assert.equal($('Mini').dataset.camera, mode)
    assert.equal(ui.pending.size, 0)
    ui.frames[5].state = 'gap'
    ui.send(5)
    assert.ok($('Mini').hidden)
    $('MapToggle').click()
    ui.send(6)
    assert.ok($('Mini').hidden)
    $('MapToggle').click()
    assert.ok(!$('Mini').hidden)
    assert.equal($('Mini').dataset.camera, mode)
  })
}

test('MS-78 · 같은 시각에도 수신 프레임의 경기장 유무가 해설과 팀 확인 대기보다 우선한다', async t => {
  const ui = await directSoccer(t, 'tilt', false, i => i === 2 ? checkingTeam : {})
  const mini = ui.doc.getElementById('watchMini')
  ui.send(1)
  assert.ok(!mini.hidden)
  for (const i of [1, 2]) {
    ui.send(i, { force: false, soccerField: false })
    assert.ok(mini.hidden)
    assert.equal(ui.pending.size, 0)
    ui.send(i, { force: false, soccerField: true })
    assert.ok(!mini.hidden)
    assert.equal(ui.shown(), i / 6)
  }
})

test('MS-78 · 진단 표시를 끄면 예약된 화면 좌표 보간도 즉시 취소한다', async t => {
  const ui = await directSoccer(t, 'tilt', true)
  const $ = id => ui.doc.getElementById('watch' + id)
  ui.tick(330)
  ui.send(2)
  assert.ok(ui.pending.size && !$('Mini').hidden)
  $('LayoutStatus').click()
  assert.equal(ui.pending.size, 0)
  assert.ok($('Mini').hidden && $('Scene').hidden)
  ui.tick(530)
  ui.send(3)
  assert.equal(ui.pending.size, 0)
  assert.ok($('Mini').hidden && $('Map').hidden && $('MiniWait').hidden)
})

test('MS-99 · 테니스 선수 한 명만 보이는 코트는 관중석을 지나면 선택한 시점으로 복귀한다', async t => {
  const { frame, record, person } = await import('./court-helpers.mjs')
  const player = person('B1', 18, 4)
  const history = new CourtHistory(record([
    frame(6.5, [player], null, null, { scene: 2 }),
    frame(12.49, [{ ...player, x: null, y: null, u: .3, v: .6 }], null, null,
      { scene: 3, status: 'unmapped', reason: 'anchors', align: 0 }),
    frame(22.2, [player], null, null, { scene: 4 }),
    frame(22.3, [], null, null, { scene: 4 })
  ], 'tennis'))
  let visual
  const options = { playing: true, smooth: true, playback: true }
  const ui = mount(t, 'tennis', (canvas, camera, state) => {
    const settings = courtMiniOptions(history, state.t, visual, { ...options, camera })
    if (!settings) return null
    assert.equal(settings.view.frame.players.length, 1)
    assert.equal(settings.view.frame.ball, null)
    return '현재 선수 배치'
  })
  const get = id => ui.doc.getElementById('watch' + id)
  function seek(time) {
    visual = viewAt(history, time, options)
    const cue = courtWatch(history, time, '')
    if (time === 12.5) assert.ok(cue.board.screen)
    else assert.ok(cue.courtMapped && cue.wait && !cue.soft && !cue.board)
    ui.watch.update(time, () => cue, { ...options, courtFrame: visual.frame })
    if (!ui.watch.active) ui.watch.enter(false)
  }
  for (const camera of ['tilt', 'real', 'follow']) {
    seek(6.5)
    ui.mode(camera)
    assert.equal(get('Mini').dataset.rendering, camera)
    seek(12.5)
    assert.ok(get('Mini').hidden && get('Scene').hidden && get('Brief').hidden)
    seek(22.2)
    assert.ok(!get('Mini').hidden && !get('Scene').hidden && get('Speech').hidden)
    assert.equal(get('Mini').dataset.rendering, camera)
    seek(22.3)
    assert.ok(get('Mini').hidden && get('Scene').hidden)
  }
})
