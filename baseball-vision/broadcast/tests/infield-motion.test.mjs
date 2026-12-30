import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { feetSlide } from '../public/slide-pose.mjs'
import { baseDetail } from '../public/park-scene.mjs'
import { validThird } from '../public/observations.mjs'
import { BagZoom, ZoomBases } from '../engine/zoom-bag.mjs'
import { baseCues } from '../public/field-plays.mjs'
import { SecondBase, secondFit } from '../engine/second.mjs'
import { initialRun } from '../engine/field-players.mjs'
import { sliding } from '../engine/slide.mjs'
import { fieldPoint, base, mound, replayScene, secondDepth } from '../public/park-scene.mjs'
import { emptyVision, validateVision, validSecond } from '../public/observations.mjs'
import { checkSlides, slideFrames } from './check-slides.mjs'
import { action } from './game-fixture.mjs'
function park(shift = 0) {
  const canvas = createCanvas(960, 540),
    c = canvas.getContext('2d')
  c.fillStyle = 'rgb(57,118,43)'
  c.fillRect(0, 0, 960, 540)
  c.translate(shift, 0)
  c.fillStyle = 'rgb(178,122,85)'
  c.fillRect(180, 247, 600, 52)
  c.beginPath()
  c.ellipse(480, 338, 61, 14, 0, 0, Math.PI * 2)
  c.fill()
  c.fillRect(474, 338, 12, 90)
  c.lineWidth = 2.5
  c.strokeStyle = 'white'
  c.beginPath()
  c.moveTo(38, 318)
  c.lineTo(480, 433)
  c.lineTo(922, 318)
  c.stroke()
  return c
}
function image(c) {
  return c.getImageData(0, 0, 960, 540).data
}
function pairFrame(i, skip = '', shift = 0) {
  const c = park(shift)
  if (skip !== 'bag') {
    c.fillStyle = 'rgb(230,184,137)'
    c.fillRect(476, 281, 9, 2)
  } else {
    c.fillStyle = 'rgb(178,122,85)'
    c.fillRect(476, 281, 9, 2)
  }
  if (skip !== 'runner') {
    c.fillStyle = '#ededef'
    c.fillRect(572 - i * 4, 271 - Math.floor(i * 0.35), 10, 18)
  }
  if (skip !== 'other') {
    c.fillStyle = '#1f1731'
    c.fillRect(509 - i * 2, 257, 10, 22)
  }
  return image(c)
}

test('high backstop perspective places the three measured landmarks at home, mound and second', () => {
  const { axes } = secondFit(pairFrame(0))
  assert.ok(validSecond(axes))
  const [x, y, a, b, c, d, , u, v] = axes
  for (const [x0, foot, z] of [
    [x, y, 0],
    [x + a + c, y + b + d, mound],
    [u, v, 2 * base]
  ]) {
    const p = fieldPoint({ x: x0, foot, diamond: axes, ms: 100 })
    assert.ok(Math.abs(p.x) < 0.01)
    assert.ok(Math.abs(p.z - z) < 0.01)
  }
  assert.equal(secondFit(pairFrame(0, 'bag')), undefined)
  assert.equal(validSecond([...axes.slice(0, 7), x, y]), false)
  const path = [1, 2, 33, 2, 3].map((z, i) => ({ z, ms: i * 34 }))
  assert.deepEqual(
    secondDepth(path).map((p) => p.z),
    [1, 2, 2, 2, 2]
  )
  assert.equal(path[2].z, 33)
})

test('two approaching tracks require independent motion, a measured bag and repeated observations', () => {
  for (const skip of ['', 'other', 'runner', 'bag', 'pan', 'gap']) {
    const tracker = new SecondBase()
    let pair
    for (let i = 0; i < 16; i++) {
      const shift = skip === 'pan' ? 3 * i : 0
      const p = pairFrame(skip === 'pan' ? 0 : i, skip, shift)
      const ms = i * 33 + (skip === 'gap' && i >= 8 ? 440 : 0)
      pair = tracker.update(p, ms, { x: shift, y: 0 })
      if (i < 7) assert.equal(pair, undefined)
    }
    if (skip) assert.equal(pair, undefined, skip)
    else {
      assert.equal(pair.length, 2)
      for (const t of pair) assert.ok(t.points.every((p) => validSecond(p.diamond)))
      assert.ok(pair[0].points[0].x > pair[1].points[0].x)
    }
  }
})

function zoomFrame(i, hidden = false, stationary = false) {
  const c = park()
  c.fillStyle = 'rgb(57,118,43)'
  c.fillRect(0, 214, 960, 90)
  const s = stationary ? 1 : 1 + Math.max(0, i - 1) * 0.08,
    x = 480 - i * 2,
    y = 282 + i
  c.fillStyle = 'rgb(178,122,85)'
  c.fillRect(30, Math.round(y - 20 * s), 900, Math.round(29 * s))
  if (!hidden) {
    c.fillStyle = 'rgb(230,184,137)'
    c.fillRect(Math.round(x - 5 * s), y, Math.round(10 * s), Math.round(s * 2))
  }
  return image(c)
}
function zoomSequence(still = false) {
  const t = new BagZoom()
  for (let i = 0; i < 19; i++) t.update(zoomFrame(i, i === 9 || i === 10, still), 1100 + 33 * i)
  return t
}
test('zoom requires backstop landmarks, repeated measurements and a change of scale', () => {
  const t = zoomSequence()
  assert.ok(t.enlarged)
  for (let i = 2; i < 19; i++) {
    const ms = 1100 + 33 * i
    const a = t.history.get(ms)
    assert.equal(a?.length, 13, String(i))
    assert.ok(validSecond(a))
    assert.equal(a[12], i === 9 || i === 10 ? 1 : 0)
    assert.ok(Math.abs(a[9] - 480 + i * 2) < 3)
    assert.ok(Math.abs(a[10] - 282 - i) < 3)
    const foot = fieldPoint({ x: a[9], foot: a[10], ms, diamond: a })
    assert.ok(Math.abs(foot.x) < 0.001 && Math.abs(foot.z - 2 * base) < 0.001)
  }
  assert.equal(t.update(zoomFrame(19), 2050), undefined)
  assert.equal(t.history.has(2050), false)
  assert.ok(!zoomSequence(true).enlarged)
  const blind = new BagZoom()
  for (let i = 0; i < 22; i++) blind.update(zoomFrame(i, i < 14), 33 * i)
  assert.equal(blind.history.size, 0)
})
function zoomRecord() {
  const vision = emptyVision(),
    t = zoomSequence()
  const e = {
    ...action(2, 1100, 'run', 1),
    shotStart: 1000,
    startMs: 1100,
    view: 'running',
    endMs: 1694,
    confirmed: 1694
  }
  e.player = Array.from({ length: 19 }, (_, i) => {
    const ms = 1100 + 33 * i
    const a = t.history.get(ms),
      x = Math.round(a[9] + ((70 - 3 * i) * a[11]) / 1000),
      foot = Math.round(a[10] + ((12 - 0.5 * i) * a[11]) / 1000)
    return { ms, x, y: foot - 25, foot }
  })
  t.attach(e)
  vision.events = [action(1, 520), e]
  return vision
}
test('zoomed player paths survive a round trip and reject corrupt or displaced references', () => {
  const original = zoomRecord(),
    vision = JSON.parse(JSON.stringify(original))
  assert.equal(validateVision(vision), true)
  assert.equal(vision.events[1].signals.includes('zoomSecond'), true)
  for (const [index, value] of [
    [8, 1],
    [9, -1],
    [10, 540],
    [11, 0],
    [11, 9401],
    [12, 2],
    [12, 0.5]
  ]) {
    const altered = structuredClone(vision)
    altered.events[1].player[5].diamond[index] = value
    assert.equal(validateVision(altered), false)
  }
  const sample = vision.events[1].player[5]
  sample.outline = [1, 2]
  assert.equal(validateVision(vision), false)
  delete sample.outline
  const e = vision.events[1]
  e.signals = ['bodyTravel']
  assert.equal(validateVision(vision), false)
  e.signals.push('zoomSecond')
  e.player.forEach((p) => {
    p.diamond[12] = 1
  })
  assert.equal(validateVision(vision), false)
})

test('old positions can only cross a short overlap with the same pose id and increasing scale', () => {
  const p = (ms, x, h = 30, id = 4) => ({ ms, x, h, id })
  const t = {
    actor: 4,
    prefix: [p(0, 273), p(33, 275), p(67, 279)],
    points: [p(134, 297), p(167, 298, 55, null), p(200, 303, 60)]
  }
  assert.deepEqual(
    initialRun(t, 200).map((q) => q.ms),
    [0, 33, 67, 134, 200]
  )
  for (const changed of [
    { event: 1 },
    { actor: 7 },
    { prefix: [p(0, 261, 30, 2)] },
    { prefix: [p(0, 290)] },
    { prefix: [p(0, 270, 58)] },
    { points: [p(234, 300), p(267, 307, 80)] },
    { points: [p(134, 311), p(166, 320, 45, 5), p(201, 333, 65)] },
    { points: [p(134, 311), p(166, 320, 45, null), p(400, 333, 65)] }
  ]) {
    const a = { ...t, ...changed }
    assert.equal(initialRun(a, 460), a.points)
  }
  assert.equal(initialRun(t, 2111), t.points)
})

test('closing distance to a standing player needs repeated low, aligned outlines', () => {
  const a = Array.from({ length: 13 }, (_, i) => ({
    ms: i * 33,
    dir: 1,
    anchor: [480, 320, 36 + i * 3],
    x: 551 - i * 3,
    w: 37 + i,
    h: 15
  }))
  assert.equal(sliding(a), true)
  for (const short of [
    a.slice(0, 5),
    a.map((p) => ({ ...p, anchor: [480, 320, 39] })),
    a.map((p) => ({ ...p, w: 21 })),
    a.map((p, i) => ({ ...p, ms: i > 4 ? p.ms + 122 : p.ms })),
    a.map((p, i) => ({ ...p, dir: i === 4 ? -1 : 1 })),
    a.map((p) => ({ ...p, x: 600 }))
  ])
    assert.equal(sliding(short), false)
})

test('an enlarged image alone is not a run, and an occluded bag cannot prove a route', () => {
  const { events } = zoomRecord(),
    e = events[1]
  for (const [i, p] of e.player.entries()) {
    const d = p.diamond
    d[12] = 0
    p.x = Math.round(d[9] + (d[11] * (104 - 5 * i)) / 1000)
    p.foot = Math.round(d[10] + (d[11] * (16 - 0.8 * i)) / 1000)
    p.y = p.foot - 35
  }
  const cues = baseCues(events)
  assert.equal(cues.length, 1)
  assert.equal(cues[0].to, 2)
  const saved = structuredClone(events)
  for (const p of e.player) {
    p.x = Math.round(p.diamond[9] + p.diamond[11] * 0.09)
    p.foot = Math.round(p.diamond[10] + p.diamond[11] * 0.012)
  }
  assert.deepEqual(baseCues(events), [])
  for (const [i, p] of saved[1].player.entries()) if (i > 10) p.diamond[12] = 1
  assert.deepEqual(baseCues(saved), [])
})

test('a head-first slide can be replayed, keeps the measured pixels and stops at a cut', () => {
  const vision = zoomRecord(),
    e = vision.events[1]
  e.signals.push('headSlide')
  for (let i = 0; i < e.player.length; i++) e.player[i].outline = [25 + i, 16]
  assert.equal(validateVision(vision), true)
  const original = structuredClone(e)
  const first = replayScene(vision.events, 1110).people[0],
    last = replayScene(vision.events, 1670).people[0]
  assert.ok(first.dive < last.dive && last.dive > 0.85)
  assert.equal(last.layout, 'diamond')
  assert.ok(last.x < first.x)
  assert.ok(last.direction < 0)
  assert.deepEqual(e, original)
  assert.deepEqual(
    replayScene([...vision.events, { ...action(3, 1780, 'inplay', 1), shotStart: 1750 }], 1810).people,
    []
  )
  e.player[3].outline = [20, 0]
  assert.equal(validateVision(vision), false)
})
test('reference files pin two independent identities and separate bag positions', () => {
  const sha = (stem) =>
    createHash('sha256')
      .update(readFileSync(new URL('../../docs/broadcast/marineros-' + stem + '.csv', import.meta.url)))
      .digest('hex')
  assert.equal(sha('slides'), '9b8de63c12931b6bde07c809843abdf46f1273f77f22ed7ad7f7a040e2a485d4')
  assert.equal(sha('second'), 'b98b790d792d2dc3ce2c78079634367a495b8a9563e8e5a1dd0850b384586ca9')
  assert.equal(sha('third'), 'ffb7abf7a9d7955fbfcd2ac852ffe32ee104291a00663c72a8014b572c0a609e')
  const rows = slideFrames()
  const player = rows.flatMap((r) =>
    [r.runner, r.defense].map(([x, y]) => ({ ms: Math.round((r.frame * 100) / 3), x, y }))
  )
  assert.equal(rows.length, 30)
  const result = checkSlides([{ kind: 'run', id: 1, startMs: 0, endMs: player.at(-1).ms, player }])
  assert.equal(result.length, 4)
  for (const row of result) assert.ok(row.runner.found * row.defense.found === 0)
})
function thirdFrame(i, mode = '') {
  const c = createCanvas(960, 540).getContext('2d')
  c.fillStyle = '#41813d'
  c.fillRect(0, 0, 960, 540)
  const z = 1 + 0.05 * Math.max(0, i - 1),
    x = 214 + i * 4,
    y = 315 + i
  c.translate(x, y)
  c.scale(z, z)
  c.fillStyle = '#bb815c'
  c.beginPath()
  c.moveTo(-108, -32)
  c.lineTo(175, -65)
  c.lineTo(178, 71)
  c.lineTo(-108, -11)
  c.fill()
  c.beginPath()
  c.ellipse(393, 8, 62, 16, 0, 0, Math.PI * 2)
  c.fill()
  c.fillRect(388, 8, 10, 100)
  c.strokeStyle = '#ebd8c0'
  c.lineWidth = 1.42
  c.beginPath()
  c.moveTo(-166, -45)
  c.lineTo(393, 108)
  if (mode !== 'single') c.lineTo(686, 38)
  c.stroke()
  if (mode !== 'unmarked') {
    c.fillStyle = '#fff8e8'
    c.fillRect(-5, -3.5, 10, 2.5)
  }
  return c.getImageData(0, 0, 960, 540).data
}
function thirdSequence(mode = '') {
  const t = new ZoomBases()
  for (let i = 0; i < 21; i++) t.update(thirdFrame(i, mode), 1100 + i * 33)
  return t
}
test('an elevated camera needs a second baseline and the bag before following third', () => {
  for (const mode of ['single', 'unmarked']) {
    const t = thirdSequence(mode)
    assert.ok(!t.enlarged)
  }
  const t = thirdSequence()
  assert.equal(t.chosen, t.third)
  assert.equal(t.history.size, 21)
  for (let i = 0; i < 21; i++) {
    const a = t.history.get(1100 + i * 33)
    assert.ok(validThird(a))
    assert.ok(Math.abs(a[9] - (214 + 4 * i)) <= 4)
    const b = fieldPoint({ x: a[9], foot: a[10], diamond: a })
    assert.ok(Math.abs(b.x + base) < 1e-6 && Math.abs(b.z - base) < 1e-6)
    const x = a[9] + Math.round(a[11] * 0.022)
    const towardHome = fieldPoint({ x, foot: a[10] + ((x - a[9]) * a[13]) / 1000, diamond: a })
    assert.ok(towardHome.x > b.x && towardHome.z < b.z)
    assert.ok(Math.abs(towardHome.x + towardHome.z) < 0.001)
  }
  t.update(thirdFrame(21), 2050)
  assert.equal(t.history.has(2050), false)
})

function thirdRecord() {
  const t = thirdSequence(),
    vision = emptyVision()
  const e = {
    ...action(2, 1100, 'run', 1),
    startMs: 1100,
    shotStart: 1010,
    view: 'running',
    endMs: 1760,
    confirmed: 1760
  }
  for (let i = 0; i <= 20; i++) {
    const ms = 1100 + 33 * i,
      d = t.history.get(ms),
      s = d[11] / 1000
    const x = d[9] + Math.round((114 - i * 5) * s),
      foot = d[10] - Math.round((114 - i * 5) * 0.205 * s)
    const y = foot - Math.round(14 * s),
      joints = Array(24).fill(-1)
    const set = (index, u, v) => {
      joints[index] = Math.round(x + s * u)
      joints[index + 1] = Math.round(foot + s * v)
    }
    const seated = i >= 12 && i <= 17
    for (let k of [0, 2]) {
      set(k, k, seated ? -15 : -21)
      set(k + 12, k, seated ? -6 : -12)
      set(k + 16, seated ? -7 : k, seated ? -4 : -6)
      set(k + 20, seated ? -12 : k, -1)
    }
    e.player.push({ ms, x, y, foot, joints })
  }
  t.attach(e)
  vision.events = [action(1, 650), e]
  return vision
}
test('a sustained low hip and forward knee on approach drive the feet-first replay only', () => {
  const vision = thirdRecord(),
    e = vision.events[1]
  assert.ok(validateVision(vision))
  assert.ok(e.signals.includes('zoomThird'))
  const cues = baseCues(vision.events)
  assert.equal(cues.length, 1)
  assert.equal(cues[0].from, 2)
  assert.equal(cues[0].to, 3)
  const down = feetSlide(e.player)
  assert.ok(down.size >= 4)
  assert.ok(!down.has(1100))
  const previous = structuredClone(e)
  const a = replayScene(vision.events, 1100 + 16 * 33)
  assert.ok(a.people[0].seated > 0.7)
  assert.equal(a.people[0].zoomBase, 3)
  assert.ok(baseDetail(a, 3))
  assert.equal(baseDetail(a, 2), false)
  const b = { ...a, ball: [{ x: 4, z: 24, layout: 'diamond' }] }
  assert.ok(!baseDetail(b, 3))
  const c = replayScene(vision.events, 1100 + 20 * 33)
  assert.ok(!c.people[0].seated)
  assert.deepEqual(e, previous)
  for (const p of e.player) {
    p.x = p.diamond[9] + 4
  }
  assert.equal(feetSlide(e.player).size, 0)
  assert.equal(baseCues(vision.events).length, 0)
})
test('third-base calibration cannot be substituted for second or passed to an unmeasured pose', () => {
  const vision = thirdRecord()
  for (const [index, value] of [
    [9, 960],
    [10, 540],
    [11, 0],
    [12, 2],
    [13, 0],
    [13, 481],
    [5, 4],
    [7, 500]
  ]) {
    const v = structuredClone(vision)
    v.events[1].player[10].diamond[index] = value
    assert.equal(validateVision(v), false, String(index))
  }
  const e = vision.events[1]
  e.signals = ['bodyTravel', 'zoomSecond']
  assert.equal(validateVision(vision), false)
  e.signals = ['bodyTravel', 'zoomThird']
  delete e.player[0].foot
  assert.equal(validateVision(vision), false)
})

test('a brief gap can hide a ridge but a missing camera cannot be followed indefinitely', () => {
  for (const step of [2, 3]) {
    for (const kind of ['second', 'third']) {
      const t = new ZoomBases()
      for (let i = 0; i < 24; i += step)
        t.update(kind === 'second' ? zoomFrame(i) : thirdFrame(i), (100 * i) / 3)
      assert.ok(t.enlarged, kind + ' every ' + step + ' frames')
      assert.equal(t.history.get(0).length, kind === 'second' ? 13 : 14)
      const clear = Array.from(t.history.values()).filter((v) => v[12] === 0)
      assert.ok(clear.length >= 4)
      const at = 901
      assert.equal(t.update(kind === 'second' ? zoomFrame(24) : thirdFrame(24), at), undefined)
      assert.equal(t.history.has(at), false)
    }
  }
})
