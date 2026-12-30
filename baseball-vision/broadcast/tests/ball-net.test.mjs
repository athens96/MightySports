import test from 'node:test'
import assert from 'node:assert/strict'
import { ballDetector, BallTracks, ballRows, isFlight, peaks, planes } from '../engine/ball-net.mjs'
import { cameraCarried, fromHand, heldBall, PlayDetector, roleTrack } from '../engine/plays.mjs'
import { emptyVision, validateVision } from '../public/observations.mjs'
import { finishPose } from '../engine/finish.mjs'
import { ballLimit } from '../public/flight-limit.mjs'

const spot = (x, y, score = 0.9) => ({ x, y, score })

test('a heatmap peak becomes a position between pixels', () => {
  const heat = new Float32Array(480 * (ballRows / 2))
  const at = (x, y) => y * 480 + x
  heat[at(100, 50)] = 0.8
  heat[at(101, 50)] = 0.8
  heat[at(300, 90)] = 0.2
  const found = peaks(heat)
  assert.equal(found.length, 1)
  assert.ok(Math.abs(found[0].x - 201.5) < 0.6 && Math.abs(found[0].y - 100.5) < 0.6)
})
test('the network sees three pictures and answers for the middle one', async () => {
  const seen = []
  const look = ballDetector(async (a, b, c) => {
    seen.push([a[0], b[0], c[0]].map((v) => Math.round(v * 255)))
    return new Float32Array(480 * (ballRows / 2))
  })
  const picture = (v) => new Uint8ClampedArray(960 * 540 * 4).fill(v)
  assert.equal(await look(picture(10), 0), null)
  assert.equal(await look(picture(20), 33), null)
  assert.equal((await look(picture(30), 67)).ms, 33)
  assert.equal((await look(picture(40), 100)).ms, 67)
  assert.deepEqual(seen, [
    [10, 20, 30],
    [20, 30, 40]
  ])
  look.reset()
  assert.equal(await look(picture(50), 133), null)
  assert.equal(planes(picture(255))[0], 1)
})
test('moving marks form a flight while signs in a panning picture do not', () => {
  const tracks = new BallTracks()
  let live
  for (let i = 0; i < 8; i++) {
    const shift = { x: -12 * i, y: 0 }
    live = tracks.update(i * 33, [spot(200 + 22 * i, 250 + 2 * i), spot(700 - 12 * i, 100)], shift).live
  }
  assert.equal(live.length, 1)
  assert.equal(live[0].points.length, 8)
  assert.equal(live[0].points[0].x, 200)
  const { ended } = tracks.update(400, [])
  assert.equal(ended.length, 1)
})
test('one missed picture does not split a flight, a jump does', () => {
  const tracks = new BallTracks()
  for (const i of [0, 1, 2, 4, 5]) tracks.update(i * 33, [spot(100 + 30 * i, 200)])
  assert.equal(tracks.open[0].points.length, 5)
  tracks.update(198, [spot(700, 400)])
  assert.equal(tracks.open.length, 2)
  assert.equal(isFlight([spot(1, 1)]), false)
})
test('a ball inside the throwing hand is not in flight', () => {
  const joints = (x, y) => [...Array(8).fill(-1), x, y, -1, -1]
  const history = Array.from({ length: 6 }, (_, i) => ({ ms: i * 33, h: 300, joints: joints(300 - 12 * i, 200) }))
  const ball = (gap) => history.map((h) => ({ ms: h.ms, x: h.joints[8] + gap, y: 205 }))
  assert.equal(heldBall(ball(10), new Map([[1, history]])), true)
  assert.equal(heldBall(ball(150), new Map([[1, history]])), false)
})
test('a learned path without a throwing motion must begin at the raised hand', () => {
  const pitcher = [{ ms: 1000, x: 390, y: 300, h: 180 }]
  assert.equal(fromHand(pitcher, { ms: 1010, x: 446, y: 196 }), true)
  assert.equal(fromHand(pitcher, { ms: 1010, x: 799, y: 81 }), false)
  assert.equal(fromHand(pitcher, { ms: 1010, x: 440, y: 294 }), false)
  assert.equal(fromHand(pitcher, { ms: 2000, x: 446, y: 196 }), false)
  assert.equal(fromHand([], { ms: 1010, x: 446, y: 196 }), false)
})
test('a ball moved only by a turning camera is not a pitch', () => {
  // Measured in a post-game interview: a toss far behind the player.
  const toss = [[362, 188, -357], [373, 182, -346], [384, 178, -335], [396, 174, -323], [410, 170, -308], [425, 167, -293]]
    .map(([x, y, pan], i) => ({ ms: 68200 + 33 * i, x, y, pan: [pan, -42] }))
  assert.equal(cameraCarried(toss), true)
  // The first points of real pitches can rise a little; a still camera keeps them.
  assert.equal(cameraCarried(toss.map(({ pan, ...p }) => p)), false)
  // A pitch seen while the camera drifts still travels by itself.
  assert.equal(cameraCarried([{ ms: 0, x: 500, y: 200, pan: [0, 0] }, { ms: 100, x: 315, y: 253, pan: [33, 1] }]), false)
  const pitcher = [{ ms: 68200, x: 150, y: 327, h: 290 }]
  const thrown = (signals) => {
    const d = new PlayDetector()
    d.roles = { ...d.roles, view: 'plate' }
    Object.assign(d, { ms: 68400, changed: [], practiceUntil: 0, shotStart: 0, bodyHistory: [] })
    d.pitch(pitcher, signals, { points: toss })
    return d.changed.map((e) => e.kind)
  }
  assert.deepEqual(thrown(['plate', 'towardPlate']), ['flight'])
  assert.deepEqual(thrown(['arms', 'plate', 'towardPlate']), ['pitch'])
})
const pitchEvent = (over = {}) => ({
  id: 900, kind: 'pitch', ms: 900, startMs: 900, endMs: 900, confirmed: 900,
  view: 'plate', signals: ['arms'], ball: [], player: [], ...over
})
const path = (n, from = 1000) =>
  Array.from({ length: n }, (_, i) => ({ ms: from + 33 * i, x: 446 + 2 * i, y: 196 + 4 * i }))
test('a learned path longer than a report can hold is never a pitch', () => {
  const d = new PlayDetector()
  const pitch = pitchEvent()
  Object.assign(d, { ms: 3000, changed: [], shotPitch: pitch })
  assert.equal(d.learnedPitch(path(ballLimit + 1)), undefined)
  d.extendPitch(pitch, path(ballLimit + 1))
  assert.equal(pitch.ball.length, 0)
  d.extendPitch(pitch, path(ballLimit))
  assert.equal(pitch.ball.length, ballLimit)
  assert.ok(validateVision({ ...emptyVision(), events: [pitch] }))
})
test('in a tight picture a learned path completes a pitch but cannot create one', () => {
  const d = new PlayDetector()
  d.roles = { ...d.roles, view: 'mound', pitcher: { id: 1, x: 400, y: 120, w: 90, h: 260 } }
  Object.assign(d, { ms: 1200, changed: [], shotPitch: null, shotStart: 0 })
  assert.equal(d.learnedPitch(path(6)), undefined)
  assert.equal(d.changed.length, 0)
  const pitch = pitchEvent({ view: 'mound' })
  d.shotPitch = pitch
  assert.equal(d.learnedPitch(path(6)), pitch)
})
test('a short path from the raised hand completes a pitch that has no ball yet', () => {
  const d = new PlayDetector()
  d.roles = { ...d.roles, view: 'plate' }
  d.histories.set(1, [{ ms: 1000, x: 390, y: 300, h: 180 }])
  const pitch = pitchEvent()
  Object.assign(d, {
    ms: 1200, changed: [], shotPitch: pitch, shotStart: 0,
    pitcherAnchor: { id: 1, x: 390, y: 300, ms: 1000 },
    plateAnchor: { x: 600, y: 280, ms: 1000 }
  })
  assert.equal(d.learnedPitch(path(7)), pitch)
  pitch.ball = path(4)
  assert.equal(d.learnedPitch(path(7)), undefined)
})
test('a trailing leg in the air after a cut is a recovery, a planted wide stance is not', () => {
  const zone = { x: 537, y: 226, w: 38, h: 51 }
  const poses = (lift) =>
    [0, 100, 200, 300, 400, 500, 600, 700].flatMap((ms, i) => [
      {
        ms, id: 7, role: 'pitcher', x: 442 - 10 * i, y: 290 - 2 * i, w: i ? 70 : 141, h: 159 + 4 * i,
        lean: i > 2 ? 0.04 : 0.19, reach: 0.13, stride: i ? 0.1 : 0.43, lift: i ? 0.04 : lift, head: 229 - 4 * i
      },
      { ms, id: 8, role: 'batter', x: 608, y: 232, w: 59, h: 132 },
      { ms, id: 9, role: 'catcher', x: 551, y: 249, w: 100, h: 90 }
    ])
  assert.equal(finishPose(poses(0.44), zone, 0, 700)?.signal, 'legRecovery')
  assert.equal(finishPose(poses(0.1), zone, 0, 700), undefined)
})
test('with a drawn strike zone a delivery waits for the zone path, then counts by itself', () => {
  const pitches = (signals, zone) => {
    const d = new PlayDetector()
    d.roles = { ...d.roles, view: 'plate' }
    Object.defineProperty(d.outline, 'ready', { value: true })
    Object.assign(d, { ms: 1200, changed: [], shotStart: 0 })
    const pose = { x: 440, y: 300, h: 200, w: 90, reach: 0.6, stride: 0.4, lift: 0.3, lean: 0.1 }
    const track = [0, 100, 200].map((i) => ({ ...pose, ms: 1000 + i }))
    d.pitch(track, signals, signals.includes('plateFlight') ? { points: path(8) } : undefined)
    assert.equal(d.changed.length, 0)
    if (zone) d.pitch(track, ['plate', 'plateFlight', 'zoneArc'], { points: path(9, 1300) })
    d.ms = 1900
    d.settlePitch(d.ms, false)
    assert.equal(d.changed.length, zone ? 1 : 0)
    d.ms = 2500
    d.settlePitch(d.ms, false)
    return d.changed.map((e) => [e.kind, e.ms])
  }
  const full = ['legLift', 'arms', 'followThrough']
  assert.deepEqual(pitches(full), [['pitch', 1200]])
  assert.deepEqual(pitches(['plate', 'plateFlight', 'learnedBall']), [['pitch', 1000]])
  assert.deepEqual(pitches(full, true), [['pitch', 1300]])
  assert.deepEqual(pitches(['arms', 'stride', 'followThrough']), [])
  assert.deepEqual(pitches(['plate', 'plateFlight', 'platePixels']), [])
})
test('one pose with mixed-up roles does not erase the wind-up', () => {
  const pose = (ms, role = 'pitcher') => ({ ms, role })
  const windUp = [0, 100, 200, 300].map((ms) => pose(ms))
  const mixed = [pose(400, 'player')]
  assert.deepEqual(roleTrack(windUp, undefined, mixed[0]), [])
  assert.deepEqual(roleTrack(mixed, windUp, pose(500)), windUp)
  assert.deepEqual(roleTrack(mixed, windUp, pose(700)), [])
})
test('a ball that flies too long for a pitch is a slow-motion replay', () => {
  const grow = (signals, n) => {
    const d = new PlayDetector()
    const pitch = pitchEvent({ signals })
    Object.assign(d, { ms: 2200, changed: [], shotPitch: pitch })
    d.extendPitch(pitch, path(n))
    assert.ok(validateVision({ ...emptyVision(), events: [pitch] }))
    return pitch.kind
  }
  assert.equal(grow(['plate', 'towardPlate'], 20), 'pitch')
  assert.equal(grow(['plate', 'towardPlate'], 27), 'repeat')
  assert.equal(grow(['arms', 'followThrough'], 27), 'pitch')
})
