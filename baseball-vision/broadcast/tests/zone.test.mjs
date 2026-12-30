import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { ZonePanel, zoneLayout } from '../engine/zone-panel.mjs'
import { validZoneMarks, zoneDescription } from '../public/zone-marks.mjs'
import { FollowWindow } from '../public/follow.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { deriveGame } from '../public/game.mjs'
import { collection, collectionStops, collectionMotions } from '../public/collection.mjs'
import { gameData } from './game-fixture.mjs'
import { reportPage } from '../public/report-page.mjs'

function pixels(spot, dark = false, partial = false) {
  const l = new Uint8Array(960 * 540).fill(168)
  for (let y = 340; y < 475; y++)
    for (let x = 783; x <= 898; x++) {
      l[y * 960 + x] = 74
      const u = x - 821,
        v = y - 369
      if (u >= 0 && u < 40 && v >= 0 && v < 48)
        l[y * 960 + x] = dark ? ([13, 26].includes(u) || [16, 32].includes(v) ? 64 : 23) : 185
      if (spot && Math.hypot(x - 818, y - 410) < 4) l[y * 960 + x] = 215
      if (partial && y >= 388) l[y * 960 + x] = 161
    }
  return l
}
const mark = {
  at: 1600,
  confirmed: 1633,
  left: 821,
  top: 369,
  width: 40,
  height: 48,
  dark: false,
  x: 818,
  y: 410
}
test('a hollow marker may briefly obscure a registered grid, but cannot survive a cut or loss of the panel', () => {
  const blank = pixels(false)
  function halo(x, covered = false) {
    const image = pixels(false, false, covered)
    for (let i = 0; i < 3; i++) for (let j = 0; j < 23; j++) image[(369 + i) * 960 + 821 + j] = 74
    for (let j = -10; j <= 10; j++)
      for (let i = -10; i <= 10; i++)
        if (Math.abs(Math.hypot(i, j) - 8) < 1.6) image[(401 + j) * 960 + x + i] = 242
    return image
  }
  for (const scenario of ['normal', 'cut', 'lost', 'jump', 'late']) {
    const z = new ZonePanel()
    for (const ms of [400, 450, 500, 550]) assert.equal(z.read(ms, blank), undefined)
    assert.equal(zoneLayout(halo(853)), undefined)
    assert.equal(z.read(600, halo(853)), undefined)
    assert.equal(z.frames.length, 0)
    if (scenario === 'cut') z.reset()
    const result = z.read(
      scenario === 'late' ? 715 : 633,
      halo(scenario === 'jump' ? 831 : 853, scenario === 'lost')
    )
    if (scenario === 'normal') {
      const { x, y, ...frame } = result
      assert.ok(Math.hypot(x - 853, y - 401) <= 1.5)
      assert.deepEqual({ ...frame, x, y }, { ...mark, x, y, at: 600, confirmed: 633 })
      for (const ms of [666, 700, 733, 766]) assert.equal(z.read(ms, blank), undefined)
    } else assert.equal(result, undefined, scenario)
  }
})
function run({ cut = false, block = false, late = false, pose = false, duplicate = false } = {}) {
  const d = gameData(),
    v = d.analysis.vision,
    tracker = new FollowWindow()
  const p = v.events[0]
  if (pose) p.ball = []
  if (late) p.confirmed = 1700
  for (const ms of [1000, 1100, 1200, 1300, 1400, 1500, 1600, 1633, 1700, 1800, 1900, 2000]) {
    tracker.observe(v, {
      ms,
      view: block && ms === 1400 ? 'blocked' : 'plate',
      camera: { start: cut && ms >= 1500 ? 1500 : 0 },
      events: ms === p.confirmed ? [p] : [],
      zoneMark:
        ms === 1633
          ? mark
          : duplicate && ms === 1900
            ? { ...mark, x: 831, at: 1867, confirmed: 1900 }
            : undefined
    })
  }
  return d
}

test('both panel designs require four edges and a new stationary mark across multiple frames', () => {
  for (const dark of [true, false]) {
    const reader = new ZonePanel(),
      blank = pixels(false, dark),
      actual = pixels(true, dark)
    assert.equal(zoneLayout(blank).left, 821)
    assert.equal(zoneLayout(blank).top, 369)
    assert.equal(zoneLayout(pixels(true, dark, true)), undefined)
    for (const ms of [1400, 1450, 1500, 1550]) assert.equal(reader.read(ms, blank), undefined)
    assert.equal(reader.read(1600, actual), undefined)
    assert.deepEqual(reader.read(1633, actual), { ...mark, dark })
    assert.equal(reader.read(1667, actual), undefined)
    reader.reset()
    for (let ms = 1680; ms < 2500; ms += 45) assert.equal(reader.read(ms, actual), undefined)
    for (let ms = 2500; ms < 2800; ms += 40) assert.equal(reader.read(ms, blank), undefined)
  }
  assert.equal(zoneLayout(new Uint8Array(960 * 540)), undefined)
})

test('a zone chart does not supply ball coordinates, an official call, or an earlier decision', () => {
  const d = run(),
    v = d.analysis.vision
  assert.deepEqual(v.events, gameData().analysis.vision.events)
  assert.deepEqual(v.zoneMarks, [{ pitchId: 1, ms: 1000, ...mark }])
  assert.equal(zoneDescription(mark), '왼쪽 밖 · 낮은 쪽')
  const g = deriveGame(d)
  assert.deepEqual(g.auto, deriveGame(gameData()).auto)
  assert.deepEqual(g.pitchCounts, deriveGame(gameData()).pitchCounts)
  assert.equal(g.zoneMarks[0].known, 1633)
  assert.equal(g.groups[0].pitches[0].zoneMark, g.zoneMarks[0])
  const frames = collection(d),
    stops = collectionStops(frames)
  const f = frames[stops.zones[0]]
  assert.equal(stops.zones.length, 1)
  assert.equal(f.known, 1633)
  assert.equal(collectionMotions(d, frames).source(f).known, 1200)
  assert.equal(deriveGame(run({ late: true })).zoneMarks[0].known, 1700)
  const data = parseArchive(JSON.stringify(d))
  assert.deepEqual(data.scorecard.zoneMarks, g.zoneMarks)
})

test('never attach a mark across another shot, break, missing path, or conflicting overlay', () => {
  for (const opts of [{ cut: true }, { block: true }, { pose: true }, { duplicate: true }])
    assert.equal(run(opts).analysis.vision.zoneMarks?.length ?? 0, 0)
  for (const modify of [
    (d) => {
      d.analysis.vision.events[0].review = 'reject'
    },
    (d) => {
      d.analysis.vision.events[0].hold = true
    },
    (d) => {
      d.spans.push({ start: 1480, end: 1500, kind: 'advert' })
    }
  ]) {
    const d = run()
    modify(d)
    assert.equal(deriveGame(d).zoneMarks.length, 0)
  }
})

test('reject damaged inset coordinates, duplicate keys, stale source times, or non-pitch anchors', () => {
  const d = run(),
    v = d.analysis.vision,
    r = v.zoneMarks[0]
  for (const patch of [
    { x: 770 },
    { y: 317 },
    { x: NaN },
    { left: 200 },
    { top: 403 },
    { width: 0 },
    { height: 600 },
    { ms: 1200 },
    { at: 1050 },
    { confirmed: 1600 },
    { confirmed: 1750 },
    { pitchId: 3 },
    { dark: 1 }
  ])
    assert.equal(validZoneMarks({ ...v, zoneMarks: [{ ...r, ...patch }] }), false)
  assert.equal(validZoneMarks({ ...v, zoneMarks: [r, r] }), false)
  assert.throws(() =>
    parseArchive(
      JSON.stringify({
        ...d,
        analysis: { ...d.analysis, vision: { ...v, zoneMarks: [{ ...r, left: '821' }] } }
      })
    )
  )
})

test('the standalone report exposes the chart only when it has been collected and links the measured pitch', (t) => {
  const outer = new JSDOM('<!doctype html>')
  const previous = globalThis.document
  globalThis.document = outer.window.document
  let html
  try {
    html = reportPage(run())
  } finally {
    globalThis.document = previous
    outer.window.close()
  }
  const ui = new JSDOM(html, { runScripts: 'dangerously' }),
    doc = ui.window.document
  t.after(() => ui.window.close())
  const target = doc.querySelector('#currentZone')
  assert.ok(target.hidden)
  const jump = doc.querySelector('.zoneEvidence button[data-evidence]')
  assert.ok(jump)
  jump.click()
  assert.ok(!target.hidden)
  assert.match(target.textContent, /왼쪽 밖/)
  assert.equal(target.querySelector('circle:last-child').getAttribute('cx'), '43.5')
  assert.match(doc.getElementById('title').textContent, /중계 투구 위치/)
  doc.getElementById('prev').click()
  assert.ok(target.hidden)
  assert.equal(target.childElementCount, 0)
})

test('a flash behind a moving player must shrink and stay in place at the registered grid', () => {
  function series(mode) {
    const reader = new ZonePanel()
    const marks = []
    for (let i = 0; i < 7; i++) {
      const l = pixels(false)
      // Translucent panel over a passing foreground silhouette.
      for (let y = 354; y < 444; y++)
        for (let x = 791; x < 818; x++) l[y * 960 + x] = x < 797 + 4 * i ? 89 : 37
      const cx = 811 + (mode === 'drift' && i >= 5 ? 4 : 0),
        cy = 408
      const large = i === 4 || (i === 3 && mode !== 'single')
      const dot = i >= 5 && mode !== 'gone'
      if (large || dot)
        for (let j = -3; j <= 3; j++)
          for (let k = -3; k <= 3; k++) {
            const d = k * k + j * j
            if (large && d <= 10) l[(cy + j) * 960 + cx + k] = d <= 2 ? 174 : 137
            if (dot && d <= 1) l[(cy + j) * 960 + cx + k] = 150
          }
      if (mode === 'cut' && i === 4) reader.reset()
      const m = reader.read(1000 + Math.round(i / 0.03), l)
      if (m) marks.push(m)
    }
    return marks
  }
  assert.deepEqual(series('dot'), [{ ...mark, x: 811, y: 408, at: 1133, confirmed: 1200 }])
  for (const mode of ['single', 'drift', 'cut', 'gone']) assert.deepEqual(series(mode), [], mode)
})
