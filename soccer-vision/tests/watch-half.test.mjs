import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { empty } from '../web/match.mjs'
import { watchPitch } from '../web/pitch.mjs'
import { stadiumCamera } from '../web/stadium.mjs'

const half = [[0, 0], [52.5, 68]]
const mirror = points => points.map(([x, y]) => [105 - x, y])
const ball = [11.09, 33.34]
const group = [[12.06, 34.06], [13.8, 48.51], [16.05, 28.02], [17.98, 44.7],
  [22.73, 25.74], [23.77, 35], [-1.12, 65.45], [0.62, 3.01]]

function match(right = false) {
  const xy = right ? mirror(group) : group
  return {
    fps: 6, info: { sampleWidth: 1280, sampleHeight: 720 }, settings: { start: 0, end: 2, skip: [] },
    frames: Array.from({ length: 12 }, (_, i) => ({
      t: i / 6, scene: 1, map: true, state: 'play', owner: 1,
      b: [638, 453, 0.435, 'expert', ...(right ? mirror([ball])[0] : ball)],
      p: xy.map(([x, y], j) => [j + 1, j % 2 ? 'H' : 'A', j === 7 ? 'ref' : 'player',
        20 * j, 40, 20 * j + 12, 80, x, y])
    }))
  }
}

// Use an empty tactical drawing to render the existing camera as a pixel reference.
function render(r, i, anchors, canvas = createCanvas(684, 444), options = {}) {
  const drawTactics = anchors && Object.assign(() => {}, { anchors })
  assert.ok(watchPitch(canvas, r, empty(), 'tilt', { t: i / 6, smooth: true, drawTactics, ...options }))
  return Buffer.from(canvas.data())
}

test('양쪽 골문과 터치라인을 담고 키커와 공의 투영 간격을 늘린다', () => {
  for (const right of [false, true]) {
    const r = match(right)
    const before = structuredClone(r)
    const anchors = right ? mirror(half) : half
    assert.ok(render(r, 3).equals(render(r, 3, anchors)))
    assert.ok(!render(r, 3).equals(render(r, 3, [])))
    assert.deepEqual(r, before)
    const project = stadiumCamera(342, 222, anchors)
    const targets = [...group, ball, [-2, 30.34], [-2, 37.66]]
    for (const xy of right ? mirror(targets) : targets) {
      const [x, y] = project(...xy)
      assert.ok(x > 10 && x < 332 && y > 24 && y < 212)
    }
    const { p, b } = r.frames[3]
    const gap = cam => Math.abs(cam(...p[0].slice(7))[0] - cam(...b.slice(4))[0])
    assert.ok(gap(project) > 1.65 * gap(stadiumCamera(342, 222)))
  }
})

test('이전 관측만 세고 한 번의 누락은 허용하되 컷과 제외 구간은 넘지 않는다', () => {
  const r = match()
  assert.ok(render(r, 1).equals(render(r, 1, [])))
  r.frames[3].p.length = 4
  assert.ok(render(r, 3).equals(render(r, 3, half)))
  for (const change of [{ scene: 2 }, { period: 2 }, { map: false }, { broadcastWipe: true }]) {
    const cut = match()
    Object.assign(cut.frames[3], change)
    assert.ok(render(cut, 5).equals(render(cut, 5, [])))
  }
  r.settings.skip = [[0.55, 0.56]]
  assert.ok(render(r, 5).equals(render(r, 5, [])))
})

test('재생 중에는 스프링으로 진입하고 탐색과 먼 공·주목 선수 재등장은 즉시 반영한다', () => {
  for (const farBall of [true, false]) {
    const r = match()
    const c = createCanvas(684, 444)
    render(r, 1, undefined, c)
    const entering = render(r, 2, undefined, c)
    assert.ok(!entering.equals(render(r, 2, half)) && !entering.equals(render(r, 2, [])))
    assert.ok(render(r, 7, undefined, c).equals(render(r, 7, half)))
    if (farBall) r.frames[8].b[4] = 90
    else r.frames[8].p[6][7] = 90
    const options = { pointed: { id: 7 } }
    assert.ok(render(r, 8, undefined, c, options).equals(render(r, 8, [], undefined, options)))
    assert.ok(render(r, 1, undefined, c).equals(render(r, 1, [])))
  }
})

test('작전 경로가 우선이고 잠시 사라져도 기존 경로 구도를 유지한다', () => {
  const r = match()
  const route = [[5, 20], [30, 42]]
  const c = createCanvas(684, 444)
  const active = render(r, 4, route, c)
  assert.ok(!active.equals(render(r, 4, half)))
  assert.ok(!active.equals(render(r, 4, [])))
  assert.ok(render(r, 5, undefined, c).equals(render(r, 5, route)))
  assert.ok(render(r, 6, undefined, c).equals(render(r, 6, route)))
})

test('희박한 관측, 반대편 선수, 먼 공은 기본 구도를 유지한다', () => {
  for (const change of [
    f => { f.p.length = 5 },
    f => { f.p[6][7] = 83 },
    f => { f.b[4] = 75 },
    f => { f.p[5][2] = 'ref' }
  ]) {
    const r = match()
    r.frames.forEach(change)
    assert.ok(render(r, 4).equals(render(r, 4, [])))
  }
})
