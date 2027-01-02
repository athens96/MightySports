import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { foot } from '../tools/sources.mjs'
import { chronicle } from '../web/court-analysis.mjs'
import { courtMiniOptions } from '../web/court-app.mjs'
import { arenaPlay, courtRun } from '../web/court-arena.mjs'
import { courtDemo } from '../web/court-demos.mjs'
import { one, dist } from '../web/court-math.mjs'
import { courtPose } from '../web/court-poses.mjs'
import { renderCourt, viewAt } from '../web/court-render.mjs'
import { frame, person, record } from './court-helpers.mjs'

const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
const moving = { playback: true, playing: true, smooth: true }
const load = (name) =>
  chronicle(JSON.parse(readFileSync(new URL('../web/court-' + name + '.json', import.meta.url))))
const hoops = chronicle(courtDemo('basketball'))
const doubles = chronicle(courtDemo('tennis', 'doubles'))
const teamtrack = load('teamtrack')
const davis = load('davis')
const stroke = davis.events.find((e) => e.kind === 'stroke' && e.id === 'P04' && e.t === 6.9)
const reviewed = { ...davis, events: [{ ...stroke, verdict: 'keep' }] }

function action(h, t, id, still = false) {
  const v = viewAt(h, t, moving)
  return courtPose(h, v, one(v.frame, id), 0, still)
}

test('MS-113 · 훈련 타점과 실제 기록의 확인 지연을 같은 재생 초로 환산한다', () => {
  for (const [h, t, id, key, seconds] of [
    [hoops, 6.15, 'A3', 'basketball', 0.75],
    [teamtrack, 24.024, 'P05', 'basketball', 0.8835],
    [doubles, 0.65, 'A1', 'tennis', 1.367],
    [doubles, 0.79, 'A1', 'tennis', 1.507],
    [doubles, 1.8, 'B1', 'te_return', 0.983],
    [doubles, 3.1, 'A2', 'te_volley', 0.8],
    [reviewed, 7.15, 'P04', 'te_return', 1.233]
  ]) {
    const pose = action(h, t, id)
    assert.equal(pose.motion.key, key)
    assert.equal(pose.motion.seconds, seconds)
    assert.equal(action(h, t, id, true).motion, undefined)
    const v = viewAt(h, t, moving)
    const partial = { ...h, frames: h.frames.slice(0, v.index + 1), events: h.events.filter((e) => e.known <= t) }
    assert.deepEqual(courtPose(partial, v, one(v.frame, id), 0, false), pose)
    assert.deepEqual(
      v.frame.players.filter((p) => courtPose(h, v, p, 0, false).motion).map((p) => p.id),
      [id]
    )
  }
  assert.equal(action(reviewed, stroke.known - 0.001, 'P04').motion, undefined)
  assert.equal(action(davis, 7.15, 'P04').ready, true)
  assert.equal(action(davis, 7.15, 'P04').strike, undefined)
  assert.deepEqual(action({ ...davis, events: [{ ...stroke, verdict: 'reject' }] }, 7.15, 'P04'), {})
})

test('MS-121 · 제외가 알려진 뒤에만 같은 타점의 자동 준비를 숨기고 역탐색하면 복원한다', () => {
  const frames = Array.from({ length: 11 }, (_, i) => frame(i / 10, [person('A1', 4, 5)]))
  const h = chronicle(record(frames, 'tennis', { source: 'file' }))
  const candidate = { kind: 'stroke', id: 'A1', scene: 1, t: 0.5, known: 0.6, verdict: 'pending' }
  const reject = { ...candidate, t: 0.3, known: 0.3, verdict: 'reject' }
  const pose = (events, t = 0.85) => action({ ...h, events }, t, 'A1')
  const ready = pose([candidate])
  assert.ok(ready.ready && ready.motion)
  assert.deepEqual(pose([reject, candidate]), {})
  assert.deepEqual(pose([{ ...reject, t: 0.19, known: 0.19 }, candidate]), {})
  assert.deepEqual(pose([candidate, { ...reject, t: 0.5, known: 0.6 }]), {})
  const delayed = [candidate, { ...reject, t: 0.7, known: 0.8 }]
  assert.deepEqual(pose(delayed, 0.8), {})
  assert.deepEqual(pose(delayed, 0.799), pose([candidate], 0.799))
  for (const change of [{ id: 'B1' }, { scene: 2 }, { t: 0.18 }, { kind: 'bounce' }])
    assert.deepEqual(pose([{ ...reject, ...change }, candidate]), ready)
  for (const change of [{ manual: true }, { verdict: 'keep' }]) {
    const hit = { ...candidate, ...change }
    assert.equal(pose([reject, hit]).strike, 1)
    assert.deepEqual(pose([reject, hit, { ...candidate, kind: 'serve', known: 0.7 }]), pose([hit]))
  }
})

function layup() {
  const p = person('A1', 25, 7)
  const rows = [
    frame(0, [{ ...p, action: 'layup' }], p.id),
    frame(0.1, []),
    frame(0.2, [p]),
    frame(0.3, [p], null, null, { scene: 2 })
  ]
  return chronicle(record(rows, 'basketball', { source: 'file' }))
}

test('MS-113 · 레이업은 공백에서 선수를 만들지 않고 같은 장면의 복귀 때에만 이어진다', () => {
  const h = layup()
  assert.equal(action(h, 0, 'A1').motion.seconds, 1.233)
  assert.equal(action(h, 0.2, 'A1').motion.key, 'korbleger')
  assert.equal(action(h, 0.2, 'A1').motion.seconds, 1.433)
  assert.equal(action(h, 0.3, 'A1').motion, undefined)
  const v = viewAt(h, 0, moving)
  const p = one(v.frame, 'A1')
  for (const patch of [
    { untouched: true },
    { contact: null, control: null },
    { contact: { id: 'A2' } },
    { control: 'A2' }
  ]) {
    const frames = [{ ...h.frames[0], ...patch }]
    assert.equal(courtPose({ ...h, frames }, v, p, 0, false).motion, undefined)
  }
  for (const key of ['unstable', 'estimated', 'outside', 'corrected', 'occluded'])
    assert.deepEqual(courtPose(h, v, { ...p, [key]: true }, 0, false), {})
})

test('MS-113 · 같은 관측 화면에서 실측 슛과 복식 타자의 동작만 바뀌며 역탐색과 복기는 재현된다', () => {
  for (const [h, t, id] of [
    [teamtrack, 24.024, 'P05'],
    [reviewed, 7.15, 'P04']
  ]) {
    const before = JSON.stringify([h.frames, h.events, h.record])
    const muted =
      h === reviewed
        ? { ...h, events: [] }
        : {
            ...h,
            frames: h.frames.map((f) => ({
              ...f,
              players: f.players.map((p) => (p.id === id ? { ...p, action: undefined } : p))
            }))
          }
    for (const camera of ['tilt', 'follow', 'real', 'flat']) {
      const canvas = createCanvas(245, 159)
      canvas.ownerDocument = { createElement: () => createCanvas(1, 1) }
      for (const mode of [{ compare: false }, {}, { replay: true }, { analyzing: true }, { playing: false }]) {
        const opts = {
          ...moving,
          camera,
          ...mode,
          focus: camera === 'follow' && mode.compare === false ? id : undefined
        }
        const visual = viewAt(h, t, opts)
        const settings = mode.compare === false ? { ...opts, view: visual } : courtMiniOptions(h, t, visual, opts)
        const draw = (history) => {
          const v = renderCourt(canvas, history, t, settings)
          assert.deepEqual(v.frame.ball, settings.view.frame.ball)
          return canvas.toBuffer('image/png')
        }
        const first = draw(h)
        renderCourt(canvas, h, t + 1, opts)
        assert.ok(first.equals(draw(h)))
        assert.equal(first.equals(draw(muted)), camera === 'flat', [camera, t, JSON.stringify(mode)].join(' '))
      }
    }
    assert.equal(JSON.stringify([h.frames, h.events, h.record]), before)
  }
})

test('MS-113 · 실측 공의 높이가 닿는 범위이면 손끝과 라켓 면이 실제 공에 닿는다', () => {
  for (const sport of ['basketball', 'tennis']) {
    const player = { ...person('A1', 4, 5), action: 'layup' }
    const ball = { x: 4.42, y: 4.83, z: sport === 'tennis' ? 1.32 : 2.1, aerial: true, source: 'racket', q: 0.99 }
    const f = frame(0, [player], player.id, ball, { attack: 1 })
    const h = chronicle(record([f], sport, { source: 'file' }))
    if (sport === 'tennis') h.events = [{ t: 0, known: 0, scene: 1, id: 'A1', kind: 'stroke', manual: true }]
    for (const camera of ['follow', 'real']) {
      const canvas = createCanvas(245, 159)
      canvas.ownerDocument = { createElement: () => createCanvas(1, 1) }
      const view = renderCourt(canvas, h, 0, { ...moving, camera })
      const c = canvas.getContext('2d')
      const endpoints = []
      const method = sport === 'tennis' ? 'ellipse' : 'lineTo'
      const draw = c[method].bind(c)
      c[method] = (x, y, ...args) => {
        endpoints.push({ x, y })
        draw(x, y, ...args)
      }
      const point = arenaPlay(c, view.chart, view, new Map(), h, null, false)
      assert.ok(dist(point, view.chart.project(ball, ball.z)) < 1e-6)
      assert.ok(
        endpoints.some((q) => dist(point, q) < 1e-6),
        sport + ' ' + camera
      )
    }
  }
})

test('MS-113 · 같은 위치와 타점에서 점프슛과 레이업은 양쪽 3D의 하체와 상체가 모두 다르다', () => {
  const h = layup()
  const jump = structuredClone(h.frames)
  jump[0].players[0].action = 'shot'
  for (const camera of ['follow', 'real']) {
    const canvas = createCanvas(684, 444)
    const view = viewAt(h, 0, moving)
    const opts = { ...moving, view, camera, bearing: 0, altitude: 18 }
    const pixels = (frames, smooth) => {
      const { chart } = renderCourt(canvas, { ...h, frames }, 0, { ...opts, smooth })
      const p = chart.project(view.frame.players[0], 1)
      const ctx = canvas.getContext('2d')
      const crop = (y) => ctx.getImageData(p.x - p.k, y, 2 * p.k, p.k * 0.85).data
      return [crop(p.y), crop(p.y - p.k)]
    }
    for (const smooth of [true, false]) {
      const a = pixels(h.frames, smooth)
      const b = pixels(jump, smooth)
      for (let i = 0; i < 2; ++i) {
        const difference = a[i].reduce((sum, v, j) => sum + Math.abs(v - b[i][j]), 0)
        assert.ok(smooth ? difference > 1000 : difference === 0, [camera, smooth, i, difference].join(' '))
      }
    }
  }
})

test('MS-113 · 달리기는 같은 선수의 연속 전진만 허용하고 옆걸음·후진·떨림·급변·경계를 거른다', () => {
  const track = (xs) => xs.map((x, i) => frame(i / 10, [person('A1', x, 5)]))
  const run = (frames, dx = 1, dy = 0, patch = {}) => {
    const f = frames[3]
    return courtRun(frames, { frame: f, index: 3, time: f.t, ...patch }, f.players[0], dx, dy)
  }
  const slow = track([4, 4.23, 4.46, 4.69])
  const fast = track([4, 4.6, 5.2, 5.8])
  assert.ok(Math.abs(run(slow).speed - 2.3) < 1e-8)
  assert.ok(Math.abs(run(fast).speed - 6) < 1e-8)
  assert.deepEqual(run([...fast, frame(0.4, [])]), run(fast))
  assert.equal(run(fast, 0, 1), undefined)
  assert.equal(run(fast, -1, 0), undefined)
  assert.equal(run(fast, 1, 0, { decision: true }), undefined)
  assert.equal(run(fast, 1, 0, { time: 0.51 }), undefined)
  for (const xs of [
    [4, 4, 4, 4],
    [4, 4.5, 4.1, 4.55],
    [4, 4, 4, 4.8],
    [4, 4.2, 6.1, 6.3],
    [4, 4.4, 4.9, 4.9]
  ])
    assert.equal(run(track(xs)), undefined)
  for (const patch of [
    { status: 'cut' },
    { scene: 2 },
    { players: [] },
    { players: [person('A2', 5.2, 5)] },
    { players: [{ ...person('A1', 5.2, 5), estimated: true }] }
  ]) {
    const broken = fast.slice()
    broken[2] = { ...fast[2], ...patch }
    assert.equal(run(broken), undefined)
  }
})

test('MS-113 · 슛 없는 실측 이동은 3D에서만 하체가 바뀌고 정지·복기와 라켓 위치가 재현된다', () => {
  for (const [h, t, id] of [
    [teamtrack, 18.0847, 'P05'],
    [davis, 14.8, 'P02']
  ]) {
    for (const camera of ['tilt', 'follow', 'real', 'flat']) {
      const canvas = createCanvas(245, 159)
      canvas.ownerDocument = { createElement: () => createCanvas(1, 1) }
      const opts = { ...moving, camera, focus: id, trails: false }
      const settings = courtMiniOptions(h, t, viewAt(h, t, opts), opts)
      const { index, frame } = settings.view
      const p = one(frame, id)
      assert.equal(courtPose(h, settings.view, p, 0, false).motion, undefined)
      // Keep the exact same frame and trail geometry. Only break the
      // reliability of the preceding observation for the lower body.
      const frames = h.frames.slice()
      const prior = frames[index - 1]
      frames[index - 1] = {
        ...prior,
        players: prior.players.map((q) => (q.id === id ? { ...q, obscured: true } : q))
      }
      const interrupted = { ...h, frames }
      const ctx = canvas.getContext('2d')
      const ellipses = []
      const ellipse = ctx.ellipse.bind(ctx)
      ctx.ellipse = (...args) => {
        ellipses.push(args)
        ellipse(...args)
      }
      const draw = (history, options = {}) => {
        ellipses.length = 0
        const v = renderCourt(canvas, history, t, { ...settings, ...options })
        assert.deepEqual(v.frame, frame)
        return canvas.toBuffer('image/png')
      }
      const original = draw(h)
      const marks = ellipses.slice()
      assert.equal(original.equals(draw(interrupted)), camera === 'flat', camera + ' ' + id)
      if (h === davis) assert.deepEqual(ellipses, marks)
      renderCourt(canvas, h, t + 1, opts)
      assert.ok(original.equals(draw(h, { replay: true })))
      const paused = draw(h, { playing: false })
      assert.ok(paused.equals(draw(h, { playing: false })))
      assert.ok(draw(h, { smooth: false }).equals(draw(interrupted, { smooth: false })))
    }
  }
})
