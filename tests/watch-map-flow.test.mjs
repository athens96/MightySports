import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { foot, web, read, moduleAt } from './fixtures.mjs'
import { mapFlow, watchRadar, pitchFraming } from '../web/watch-map.mjs'
import { playerMotion } from '../web/watch-motion.mjs'
import { CourtHistory } from '../web/court-analysis.mjs'
import { viewAt, liveCourtMap } from '../web/court-render.mjs'
import { courtWatch } from '../web/court-watch.mjs'
import { readCourt } from '../web/court-schema.mjs'

const { createCanvas } = createRequire(foot + '/index.mjs')('@napi-rs/canvas')
const { empty } = await moduleAt(foot, 'match.mjs')
const { soccerReader } = await moduleAt(foot, 'commentary.mjs')
const { watchPitch, liveSoccerMap } = await moduleAt(foot, 'pitch.mjs')
const json = (dir, name) => JSON.parse(read(dir, name))

function picture(i) {
  const t = i / 10
  return {
    t,
    scene: 1,
    sport: 'soccer',
    sides: [{ id: 'H', color: '#f42851' }],
    board: {
      time: t,
      screen: true,
      size: [16, 9],
      ball: [5 + i, 4],
      players: [{ id: 0, side: 'H', label: 'T0', xy: [1 + i * 0.4, 3] }]
    }
  }
}

test('화면 궤적은 연속된 원래 관측만 쓰고 탐색과 시점 전환에서 끊는다', () => {
  const start = () => {
    const next = mapFlow()
    for (let i = 0; i < 3; i++) next(picture(i))
    return next
  }
  const next = start()
  const frame = picture(3),
    before = structuredClone(frame)
  const path = next(frame)
  assert.deepEqual(
    path.runs[0].path,
    [0, 1, 2, 3].map((i) => picture(i).board.players[0].xy)
  )
  assert.deepEqual(
    path.ball,
    [0, 1, 2, 3].map((i) => picture(i).board.ball)
  )
  assert.deepEqual(frame, before)
  assert.equal(next(picture(3)), path)
  for (const patch of [
    { scene: 2 },
    { revision: 1 },
    { period: 2 },
    { t: 0.1 },
    { gapped: true },
    { obscured: true }
  ]) {
    const flow = start()({ ...picture(3), ...patch })
    assert.ok(!flow?.runs.length && !(flow?.ball.length > 1))
  }
  for (const patch of [
    { screen: false },
    { size: [12, 9] },
    { relative: true },
    { segment: 1 },
    { registration: 'tripod' },
    { time: 0.05 }
  ]) {
    const c = picture(3)
    Object.assign(c.board, patch)
    const flow = start()(c)
    assert.ok(!flow.runs.length && flow.ball.length <= 1)
  }
  assert.deepEqual(start()(picture(8)).runs, [])
  for (const patch of [
    { id: 1 },
    { side: 'A' },
    { side: '?' },
    { label: 'T9' },
    { unstable: true },
    { corrected: true },
    { estimated: true },
    { outside: true },
    { xy: [14, 2] },
    { xy: [NaN, 3] }
  ]) {
    const c = picture(3)
    Object.assign(c.board.players[0], patch)
    assert.deepEqual(start()(c).runs, [])
  }
  for (const players of [[], [...frame.board.players, ...structuredClone(frame.board.players)]]) {
    const advance = start()
    advance({ ...frame, board: { ...frame.board, players, ball: null } })
    const fresh = advance(picture(4))
    assert.deepEqual(fresh.runs, [])
    assert.equal(fresh.ball.length, 1)
  }
  assert.deepEqual(start()({ ...frame, board: { ...frame.board, ballEstimated: true } }).ball, [])
  assert.equal(start()({ ...frame, board: { ...frame.board, ball: [15, 8] } }).ball.length, 1)
})

test('같은 추적 번호의 중복·라벨 변경을 선수 보간에 쓰지 않는다', () => {
  const a = picture(0).board,
    b = picture(1).board
  for (const players of [[{ ...a.players[0], label: 'T3' }], [...a.players, ...structuredClone(a.players)]])
    assert.deepEqual(playerMotion([{ ...a, players }, b], true)(0.5), b.players)
})

test('기본 미니맵은 부드러운 재생 중에도 관측한 선수 경로를 표시하고 멈추면 지운다', () => {
  const canvas = createCanvas(456, 296)
  const ctx = canvas.getContext('2d'),
    stroke = ctx.stroke.bind(ctx)
  let tails = 0
  ctx.stroke = () => {
    if (ctx.strokeStyle === '#ff95c7') tails++
    stroke()
  }
  let close = false
  const paint = watchRadar(
    { performance: { now: () => 0 } },
    canvas,
    () => close,
    () => ({ id: 0 })
  )
  for (let i = 0; i < 4; i++) {
    const c = picture(i)
    paint({ ...c, board: { ...c.board, observedBoard: c.board } }, false)
  }
  assert.ok(tails > 0)
  tails = 0
  close = true
  const c = picture(4)
  paint({ ...c, board: { ...c.board, observedBoard: c.board } }, false)
  assert.equal(tails, 0)
  paint(picture(4), false)
  assert.equal(tails, 0)
})

test('실제 축구 표본에서 기본 경로가 늘고 보정이 끊긴 경우에도 화면 좌표만으로 표시한다', () => {
  const record = json(foot, 'demo.json'),
    ed = empty(),
    reader = soccerReader(),
    advance = mapFlow()
  const canvas = createCanvas(684, 444)
  const radar = createCanvas(456, 296),
    ctx = radar.getContext('2d')
  const stroke = ctx.stroke.bind(ctx)
  let drew = false
  ctx.stroke = () => {
    if (ctx.strokeStyle === '#ffffffb0') drew = true
    stroke()
  }
  const paint = watchRadar({ performance: { now: () => 0 } }, radar)
  let old = 0,
    now = 0,
    live = 0
  for (const f of record.frames) {
    const c = reader(record, ed, f.t, '')
    const motion = liveSoccerMap(record, ed, f.t, c)
    const flow = advance(c)
    if (c.board?.moves?.length) old++
    if (c.board?.moves?.length || flow?.runs.length) now++
    drew = false
    paint(motion ? { ...c, board: motion } : c, !motion)
    if (motion && drew) live++
  }
  assert.ok(now > old + 80 && live > 80)
  // Drop the calibration and field coordinates, retaining the detector's
  // original image boxes, confidences, scenes and time stamps.
  for (const f of record.frames) {
    f.map = null
    f.p = f.p.map((p) => p.slice(0, 7))
    f.b = f.b.slice(0, 4)
  }
  const camera = soccerReader()
  let screen = 0,
    extra = 0
  for (const f of record.frames) {
    const cue = camera(record, ed, f.t, '')
    if (cue.board) {
      screen++
      continue
    }
    const caption = watchPitch(canvas, record, ed, 'flat', { t: f.t, cue, smooth: true })
    if (!caption) continue
    assert.match(caption, /화면 위치.*거리 미측정/)
    assert.equal(cue.wait, '경기장 기준점 부족')
    assert.equal(watchPitch(canvas, record, ed, 'flat', { t: f.t, cue: { ...cue, obscured: true } }), null)
    extra++
  }
  assert.ok(screen > 200 && extra > 50)
  console.log({ frames: record.frames.length, old, now, live, screen, extra })
})

test('농구·테니스 실제 코트 좌표에서 이동을 읽고 야구 투구 경로는 원본에 맡긴다', () => {
  for (const file of ['court-teamtrack.json', 'court-davis.json']) {
    const record = readCourt(json(web, file)),
      history = new CourtHistory(record),
      advance = mapFlow()
    const canvas = createCanvas(456, 296),
      ctx = canvas.getContext('2d')
    const paint = watchRadar({ performance: { now: () => 0 } }, canvas)
    const stroke = ctx.stroke.bind(ctx)
    let count = 0,
      painted = 0,
      drew = false
    ctx.stroke = () => {
      if (ctx.strokeStyle === '#ffffffb0') drew = true
      stroke()
    }
    for (const f of history.frames) {
      const cue = courtWatch(history, f.t, '')
      if (advance(cue)?.runs.length) count++
      const display = liveCourtMap(cue, viewAt(history, f.t, { playing: true, playback: true, smooth: true }))
      drew = false
      paint(display ? { ...cue, board: display } : null, false)
      if (drew) painted++
    }
    assert.ok(count > history.frames.length * 0.4)
    assert.ok(painted > history.frames.length * 0.4)
    console.log({ file, frames: history.frames.length, count, painted })
  }
  const advance = mapFlow()
  for (let i = 0; i < 5; i++) assert.equal(advance({ ...picture(i), sport: 'baseball' }), undefined)
})

test('보정 전 한 명만 보여도 현재 프레임만 사용하며 낮은 신뢰도와 공백은 비운다', () => {
  const record = json(foot, 'demo.json'),
    ed = empty()
  const first = record.frames[0]
  first.map = null
  first.b = [320, 200, 0.1, 'expert']
  first.p = []
  const cue = {
    t: first.t,
    scene: first.scene,
    period: first.period,
    sport: 'soccer',
    wait: '경기장 기준점 부족',
    sides: []
  }
  const canvas = createCanvas(684, 444)
  const paint = () => watchPitch(canvas, record, ed, 'flat', { t: first.t, cue, smooth: true })
  assert.equal(paint(), null)
  first.p = [[1, 'H', 'player', 100, 210, 116, 270]]
  assert.match(paint(), /화면 위치/)
  first.state = 'close'
  assert.equal(paint(), null)
})

test('킥 3.1초 자동 확대는 선수와 공을 모두 담고 화면 이동·시점 선택·정지 판독을 구분한다', () => {
  const r = json(foot, 'kick.json'),
    ed = empty(),
    read = soccerReader(),
    frame = pitchFraming()
  let prior,
    seen = 0
  for (const f of r.frames) {
    const c = read(r, ed, f.t, ''),
      b = c.board,
      area = frame(c)
    if (f.t < 1.3 || f.t > 3.5) continue
    assert.ok(area?.scale > 1.5 && area.scale <= 2.15)
    if (prior) assert.ok(Math.abs(prior.scale - area.scale) < 0.08)
    prior = area
    for (const [x, y] of [b.ball, ...b.players.map((p) => p.xy)]) {
      assert.ok(x >= area.left && x <= area.left + 105 / area.scale)
      assert.ok(y >= area.top && y <= area.top + 68 / area.scale)
    }
    seen++
    if (f.t !== 3.1) continue
    const live = liveSoccerMap(r, ed, f.t, c)
    assert.deepEqual(live.ball, b.ball)
    assert.deepEqual(live.trail, [])
    const canvas = createCanvas(456, 296),
      ctx = canvas.getContext('2d')
    const scale = ctx.scale.bind(ctx)
    let zoom,
      auto = true,
      reduce = false
    ctx.scale = (x, y) => {
      if (x > 1) zoom = x
      scale(x, y)
    }
    const paint = watchRadar(
      { performance: { now: () => 0 }, matchMedia: () => ({ matches: reduce }) },
      canvas,
      () => false,
      () => null,
      () => auto
    )
    paint({ ...c, board: live }, false)
    assert.ok(zoom > 6)
    paint(c, false, true)
    assert.ok(zoom < 4)
    reduce = true
    paint(c, false)
    assert.ok(zoom < 4)
    reduce = false
    auto = false
    paint(c, false)
    assert.ok(zoom < 4)
    for (const patch of [
      { screen: true },
      { relative: true },
      { players: b.players.slice(0, 3) },
      { ball: [90, 44] },
      { time: 5 }
    ]) {
      assert.equal(pitchFraming()({ ...c, board: { ...b, ...patch } }), null)
    }
    const reset = pitchFraming()
    assert.ok(reset(c))
    assert.equal(reset({ ...c, scene: 10, board: { ...b, ball: null } }), null)
    console.log({ time: f.t, scale: area.scale, players: b.players.length, ball: b.ball })
  }
  assert.equal(seen, 23)
})
