import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { sameDelivery, samePlateReplay, PlayDetector } from '../engine/plays.mjs'
import { inspectField, width, height } from '../engine/field.mjs'
import { mayReference } from './may-reference.mjs'

function sequence(slow = false) {
  return Array.from({ length: slow ? 13 : 11 }, (_, i) => {
    const k = slow ? 10 - Math.round(((12 - i) * 10) / 12) : i
    const p = Array.from({ length: 96 }, (_, j) => (j % 4 === 0 ? -50 : 50))
    p[2 * k] += 72
    p[2 * k + 1] -= 76
    p[50 + k] -= 39
    if (slow) p[90] += 35
    return p
  })
}

test('replays need several matching phases of movement and can change caption and playback speed', () => {
  const a = sequence(),
    b = sequence(true)
  assert.ok(sameDelivery(b, a))
  assert.equal(sameDelivery(b.slice(1), a), false)
  assert.equal(sameDelivery(b, a.slice().reverse()), false)
  assert.equal(sameDelivery(b, Array(13).fill(a[2])), false)
  assert.equal(sameDelivery(Array(13).fill(b[1]), a), false)
  const changed = b.map((p) => p.slice())
  for (let i = 3; i <= 11; i++) changed[i][80 + (i % 5)] += 180
  assert.equal(sameDelivery(changed, a), false)
})

test('a later replay can drop its score strip but needs both the same measured arc and the same movement', () => {
  const scene = (k) =>
    Array.from({ length: 336 }, (_, i) => {
      const stationary = 55 * Math.cos(i * 0.773)
      const moving =
        i % 24 >= 6 && i % 24 < 17 && i >= 72 && i < 240 ? 24 * Math.sin(k * 0.92 + i * 1.088) : 0
      return stationary + moving
    })
  const original = Array.from({ length: 24 }, (_, i) => scene(i))
  const replay = Array.from({ length: 25 }, (_, i) =>
    scene(2 + Math.round(i * 0.75)).map((v, j) => (j < 60 ? v + 87 : v))
  )
  const path = Array.from({ length: 8 }, (_, i) => ({ x: 475 + i * 2, y: 186 + Math.abs(i - 2) * 3 }))
  const matches = (b, ball = path) => samePlateReplay(b, original, ball, path)
  assert.equal(matches(replay), true)
  assert.equal(matches(replay.slice(1)), false)
  assert.equal(
    samePlateReplay(
      Array.from({ length: 25 }, (_, i) => scene(i)),
      [...original, scene(24)],
      path,
      path
    ),
    false
  )
  assert.equal(matches(replay, path.slice(0, 6)), false)
  assert.equal(
    matches(
      replay,
      path.map(({ x, y }) => ({ x: x + 50, y }))
    ),
    false
  )
  assert.equal(matches(replay, Array(8).fill(path[0])), false)
  assert.equal(matches(replay, path.toReversed()), false)
  assert.equal(matches(replay.toReversed()), false)
  assert.equal(matches(Array(25).fill(replay[0])), false)
  assert.equal(
    matches(replay.map((v, k) => v.map((n, j) => (j % 24 === 11 ? n + 145 * Math.cos(k + j) : n)))),
    false
  )
})

test('a cut starts a new motion window. A blocked frame also breaks the replay link', () => {
  const d = new PlayDetector()
  const phases = sequence()
  d.lastPitch = { event: { ms: 1000, id: 1 }, phases }
  d.deliveryPhases = phases
  d.breakShot()
  assert.equal(d.deliveryPhases.length, 0)
  assert.equal(d.lastPitch.phases, phases)
  d.block(2013, 'ad')
  assert.equal(d.lastPitch, null)
  assert.deepEqual(d.deliveryPhases, [])
})

test('a caption over the shaded infield still leaves three distinct strips visible', () => {
  const c = createCanvas(width, height).getContext('2d')
  const stripe = (color, y, h) => {
    c.fillStyle = color
    c.fillRect(0, y, width, h)
  }
  stripe('#21314d', 0, height)
  stripe('#507070', 340, 24)
  stripe('#916868', 372, 32)
  stripe('#5c8663', 411, 16)
  stripe('#f2f2f6', 429, 60)
  const sample = () => inspectField(c.getImageData(0, 0, width, height).data)
  assert.equal(sample().plateBands, true)
  assert.equal(sample().field, true)
  stripe('#21314d', 411, 16)
  assert.equal(sample().plateBands, false)
  stripe('#5c8663', 230, 16)
  assert.equal(sample().plateBands, false)
})

test('the May reference puts visible ball centers and repeats on the same clock without counting replays', () => {
  for (const [n, total, expected, repeat] of [
    [5, 13, 39, 2],
    [6, 5, 14, 0]
  ]) {
    const { pitches, checks } = mayReference(n)
    assert.equal(pitches.length, total)
    assert.equal(checks.marks.filter((m) => m.kind === 'repeat').length, repeat)
    assert.equal(checks.centers.length, expected)
    assert.ok(pitches.every((q) => q.action === 'swing'))
  }
  assert.throws(() => mayReference(7))
})
