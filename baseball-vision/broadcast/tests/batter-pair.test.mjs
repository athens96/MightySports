import test from 'node:test'
import assert from 'node:assert/strict'
import { steadyPair } from '../engine/actors.mjs'
import { BatterMotion } from '../engine/swing.mjs'

function lowPair(direction) {
  const poses = [100, 200, 300, 400].flatMap((ms) => [
    { ms, id: 1, role: 'batter', h: 172, w: 66, u: 512, v: 245 },
    { ms, id: 2, role: 'catcher', h: 130, w: 84, u: 512 + direction * 74, v: 263 }
  ])
  const current = (id, x, y, h, w, role) => ({ id, x: x - w / 2 + 10, y: y - h / 2 + 4, w, h, role })
  const next = {
    view: 'plate',
    batter: current(2, 512 + direction * 73, 262, 146, 94, 'batter'),
    catcher: current(1, 522, 258, 141, 79, 'catcher')
  }
  const frame = { ms: 600, shift: { x: 10, y: 4 } }
  return { poses, next, frame }
}
test('a crouching hitter keeps their role only with repeated nearby observations of both people', () => {
  for (const direction of [1, -1]) {
    const { poses, next, frame } = lowPair(direction)
    const old = [next.batter, next.catcher]
    assert.equal(steadyPair(next, frame, poses), true)
    assert.equal(next.batter, old[1])
    assert.equal(next.catcher, old[0])
    assert.equal(next.batter.role, 'batter')
    assert.equal(next.catcher.role, 'catcher')
    for (const change of [
      (o) => (o.frame.cut = true),
      (o) => (o.frame.gap = true),
      (o) => (o.frame.ms += 180),
      (o) => (o.next.batter.x += 100),
      (o) => (o.next.batter.id = 8),
      (o) => (o.next.catcher.id = 4),
      (o) => (o.next.batter.h = 220),
      (o) => o.poses.splice(0, 4),
      (o) => (o.next.view = 'field'),
      (o) => o.poses.forEach((p) => (p.w = 60))
    ]) {
      const v = lowPair(direction)
      change(v)
      const b = v.next.batter,
        c = v.next.catcher
      assert.equal(steadyPair(v.next, v.frame, v.poses), false)
      assert.equal(v.next.batter, b)
      assert.equal(v.next.catcher, c)
    }
  }
})
function arc({
  direction = 1,
  low = true,
  high = false,
  finish = true,
  recoil = false,
  noHands = false,
  turn = true,
  short = false
} = {}) {
  const m = new BatterMotion()
  const pitch = { ms: 1000, kind: 'pitch', view: 'plate', ball: [{ ms: 1390 }] }
  for (let i = -9; i <= 9; i++) {
    const ms = 1360 + 33 * i
    const through = i >= 0 && i < 3,
      after = i >= 3
    const earlyRise = high && i < 0 && i >= -3
    const ref = { id: 1, s: direction, x: 500, y: 250, h: 170 }
    m.sequence.push({
      ms,
      ref,
      inside: through ? 70 : 10,
      body: through ? (high ? 90 : 145) : 40,
      arms: through ? 65 : 12,
      down: through && low ? 120 : 0,
      over: through && recoil ? 150 : 0,
      rod: 0,
      chest: through ? 155 : 35,
      back: finish && (earlyRise || (!high && after)) ? (recoil ? 145 : 45) : 6,
      tip: finish && (earlyRise || (!high && after)) ? (recoil ? 88 : 26) : 0,
      high: finish && (earlyRise || (!high && after)) ? 56 : 0
    })
  }
  for (const ms of [800, 985, 1095, 1450, 1540, 1640]) {
    if (ms > 1100 && short) continue
    const joints = Array(24).fill(-1)
    if (ms > 1400 && turn) for (const j of [0, 12, 16]) joints.splice(j, 4, 519, 240, 493, 240)
    m.poses.push({
      id: 1,
      role: 'batter',
      ms,
      h: 170,
      x: 500,
      u: 500,
      headX: 500 - (ms > 1400 && recoil ? direction * 26 : 0),
      joints,
      hands: noHands ? null : { x: ms > 1400 ? -direction * 18 : 0 }
    })
  }
  return m.decide(pitch, 1690)
}
test('low sweeps need an opposite-side finish even when the wrists become occluded', () => {
  for (const direction of [1, -1]) {
    const p = { direction, short: true, noHands: true }
    assert.equal(arc(p)?.signal, 'swingArc')
    assert.ok(!arc({ ...p, finish: false }))
    assert.ok(!arc({ ...p, low: false }))
    assert.ok(!arc({ ...p, recoil: true }))
  }
})
test('early high finishes require hands and a turn, head recoil does not substitute for either', () => {
  for (const direction of [1, -1]) {
    const p = { direction, high: true, low: false }
    assert.equal(arc(p)?.signal, 'swingArc')
    assert.ok(!arc({ ...p, noHands: true }))
    assert.ok(!arc({ ...p, turn: false }))
    assert.ok(!arc({ ...p, recoil: true }))
    assert.ok(!arc({ direction, recoil: true }))
  }
})
