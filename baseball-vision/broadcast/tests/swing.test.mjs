import test from 'node:test'
import assert from 'node:assert/strict'
import { BatterMotion } from '../engine/swing.mjs'
import { PlayDetector } from '../engine/plays.mjs'
import { steepPitch } from '../engine/plate.mjs'
import { foregroundPlate, lowCatcher } from '../engine/actors.mjs'
import { emptyVision, validateVision } from '../public/observations.mjs'

const pitch = { ms: 1000, id: 1, kind: 'pitch', view: 'plate', ball: [{ ms: 1370, x: 580, y: 250 }] }
function observe(
  sign,
  {
    action = 'line',
    body = true,
    pan = 0,
    cut = false,
    noPitch = false,
    noCatcher = false,
    turn = true,
    stopped = false,
    wrap = false
  } = {}
) {
  const detector = new BatterMotion()
  let prev = new Uint8Array(960 * 540)
  let first
  for (let i = -18; i <= 31; i++) {
    const ms = 1000 + Math.round((i * 1000) / 30)
    const dx = (i + 18) * pan
    const gray = new Uint8Array(prev.length)
    gray.fill(42)
    const rect = (l, r, t, b, v) => {
      const a = 460 + dx + sign * l,
        c = 460 + dx + sign * r
      for (let y = 250 + t; y <= 250 + b; y++)
        gray.fill(v, y * 960 + Math.min(a, c), y * 960 + Math.max(a, c) + 1)
    }
    // Fixed background markings must remain fixed after camera correction.
    rect(-38, 36, -48, -45, 64)
    if (body && i >= 9 && i <= 14 && i % 2 === 0) rect(-22, 33, -54, -18, 187)
    if (action === 'fixed' || (action === 'line' && i === 12)) rect(26, 89, -10, -6, 224)
    if (action === 'dot' && i === 12) rect(46, 52, -10, -6, 224)
    if ((action === 'arc' || wrap) && i >= 15 && i <= 20 && i % 2 === 1) rect(-79, -32, -79, -21, 200)
    const history = new Map()
    if (i % 3 === 0) {
      const joints = Array(24).fill(-1)
      if (turn && i >= 14) {
        for (const j of [0, 12, 16]) joints.splice(j, 4, 475 + dx, 218 + j, 445 + dx, 218 + j)
      }
      const p = {
        id: 7,
        role: 'batter',
        ms,
        x: 460 + dx,
        y: 250,
        u: 460,
        v: 250,
        headX: 460 + dx,
        ...(stopped && i >= 10 ? { both: true, hands: { x: sign * 34, y: -17 } } : {}),
        h: 170,
        joints
      }
      history.set(7, [p])
      if (!noCatcher) history.set(8, [{ ...p, id: 8, role: 'catcher', u: 460 + sign * 88, h: 105 }])
    }
    detector.sample(
      { ms, dx: pan, dy: 0, shift: { x: dx, y: 0 }, cut: cut && i === 14 },
      { previous: gray, gray: prev },
      history
    )
    const result = detector.decide(noPitch ? null : pitch, ms)
    if (result && !first) first = { ...result, confirmed: ms }
    prev = gray
  }
  return first
}
test('a visible line through either box needs matching body motion and an actual linked delivery', () => {
  for (const direction of [-1, 1]) {
    for (const pan of [0, 1, -1]) {
      const hit = observe(direction, { pan })
      assert.equal(hit?.signal, 'batLine')
      assert.equal(hit.ms, 1400)
      assert.ok(hit.ms < hit.confirmed && hit.confirmed <= 1700)
      assert.ok(hit.track.length >= 2 && hit.track.every((p) => p.id === 7 && p.ms <= hit.confirmed))
    }
    for (const options of [
      { action: 'dot' },
      { action: 'fixed', pan: 1 },
      { body: false },
      { cut: true },
      { noPitch: true },
      { noCatcher: true }
    ]) {
      assert.equal(observe(direction, options), undefined)
    }
  }
})
test('a stopped bat stays in front of the body unless the motion continues over the back shoulder', () => {
  for (const direction of [-1, 1]) {
    for (const pan of [-1, 0, 1]) {
      assert.equal(observe(direction, { stopped: true, pan }), undefined)
      const full = observe(direction, { stopped: true, pan, wrap: true })
      assert.equal(full?.signal, 'batLine')
      assert.equal(full.ms, 1400)
    }
  }
})
test('a blurred follow-through needs the return over the shoulder and a turning stance', () => {
  for (const direction of [1, -1]) {
    const a = observe(direction, { action: 'arc' })
    assert.equal(a?.signal, 'swingArc')
    assert.ok(a.ms >= 1300 && a.ms <= 1467)
    assert.ok(a.confirmed > a.ms)
    assert.equal(observe(direction, { action: 'arc', turn: false }), undefined)
    assert.equal(observe(direction, { action: 'none' }), undefined)
  }
})
test('the pitch is the parent of one swing and an ad clears both motion phases', () => {
  const d = new PlayDetector()
  const hit = observe(1)
  assert.ok(hit)
  const { ms, track, signal } = hit
  d.changed = []
  d.ms = 1380
  d.shotPitch = d.event('pitch', 1000, ['plate'], [], { points: pitch.ball })
  d.shotPitch.view = 'plate'
  const input = { ms: hit.confirmed, shift: { x: 0, y: 0 }, dx: 0, dy: 0 }
  d.ms = hit.confirmed
  d.batterMotion.decide = () => ({ ms, signal, track })
  d.batStep(input, [])
  d.batStep(input, [])
  const events = d.changed
  assert.equal(events.length, 2)
  assert.equal(events[1].related, events[0].id)
  const vision = { ...emptyVision(), events }
  assert.ok(validateVision(vision))
  for (const patch of [{ kind: 'flight' }, { view: 'mound' }, { player: [] }, { related: undefined }]) {
    assert.equal(validateVision({ ...vision, events: [events[0], { ...events[1], ...patch }] }), false)
  }
  d.block(1750, 'ad')
  assert.equal(d.shotPitch, null)
  assert.equal(d.batterMotion.decide(pitch, 1800), null)
})
test('steep incoming arcs need a throw, visible travel and a compact highlight on every accepted frame', () => {
  for (const mirror of [-1, 1]) {
    const x = (u) => 480 + (u - 480) * mirror
    const points = Array.from({ length: 12 }, (_, i) => {
      const u = x(487 + 2 * i),
        v = 190 + i * 0.8 + i * i * 0.49
      return { ms: 1210 + i * 33, x: u, y: v, u, v, area: 26 }
    })
    const delivery = { pitcher: { x: x(370), y: 300 }, home: { x: x(563), y: 281 } }
    const p = { ...pitch, ball: [], signals: ['plate', 'followThrough'] }
    assert.ok(steepPitch(points, delivery, p))
    assert.equal(steepPitch(points, null, p), false)
    assert.equal(steepPitch(points, delivery, { ...p, signals: ['plate'] }), false)
    assert.equal(steepPitch(points, delivery, { ...p, ball: points }), false)
    assert.equal(steepPitch(points.slice(0, 6), delivery, p), false)
    assert.equal(
      steepPitch(
        points.map((v, i) => (i === 6 ? { ...v, area: 360 } : v)),
        delivery,
        p
      ),
      false
    )
    assert.equal(
      steepPitch(
        points.filter((v, i) => i < 3 || i > 6),
        delivery,
        p
      ),
      false
    )
  }
})
test('a foreground umpire does not replace the pitcher and two possible catchers count as ambiguous', () => {
  const frame = { field: true, clay: 0.12, grass: 0.17, dx: 0, dy: 0 }
  for (const mirror of [false, true]) {
    const box = (x, y, w, h) => ({ x: mirror ? 960 - x - w : x, y, w, h })
    const hitter = box(611, 161, 84, 174),
      thrower = box(381, 208, 97, 169)
    const official = box(543, 325, 125, 172),
      catcher = box(562, 223, 85, 108)
    const pair = foregroundPlate([official, hitter, thrower], frame)
    assert.equal(pair.pitcher, thrower)
    assert.equal(pair.batter, hitter)
    assert.equal(lowCatcher(pair, [catcher]), catcher)
    assert.equal(lowCatcher(pair, [catcher, { ...catcher, x: catcher.x + 10 }]), undefined)
    assert.equal(foregroundPlate([official, hitter, thrower], { ...frame, dx: 16 }), undefined)
  }
})
