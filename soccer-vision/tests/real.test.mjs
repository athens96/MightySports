import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createCanvas } from '@napi-rs/canvas'
import { JSDOM } from 'jsdom'
import { empty } from '../web/match.mjs'
import { fieldMotion } from '../web/motion.mjs'
import { broadcastCamera } from '../web/real.mjs'
import { drawPitch, watchPitch } from '../web/pitch.mjs'
import { soccerReader } from '../web/commentary.mjs'
import { liveWall } from '../web/tactics.mjs'
import { miniControls, miniMarkup } from '../../web/watch-mini.mjs'

const example = () => JSON.parse(readFileSync(new URL('../web/kick.json', import.meta.url)))
const canvas = () => createCanvas(684, 444)
const image = (c) => c.toBuffer('image/png')

test('네 종목 미니의 리얼 3D는 대기·숨김 및 화면 좌표 전환 뒤 선택을 유지한다', (t) => {
  for (const sport of ['soccer', 'basketball', 'tennis', 'baseball']) {
    const dom = new JSDOM(miniMarkup)
    t.after(() => dom.window.close())
    const $ = (id) => dom.window.document.getElementById('watch' + id)
    let updates = 0
    const ui = miniControls(
      $,
      () => {},
      sport,
      () => updates++
    )
    const button = $('Views').querySelector('[data-watch-view=real]')
    assert.equal(ui.automatic, sport === 'soccer')
    assert.deepEqual([...$('Views').children].map(b => b.dataset.watchView), ['flat', 'tilt', 'follow', 'real'])
    assert.equal(ui.camera, 'flat')
    assert.equal(button.getAttribute('aria-label'), '리얼 3D')
    button.click()
    button.click()
    assert.equal(ui.automatic, false)
    assert.equal(ui.camera, 'real')
    assert.equal(button.getAttribute('aria-pressed'), 'true')
    assert.equal(updates, 1)
    ui.display(true, true, '', 'real')
    assert.match($('Scene').getAttribute('aria-label'), /리얼 3D/)
    $('Scene').dataset.imageSpace = 'true'
    ui.display(true, true, '', 'real')
    assert.match($('Scene').getAttribute('aria-label'), /화면 기준 2D/)
    ui.display(true, false, '카메라 전환')
    assert.equal($('MiniWait').hidden, false)
    ui.display(false, false, '')
    assert.equal($('Mini').hidden, true)
    assert.equal(ui.camera, 'real')
  }
})

test('실제 킥 · 각 시점의 원근과 선수, 보간 프레임이 다르고 탐색·정지는 재현 가능하다', () => {
  const r = example(),
    e = empty(),
    before = structuredClone(r)
  const c = canvas()
  const paint = (t, smooth = true, mode = 'real', target = c) => {
    assert.ok(watchPitch(target, r, e, mode, { t, smooth }))
    return image(target)
  }
  const real = paint(2.6)
  assert.notDeepEqual(real, paint(2.6, true, 'tilt'))
  assert.notDeepEqual(real, paint(2.6, true, 'follow'))
  assert.deepEqual(real, paint(2.6))
  assert.notDeepEqual(real, paint(2.63))
  paint(4.4)
  assert.deepEqual(real, paint(2.6))
  const paused = paint(2.63, false)
  assert.deepEqual(paused, paint(2.63, false, 'real', canvas()))
  assert.deepEqual(paused, paint(2.63, false))
  assert.deepEqual(r, before)
})

test('세 입체 시점에서 전술은 잔디와 선수 사이에만 나오고 화면·보류·직전·중단에서는 숨는다', () => {
  const r = example(),
    e = empty(),
    c = canvas()
  let calls = 0
  function drawTactics(ctx, p, t) {
    calls++
    assert.equal(t, 2.6)
    const [x, y] = p(29, 56)
    assert.ok(p(29, 56, 1)[1] < y && x > 0 && x < 342)
    assert.ok(ctx.getImageData(x * 2, y * 2, 1, 1).data[3])
    ctx.fillStyle = '#ff00ff'
    ctx.fillRect(0, 0, 342, 222)
  }
  const draw = (mode, cue = {}, t = 2.6) => watchPitch(c, r, e, mode, { t, cue, smooth: true, drawTactics })
  for (const mode of ['tilt', 'follow', 'real']) {
    assert.ok(draw(mode))
    const pixels = c.getContext('2d').getImageData(0, 0, 684, 444).data
    assert.ok(pixels.some((n, i) => i % 4 === 1 && n > 0))
  }
  draw('flat')
  for (const cue of [
    { gapped: true },
    { soft: true, wait: '팀 구분 확인 중' },
    { obscured: true },
    { delayed: true },
    { scene: 1 },
    { board: { screen: true } }
  ])
    draw('real', cue)
  r.frames[26].map = false
  assert.equal(draw('real'), null)
  c.dataset = {}
  assert.match(draw('real', { scene: 2, sides: [], wait: '경기장 기준점 부족' }), /2D/)
  assert.equal(c.dataset.imageSpace, 'true')
  assert.deepEqual(
    drawPitch(c, r, e, 2.6, r.frames[26], {
      viewport: { width: 342, height: 222, ratio: 2 },
      view: { mode: 'recent', frame: r.frames[25] },
      tilt: true,
      real: true,
      drawTactics
    }),
    []
  )
  r.frames[27].state = 'skip'
  assert.equal(draw('real', {}, 2.7), null)
  assert.equal(calls, 3)
})

test('빠른 킥에서 보간이 탈락해도 지금 확인된 공만 그린다', () => {
  const r = example(),
    e = empty(),
    c = canvas(),
    t = 3.2
  const cue = soccerReader()(r, e, t)
  const paint = (board) => {
    watchPitch(c, r, e, 'real', { t, smooth: true, cue: { ...cue, board } })
    return image(c)
  }
  const hidden = paint(null)
  assert.notDeepEqual(paint(cue.board), hidden)
  assert.deepEqual(paint({ ...cue.board, time: 3.1 }), hidden)
  assert.deepEqual(paint({ ...cue.board, measured: false }), hidden)
  assert.deepEqual(paint({ ...cue.board, ball: [45, 24] }), hidden)
})

test('지연 관전은 같은 장면에서 연속 확인한 표시 시각의 점만 복원한다', () => {
  const r = example(),
    e = empty(),
    t = 3,
    receivedAt = 3.2,
    read = soccerReader(),
    current = read(r, e, t),
    cue = read(r, e, receivedAt)
  for (const mode of ['tilt', 'real']) {
    const paint = (source, at = receivedAt) => {
      const c = canvas()
      watchPitch(c, r, e, mode, { t, receivedAt: at, smooth: true, cue: source })
      return image(c)
    }
    const hidden = paint(null)
    assert.notDeepEqual(paint(cue), hidden)
    assert.deepEqual(paint(cue), paint(current))
    assert.deepEqual(paint(cue, t), hidden)
    for (const patch of [
      { measured: false },
      { time: 2.9 },
      { ball: [45, 24] },
      { trail: [cue.board.ball] },
      { trail: [[45, 24], ...cue.board.trail.slice(-2)] }
    ]) assert.deepEqual(paint({ ...cue, board: { ...cue.board, ...patch } }), hidden)
    for (const patch of [{ obscured: true }, { scene: 88 }, { gapped: true }])
      assert.deepEqual(paint({ ...cue, ...patch }), hidden)
    const next = r.frames[31]
    for (const patch of [
      { state: 'off' }, { broadcastWipe: true }, { scene: 88 }, { calibrated: true }, { ballReviewed: true },
      { b: [] }, { b: next.b.with(3, 'air') }, { b: next.b.with(2, 0.1) }
    ]) {
      r.frames[31] = { ...next, ...patch }
      assert.deepEqual(paint(cue), paint(null))
    }
    r.frames[31] = next
  }
})

for (const mode of ['tilt', 'real'])
  test('빠른 킥 표본 사이에서 같은 위치의 실측 공만 선명하게 그린다 · ' + mode, () => {
    const r = example(), e = empty(), read = soccerReader(), c = canvas()
    const ctx = c.getContext('2d'), fill = ctx.fill, dash = ctx.setLineDash
    const shadow = mode === 'real' ? '#1124189c' : '#102c2aa6'
    let alpha, dotted, shadowDrawn
    ctx.fill = (...args) => {
      if (shadowDrawn) alpha = ctx.globalAlpha
      if (ctx.fillStyle === shadow) shadowDrawn = true
      fill.apply(ctx, args)
    }
    ctx.setLineDash = (pattern) => {
      if (alpha != null && pattern.length) dotted = true
      dash.call(ctx, pattern)
    }
    function paint(t, cue = read(r, e, t), camera = mode) {
      alpha = undefined
      shadowDrawn = dotted = false
      watchPitch(c, r, e, camera, { t, smooth: true, cue })
      return { alpha, dotted }
    }
    for (const frame of r.frames.slice(29, 34))
      for (const offset of [0, 0.025, 0.05, 0.075])
        assert.deepEqual(paint(frame.t + offset), { alpha: 1, dotted: false }, String(frame.t + offset))
    const t = 3.12597, cue = read(r, e, t)
    assert.deepEqual(paint(t, cue), { alpha: 1, dotted: false })
    const estimated = paint(t, null)
    assert.ok(estimated.alpha > 0 && estimated.alpha < 0.2 && estimated.dotted)
    for (const patch of [
      { scene: 88 }, { obscured: true }, { board: { ...cue.board, measured: false } },
      { board: { ...cue.board, time: 3.2 } }, { board: { ...cue.board, ball: [1, 1] } }
    ]) assert.deepEqual(paint(t, { ...cue, ...patch }), estimated)
    if (mode === 'tilt') assert.deepEqual(paint(t, cue, 'follow'), estimated)
    // The ball is already moving away from the observation here.
    for (const time of [3.425, 3.45, 3.475]) assert.deepEqual(paint(time), paint(time, null))
    r.frames[31].b = []
    const missing = paint(t, cue)
    assert.ok(missing.alpha > 0 && missing.alpha < 0.1 && missing.dotted)
    r.frames[32].b = r.frames[30].b
    assert.ok(paint(t, cue).dotted)
  })

test('4 Hz에서 양쪽 관측 사이로 움직이며 중단 뒤 새 구도는 이전 카메라와 분리된다', () => {
  const r = example(),
    e = empty(),
    c = canvas()
  r.fps = 4
  r.frames = Array.from({ length: 8 }, (_, i) => ({
    t: i / 4,
    scene: 1,
    state: 'play',
    map: true,
    owner: 7,
    b: [90 + i * 4, 45, 0.8, 'expert', 40 + i, 30],
    p: [[7, 'H', 'player', 80 + i * 4, 30, 100 + i * 4, 88, 39 + i, 30]]
  }))
  const paint = (target, t) => {
    watchPitch(target, r, e, 'real', { t, smooth: true })
    return image(target)
  }
  const frames = new Set()
  for (let i = 0; i < 12; i++) frames.add(paint(c, 0.5 + i / 60).toString('base64'))
  assert.equal(frames.size, 12)
  e.skip = [[0.7, 0.73]]
  assert.equal(watchPitch(c, r, e, 'real', { t: 0.71, smooth: true }), null)
  assert.deepEqual(paint(c, 0.75), paint(canvas(), 0.75))
})

test('demo 19.8초 · 작전 경로와 공을 담고 짧은 누락은 구도만 유지하며 근접은 그대로다', () => {
  const r = JSON.parse(readFileSync(new URL('../web/demo.json', import.meta.url)))
  const e = empty(),
    cue = soccerReader()(r, e, 19.8)
  const anchors = cue.board.passes.flat()
  assert.equal(anchors.length, 4)
  function readCamera(c, mode, t, points, smooth = true) {
    let project
    function drawTactics(ctx, p) {
      project = p
    }
    drawTactics.anchors = points
    watchPitch(c, r, e, mode, { t, smooth, drawTactics })
    assert.ok(project)
    const visible = [...anchors, cue.board.ball].map((q) => project(...q))
    return { visible, scale: visible[0][2] }
  }
  const c = canvas()
  const wide = readCamera(canvas(), 'tilt', 19.8)
  const zoom = readCamera(c, 'tilt', 19.8, anchors)
  assert.ok(zoom.scale > wide.scale * 2)
  for (const view of [zoom, readCamera(canvas(), 'real', 19.8, anchors)]) {
    for (const [x, y] of view.visible) assert.ok(x > 16 && x < 326 && y > 22 && y < 196)
  }
  for (const t of [19.9, 20, 20.1, 20.2]) assert.deepEqual(readCamera(c, 'tilt', t), zoom)
  const returning = readCamera(c, 'tilt', 20.3)
  assert.ok(returning.scale < zoom.scale && returning.scale > wide.scale)
  assert.deepEqual(readCamera(c, 'tilt', 19.8), wide)
  assert.deepEqual(readCamera(canvas(), 'follow', 19.8, anchors), readCamera(canvas(), 'follow', 19.8))
  assert.deepEqual(
    readCamera(canvas(), 'tilt', 19.8, [
      [34, 32],
      [120, 90]
    ]),
    wide
  )
})

test('킥 2.6초 리얼 중계에서 골문 양쪽과 수비벽, 공이 함께 보인다', () => {
  const r = example(),
    e = empty(),
    t = 2.6
  const cue = soccerReader()(r, e, t)
  let project
  watchPitch(canvas(), r, e, 'real', {
    t,
    cue,
    smooth: true,
    drawTactics: (ctx, p) => {
      project = p
    }
  })
  const posts = [
    [0, 30.34, 2.44],
    [-2.3, 37.66],
    [0, 37.66]
  ]
  const wall = r.frames[26].p.filter((q) => q[7] > 16 && q[7] < 20).map((q) => q.slice(7))
  assert.ok(wall.length >= 5)
  for (const q of [...posts, ...wall, cue.board.ball]) {
    const [x, y] = project(...q)
    assert.ok(x > 10 && x < 332 && y > 14 && y < 208)
  }
})

test('공 쪽으로 돌아설 때 짧은 회전 방향을 택하고 멈춘 시각에는 더 돌지 않는다', () => {
  const lens = (previous, dt) => broadcastCamera(342, 222, { players: [], ball: [50, 30] }, previous?.framing, dt)
  const a = lens()
  a.facing(7, Math.PI - 0.06)
  a.facing(8, 0)
  const b = lens(a, 1 / 60)
  const angle = b.facing(7, -Math.PI + 0.06)
  assert.ok(angle > Math.PI - 0.06 && angle < Math.PI)
  const turning = b.facing(8, Math.PI)
  assert.ok(turning > 0 && turning < 0.2)
  assert.equal(lens(b, 0).facing(8, Math.PI), turning)
  assert.equal(lens().facing(8, Math.PI), Math.PI)
})

test('프리킥 60Hz 연속 재생에서 수비벽을 그릴 때도 양쪽 기둥, 키커와 공을 놓치지 않는다', () => {
  const r = example(),
    e = empty(),
    c = canvas(),
    read = soccerReader()
  let frames = 0,
    lastPost
  for (let tick = 144; tick <= 234; tick++) {
    const t = tick / 60,
      cue = read(r, e, t)
    const wall = liveWall(r, e, t)?.wall
    const frame = r.frames.findLast((f) => f.t <= t)
    const drawTactics = (ctx, project) => {
      if (!wall) return
      frames++
      assert.equal(wall.points.length, 3)
      const kicker = frame.p.find((p) => p[0] === wall.taker)
      const points = [[0, 30.34, 2.44], [0, 37.66], [-2.3, 30.34], kicker.slice(7), ...wall.points]
      if (cue.board?.ball) points.push(cue.board.ball)
      for (const q of points) {
        const [x, y] = project(...q)
        assert.ok(x >= 12 && x <= 330 && y >= 12 && y <= 210, t + 's ' + q + ' → ' + [x, y])
      }
      const post = project(0, 34)[0]
      if (lastPost != null) assert.ok(Math.abs(post - lastPost) < 3, t + 's')
      lastPost = post
    }
    drawTactics.anchors = wall?.points
    watchPitch(c, r, e, 'real', { t, cue, smooth: true, drawTactics })
  }
  assert.ok(frames >= 68)
})

test('갑자기 먼 전술 지점이 들어와도 카메라는 서서히 이동하고 빠른 공은 화면 안에 남는다', () => {
  const aim = (previous, ball, route) =>
    broadcastCamera(342, 222, { players: [], ball }, previous?.framing, 1 / 60, route)
  let camera = aim(
    null,
    [24, 31],
    [
      [24, 31],
      [30, 33]
    ]
  )
  for (let i = 0; i < 60; i++) {
    const prior = camera
    camera = aim(
      prior,
      [24, 31],
      [
        [24, 31],
        [101, 66]
      ]
    )
    const [x, y, k] = camera(24, 31)
    const [a, b, zoom] = prior(24, 31)
    assert.ok(Math.hypot(a - x, b - y) < 8)
    assert.ok(Math.abs(k / zoom - 1) < 0.03)
    assert.ok(x >= 12 && x <= 330 && y >= 12 && y <= 210)
  }
  for (const ball of [
    [103, 65],
    [4, 2],
    [105, 0],
    [0, 68]
  ]) {
    camera = aim(camera, ball, [
      [44, 28],
      [56, 30]
    ])
    const [x, y] = camera(...ball)
    assert.ok(x >= 12 && x <= 330 && y >= 12 && y <= 210)
  }
})

test('에버턴 6.45초부터 30fps로 긴 공과 추격 선수를 담고 공 소실·재관측에도 구도가 이어진다', () => {
  const r = JSON.parse(readFileSync(new URL('../web/demo.json', import.meta.url)))
  const e = empty(),
    c = canvas()
  let prior, start
  for (let i = 0; i <= 120; i++) {
    const t = 6.45 + i / 30
    let project
    watchPitch(c, r, e, 'real', {
      t,
      receivedAt: t,
      playing: true,
      smooth: true,
      drawTactics(ctx, p) {
        project = p
      }
    })
    const inside = (point) => {
      const [x, y] = project(...point)
      return x > 10 && x < 332 && y > 10 && y < 212
    }
    const motion = fieldMotion(r, e, t)
    const visible = [...motion.bodies.values()].filter(
      ({ brief, bridged, point }) =>
        !brief && !bridged && point[2] !== 'ref' && inside(point.slice(7)) && inside([...point.slice(7), 1.9])
    )
    assert.ok(visible.length >= 2, t + 's')
    if (motion.ball) assert.ok(inside(motion.ball.point), t + 's')
    const { x, y, span } = project.framing
    if (prior) {
      assert.ok(Math.hypot(x - prior.x, y - prior.y) <= (prior.span * 0.85) / 30 + 1e-8)
      assert.ok(Math.abs(Math.log(span / prior.span)) <= 0.9 / 30 + 1e-8)
    } else start = x
    prior = project.framing
  }
  assert.ok(prior.x > start + 12)
})

test('넓은 화면에서도 골키퍼와 추격자를 담고 한 프레임의 먼 오검출에 급회전하지 않는다', () => {
  const players = [
    [1, 'H', 'keeper', 0, 0, 0, 0, 101, 32],
    [2, 'A', 'player', 0, 0, 0, 0, 80, 40],
    [3, '?', 'ref', 0, 0, 0, 0, 91, 14]
  ]
  const aim = (ball, prior) => broadcastCamera(1280, 540, { ball, players }, prior?.framing, 1 / 30)
  const first = aim([91, 14])
  for (const q of [
    [91, 14],
    [101, 32],
    [80, 40],
    [80, 40, 1.9]
  ]) {
    const [x, y] = first(...q)
    assert.ok(x > 40 && x < 1240 && y > 20 && y < 520)
  }
  let camera = first
  for (const ball of [null, [6, 60], [91, 14]]) {
    const prior = camera.framing
    camera = aim(ball, camera)
    const { x, y, span } = camera.framing
    assert.ok(Math.hypot(x - prior.x, y - prior.y) <= (prior.span * 0.85) / 30 + 1e-8)
    assert.ok(Math.abs(Math.log(span / prior.span)) <= 0.9 / 30 + 1e-8)
  }
  for (let i = 0; i < 60; i++) camera = aim([80, 40], camera)
  assert.ok(camera.framing.span < first.framing.span * 0.8)
})

test('초속 30m로 멀어지는 공을 따라 줌을 넓히며 마지막 추격자도 놓치지 않는다', () => {
  const players = [20, 21, 22].map((x) => [x, 'A', 'player', 0, 0, 0, 0, x, 34])
  let camera
  for (let i = 0; i <= 60; i++) {
    const ball = [20 + i, 34]
    camera = broadcastCamera(342, 222, { players, ball }, camera?.framing, 1 / 30)
    for (const q of [ball, [22, 34]]) {
      const [x, y] = camera(...q)
      assert.ok(x >= 12 && x <= 330 && y >= 12 && y <= 210, i + 'f ' + q)
    }
  }
})
