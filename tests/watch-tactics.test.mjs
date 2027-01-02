import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { JSDOM } from 'jsdom'
import { foot, moduleAt, read } from './fixtures.mjs'
import { createWatch } from '../web/watch.mjs'
import { soccerTactic, tacticInk, watchScene } from '../web/watch-map.mjs'

const { createCanvas } = createRequire(foot + '/index.mjs')('@napi-rs/canvas')
const { soccerReader, soccerMotion } = await moduleAt(foot, 'commentary.mjs')
const { empty } = await moduleAt(foot, 'match.mjs')
const demo = () => JSON.parse(read(foot, 'demo.json'))

// Keep the actual two-pass evidence. Supply a synthetic stopped countdown
// after that sequence, then a running second-half clock at 36 seconds.
function interval() {
  const r = demo()
  const still = r.frames.find((f) => f.t === 20)
  r.frames = r.frames.map((f) => ({
    ...(f.t > 20 ? still : f),
    t: f.t,
    period: f.t < 36 ? '전반' : '후반',
    clock: f.t >= 36 ? '39:59' : '00:' + String(Math.max(0, 24 - Math.floor(f.t))).padStart(2, '0'),
    clockAt: Math.floor(f.t)
  }))
  return r
}

function viewer(test, record, reduced = false, motion, render) {
  const { window } = new JSDOM('<article><section></section></article>', {
    pretendToBeVisual: true,
    url: 'https://test.invalid'
  })
  const doc = window.document
  window.matchMedia = () => ({ matches: reduced })
  let now = 0,
    serial = 0,
    reads = 0
  const pending = new Map()
  window.performance.now = () => now
  window.requestAnimationFrame = (cb) => (pending.set(++serial, cb), serial)
  window.cancelAnimationFrame = (id) => pending.delete(id)
  function tick(ms) {
    now = ms
    for (const [id, cb] of [...pending]) if (pending.delete(id)) cb(ms)
  }
  const contexts = new WeakMap()
  window.HTMLCanvasElement.prototype.getContext = function () {
    if (!contexts.has(this)) {
      const ctx = createCanvas(this.width, this.height).getContext('2d')
      contexts.set(this, ctx)
      const draw = ctx.drawImage.bind(ctx)
      ctx.drawImage = (other, ...args) => draw(contexts.get(other)?.canvas ?? other, ...args)
    }
    return contexts.get(this)
  }
  const views = []
  const watch = createWatch({
    doc,
    sport: 'soccer',
    motion,
    player: doc.querySelector('article'),
    stage: doc.querySelector('section'),
    seek() {
      assert.fail('원본 재생 시각 변경')
    },
    miniature(canvas, mode, view) {
      views.push({ ...view, mode })
      return render ? render(canvas, mode, view) : view.cue.board && '위치 추정'
    }
  })
  const reader = soccerReader(),
    edits = empty()
  const update = (t, options = {}, data = record) =>
    watch.update(t, (time) => (++reads, reader(data, edits, time)), { playing: true, smooth: false, ...options })
  const $ = (id) => doc.getElementById('watch' + id)
  const pixels = () => $('Canvas').getContext('2d').canvas.toBuffer('image/png')
  update(render ? 17.5 : 19)
  watch.enter(false)
  test.after(() => {
    watch.dispose()
    window.close()
  })
  return {
    update,
    $,
    pixels,
    views,
    watch,
    tick,
    pending,
    window,
    get reads() {
      return reads
    }
  }
}

test('에버턴 예시에서 패스가 확정될 때만 연결하고 제안 경로·관측 공백을 제외한다', () => {
  const r = demo(),
    ed = empty(),
    read = soccerReader()
  assert.equal(soccerTactic(read(r, ed, 19.66669))?.passes.length, 1)
  const c = read(r, ed, 19.6667),
    play = soccerTactic(c)
  assert.equal(play.title, '원투패스')
  assert.equal(play.passes.length, 2)
  assert.ok(c.board.option)
  for (const patch of [
    { passIds: [] },
    { inconclusive: true },
    { wait: '광고' },
    { leadIn: true },
    { delayed: true },
    { obscured: true },
    { gapped: true },
    { at: 20 },
    { sport: 'basketball' },
    { board: { ...c.board, screen: true } },
    { board: { ...c.board, time: 18 } },
    { board: { ...c.board, passes: [[], []] } }
  ])
    assert.equal(soccerTactic({ ...c, ...patch }), undefined)
  const run = soccerTactic({
    ...c,
    channel: {},
    passIds: [],
    board: {
      ...c.board,
      moves: [
        [
          [22, 23],
          [29, 30]
        ]
      ],
      passes: []
    }
  })
  assert.match(run.note, /두 수비/)
  assert.equal(run.passes.length, 0)
})

test('실제 관전에서 2D와 입체 시점에 같은 관측 경로만 넘긴다', (t) => {
  const { update, $, pixels, views } = viewer(t, demo())
  const first = pixels()
  update(19.6667)
  assert.notDeepEqual(pixels(), first)
  assert.match($('Tactic').textContent, /원투패스/)
  for (const mode of ['tilt', 'follow']) {
    $('Views')
      .querySelector('[data-watch-view="' + mode + '"]')
      .click()
    const view = views.at(-1)
    assert.equal(view.mode, mode)
    const points = [],
      ctx = createCanvas(456, 296).getContext('2d')
    const project = (x, y, z) => {
      points.push([x, y, z])
      return [x * 4, y * 4, 1]
    }
    view.drawTactics(ctx, project, 19)
    assert.equal(points.length, 0)
    view.drawTactics(ctx, project, view.t)
    assert.deepEqual(
      points,
      view.cue.board.passes.flat().map((p) => [...p, 0])
    )
    assert.equal(ctx.lineWidth, 1)
  }
})

test('전반 종료 대기 때만 과거 시각과 움직임을 표시하고 닫기·수동 재생·즉시 복귀를 지원한다', (t) => {
  const { update, $, pixels, views } = viewer(t, interval())
  update(19.6667)
  for (let i = 20; i <= 28; i++) update(i)
  assert.ok($('ReviewTools').hidden)
  update(29)
  assert.match($('TacticTime').textContent, /앞선 작전 · 00:19.6/)
  const first = pixels()
  update(30)
  assert.notDeepEqual(pixels(), first)
  $('ReviewPlay').click()
  assert.ok($('Tactic').hidden)
  update(31)
  assert.ok($('Tactic').hidden)
  $('ReviewPlay').click()
  $('Views').querySelector('[data-watch-view=tilt]').click()
  assert.equal(views.at(-1).t, 19.6667)
  assert.equal(views.at(-1).replay, true)
  assert.equal(typeof views.at(-1).drawTactics, 'function')
  $('ReviewAuto').click()
  assert.equal($('ReviewAuto').getAttribute('aria-pressed'), 'false')
  assert.ok($('Tactic').hidden)
  for (let i = 32; i <= 35; i++) update(i)
  $('ReviewPlay').click()
  assert.ok(!$('Tactic').hidden)
  update(36)
  assert.ok($('ReviewTools').hidden && $('Tactic').hidden)
  assert.equal(views.at(-1).t, 36)
})

test('동작 줄이기는 정지 도식으로 한 번만 보여 주고 탐색·경기 교체로 기억을 비운다', (t) => {
  const { update, $, pixels } = viewer(t, interval(), true)
  for (let i = 20; i <= 29; i++) update(i)
  const first = pixels()
  update(30)
  assert.deepEqual(pixels(), first)
  for (let i = 31; i <= 34; i++) update(i)
  assert.ok($('Tactic').hidden && !$('ReviewTools').hidden)
  update(34.1, {}, interval())
  assert.ok($('ReviewTools').hidden)
  update(20)
  update(29, { discontinuity: true })
  assert.ok($('ReviewTools').hidden)
})

test('MS-78 · 하프타임 직전 가림과 미측정은 자동 복기를 시작하지 않고 진행 중인 복기도 닫는다', t => {
  for (const patch of [{ state: 'close' }, { map: false }, { state: 'gap' }]) {
    for (const at of [29, 30]) {
      const record = interval()
      Object.assign(record.frames.find(f => f.t === at), patch)
      const { update, $, pending } = viewer(t, record)
      update(19.6667)
      for (let i = 20; i < at; i++) update(i, { soccerField: true })
      if (at === 30) assert.match($('TacticTime').textContent, /앞선 작전/)
      update(at, { soccerField: false })
      assert.ok($('Mini').hidden && $('MiniWait').hidden && $('Tactic').hidden)
      assert.ok($('ReviewTools').hidden && $('ReviewManual').disabled)
      assert.equal(pending.size, 0)
    }
  }
})

test('추적 손실·방송 전환·광고·재개 움직임에 복기 허용 신호가 남지 않는다', () => {
  for (const patch of [
    { map: false },
    { broadcastWipe: true },
    { state: 'close', sameBoard: true },
    { state: 'off' },
    { state: 'black' },
    { scene: 88 },
    { p: [] },
    { b: [10, 10, 0.9, 'expert', 60, 34] }
  ]) {
    const r = interval(),
      ed = empty(),
      read = soccerReader()
    const f = r.frames.find((f) => f.t === 30)
    r.frames.find((f) => f.t === 29.8333).b = [10, 10, 0.9, 'expert', 52, 34]
    Object.assign(f, patch)
    assert.equal(read(r, ed, 30).reviewBreak, undefined)
  }
  const r = interval()
  r.frames = r.frames.filter((f) => f.t <= 29)
  assert.equal(soccerReader()(r, empty(), 30).reviewBreak, undefined)
})

test('자막 득점 후 센터 서클의 정지된 공을 확인하고 첫 이동과 신호 손실에 닫는다', async () => {
  const { transitionDemo } = await moduleAt(foot, 'transition-demo.mjs')
  const r = transitionDemo()
  r.events = [
    { type: 'score', source: 'caption', score: [0, 0], t: 0, known: 0.3, id: 'a', side: '?' },
    { type: 'goal', source: 'caption', side: 'H', score: [1, 0], t: 8.4, known: 9, id: 'b' }
  ]
  for (const f of r.frames)
    Object.assign(f, { b: [525, 340, 0.9, 'expert', 52.5, 34], clockAt: f.t, clock: '05:03', period: '전반' })
  const ed = empty(),
    read = soccerReader()
  assert.equal(read(r, ed, 12).reviewBreak, undefined)
  assert.equal(read(r, ed, 13).reviewBreak, 'goal/9')
  const f = r.frames.find((f) => f.t === 14)
  f.b = [545, 340, 0.9, 'expert', 54.5, 34]
  assert.equal(read(r, ed, 14).reviewBreak, undefined)
  f.b = []
  assert.equal(soccerReader()(r, ed, 14).reviewBreak, undefined)
  f.b = [525, 340, 0.9, 'expert', 52.5, 34]
  r.events[1].score = [2, 0]
  assert.equal(soccerReader()(r, ed, 14).reviewBreak, undefined)
})

test('리얼 시점도 동일한 투영 콜백을 받고 과거 도식에 현재 지목을 붙이지 않는다', () => {
  const cue = soccerReader()(demo(), empty(), 19.6667)
  const drawTactics = tacticInk(soccerTactic(cue))
  const canvas = createCanvas(456, 296)
  const scene = watchScene(
    {},
    canvas,
    (target, mode, view) => {
      assert.equal(mode, 'real')
      assert.equal(view.drawTactics, drawTactics)
      assert.equal(view.pointed, null)
      view.drawTactics(target.getContext('2d'), (x, y) => [x * 4, y * 4, 0.5], view.t)
      return '리얼'
    },
    () => ({ id: 7 })
  )
  assert.equal(scene.show('real', { cue, t: cue.t, smooth: false, replay: true, drawTactics }), '리얼')
  scene.reset()
})

function outside() {
  const r = demo()
  for (const f of r.frames)
    if (f.t >= 23 && f.t <= 30)
      Object.assign(f, { calibrated: true, b: [400, 455, 0.92, 'expert', 44, 70], owner: null })
  return r
}

function toBreak(t, r, reduced = false, transform = (rows) => rows) {
  const ed = empty()
  const mounted = viewer(t, r, reduced, (cue) => transform(soccerMotion(r, ed, cue)))
  const { $, update } = mounted
  update(19.8)
  $('Views').querySelector('[data-watch-view=tilt]').click()
  for (let i = 20; i <= 24; i++) update(i)
  update(24.5)
  assert.ok($('ReviewTools').hidden)
  update(25)
  return mounted
}

test('선 밖 정지 1.8초 뒤 실측 선수와 공을 되짚고 정지 시 멈추며 필드 복귀 즉시 종료한다', (t) => {
  const r = outside()
  const { views, update, $ } = toBreak(t, r)
  const first = views.at(-1)
  assert.equal(first.replay, true)
  assert.equal(first.t, 17.3333)
  assert.match($('TacticTime').textContent, /00:19.6/)
  assert.equal(first.drawTactics.anchors.length, 4)
  update(26)
  const next = views.at(-1)
  assert.ok(next.t > first.t && next.t < 19)
  assert.notDeepEqual(first.cue.board.ball, next.cue.board.ball)
  assert.notDeepEqual(
    first.cue.board.players.map((p) => p.xy),
    next.cue.board.players.map((p) => p.xy)
  )
  const paths = []
  next.drawTactics(
    createCanvas(456, 296).getContext('2d'),
    (x, y) => {
      paths.push([x, y])
      return [4 * x, 4 * y]
    },
    next.t
  )
  assert.deepEqual(paths, next.drawTactics.anchors.slice(0, 2))
  update(26, { playing: false })
  assert.equal(views.at(-1).t, next.t)
  update(27)
  assert.ok(views.at(-1).t > next.t)
  const frame = r.frames.find((f) => f.t === 27.1667)
  frame.b = [400, 400, 0.92, 'expert', 44, 64]
  update(frame.t)
  assert.ok($('ReviewTools').hidden)
  assert.equal(views.at(-1).t, frame.t)
  assert.ok(!views.at(-1).replay)
  for (let i = 28; i <= 30; i++) update(i)
  assert.equal($('ReviewPlay').textContent, '다시보기')
  assert.ok(!views.at(-1).replay)
})

test('선 밖 정지 중에도 관측·장면·보정·소유 조건이 깨지면 즉시 복기를 닫는다', () => {
  for (const patch of [
    { b: [] },
    { b: [400, 455, 0.92, 'flow', 44, 70] },
    { b: [400, 455, 0.92, 'expert', 44, 60] },
    { calibrated: false },
    { state: 'off' },
    { broadcastWipe: true },
    { scene: 44 },
    { owner: 3 },
    { ballReviewed: true },
    { map: false }
  ]) {
    const r = outside(),
      ed = empty(),
      next = soccerReader()
    const f = r.frames.find((f) => f.t === 26)
    Object.assign(f, patch)
    assert.equal(next(r, ed, 25).reviewBreak, 'outside')
    assert.ok(!next(r, ed, 26).reviewBreak, JSON.stringify(patch))
  }
  const r = outside()
  for (const f of r.frames) if (f.t >= 23 && f.t <= 30) f.b[5] = 65
  assert.ok(!soccerReader()(r, empty(), 27).reviewBreak)
})

test('축구 관전 설정에서 재생 중 수동 복기와 자동 끄기를 지원하고 탐색 뒤에는 비운다', (t) => {
  const r = outside(),
    ed = empty()
  const { views, update, $ } = viewer(t, r, false, (c) => soccerMotion(r, ed, c))
  $('Views').querySelector('[data-watch-view=follow]').click()
  update(19.8)
  update(20)
  assert.ok($('ReviewTools').hidden)
  $('Settings').click()
  assert.ok(!$('ReviewManual').disabled)
  $('ReviewPreference').click()
  $('ReviewManual').click()
  assert.equal($('Settings').getAttribute('aria-expanded'), 'false')
  assert.equal(views.at(-1).replay, true)
  assert.match($('TacticTime').textContent, /앞선 작전/)
  update(20.5)
  assert.ok(views.at(-1).t < 19.8)
  $('ReviewPlay').click()
  assert.equal(views.at(-1).t, 20.5)
  for (let i = 21; i <= 26; i++) update(i, { soccerField: i < 25 })
  assert.ok($('Mini').hidden && !$('ReviewManual').disabled)
  assert.equal($('ReviewAuto').getAttribute('aria-pressed'), 'false')
  $('ReviewManual').click()
  assert.ok(!$('Mini').hidden)
  assert.equal(views.at(-1).replay, true)
  const renders = views.length
  update(26.5, { discontinuity: true })
  assert.ok($('ReviewManual').disabled)
  assert.ok($('Mini').hidden && $('Tactic').hidden)
  assert.equal(views.length, renders)
})

test('보정이나 장면이 달라지거나 미래·누락 표본이면 움직임 없이 확인 시점의 도식을 쓴다', (t) => {
  for (const change of [
    (rows) => (rows[3].board.registration = 'tripod'),
    (rows) => (rows[3].scene = 7),
    (rows) => (rows[3].board.measured = false),
    (rows) => rows.splice(2, 3),
    (rows) => (rows.at(-1).t = 21)
  ]) {
    const { views, update } = toBreak(t, outside(), false, (rows) => {
      change(rows)
      return rows
    })
    update(26)
    assert.equal(views.at(-1).t, 19.8)
    assert.equal(views.at(-1).replay, true)
  }
  const { views, update } = toBreak(t, outside(), true)
  update(26)
  assert.equal(views.at(-1).t, 19.8)
})

test('프리킥 예시에서 실제 수비벽 세 명 위치만 강조하고 킥 방향이나 공을 만들지 않는다', () => {
  const r = JSON.parse(read(foot, 'kick.json')),
    next = soccerReader(),
    ed = empty()
  for (const t of [2.9, 3, 3.1, 3.2, 3.3, 3.4]) {
    const c = next(r, ed, t),
      play = soccerTactic(c)
    assert.match(play.title, /수비벽/)
    assert.match(play.note, /3명/)
    assert.deepEqual(play.passes, [])
    assert.deepEqual(play.moves, [])
    const ink = tacticInk(play)
    assert.deepEqual(
      ink.anchors,
      [4, 3, 11].map((id) => c.board.players.find((p) => p.id === id).xy)
    )
    const ctx = createCanvas(456, 296).getContext('2d')
    const segments = []
    ctx.lineTo = (x, y) => segments.push([x, y])
    ink(ctx, (x, y) => [4 * x, 4 * y], t)
    assert.deepEqual(segments, ink.anchors.slice(1).map(([x, y]) => [4 * x, 4 * y]))
    assert.equal(soccerTactic({ ...c, board: { ...c.board, wall: ink.anchors.slice(1) } }), undefined)
  }
})

test('짧은 패스도 화살표를 남기고 원과 선은 투영 길이에 맞춰 줄인다', () => {
  const play = soccerTactic(soccerReader()(demo(), empty(), 19.8))
  const ink = tacticInk(play)
  const ctx = createCanvas(456, 296).getContext('2d')
  const radii = [],
    widths = [],
    paths = []
  ctx.stroke = () => widths.push(ctx.lineWidth)
  ctx.arc = (x, y, r) => radii.push(r)
  ctx.moveTo = (x, y) => paths.push([[x, y]])
  ctx.lineTo = (x, y) => paths.at(-1).push([x, y])
  ink(ctx, (x, y) => [x, y], 20)
  assert.deepEqual(paths.filter(path => path.length === 2), play.passes)
  const arrows = paths.filter(path => path.length === 3)
  assert.equal(arrows.length, 2)
  for (const [i, [left, tip, right]] of arrows.entries()) {
    const [[x, y], [u, v]] = play.passes[i]
    const dx = tip[0] - (left[0] + right[0]) / 2
    const dy = tip[1] - (left[1] + right[1]) / 2
    assert.ok(dx * (u - x) + dy * (v - y) > 0)
    assert.ok(Math.abs(dx * (v - y) - dy * (u - x)) < 1e-8)
  }
  assert.equal(radii.length, 0)
  assert.ok(Math.max(...widths) < 3)
  ink(ctx, (x, y) => [x * 4, y * 4], 20)
  assert.ok(Math.max(...radii) <= 4)
  assert.ok(Math.max(...widths) < 4)
})

const { watchPitch, liveSoccerMap } = await moduleAt(foot, 'pitch.mjs')

for (const mode of ['tilt', 'real'])
  for (const hz of [60, 4])
    test('관전 프리킥에서 수비벽과 표시 시각의 공을 함께 그린다 · ' + mode + ' ' + hz + 'Hz', (t) => {
      const record = JSON.parse(read(foot, 'kick.json')),
        ed = empty(),
        missed = [],
        shadow = mode === 'real' ? '#1124189c' : '#102c2aa6'
      let frames = 0
      const ui = viewer(t, record, false, (cue) => soccerMotion(record, ed, cue), (canvas, camera, view) => {
        if (view.cue.key !== 'wall' || camera !== mode) return watchPitch(canvas, record, ed, camera, view)
        assert.equal(!!view.drawTactics, view.t >= view.cue.at)
        const ctx = canvas.getContext('2d'),
          fill = ctx.fill,
          ellipse = ctx.ellipse
        let shadowDrawn = false, ball, project, alpha
        ctx.ellipse = (...args) => {
          if (shadowDrawn && !ball) ball = args
          ellipse.apply(ctx, args)
        }
        ctx.fill = (...args) => {
          if (ctx.fillStyle === shadow) {
            shadowDrawn = true
            alpha = ctx.globalAlpha
          }
          fill.apply(ctx, args)
        }
        const drawTactics = (context, p, time) => {
          project = p
          view.drawTactics?.(context, p, time)
        }
        drawTactics.anchors = view.drawTactics?.anchors
        const result = watchPitch(canvas, record, ed, camera, { ...view, drawTactics })
        ctx.fill = fill
        ctx.ellipse = ellipse
        frames++
        const frame = record.frames.findLast((f) => f.t <= view.t + 1e-5)
        if (frame.t >= 2.9 && frame.t < 3.4) assert.equal(alpha, 1, String(view.t))
        if (!ball) missed.push([frame.t, view.cue.board.time])
        else if (frame.t >= 3 && frame.t <= 3.4 && Math.abs(view.t - frame.t) < 1e-5) {
          const [x, y] = project(...frame.b.slice(4))
          assert.ok(Math.hypot(ball[0] - x, ball[1] - y) < 0.01, String(view.t))
          assert.ok(x > 0 && x < 342 && y > 0 && y < 222)
        }
        return result
      })
      ui.$('Views').querySelector('[data-watch-view="' + mode + '"]').click()
      for (let i = 0; i < 180; i++) {
        const time = 1.5 + i / 60, reads = ui.reads
        ui.tick(time * 1000)
        assert.equal(ui.reads, reads)
        if (i % (60 / hz) === 0)
          ui.update(time, {
            smooth: true,
            sampleAt: record.frames.findLast((f) => f.t <= time + 1e-5).t,
            liveMap: (cue) => liveSoccerMap(record, ed, time, cue)
          })
      }
      t.diagnostic(frames + ' frames, missed ' + JSON.stringify(missed))
      assert.ok(frames >= 60)
      assert.deepEqual(missed, [])
    })

for (const hz of [4, 6, 60])
  test('좌우 폭 축소의 이동선과 카메라는 표시 시각까지 확인한 표본을 쓴다 · ' + hz + 'Hz', (t) => {
    const record = demo(), ed = empty(), samples = new Map(), frames = []
    const ui = viewer(t, record, false, (cue) => soccerMotion(record, ed, cue), (canvas, mode, view) => {
      const ctx = canvas.getContext('2d'), stroke = ctx.stroke
      let drawn = false
      ctx.stroke = (...args) => {
        if (ctx.strokeStyle === '#62faff') drawn = true
        stroke.apply(ctx, args)
      }
      const result = watchPitch(canvas, record, ed, mode, view)
      ctx.stroke = stroke
      if (view.cue.key === 'shape/좌우 폭 축소') {
        const play = soccerTactic(view.cue)
        samples.set(play.at, tacticInk(play).anchors)
        const confirmed = [...samples.keys()].findLast((at) => at <= view.t)
        frames.push({ time: view.t, drawn, anchors: view.drawTactics?.anchors, expected: samples.get(confirmed) })
      } else assert.equal(drawn, false)
      return result
    })
    ui.$('Views').querySelector('[data-watch-view=real]').click()
    for (let i = 0; i < 140; i++) {
      const time = 31 + i / 60, reads = ui.reads
      ui.tick(time * 1000)
      assert.equal(ui.reads, reads)
      if (i % (60 / hz) === 0)
        ui.update(time, {
          smooth: true,
          sampleAt: record.frames.findLast((f) => f.t <= time + 1e-5).t,
          liveMap: (cue) => liveSoccerMap(record, ed, time, cue)
        })
    }
    const confirmed = frames.filter((f) => f.expected)
    assert.ok(confirmed.length >= 30)
    const first = samples.keys().next().value
    if (hz === 4) assert.equal(first, 32)
    if (hz < 60) assert.ok(frames[0].time < first)
    assert.ok(confirmed[0].time >= first && confirmed[0].time - first < 1 / 60)
    t.diagnostic(confirmed.length + ' confirmed / ' + frames.length + ' frames')
    for (const {time, drawn, anchors, expected} of frames) {
      assert.equal(drawn, !!expected, String(time))
      assert.deepEqual(anchors, expected, String(time))
    }
  })

test('같은 선수의 연속 이동만 이어 그리고 시점 변경·중단·복기 때는 이전 선을 지운다', () => {
  const r = demo(), ed = empty(), read = soccerReader()
  const first = read(r, ed, 32), next = read(r, ed, 32.25)
  const view = (cue) => ({ t: cue.t, cue, smooth: true, drawTactics: tacticInk(soccerTactic(cue)) })
  const prior = view(first), current = view(next)
  function start() {
    let now = 0
    const win = {
      performance: { now: () => now },
      requestAnimationFrame: () => 1,
      cancelAnimationFrame() {}
    }
    const scene = watchScene(win, {}, (_, mode, v) => v, () => null)
    scene.show('real', prior)
    now = 250
    return scene
  }
  const scene = start()
  for (let i = 0; i < 2; i++) {
    const shown = scene.show('real', current)
    assert.equal(shown.t, 32)
    assert.equal(shown.drawTactics, prior.drawTactics)
  }
  for (const patch of [
    { side: 'A' },
    { key: 'shape/다른 움직임' },
    { group: { ...next.group, ids: [18, 19] } },
    { group: { ...next.group, sign: 1 } }
  ]) {
    const shown = start().show('real', view({ ...next, ...patch }))
    assert.equal(shown.t, 32)
    assert.equal(shown.drawTactics, undefined)
  }
  for (const patch of [
    { scene: 123 }, { revision: 2 }, { matchToken: {} }, { board: { ...next.board, registration: 'tripod' } }
  ]) {
    const changed = view({ ...next, ...patch })
    const shown = start().show('real', changed)
    assert.equal(shown.t, next.t)
    assert.equal(shown.drawTactics, changed.drawTactics)
  }
  for (const stop of [
    (s) => s.reset(),
    (s) => s.show('real', { ...prior, replay: true }),
    (s) => s.show('real', { ...prior, smooth: false }),
    (s) => s.show('real', view({ ...first, gapped: true })),
    (s) => s.show('tilt', prior)
  ]) {
    const s = start()
    stop(s)
    const shown = s.show('real', current)
    assert.equal(shown.t, next.t)
    assert.equal(shown.drawTactics, current.drawTactics)
  }
})

function slowReplay(t, mode, manual = false, reduced = false) {
  const record = interval(),
    ed = empty()
  const ui = viewer(
    t,
    record,
    reduced,
    (cue) => soccerMotion(record, ed, cue),
    (canvas, camera, view) => watchPitch(canvas, record, ed, camera, view)
  )
  const camera = (name) =>
    ui
      .$('Views')
      .querySelector('[data-watch-view="' + name + '"]')
      .click()
  camera(mode)
  if (manual) ui.$('ReviewPreference').click()
  function frame(i, options = {}) {
    const time = 29 + i / 60
    const reads = ui.reads
    ui.tick(time * 1000)
    assert.equal(ui.reads, reads)
    if (i % 15 === 0) ui.update(time, { smooth: true, ...options })
    assert.ok(ui.pending.size <= 1)
  }
  for (let i = -675; i <= 0; i += 15) frame(i)
  if (manual) {
    ui.$('Settings').click()
    ui.$('ReviewManual').click()
  }
  assert.match(ui.$('TacticTime').textContent, /앞선 작전/)
  function pixels() {
    const canvas = ui.$('Scene').hidden ? ui.$('Canvas') : ui.$('Scene')
    const ctx = canvas.getContext('2d')
    return Buffer.from(ctx.getImageData(0, 0, canvas.width, canvas.height).data.buffer)
  }
  return { ui, frame, pixels, camera, record }
}

for (const mode of ['flat', 'tilt', 'real'])
  test('250ms 간격 축구 복기 보간 · ' + mode, (t) => {
    const { ui, frame, pixels } = slowReplay(t, mode, mode === 'real')
    let first,
      changes = 0
    const reads = ui.reads
    for (let i = 1; i <= 192; i++) {
      frame(i)
      if (i < 13) continue
      const image = pixels()
      if (first && !first.equals(image)) changes++
      first = image
    }
    t.diagnostic(mode + ' ' + changes + '/179')
    assert.ok(changes >= 165)
    assert.equal(ui.reads - reads, 12)
    assert.equal(ui.$('Mini').dataset.rendering, mode)
    if (mode !== 'flat') {
      const replay = ui.views.filter((v) => v.replay)
      assert.ok(replay.length > 165)
      assert.ok(
        replay.every((v, i) => v.smooth && v.t >= 17.3333 && v.t <= 19.6667 && (!i || v.t >= replay[i - 1].t))
      )
    }
    ui.update(33)
    assert.ok(ui.$('Tactic').hidden)
    assert.equal(ui.pending.size, 0)
  })

test('중단 중 시점 전환과 빠른 갱신도 하나의 복기 시계만 사용한다', (t) => {
  const { ui, frame, camera } = slowReplay(t, 'tilt')
  frame(15)
  const stale = [...ui.pending.values()][0]
  const reads = ui.reads
  for (let i = 0; i < 5; i++) {
    ui.watch.refreshMini()
    ui.update(29.25, { smooth: true })
    assert.equal(ui.pending.size, 1)
  }
  assert.equal(ui.reads, reads)
  camera('real')
  assert.equal(ui.pending.size, 0)
  const count = ui.views.length
  stale(29400)
  assert.equal(ui.views.length, count)
  for (const [i, mode] of ['real', 'follow', 'flat', 'tilt'].entries()) {
    if (i) camera(mode)
    frame(30 + 15 * i)
    assert.equal(ui.$('Mini').dataset.rendering, mode)
    assert.equal(ui.pending.size, 1)
    assert.match(ui.$('TacticTime').textContent, /앞선 작전/)
  }
  const before = ui.reads
  for (let i = 1; i <= 30; i++) {
    const time = 30.25 + i / 60
    ui.tick(time * 1000)
    ui.update(time, { smooth: true, sampleAt: Math.floor(time * 6) / 6, liveMap: () => null })
    assert.ok(ui.pending.size <= 1)
  }
  assert.ok(ui.reads - before < 12)
})

test('복기 중단 뒤 남아 있던 콜백이 현재 화면을 덮지 못한다', (t) => {
  for (const stop of [
    (ui) => ui.update(29.25, { playing: false }),
    (ui) => ui.$('ReviewPlay').click(),
    (ui) => ui.$('ReviewAuto').click(),
    (ui) => ui.$('MapToggle').click(),
    (ui) => ui.update(29.5, { discontinuity: true }),
    (ui) => ui.update(29.5, {}, interval()),
    (ui, record) => {
      record.frames.find((f) => f.t === 29.5).scene++
      ui.update(29.5)
    },
    (ui, record) => {
      Object.assign(
        record.frames.find((f) => f.t === 29.5),
        { period: '후반', clock: '39:59', clockAt: 29.5 }
      )
      ui.update(29.5)
    },
    (ui) => ui.update(29.5, { endLabel: '분석 구간 끝' }),
    (ui) => {
      const doc = ui.window.document
      Object.defineProperty(doc, 'hidden', { value: true })
      doc.dispatchEvent(new ui.window.Event('visibilitychange'))
    },
    (ui) => ui.watch.reset(true),
    (ui) => ui.watch.dispose()
  ]) {
    const { ui, frame, pixels, record } = slowReplay(t, 'real')
    frame(15)
    const stale = [...ui.pending.values()][0]
    stop(ui, record)
    assert.equal(ui.pending.size, 0, String(stop))
    const image = pixels(),
      calls = ui.views.length
    stale(29400)
    assert.equal(ui.views.length, calls)
    assert.ok(pixels().equals(image))
  }
  const { ui, frame, pixels } = slowReplay(t, 'tilt', false, true)
  const still = pixels()
  frame(15)
  assert.equal(ui.pending.size, 0)
  assert.ok(still.equals(pixels()))
})

test('MS-109 · 축구 중단 중 0.5배속은 마지막 구간만 늦추고 탐색하면 종료한다', (t) => {
  const { ui, camera, pixels } = slowReplay(t, 'tilt')
  ui.$('Mini').scrollTop = 85
  const slow = ui.$('ReviewSlow')
  assert.ok(!slow.hidden)
  slow.focus()
  slow.click()
  assert.equal(ui.window.document.activeElement, ui.$('Views').querySelector('[aria-pressed=true]'))
  assert.match(ui.$('TacticTime').textContent, /0\.5배속/)
  const first = ui.views.at(-1)
  assert.ok(first.t > 17.3333)
  assert.equal(ui.$('Mini').scrollTop, 0)
  const wide = pixels()
  camera('follow')
  assert.equal(ui.views.at(-1).t, first.t)
  assert.equal(ui.$('Mini').dataset.rendering, 'follow')
  assert.ok(!wide.equals(pixels()))
  ui.update(29.2, { smooth: true })
  camera('real')
  assert.ok(Math.abs(ui.views.at(-1).t - first.t - 0.1) < 0.0001)
  camera('flat')
  assert.match(ui.$('MapCaption').textContent, /배 확대/)
  ui.update(29.3, { smooth: true, discontinuity: true })
  assert.ok(slow.hidden && ui.$('ReviewTools').hidden && !ui.pending.size)
  assert.equal(ui.$('Mini').dataset.camera, 'tilt')
})

test('MS-109 · 에버턴 원본 예시에서도 원투패스 직후 근접 복기를 열고 리얼로 복귀한다', (t) => {
  const r = demo(), ed = empty()
  const ui = viewer(t, r, false, c => soccerMotion(r, ed, c),
    (canvas, mode, view) => watchPitch(canvas, r, ed, mode, view))
  const mode = name => ui.$('Views').querySelector('[data-watch-view=' + name + ']').click()
  mode('real')
  for (const at of [18, 19, 19.8, 20]) ui.update(at, { smooth: true })
  assert.ok(!ui.$('Mini').hidden && !ui.$('ReviewSlow').hidden)
  ui.$('ReviewSlow').click()
  mode('follow')
  const first = ui.views.at(-1)
  assert.ok(first.replay && first.mode === 'follow')
  assert.equal(ui.$('Mini').dataset.rendering, 'follow')
  ui.update(20.2, { smooth: true })
  assert.ok(Math.abs(ui.views.at(-1).t - first.t - 0.1) < 0.0001)
  ui.$('ReviewPlay').click()
  assert.equal(ui.$('Mini').dataset.rendering, 'real')
  assert.equal(ui.views.at(-1).t, 20.2)
})

test('MS-114 · 짧은 축구 화면에서 감속·근접·닫기와 크기 변경 중 포커스를 유지한다', (t) => {
  const r = demo(), ed = empty()
  const { $, window, update } = viewer(t, r, false, c => soccerMotion(r, ed, c),
    (canvas, mode, view) => watchPitch(canvas, r, ed, mode, view))
  const hud = $('Broadcast'), lower = $('Mini').parentElement
  let width = 640, height = 360
  Object.defineProperties(hud, {
    clientWidth: { get: () => width },
    clientHeight: { get: () => height }
  })
  Object.defineProperties(lower, {
    offsetWidth: { get: () => width - 16 },
    offsetHeight: { get: () => height - 50 }
  })
  Object.defineProperties($('Mini'), { offsetWidth: { value: 108 }, offsetHeight: { value: 118 } })
  const mode = name => $('Views').querySelector('[data-watch-view=' + name + ']')
  mode('real').click()
  for (const at of [18, 19, 19.8, 20]) update(at, { smooth: true })
  const slow = $('ReviewSlow'), close = $('ReviewPlay')
  assert.equal(slow.parentElement, $('Mini'))
  slow.focus()
  for ([width, height] of [[320, 180], [375, 211]]) {
    update(20, { force: true, smooth: true })
    const panel = slow.parentElement
    assert.ok(panel.classList.contains('sv-side-play'))
    assert.equal(panel.firstElementChild, slow)
    assert.ok(panel.contains(close) && panel.contains($('Tactic')))
    assert.equal(window.document.activeElement, slow)
    assert.equal($('Conversation').tabIndex, 0)
    assert.equal($('Views').parentElement, $('Mini'))
  }
  slow.click()
  assert.equal(window.document.activeElement, close)
  assert.equal(close.textContent, '닫기')
  mode('follow').click()
  assert.equal($('Mini').dataset.rendering, 'follow')
  for ([width, height] of [[320, 568], [640, 360], [320, 180]]) {
    update(20.1, { force: true, smooth: true })
    assert.equal($('Tactic').parentElement === $('Map'), height >= 360)
    assert.equal(window.document.activeElement, close)
  }
  close.click()
  assert.equal($('Mini').dataset.rendering, 'real')
  assert.ok($('Views').contains(window.document.activeElement))
  assert.equal(slow.hidden, false)
})
