import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { foot } from '../tools/sources.mjs'
import { chronicle } from '../web/court-analysis.mjs'
import { courtMiniOptions } from '../web/court-app.mjs'
import { courtDemo } from '../web/court-demos.mjs'
import { openScene } from '../web/court-scenes.mjs'
import { resultNote } from '../web/court-result.mjs'
import { renderCourt, mapClick, nearestDot, viewAt } from '../web/court-render.mjs'
import { tennisDisplay } from '../web/court-tennis-display.mjs'
import { dist } from '../web/court-math.mjs'

const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
const moving = { camera: 'real', playback: true, playing: true, smooth: true }
function monitor(width) {
  const canvas = createCanvas(width, Math.round(width * 9 / 16))
  const ctx = canvas.getContext('2d')
  const labels = []
  const text = ctx.fillText.bind(ctx)
  ctx.fillText = (label, ...rest) => {
    labels.push(label)
    text(label, ...rest)
  }
  return (history, t, options = {}) => {
    labels.length = 0
    const view = renderCourt(canvas, history, t, { ...moving, compare: false, ...options })
    return { ...view, labels: labels.join(' '), pixels: canvas.toBuffer('image/png') }
  }
}

test('MS-82 · 양쪽 림의 실측 높이와 작은 화면의 일반·관전 시점, 역투영, 재탐색', async () => {
  for (const [id, t] of [['fastbreak', 9.6], ['openman', 11.96], ['closeout', 13.24]]) {
    const history = chronicle(await openScene('basketball', id))
    const original = JSON.stringify(history.record)
    for (const width of [200, 684]) {
      const draw = monitor(width)
      const v = draw(history, t)
      const { chart, frame } = v
      assert.equal(chart.bearing, -13)
      assert.ok(chart.real && chart.playback && chart.isNear)
      assert.match(v.labels, /림 접근 · 결과 미확인/)
      assert.doesNotMatch(v.labels, /성공|실패|득점/)
      const p = chart.project(frame.ball, frame.ball.z * 0.3048)
      assert.ok(p.y > 0 && p.y < chart.height && p.x > 0 && p.x < width)
      const q = frame.players.find(a => !a.estimated && dist(a, frame.ball) < 6)
      assert.ok(dist(mapClick(chart, chart.place(q)), q) < 1e-6)
      assert.equal(nearestDot(chart, chart.project(q, 1), [q]), q)
      const mini = courtMiniOptions(history, t, v, moving)
      assert.ok(draw(history, t, { ...mini, compare: undefined }).pixels.equals(v.pixels))
      draw(history, 3.4)
      assert.ok(draw(history, t).pixels.equals(v.pixels))
    }
    assert.equal(JSON.stringify(history.record), original)
  }
})

test('MS-82 · 연습의 서브와 스트로크만 바운드하며 발리와 실측은 구분한다', async () => {
  const h = chronicle(courtDemo('tennis'))
  const z = t => tennisDisplay(h, viewAt(h, t, moving), false, false).z
  for (const t of [0.65 + 1.15 * 0.68, 1.8 + 1.3 * 0.74]) {
    assert.ok(z(t) < 0.05 && z(t - 0.1) > 0.35 && z(t + 0.1) > 0.35)
  }
  assert.ok(z(8.05) > 1)
  const draw = monitor(200)
  const measured = chronicle(await openScene('tennis', 'again'))
  for (const t of [2.3, 2.53, 2.88, 4.8667, 8.9]) {
    const v = draw(measured, t)
    assert.equal(v.chart.bearing, 90)
    assert.equal(v.chart.elevation, 20)
    assert.equal(tennisDisplay(measured, v, false, false), undefined)
    const settings = courtMiniOptions(measured, t, v, moving)
    assert.ok(draw(measured, t, { ...settings, compare: undefined }).pixels.equals(v.pixels))
    assert.doesNotMatch(v.labels, /득점|실점/)
  }
})

for (const sport of ['basketball', 'tennis']) test('MS-82 · ' + sport + ' 공백·컷과 수동 판정 시각', () => {
  const record = courtDemo(sport)
  const basket = sport === 'basketball'
  const key = basket ? 'missed' : 'point'
  record.notes.push({ t: 1, side: 'B', text: '슛 성공' }, resultNote(sport, 'B', 2, key))
  Object.assign(record.frames[41], { ball: null, contact: null })
  Object.assign(record.frames[42], { status: 'cut', players: [], ball: null, contact: null })
  const h = chronicle(record)
  const draw = monitor(228)
  assert.doesNotMatch(draw(h, 1.99999999).labels, /슛 성공|슛 실패|득점/)
  const at = draw(h, 2)
  assert.match(at.labels, basket ? /B · 슛 실패/ : /B · 득점/)
  const gap = draw(h, 2.05)
  assert.equal(gap.frame.ball, null)
  assert.deepEqual(gap.track, [])
  const cut = draw(h, 2.1)
  assert.equal(cut.frame.players.length, 0)
  assert.doesNotMatch(cut.labels, /실패|득점/)
  assert.doesNotMatch(draw(h, 2.15).labels, /실패|득점/)
  assert.ok(draw(h, 2).pixels.equals(at.pixels))
})

test('MS-82 · 테니스 착지점은 기록 시각부터만 표시되고 랠리와 무관한 시각에는 남지 않는다', async () => {
  const record = await openScene('tennis', 'cross')
  const history = chronicle(structuredClone(record))
  record.edits.push({ type: 'landing', t: 15.3, x: 5, y: 3 })
  const marked = chronicle(record)
  const draw = monitor(228)
  for (const t of [15.29, 15.3, 15.52, 15.8]) {
    const before = draw(history, t), after = draw(marked, t)
    assert.deepEqual(before.frame.ball, after.frame.ball)
    assert.equal(before.pixels.equals(after.pixels), t < 15.3 || t > 15.68)
    assert.doesNotMatch(after.labels, /득점|실점/)
  }
})

test('MS-82 · 앞선 시각의 새 장면, 저장된 훈련의 빈 구간과 화면 좌표에 코트 위치를 만들지 않는다', () => {
  const h = chronicle(courtDemo('basketball', 'singles', { miniGame: true }))
  const draw = monitor(200)
  const gap = draw(h, 9, { playing: false, guide: true })
  assert.equal(gap.frame.players.length, 0)
  assert.equal(gap.frame.ball, null)
  assert.doesNotMatch(gap.labels, /림 접근/)
  assert.notEqual(draw(h, 12 - 1e-8).frame.scene, 2)
  assert.equal(draw(h, 12).frame.scene, 2)
  const record = courtDemo('tennis')
  Object.assign(record.frames[0], {
    status: 'unmapped', ball: null, players: [{ id: 'A1', side: 'A', q: 0.95, x: null, y: null, u: 0.43, v: 0.84, w: 0.1, h: 0.2 }]
  })
  const history = chronicle(record)
  const screen = draw(history, 0)
  assert.ok(screen.chart.screen)
  assert.equal(mapClick(screen.chart, { x: 100, y: 60 }), null)
  assert.ok(draw(history, 0.05).chart.real)
})
