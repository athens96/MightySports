import assert from 'node:assert/strict'
import test from 'node:test'
import { createCanvas } from '@napi-rs/canvas'
import { width, height } from '../engine/field.mjs'
import { PlayDetector } from '../engine/plays.mjs'
import { countsFor, emptyVision, validateVision } from '../public/observations.mjs'

const grass = '#548c3e',
  clay = '#ac6041',
  wall = '#302d4c'
function image({ background = grass, ball, paint } = {}) {
  const ctx = createCanvas(width, height).getContext('2d')
  ctx.fillStyle = background
  ctx.fillRect(0, 0, width, height)
  paint?.(ctx)
  if (ball) {
    const [x, y, w = 4, h = w, angle = 0] = ball
    ctx.beginPath()
    ctx.ellipse(x, y, w, h, angle, 0, 2 * Math.PI)
    ctx.fillStyle = '#fffdf4'
    ctx.fill()
  }
  return ctx.getImageData(0, 0, width, height).data
}

function scene() {
  const game = new PlayDetector()
  const events = new Map()
  async function scan(ms, opts, reason) {
    const res = await game.scan(ms, image(opts), reason)
    for (const e of res.events) events.set(e.id, structuredClone(e))
    return res
  }
  function saved() {
    const all = [...events.values()]
    assert.ok(validateVision({ ...emptyVision(), stats: { ...game.stats, dropped: 0 }, events: all }))
    return all
  }
  return { game, scan, saved }
}

test('small measured balls on grass or clay need no scoreboard, poses or selected target', async () => {
  for (const [background, r, step] of [
    [grass, 2, 33],
    [clay, 5, 67],
    [grass, 10, 42]
  ]) {
    const { scan, saved } = scene()
    await scan(0, { background })
    let res
    for (let i = 1; i <= 11; i++)
      res = await scan(i * step, { background, ball: [220 + 23 * i, 230 + i * 6, r] })
    const events = saved()
    assert.equal(events.length, 1)
    assert.equal(events[0].kind, 'flight')
    assert.deepEqual(events[0].signals, ['openField'])
    assert.equal(countsFor(events).pitch, 0)
    assert.equal(res.view, 'field')
    assert.deepEqual(res.people, [])
    assert.deepEqual(res.ball, events[0].ball)
    assert.equal(res.ball.length, 11)
    for (const p of res.ball) {
      const i = p.ms / step
      assert.ok(Math.hypot(p.x - 220 - 23 * i, p.y - 230 - 6 * i) < 2)
    }
  }
})

test('paired net hardware moves rigidly under a pan while a ball passing a bright patch stays visible', async () => {
  for (const rigid of [false, true]) {
    const { scan, saved } = scene()
    await scan(0)
    for (let i = 1; i <= 14; i++) {
      const x = 520 - 14 * i,
        y = 230 - i * 4
      await scan(i * 33, {
        ball: [x, y, 2],
        paint(ctx) {
          ctx.fillStyle = 'white'
          ctx.fillRect(rigid ? x + 14 : 470, rigid ? y : 216, 3, 3)
        }
      })
    }
    const flights = saved().filter((e) => e.kind === 'flight')
    assert.equal(flights.length, rigid ? 0 : 1)
    if (!rigid) assert.ok(flights[0].ball.length >= 10)
  }
})

test('distant white uniform patches keep the same dark shirt throughout a pan', async () => {
  for (const jersey of [false, true]) {
    const { scan, saved } = scene()
    await scan(0)
    for (let i = 1; i <= 13; i++) {
      const x = 430 - 5 * i,
        y = 269 - 7 * i
      await scan(i * 33, {
        ball: [x, y, 3.2],
        paint(ctx) {
          ctx.fillStyle = '#39353c'
          ctx.fillRect(jersey ? x - 3 : 396, jersey ? y - 12 : 213, 7, 9)
        }
      })
    }
    const balls = saved().filter((e) => e.kind === 'flight' || e.kind === 'throw')
    if (jersey) assert.equal(balls.length, 0)
    else assert.ok(balls.some((e) => e.ball.length >= 6))
  }
})

test('a flat bright bag passing over clay is not a throw, while a round ball and grass-level streak survive', async () => {
  for (const [background, radius, expected] of [
    [clay, 11, 0],
    [clay, 3, 1],
    [grass, 11, 1]
  ]) {
    const { scan, saved } = scene()
    await scan(0, { background })
    for (let i = 1; i <= 11; i++) {
      await scan(i * 33, { background, ball: [895 - i * 54, 235 - i, radius, 3] })
    }
    assert.equal(saved().filter((e) => e.kind === 'flight').length, expected)
  }
})

test('a close side view can lose sight of the field and show separate before and after paths', async () => {
  const { scan, saved } = scene()
  await scan(0)
  await scan(33, { background: wall })
  for (let i = 0; i < 6; i++)
    await scan(66 + i * 33, { background: wall, ball: [90 + 72 * i, 250 + 3 * i, 21, 10] })
  let res
  for (let i = 0; i < 5; i++)
    res = await scan(264 + i * 33, { background: wall, ball: [482 - 64 * i, 248 - 29 * i, 20, 10, 0.42] })
  assert.equal(res.view, 'detail')
  const events = saved()
  assert.deepEqual(
    events.map((e) => [e.kind, e.view, e.ball.length]),
    [
      ['flight', 'detail', 6],
      ['flight', 'detail', 5]
    ]
  )
  assert.ok(events.every((e) => e.signals.includes('closeFlight') && e.related == null))
  assert.equal(events[0].ball.at(-1).ms, 231)
  assert.equal(events[1].ball[0].ms, 264)
})

test('rounded frame intervals preserve a fast aligned close-up but not a sudden direction change', async () => {
  const { scan, saved } = scene()
  await scan(0)
  await scan(33, { background: wall })
  const positions = [100, 196, 248, 360, 403, 470]
  const times = [67, 100, 133, 166, 200, 233]
  for (const [i, x] of positions.entries()) {
    await scan(times[i], { background: wall, ball: [x, 240 + i * 4, 20, 10] })
  }
  await scan(267, { background: wall, ball: [470, 308, 20, 10] })
  assert.deepEqual(
    saved().map((e) => e.ball.map((p) => p.ms)),
    [times]
  )
})

test('confirmed and partial tracks end at cuts, capture gaps and excluded frames', async () => {
  for (const change of ['cut', 'gap', 'advert', 'black']) {
    const { scan, saved } = scene()
    await scan(0)
    for (let i = 1; i <= 7; i++) await scan(i * 33, { ball: [220 + 21 * i, 230 + i * 4] })
    const background = change === 'cut' ? clay : grass
    const base = change === 'gap' ? 860 : 264
    const reset = await scan(
      base,
      { background: change === 'black' ? '#000' : background },
      change === 'advert' ? 'advert' : null
    )
    assert.deepEqual(reset.ball, [])
    for (let i = 1; i <= 8; i++) await scan(base + i * 33, { background, ball: [400 + 21 * i, 268 + i * 4] })
    const events = saved()
    assert.equal(events.length, 2, change)
    assert.ok(events[0].ball.every((p) => p.ms < base))
    assert.ok(events[1].ball.every((p) => p.ms > base))
  }
})

test('a dark non-field scene alone or after an ad cannot start close-up analysis', async () => {
  for (const prior of ['none', 'advert', 'expired']) {
    const { scan, saved } = scene()
    if (prior !== 'none') await scan(0)
    if (prior === 'advert') await scan(33, {}, 'advert')
    const start = prior === 'expired' ? 3600 : 66
    if (prior === 'expired') for (let j = 1; j < 18; j++) await scan(j * 200, { background: wall })
    for (let i = 0; i < 9; i++)
      await scan(start + i * 33, { background: wall, ball: [110 + 72 * i, 250 + 3 * i, 21, 10] })
    assert.deepEqual(saved(), [])
  }
})

test('held frames do not insert new positions or join a path through a camera cut', async () => {
  const { scan, saved } = scene()
  await scan(0)
  for (let i = 1; i <= 12; i++) {
    const x = 200 + 25 * i,
      y = 164 + 5 * i
    for (const t of [0, 33]) await scan(i * 66 + t, { ball: [x, y] })
  }
  const [e] = saved()
  assert.equal(e.ball.length, 12)
  assert.deepEqual(
    e.ball.map((p) => p.ms),
    Array.from({ length: 12 }, (_, i) => 66 * (i + 1))
  )
  assert.deepEqual((await scan(858, { background: wall })).ball, [])
})

test('a panning field, chalk line, moving letters and stationary highlights produce no ball', async () => {
  const { scan, saved } = scene()
  for (let i = 0; i < 16; i++)
    await scan(i * 33, {
      paint(ctx) {
        ctx.fillStyle = clay
        ctx.fillRect(0, 198, 960, 98)
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 72, 94, 7)
        for (let j = 0; j < 12; j++) {
          ctx.fillRect(j * 81 + 8 * i, 104 + (j % 5) * 62, 9, 7)
          ctx.fillRect(j * 81 + 8 * i, 112 + (j % 3) * 82, 5, 22)
        }
        ctx.strokeStyle = 'white'
        ctx.lineWidth = 4
        ctx.beginPath()
        ctx.moveTo(180 + 8 * i, 150)
        ctx.lineTo(640 + 8 * i, 432)
        ctx.stroke()
        ctx.font = '22px sans-serif'
        ctx.fillText('REPLAY ' + i, 75 + 10 * i, 496)
      }
    })
  assert.deepEqual(saved(), [])
})

test('a tracking camera can keep the ball near screen center, but a fixed overlay is rejected', async () => {
  for (const moving of [true, false]) {
    const { scan, saved } = scene()
    for (let i = 0; i < 14; i++)
      await scan(i * 33, {
        ball: [460, 204 + (moving ? i : 0), 3],
        paint(ctx) {
          ctx.fillStyle = '#184329'
          for (let k = 0; k < 28; k++) {
            const x = (k * 291 + 16 * i) % 960
            const y = k % 2 === 0 ? 82 + ((k * 7) % 61) : 304 + ((k * 11) % 123)
            ctx.fillRect(x, y, 16 + (k % 14), 22)
          }
        }
      })
    if (!moving) assert.deepEqual(saved(), [])
    else {
      const [e] = saved()
      assert.ok(e?.ball.length >= 7)
      assert.ok(e.ball.every((p) => Math.abs(p.x - 460) < 2 && Math.abs(p.y - 204 - p.ms / 33) < 2))
    }
  }
})

test('a small ball against a plain wall needs recent field context and vertical movement', async () => {
  for (const mode of ['descending', 'scrolling', 'no-field']) {
    const { scan, saved } = scene()
    if (mode !== 'no-field') await scan(0)
    await scan(33, { background: wall })
    for (let i = 0; i < 10; i++)
      await scan(66 + i * 33, {
        background: wall,
        ball: [218 + 12 * i, 148 + (mode === 'scrolling' ? 0 : 9 * i), 3]
      })
    if (mode === 'descending') {
      const [event] = saved()
      assert.deepEqual(event?.signals, ['plainFlight'])
      assert.equal(event.ball.length, 10)
    } else assert.deepEqual(saved(), [])
  }
})

test('a brief occlusion leaves a gap in the coordinates rather than a predicted point', async () => {
  const { scan, saved } = scene()
  await scan(0)
  for (let i = 1; i <= 12; i++)
    await scan(i * 33, { ball: i === 7 ? undefined : [164 + i * 18, 216 + i * 5, 4] })
  const events = saved()
  assert.equal(events.length, 1)
  assert.deepEqual(
    events[0].ball.map((p) => p.ms / 33),
    [1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12]
  )
})

test('short low-rate tracks need clear consecutive frames and enough elapsed time', async () => {
  for (const step of [33, 67]) {
    for (const background of [grass, wall]) {
      const { scan, saved } = scene()
      await scan(0)
      await scan(step, { background })
      const count = background === grass ? 4 : 5
      for (let i = 0; i < count; i++)
        await scan((i + 2) * step, { background, ball: [180 + 24 * i, 122 + 10 * i, 3] })
      if (step === 33) assert.deepEqual(saved(), [])
      else assert.equal(saved()[0].ball.length, count)
    }
  }
})

test('a moving shoulder emblem is excluded even when the detector changes the person box during a zoom', async () => {
  const { game, scan, saved } = scene()
  await scan(0)
  const history = []
  game.bodyHistory.set(4, history)
  for (let i = 1; i <= 10; i++) {
    const x = 460 + 16 * i,
      y = 250 - 10 * i
    const joints = new Array(24).fill(-1)
    joints[0] = x - 16
    joints[1] = y - 20
    history.push({ ms: i * 33, x: 420, y: 304, w: 80 + i * 18, h: 230 + i * 16, joints })
    await scan(i * 33, { ball: [x, y, 4] })
  }
  assert.deepEqual(saved(), [])
})

test('two long exposures require matching blur, release motion and a path away from the pitcher', async () => {
  for (const mode of ['match', 'no-arm', 'crosswise', 'incoming']) {
    const { game, scan, saved } = scene()
    await scan(0)
    const player = { id: 1, x: 90, y: 136, w: 138, h: 252 }
    game.roles = { view: 'mound', pitcher: player, people: [player] }
    game.histories.set(1, [{ ms: 0, stride: 0.53, reach: mode === 'no-arm' ? 0 : 0.63 }])
    const samples = [
      [327, 161, 54, 6, 0.1],
      [527, 181, 54, 6, mode === 'crosswise' ? -0.56 : 0.1]
    ]
    if (mode === 'incoming') samples.reverse()
    await scan(33, { ball: samples[0] })
    assert.deepEqual(saved(), [])
    await scan(66, { ball: samples[1] })
    const events = saved()
    if (mode === 'match') {
      assert.deepEqual(
        events.map((e) => e.kind),
        ['flight']
      )
      assert.deepEqual(events[0].signals, ['pitchStreak'])
      assert.deepEqual(
        events[0].ball.map((p) => p.ms),
        [33, 66]
      )
    } else assert.deepEqual(events, [], mode)
  }
})

test('a confirmed mound delivery and its two streaks share one ID in either arrival order', () => {
  for (const poseFirst of [true, false]) {
    const game = new PlayDetector()
    game.roles = { view: 'mound', people: [] }
    const path = {
      signal: 'pitchStreak',
      points: [
        { ms: 1000, x: 530, y: 180 },
        { ms: 1033, x: 310, y: 224 }
      ]
    }
    const updates = new Map()
    for (const pose of [poseFirst, !poseFirst]) {
      game.changed = []
      game.ms = pose ? (poseFirst ? 950 : 1140) : 1033
      if (pose) game.pitch([], ['arms', 'followThrough'])
      else game.observeCamera(path)
      for (const e of game.changed) updates.set(e.id, structuredClone(e))
    }
    const events = [...updates.values()]
    assert.equal(events.length, 1)
    assert.equal(events[0].kind, 'pitch')
    assert.deepEqual(events[0].ball, path.points)
    assert.ok(events[0].signals.includes('pitchStreak'))
    assert.ok(validateVision({ ...emptyVision(), events }))
  }
})

test('a field track is upgraded once when release evidence arrives, never by passing a glove', () => {
  for (const hand of [
    [304, 180],
    [380, 204],
    [-1, -1]
  ]) {
    const detector = new PlayDetector()
    detector.roles = { view: 'field', people: [] }
    const joints = new Array(24).fill(-1)
    joints.splice(8, 2, ...hand)
    detector.bodyHistory.set(1, [{ ms: 0, h: 136, u: 300, x: 300, v: 206, y: 206, joints }])
    const points = Array.from({ length: 9 }, (_, i) => ({
      ms: i * 33,
      x: 300 + i * 19,
      u: 300 + i * 19,
      y: 180 + i * 6,
      v: 180 + i * 6,
      clear: true
    }))
    const updates = []
    for (let n = 5; n <= 9; n++) {
      detector.changed = []
      detector.ms = points[n - 1].ms
      const path = { signal: 'openField', points: points.slice(0, n), distance: (n - 1) * 20 }
      detector.observeCamera(path, n > 5 ? [path] : [])
      assert.equal(detector.changed.length, 1)
      updates.push(structuredClone(detector.changed[0]))
    }
    assert.equal(updates[0].kind, 'flight')
    assert.equal(new Set(updates.map((e) => e.id)).size, 1)
    const event = updates.at(-1)
    assert.equal(event.kind, hand[0] === 304 ? 'throw' : 'flight')
    assert.equal(event.ball.length, 9)
    assert.ok(validateVision({ ...emptyVision(), events: [event] }))
  }
})

test('a long high-frame-rate track stays reviewable and preserves the last observed point', async () => {
  const { scan, saved } = scene()
  await scan(0)
  for (let i = 1; i <= 50; i++) await scan(i * 17, { ball: [110 + 14 * i, 196 + 2 * i] })
  const events = saved()
  assert.equal(events.length, 1)
  assert.equal(events[0].ball.length, 50)
  assert.equal(new Set(events.flatMap((e) => e.ball.map((p) => p.ms))).size, 50)
  assert.equal(events.at(-1).ball.at(-1).ms, 850)
})

test('a missing pitcher history across a cut cannot crash repeat detection on the next delivery', () => {
  const game = new PlayDetector()
  const events = []
  for (const ms of [1000, 5500, 10000]) {
    game.ms = ms
    game.changed = []
    const pose = [300, 200, 100, 0].map((dt) => ({ ms: ms - dt, x: 340, y: 276 }))
    game.pitch(ms === 5500 ? pose : [], ['plate', 'towardPlate'], { points: [{ ms, x: 440, y: 215 }] })
    events.push(...game.changed)
    game.breakShot()
  }
  assert.deepEqual(
    events.map((e) => e.kind),
    ['pitch', 'pitch', 'pitch']
  )
  assert.ok(validateVision({ ...emptyVision(), events }))
})
