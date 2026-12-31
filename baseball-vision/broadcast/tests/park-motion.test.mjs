import test from 'node:test'
import assert from 'node:assert/strict'
import { LiveScene, replayScene } from '../public/park-scene.mjs'
import { visibleEvents } from '../public/observations.mjs'
import { createCanvas } from '@napi-rs/canvas'
import * as paint from '../public/park-renderer.mjs'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import * as parks from '../public/park.mjs'

const review = (events, ms) => replayScene(events, ms, { smooth: true })
const locate = (events, ms, id = 'batter') => review(events, ms).people.find((p) => p.id === id)
const point = (ms, x, y = 257) => ({ ms, x, y })
const pitch = () => ({
  id: 5,
  view: 'plate',
  kind: 'pitch',
  startMs: 1000,
  endMs: 1800,
  ms: 1600,
  shotStart: 1000,
  signals: [],
  player: [],
  ball: [],
  platePlayers: {
    batter: Array.from({ length: 9 }, (_, i) => point(1000 + i * 100, 512 + i)),
    catcher: [point(1467, 560), point(1567, 536), point(1667, 475)]
  }
})
const separation = (p, q) => Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z)
test('뒤늦은 포수 관측과 가림이 타자를 다른 타석으로 옮기지 않는다', () => {
  const e = pitch(),
    copy = structuredClone(e)
  const at = (t) => locate([e], t)
  const x = at(1100).x
  assert.ok(x < 0)
  for (let t = 1110; t < 1800; t += 10) assert.ok(Math.abs(at(t).x - x) < 0.08)
  assert.ok(!locate([e], 1366, 'catcher'))
  assert.deepEqual(at(1666), locate([copy], 1666))
  assert.deepEqual(e, copy)
})

test('단축된 투구 궤적은 마지막 관측 시각을 고정하고 뒤늦게 공을 놓는 지점부터 그린다', () => {
  const e = pitch()
  e.ball = [0, 33, 66, 100, 133, 166].map((t, i) => point(1400 + t, 422 + i * 9, 201 + i * 4))
  const at = (t) => review([e], t).ball.at(-1)
  assert.equal(at(1399), undefined)
  assert.equal(at(1566).z, 0)
  assert.ok(at(1400).z < 9)
  assert.ok(replayScene([e], 1400).ball[0].z > 16, '정지 검토용 경로를 보존')
  for (let i = 1410; i <= 1560; i += 10) assert.ok(separation(at(i), at(i - 10)) < 0.56)
})

test('달리는 선수의 확대와 화면 흔들림은 시각화에만 반영되고 구도 단절을 건너뛰지 않는다', () => {
  const e = {
    id: 21,
    kind: 'run',
    view: 'running',
    ms: 800,
    startMs: 0,
    endMs: 1300,
    signals: ['bodyTravel'],
    ball: [],
    player: Array.from({ length: 14 }, (_, i) => ({
      ms: i * 100,
      x: 230 + i * 33,
      y: 255 + (i === 7 ? 39 : i % 2 ? -12 : 4),
      foot: 337,
      pan: [15 * i, 0]
    }))
  }
  const before = structuredClone(e)
  const p = (t) => locate([e], t, e.id)
  const a = p(120),
    b = p(1200)
  assert.ok(b.x > a.x + 0.6)
  for (let ms = 130; ms <= 1200; ms += 10) {
    assert.ok(separation(p(ms - 10), p(ms)) < 0.136)
    assert.ok(Number.isFinite(p(ms).direction))
  }
  assert.deepEqual(e, before)
  const cut = { ...e, id: 22, shotStart: 460, startMs: 520, player: e.player.slice(6) }
  assert.deepEqual(review([e, cut], 470).people, [])
  assert.deepEqual(review(visibleEvents([e], [{ kind: 'advert', start: 300, end: 700 }], 400), 400).people, [])
  e.player.splice(5, 4)
  e.player[5].y = 50
  assert.equal(p(832), undefined)
  assert.equal(p(905).path[0].ms, 900)
})

test('실시간 주루도 같은 번호의 짧은 가림만 연결하고 광고가 시작하면 비운다', () => {
  const live = new LiveScene({ smooth: true })
  const make = (ms, missing = false) => ({
    view: 'running',
    ms,
    camera: { start: 0, x: 0, y: 0 },
    ball: [],
    people: missing
      ? []
      : [{ id: 23, role: 'moving', x: 300 + ms * 0.45, y: 205 + (ms === 100 ? 30 : 0), w: 32, h: 82 }]
  })
  for (let i = 0; i <= 12; i++) live.update(make(i * 50, i === 3))
  const at = (t) => live.at(t).people[0]
  assert.ok(at(150))
  assert.ok(at(150).estimated)
  assert.ok(at(230).x > at(30).x)
  for (let t = 30; t <= 230; t += 10) assert.ok(separation(at(t - 10), at(t)) < 0.136)
  live.update({ ...make(610), view: 'blocked' })
  assert.equal(at(630), undefined)
})

const flight = (id, startMs, points, pan = false) => ({
  id,
  view: 'field',
  kind: 'flight',
  ms: startMs,
  startMs,
  endMs: points.at(-1).ms,
  shotStart: 900,
  ball: points,
  player: [],
  related: 5,
  signals: pan ? ['trackingPan'] : []
})
test('동일한 카메라의 공이 두 경로로 나뉘어도 중복된 끝점에서 좌표계를 바꾸지 않는다', () => {
  const a = flight(
    6,
    1000,
    [0, 33, 66, 100, 133].map((d, i) => ({ ...point(1000 + d, 418 + i * 5, 110 + i * 3), pan: [812, -43] }))
  )
  const b = flight(
    7,
    1133,
    [0, 33, 66, 100, 133].map((d, i) => ({
      ...point(1133 + d, 438 + i * 5, 122 + i * 3),
      pan: [812 + i * 32, -43]
    })),
    true
  )
  const events = [a, b],
    saved = structuredClone(events)
  const at = (ms) => review(events, ms).ball.at(-1)
  for (let i = 1101; i < 1225; i += 5) assert.ok(separation(at(i), at(i - 5)) < 0.32)
  assert.ok(review(events, 1150).ball[0].ms <= 1100)
  assert.deepEqual(events, saved)
  b.shotStart = 1133
  assert.ok(review(events, 1150).ball.every((p) => p.ms >= 1133))
})

test('기존 공과 겹쳐 나타난 불연속 후보는 원래의 궤적을 끊지 않는다', () => {
  const a = flight(
    8,
    1000,
    Array.from({ length: 11 }, (_, i) => point(1000 + 50 * i, 408 + i * 2, 246 + i))
  )
  const b = flight(
    9,
    1150,
    Array.from({ length: 5 }, (_, i) => point(1150 + 50 * i, 750 + i * 2, 386 + i))
  )
  for (const ms of [1140, 1150, 1230, 1350, 1380]) {
    assert.deepEqual(review([a, b], ms).ball, review([a], ms).ball)
  }
})

test('가림이 끝난 직전까지 투수의 어깨와 다리 궤적을 천천히 연결한다', () => {
  const e = pitch()
  const pose = (ms, arm) => {
    const joints = Array(24).fill(0)
    joints[1] = 40
    joints[13] = 100
    joints[10] = arm * 110
    return { ...point(ms, 432), joints }
  }
  e.player = [pose(1000, 0), pose(1100, 0), pose(1500, 1), pose(1600, 1)]
  const at = (t) => locate([e], t, 'pitcher')
  for (let t = 1110; t <= 1500; t += 10) {
    assert.ok(at(t))
    assert.ok(separation(at(t), at(t - 10)) < 0.1)
  }
})

test('장시간 주루가 실시간 버퍼의 맨 앞 위치가 사라져도 같은 속도로 이어진다', () => {
  const feed = new LiveScene({ smooth: true })
  const player = (t) => ({ id: 8, role: 'moving', x: 180 + t * 0.12, y: 215, w: 33, h: 110 })
  const samples = []
  for (let ms = 0; ms < 3900; ms += 50) {
    const scene = feed.update({ ms, view: 'running', camera: { start: 0 }, people: [player(ms)], ball: [] })
    if (scene.ms > 50) samples.push(scene.people[0])
    assert.ok(feed.frames.length <= 64)
  }
  const pace = samples.slice(1).map((p, i) => separation(p, samples[i]) / 0.05)
  assert.ok(Math.min(...pace) > 1 && Math.max(...pace) < 3)
  assert.ok(Math.max(...pace) - Math.min(...pace) < 0.5)
})

test('같은 타석에서 포수가 나중에 나타나거나 위치를 바꿔도 화면 공유의 타자는 그대로다', () => {
  const feed = new LiveScene({ smooth: true })
  for (let ms = 0; ms <= 1900; ms += 50) {
    const people = [{ id: 14, role: 'batter', x: 490, y: 260, w: 52, h: 120 }]
    if (ms >= 600) people.push({ id: 19, role: 'catcher', x: 544, y: 280, w: 64, h: 100 })
    const scene = feed.update({ ms, view: 'plate', camera: { start: 0 }, people, ball: [] })
    if (ms >= 300) assert.ok(scene.people.find((p) => p.id === 14).x < 0)
  }
})

test('근거가 없는 공백과 두 번째 공 사이에는 직전 공을 오래 고정하지 않는다', () => {
  const a = flight(
    8,
    1000,
    Array.from({ length: 9 }, (_, i) => point(1000 + 50 * i, 408 + i * 2, 246 + i))
  )
  const b = flight(
    9,
    1667,
    Array.from({ length: 5 }, (_, i) => point(1667 + 50 * i, 750 + i * 2, 386 + i))
  )
  assert.equal(review([a, b], 1580).ball.length, 0)
  assert.equal(review([a, b], 1668).ball[0].ms, 1667)
  assert.ok(review([a, b], 1490).ball.at(-1).opacity < 1)
})

test('카메라 기준점이 다시 잡힐 때 가까운 시점의 상대 위치는 맞추되 구장 관측으로 승격시키지 않는다', () => {
  const e = {
    id: 42,
    kind: 'run',
    view: 'running',
    startMs: 0,
    endMs: 800,
    ms: 800,
    shotStart: 0,
    ball: [],
    signals: [],
    player: Array.from({ length: 9 }, (_, i) => ({
      ms: i * 100,
      x: 590 - i * 3,
      y: 216,
      foot: 252,
      pan: [-720, 10],
      diamond: i >= 4 ? [460, 390, 135, -95, -135, -95, 180] : undefined
    }))
  }
  const before = structuredClone(e)
  const path = Array.from({ length: 11 }, (_, i) => locate([e], 300 + 10 * i, e.id))
  assert.equal(path[2].layout, 'relative')
  assert.equal(path.at(-1).layout, 'diamond')
  for (let i = 1; i < path.length; i++) assert.ok(separation(path[i - 1], path[i]) < 0.15)
  assert.ok(path[5].estimated)
  assert.deepEqual(e, before)
})

test('서로 다른 공이 겹쳐도 더 긴 동작을 우선하고 점 사이를 잘못 연결하지 않는다', () => {
  const a = flight(
    11,
    1000,
    [0, 33, 66, 100, 133, 166, 200].map((t, i) => point(1000 + t, 308 + i * 3, 160 - i * 3))
  )
  const b = flight(
    12,
    1100,
    [0, 33, 66, 100, 133, 166, 200].map((t, i) => point(1100 + t, 812 - i * 3, 414 + i * 3))
  )
  const both = (ms) => review([a, b], ms).ball.at(-1)
  for (const t of [1080, 1100, 1130, 1160, 1195]) assert.deepEqual(both(t), review([a], t).ball.at(-1))
  let prior
  for (let t = 1080; t < 1300; t += 10) {
    const q = both(t)
    if (q && prior) assert.ok(separation(prior, q) < 0.62)
    prior = q
  }
})

test('가림이 길어져 관측이 끊기면 선수, 이름표, 경로와 공의 불투명도를 함께 내린다', () => {
  const projection = paint.camera({ plate: true })
  const surface = createCanvas(880, 600)
  const c = surface.getContext('2d')
  const area = (opacity, ball = false) => {
    c.clearRect(0, 0, 880, 600)
    const p = {
      x: 1,
      z: 4,
      y: 0,
      ms: 360,
      direction: 0,
      number: 38,
      opacity,
      estimated: true,
      role: 'moving',
      path: [
        { x: 0, y: 0, z: 2 },
        { x: 1, y: 0, z: 4 }
      ]
    }
    const scene = {
      people: ball ? [] : [p],
      ball: ball
        ? [
            { x: 0, z: 6, y: 1 },
            { ...p, y: 0.8, guide: true }
          ]
        : []
    }
    paint.paintPlay(c, projection, scene)
    assert.equal(c.globalAlpha, 1)
    const { data } = c.getImageData(0, 0, 880, 600)
    let total = 0
    for (let i = 3; i < data.length; i += 4) total += data[i]
    return total
  }
  for (const ball of [false, true]) {
    const full = area(1, ball)
    assert.ok(full > 80000)
    const fading = area(0.24, ball)
    assert.ok(fading > 0 && fading < full * 0.8)
    assert.equal(area(0, ball), 0)
  }
})
test('3D 구장 자동 확대는 경과 시간에 비례해 접근하고 목표에 닿으면 멈춘다', () => {
  const wide = paint.camera(),
    close = paint.camera({ plate: true })
  const size = (f) => f(0, 0, 8)[2]
  const halfway = paint.approachCamera(wide, close, 70)
  assert.ok(size(halfway) > size(wide) && size(halfway) < size(close))
  const partial = paint.approachCamera(paint.approachCamera(wide, close, 40), close, 30)
  assert.ok(Math.abs(size(partial) - size(halfway)) < 0.001)
  assert.equal(paint.approachCamera(halfway, close, 0), halfway)
  let last = wide
  for (let i = 0; i < 65; i++) {
    const curr = paint.approachCamera(last, close, 16)
    assert.ok(size(curr) >= size(last) - 0.0001 && size(curr) <= size(last) * 1.42)
    last = curr
  }
  assert.equal(last, close)
  assert.equal(paint.approachCamera(last, close, 16), close)
})

test('카메라 전환과 연속 재생을 구분하고 실시간 보정 모드를 바꿔도 관측은 유지한다', () => {
  const e = pitch()
  assert.equal(review([e], 1500).shot, 1000)
  assert.ok(review([e], 1300).smooth)
  assert.ok(!replayScene([e], 1300).smooth)
  const live = new LiveScene()
  for (let ms = 900; ms <= 1600; ms += 50)
    live.update({
      ms,
      view: 'plate',
      camera: { start: 860 },
      ball: [],
      people: [{ id: 1, role: 'batter', x: 302 + ms * 0.01, y: 260, w: 42, h: 120 }]
    })
  const before = structuredClone(live.at(1140)),
    n = live.frames.length
  live.setMotion(true)
  assert.equal(live.at(1140).shot, 860)
  assert.equal(live.frames.length, n)
  assert.ok(live.at(1140).smooth)
  live.setMotion(false)
  assert.deepEqual(live.at(1140), before)
})


test('기본 설정과 동작 줄이기를 존중하고 전술선과 별개로 재생 보정을 켜고 끈다', async (t) => {
  const window = new JSDOM(readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')).window
  const { document } = window
  const get = (id) => document.getElementById(id)
  const original = { document: globalThis.document, window: globalThis.window }
  Object.assign(globalThis, { document, window })
  t.after(() => {
    Object.assign(globalThis, original)
    window.close()
  })
  const map = new WeakMap()
  window.HTMLCanvasElement.prototype.getContext = function () {
    if (!map.has(this)) {
      const c = createCanvas(this.width, this.height).getContext('2d')
      const image = c.drawImage.bind(c)
      c.drawImage = (bg, ...args) => image(map.get(bg)?.canvas ?? bg, ...args)
      map.set(this, c)
    }
    return map.get(this)
  }
  window.matchMedia = () => ({ matches: true })
  const app = parks.createLivePark()
  const toggle = get('smoothMotion')
  assert.ok(toggle)
  assert.equal(toggle.getAttribute('aria-pressed'), 'false')
  assert.ok(!parks.motionEnabled())
  const draw = (ms, moving) => {
    app.replay([pitch()], ms, moving)
    return get('parkField').getContext('2d').canvas.toBuffer('image/png')
  }
  const raw = draw(1550, true)
  toggle.click()
  assert.ok(parks.motionEnabled())
  assert.equal(toggle.getAttribute('aria-pressed'), 'true')
  assert.equal(get('tacticLines').getAttribute('aria-pressed'), 'true')
  assert.notDeepEqual(draw(1550, true), raw)
  assert.deepEqual(draw(1550, false), raw)
  app.replay([], 1700, true)
  app.replay([], 1750, true)
  app.replay([], 1900, true)
  // Re-enter through a cut. A previous fly-through must never persist after a seek.
  assert.deepEqual(draw(1550, false), raw)
  toggle.click()
  assert.deepEqual(draw(1550, true), raw)
  assert.ok(get('parkGuide').textContent.length > 0)

  // Drive the real archived video listener. Deliberately offset the most
  // recently decoded frame from the continuous player clock by 40 ms.
  const { createLive } = await import('../public/live.mjs')
  const { pictureClock } = await import('../../../web/watch-motion.mjs')
  const movie = document.createElement('video')
  const props = { paused: true, seeking: false, videoWidth: 960, videoHeight: 540, readyState: 4 }
  for (const k in props) Object.defineProperty(movie, k, { get: () => props[k] })
  let decode, tick
  movie.requestVideoFrameCallback = (fn) => {
    decode = fn
    return 31
  }
  movie.cancelVideoFrameCallback = () => {
    decode = null
  }
  const origRAF = globalThis.requestAnimationFrame,
    origCancel = globalThis.cancelAnimationFrame
  t.after(() => {
    globalThis.requestAnimationFrame = origRAF
    globalThis.cancelAnimationFrame = origCancel
  })
  globalThis.requestAnimationFrame = (fn) => {
    tick = fn
    return 39
  }
  globalThis.cancelAnimationFrame = () => {
    tick = null
  }
  window.matchMedia = () => ({ matches: false })
  movie.controls = true
  movie.currentTime = 1.55
  const live = createLive({
    video: movie,
    canvas: createCanvas,
    pictures: pictureClock(movie),
    lineup: () => ({}),
    onError: () => {}
  })
  const e = {
    ...pitch(),
    review: 'accept',
    confirmed: 1820,
    player: [point(1390, 415), point(1535, 420), point(1690, 430)]
  }
  get('overlayOn').checked = true
  live.reviewFile({ analysis: { vision: { events: [e] } }, spans: [] })
  const emit = (e) => movie.dispatchEvent(new window.Event(e))
  props.paused = false
  emit('play')
  assert.ok(tick && decode)
  const overlay = get('recognition')
  assert.ok(!overlay.hidden)
  const image = () => overlay.getContext('2d').canvas.toBuffer('image/png')
  const picture = image()
  decode(0, { mediaTime: 1.51 })
  tick()
  assert.ok(get('parkGuide').textContent.includes('점선'))
  assert.notDeepEqual(image(), picture)
  props.seeking = true
  emit('seeking')
  assert.ok(overlay.hidden)
  assert.equal(decode, null)
  props.seeking = false
  props.paused = true
  emit('seeked')
  assert.ok(!overlay.hidden)
  assert.deepEqual(image(), picture)
  assert.ok(!get('parkGuide').textContent.includes('점선'))
  assert.equal(decode, null)
  live.destroy()
})

test('지속 시간이 다 된 공도 같은 수비 궤적의 다음 표본이 가까우면 빈 프레임이 없다', () => {
  const points = [0, 66, 133, 300, 333].map((dt) => point(1100 + dt, 388 + dt * 0.25, 230 - dt * 0.036))
  const event = flight(6, 1100, points)
  const segment = (t) => review([event], t).ball.at(-1)
  for (let t = 1233; t <= 1400; t += 4) assert.ok(segment(t))
  assert.ok(segment(1390).estimated)
  assert.ok(segment(1390).opacity < 1)
  assert.ok(!segment(1400).estimated)
  assert.ok(!segment(1595))
})

test('짧은 투구 가림은 앞뒤 속도와 방향이 맞을 때만 잇고 판독용 원본은 그대로 둔다', () => {
  const e = pitch()
  e.ball = [0, 33, 67, 100, 233, 266, 300].map((dt) => point(1100 + dt, 378 + dt * 0.42, 212 + dt * 0.09))
  const saved = structuredClone(e)
  const at = (t) => review([e], t).ball.at(-1)
  assert.ok(at(1270)?.estimated)
  assert.equal(replayScene([e], 1270).ball.length, 0)
  for (let t = 1200; t < 1333; t += 5) assert.ok(separation(at(t), at(t + 5)) < 0.28)
  assert.deepEqual(e, saved)
  e.ball[4].x = 654
  assert.equal(at(1270), undefined)
  e.ball = saved.ball.slice(3)
  assert.equal(at(1270), undefined)
  e.kind = 'return'
  e.ball = saved.ball.map((p, i) => ({ ...p, ms: p.ms + (i >= 4 ? 34 : 0) }))
  assert.equal(at(1295), undefined)
})

test('서로 다른 두 수비 경로를 연결하려면 점프 거리뿐 아니라 앞뒤 방향도 맞아야 한다', () => {
  const a = flight(
    6,
    1000,
    [0, 33, 66, 100, 133].map((t) => point(1000 + t, 440 + t * 0.26, 242 - t * 0.2))
  )
  const b = flight(
    7,
    1333,
    [333, 366, 400, 433, 466].map((t) => point(1000 + t, 440 + t * 0.26, 242 - t * 0.2))
  )
  const events = [a, b]
  const at = (t) => review(events, t).ball.at(-1)
  for (let t = 1140; t < 1333; t += 5) assert.ok(at(t)?.estimated)
  b.ball = b.ball.map((p, i) => ({ ...p, x: p.x - i * 17 }))
  assert.equal(at(1300), undefined)
})

test('확대 순간 무릎까지 잘린 주자가 재검출되면 같은 상체 움직임으로 기준점을 잇는다', () => {
  const e = {
    id: 31,
    kind: 'run',
    view: 'running',
    startMs: 0,
    endMs: 400,
    ms: 200,
    shotStart: 0,
    ball: [],
    signals: [],
    player: [
      [0, 554, 296, 310, 20, -10],
      [33, 540, 296, 312, 20, -10],
      [67, 556, 309, 343, 20, -10],
      [134, 517, 297, 316, 2, -17],
      [167, 525, 310, 349, 10, -24],
      [267, 495, 309, 358, 8, -40],
      [367, 475, 310, 367, 26, -33]
    ].map(([ms, x, y, foot, px, py]) => ({
      ms,
      x,
      y,
      foot,
      pan: [px, py],
      diamond: ms >= 167 ? [460, 390, 135, -95, -135, -95, 180] : undefined
    }))
  }
  const pos = (t) => locate([e], t, 31)
  assert.ok(pos(160).estimated)
  for (let t = 120; t < 180; t += 5) assert.ok(separation(pos(t), pos(t + 5)) < 0.08)
  assert.equal(pos(175).layout, 'diamond')
  e.player[3].x = 91
  assert.ok(!pos(160)?.estimated || pos(160)?.opacity != null)
})

test('같은 위치를 재확인한 연속 수비 궤적이 짧게 멈췄다가 출발해도 공을 지우지 않는다', () => {
  const a = flight(11, 990, [point(990, 534, 280), point(1023, 535, 279), point(1056, 535, 279)])
  const b = flight(12, 1156, [point(1156, 532, 281), point(1189, 537, 278), point(1223, 540, 272)])
  for (let t = 1056; t <= 1156; t += 4) assert.ok(review([a, b], t).ball.length)
})

test('실시간 화면에서 두 번 이상 본 주자는 가림 직후 감속하고 다른 선수나 컷이 들어오면 즉시 놓는다', () => {
  const live = new LiveScene({ smooth: true })
  const player = (ms, id = 17) => ({ id, role: 'moving', x: 311 + ms * 0.13, y: 211, w: 32, h: 82 })
  function add(ms, id, cut = 0) {
    live.update({
      ms,
      view: 'running',
      camera: { start: cut },
      ball: [],
      people: id == null ? [] : [player(ms, id)]
    })
  }
  for (let ms = 0; ms <= 500; ms += 50) add(ms, ms <= 200 ? 17 : null)
  const p = (t) => live.at(t).people.find((b) => b.id === 17)
  const a = p(200),
    b = p(250),
    c = p(300)
  assert.ok(a && b?.estimated && c?.estimated)
  assert.ok(c.x > b.x && b.x > a.x)
  assert.ok(c.x - b.x < b.x - a.x)
  assert.ok(c.opacity < b.opacity && c.opacity > 0)
  assert.ok(!p(380))
  add(550, 17)
  add(600, 17)
  add(650, 18)
  assert.equal(live.at(650).people.length, 1)
  assert.equal(p(650), undefined)
  add(700, 18)
  add(750, undefined, 750)
  assert.equal(live.at(760).people.length, 0)
})

test('무명 관측 하나가 끊기거나 카메라가 바뀌면 실시간 잔상을 만들지 않는다', () => {
  const live = new LiveScene({ smooth: true })
  const q = { x: 210, y: 232, w: 30, h: 120, role: 'moving' }
  const send = (ms, people, view = 'field') => live.update({ ms, view, people, ball: [] })
  send(0, [q])
  send(50, [])
  assert.deepEqual(live.at(50).people, [])
  send(100, [{ ...q, id: 2 }])
  send(150, [])
  assert.deepEqual(live.at(150).people, [])
  send(200, [{ ...q, id: 9 }])
  send(250, [{ ...q, id: 9 }])
  send(300, [], 'plate')
  assert.deepEqual(live.at(300).people, [])
})

test('생중계에서 구장 표시가 나중에 보인 순간 과거 주자와 날아가는 공을 다른 위치로 다시 그리지 않는다', () => {
  const frames = []
  const axes = [326, 454, 132, -93, -132, -93, 177]
  const live = new LiveScene({ smooth: true })
  const ball = []
  for (let t = 0; t <= 1452; t += 33) {
    const diamond = t >= 693 ? axes : undefined
    const pan = [-305 - t * 0.44, 10]
    const player = { id: 4, role: 'moving', x: 768 - t * 0.31, y: 342, w: 31, h: 84, trackPan: pan, diamond }
    if (t <= 1200) ball.push({ x: 619 - t * 0.22, y: 285 + t * 0.045, ms: t, pan, diamond })
    const scene = live.update({
      ms: t,
      view: 'running',
      ballKind: 'flight',
      camera: { start: 0 },
      people: [player],
      ball: ball.slice(),
      trackingPan: true
    })
    if (scene.ms > 0) frames.push(scene)
  }
  const moves = (pick) => {
    let prev
    const pairs = []
    for (const frame of frames) {
      const p = pick(frame)
      if (p && prev && p.layout === prev.layout) pairs.push(separation(p, prev) / 0.033)
      prev = p
    }
    return pairs
  }
  const player = moves((scene) => scene.people[0])
  const flight = moves((scene) => scene.ball.at(-1))
  assert.ok(player.length >= 26 && flight.length >= 26)
  assert.ok(Math.max(...player) < 14, '주자 ' + Math.max(...player))
  assert.ok(Math.max(...flight) < 62, '공 ' + Math.max(...flight))
  assert.equal(frames.at(-1).people[0].layout, 'diamond')
})

test('이전 추정과 멀리 떨어진 구장 기준점은 연속 궤적으로 가로지르지 않고 경계에서 흐려진다', () => {
  const e = {
    id: 42,
    kind: 'run',
    view: 'running',
    startMs: 0,
    endMs: 1800,
    ms: 900,
    shotStart: 0,
    ball: [],
    signals: [],
    player: Array.from({ length: 46 }, (_, i) => ({
      ms: i * 40,
      x: 720 - i * 2,
      y: 216,
      foot: 252,
      pan: [-920, 10],
      diamond: i >= 34 ? [460, 390, 135, -95, -135, -95, 180] : undefined
    }))
  }
  const before = locate([e], 1310, e.id)
  const after = locate([e], 1400, e.id)
  assert.ok(before?.estimated && before.opacity < 0.9 && before.opacity > 0)
  assert.ok(after?.estimated && after.opacity < 0.9 && after.opacity > 0)
  assert.ok(!locate([e], 1360, e.id))
  assert.ok(after.path.every((p) => p.ms >= 1360))
  assert.equal(locate([e], 1590, e.id).layout, 'diamond')
  assert.ok(!locate([e], 1590, e.id).estimated)
})
test('실시간 표본 창이 갱신되어도 재생 중인 경로의 첫 부분과 마지막 위치가 함께 이어진다', () => {
  const feed = new LiveScene({ smooth: true })
  let previous
  const samples = []
  const track = [
    [0, 518, 193, 110, -92],
    [33, 507, 193, 110, -92],
    [66, 498, 194, 110, -92],
    [100, 492, 196, 110, -92],
    [133, 490, 198, 110, -92],
    [166, 489, 201, 110, -92],
    [200, 486, 206, 110, -92],
    [233, 483, 211, 110, -92],
    [266, 480, 216, 130, -104],
    [300, 477, 222, 130, -104],
    [366, 473, 234, 176, -129],
    [400, 478, 240, 206, -143],
    [433, 486, 248, 240, -157],
    [466, 498, 256, 273, -171],
    [500, 510, 266, 306, -184],
    [533, 521, 276, 339, -196],
    [566, 526, 285, 339, -196]
  ]
  for (const [ms, x, y, px, py] of track) {
    samples.push({ x, y, ms, pan: [px, py] })
    const scene = feed.update({
      ms,
      view: 'field',
      ballKind: 'flight',
      camera: { start: 0 },
      people: [],
      ball: samples.slice(),
      trackingPan: true
    })
    if (!scene.ball.length) continue
    const next = scene.ball.at(-1)
    if (previous) assert.ok(separation(previous, next) <= 0.058 * (scene.ms - previous.ms) + 0.003)
    previous = next
  }
})

test('실시간에서 추적 결과가 몰려와도 화면에 마지막으로 그린 위치에서 출발한다', () => {
  const feed = new LiveScene({ smooth: true })
  const camera = { start: 30 }
  const add = (ms, x, axis) => {
    const p = { id: 8, role: 'moving', x, y: 300, w: 28, h: 82, trackPan: [-800, 18], diamond: axis }
    return feed.update({ ms, camera, view: 'running', ball: [], people: [p] })
  }
  const axes = [326, 454, 132, -93, -132, -93, 177]
  let previous
  for (const [i, ms] of [0, 33, 99, 165, 232, 265, 298, 330, 367, 400, 433, 600, 633, 733, 833, 933].entries()) {
    const frame = add(ms, 495 - i * 3, ms >= 400 ? axes : undefined)
    const p = frame.people[0]
    if (p && previous?.p && previous.ms < frame.ms)
      assert.ok(separation(previous.p, p) < 0.014 * (frame.ms - previous.ms))
    previous = { p, ms: frame.ms }
  }
  assert.equal(previous.p.layout, 'diamond')
  const when = feed.present(655)
  assert.deepEqual(feed.present(655), when)
  assert.ok(when.people.length)
  feed.reset()
  assert.deepEqual(feed.present(670).people, [])
})

test('일시정지용 장면은 보정 설정과 버퍼를 유지하면서 원래 좌표를 보인다', () => {
  const flow = new LiveScene({ smooth: true })
  const raw = new LiveScene()
  for (let t = 0; t < 1000; t += 50) {
    const sample = {
      ms: t,
      camera: { start: 0 },
      view: 'running',
      ball: [],
      people: [{ id: 14, role: 'moving', w: 32, h: 86, x: 280 + t * 0.27, y: 225 + (t === 450 ? 30 : 0) }]
    }
    flow.update(sample)
    raw.update(sample)
  }
  const before = flow.at(450)
  assert.notDeepEqual(before, raw.at(450))
  assert.deepEqual(flow.at(450, false), raw.at(450))
  assert.deepEqual(flow.at(450), before)
  assert.equal(flow.smooth, true)
})
