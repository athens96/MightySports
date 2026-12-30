import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { broadcastArea, sourceRect } from '../public/vision.mjs'
import { Flights, attachedTexture } from '../engine/flights.mjs'
import { PlayDetector } from '../engine/plays.mjs'
import { ScreenClock, watchScreenTrack } from '../public/live.mjs'
import { countsFor, emptyVision, validateVision } from '../public/observations.mjs'

test('incompatible frame readers can use preview, but a denied track stops without trying another input', async () => {
  const calls = []
  const start = (Processor) =>
    watchScreenTrack(
      {},
      () => calls.push('frame'),
      () => calls.push('preview'),
      (e) => calls.push(e.name),
      Processor
    )
  assert.equal(start(null), null)
  assert.equal(
    start(
      class {
        constructor() {
          throw new TypeError('unsupported')
        }
      }
    ),
    null
  )
  assert.throws(
    () =>
      start(
        class {
          constructor() {
            throw new DOMException('denied', 'NotAllowedError')
          }
        }
      ),
    { name: 'NotAllowedError' }
  )
  assert.deepEqual(calls, [])
  const denied = start(
    class {
      readable = new ReadableStream({
        start(controller) {
          controller.error(new DOMException('denied', 'SecurityError'))
        }
      })
    }
  )
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(calls, ['SecurityError'])
  denied()
  const closed = start(
    class {
      readable = new ReadableStream({
        start(controller) {
          controller.close()
        }
      })
    }
  )
  await new Promise((resolve) => setImmediate(resolve))
  closed()
  assert.deepEqual(calls, ['SecurityError', 'preview'])
})

test('stopping a screen reader cancels a pending read once and never starts a second input', async () => {
  let cancelled = 0
  const fail = () => assert.fail('no frames may be delivered after stop')
  const stop = watchScreenTrack(
    {},
    fail,
    fail,
    fail,
    class {
      readable = new ReadableStream({
        cancel() {
          cancelled++
        }
      })
    }
  )
  stop()
  stop()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(cancelled, 1)
})

test('late callbacks keep distinct source frames and count missed presentations without treating holds as drops', () => {
  const clock = new ScreenClock()
  assert.equal(clock.read(71, 0), 0)
  assert.equal(clock.read(71, 1, 29), null)
  assert.equal(clock.read(71.033, 60, 30), 33)
  assert.equal(clock.read(71.067, 67, 31), 67)
  assert.equal(clock.read(71.1, 102, 32), 100)
  assert.equal(clock.skipped, 0)
  assert.equal(clock.read(71.2, 204, 35), 200)
  assert.equal(clock.skipped, 2)
  assert.equal(clock.read(0, 1400, 1), 1400)
  assert.equal(clock.read(0.033, 1438, 2), 1433)
  assert.equal(clock.read(undefined, 1475), 1475)
  assert.equal(clock.skipped, 2)
})

test('a player inside a dark tab maps onto the original pixel grid, including uneven margins', () => {
  const ctx = createCanvas(240, 135).getContext('2d')
  const video = { videoWidth: 1920, videoHeight: 1080 }
  function rect() {
    return broadcastArea(ctx.getImageData(0, 0, 240, 135), video.videoWidth / video.videoHeight)
  }
  ctx.fillStyle = '#101010'
  ctx.fillRect(0, 0, 240, 135)
  assert.equal(rect(), null)
  ctx.fillStyle = '#4d8732'
  ctx.fillRect(25, 15, 160, 90)
  ctx.fillStyle = 'white'
  ctx.fillRect(4, 3, 20, 3)
  assert.deepEqual(sourceRect(video, rect()), [200, 120, 1280, 720])
  // A runner passes in front of dark bleachers. The player window still
  // starts at row 15 even when just 40 of its 160 columns are lit.
  ctx.fillStyle = '#18191c'
  ctx.fillRect(25, 25, 120, 9)
  ctx.fillRect(65, 99, 120, 6)
  assert.deepEqual(sourceRect(video, rect()), [200, 120, 1280, 720])
  ctx.fillStyle = 'white'
  // A bright sidebar makes automatic cropping unreliable. Leave the whole
  // tab available for a manual selection instead of guessing a boundary.
  ctx.fillRect(195, 12, 41, 116)
  assert.equal(rect(), null)
  ctx.fillRect(0, 0, 240, 135)
  assert.equal(rect(), null)
  assert.deepEqual(sourceRect(video, null), [0, 0, 1920, 1080])
  assert.deepEqual(
    sourceRect({ videoWidth: 1537, videoHeight: 962 }, [0.333, 0.4, 0.667, 0.6]),
    [512, 385, 1025, 577]
  )
})

function sample(ms, i, cut = false) {
  const spot = { x: 255 + 12 * i, y: 236 + 4 * i, quality: 0.95, clear: true, w: 6, h: 6, area: 28 }
  return { ms, cut, shift: { x: 0, y: 0 }, delta: i == null ? 0 : 4, candidates: i == null ? [] : [spot] }
}

test('a wide row of moving highlights on an outfield sign cannot become a level ball track', () => {
  function ball(letters, fall) {
    const tracker = new Flights()
    let path
    for (let i = 0; i < 6; i++) {
      const frame = sample(i * 33, i)
      const p = frame.candidates[0]
      p.y = 236 + fall * i
      for (let k = 0; k < letters; k++)
        frame.candidates.push({ ...p, x: 48 + 97 * k + 9 * i, y: 236 + (k % 3), quality: 0.75 })
      path = tracker.update(frame, []).paths.find((path) => path.points[0].x === 255)
    }
    return path
  }
  assert.equal(ball(9, 0), undefined)
  assert.equal(ball(0, 0).points.length, 6)
  assert.equal(ball(9, 7).points.length, 6)
})

test('local texture distinguishes a glint attached to an occluded mask from an independent ball', () => {
  function measure(moving, pan = 0) {
    const flights = new Flights()
    const gray = new Uint8Array(960 * 540)
    let path
    for (let i = 0; i < 6; i++) {
      const frame = sample(i * 33, i)
      const dot = frame.candidates[0]
      frame.shift.x = pan * i
      dot.x += frame.shift.x
      gray.fill(45)
      const x = moving ? dot.x : 255 + frame.shift.x,
        y = moving ? dot.y : 236
      for (let j = -14; j <= 14; j++)
        for (let k = -14; k <= 14; k++)
          gray[(y + j) * 960 + x + k] = (((k + 16) * 13 + (j + 16) * 7) % 155) + 60
      gray[dot.x + dot.y * 960] = 254
      path = flights.update(frame, [], gray).best
    }
    assert.equal(path.points.length, 6)
    return attachedTexture(path, gray)
  }
  assert.equal(measure(true), true)
  assert.equal(measure(false), false)
  assert.equal(measure(false, 2), false)
  assert.equal(measure(true, -2), true)
})

test('a short pitch at 15 fps survives duplicate frames without invented locations or bridging a cut', () => {
  const tracker = new Flights()
  const step = (ms, i, cut) => tracker.update(sample(ms, i, cut), []).best
  for (let i = 0; i < 3; i++) {
    assert.equal(step(66 * i, i), undefined)
    assert.equal(step(66 * i + 33, null), undefined)
  }
  const pitch = step(198, 3)
  assert.deepEqual(
    pitch.points.map((p) => p.ms),
    [0, 66, 132, 198]
  )
  assert.equal(step(231, null, true), undefined)
  assert.equal(step(264, 4), undefined)
  assert.equal(step(420, null), undefined)
  assert.equal(step(462, 5), undefined)
  assert.equal(tracker.tracks.length, 0)
})

function examplePath() {
  const tracker = new Flights()
  let result
  for (let i = 0; i < 6; i++) result = tracker.update(sample(1000 + i * 33, i), [])
  return result.best
}
test('irregular capture timestamps keep a smooth geometric path and reject reversals', () => {
  const times = [0, 54, 69, 106, 144, 153, 212]
  const follow = (ids) => {
    const tracker = new Flights()
    return ids.map((j, i) => tracker.update(sample(times[i], j), []).best).at(-1)
  }
  const path = follow([0, 1, 2, 3, 4, 5, 6])
  assert.deepEqual(
    path.points.map((p) => p.ms),
    times
  )
  assert.equal(follow([0, 1, 0, 1, 0, 1, 0]), undefined)
})

test('two low-rate observations can corroborate a delivery, but cannot create a pitch or bridge an ad', () => {
  const game = fixture()
  game.roles.view = 'plate'
  game.pitcherAnchor = { x: 318, y: 372, ms: 1100, id: 1 }
  game.plateAnchor = { x: 492, y: 281, ms: 1100 }
  game.layouts = ['plate', 'plate', 'plate']
  game.ms = 1000
  for (const [x, y] of [
    [412, 231],
    [433, 245]
  ]) {
    const image = sample(game.ms, 1)
    Object.assign(image.candidates[0], { x, y, lift: 90, spread: 14 })
    game.flights.update(image, [])
    game.ms += 100
  }
  game.ms = 1100
  game.shortDelivery()
  assert.equal(game.changed.length, 0)
  game.pitch([], ['arms', 'followThrough'])
  assert.equal(game.shotPitch.ball.length, 0)
  game.shortDelivery()
  assert.deepEqual(game.shotPitch.ball, [
    { ms: 1000, x: 412, y: 231 },
    { ms: 1100, x: 433, y: 245 }
  ])
  assert.ok(game.shotPitch.signals.includes('shortDelivery'))
  assert.equal(game.seq, 1)
  game.block(1200, 'advert')
  assert.equal(game.shortDelivery(), undefined)
  assert.equal(game.shotPitch, null)
})

test('diagnostic metadata is optional for existing reports and bounded by the frame counts', () => {
  const data = emptyVision()
  assert.ok(validateVision(data))
  data.screen = { width: 1280, height: 720, fps: 30, mode: 'auto' }
  assert.ok(validateVision(data))
  data.stats.plateFrames = 1
  assert.equal(validateVision(data), false)
  data.stats.plateFrames = 0
  data.screen.width = -1
  assert.equal(validateVision(data), false)
})
function fixture() {
  const detector = new PlayDetector()
  detector.changed = []
  detector.ms = 1165
  detector.roles = { view: 'field', people: [{ x: 201, y: 206, w: 37, h: 94 }] }
  return detector
}

test('an unclassified flight is reviewable without adding a pitch, and cannot double-count a later pitch', () => {
  const path = examplePath()
  const detector = fixture()
  detector.observeFlight([path])
  assert.equal(detector.changed.length, 0)
  detector.ms += 101
  detector.observeFlight([])
  assert.equal(detector.changed[0].kind, 'flight')
  assert.equal(countsFor(detector.changed).pitch, 0)
  assert.equal(countsFor(detector.changed).ball, 1)
  assert.ok(validateVision({ ...emptyVision(), events: detector.changed }))
  const another = fixture()
  another.observeFlight([path])
  another.pitch([], ['plate', 'towardPlate'], path)
  another.ms += 101
  another.observeFlight([])
  assert.deepEqual(
    another.changed.map((e) => e.kind),
    ['pitch']
  )
})

test('a pending flight ends at an ad and unsupported bright marks are discarded', () => {
  const detector = fixture(),
    path = examplePath()
  detector.observeFlight([path])
  detector.block(1198, 'advert')
  detector.ms = 1350
  detector.observeFlight([])
  assert.deepEqual(detector.changed, [])
  for (const bad of [{ quality: 0.2 }, { clear: false }, { inside: true }, { area: 345 }]) {
    const testDetector = fixture()
    testDetector.observeFlight([{ ...path, points: path.points.map((p) => ({ ...p, ...bad })) }])
    testDetector.ms += 101
    testDetector.observeFlight([])
    assert.deepEqual(testDetector.changed, [])
  }
})
