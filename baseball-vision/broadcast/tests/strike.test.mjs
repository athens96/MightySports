import test from 'node:test'
import assert from 'node:assert/strict'
import { strikeOutline, StrikeView, plateGround, highArrival, wideStride } from '../engine/strike.mjs'
import {
  nearArc,
  crossingArc,
  plateApproach,
  shadeSpots,
  addShades,
  acrossJersey
} from '../engine/zone-arc.mjs'
import { PlayDetector } from '../engine/plays.mjs'
import { BatterMotion } from '../engine/swing.mjs'
import { validateVision, emptyVision } from '../public/observations.mjs'

const z = { x: 488, y: 230, w: 38, h: 52 }
const time = (i) => 600 + Math.round((i * 1000) / 30)
const metadata = (ms, other = {}) => ({ ms, field: true, grass: 0.19, clay: 0.14, dx: 0, dy: 0, ...other })
function outline(extra = 0, complete = true) {
  const light = new Uint8Array(960 * 540).fill(87)
  for (let y = 204; y <= 256; y++) {
    light[y * 960 + 469 + extra] = 164
    light[y * 960 + 507 + extra] = 164
  }
  if (complete) {
    for (const y of [204, 256]) for (let x = 469; x < 508; x++) light[y * 960 + x + extra] = 164
  }
  return light
}

test('a rectangular graphic needs four sides, a field and repeat observations. It cannot supply a pitch', () => {
  const view = new StrikeView()
  assert.equal(strikeOutline(outline(0, false)), undefined)
  view.observe(metadata(100), outline())
  assert.equal(view.zone, null)
  view.observe(metadata(240), outline(12))
  assert.equal(view.zone, null)
  view.observe(metadata(430), outline(12))
  const { x, y, h, w } = view.zone
  assert.deepEqual({ x, y, h, w }, { ...z, x: 500 })
  assert.deepEqual(view.windows, [{ ...z, x: 500, first: 240, at: 430 }])
  assert.equal(view.ready, false)
  assert.equal(view.arc([], [], 450), undefined)
  view.observe(metadata(501, { dx: 7 }), outline(12))
  assert.deepEqual(view.windows, [])
  assert.equal(view.zone, null)
  view.observe(metadata(680), outline())
  view.observe(metadata(901, { field: false }), outline())
  assert.equal(view.zone, null)
})

test('the perspective from dirt and grass can only prepare a search in a stationary field shot', () => {
  const pixels = new Uint8Array(960 * 540 * 4)
  for (let y = 220; y < 452; y++)
    for (let x = 0; x < 960; x++) {
      const dirt = (y >= 280 && y < 304) || (y >= 366 && y < 400 && x >= 220 && x < 636)
      const k = (y * 960 + x) * 4
      pixels[k] = dirt ? 157 : 62
      pixels[k + 1] = dirt ? 93 : 108
      pixels[k + 2] = dirt ? 57 : 50
    }
  const found = plateGround(pixels, metadata(0))
  assert.ok(found && found.home > 280 && found.home <= 300 && found.origin < 450)
  const view = new StrikeView()
  view.enter(metadata(120, { dx: 6, dy: 1 }), pixels)
  assert.ok(!view.buffering)
  view.observe(metadata(300, { moundLayout: found }), outline(0, false))
  assert.ok(view.buffering)
  assert.ok(view.seed.x > 480)
  assert.equal(view.ready, false)
  assert.equal(view.arc([], [], 321), undefined)
  assert.equal(plateGround(pixels, metadata(412, { field: false })), undefined)
  pixels.fill(95)
  assert.equal(plateGround(pixels, metadata(707)), undefined)
})

function draw(pixels, x, y, c) {
  for (let b = y - 2; b <= y + 2; b++) for (let a = x - 2; a <= x + 2; a++) pixels[960 * (b - 54) + a] = c
}
function frames(opts = {}) {
  const {
    path = (i) => [436 + 5 * i, Math.round(214 - 4 * i + 0.41 * i * i)],
    n = 13,
    brightness = 222,
    missing,
    whiteAt
  } = opts
  const out = []
  for (let j = -2; j < n + 2; j++) {
    const pixels = new Uint8Array(960 * 385).fill(54)
    if (whiteAt) for (let y = 145; y < 224; y++) pixels.fill(234, y * 960 + whiteAt[0], y * 960 + whiteAt[1])
    draw(pixels, 470, 172, 240)
    draw(pixels, 484, 195, 206)
    if (j >= 0 && j < n && j !== missing) {
      const [x, y] = path(j)
      draw(pixels, x, y, whiteAt && x >= whiteAt[0] && x < whiteAt[1] ? 124 : brightness)
    }
    out.push({ pixels, x: 0, y: 0, ms: time(j), exposure: 1 })
  }
  return out
}
function readyView() {
  const view = new StrikeView()
  view.observe(metadata(225), outline())
  view.observe(metadata(400), outline())
  view.known = 920
  view.time = 986
  view.lastPitcher = { x: 355, y: 278 }
  return view
}
const poses = [
  { id: 2, role: 'batter', ms: 653 },
  ...[204, 364, 524, 684, 844].map((ms, i) => ({
    id: 1,
    role: 'pitcher',
    ms,
    u: 330 + 12 * i,
    lean: 0.06 * i,
    head: 150 + 12 * i,
    lift: i === 1 ? 0.31 : 0,
    reach: i === 2 ? 0.56 : 0.08,
    w: 67,
    h: 156
  }))
]
test('a near-axis pitch needs both player motion and the actual image positions even on a dim channel', () => {
  for (const brightness of [222, 173]) {
    const input = frames({ brightness, missing: 5 })
    const view = readyView()
    const read = (people) => view.arc(input, people, 1000, true)
    const hit = read(poses)
    assert.ok(hit)
    assert.equal(hit.points.length, 12)
    assert.deepEqual(
      hit.points.map((o) => o.ms),
      input
        .slice(2, -2)
        .filter((o) => o.ms !== time(5))
        .map((o) => o.ms)
    )
    for (const p of hit.points) {
      const row = input.find((o) => o.ms === p.ms)
      assert.equal(row.pixels[(p.y - 54) * 960 + p.x], brightness)
    }
    assert.equal(read(poses.slice(1)), undefined)
    assert.equal(read(poses.map((p) => ({ ...p, u: 330, head: 150 }))), undefined)
    assert.equal(read(poses.map((p, id) => ({ ...p, id }))), undefined)
    assert.equal(view.arc(input, poses, 1810, true), undefined)
  }
  const noBall = frames({ path: () => [468, 209] })
  assert.equal(readyView().arc(noBall, poses, 1000), undefined)
})

test('a darker ball on a light board needs temporal contrast on both sides, plus the visible flight', () => {
  const input = frames({ whiteAt: [449, 469] })
  const box = { offset: 54, left: 380, top: 136, w: 171, h: 161 }
  const mask = new Uint8Array(box.w * box.h)
  const detect = (seq, i) => shadeSpots(seq, i, box, mask, new Uint32Array(mask.length), 1)
  const spots = detect(input, 7)
  const dark = spots.find((p) => p.dim)
  assert.ok(dark)
  assert.deepEqual([dark.x, dark.y], [461, 204])
  assert.equal(addShades([dark], spots).length, 1)
  assert.deepEqual(detect(input, 0), [])
  const late = input.map((p, j) => (j === 9 ? { ...p, ms: p.ms + 121 } : p))
  assert.deepEqual(detect(late, 7), [])
  const shot = readyView().arc(input, poses, 1000)
  assert.ok(shot?.points.some((a) => a.dim))
  const onlyShade = frames({ whiteAt: [405, 530] })
  assert.equal(readyView().arc(onlyShade, poses, 1000), undefined)
})

function cloud(path, n, sign = 1) {
  return Array.from({ length: n }, (_, i) => {
    let [x, y] = path(i)
    x = z.x + (x - z.x) * sign
    return [
      { x, y, t: i, u: x, v: y, ms: time(i), area: 25, peak: 128, light: { peak: 219, mid: 205, lower: 12 } }
    ]
  })
}
test('two dark observations on the hitter link the fingertip to a low bright pair without filling either gap', () => {
  for (const sign of [-1, 1]) {
    const plate = { x: 537, y: 229, h: 51, w: 38 }
    const rows = Array.from({ length: 15 }, () => [])
    const path = [
      [0, 456, 209],
      [2, 468, 205],
      [3, 471, 205],
      [7, 478, 212],
      [8, 482, 218],
      [9, 483, 224],
      [13, 489, 254],
      [14, 491, 263]
    ]
    const mirror = (x) => plate.x + (x - plate.x) * sign
    for (const [i, x, y] of path) {
      const dim = i === 2 || i === 3
      rows[i].push({
        x: mirror(x),
        y,
        u: mirror(x),
        v: y,
        ms: time(i),
        dim,
        area: 21,
        peak: dim ? 62 : 118,
        light: dim
          ? { peak: 182, mid: 118, higher: 12, lower: 0 }
          : { peak: 205, mid: 174, lower: 12, higher: 0 }
      })
    }
    const batter = { role: 'batter', ms: time(2), x: mirror(490), y: 226, w: 71, h: 133 }
    const read = (r = rows, actor = batter) => acrossJersey(r, plate, sign, [actor])
    assert.deepEqual(read(), rows.flat())
    assert.equal(read(rows, { ...batter, x: mirror(595) }), undefined)
    assert.equal(read(rows, { ...batter, role: 'pitcher' }), undefined)
    assert.equal(read(rows, { ...batter, ms: time(10) }), undefined)
    for (const i of [0, 2, 3, 13, 14]) assert.equal(read(rows.with(i, [])), undefined)
    assert.equal(read(rows.with(2, [{ ...rows[2][0], dim: false }])), undefined)
    assert.equal(read(rows.with(8, [{ ...rows[8][0], u: mirror(447) }])), undefined)
  }
})
test('both pitching sides, a steep approach and a broad crossing keep measured points. Broken and tiny arcs do not count', () => {
  for (const sign of [-1, 1]) {
    const tight = cloud((i) => [446 + i * 3, Math.round(207 - 4 * i + 0.43 * i * i)], 14, sign)
    const broad = cloud((i) => [321 + i * 12, Math.round(210 - 3 * i + 0.29 * i * i)], 14, sign)
    const short = cloud((i) => [444 + 6 * i, Math.round(197 + 3 * i + 0.13 * i * i)], 7, sign)
    for (const [path, find] of [
      [tight, nearArc],
      [broad, crossingArc],
      [short, plateApproach]
    ]) {
      assert.deepEqual(find(path, z, sign), path.flat())
      assert.equal(find(path.slice(0, 5), z, sign), undefined)
      assert.equal(
        find(
          path.map((row) => row.map((p) => ({ ...p, light: undefined }))),
          z,
          sign
        ),
        undefined
      )
      assert.equal(
        find(
          path.map((row) => row.map((p) => ({ ...p, ms: p.t * 240 }))),
          z,
          sign
        ),
        undefined
      )
    }
  }
  const mask = cloud((i) => [462 + i, Math.round(211 - 4 * i + 0.49 * i * i)], 10)
  for (const p of mask.flat()) p.light.lower = 9
  assert.equal(
    nearArc(
      mask.filter((r, i) => ![1, 5, 7, 8].includes(i)),
      z
    ),
    undefined
  )
})
test('the planted stride can arm an arrival in a fresh shot, never supply previous coordinates after a cut', () => {
  const wind = [0, 1, 2, 3, 4, 5].map((i) => ({
    ms: time(0) + i * 100,
    u: 100 + i * 32,
    h: 232,
    w: i === 0 ? 104 : 186,
    y: 345,
    lean: i < 4 ? 0.02 : 0.22,
    reach: i === 2 ? 0.49 : 0.21,
    stride: i < 2 ? 0.11 : 0.56
  }))
  const fits = (s, at = 1130) => wideStride(new Map([[1, s]]), at)
  assert.equal(fits(wind), true)
  assert.equal(fits(wind, 1470), false)
  assert.equal(fits(wind.map((p) => ({ ...p, reach: 0.18 }))), false)
  assert.equal(fits(wind.map((p) => ({ ...p, lean: 0.07 }))), false)
  const input = frames({ path: (i) => [458 + 4 * i, 177 + i], n: 11 }).slice(2)
  const catcher = { id: 7, x: 491, y: 231, h: 99, role: 'catcher' }
  const ps = [
    ...poses.slice(2).map((p, i) => ({ ...p, ms: time(i * 3 + 1), lean: 0.19, reach: 0.41 })),
    { ...catcher, ms: time(1) },
    { ...catcher, ms: time(4) }
  ]
  const view = readyView()
  view.cutMs = time(0)
  assert.ok(highArrival(input, z, catcher))
  const hit = view.cutArc(input, ps, time(12))
  assert.ok(hit?.points.length >= 6)
  assert.equal(hit.points[0].ms, view.cutMs)
  assert.equal(view.cutArc(input.slice(1), ps, time(12)), undefined)
  assert.equal(
    view.cutArc(
      input,
      ps.filter((p) => p.role !== 'catcher'),
      time(12)
    ),
    undefined
  )
  assert.equal(
    view.cutArc(
      input,
      ps.map((p) => ({ ...p, ms: p.ms - 510 })),
      time(12)
    ),
    undefined
  )
  const d = new PlayDetector()
  d.outline = view
  d.platePixels.frames = input
  d.block(time(14), 'advert')
  assert.equal(d.outline.side, false)
  assert.equal(d.outline.ready, false)
  assert.equal(d.outline.zone, null)
  assert.equal(d.platePixels.frames.length, 0)
})

test('a wrap over the back shoulder needs an approach and a matching player, and differs from bunting or jumping clear', () => {
  for (const s of [-1, 1]) {
    const batter = new BatterMotion()
    const pitch = {
      kind: 'pitch',
      view: 'plate',
      ms: time(0),
      ball: [{ ms: time(12) }],
      signals: ['plateFlight', 'zoneArc']
    }
    batter.poses = [-2, 1, 4, 7, 10, 13, 16, 19, 22].map((i) => ({
      id: 14,
      role: 'batter',
      u: 430,
      v: 210,
      ms: time(i)
    }))
    batter.sequence = Array.from({ length: 23 }, (_, i) => ({
      ms: time(i),
      ref: { s, id: 14, h: 141 },
      aligned: true,
      body: 186,
      chest: 192,
      inside: 151,
      down: 150,
      high: 22,
      over: 5,
      back: 14,
      tip: 0,
      arms: 80,
      rod: i === 11 ? 219 : 0
    }))
    const decide = () => batter.decide(pitch, time(22))
    assert.equal(decide(), false)
    for (const entry of batter.sequence.slice(15)) Object.assign(entry, { back: 75, tip: 62 })
    assert.equal(batter.decide(pitch, time(16)), false)
    assert.equal(decide().signal, 'swingArc')
    const original = batter.poses
    batter.poses = original.slice(0, 4).map((p) => ({ ...p, x: 430, y: 210 }))
    pitch.ball = [10, 11, 12].map((i) => ({ ms: time(i), x: 430 + s * i, y: 169 + i }))
    assert.equal(decide(), false)
    for (const p of pitch.ball) p.x += s * 43
    assert.equal(decide().signal, 'swingArc')
    batter.poses = original
    const after = batter.poses.at(-1)
    after.u -= 15 * s
    after.v -= 27
    assert.equal(decide(), false)
    after.v += 27
    batter.poses.forEach((p) => p.id++)
    assert.equal(decide(), false)
  }
})

test('a saved pitch with zone evidence needs real timestamps, plate orientation and enough observations', () => {
  const events = [
    {
      id: 1,
      kind: 'pitch',
      view: 'plate',
      ms: 600,
      startMs: 500,
      endMs: 900,
      confirmed: 1060,
      ball: cloud((i) => [447 + 5 * i, 221 + 3 * i], 7)
        .flat()
        .map(({ x, y, ms }) => ({ x, y, ms })),
      signals: ['plateFlight', 'zoneArc'],
      player: [500, 600, 765].map((ms) => ({ x: 312, y: 272, ms }))
    }
  ]
  const valid = (patch = {}) => validateVision({ ...emptyVision(), events: [{ ...events[0], ...patch }] })
  assert.equal(valid(), true)
  assert.equal(valid({ player: events[0].player.slice(1) }), false)
  assert.equal(valid({ ball: events[0].ball.slice(2) }), false)
  assert.equal(valid({ ball: events[0].ball.map((p, i) => ({ ...p, ms: 600 + 5 * i })) }), false)
  assert.equal(valid({ kind: 'throw' }), false)
  assert.equal(valid({ signals: ['zoneArc'] }), false)
  assert.equal(valid({ view: 'field' }), false)
})

test('a brief end to a measured pitch can leave a delayed bat line before a sustained turn on the same shoulder', () => {
  const sample = (direction) => {
    const m = new BatterMotion()
    const p = {
      kind: 'pitch',
      view: 'plate',
      ms: time(0),
      signals: ['plateFlight', 'zoneArc', 'platePixels'],
      ball: Array.from({ length: 11 }, (_, i) => ({ ms: time(i), x: 429 + i, y: 226 - i }))
    }
    m.poses = [0, 3, 6, 9, 12, 15, 18, 21, 24].map((i) => ({
      id: 4,
      role: 'batter',
      ms: time(i),
      u: 426,
      v: 215,
      x: 426,
      y: 215
    }))
    m.sequence = Array.from({ length: 25 }, (_, i) => ({
      aligned: true,
      ms: time(i),
      ref: { id: 4, h: 146, s: direction },
      body: i <= 15 ? 130 : 175,
      chest: 137,
      inside: i < 16 ? 145 : 73,
      down: i < 16 ? 207 : 95,
      high: 20,
      over: 0,
      arms: 122,
      back: i >= 17 ? 66 : 0,
      tip: i >= 17 ? 41 : 0,
      rod: i === 13 ? 145 : 0
    }))
    return { m, p }
  }
  for (const direction of [1, -1]) {
    for (let last of [9, 10, 11]) {
      const { m, p } = sample(direction)
      if (last === 11) p.ball.push({ ms: time(11), x: 440, y: 216 })
      else p.ball.splice(last + 1)
      const stored = structuredClone(p.ball)
      assert.equal(m.decide(p, time(24)).signal, 'swingArc')
      assert.deepEqual(p.ball, stored)
    }
    for (const edit of [
      ({ m }) => (m.sequence[13].rod = 0),
      ({ m }) => (m.sequence[13].arms = 50),
      ({ m }) => m.poses.splice(5),
      ({ m }) => m.sequence.slice(17).forEach((q) => (q.ref.id = 8)),
      ({ m }) => m.sequence.slice(17).forEach((q) => (q.tip = 0)),
      ({ m }) => m.sequence.slice(17).forEach((q) => (q.back = 0)),
      ({ m }) => m.sequence.slice(19).forEach((q) => (q.tip = q.back = 0)),
      ({ p }) => p.signals.pop(),
      ({ p }) => p.ball.splice(0, 6)
    ]) {
      const current = sample(direction)
      edit(current)
      assert.equal(current.m.decide(current.p, time(24)), false)
    }
  }
})
