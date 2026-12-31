import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { foot } from '../tools/sources.mjs'
import { chronicle } from '../web/court-analysis.mjs'
import { courtDemo } from '../web/court-demos.mjs'
import { openScene } from '../web/court-scenes.mjs'
import { dist, located } from '../web/court-math.mjs'
import { courtPose } from '../web/court-poses.mjs'
import { tennisDisplay } from '../web/court-tennis-display.mjs'
import { renderCourt, viewAt } from '../web/court-render.mjs'

const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
const moving = { playing: true, playback: true, smooth: true }
const singles = chronicle(courtDemo('tennis'))
const doubles = chronicle(courtDemo('tennis', 'doubles'))
const cameras = ['tilt', 'follow', 'real']

// Capture the actual rim and ball drawing calls, including the final pixel
// after the net, player, labels and trail have all been composited.
function monitor(width) {
  const canvas = createCanvas(width, Math.round(width * 0.65))
  const ctx = canvas.getContext('2d')
  const ellipses = [],
    circles = []
  for (const [key, list] of [
    ['ellipse', ellipses],
    ['arc', circles]
  ]) {
    const draw = ctx[key].bind(ctx)
    ctx[key] = (x, y, r, ...rest) => {
      list.push({ x, y, r })
      draw(x, y, r, ...rest)
    }
  }
  return (history, time, options) => {
    ellipses.length = circles.length = 0
    const view = renderCourt(canvas, history, time, { ...moving, ...options })
    const pixel = (p) => ctx.getImageData(Math.floor(p.x), Math.floor(p.y), 1, 1).data
    return { view, ellipses, circles, pixel, canvas }
  }
}

for (const history of [singles, doubles]) {
  test(
    'MS-35 · ' + history.record.config.match + ' 양쪽 모든 연습 타점에서 작은 화면의 공과 라켓이 겹친다',
    () => {
      const original = JSON.stringify([history.record, history.frames, history.events])
      const draw = monitor(200)
      const hits = history.frames.filter((f) => f.contact)
      assert.equal(hits.length, 18)
      for (const camera of cameras) {
        for (const { t, contact } of hits) {
          const { view, ellipses, circles, pixel } = draw(history, t, { camera })
          const point = tennisDisplay(history, view, camera !== 'real', false)
          assert.equal(point.actor, contact.id)
          assert.equal(point.pose.contact, true)
          assert.equal(dist(point, view.frame.ball), 0)
          const screen = view.chart.project(point, point.z)
          const label = camera + ' ' + t
          assert.ok(
            ellipses.some((e) => e.r > 2 && dist(e, screen) < 1e-5),
            label
          )
          assert.ok(
            circles.some((e) => e.r > 2 && dist(e, screen) < 1e-5),
            label
          )
          const [r, g, b] = pixel(screen)
          assert.ok(r > 165 && g > 200 && b < g, label + ' pixel ' + [r, g, b])
        }
      }
      assert.equal(JSON.stringify([history.record, history.frames, history.events]), original)
    }
  )
}

test('MS-35 · 서브 토스·착지, 스플릿 스텝, 양쪽 스윙과 두 포치에서 준비와 복귀가 이어진다', () => {
  const at = (t, h = singles, still = false) => tennisDisplay(h, viewAt(h, t, moving), false, still)
  assert.ok(at(0.5).z > at(0.65).z && at(0.65).z > at(0).z)
  assert.ok(at(0.65).pose.jump > 0 && at(0.88).pose.jump === 0)
  assert.ok(at(0.76).split > 0.9)
  assert.equal(at(0.65, singles, true).pose.jump, 0)
  assert.equal(at(0.76, singles, true).split, undefined)
  assert.notEqual(at(1.8).pose.side, at(3.1).pose.side)
  assert.ok(at(1.66).pose.strike < 1 && at(1.8).pose.strike === 1)
  assert.ok(at(1.99).pose.finish > 0.9 && at(2.28).pose.swing < 0.1)
  assert.equal(at(2.4).pose, undefined)
  for (const t of [3.1, 15.1]) {
    assert.equal(at(t, doubles).pose.poach, true)
    assert.equal(at(t, singles).pose.poach, false)
    assert.ok(at(t, doubles).z > at(t, singles).z)
  }
  assert.equal(at(11), undefined)
  for (const h of [singles, doubles]) {
    let last
    for (let i = 0; i < 24 * 60; i++) {
      const p = at(i / 60, h)
      if (p && last) assert.ok(Math.abs(p.z - last.z) < 0.13, 'time ' + i / 60)
      last = p
    }
  }
})

test('MS-35 · 복식 3.11초 포치, 정지와 저동작에서 같은 프레임을 다시 찾는다', () => {
  const draw = monitor(320)
  for (const camera of cameras) {
    for (const options of [{ camera }, { camera, playing: false }, { camera, smooth: false }]) {
      const { view, ellipses, canvas } = draw(doubles, 3.11, options)
      const d = tennisDisplay(doubles, view, camera !== 'real', options.smooth === false)
      assert.equal(d.actor, 'A2')
      assert.ok(ellipses.some((e) => dist(e, view.chart.project(d, d.z)) < 1e-5))
      const png = canvas.toBuffer('image/png')
      draw(doubles, 12.75, options)
      assert.ok(png.equals(draw(doubles, 3.11, options).canvas.toBuffer('image/png')))
    }
  }
})

test('MS-35 · 실측 후보와 미확인 높이는 타격으로 바꾸지 않고 실제 공 투영을 유지한다', async () => {
  const draw = monitor(228)
  for (const name of ['cross', 'again', 'davis']) {
    const record =
      name === 'davis'
        ? JSON.parse(readFileSync(new URL('../web/court-davis.json', import.meta.url)))
        : await openScene('tennis', name)
    const h = chronicle(record)
    let seen = 0,
      aerial = 0
    for (const e of h.events.filter((e) => e.kind === 'stroke')) {
      for (const t of [e.t, e.known - 0.01, e.known + 0.05]) {
        const v = viewAt(h, t, moving)
        assert.equal(tennisDisplay(h, v, true, false), undefined)
        for (const p of v.frame.players) {
          const pose = courtPose(h, v, p, 0, false)
          assert.equal(pose.strike, undefined)
          assert.equal(pose.contact, undefined)
        }
      }
      for (const camera of cameras) {
        const { view, circles } = draw(h, e.t, { camera })
        const ball = view.frame.ball
        if (!located(ball) || view.chart.ballEdge) continue
        const p = view.chart.project(ball, ball.aerial ? Math.max(0, ball.z) : 0)
        assert.ok(
          circles.some((c) => dist(c, p) < 1e-5),
          name + ' ' + e.t + ' ' + camera
        )
        if (ball.aerial) aerial++
        seen++
      }
    }
    assert.ok(seen > 0)
    if (name === 'davis') assert.ok(aerial > 0)
  }
})

test('MS-35 · 보정·공백·비교 모드와 미관측 공에는 데모 연출을 사용하지 않는다', () => {
  const v = viewAt(singles, 1.8, moving)
  const display = (changes) => tennisDisplay(singles, { ...v, ...changes }, true, false)
  assert.equal(display({ decision: true }), undefined)
  assert.equal(display({ frame: { ...v.frame, status: 'cut' } }), undefined)
  const ball = v.frame.ball
  for (const patch of [
    { estimated: true },
    { corrected: true },
    { unstable: true },
    { aerial: true, z: 1.2 },
    { x: null },
    { source: 'motion' }
  ]) {
    assert.equal(display({ frame: { ...v.frame, ball: { ...ball, ...patch } } }), undefined)
  }
  assert.equal(display({ frame: { ...v.frame, contact: null } }).pose, undefined)
  const partial = { ...singles, events: [], frames: singles.frames.slice(0, v.index + 1) }
  assert.deepEqual(tennisDisplay(partial, v, true, false), display({}))
})

test('MS-35 · 200px 저동작에서 선택한 원거리 서버의 이름표가 공과 라켓을 가리지 않는다', () => {
  const canvas = createCanvas(200, 130)
  const ctx = canvas.getContext('2d')
  const box = ctx.roundRect.bind(ctx)
  const labels = []
  ctx.roundRect = (x, y, w, h, ...args) => {
    labels.push({ x, y, w, h })
    box(x, y, w, h, ...args)
  }
  for (const camera of cameras) {
    labels.length = 0
    const v = renderCourt(canvas, doubles, 12.75, { ...moving, camera, focus: 'B1', smooth: false })
    const point = tennisDisplay(doubles, v, camera !== 'real', true)
    const p = v.chart.project(point, point.z)
    assert.ok(labels.length > 0)
    for (const q of labels) {
      assert.ok(p.x < q.x - 3 || p.x > q.x + q.w + 3 || p.y < q.y - 3 || p.y > q.y + q.h + 3, camera)
    }
  }
})

test('MS-35 · 실측 복식 타격은 확인된 선수와 판정 시각을 지키며 앞선 프레임에 소급하지 않는다', () => {
  const h = chronicle(JSON.parse(readFileSync(new URL('../web/court-davis.json', import.meta.url))))
  const e = h.events.find((e) => e.kind === 'stroke' && e.id === 'P04' && e.t === 6.9)
  const checked = { ...h, events: [{ ...e, verdict: 'keep' }] }
  for (const t of [e.t, e.known - 0.01, e.known, e.known + 0.15]) {
    const v = viewAt(h, t, moving)
    const active = v.frame.players.filter((p) => courtPose(checked, v, p, 0, false).strike)
    assert.deepEqual(
      active.map((p) => p.id),
      t < e.known ? [] : [e.id]
    )
    assert.equal(tennisDisplay(checked, v, false, false), undefined)
  }
})
