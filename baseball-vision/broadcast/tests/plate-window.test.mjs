import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createCanvas } from '@napi-rs/canvas'
import { gameData } from './game-fixture.mjs'
import { validateVision, visibleEvents } from '../public/observations.mjs'
import { windowPosition } from '../public/plate-window.mjs'
import { zoneDescription } from '../public/zone-marks.mjs'
import { camera, paintPark, paintPlay } from '../public/park-renderer.mjs'
import { replayScene, LiveScene, displayDelay, plateGuide } from '../public/park-scene.mjs'
import { measuredAt } from '../public/live.mjs'
import { deriveGame, scorecard } from '../public/game.mjs'
import { collection, collectionMenu } from '../public/collection.mjs'
import { renderReport } from '../export-report.mjs'
import { FollowWindow } from '../public/follow.mjs'

function source() {
  const d = gameData(),
    v = d.analysis.vision,
    e = v.events[0]
  Object.assign(e, {
    shotStart: 100,
    plateWindow: { x: 504, y: 237, w: 40, h: 54, first: 650, at: 850 },
    signals: ['plateFlight', 'zoneArc'],
    startMs: 800,
    endMs: 1300,
    confirmed: 1450,
    player: [800, 900, 1000, 1100, 1200].map((ms) => ({ ms, x: 345, y: 318 })),
    ball: Array.from({ length: 9 }, (_, i) => ({ ms: 1000 + i * 35, x: 420 + i * 8, y: 179 + i * 5 }))
  })
  return { d, v, e }
}

test('a screen rectangle requires two recent measurements in one shot before or during the pitch', () => {
  const { v, e } = source()
  assert.ok(validateVision(v))
  for (const patch of [
    { first: 99 },
    { at: 1200 },
    { at: 660, first: 0 },
    { at: 650 },
    { at: 280, first: 110 },
    { w: 74 },
    { h: 29 },
    { w: 27, h: 65 },
    { x: 10 },
    { x: '504' },
    { y: 419 }
  ])
    assert.equal(
      validateVision({ ...v, events: [{ ...e, plateWindow: { ...e.plateWindow, ...patch } }] }),
      false,
      JSON.stringify(patch)
    )
  for (const patch of [
    { shotStart: 700 },
    { shotStart: undefined },
    { signals: ['plateFlight'] },
    { view: 'field' },
    { kind: 'repeat' }
  ])
    assert.equal(validateVision({ ...v, events: [{ ...e, ...patch }] }), false)
  const later = measuredAt([e], 1105)
  assert.deepEqual(later.plateWindow, e.plateWindow)
  assert.equal(later.ball.length, 4)
  assert.equal(measuredAt([e], 1680).plateWindow, undefined)
})

test('a quick camera switch may reveal the zone during the delivery but never after the flight', () => {
  const { v, e } = source()
  Object.assign(e.plateWindow, { first: 1030, at: 1160 })
  assert.ok(validateVision(v))
  for (const ms of [1000, 1130, 1159]) {
    assert.equal(replayScene([e], ms).ball.at(-1).guide, undefined)
    assert.equal(measuredAt([e], ms).plateWindow, undefined)
  }
  assert.ok(replayScene([e], 1160).ball.at(-1).guide)
  assert.ok(measuredAt([e], 1160).plateWindow)
  e.plateWindow.at = 1281
  assert.equal(validateVision(v), false)
})

test('terminal position uses measured pixels without estimating a call, even if the display camera rotates', () => {
  const { d, e } = source(),
    original = structuredClone(e)
  const along = windowPosition(e.plateWindow, e.ball)
  assert.deepEqual(along, { u: -0.5, v: -1 / 3, ms: 1280 })
  const scene = replayScene([e], 1280)
  const last = scene.ball.at(-1)
  assert.ok(last.guide)
  assert.ok(Math.abs(last.x - plateGuide.width / 2) < 1e-6)
  assert.ok(Math.abs(last.y - plateGuide.center - plateGuide.height / 3) < 1e-6)
  const canvas = createCanvas(440, 300),
    ctx = canvas.getContext('2d')
  for (const yaw of [-45, 0, 45])
    for (const tilt of [25, 46, 73]) {
      const project = camera({ pitch: true, yaw, tilt })
      paintPark(ctx, project)
      paintPlay(ctx, project, scene)
      for (const p of scene.ball) {
        const [x, y] = project(p.x, p.y, p.z)
        assert.ok(x > 0 && x < 440 && y > 0 && y < 300, [yaw, tilt, x, y].join('/'))
      }
      if (yaw === 0) assert.ok(project(last.x, last.y, last.z)[0] < project(0, last.y, 0)[0])
    }
  const raw = structuredClone(d)
  delete raw.analysis.vision.events[0].plateWindow
  assert.deepEqual(deriveGame(raw).auto, deriveGame(d).auto)
  assert.deepEqual(deriveGame(raw).pitchCounts, deriveGame(d).pitchCounts)
  assert.deepEqual(e, original)
})

test('gaps and off-screen tracks withhold the correction, and cuts clear both paths', () => {
  const { e } = source(),
    z = e.plateWindow
  for (const points of [
    e.ball.slice(4),
    [...e.ball.slice(0, 3), ...e.ball.slice(6)],
    e.ball.map((p) => ({ ...p, x: p.x - 118 }))
  ]) {
    assert.equal(windowPosition(z, points), undefined)
    assert.equal(replayScene([{ ...e, ball: points }], 1280).ball.at(-1).guide, undefined)
  }
  const live = new LiveScene()
  let scene
  for (let ms = 970; ms <= 1280 + displayDelay; ms += 10)
    scene = live.update({
      ms,
      view: 'plate',
      people: [],
      camera: { start: 100 },
      ball: ms >= 1280 ? e.ball : [],
      ballKind: 'pitch',
      plateWindow: z
    })
  assert.ok(scene.ball.at(-1).guide)
  assert.deepEqual(live.update({ ms: 1590, view: 'blocked' }).ball, [])
  const events = visibleEvents([e], [{ kind: 'advert', start: 1300, end: 1500 }], 1310)
  assert.equal(replayScene(events, 1310).ball.length, 0)
})

test('the last ball and a broadcaster inset are distinct evidence and a saved report waits for confirmation', (t) => {
  const { d, e } = source()
  const g = deriveGame(d)
  assert.equal(g.zoneMarks.length, 0)
  assert.equal(g.lastBalls.length, 1)
  const [r] = g.lastBalls
  assert.deepEqual([r.x, r.y, r.at, r.known, r.left, r.source], [484, 219, 1280, 1450, 484, 'track'])
  assert.equal(zoneDescription(r), '왼쪽 · 높은 쪽')
  assert.equal(scorecard(d).lastBalls.length, 1)
  const frames = collection(d),
    menu = collectionMenu(d, frames)
  assert.equal(menu.stops.lastBalls.length, 1)
  assert.equal(frames[menu.stops.lastBalls[0]].known, 1450)
  const ui = new JSDOM(renderReport(d), { runScripts: 'dangerously' })
  t.after(() => ui.window.close())
  const doc = ui.window.document,
    chart = doc.getElementById('currentZone')
  assert.ok(chart.hidden)
  doc.querySelector('.zoneEvidence button[data-evidence]').click()
  assert.match(chart.textContent, /마지막 관측점/)
  assert.equal(chart.querySelector('circle:last-child').getAttribute('cx'), '46')
  assert.match(doc.getElementById('title').textContent, /마지막 공 위치|영상 속 존/)
  doc.getElementById('prev').click()
  assert.ok(chart.hidden)
  e.review = 'reject'
  assert.deepEqual(deriveGame(d).lastBalls, [])
})

function delayed(cut = false, blocked = false) {
  const z = source(),
    tracker = new FollowWindow()
  const stamp = {
    at: 2400,
    confirmed: 2550,
    style: 'ring',
    source: 'plate',
    x: 465,
    y: 240,
    left: 484,
    top: 210,
    width: 40,
    height: 54
  }
  for (let ms = 1000; ms <= 2800; ms += 50)
    tracker.observe(z.v, {
      ms,
      view: blocked && ms === 1900 ? 'blocked' : 'plate',
      camera: { start: cut && ms >= 2200 ? 2200 : 100 },
      events: ms === 1450 ? [z.e] : [],
      zoneMark: ms === 2550 ? stamp : undefined
    })
  return z
}

test('a rectangle that appears after reception can register a graphic but never move the measured ball', () => {
  const { d, e, v } = delayed()
  const last = e.ball.at(-1)
  const [mark] = v.zoneMarks
  mark.laterWindow = { ...e.plateWindow, first: 1390, at: 1520 }
  delete e.plateWindow
  assert.ok(validateVision(v))
  const g = deriveGame(d)
  assert.equal(g.lastBalls.length, 0)
  assert.equal(g.zoneMarks.length, 1)
  assert.equal(g.zoneMarks[0].last, undefined)
  assert.equal(replayScene([e], last.ms).ball.at(-1).guide, undefined)
  for (const patch of [
    { at: 1900, first: 1900 },
    { first: 1100, at: 2030 },
    { at: 1843, first: 95 },
    { x: 510 },
    { h: 21 }
  ]) {
    const r = { ...mark, laterWindow: { ...mark.laterWindow, ...patch } }
    assert.equal(validateVision({ ...v, zoneMarks: [r] }), false)
  }
})

test('a delayed on-field graphic appears only after a measured pitch with the same outline and shot', (t) => {
  const { d, v } = delayed()
  assert.ok(validateVision(v))
  assert.equal(deriveGame(delayed(true).d).zoneMarks.length, 0)
  assert.equal(deriveGame(delayed(false, true).d).zoneMarks.length, 0)
  const original = structuredClone(d)
  const [m] = deriveGame(d).zoneMarks
  assert.deepEqual(m.last, { at: 1280, x: 484, y: 219 })
  assert.deepEqual([m.x, m.y, m.known], [465, 240, 2550])
  const frames = collection(d),
    { stops } = collectionMenu(d, frames)
  assert.equal(frames[stops.lastBalls[0]].known, 1450)
  assert.equal(frames[stops.zones[0]].known, 2550)
  const ui = new JSDOM(renderReport(d), { runScripts: 'dangerously' })
  t.after(() => ui.window.close())
  const doc = ui.window.document,
    chart = doc.getElementById('currentZone')
  const buttons = doc.querySelectorAll('.zoneEvidence button[data-evidence]')
  buttons[0].click()
  assert.match(chart.textContent, /28.3픽셀/)
  assert.ok(chart.querySelector('[stroke="#85f0ff"]'))
  buttons[1].click()
  assert.match(chart.textContent, /마지막 관측점/)
  assert.doesNotMatch(chart.textContent, /28.3픽셀/)
  assert.equal(chart.querySelector('[stroke="#85f0ff"]'), null)
  assert.deepEqual(d, original)
  for (const overridden of [
    { source: 'guess' },
    { style: 'unknown' },
    { confirmed: 2390 },
    { confirmed: 2500, at: 2480 },
    { left: 0 },
    { height: 52 },
    { x: 35 },
    { last: { x: 0 } }
  ])
    assert.equal(
      validateVision({ ...v, zoneMarks: [{ ...v.zoneMarks[0], ...overridden }] }),
      false,
      JSON.stringify(overridden)
    )
})
