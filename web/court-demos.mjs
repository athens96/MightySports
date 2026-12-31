// Original coaching drills. Events are computed from samples by the normal engine.
import { clamp } from './court-math.mjs'
import { courtShapes } from './court-schema.mjs'

const rate = 20
const round = (x) => Math.round(x * 1000) / 1000
const mix = (a, b, r) => a + (b - a) * r
const ease = (r) => r * r * (3 - 2 * r)
function path(time, keys) {
  if (time <= keys[0][0]) return keys[0].slice(1)
  for (let i = 1; i < keys.length; i++) {
    if (time > keys[i][0]) continue
    const [a, x, y] = keys[i - 1],
      [b, u, v] = keys[i],
      r = ease((time - a) / (b - a))
    return [mix(x, u, r), mix(y, v, r)]
  }
  return keys.at(-1).slice(1)
}
function shot(id, at, keys, shift = 0) {
  const [x, y] = path(at, keys)
  const n = Number(id.slice(1))
  return {
    id,
    side: id[0],
    x: round(x + shift * Math.sin(2.2 * at + n)),
    y: round(y + shift * Math.cos(1.5 * at + n)),
    q: 0.94,
    teamQ: 1
  }
}
function sample(t, scene, players, who, position, extra = {}) {
  const p = who && players.find((a) => a.id === who)
  const pos = position ?? (p ? [p.x, p.y] : null)
  const ball = pos
    ? { x: round(pos[0]), y: round(pos[1]), q: 0.94, source: 'synthetic', projection: 'floor-ray' }
    : null
  return {
    t: round(t),
    status: 'play',
    scene,
    align: 1,
    players,
    ball,
    rims: [],
    contact: p ? { id: p.id, evidence: 'wrist', q: 0.91, margin: 0.43 } : null,
    ...extra
  }
}
const hoopSetup = {
  A1: [
    [0, 15.9, 4.9],
    [1.4, 17.75, 6],
    [2, 17.75, 6],
    [3.2, 20.7, 8.6],
    [3.95, 22.85, 8.5],
    [4.3, 23.3, 8.55],
    [6.6, 23.8, 6.9],
    [7.9, 22.3, 5.9]
  ],
  A2: [
    [0, 21.5, 5],
    [1.25, 19, 7.2],
    [3.3, 19, 7.2],
    [4.95, 23.5, 6.15],
    [6.4, 24, 5.2],
    [7.9, 26, 7.6]
  ],
  A3: [
    [0, 22, 13.85],
    [2, 21.45, 13.6],
    [4.6, 20.3, 13.05],
    [6.35, 20.5, 13.3],
    [7.9, 23, 13.1]
  ],
  A4: [
    [0, 24.4, 1.2],
    [4, 25, 0.65],
    [7.9, 25.65, 1.3]
  ],
  A5: [
    [0, 16, 10.2],
    [2, 16.4, 11.35],
    [5.3, 16.8, 9.9],
    [7.9, 17.7, 10.75]
  ],
  B1: [
    [0, 17.2, 5.1],
    [1.45, 18.15, 6.44],
    [3.1, 18.85, 6.74],
    [5, 22.85, 6.65],
    [7.9, 24.6, 7.6]
  ],
  B2: [
    [0, 22.4, 5.35],
    [1.7, 20.8, 8.2],
    [3.5, 21.9, 8.65],
    [4.6, 24, 9.05],
    [7.9, 25.9, 8.9]
  ],
  B3: [
    [0, 23.2, 11.3],
    [3.8, 23.45, 10.35],
    [4.7, 23, 10.15],
    [6.5, 21.25, 12.65],
    [7.9, 23, 12.5]
  ],
  B4: [
    [0, 25.25, 3.1],
    [4, 24.7, 3.75],
    [7.9, 25, 4.45]
  ],
  B5: [
    [0, 17.4, 9.25],
    [4, 18.8, 9.85],
    [7.9, 18, 10.18]
  ]
}
function pickAt(t, t0, pop = false) {
  const scene = pop ? 3 : 1,
    s = round(t - t0)
  const players = Object.entries(hoopSetup).map(([id, keys]) => {
    if (pop && id === 'A2')
      keys = [
        [0, 21.5, 5],
        [1.25, 19, 7.2],
        [2.9, 19, 7.2],
        [4.2, 16.65, 6.45],
        [7.95, 17.65, 6]
      ]
    return shot(id, s, keys, 0.046)
  })
  const receiver = pop ? 'A2' : 'A3'
  if (s <= 4.35) return sample(t, scene, players, 'A1')
  if (s < 4.85) {
    const r = (s - 4.35) / 0.5,
      who = players.find((o) => o.id === receiver)
    return sample(t, scene, players, null, [mix(23.3, who.x, r), mix(8.55, who.y, r)])
  }
  if (pop && s >= 6.1) {
    if (s < 6.55)
      return sample(t, scene, players, null, [mix(17, 21, (s - 6.1) / 0.45), mix(6, 13, (s - 6.1) / 0.45)])
    return sample(t, scene, players, 'A3')
  }
  if (s <= 6.15) {
    if (s >= 5.95 && receiver === 'A3') players[2].action = 'shot'
    return sample(t, scene, players, receiver)
  }
  if (s > 7.12) return sample(t, scene, players, null)
  const r = clamp((s - 6.15) / 0.97, 0, 1)
  const row = sample(t, scene, players, null, [mix(20.5, 26.425, r), mix(13.3, 7.5, r)])
  Object.assign(row.ball, {
    u: round(mix(0.48, 0.815, r)),
    v: round(mix(0.45, 0.23, r) - 0.16 * Math.sin(r * Math.PI)),
    w: 0.01,
    h: 0.017
  })
  row.rims = [{ u: 0.815, v: 0.23, w: 0.046, h: 0.023, q: 0.94 }]
  return row
}
function returnAt(t) {
  const s = round(t - 8)
  const paths = {
    A1: [
      [0, 16, 3.6],
      [1.4, 16.8, 3.65],
      [3, 21, 4.55],
      [4.2, 23.8, 6.3],
      [7.96, 21.5, 3.4]
    ],
    A2: [
      [0, 18, 9.4],
      [2.3, 19, 9.5],
      [4.2, 19.6, 9.2],
      [7.96, 16.4, 7.2]
    ],
    A3: [
      [0, 21, 13.2],
      [4.35, 20.75, 13.4],
      [7.96, 22, 12.9]
    ],
    A4: [
      [0, 25, 1.4],
      [5, 25, 0.72],
      [7.96, 23, 1.5]
    ],
    A5: [
      [0, 24, 9.7],
      [3, 24.6, 8.5],
      [5, 25, 7.6],
      [7.96, 24.1, 6.9]
    ],
    B1: [
      [0, 17.1, 3.6],
      [2, 18.3, 4.8],
      [4, 23.1, 5.9],
      [7.96, 22.6, 4.5]
    ],
    B2: [
      [0, 20.1, 8],
      [4, 21.2, 8.7],
      [7.96, 18.1, 7.8]
    ],
    B3: [
      [0, 22.5, 11.3],
      [4, 21.15, 11],
      [7.96, 22.6, 12.7]
    ],
    B4: [
      [0, 24.2, 2.6],
      [5, 24.5, 3.7],
      [7.96, 23.9, 2.6]
    ],
    B5: [
      [0, 25.6, 8.2],
      [3.4, 25.4, 7.8],
      [7.96, 25.3, 7.2]
    ]
  }
  const players = Object.entries(paths).map(([id, keys]) => shot(id, s, keys, 0.08))
  const transfers = [
    [1.35, 1.9, 'A1', 'A2'],
    [2.55, 3.1, 'A2', 'A1'],
    [4.3, 4.93, 'A1', 'A3'],
    [5.52, 6.3, 'A3', 'A4'],
    [6.85, 7.45, 'A4', 'A5']
  ]
  for (const [a, b, id, to] of transfers) {
    if (s <= a) return sample(t, 2, players, id)
    if (s < b) {
      const from = path(a, paths[id]),
        dest = path(b, paths[to]),
        z = (s - a) / (b - a)
      return sample(
        t,
        2,
        players,
        null,
        from.map((u, j) => mix(u, dest[j], z))
      )
    }
  }
  return sample(t, 2, players, 'A5')
}

const rallies = [
  [
    [0.65, 'A1', -0.35, 2.2],
    [1.8, 'B1', 24.6, 8.15],
    [3.1, 'A1', 0.75, 8.4],
    [4.4, 'B1', 25, 2.6],
    [5.65, 'A1', 1.4, 2.8],
    [7.05, 'B1', 24.1, 8.8],
    [8.25, 'A1', 7.75, 7.8],
    [9.2, 'B1', 22.8, 2.55],
    [10.2, 'A1', 9.45, 3.15]
  ],
  [
    [0.75, 'B1', 24.2, 7.8],
    [1.8, 'A1', -0.8, 2.5],
    [3.1, 'B1', 23.5, 7.5],
    [4.3, 'A1', 0.55, 8.6],
    [5.5, 'B1', 23, 3.05],
    [6.8, 'A1', 1.5, 2.55],
    [8.2, 'B1', 21.1, 8.65],
    [9.4, 'A1', 0.7, 7.5],
    [10.55, 'B1', 15.9, 4.55]
  ]
]
function singlesKeys(at, hits, id) {
  const own = hits.filter((h) => h[1] === id)
  const start = own[0]
  const keys = [[0, start[2], start[3]]]
  for (let n = 0; n < own.length; n++) {
    const [time, , x, y] = own[n]
    keys.push([time, x, y])
    const next = own[n + 1]
    const step = next && Math.abs(next[2] - x) > 4
    keys.push([
      time + (next ? (next[0] - time) * 0.49 : 1.15),
      step ? mix(x, next[2], 0.86) : mix(x, 11.885, 0.08),
      mix(y, 5.485, 0.93)
    ])
  }
  return shot(id, at, keys, 0.043)
}
function tennisAt(t, doubles) {
  const first = t < 12,
    scene = first ? 1 : 2
  const s = round(first ? t : t - 12)
  const anchors = rallies[scene - 1]
  const players = ['A1', 'B1'].map((id) => singlesKeys(s, anchors, id))
  const hits = anchors.map((row) => [...row])
  if (doubles) {
    const [a, b] = first ? ['A2', 'B2'] : ['B2', 'A2']
    const X = first ? 9.5 : 14.3
    players.push(
      shot(
        a,
        s,
        [
          [0, X, 3.7],
          [1.8, X, 3.7],
          [3.1, X, 7.1],
          [4.6, X, 6.0],
          [8, X, 4.3],
          [11.9, X, 8.9]
        ],
        0.05
      ),
      shot(
        b,
        s,
        [
          [0, 23.77 - X, 4],
          [3.1, 23.77 - X, 2.65],
          [5.8, 23.77 - X, 6.3],
          [9, 23.77 - X, 7.95],
          [12, 23.77 - X, 6.2]
        ],
        0.05
      )
    )
    hits[2] = [3.1, a, X, 7.1]
  }
  const hit = hits.find(([when]) => Math.abs(when - s) < 0.023)
  const prev = hits.findLastIndex(([when]) => s >= when)
  const q = hits[prev],
    r = hits[prev + 1]
  let pos
  if (!q) pos = [r[2], r[3]]
  else if (r) {
    const ratio = clamp((s - q[0]) / (r[0] - q[0]), 0, 1)
    pos = [mix(q[2], r[2], ratio), mix(q[3], r[3], ratio)]
  } else if (s - q[0] < 0.7) pos = [q[2] + (q[2] < 11.885 ? 1 : -1) * (s - q[0]) * 19, q[3] + (s - q[0]) * 2]
  return sample(t, scene, players, hit?.[1], pos)
}

const setup = (sport, match) => ({
  sport,
  match,
  view: 'full',
  camera: 'fixed',
  mode: 'auto',
  attack: sport === 'basketball' ? 1 : 0,
  fps: rate,
  anchors: [],
  colors: []
})
// Only this in-memory drill may announce a rest. A saved game can retain
// its sample times and choreography, but never the authority to start a review.
const training = new WeakMap()
const restSeconds = 4
export function trainingRest(history, t) {
  const { record, frames } = history
  const rest = training.get(record)
  if (!rest || t < rest.at || t >= rest.at + restSeconds) return
  const f = frames[rest.index]
  if (record.source !== 'demo' || record.duration !== 24 + restSeconds ||
      JSON.stringify(record.edits) !== rest.edits || f?.status !== 'play' ||
      f.scene !== 1 || f.t !== rest.still || !f.ball || f.ball.source !== 'synthetic' ||
      f.gapped || f.obscured || f.ball.estimated || f.ball.corrected) return
  return rest
}

export function endTraining(record) {
  training.delete(record)
}

// The authored times in the rig refer to the 24-second drill. Also align
// the rig when viewing a saved copy, independently of review eligibility.
export function drillOffset(record, scene) {
  const next = record.sport === 'basketball' ? 8 : 12
  return scene > 1 && record.source === 'demo' && record.duration === 24 + restSeconds &&
    record.frames?.[next * rate]?.t === next + restSeconds ? restSeconds : 0
}

export function courtDemo(sport, match = 'singles', { miniGame = false } = {}) {
  if (!Object.hasOwn(courtShapes, sport)) throw Error('지원하는 코트가 아닙니다.')
  const basketball = sport === 'basketball'
  const frames = []
  for (let i = 0; i < rate * 24; i++) {
    const t = i / rate
    frames.push(
      basketball
        ? t < 8
          ? pickAt(t, 0)
          : t < 16
            ? returnAt(t)
            : pickAt(t, 16, true)
        : tennisAt(t, match === 'doubles')
    )
  }
  const edits = basketball
    ? []
    : [
        { type: 'stroke', t: 0.65, id: 'A1', serve: true },
        { type: 'stroke', t: 12.75, id: 'B1', serve: true }
      ]
  const record = {
    format: 'sports-vision.court',
    version: 1,
    sport,
    source: 'demo',
    teams: basketball ? ['시티', '레이크'] : match === 'doubles' ? ['A조', 'B조'] : ['선수 A', '선수 B'],
    config: setup(sport, match),
    fps: rate,
    duration: 24,
    frames,
    edits,
    notes: []
  }
  if (miniGame) {
    // Hold the last picture with the ball for four seconds. No extra
    // samples enter the detector or contribute to possession statistics.
    const at = basketball ? 7.15 : 10.9
    const index = Math.round(at * rate) - 1
    for (const row of [...frames, ...edits]) if (row.t >= at) row.t = round(row.t + restSeconds)
    record.duration += restSeconds
    training.set(record, Object.freeze({ at, index, still: frames[index].t, edits: JSON.stringify(edits) }))
  }
  return record
}
