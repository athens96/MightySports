import test from 'node:test'
import assert from 'node:assert/strict'
import { frame, record } from './court-helpers.mjs'
import { CourtHistory, inspectCourt } from '../web/court-analysis.mjs'
import { courtWatch } from '../web/court-watch.mjs'
import { renderCourt, nearestDot, mapClick, liveCourtMap } from '../web/court-render.mjs'

const tracked = (id, u, v, side = '?') => ({ id, side, q: 0.8, x: null, y: null, u, v, w: 0.06, h: 0.16 })
const ball = (u, v) => ({ u, v, x: null, y: null, q: 0.86, w: 0.02, h: 0.026, source: 'yolox', projection: null })
const raw = (t, players, point = null, extra = {}) =>
  frame(t, players, null, point, { status: 'unmapped', reason: 'anchors', align: 0, ...extra })
function sample(sport, rows) {
  const data = record(rows, sport)
  data.source = 'screen'
  if (sport === 'tennis') data.config.match = 'doubles'
  return new CourtHistory(data)
}

function drawing() {
  const labels = [],
    arcs = [],
    lines = []
  const ctx = new Proxy(
    {
      arc(x, y, r) {
        arcs.push([x, y, r])
      },
      lineTo(x, y) {
        lines.push([x, y])
      },
      measureText(t) {
        return { width: t.length * 10 }
      },
      createRadialGradient() {
        return { addColorStop() {} }
      },
      createLinearGradient() {
        return { addColorStop() {} }
      },
      fillText(str) {
        labels.push(str)
      }
    },
    { get: (o, k) => o[k] ?? (() => {}) }
  )
  return { labels, arcs, lines, canvas: { width: 960, height: 540, getContext: () => ctx } }
}

for (const sport of ['basketball', 'tennis']) {
  test(sport + ' · 코트 보정 전 첫 장면부터 선수와 공을 그리고 화면 픽셀을 미터 단위로 저장하지 않는다', () => {
    const original = [raw(0, [tracked('P01', 0.2, 0.4), tracked('P02', 0.72, 0.6, 'A')], ball(0.67, 0.45))]
    const copy = structuredClone(original)
    const history = sample(sport, original)
    const { canvas, arcs, labels } = drawing()
    const view = renderCourt(canvas, history, 0, { camera: 'tilt' })
    assert.equal(view.chart.screen, true)
    assert.equal(view.chart.mode, 'flat')
    for (const p of [...view.frame.players, view.frame.ball]) {
      const at = view.chart.place(p)
      assert.ok(arcs.some(([x, y]) => Math.hypot(at.x - x, at.y - y) < 1))
      assert.equal(mapClick(view.chart, at), null)
    }
    const player = view.frame.players[1]
    assert.equal(nearestDot(view.chart, view.chart.place(player), view.frame.players)?.id, 'P02')
    assert.ok(labels.some((t) => /화면/.test(t)))
    assert.ok(!labels.join(' ').includes('기준점 없음'))
    const cue = courtWatch(history, 0, '', true)
    assert.ok(cue.wait && !cue.phase && !cue.good && !cue.caution)
    assert.equal(cue.board.screen, true)
    assert.equal(cue.board.players.length, 2)
    assert.deepEqual(cue.board.ball, [0.67 * 16, 0.45 * 9])
    assert.deepEqual(liveCourtMap(cue, view).ball, cue.board.ball)
    assert.equal(inspectCourt(history, 0, { from: 0, side: 'A' }).coverage.mapRate, 0)
    assert.deepEqual(original, copy)
  })
  test(sport + ' · 공만 잡혀도 근접 화면과 미니맵에 표시하고 공백과 장면 전환에서 잔상을 지운다', () => {
    const history = sample(sport, [
      raw(0, [], ball(0.42, 0.5)),
      raw(0.1, [], ball(0.51, 0.52)),
      raw(0.2, [], ball(0.59, 0.55), { scene: 2 }),
      raw(0.3, [], null, { scene: 2 }),
      frame(0.4, [], null, null, { scene: 3, status: 'off', align: 0 })
    ])
    const { canvas } = drawing()
    const follow = renderCourt(canvas, history, 0.1, { camera: 'follow', trails: true })
    assert.equal(follow.chart.mode, 'follow')
    assert.ok(follow.chart.scale > renderCourt(canvas, history, 0.1, { camera: 'flat' }).chart.scale)
    const cue = courtWatch(history, 0.1)
    assert.equal(cue.board.players.length, 0)
    assert.equal(cue.board.trail.length, 2)
    assert.equal(courtWatch(history, 0.2).board.trail.length, 1)
    for (const t of [0.3, 0.4, 0.96]) assert.ok(!courtWatch(history, t).board)
    assert.equal(liveCourtMap(cue, renderCourt(canvas, history, 0.2)), null)
  })
}

test('코트 좌표와 화면 추적 횟수를 구분하고 유효한 구간만 관측량에 반영한다', () => {
  const history = sample('basketball', [
    raw(0, [tracked('P01', 0.25, 0.5), tracked('P02', 0.5, 0.4)], ball(0.25, 0.3)),
    raw(0.1, [], ball(0.5, 0.5)),
    raw(0.2, [], null),
    frame(0.3, [], null, null, { scene: 2, status: 'off', align: 0 }),
    frame(0.4, [], null, null, { scene: 3 })
  ])
  const total = inspectCourt(history, 0.4, { from: 0, side: 'A' }).coverage
  assert.equal(total.mapped, 1)
  assert.equal(total.ball, 0)
  assert.equal(total.observed, 0)
  assert.deepEqual(total.screen, { samples: 3, players: 1, ball: 2 })
  assert.deepEqual(inspectCourt(history, 0.4, { from: 0.05, side: 'A' }).coverage.screen, {
    samples: 2,
    players: 0,
    ball: 1
  })
})

for (const sport of ['basketball', 'tennis']) {
  test(sport + ' · 보정 전 근접 보기에서 구석의 공과 가장 가까운 선수를 함께 보여준다', () => {
    const history = sample(sport, [
      raw(0, [tracked('P01', 0.2, 0.7), tracked('P02', 0.36, 0.64)], ball(0.16, 0.6)),
      raw(0.1, [tracked('P01', 0.21, 0.71), tracked('P02', 0.35, 0.68)], ball(0.98, 0.02)),
      raw(0.2, [tracked('P01', 0.02, 0.46), tracked('P02', 0.98, 0.54)])
    ])
    const { canvas } = drawing()
    let priorCamera
    for (const t of [0, 0.1, 0.2]) {
      const { chart, frame } = renderCourt(canvas, history, t, { camera: 'follow', priorCamera })
      const inside = (point) => {
        const { x, y } = chart.place(point)
        return x >= 12 && y >= 12 && x <= canvas.width - 12 && y <= canvas.height - 12
      }
      if (frame.ball) assert.ok(inside(frame.ball), '공이 표시 영역 안에 있어야 합니다')
      assert.ok(frame.players.some(inside), '근접 화면에 선수가 보여야 합니다')
      if (t === 0.1) assert.ok(inside(frame.players[1]))
      if (t === 0.2) assert.ok(frame.players.every(inside))
      priorCamera = chart
    }
  })
}

for (const sport of ['basketball', 'tennis'])
  test(sport + ' · 미니맵에 보간 위치를 그려도 이동 경로에는 직접 관측 한 장만 전달한다', () => {
    const history = sample(sport, [
      raw(0, [tracked('P01', 0.4, 0.5)], ball(0.45, 0.45)),
      raw(0.1, [tracked('P01', 0.42, 0.5)], ball(0.48, 0.46))
    ])
    const cue = courtWatch(history, 0)
    const original = structuredClone(cue)
    const render = (t) => renderCourt(drawing().canvas, history, t, { playback: true, playing: true })
    for (const t of [0.02, 0.05, 0.08]) {
      const view = render(t)
      const map = liveCourtMap(cue, view)
      assert.equal(map.time, t)
      assert.equal(map.observedBoard, cue.board)
      assert.notEqual(map.observedBoard, map)
      assert.notDeepEqual(map.ball, cue.board.ball)
      assert.notDeepEqual(map.players[0].xy, cue.board.players[0].xy)
      assert.equal(map.observedBoard.time, 0)
      assert.equal(liveCourtMap({ ...cue, board: map }, view).observedBoard, undefined)
    }
    assert.deepEqual(cue, original)
    const view = render(0.05)
    const observed = (changes) => liveCourtMap({ ...cue, board: { ...cue.board, ...changes } }, view)?.observedBoard
    for (const time of [NaN, Infinity, -1, 0.1]) assert.equal(observed({ time }), undefined)
    assert.equal(observed({ size: [28, 15] }), undefined)
    assert.equal(observed({ screen: false }), undefined)
    assert.equal(liveCourtMap(cue, { ...view, time: 1 }).observedBoard, undefined)
    assert.equal(liveCourtMap({ ...cue, scene: 'image/2' }, view), null)
  })
