import test from 'node:test'
import assert from 'node:assert/strict'
import { departingBall } from '../engine/contact.mjs'
import { PlayDetector } from '../engine/plays.mjs'
import { emptyVision, validateVision } from '../public/observations.mjs'
import { checkExits } from './check-exits.mjs'

const origin = 1300,
  top = 54
const at = (k) => origin + Math.round((k * 1000) / 30)
function sample({ reverse = 1, hide = [], tip = false, through = false, pan = 0, staticBall = false } = {}) {
  const x = (dx) => 480 + reverse * dx
  const path = (px, y, k) => ({ x: x(px) + pan * k, y, ms: at(k), ...(pan * k ? { pan: [pan * k, 0] } : {}) })
  const pose = (px, k) => ({ ...path(px, 246, k), joints: Array(24).fill(-1) })
  const player = [-9, -6, -3, 0].map((k) => pose(90, k))
  const ball = [-8, -7, -6, -5, -4, -3, -2, -1, 0].map((k) => path(11 * k, 250 + k * 4, k))
  const pitch = {
    id: 1,
    kind: 'pitch',
    view: 'plate',
    ms: at(-8),
    confirmed: at(2),
    startMs: at(-9),
    endMs: at(2),
    signals: ['plate', 'plateFlight'],
    ball,
    player: [],
    platePlayers: { batter: player }
  }
  const swing = {
    id: 2,
    kind: 'swing',
    related: 1,
    ms: origin,
    startMs: at(-9),
    endMs: at(4),
    confirmed: at(4),
    view: 'plate',
    player,
    ball: [],
    signals: ['batter', 'swingArc']
  }
  const frames = []
  for (let k = -5; k <= 15; k++) {
    const p = new Uint8Array(960 * 388).fill(60)
    const dot = (a, b) => {
      const c = Math.round(x(a) + pan * k) + (b - top) * 960
      for (let j = -3; j <= 3; j++)
        for (let h = -3; h <= 3; h++) if (h * h + j * j <= 10) p[c + j * 960 + h] = 211
    }
    dot(-121, 195)
    if (k > 0 && k <= 7 && !hide.includes(k) && !staticBall) {
      if (through) dot(11 * k, 250 + k * 4)
      else if (tip) dot(12 * k, 250 - k * 8)
      else dot(-28 * k, 250 - k * 12)
    }
    frames.push({ ms: at(k), pixels: p, exposure: 1, x: pan * k, y: 0 })
  }
  return { frames, pitch, swing }
}
const solve = (o) => {
  const { frames, pitch, swing } = sample(o)
  return departingBall(frames, top, pitch, swing)
}

test('after a measured swing, outgoing centers retain their own pixels and timestamps in both boxes', () => {
  for (const reverse of [-1, 1])
    for (const pan of [0, 1, -1]) {
      const track = solve({ reverse, pan, hide: [3] })
      assert.equal(track.length, 6)
      assert.deepEqual(
        track.map((p) => p.ms),
        [1, 2, 4, 5, 6, 7].map(at)
      )
      for (const h of track) {
        const k = Math.round(0.03 * (h.ms - origin))
        assert.equal(h.x, 480 - reverse * k * 28 + k * pan)
        assert.equal(h.u, 480 - reverse * k * 28)
        assert.equal(h.y, 250 - k * 12)
      }
    }
})
test('stationary signs, a glove rising near the hitter, a continuation of the pitch and flashes are insufficient', () => {
  for (const o of [{ staticBall: true }, { tip: true }, { through: true }, { hide: [1, 3, 4, 6] }])
    assert.equal(solve(o), undefined)
  const { frames, pitch, swing } = sample()
  for (const changed of [{ related: 12 }, { kind: 'run' }, { ms: 2050 }, { player: [] }]) {
    assert.equal(departingBall(frames, top, pitch, { ...swing, ...changed }), undefined)
  }
  assert.equal(departingBall(frames.slice(7), top, pitch, swing), undefined)
  assert.equal(departingBall(frames.slice(0, 9), top, pitch, swing), undefined)
  assert.equal(departingBall(frames, top, { ...pitch, platePlayers: undefined }, swing), undefined)
})

test('a patch moving with jersey trim is rejected but a ball crossing a player can reappear', () => {
  for (const covered of [1, 7]) {
    const { frames, pitch, swing } = sample()
    for (let i = 1; i <= covered; i++) {
      const f = frames.find((v) => v.ms === at(i))
      const x = 480 - 28 * i,
        y = 250 - 12 * i
      // The faint patch cannot seed a highlight. Only its movement
      // before and after the bright center differentiates the two cases.
      for (let j = -37; j <= 37; j++)
        for (let k = 9; k <= 79; k++) {
          const p = (y - top + j) * 960 + x + k
          f.pixels[p] = 18
        }
    }
    const path = departingBall(frames, top, pitch, swing)
    if (covered === 1) assert.equal(path.length, 7)
    else assert.equal(path, undefined)
  }
})
test('the second path cannot produce a pitch or a repeated contact, and needs its original swing in the archive', () => {
  const { frames, pitch, swing } = sample()
  const d = new PlayDetector()
  d.shotPitch = pitch
  d.shotStart = 0
  d.ms = at(18)
  d.roles = { view: 'plate' }
  d.seq = 2
  d.changed = []
  d.platePixels.frames = frames
  d.recent.set('swing', swing)
  d.finishPlateFlight(d.ms)
  d.finishPlateFlight(d.ms + 33)
  assert.deepEqual(
    d.changed.map((e) => e.kind),
    ['contact']
  )
  const [e] = d.changed
  assert.equal(e.related, 1)
  assert.ok(e.signals.includes('exitTrack'))
  const verify = (events) => validateVision({ ...emptyVision(), events })
  assert.ok(verify([pitch, swing, e]))
  assert.equal(verify([pitch, e]), false)
  assert.equal(verify([pitch, swing, { ...e, ball: e.ball.slice(0, 3) }]), false)
  assert.equal(verify([pitch, swing, { ...e, view: 'field' }]), false)
  d.block(d.ms + 100, 'advert')
  assert.equal(d.platePixels.frames.length, 0)
})

test('post-contact diagnostics require the correct pitch, exact frame and a unique measured center', () => {
  const comparison = {
    rows: [500, 1500, 2500, 3500].map((ms, i) => ({
      ms,
      pitchId: i + 1,
      kind: 'pitch',
      status: i === 3 ? 'missed' : 'found'
    }))
  }
  const points = [1, 2, 3, 4].map((k) => ({ ms: 500, frame: Math.round(at(k) * 0.03), x: 300, y: 200 }))
  const atBall = (k, x) => ({ ms: at(k), x, y: 200 })
  const event = (related, ball) => ({ kind: 'contact', ms: at(1), related, ball })
  const events = [
    event(1, [atBall(1, 305), atBall(2, 306), atBall(3, 300), atBall(3, 300)]),
    { ...event(1, [atBall(4, 300)]), review: 'reject' },
    event(2, [atBall(4, 300)]),
    event(3, [atBall(1, 300)])
  ]
  const result = checkExits(events, comparison, points, [1500, 3500])
  assert.equal(result.scenes, 1)
  assert.equal(result.withMatch, 1)
  assert.equal(result.aligned, 1)
  assert.equal(result.maxError, 6)
  assert.deepEqual(result.different, [{ ...points[1], measured: [306, 200] }])
  assert.deepEqual(result.multiple, [points[2].frame])
  assert.deepEqual(result.missing, [points[3].frame])
  assert.equal(result.assessed, 1)
  assert.deepEqual(result.unexpected, [1500])
  assert.deepEqual(result.ungraded, [at(1)])
  assert.throws(() => checkExits(events, comparison, points, [500]))
})
