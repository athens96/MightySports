import test from 'node:test'
import assert from 'node:assert/strict'
import { StrikeView, supportsArc } from '../engine/strike.mjs'
import { arrivalTail, deflectedTail, dissolveTail } from '../engine/plate-arrival.mjs'
import { lowApproach } from '../engine/low-approach.mjs'
import { panelTail } from '../engine/moving-panel.mjs'
import { actionLabel, actionSummary, emptyVision, validateVision } from '../public/observations.mjs'
import { displayDelay, LiveScene, replayScene } from '../public/park-scene.mjs'

const zone = { x: 537, y: 226, w: 38, h: 52 }
test('a moving sleeve cannot supply the missing stride or bend on a short arc', () => {
  const path = [
    [467, 214],
    [470, 212],
    [467, 206],
    [469, 208],
    [470, 209],
    [472, 211],
    [476, 211],
    [477, 213]
  ].map(([u, v]) => ({ u, v }))
  const standing = [0.14, 0.05, 0.03].map((lean) => ({ lean, stride: 0.04, h: 188, w: 92 }))
  assert.equal(supportsArc(standing, path, zone), false)
  for (const movement of [{ lean: 0.27 }, { stride: 0.37 }, { w: 164 }]) {
    assert.equal(supportsArc(standing.concat({ ...standing[0], ...movement }), path, zone), true)
  }
  assert.equal(supportsArc(standing, [...path, { u: 514, v: 239 }], zone), true)
})
const catcher = { x: 548, y: 239, h: 95 }
test('allow a ball to cross a scrolling message, never count the letters or a moving camera', () => {
  const plate = { ...zone, y: 230 },
    pitcher = { x: 412 },
    path = [[478, 210], [484, 211], [488, 212], null, null, null, [507, 223], [512, 227], null, [522, 236]]
  function scrolling(path, stationary = false) {
    const images = frames([])
    const offsets = [19, 13, 9, 7, 5, 2, 2, 1, 0, 0, 0, 0, 0]
    for (let i = 0; i < 13; i++) {
      const f = images[i],
        dy = stationary ? 0 : offsets[i]
      for (let y = 124; y < 310; y++)
        for (let x = 380; x < 590; x++) {
          const v = y + dy
          const graphic = Math.sin(Math.floor(v / 4) * 91.2 + Math.floor(x / 8) * 6.92) > 0 && x < 475
          f.pixels[x + (y - 54) * 960] = graphic ? 218 : 68
        }
      const at = path[i]
      if (at)
        for (let u = -3; u <= 3; u++)
          for (let v = -3; v <= 3; v++)
            if (u * u + v * v <= 9) f.pixels[at[0] + u + (at[1] + v - 54) * 960] = 201
    }
    return images
  }
  const find = (f) => panelTail(f, plate, pitcher, catcher)
  const seen = find(scrolling(path))
  assert.deepEqual(
    seen?.map((p) => [p.x, p.y]),
    path.filter(Boolean)
  )
  assert.equal(find(scrolling([])), undefined)
  assert.equal(find(scrolling(path, true)), undefined)
  assert.equal(find(scrolling(path.with(1, null))), undefined)
  const pan = scrolling(path)
  pan[4].y = 7
  assert.equal(find(pan), undefined)
  const gap = scrolling(path)
  gap.splice(4, 1)
  assert.equal(find(gap), undefined)
})
const high = [
  [505, 175],
  [515, 178],
  [524, 182],
  [532, 187]
]
const down = [
  [529, 214],
  [529, 219],
  [529, 225],
  [529, 239],
  [529, 239],
  [529, 254]
]
function frames(path, other = []) {
  return Array.from({ length: 16 }, (_, i) => {
    const pixels = new Uint8Array(960 * 388).fill(57)
    function spot([x, y, area = 10]) {
      const r = Math.floor(Math.sqrt(area))
      for (let dx = -r; dx <= r; dx++)
        for (let dy = -r; dy <= r; dy++)
          if (dx * dx + dy * dy <= area) pixels[x + dx + (y + dy - 54) * 960] = 207
    }
    for (const xy of [path[i], other[i], [490, 213]]) if (xy) spot(xy)
    return { ms: 1000 + Math.round((i * 1000) / 30), x: 0, y: 0, exposure: 1, pixels }
  })
}

const short = [null, null, [524, 213], [524, 213], [526, 218], [527, 223], null, [521, 197, 20]]
test('an incoming tail at contact requires the same hitter, a separate streak and three independent locations', () => {
  const pose = (ms, x, y) => ({ id: 5, ms, x: 612, joints: [...Array(8).fill(0), x, y] })
  const bats = [pose(1050, 611, 182), pose(1190, 572, 220)]
  function incoming(trace, arms = bats, patch = () => {}) {
    const motion = frames(trace)
    motion.forEach((p, i) => (p.clock = i === 3 ? 2 : i))
    patch(motion)
    return deflectedTail(motion, zone, catcher, arms)
  }
  assert.deepEqual(
    incoming(short)?.map((p) => [p.x, p.y]),
    short.slice(2, 6)
  )
  for (const i of [2, 3, 4, 5, 7]) assert.equal(incoming(short.with(i, null)), undefined)
  assert.equal(incoming(short.with(7, [521, 197])), undefined)
  assert.equal(incoming(short.with(7, [521, 247, 20])), undefined)
  assert.equal(incoming(short, [bats[0], { ...bats[1], id: 6 }]), undefined)
  assert.equal(incoming(short, [bats[0], pose(1190, 611, 220)]), undefined)
  assert.equal(incoming(short, [bats[0], pose(1390, 572, 220)]), undefined)
  assert.equal(
    incoming(short, bats, (f) => {
      f[4].ms += 280
    }),
    undefined
  )
  assert.equal(
    incoming(short, bats, (f) => {
      f[5].x = 4
    }),
    undefined
  )
  assert.equal(
    incoming(short, bats, (f) => {
      f[4].clock = 2
    }),
    undefined
  )
})

test('a late camera return starts the 3D replay near home at first sight in live and saved views', () => {
  const ball = short.slice(2, 6).map(([x, y], i) => ({ ms: 1000 + Math.round((i * 1000) / 30), x, y }))
  const e = {
    kind: 'pitch',
    view: 'plate',
    signals: ['plate', 'plateFlight', 'lateArrival', 'deflection'],
    ms: 1000,
    shotStart: 933,
    startMs: 933,
    endMs: 1367,
    confirmed: 1367,
    id: 1,
    ball,
    player: [933, 1033, 1133].map((ms) => ({ ms, x: 421, y: 250 }))
  }
  const valid = (patch = {}) => validateVision({ ...emptyVision(), events: [{ ...e, ...patch }] })
  assert.ok(valid())
  assert.ok(!valid({ shotStart: 850, startMs: 850 }))
  assert.ok(!valid({ ball: ball.with(2, { ...ball[0], ms: 1067 }) }))
  assert.ok(!valid({ signals: [...e.signals, 'dissolve'] }))
  assert.match(actionLabel(e), /첫 관측/)
  assert.match(actionSummary(e), /손을 떠난 시각은 미확인/)
  assert.equal(replayScene([e], 999).ball.length, 0)
  const obs = replayScene([e], 1100).ball
  assert.ok(obs[0].z > 0 && obs[0].z < 5)
  assert.equal(obs.at(-1).z, 0)
  assert.ok(replayScene([{ ...e, signals: ['plate'] }], 1100).ball[0].z > 16)
  const feed = new LiveScene()
  let shown
  for (let ms = 950; ms <= 1100 + displayDelay; ms += 50)
    shown = feed.update({
      ms,
      view: e.view,
      people: [],
      camera: { start: 933 },
      ballKind: 'pitch',
      afterCut: true,
      ball: ms >= 1100 ? ball : []
    })
  assert.deepEqual(shown.ball, obs)
})

test('a cross-fade needs distinct flashes near the pitcher, along the path and twice at the receiver', () => {
  const z = { ...zone, y: 234 },
    pc = { x: 445, head: 234 },
    c = { x: 538, y: 246, h: 93 }
  const list = [
    [435, 213],
    [493, 211],
    [528, 218],
    [538, 222]
  ]
  const trace = Array(13)
  for (const [i, j] of [
    [2, 0],
    [3, 0],
    [6, 1],
    [9, 2],
    [10, 3],
    [11, 3]
  ])
    trace[i] = list[j]
  const find = (rows) => dissolveTail(frames(rows), z, pc, c)
  const measured = find(trace)
  assert.equal(measured.length, list.length)
  // The middle spot partially overlaps the stationary lamp at (490,213).
  measured.forEach(({ x, y }, i) => assert.ok(Math.hypot(x - list[i][0], y - list[i][1]) <= 1.5))
  for (const i of [0, 1, 2, 3])
    assert.equal(find(trace.map((p) => (p === list[i] ? undefined : p))), undefined)
  const motion = frames(trace)
  motion[8].x = 8
  assert.equal(dissolveTail(motion, z, pc, c), undefined)
  assert.equal(dissolveTail(frames(trace), z, pc, { ...c, x: 625 }), undefined)
})

test('a low arc needs a second actual cluster inside any gap, and cannot replace a stronger first track', () => {
  const arm = Array.from({ length: 8 }, (_, j) => ({
    u: 487 + j,
    v: 183 + 3 * j,
    y: 183 + 3 * j,
    peak: 71,
    ms: 1067 + Math.round((j * 1000) / 30)
  }))
  const raw = Array.from({ length: 6 }, (_, j) => [492 + j * 2, 244 + j * 6])
  const fs = frames([null, null, ...raw])
  const rows = raw.map(([x, y], i) =>
    i === 4
      ? []
      : [
          {
            x,
            y,
            u: x,
            v: y,
            light: { peak: 204, mid: 190, lower: 12 },
            peak: 126,
            area: 25,
            ms: fs[i + 2].ms
          }
        ]
  )
  const points = lowApproach(rows, zone, 1, fs, arm)
  assert.deepEqual(
    points.map((p) => [p.x, p.y]),
    raw
  )
  const dark = frames([null, null, ...raw.map((p, i) => (i === 4 ? null : p))])
  assert.equal(lowApproach(rows, zone, 1, dark, arm), undefined)
  assert.equal(
    lowApproach(
      rows,
      zone,
      1,
      fs,
      arm.map((p) => ({ ...p, peak: 135 }))
    ),
    undefined
  )
  assert.equal(lowApproach(rows, zone, 1, fs, arm.slice(6)), undefined)
})

test('a quick return to a plate view needs four distinct incoming positions after the cut', () => {
  const find = (fs) => arrivalTail(fs, zone, catcher, 1)
  for (const path of [high, down]) {
    const a = find(frames(path))
    assert.deepEqual(
      a.map((p) => [p.x, p.y]),
      path
    )
    assert.equal(a[0].ms, 1000)
  }
  const gap = frames(high)
  gap.splice(3, 1)
  const pan = frames(high)
  pan[4].x = 8
  for (const f of [
    gap,
    pan,
    frames([]),
    frames(high.slice(0, 3)),
    frames([...high.slice(0, 3), high[2]]),
    frames(high, down),
    frames(high.toReversed()),
    frames(down.slice(0, 2).concat([null], down.slice(3)))
  ])
    assert.equal(find(f), undefined)
})

test('a planted pitcher and a new batter-receiver pair are required even with a visible ball', () => {
  const poses = []
  for (let i = 0; i < 5; i++) {
    const ms = 1000 + i * 100
    poses.push(
      {
        ms,
        id: 1,
        role: 'pitcher',
        x: 427 + 3 * i,
        y: 297,
        h: 164,
        w: 94,
        head: 224 - i * 3,
        stride: 0.42,
        lean: 0.15,
        reach: 0.35
      },
      { ms, id: 2, role: 'catcher', ...catcher },
      { ms, id: 3, role: 'batter', x: 602, y: 215, h: 147 }
    )
  }
  function find(poses, start = 1000) {
    const s = new StrikeView()
    Object.assign(s, { zone, known: 1400, time: 1400 })
    return s.lateArrival(frames(high), poses, start)
  }
  assert.equal(find(poses).points.length, 4)
  assert.equal(find(poses, 970), undefined)
  for (const role of ['batter', 'catcher', 'pitcher'])
    assert.equal(find(poses.filter((p) => p.role !== role)), undefined)
  assert.equal(find(poses.map((p) => (p.role === 'batter' ? { ...p, y: 264 } : p))), undefined)
  assert.equal(find(poses.map((p, i) => (p.role === 'batter' ? { ...p, id: i + 20 } : p))), undefined)
  assert.equal(find(poses.map((p) => ({ ...p, lean: 0, stride: 0 }))), undefined)
})

test('a short pitch cannot cross the cut in a saved recording', () => {
  const ball = high.map(([x, y], i) => ({ x, y, ms: 1000 + Math.round((i * 1000) / 30) }))
  const pitch = {
    kind: 'pitch',
    id: 1,
    ms: 1000,
    startMs: 1000,
    endMs: 1400,
    shotStart: 1000,
    confirmed: 1450,
    view: 'plate',
    signals: ['plate', 'plateFlight', 'lateArrival'],
    ball,
    player: [1000, 1100, 1300].map((ms) => ({ x: 423, y: 270, ms }))
  }
  const valid = (patch = {}) => validateVision({ ...emptyVision(), events: [{ ...pitch, ...patch }] })
  assert.equal(valid(), true)
  const fade = { shotStart: 933, signals: [...pitch.signals, 'dissolve'] }
  assert.ok(valid(fade))
  assert.equal(valid({ ...fade, shotStart: 820 }), false)
  assert.equal(valid({ ...fade, signals: ['plateFlight', 'dissolve'] }), false)
  assert.equal(valid({ ...fade, ball: ball.map((p) => ({ ...p, x: 10, y: 25 })) }), false)
  for (const patch of [
    { shotStart: 950 },
    { shotStart: undefined },
    { kind: 'flight' },
    { view: 'field' },
    { ball: ball.slice(1) },
    { signals: ['lateArrival'] },
    { player: pitch.player.slice(1) }
  ])
    assert.equal(valid(patch), false)
})
