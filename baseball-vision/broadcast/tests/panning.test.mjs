import assert from 'node:assert/strict'
import test from 'node:test'
import { PanBall } from '../engine/pan-ball.mjs'
import { firstPixel } from '../engine/diamond.mjs'
import { firstApproach, fieldPoint, replayScene, base } from '../public/park-scene.mjs'
import { baseCues, replayCues, fieldPlays, fieldText } from '../public/field-plays.mjs'
import { indexReport } from '../public/time-index.mjs'
import { ActorTracks } from '../engine/actors.mjs'

const size = 960 * 540
const clay = () => {
  const a = new Uint8Array(size * 4)
  for (let j = 0; j < a.length; j += 4) {
    a[j] = 145
    a[j + 1] = 108
    a[j + 2] = 78
    a[j + 3] = 255
  }
  return a
}
function follow({
  step = 4,
  pan = -29,
  hide = [],
  box = false,
  cut,
  land = true,
  speed = true,
  missing = [],
  edge,
  stop = false
} = {}) {
  const gray = new Uint8Array(size).fill(109),
    pixels = clay(),
    camera = new PanBall()
  const sequence = []
  let dx = 0
  for (let i = 0; i < 9; i++) {
    gray.fill(109)
    const x = 540 + step * i,
      y = 230 + (speed ? i : 0)
    if (!hide.includes(i))
      for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) gray[x + j + (y + k) * 960] = 159
    const measured = missing.includes(i) ? 0 : pan
    dx += measured
    const f = {
      grass: 0.33,
      clay: land ? 0.5 : 0,
      exposure: 1,
      ms: Math.round((1000 * i) / 30),
      shift: { x: dx, y: 0 },
      dx: measured,
      dy: 0,
      delta: 3,
      cut: i === cut
    }
    if (stop && i === 4) camera.reset()
    const players = box ? [{ x: x - 3, y: y - 6, w: 12, h: 25 }] : []
    if (!i && edge) {
      if (edge !== 'clay')
        for (let j = -17; j <= 17; j++)
          for (let k = -17; k <= 17; k++) {
            pixels.set([87, 123, 77, 255], 4 * (x + j + 960 * (y + k)))
          }
      if (edge === 'shirt')
        for (let r = -2; r <= 2; r++)
          for (let c = 8; c <= 12; c++) pixels.set([193, 130, 145, 255], 4 * (x + c + 960 * (y + r)))
      const over = edge === 'deep' ? 22 : 5
      players.push({ x: x + (pan < 0 ? over - 87 : -over), y: y - 45, w: 87, h: 109 })
      if (edge === 'overlap') players.push({ ...players[0] })
    }
    const path = camera.update(f, gray, pixels, players)
    if (path) sequence.push(path)
  }
  return sequence
}
test('a margin peak on bare grass can prepend an already verified throw, never seed it', () => {
  for (const direction of [1, -1]) {
    const input = { pan: -direction * 28, step: direction * 8, edge: 'clear' }
    const normal = follow({ ...input, hide: [0] })
    const extra = follow(input)
    assert.ok(normal.length)
    assert.equal(extra.length, normal.length)
    assert.equal(extra[0].points[0].ms, 0)
    assert.equal(extra[0].points[0].x, 540)
    assert.deepEqual(extra[0].points.slice(1), normal[0].points)
    for (const edge of ['clay', 'shirt', 'deep', 'overlap'])
      assert.deepEqual(follow({ ...input, edge }), normal, edge)
    assert.deepEqual(follow({ ...input, hide: [6, 7, 8] }), [])
    assert.ok(follow({ ...input, cut: 1 }).every((row) => row.points[0].ms > 0))
    assert.ok(follow({ ...input, hide: [1, 2, 3] }).every((row) => row.points[0].ms > 0))
  }
})
test('faint moving peaks survive a sustained pan without synthesizing hidden ball samples or raw camera shifts', () => {
  for (const direction of [-1, 1]) {
    const hits = follow({ step: direction * 4, pan: -direction * 29, hide: [3], missing: [2, 3, 4, 5] })
    assert.ok(hits.length)
    const { points, panning, signal } = hits.at(-1)
    assert.equal(panning, true)
    assert.equal(signal, 'infieldBall')
    assert.ok(points.length >= 6)
    for (const p of points) {
      const i = Math.round(p.ms * 0.03)
      assert.notEqual(i, 3)
      assert.equal(p.x, 540 + direction * 4 * i)
      assert.equal(p.y, 230 + i)
      if (i === 4) assert.equal(p.x - p.u, -direction * 58)
    }
  }
})
test('fixed landmarks, stationary graphics, player patches, short pans and interruptions are rejected', () => {
  for (const options of [
    { step: -29, speed: false },
    { step: 0, speed: false },
    { box: true },
    { pan: 0 },
    { land: false },
    { cut: 4 },
    { stop: true },
    { hide: [3, 4, 5, 6, 7] },
    { missing: [1, 2, 3, 4, 5, 6, 7, 8] }
  ])
    assert.deepEqual(follow(options), [], JSON.stringify(options))
})

const fit = [-417, 844, 482, -231, -640, -174, 342]
test('a late look at the lane updates only the 3D display of a pan, preserving the measurements and review', () => {
  const [x, y] = firstPixel(fit)
  const q = fieldPoint({ x, y, diamond: fit })
  assert.ok(Math.hypot(q.x - base, q.z - base) < 0.01)
  const ball = Array.from({ length: 10 }, (_, i) => ({
    ms: Math.round((i * 1000) / 30),
    x: 540 - i * 4,
    y: 283 + i * 2,
    pan: [-34 * Math.min(i, 3), 0],
    ...(i >= 8 ? { diamond: fit } : {})
  }))
  const e = {
    id: 1,
    kind: 'flight',
    view: 'field',
    startMs: 0,
    ms: 0,
    confirmed: 300,
    endMs: 300,
    signals: ['infieldBall', 'trackingPan'],
    player: [],
    ball
  }
  const before = structuredClone(e)
  const path = ball.map((p) => replayScene([e], p.ms).ball.at(-1))
  assert.ok(path.slice(0, 8).every((p) => p.layout === 'relative'))
  assert.equal(path[8].layout, 'diamond')
  assert.ok(path.slice(1, 8).every((p, i) => p.x > path[i].x))
  assert.deepEqual(baseCues([e]), [])
  assert.equal(replayCues([e])[0].role, 'pan')
  assert.equal(replayCues([e])[0].ms, ball[0].ms)
  assert.deepEqual(replayCues([e], [{ start: 100, end: 180, kind: 'gap' }]), [])
  assert.deepEqual(replayCues([{ ...e, review: 'reject' }]), [])
  const data = { spans: [], analysis: { vision: { events: [e] } } }
  const [scene] = fieldPlays(data, indexReport(data))
  assert.equal(scene.trackingPan, true)
  assert.match(fieldText(scene), /화면 이동을 보정한 공 경로/)
  assert.doesNotMatch(fieldText(scene), /방향/)
  assert.deepEqual(e, before)
})
test('the closest observed step sets the seek point and a short path needs leg motion', () => {
  function walk(x, n, dx) {
    return Array.from({ length: n }, (_, i) => ({
      ms: i * 100,
      x: x + i * dx,
      foot: Math.round(458 - 0.48 * (x + i * dx - 390)),
      diamond: fit,
      joints: Array(24).fill(22)
    }))
  }
  const pass = walk(390, 15, 15)
  const near = (p) => {
    const q = fieldPoint(p)
    return Math.hypot(q.x - base, q.z - base)
  }
  const closest = [...pass].sort((a, b) => near(a) - near(b))[0]
  assert.equal(firstApproach(pass).ms, closest.ms)
  const short = walk(482, 8, 10)
  assert.equal(firstApproach(short), undefined)
  assert.ok(firstApproach(short, true))
  assert.equal(
    firstApproach(
      short.map((p) => ({ ...p, x: 500, foot: 405 })),
      true
    ),
    undefined
  )
  assert.equal(
    firstApproach(
      short.map((p, i) => (i === 4 ? { ...p, diamond: null } : p)),
      true
    ),
    undefined
  )
})

function alongLane(first, step, n) {
  const [x, y] = firstPixel(fit)
  return Array.from({ length: n }, (_, i) => ({
    ms: 1200 + 100 * i,
    x: Math.round(x + first + step * i),
    foot: Math.round(y - 0.48 * (first + step * i)),
    diamond: fit,
    joints: Array(24).fill(-1)
  }))
}

test('a visible ankle can refine an established approach without inventing a single measurement', () => {
  const player = alongLane(-150, 15, 16)
  const events = [{ id: 5, ms: 1200, endMs: 2700, startMs: 1200, player, kind: 'run', signals: ['legs'] }]
  assert.equal(baseCues(events)[0].ms, player[10].ms)
  // Foot extends onto the estimated base before the centre of the body.
  player[9].joints.splice(20, 2, ...firstPixel(fit).map(Math.round))
  const saved = structuredClone(events)
  assert.equal(baseCues(events)[0].ms, player[9].ms)
  assert.deepEqual(events, saved)
  const still = player.map((p) => ({ ...p, x: player[10].x, foot: player[10].foot }))
  assert.deepEqual(baseCues([{ ...events[0], player: still }]), [])
})

test('a measured exit after overlap stays separate from approach and possession', () => {
  const e = {
    id: 5,
    ms: 1200,
    endMs: 2000,
    startMs: 1200,
    player: alongLane(0, 16, 9),
    ball: [],
    kind: 'run',
    signals: ['legs']
  }
  const [r] = baseCues([e])
  assert.deepEqual([r.to, r.ms, r.exit, r.from], [1, 1200, true, undefined])
  const data = { analysis: { vision: { events: [e] } }, spans: [], events: [], counts: [] }
  const scene = fieldPlays(data, indexReport(data))[0]
  assert.match(fieldText(scene), /접근 전 미확인/)
  assert.equal(scene.routes[0].nearby, undefined)
  assert.deepEqual(baseCues([e], [{ kind: 'advert', start: 1350, end: 1550 }]), [])
  for (const patch of [
    { signals: ['silhouette'] },
    { player: alongLane(20, 16, 9) },
    { player: alongLane(0, 6, 9) },
    { player: alongLane(0, -16, 9) },
    { player: e.player.filter((_, i) => i !== 3 && i !== 4) },
    { player: e.player.map((p, i) => (i === 4 ? { ...p, diamond: null } : p)) }
  ])
    assert.deepEqual(baseCues([{ ...e, ...patch }]), [])
})

test('separate jerseys keep local track identities when two bodies cross at a base', () => {
  const tracks = new ActorTracks()
  const people = (positions, n) => {
    const pixels = clay()
    const boxes = positions.map(([center, color]) => {
      for (let i = 169; i < 214; i++)
        for (let j = center - 8; j <= center + 8; j++) pixels.set(color, (i * 960 + j) * 4)
      const joints = Array.from({ length: 17 }, (_, i) => ({
        x: center + (i % 2 ? 3 : -3),
        y: i < 10 ? 174 : 211,
        c: 1
      }))
      return { x: center - 24, y: 145, w: 48, h: 114, joints }
    })
    return tracks.update(boxes, { ms: n * 100, shift: { x: 0, y: 0 } }, false, pixels)
  }
  const white = [190, 189, 186],
    red = [154, 49, 40]
  const a = people(
    [
      [450, red],
      [476, white]
    ],
    0
  )
  const b = people(
    [
      [452, white],
      [475, red]
    ],
    1
  )
  assert.equal(b[1].id, a[0].id)
  assert.equal(b[0].id, a[1].id)
  assert.ok(!('shirt' in b[0]))
  tracks.reset()
  assert.ok(people([[450, red]], 2)[0].id > b[0].id)
})
