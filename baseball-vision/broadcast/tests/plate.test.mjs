import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { PlayDetector } from '../engine/plays.mjs'
import { FrameSampler } from '../engine/field.mjs'
import { PlateFlights, deliveryArc, fallingSegment } from '../engine/plate.mjs'
import { ActorTracks, layout } from '../engine/actors.mjs'
import { actionTracks, countsFor, emptyVision, validateVision } from '../public/observations.mjs'
import { measuredAt } from '../public/live.mjs'
import { replayScene } from '../public/park-scene.mjs'

test('an overhead arc must move consistently in time in both camera directions and keep only image measurements', () => {
  for (const direction of [1, -1]) {
    const x = (v) => (direction === 1 ? v : 960 - v)
    const pc = { x: x(425) },
      home = { x: x(582), y: 277 }
    const points = [
      [515, 193],
      [524, 188],
      [534, 186],
      [543, 184],
      [551, 184],
      [559, 185],
      [567, 188],
      [575, 191]
    ].map(([u, y], i) => ({
      x: x(u),
      y,
      u: x(u),
      v: y,
      ms: Math.round((i * 1000) / 30),
      area: 26,
      quality: 0.94,
      lift: 95
    }))
    const old = structuredClone(points)
    assert.equal(deliveryArc(points, pc, home), true)
    assert.deepEqual(points, old)
    assert.equal(deliveryArc(points.slice(0, 4), pc, home), false)
    assert.equal(deliveryArc(points, home, pc), false)
    for (const patch of [
      { ms: points[2].ms },
      { v: 235 },
      { u: x(522) },
      { area: 3 },
      { quality: 0.1 },
      { lift: 8 }
    ]) {
      const broken = structuredClone(points)
      Object.assign(broken[3], patch)
      assert.equal(deliveryArc(broken, pc, home), false)
    }
    assert.equal(
      deliveryArc(
        points.map((p) => ({ ...p, inside: true })),
        pc,
        home
      ),
      false
    )
    assert.equal(
      deliveryArc(
        points.map((p, i) => ({ ...p, x: p.x + i * 3 })),
        pc,
        home
      ),
      false
    )
  }
})

test('a high throw off the grass keeps one field path and needs a swing plus contact to link to a prior shot', () => {
  function play(hit, patch = {}, pitchMs = 1000) {
    const d = new PlayDetector()
    d.ms = 6233
    d.shotStart = 3000
    d.seen = d.ms
    d.changed = []
    d.seq = 4
    const p = { id: 1, kind: 'pitch', view: 'plate', ms: pitchMs, endMs: pitchMs + 505 }
    d.lastPitch = { event: p }
    d.recent.set('swing', { related: 1 })
    if (hit) d.recent.set('contact', { related: 1 })
    const pitcher = { id: 9, x: 380, y: 182, w: 94, h: 171 }
    d.roles = { view: 'mound', pitcher, people: [pitcher] }
    const track = [5700, 5800, 5900, 6000, 6100].map((ms) => ({
      ms,
      x: 430,
      y: 268,
      u: 430,
      v: 268,
      w: 94,
      h: 171,
      reach: 0.43,
      joints: [...Array(8).fill(-1), 382, 188, ...Array(14).fill(-1)]
    }))
    d.histories.set(9, track)
    const points = [188, 165, 145, 125, 106, 87, 70, 53, 37].map((y, i) => ({
      ms: 6000 + Math.round((i * 1000) / 30),
      x: 382 + i * 6,
      y,
      u: 382 + i * 6,
      v: y
    }))
    d.ballStep([{ points: points.slice(0, 8), distance: 141 }], {
      field: true,
      grass: 0.52,
      clay: 0.05,
      ...patch
    })
    if (!d.shotPitch) {
      d.ms = 6267
      d.observeCamera({ points: points.slice(1), signal: 'plainFlight' })
    }
    return d
  }
  const d = play(true)
  assert.equal(d.shotPitch, null)
  assert.equal(new Set(d.changed.map((e) => e.id)).size, 1)
  const e = d.changed[0]
  assert.equal(e.view, 'field')
  assert.equal(e.kind, 'throw')
  assert.equal(e.related, 1)
  assert.equal(e.ball.length, 9)
  assert.equal(e.player.length, 5)
  const solo = play(false).changed[0]
  assert.equal(solo.related, undefined)
  assert.ok(validateVision({ ...emptyVision(), events: [solo] }))
  assert.ok(!validateVision({ ...emptyVision(), events: [{ ...solo, kind: 'pitch' }] }))
  assert.equal(play(false, { moundLayout: true }).shotPitch.kind, 'pitch')
  assert.equal(play(false, { clay: 0.25 }).shotPitch.kind, 'pitch')
})

test('a runner followed by a rapid cross-field throw is not a new pitch when the batter is missing', () => {
  const d = new PlayDetector()
  d.ms = 1500
  d.shotStart = 0
  d.changed = []
  d.recent.set('run', { shotStart: 0, ms: 640, endMs: 1100 })
  d.seen = d.ms
  const pitcher = { id: 3, x: 606, y: 196, w: 82, h: 263 }
  d.roles = { view: 'plate', pitcher, people: [pitcher] }
  d.pitcherAnchor = { x: 647, y: 328, id: 3, ms: d.ms }
  d.plateAnchor = { x: 440, y: 296, ms: d.ms }
  d.layouts = ['field', 'plate', 'plate']
  const points = [745, 643, 539, 490, 447].map((x, i) => ({ ms: 1340 + 40 * i, x, y: 285 + i }))
  d.ballStep([{ points, distance: 298 }])
  assert.equal(d.shotPitch, null)
  assert.equal(d.changed[0].kind, 'flight')
  assert.equal(d.changed[0].view, 'running')
  assert.equal(d.changed[0].ball.length, 5)
})

test('a mid-delivery cut starts a different measured track, never a line between camera coordinates', () => {
  const d = new PlayDetector()
  d.roles = { view: 'plate', batter: { id: 8 } }
  d.ms = 1000
  d.shotStart = 0
  d.changed = []
  d.pitch([], ['stride', 'followThrough'])
  const first = d.shotPitch
  const frozen = structuredClone(first)
  d.ms = 1180
  d.breakShot(true)
  d.roles = { view: 'plate', batter: { id: 24 } }
  d.plateReturn = true
  d.ms = 1480
  const points = Array.from({ length: 6 }, (_, i) => ({ ms: 1230 + 50 * i, x: 490 + 15 * i, y: 210 + 5 * i }))
  d.pitch([], ['plate', 'plateFlight'], { points })
  assert.deepEqual(first, frozen)
  const second = d.changed.at(-1)
  assert.equal(second.kind, 'flight')
  assert.equal(second.related, first.id)
  assert.equal(second.shotStart, 1180)
  assert.equal(countsFor([first, second]).pitch, 1)
  assert.deepEqual(replayScene([first, second], 1190).ball, [])
  assert.equal(replayScene([first, second], 1350).ball.length > 0, true)
})

test('a low fast pitch can exit from a jersey into four frames without preferring a moving glove', () => {
  const ps = [
    [0, 513, 241],
    [33, 515, 249],
    [66, 516, 259],
    [100, 518, 269]
  ].map(([ms, x, y]) => ({
    ms,
    x,
    y,
    u: x,
    v: y,
    quality: 0.91,
    lift: 93,
    rise: 110,
    left: ms < 100
  }))
  const z = { pc: { x: 391 }, home: { x: 596, y: 276 }, sign: 1 }
  const find = (points) => fallingSegment([{ points, relative: 32, small: 22, large: 29 }], [], z, -140, 100)
  assert.deepEqual(find(ps).points, ps)
  for (const patch of [
    { left: false },
    { rise: 60 },
    { quality: 0.8 },
    { lift: 41 },
    { v: 244 },
    { u: 511 },
    { onPitcher: true }
  ]) {
    const copy = structuredClone(ps)
    Object.assign(copy[2], patch)
    assert.equal(find(copy), undefined)
  }
})

test('a steep drop needs two measured centers after an occlusion and never fills the hole', () => {
  const measured = (ms, x, y) => ({
    x,
    y,
    u: x,
    v: y,
    ms,
    area: 30,
    quality: 0.96,
    left: true,
    rise: 78,
    lift: 102
  })
  const lead = [
    [0, 493, 209],
    [33, 497, 209],
    [100, 500, 209],
    [133, 503, 210],
    [166, 505, 213]
  ].map((row) => measured(...row))
  const tracks = [{ points: lead, small: 30, large: 30, relative: 18 }]
  const z = { pc: { x: 410 }, home: { x: 593, y: 284 }, sign: 1 }
  const end = [measured(266, 510, 236), measured(300, 510, 245)]
  const find = (spots) => fallingSegment(tracks, spots, z, 0, 300)
  const t = find(end)
  assert.deepEqual(t.points, [...lead, ...end])
  assert.equal(find(end.slice(1)), undefined)
  assert.equal(find([end[0], { ...end[1], v: 190 }]), undefined)
  assert.equal(find([end[0], { ...end[1], onPitcher: true }]), undefined)
  lead[2].left = false
  assert.equal(find(end), undefined)
})

test('a fixed plate camera and matching pitcher posture need matching motion to count as a replay', () => {
  for (const scenario of ['same movement', 'new release', 'static']) {
    const d = new PlayDetector()
    d.changed = []
    d.roles = { view: 'plate', batter: { id: 3 } }
    for (const start of [0, 11000]) {
      const track = Array.from({ length: 10 }, (_, i) => {
        const sign = start && scenario === 'new release' ? -1 : 1
        const v = scenario === 'static' ? 0 : i * sign * 3
        return {
          ms: start + 100 * i,
          role: 'pitcher',
          x: 340,
          y: 295,
          h: 220,
          w: 90,
          joints: [],
          lift: 0.2,
          lean: 0.15,
          scene: [250, -200, v, -v, 150, -200],
          held: 0
        }
      })
      d.shotStart = start
      d.ms = track.at(-1).ms
      d.pitch(track, ['legLift', 'arms', 'followThrough'])
    }
    assert.deepEqual(
      d.changed.map((e) => e.kind),
      ['pitch', scenario === 'same movement' ? 'repeat' : 'pitch'],
      scenario
    )
  }
})

test('clear empty batter boxes retain the flight as a throw without adding a game pitch', () => {
  for (const setting of ['empty', 'short', 'hidden', 'visible', 'cropped']) {
    const d = new PlayDetector()
    d.changed = []
    const pitcher = { id: 1, x: 300, y: 175, w: 100, h: 220 }
    const catcher = { id: 2, x: 550, y: 215, w: 82, h: 100 }
    d.ms = 1000
    if (setting === 'cropped') catcher.x = 825
    d.roles = { view: 'plate', pitcher, catcher, people: [pitcher, catcher] }
    if (setting === 'visible') d.roles.batter = { id: 3 }
    const times = setting === 'short' ? [800, 900, 1000] : [500, 600, 700, 800, 900, 1000]
    d.bodyHistory.set(
      2,
      times.map((ms) => ({ ms, u: 591, v: 265, h: 100 }))
    )
    if (setting === 'hidden') d.bodyHistory.set(3, [{ ms: 600, u: 490, v: 241, h: 165 }])
    const f = {
      points: [
        { ms: 840, x: 450, y: 200 },
        { ms: 906, x: 490, y: 210 },
        { ms: 973, x: 530, y: 227 }
      ]
    }
    d.pitch([], ['plate', 'towardPlate'], f)
    const e = d.changed[0]
    assert.equal(e.kind, setting === 'empty' ? 'throw' : 'pitch', setting)
    assert.equal(e.ball.length, 3)
    if (setting === 'empty') {
      assert.ok(e.signals.includes('emptyBox'))
      assert.equal(d.shotPitch, null)
      d.ms += 200
      d.roles.batter = { id: 3 }
      d.pitch([], ['followThrough'])
      assert.equal(d.changed.length, 1)
    }
  }
})

// Projected centers in a center-field shot. The 9 px ball never leaves the
// batter and catcher's combined boxes. The batter is closer to image center.
const arc = [
  [450, 253],
  [453, 247],
  [456, 244],
  [461, 241],
  [466, 238],
  [472, 237],
  [478, 236],
  [487, 237],
  [494, 239],
  [501, 241]
]

function person(x, y, w, h, squat = false) {
  const joints = Array.from({ length: 17 }, () => ({ x: 0, y: 0, c: 0 }))
  for (const i of [11, 12, 13, 14]) {
    const fraction = i < 13 ? 0.53 : squat ? 0.54 : 0.77
    joints[i] = { x: Math.round(x + w * 0.5), y: Math.round(y + fraction * h), c: 0.95 }
  }
  return { x, y, w, h, joints }
}

function actors() {
  return [person(304, 258, 115, 222), person(385, 151, 110, 208), person(468, 196, 105, 155, true)]
}

test('a catcher and an upright umpire beside a batter on the same side stay distinct', () => {
  for (const flip of [false, true]) {
    const pitcher = person(315, 248, 106, 229)
    const umpire = person(468, 176, 104, 180)
    const batter = person(386, 180, 92, 170)
    const catcher = person(523, 236, 94, 116, true)
    for (const [p, shoulders, wrists] of [
      [batter, 19, 23],
      [umpire, 49, 56]
    ]) {
      const cx = p.x + p.w / 2
      for (const [joint, offset] of [
        [5, -shoulders],
        [6, shoulders],
        [9, -wrists],
        [10, wrists]
      ]) {
        p.joints[joint] = { x: cx + offset / 2, y: p.y + p.h * (joint > 6 ? 0.35 : 0.23), c: 0.8 }
      }
    }
    const group = [pitcher, umpire, catcher, batter]
    if (flip)
      for (const p of group) {
        p.x = 960 - p.x - p.w
        for (const q of p.joints) if (q.c) q.x = 960 - q.x
      }
    const v = layout(group, { field: true, grass: 0.14, clay: 0.17, dx: 0, dy: 0 })
    assert.equal(v.batter, batter)
    assert.equal(v.catcher, catcher)
    assert.equal(v.pitcher, pitcher)
    assert.notEqual(umpire.role, 'batter')
  }
})

test('in a tight off-center crop, the low catcher and the adjacent hitter stay distinct', () => {
  for (const flip of [false, true]) {
    const group = [person(341, 246, 100, 211), person(473, 127, 105, 244), person(623, 228, 114, 142, true)]
    if (flip) for (const p of group) p.x = 960 - p.x - p.w
    const view = layout(group, { field: true, clay: 0.16, grass: 0.12, dx: 0, dy: 0 })
    assert.equal(view.view, 'plate')
    assert.equal(view.pitcher, group[0])
    assert.equal(view.batter, group[1])
    assert.equal(view.catcher, group[2])
  }
})

test('a compressed baseline needs the full plate group, and a foreground runner cannot replace the pitcher', () => {
  const frame = { field: true, clay: 0.12, grass: 0.14, dx: 0, dy: 0 }
  for (const mirror of [false, true]) {
    const group = [person(351, 258, 70, 166), person(475, 237, 65, 155), person(532, 293, 83, 97, true)]
    const runner = person(785, 285, 108, 242)
    if (mirror) for (const p of [...group, runner]) p.x = 960 - p.x - p.w
    assert.equal(layout(group.slice(0, 2), frame).view, 'field')
    assert.equal(layout(group, frame, true).view, 'field')
    assert.equal(layout(group, { ...frame, grass: 0.67 }).view, 'field')
    const roles = layout([runner, ...group], frame)
    assert.equal(roles.view, 'plate')
    assert.equal(roles.compressed, true)
    assert.equal(roles.pitcher, group[0])
    assert.equal(roles.batter, group[1])
    assert.equal(roles.catcher, group[2])
  }
})

test('a runner leading off second does not replace a higher pitcher in the stretch', () => {
  const frame = { field: true, clay: 0.16, grass: 0.2, dx: 0, dy: 0 }
  for (const mirror of [false, true]) {
    const pitcher = person(337, 160, 62, 219)
    const runner = person(606, 280, 120, 194)
    const catcher = person(540, 221, 86, 110, true)
    const hitter = person(632, 153, 72, 186)
    const people = [runner, catcher, pitcher, hitter]
    if (mirror) for (const p of people) p.x = 960 - p.x - p.w
    const roles = layout(people, frame)
    assert.equal(roles.pitcher, pitcher)
    assert.equal(roles.batter, hitter)
    assert.equal(roles.catcher, catcher)
    assert.equal(roles.compressed, true)
    assert.equal(layout([pitcher, catcher, hitter], frame, true).view, 'field')
  }
})

test('two upright players on a distant baseline in a side view are not a catcher and batter', () => {
  const frame = { field: true, grass: 0.53, clay: 0.32, dx: 0, dy: 0 }
  for (const mirror of [false, true]) {
    const pitcher = person(245, 281, 90, 187)
    const players = [person(344, 88, 70, 165), pitcher, person(661, 73, 60, 172)]
    if (mirror) for (const p of players) p.x = 960 - p.x - p.w
    const roles = layout(players, frame)
    assert.equal(roles.view, 'mound')
    assert.equal(roles.pitcher, pitcher)
    assert.equal(roles.catcher, undefined)
    assert.equal(roles.batter, undefined)
  }
})

test('a second pose pass only replaces an incomplete stationary view with a full group and is skipped under load', async () => {
  const frame = { ms: 100, field: true, clay: 0.12, grass: 0.14, dx: 0, dy: 0 }
  const full = [person(351, 258, 70, 166), person(586, 237, 65, 155)]
  const detail = [...full, person(532, 293, 83, 97, true)]
  const detect = async () => full
  let calls = 0
  detect.detail = async () => {
    calls++
    return detail
  }
  const d = new PlayDetector({ detect })
  assert.equal(await d.findPeople(null, frame, 2), full)
  assert.equal(await d.findPeople(null, { ...frame, dx: 9 }, 0), full)
  assert.equal(calls, 0)
  assert.equal(await d.findPeople(null, frame, 0), detail)
  assert.equal(calls, 1)
  detect.detail = async () => [...full, person(552, 122, 83, 90, true)]
  assert.equal(await d.findPeople(null, { ...frame, ms: 250 }, 0), full)
})

test('a batter squaring to bunt and an upright umpire need a separate low catcher detection', async () => {
  const frame = { ms: 100, field: true, dx: 0, dy: 0, clay: 0.16, grass: 0.27 }
  for (const mirror of [false, true]) {
    const pitcher = person(309, 297, 110, 186)
    const batter = person(431, 189, 84, 171)
    const umpire = person(514, 180, 89, 171)
    const catcher = person(545, 233, 98, 125, true)
    const full = [pitcher, batter, umpire]
    if (mirror) for (const p of [...full, catcher]) p.x = 960 - p.x - p.w
    const detect = async () => full
    let calls = 0
    detect.detail = async () => {
      calls++
      return [catcher]
    }
    const detector = new PlayDetector({ detect })
    assert.equal(await detector.findPeople(null, frame, 2), full)
    assert.equal(calls, 0)
    const combined = await detector.findPeople(null, frame, 0)
    const view = layout(combined, frame)
    assert.equal(view.pitcher, pitcher)
    assert.equal(view.batter, batter)
    assert.equal(view.catcher, catcher)
    assert.equal(calls, 1)
    assert.equal(full.length, 3)
    detect.detail = async () => [{ ...catcher, y: 50 }]
    assert.equal(await detector.findPeople(null, { ...frame, ms: 200 }, 0), full)
    detect.detail = async () => [catcher, { ...catcher, x: catcher.x + 15 }]
    assert.equal(await detector.findPeople(null, { ...frame, ms: 350 }, 0), full)
  }
})

test('a runner crossing the catcher keeps the same ID despite a shorter stride and a pose error', () => {
  function body(x, h, chest, y = 288) {
    const b = person(x - 45, 425 - h, 90, h)
    b.joints[5] = { x: chest - 12, y, c: 0.8 }
    b.joints[6] = { x: chest + 12, y, c: 0.8 }
    return b
  }
  const tracks = new ActorTracks()
  const read = (ms, ...bodies) => tracks.update(bodies, { ms, shift: { x: 0, y: 0 } }, true)
  const catcher = () => body(548, 105, 550, 345)
  const [batter, other] = read(0, body(641, 176, 620), catcher())
  for (const [ms, x, neck] of [
    [100, 631, 604],
    [200, 608, 576],
    [300, 592, 553]
  ]) {
    const [first, second] = read(ms, catcher(), body(x, 176, neck))
    assert.equal(first.id, other.id)
    assert.equal(second.id, batter.id)
  }
  const [behind, runner] = read(400, body(592, 161, 568), body(535, 173, 515))
  assert.equal(runner.id, batter.id)
  assert.notEqual(behind.id, batter.id)
  const [next] = read(500, body(511, 175, 562, 368))
  assert.equal(next.id, batter.id)
  assert.equal(tracks.tracks.find((t) => t.id === next.id).shoulders, undefined)
  assert.notEqual(read(1200, body(511, 175, 500))[0].id, batter.id)
})

test('a partly occluded plate entry needs four measured points, a stable path and fresh plate geometry', () => {
  const candidate = (change = () => {}, mirror = false) => {
    const detector = new PlayDetector()
    const x = (v) => (mirror ? 960 - v : v)
    detector.ms = 1100
    detector.changed = []
    detector.roles = { view: 'plate', batter: { id: 3 } }
    detector.seen = 1050
    detector.pitcherAnchor = { ms: 700, x: x(168), y: 350, id: 1 }
    detector.plateAnchor = { ms: 1050, x: x(580), y: 335 }
    detector.layouts = ['plate', 'plate', 'plate']
    const points = [0, 1, 2, 3].map((i) => ({
      ms: 1000 + Math.round((100 * i) / 3),
      x: x(470 + 22 * i),
      y: 264 + 12 * i,
      u: x(470 + 22 * i),
      v: 264 + 12 * i,
      clear: i === 1 || i === 2,
      inside: i === 3,
      w: 12,
      h: 9,
      lift: 97,
      quality: 0.96,
      area: 70 + i
    }))
    detector.flights.tracks = [{ points }]
    change(detector, points)
    detector.plateEntry()
    return detector.changed
  }
  for (const mirror of [false, true]) {
    const [event] = candidate(undefined, mirror)
    assert.equal(event.kind, 'pitch')
    assert.equal(event.ball.length, 4)
    assert.ok(event.signals.includes('plateEntry'))
  }
  for (const bad of [
    (d) => {
      d.roles.view = 'field'
    },
    (d) => {
      d.plateAnchor.ms = 740
    },
    (d) => {
      d.pitcherAnchor = null
    },
    (d) => {
      d.plateAnchor.x = 430
    },
    (d) => {
      d.layouts = ['plate']
    },
    (d, p) => {
      p[1].quality = 0.5
    },
    (d, p) => {
      p[2].v += 15
    },
    (d, p) => {
      p[2].area = 190
    },
    (d, p) => {
      p[1].clear = false
    },
    (d, p) => {
      p[2].inside = true
    },
    (d, p) => {
      p[3].inside = false
    },
    (d, p) => {
      p[3].u += 23
    },
    (d, p) => {
      p.pop()
    }
  ])
    assert.deepEqual(candidate(bad), [])
})

function fixtures() {
  const ctx = createCanvas(960, 540).getContext('2d')
  return (
    pos,
    { carried = false, turf = false, mirror = false, pan = 0, busy = false, otherShot = false } = {}
  ) => {
    ctx.setTransform(mirror ? -1 : 1, 0, 0, 1, mirror ? 960 : 0, 0)
    const rect = (color, x, y, w, h) => {
      ctx.fillStyle = color
      ctx.fillRect(x + pan, y, w, h)
    }
    rect('#56893b', -120, 0, 1200, 540)
    rect('#a86646', -120, 305, 1200, 98)
    rect(otherShot ? '#e2dba6' : '#163447', -120, 0, 1200, 163)
    rect(otherShot ? '#1246af' : '#d90038', -120, 163, 1200, 112)
    for (let i = 0; i < 26; i++) rect('#384458', i * 40, 100, 18, 43)
    rect('#14213c', 314, 266, 79, 210)
    rect('#fff', 320, 363, 65, 85)
    rect('#f9f5f1', 392, 160, 42, 178)
    rect('#282237', 502, 198, 58, 152)
    rect('#d5cdba', 514, 248, 12, 28)
    for (let x = 435; x <= 520; x += 9) rect('#293046', x, 195 + (x % 9) * 3, 4, 92)
    if (turf) rect('#a6b19b', 430, 180, 93, 128)
    if (busy && pos) {
      for (let i = 0; i < 52; i++) rect('#fff', 50 + i * 16, 116 + (pos[0] % 7) * 3, 9, 9)
    }
    if (pos) {
      const [x, y] = pos
      if (carried) {
        rect('#233652', x - 20, y - 23, 40, 46)
        for (let j = -18; j <= 18; j += 9) rect('#9c6526', x + j, y - 20, 4, 40)
        rect('#211f31', x - 8, y - 9, 16, 18)
      }
      ctx.fillStyle = '#fffdf6'
      ctx.beginPath()
      ctx.arc(x + pan + 0.5, y + 0.5, 4.6, 0, Math.PI * 2)
      ctx.fill()
    }
    return ctx.getImageData(0, 0, 960, 540).data
  }
}

async function sample(points, options = {}) {
  const draw = fixtures()
  const events = new Map(),
    frames = []
  let i = 0
  const detector = new PlayDetector({
    poseInterval: 90,
    detect: async () => {
      const players = actors()
      options.pose?.(players[0], i)
      if (options.mirror) for (const p of players) p.x = 960 - p.x - p.w
      return options.vanish?.(i) ? players.slice(0, 1) : players
    }
  })
  for (const pos of [null, null, null, ...points]) {
    const ms = Math.round((i * 1000) / (options.fps ?? 30))
    const result = await detector.scan(ms, draw(pos, options), options.block?.(i) ? 'advert' : null)
    for (const e of result.events) events.set(e.id, e)
    frames.push(result)
    i++
  }
  const vision = emptyVision()
  Object.assign(vision.stats, detector.stats)
  vision.events = [...events.values()]
  assert.ok(validateVision(JSON.parse(JSON.stringify(vision))))
  return { vision, frames, detector }
}

test('center-field pitch over players and changing signs produces one live, saved and replayable track', async () => {
  const { vision, frames } = await sample(arc, { busy: true })
  assert.deepEqual(
    frames[0].people.map((p) => p.role),
    ['pitcher', 'batter', 'catcher']
  )
  const { pitch, ball } = countsFor(vision.events)
  assert.deepEqual([pitch, ball], [1, 1])
  const event = vision.events.find((e) => e.kind === 'pitch')
  assert.ok(event.signals.includes('plateFlight'))
  assert.deepEqual(
    event.ball.map(({ x, y }) => [x, y]),
    arc
  )
  assert.deepEqual(frames.at(-1).ball, event.ball)
  assert.deepEqual(actionTracks(vision).find((t) => t.kind === 'ball').points, event.ball)
  assert.deepEqual(measuredAt(vision.events, event.ball[3].ms).ball, event.ball.slice(0, 4))
  const at = event.ball[3].ms
  const { batter, catcher } = event.platePlayers
  for (const path of [batter, catcher]) {
    assert.ok(path.length >= 2)
    assert.ok(path.every((p) => p.joints.length === 24 && p.ms >= event.shotStart && p.ms <= event.confirmed))
  }
  const scene = replayScene(vision.events, at)
  assert.deepEqual(scene.people.map((p) => p.role).sort(), ['batter', 'catcher', 'pitcher'])
  const tracks = measuredAt(vision.events, at).paths
  assert.equal(tracks.length, 3)
  assert.ok(tracks.every((p) => p.points.at(-1).ms <= at))
  assert.equal(new Set(tracks.map((p) => p.color)).size, 3)
  for (const invalid of [
    { runner: batter },
    { batter: [batter[0]] },
    { catcher: [catcher[1], catcher[0]] },
    { batter: [{ ...batter[0], joints: undefined }, batter[1]] },
    { catcher: [catcher[0], { ...catcher[1], ms: event.confirmed + 1 }] },
    {},
    null
  ])
    assert.equal(validateVision({ ...vision, events: [{ ...event, platePlayers: invalid }] }), false)
  assert.equal(validateVision({ ...vision, events: [{ ...event, kind: 'swing' }] }), false)
  assert.equal(validateVision({ ...vision, events: [{ ...event, view: 'mound' }] }), false)
})

test('a swing and departure share one batter and an offset camera follows the visible catcher', () => {
  const track = (x) => [100, 200, 300].map((ms) => ({ ms, x, y: 130 }))
  const pitch = {
    id: 1,
    kind: 'pitch',
    view: 'plate',
    ms: 100,
    startMs: 100,
    endMs: 300,
    ball: [],
    player: track(320),
    platePlayers: { batter: track(520), catcher: track(600) }
  }
  const swing = { ...pitch, platePlayers: undefined, id: 2, kind: 'swing', player: track(522) }
  const departure = {
    ...swing,
    id: 3,
    kind: 'run',
    signals: ['batterRun'],
    startMs: 200,
    player: track(523).slice(1)
  }
  const group = [pitch, swing, departure]
  assert.ok(replayScene(group, 160).people.find((p) => p.role === 'batter').x > 0)
  assert.equal(replayScene(group, 160).people.length, 3)
  const running = replayScene(group, 250)
  assert.equal(running.people.length, 3)
  assert.equal(running.people.find((p) => p.id === 'batter').fromBatter, true)
  assert.equal(measuredAt(group, 240).paths.length, 3)
  const cut = { ...swing, id: 4, shotStart: 310, startMs: 320, endMs: 350, player: [] }
  assert.equal(replayScene([...group, cut], 320).people.length, 0)
  assert.equal(measuredAt([...group, cut], 320).paths.length, 0)
  assert.equal(replayScene(group, 750).people.length, 0)
  assert.equal(replayScene(group, 99).people.length, 0)
})

test('a high release approaching a crouched catcher survives while a rising leg below the mitt is ignored', async () => {
  const incoming = [
    [432, 145],
    [439, 148],
    [447, 153],
    [454, 160],
    [461, 168],
    [468, 177],
    [475, 187],
    [482, 198],
    [489, 210],
    [496, 223]
  ]
  const leg = [
    [430, 345],
    [434, 342],
    [438, 339],
    [442, 336],
    [446, 333],
    [450, 330],
    [454, 327],
    [458, 324]
  ]
  for (const mirror of [false, true]) {
    const { vision } = await sample([...leg, null, null, null, ...incoming], { mirror })
    const pitches = vision.events.filter((e) => e.kind === 'pitch')
    assert.equal(pitches.length, 1)
    assert.ok(pitches[0].ball.length >= 6)
    assert.ok(pitches[0].ball.every((p) => p.y < 230))
    assert.equal(pitches[0].ball.at(-1).y, 223)
  }
})

test('a low arm slot can project a sustained rising ball from below the glove', async () => {
  const low = [
    [463, 370],
    [466, 355],
    [469, 341],
    [472, 328],
    [475, 316],
    [478, 305],
    [481, 295],
    [484, 286],
    [487, 278],
    [490, 271]
  ]
  const { vision } = await sample(low)
  const p = vision.events.find((e) => e.kind === 'pitch')
  assert.deepEqual(
    p?.ball.map(({ x, y }) => [x, y]),
    low
  )
})

test('a later ball observation refines the pose clock and preserves the wind-up, id and evidence', () => {
  const d = new PlayDetector()
  d.changed = []
  d.roles = { view: 'plate', batter: { id: 3 }, people: [] }
  d.ms = 1200
  d.pitch([], ['legLift', 'arms', 'followThrough'])
  const pitch = d.shotPitch
  d.ms = 2080
  const points = [0, 1, 2, 3, 4].map((i) => ({ x: 450 + 6 * i, y: 185 + 5 * i, ms: 1900 + 40 * i }))
  d.pitch([], ['plate', 'plateFlight'], { points })
  assert.equal(d.shotPitch, pitch)
  assert.deepEqual(
    [d.changed.length, pitch.startMs, pitch.ms, pitch.endMs, pitch.confirmed],
    [1, 1200, 1900, 2080, 2080]
  )
  assert.deepEqual(pitch.ball, points)
  assert.deepEqual(pitch.signals, ['legLift', 'arms', 'followThrough', 'plate', 'plateFlight'])
})

test('an outgoing flight after a linked swing cannot become the first measured pitch path', () => {
  const d = new PlayDetector()
  d.changed = []
  d.roles = { view: 'plate', batter: { id: 3 }, people: [] }
  d.ms = 1200
  d.pitch([], ['legLift', 'arms', 'followThrough'])
  d.ms = 1530
  d.event('swing', 1490, ['batter', 'wristTurn'], [], null, d.shotPitch)
  d.ms = 1800
  const points = [0, 1, 2, 3, 4].map((i) => ({ x: 530 + 6 * i, y: 185 + 5 * i, ms: 1600 + 40 * i }))
  d.pitch([], ['plate', 'plateFlight'], { points })
  assert.deepEqual(d.shotPitch.ball, [])
  assert.equal(d.shotPitch.ms, 1200)
  assert.equal(d.changed.length, 2)
})

test('low frame rate and mirrored cameras keep the actual pitch coordinates', async () => {
  const sparse = arc.filter((_, i) => i % 2 === 0)
  const { vision } = await sample(sparse, { fps: 15, mirror: true })
  assert.deepEqual(
    vision.events[0].ball.map(({ x, y }) => [x, y]),
    sparse.map(([x, y]) => [959 - x, y])
  )
})

test('short edits separate real pitches, but a repeated arc, a missing plate group and a flash do not count twice', async () => {
  for (const variant of ['new', 'repeat', 'no edit', 'lone player', 'short']) {
    const draw = fixtures()
    let next = false
    const detector = new PlayDetector({
      detect: async () => (next && variant === 'lone player' ? actors().slice(0, 1) : actors())
    })
    const events = new Map()
    const second = arc.map(([x, y]) => [x, y + (variant === 'repeat' ? 0 : 13)])
    for (let i = 0; i < 63; i++) {
      next = i >= 37
      const ms = Math.round((i * 1000) / 30)
      const pos = i <= 13 ? arc[i - 3] : variant === 'short' && i >= 49 ? null : second[i - 46]
      const result = await detector.scan(ms, draw(pos, { otherShot: next && variant !== 'no edit' }))
      for (const event of result.events) events.set(event.id, event)
    }
    const { pitch } = countsFor([...events.values()])
    const all = [...events.values()]
    assert.equal(
      pitch,
      variant === 'new' ? 2 : 1,
      variant + JSON.stringify(all.map((e) => [e.ms, e.kind, e.signals]))
    )
    assert.ok(!all.some((e) => e.kind === 'inplay'), variant)
    if (variant === 'new') {
      const e = all.findLast((e) => e.kind === 'pitch')
      assert.ok(e.signals.includes('plateReturn'))
      assert.ok(e.startMs >= 1200)
      assert.deepEqual(
        e.ball.map((p) => [p.x, p.y]),
        second
      )
    }
    if (variant === 'repeat') assert.ok(all.some((e) => e.kind === 'repeat'))
    assert.ok(validateVision({ ...emptyVision(), events: all }))
  }
})

test('a ball merged with bright turf is segmented by motion, even during a brief pose dropout', async () => {
  const { vision, frames } = await sample(arc, { turf: true, vanish: (i) => i >= 6 })
  const pitch = vision.events.find((e) => e.kind === 'pitch')
  assert.equal(frames.at(-1).people.length, 1)
  assert.equal(pitch.view, 'plate')
  assert.equal(pitch.ball.length, arc.length)
  for (const [i, p] of pitch.ball.entries()) assert.ok(Math.hypot(p.x - arc[i][0], p.y - arc[i][1]) < 2)
})

test('a missing frame never contributes a predicted point or extends a path after the catch', async () => {
  const positions = arc.map((p, i) => (i === 5 ? null : p))
  const { vision, frames } = await sample([...positions, ...Array(15).fill(null)])
  const { ball } = vision.events[0]
  assert.deepEqual(
    ball.map(({ x, y }) => [x, y]),
    positions.filter(Boolean)
  )
  assert.ok(!ball.some((p) => p.ms === Math.round((8 * 1000) / 30)))
  assert.deepEqual(frames.at(-1).ball, [])
})

test('a ball passing behind a batter needs a delivery and consistent observations after the obstruction', () => {
  const trajectory = [
    [440, 214],
    [447, 216],
    [454, 218],
    [461, 220],
    null,
    null,
    null,
    [489, 230],
    [496, 234],
    [503, 238],
    [510, 242]
  ]
  function trace(points, cue = true, away = false) {
    const draw = fixtures(),
      sampler = new FrameSampler(),
      plate = new PlateFlights()
    const [pitcher, batter, catcher] = actors()
    if (away) batter.x = 550
    let last
    for (const [i, p] of [null, ...points].entries()) {
      const frame = sampler.sample(draw(p ?? [80 + i * 18, 270]), Math.round((i * 1000) / 30))
      last = plate.update(frame, sampler, { view: 'plate', pitcher, batter, catcher }, { pitch: cue }) ?? last
    }
    return last?.points.map((p) => [Math.round(p.x), Math.round(p.y)]) ?? []
  }
  assert.deepEqual(trace(trajectory), trajectory.filter(Boolean))
  assert.ok(trace(trajectory, false).length <= 4)
  assert.ok(trace(trajectory, true, true).length <= 4)
  assert.ok(trace(trajectory.slice(0, -2)).length <= 4)
  assert.ok(trace([...trajectory.slice(0, 7), [454, 209], [462, 206], [470, 203]]).length <= 4)
})

test('a carried white patch, a stationary logo and a brief flash do not count as a pitch', async () => {
  for (const [ps, options] of [
    [arc, { carried: true }],
    [Array(12).fill(arc[0]), {}],
    [arc.slice(0, 3), {}]
  ]) {
    const { vision, frames } = await sample(ps, options)
    assert.equal(vision.events.length, 0)
    assert.ok(frames.every((f) => !f.ball.length))
  }
})

test('a blocked interval breaks the plate track immediately and cannot join separate fragments', async () => {
  const split = await sample(arc.slice(0, 7), { block: (i) => i === 6 })
  assert.deepEqual(split.vision.events, [])
  assert.equal(split.frames[6].view, 'blocked')
  const end = await sample([...arc, null], { block: (i) => i === 13 })
  assert.equal(end.vision.events[0].ball.length, arc.length)
  assert.deepEqual(end.frames.at(-1).ball, [])
})

test('three widely spaced centers require a separate pitcher movement cue', async () => {
  const sparse = [arc[1], arc[4], arc[7]]
  const noMotion = await sample(sparse, { fps: 10 })
  assert.equal(noMotion.vision.events.length, 0)
  const { vision } = await sample(sparse, {
    fps: 10,
    pose(p, i) {
      const y = i < 3 ? 218 : 291
      Object.assign(p, person(304, y, 115, 480 - y))
    }
  })
  assert.equal(vision.events.length, 1)
  assert.deepEqual(
    vision.events[0].ball.map(({ x, y }) => [x, y]),
    sparse
  )
})

test('an almost vertical drop needs a delivery and consistent movement toward the catch zone', async () => {
  const drop = [
    [490, 256],
    [491, 259],
    [490, 263],
    [489, 268],
    [488, 276],
    [487, 284]
  ]
  const stationary = await sample(drop)
  assert.equal(stationary.vision.events.length, 0)
  const { vision } = await sample(drop, {
    pose(p, i) {
      const place = (id, x, y) => {
        p.joints[id] = { x, y, c: 0.95 }
      }
      if (i <= 3) {
        place(9, 304, 295)
        place(10, 410, 308)
        place(15, 308, 471)
        place(16, 402, 470)
      } else {
        place(5, 392, 315)
        place(6, 407, 315)
      }
    }
  })
  assert.equal(vision.events.length, 1)
  assert.deepEqual(
    vision.events[0].ball.map(({ x, y }) => [x, y]),
    drop
  )
})

test('a crowd running onto the field is not a pitcher, a batter and a catcher', () => {
  const frame = { field: true, clay: 0.16, grass: 0.12, dx: 0, dy: 0 }
  const three = () => [person(341, 246, 100, 211), person(473, 127, 105, 244), person(623, 228, 114, 142, true)]
  const more = (n) => Array.from({ length: n }, (_, i) => person(20 + 130 * i, 60, 50, 150))
  assert.equal(layout([...three(), ...more(3)], frame).view, 'plate')
  const crowd = [...three(), ...more(6)]
  assert.equal(layout(crowd, frame).view, 'field')
  assert.ok(crowd.every((p) => p.role === 'player'))
})
