import test from 'node:test'
import assert from 'node:assert/strict'
import { fill, markOfficials, people, playerDetector, side } from '../engine/players.mjs'
import { PlayDetector, awayFromMound, motionOnly, notDelivered, pitchMotion, practiceThrow, zoomingFigure } from '../engine/plays.mjs'
import { atGroundLevel, layout } from '../engine/actors.mjs'
import { considered, emptyVision, validateVision } from '../public/observations.mjs'

// Model output for one upright body, in 640-pixel input coordinates.
function body(x, y, h, score, legs = 0.9) {
  const at = [0.08, 0.06, 0.06, 0.07, 0.07, 0.2, 0.2, 0.35, 0.35, 0.48, 0.48, 0.52, 0.52, 0.75, 0.75, 0.96, 0.96]
  return {
    det: [x - h * 0.2, y, x + h * 0.2, y + h, score],
    points: at.flatMap((v, i) => [x + (i % 2 ? -1 : 1) * h * 0.08, y + v * h, i > 12 ? legs : 0.9])
  }
}
const output = (...list) => [
  Float32Array.from(list.flatMap((b) => b.det)),
  Float32Array.from(list.flatMap((b) => b.points))
]

test('model boxes return to frame coordinates, also from an enlarged crop', () => {
  const [p] = people(...output(body(320, 100, 200, 0.9)))
  assert.deepEqual([p.x, p.y, p.w, p.h], [420, 150, 120, 300])
  assert.equal(p.joints.length, 17)
  const [q] = people(...output(body(320, 100, 200, 0.9)), { scale: 0.5, left: 100, top: 200 })
  assert.deepEqual([q.x, q.y, q.w, q.h], [310, 275, 60, 150])
})
test('duplicates and spectators without visible legs are dropped', () => {
  const found = people(
    ...output(body(320, 100, 200, 0.9), body(323, 102, 200, 0.6), body(100, 80, 60, 0.45, 0.1), body(500, 100, 200, 0.85, 0.1))
  )
  assert.deepEqual(
    found.map((p) => p.score),
    [0.9, 0.85]
  )
})
test('the picture is resized as BGR with grey padding below', async () => {
  const pixels = new Uint8ClampedArray(960 * 540 * 4)
  for (let i = 0; i < pixels.length; i += 4) pixels.set([10, 20, 30, 255], i)
  let seen
  const detect = playerDetector(async (input) => {
    seen = [0, 1, 2].map((c) => [input[c * side * side], input[c * side * side + side * 500]])
    return { dets: new Float32Array(), keypoints: new Float32Array() }
  })
  assert.deepEqual(await detect(pixels), [])
  assert.deepEqual(
    seen.map(([v, grey]) => [Math.round(v), grey]),
    [
      [30, 114],
      [20, 114],
      [10, 114]
    ]
  )
  const input = new Float32Array(3 * side * side)
  fill(input, pixels, { scale: 0.4, left: 576, top: 324 })
  assert.ok(input.every(Number.isFinite))
})
test('a standing person in dark trousers is an umpire and never the pitcher', () => {
  const list = people(...output(body(250, 140, 180, 0.95), body(110, 100, 170, 0.9)))
  const pixels = new Uint8ClampedArray(960 * 540 * 4).fill(200)
  const [umpire, pitcher] = list
  for (let y = umpire.y; y < umpire.y + umpire.h; y++)
    for (let x = umpire.x; x < umpire.x + umpire.w; x++) pixels.fill(35, (y * 960 + x) * 4, (y * 960 + x) * 4 + 3)
  markOfficials(list, pixels)
  assert.equal(umpire.official, true)
  assert.equal(pitcher.official, false)
  const view = layout(list, { field: true, grass: 0.2, clay: 0.1, dx: 0, dy: 0 })
  assert.equal(view.people.length, 2)
  assert.notEqual(umpire.role, 'pitcher')
  assert.notEqual(umpire.role, 'mound')
})
test('a logo zooming through the picture is not a pitching motion', () => {
  const track = (heights) => heights.map((h, i) => ({ ms: i * 100, h }))
  assert.equal(zoomingFigure(track([493, 455, 308, 331, 386])), true)
  assert.equal(zoomingFigure(track([380, 372, 350, 312, 281, 300])), false)
})
test('dark guards on a crouching catcher do not make an umpire', () => {
  const [catcher, pitcher] = people(...output(body(250, 140, 180, 0.95), body(110, 100, 170, 0.9)))
  catcher.joints[13].y = catcher.joints[14].y = catcher.joints[11].y + 5
  markOfficials([catcher, pitcher], new Uint8ClampedArray(960 * 540 * 4).fill(200))
  assert.equal(catcher.official, false)
})
const figure = (x, foot, h, w = h * 0.4) => ({ x: x - w / 2, y: foot - h, w, h, joints: [] })
const grounds = { field: true, grass: 0.4, clay: 0.15, dx: 0, dy: 0 }
test('a camera high in the stand still shows pitcher, batter and catcher', () => {
  const view = (dy, catcher = 97) => {
    const [p, b, c] = [figure(325, 368 + dy, 183), figure(504, 240 + dy, 138), figure(589, 224 + dy, catcher, 76)]
    const found = layout([p, b, c], grounds)
    return [found.view, found.pitcher === p, found.batter === b, found.catcher === c]
  }
  assert.deepEqual(view(0), ['plate', true, true, true])
  // Three upright fielders at the same places are not a battery.
  assert.notEqual(view(0, 136)[0], 'plate')
})
test('a runner cut off by the lower edge does not replace the pitcher', () => {
  const pitcher = figure(336, 434, 149),
    batter = figure(539, 333, 142),
    runner = figure(685, 540, 130)
  const found = layout([pitcher, batter, runner], grounds)
  assert.notEqual(found.pitcher, runner)
  assert.notEqual(found.batter, pitcher)
})
test('someone much smaller than the two people behind is not the pitcher', () => {
  const list = [figure(788, 536, 222), figure(596, 413, 340), figure(470, 401, 326)]
  assert.notEqual(layout(list, { ...grounds, grass: 0.2 }).view, 'plate')
})
test('a path without a throwing motion has to begin at the mound', () => {
  const track = [{ ms: 0, x: 300, y: 330, h: 200 }]
  const path = (x, n = 10) => Array.from({ length: n }, (_, i) => ({ ms: i * 33, x: x + i * 20, y: 240 }))
  assert.equal(awayFromMound(track, path(400)), false)
  assert.equal(awayFromMound(track, path(260)), false)
  assert.equal(awayFromMound(track, path(130)), true)
  assert.equal(awayFromMound(track, path(500)), true)
  assert.equal(awayFromMound(track, path(470)), false)
  assert.equal(awayFromMound(track, path(470, 5)), true)
  assert.equal(awayFromMound(track, path(470, 5), true), false)
  assert.equal(awayFromMound([], path(500)), false)
  const straight = Array.from({ length: 10 }, (_, i) => ({ ms: i * 33, x: 400 - i, y: 240 }))
  assert.equal(awayFromMound(track, straight), false)
})
// Positions measured in a broadcast filmed from field level behind second base.
const crowd = [figure(244, 384, 131), figure(31, 386, 126), figure(367, 388, 125), figure(95, 383, 116), figure(174, 377, 114)]
const low = { ...grounds, grass: 0.12, clay: 0.09 }
test('spectators behind a field-level view do not hide the pitcher and batter', () => {
  const pitcher = figure(449, 418, 239),
    batter = figure(542, 398, 221),
    catcher = figure(659, 397, 145, 90)
  const found = layout([pitcher, batter, catcher, ...crowd], low)
  assert.deepEqual([found.view, found.pitcher === pitcher, found.batter === batter], ['plate', true, true])
  assert.equal(found.catcher, catcher)
  assert.equal(found.ground, true)
  assert.equal(layout([pitcher, batter, catcher], low).ground, undefined)
})
// Positions measured just behind the mound of a sunlit park.
const sunny = { ...grounds, grass: 0.07, clay: 0.04, sunlit: true }
test('a camera just behind the mound shows a large, low pitcher', () => {
  const pitcher = figure(210, 523, 299),
    batter = figure(570, 486, 181),
    catcher = figure(492, 478, 112, 80),
    fan = figure(18, 396, 105)
  const found = layout([pitcher, batter, catcher, fan], sunny)
  assert.deepEqual([found.ground, found.pitcher === pitcher, found.batter === batter], [true, true, true])
  assert.equal(found.catcher, catcher)
  assert.notEqual(layout([pitcher, batter, catcher, fan], { ...sunny, sunlit: false }).ground, true)
  const still = { ...pitcher, official: true }
  assert.equal(layout([still, batter, catcher, fan], sunny).pitcher, still)
  assert.equal(still.official, false)
  // The next hitter waiting on the same level may be the taller one.
  const next = figure(938, 485, 190)
  assert.equal(layout([pitcher, next, batter, catcher, fan], sunny).batter, batter)
  // A step far too deep for that lens belongs to another camera.
  assert.notEqual(layout([pitcher, figure(570, 465, 181), figure(492, 460, 112, 80), fan], sunny).ground, true)
})
// Measured at a school field with a low camera right behind second base.
test('an infielder close to the camera is not the pitcher', () => {
  const squat = (p) => {
    p.joints[11] = p.joints[12] = { x: p.x, y: p.y + p.h * 0.6, c: 0.9 }
    p.joints[13] = p.joints[14] = { x: p.x, y: p.y + p.h * 0.62, c: 0.9 }
    return p
  }
  const near = figure(280, 537, 221),
    pitcher = figure(408, 430, 172),
    batter = { ...figure(604, 435, 133), official: true },
    catcher = squat(figure(565, 434, 93))
  const frame = { ...grounds, grass: 0.07, clay: 0.31 }
  const found = layout([near, pitcher, batter, catcher], frame)
  assert.deepEqual(
    [found.view, found.pitcher === pitcher, found.batter === batter, found.catcher === catcher],
    ['plate', true, true, true]
  )
  assert.equal(batter.official, false)
  // Without the figure cut off by the lower edge this is another camera.
  assert.notEqual(layout([pitcher, { ...batter, official: true }, catcher], frame).ground, true)
})
test('a batter beside the umpire is not a pitcher facing a batter', () => {
  const pitcher = figure(372, 421, 155),
    batter = figure(555, 353, 161),
    umpire = figure(628, 338, 138),
    catcher = figure(682, 343, 107)
  const crowd = [figure(124, 215, 94), figure(277, 213, 94), figure(200, 214, 90)]
  const found = layout([pitcher, batter, umpire, catcher, ...crowd], { ...grounds, grass: 0.18, clay: 0.15 })
  assert.notEqual(found.ground, true)
  assert.notEqual(found.pitcher, batter)
})
// Measured on a broadcast from a park with almost nobody in the stand.
test('a squatting catcher alone does not prove a low camera', () => {
  const catcher = figure(600, 340, 117)
  catcher.joints[11] = catcher.joints[12] = { x: 600, y: 290, c: 0.9 }
  catcher.joints[13] = catcher.joints[14] = { x: 600, y: 292, c: 0.9 }
  const frame = { ...grounds, grass: 0.19, clay: 0.14 }
  const at = (x) => layout([figure(x, 393, 216), figure(503, 349, 182), catcher], frame)
  assert.notEqual(at(359).ground, true)
  assert.equal(at(178 - 60).ground, undefined)
  const wide = [figure(223, 414, 234), figure(720, 392, 210), { ...catcher, x: 645, y: 273, h: 112 }]
  wide[2].joints = catcher.joints.map((j) => j && { ...j, x: 670, y: j.y + 42 })
  assert.equal(layout(wide, { ...grounds, grass: 0.07, clay: 0.08 }).ground, true)
})
test('arms and feet alone do not make a pitch', () => {
  const run = (signals, points) => {
    const d = new PlayDetector()
    d.roles = { view: 'plate', people: [] }
    d.ms = 5100
    d.changed = []
    d.pitch([], signals, points && { points })
    const e = d.lastPitch.event
    d.holdMotion(5600)
    assert.equal(considered(e), true)
    d.holdMotion(6300)
    // A saved game with this action must open again.
    assert.ok(validateVision({ ...emptyVision(), events: [e] }))
    return considered(e)
  }
  const swing = ['arms', 'stride', 'followThrough']
  assert.equal(run(swing), false)
  assert.equal(run(['legLift', ...swing]), true)
  assert.equal(motionOnly({ ball: [], signals: ['backstop', 'arms', 'followThrough'] }), false)
  assert.equal(run(swing, [0, 1, 2].map((i) => ({ ms: 5000 + i * 33, x: 400 + i * 9, y: 200 }))), true)
})
test('throws to a lone catcher are practice', () => {
  const people = [figure(188, 528, 292), figure(509, 482, 114, 80), figure(594, 398, 105)]
  assert.equal(layout(people, sunny).ground, undefined)
  assert.equal(atGroundLevel(people, sunny), true)
  assert.equal(atGroundLevel(people, { ...sunny, sunlit: false }), false)
  assert.equal(atGroundLevel([people[0], people[2]], sunny), false)
  const seen = Array.from({ length: 12 }, (_, i) => 5000 + i * 100)
  assert.equal(practiceThrow(seen, -Infinity, 6200), true)
  assert.equal(practiceThrow(seen, 4500, 6200), false)
  assert.equal(practiceThrow(seen.slice(0, 7), -Infinity, 6200), false)
})
test('an infield scene behind three large figures is not a pitch', () => {
  const pitcher = figure(278, 337, 141)
  const list = [figure(120, 531, 412), figure(205, 468, 321), figure(685, 445, 286), pitcher]
  assert.notEqual(layout([...list, figure(386, 333, 138), figure(487, 292, 88)], low).pitcher, pitcher)
})
test('a ball beside the legs or behind large figures needs a throwing motion', () => {
  const track = [{ ms: 0, x: 449, y: 298, h: 239 }],
    batter = figure(542, 398, 221)
  const path = (x, y, end = { ms: 400, x: x + 100, y: 300 }, n = 7) =>
    Array.from({ length: n }, (_, i) => ({
      ms: (end.ms * i) / (n - 1),
      x: x + ((end.x - x) * i) / (n - 1),
      y: y + ((end.y - y) * i) / (n - 1)
    }))
  assert.equal(notDelivered(track, path(460, 180), { ground: true, batter }), false)
  assert.equal(notDelivered(track, path(460, 180, undefined, 4), { ground: true, batter }), true)
  assert.equal(notDelivered(track, path(460, 370), { ground: true, batter }), true)
  assert.equal(notDelivered(track, path(460, 370), { batter }), false)
  const tall = { batter, pitcher: figure(398, 414, 285) }
  assert.equal(notDelivered(track, path(350, 25), tall, true), true)
  assert.equal(notDelivered(track, path(350, 100), tall, true), false)
  assert.equal(notDelivered(track, path(350, 25), tall), false)
  // The same path at the pace of a pitch, of a lob and of unrelated points.
  const roles = { ground: true, batter, pitcher: figure(230, 442, 273), catcher: figure(480, 396, 104) }
  const over = (ms, x) => notDelivered(track, path(300, 185, { ms, x, y: 300 }), roles)
  assert.deepEqual([over(367, 466), over(834, 387), over(100, 551)], [false, true, true])
  assert.equal(over(200, 330), false)
  assert.equal(notDelivered(track, path(453, 313, { ms: 234, x: 484, y: 312 }), roles), true)
  const people = [figure(100, 530, 500), figure(300, 530, 490)]
  assert.equal(notDelivered(track, path(460, 180), { people }), true)
  assert.equal(notDelivered([], path(460, 180), { people }), false)
})
test('leaving through the lower edge is not a follow-through', () => {
  const pose = (ms, top, foot, more) => {
    const h = foot - top
    return { ms, x: 800, u: 800, y: top + h / 2, h, w: h * 0.4, head: top + h * 0.12, neck: top + h * 0.22, lean: 0, lift: 0, stride: 0.1, reach: 0.1, joints: Array(24).fill(-1), role: 'pitcher', ...more }
  }
  const track = (foot) => [
    ...[0, 100, 200, 300].map((ms) => pose(ms, 320, 538)),
    pose(500, 400, foot, { stride: 0.6, reach: 0.5, lean: 0.2 }),
    pose(600, 430, foot, { stride: 0.6, reach: 0.5, lean: 0.2 })
  ]
  assert.equal(pitchMotion(track(539)), undefined)
  assert.ok(pitchMotion(track(530)))
})
