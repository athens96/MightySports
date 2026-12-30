import assert from 'node:assert/strict'
import test from 'node:test'
import { groundReach } from '../engine/plays.mjs'
const pose = (i) => ({
  role: 'mound',
  ms: i * 100,
  h: 284,
  y: 236,
  joints: [
    405, 141, 478, 139, -1, -1, -1, -1, 412, 206, 472, 198, 426, 225, 452, 222, 430, 277, 451, 282, 423, 355,
    461, 359
  ]
})
const series = () => Array.from({ length: 8 }, (_, i) => pose(i))

test('a wrist by the ankle below a folded torso is a ground reach, even if the glove obscures it later', () => {
  const history = series()
  const set = history[5].joints
  set[10] = 459
  set[11] = 343
  assert.equal(groundReach(history), false)
  set[1] = 231
  set[3] = 256
  assert.equal(groundReach(history), true)
  assert.equal(groundReach(history.map((p) => ({ ...p, role: 'pitcher' }))), false)
  assert.equal(groundReach([...history, ...series().map((p) => ({ ...p, ms: p.ms + 800 }))]), false)
})

test('a cropped walk without shoulders and one inverted pose cannot constitute a mound delivery', () => {
  const leg = series().map((o) => ({
    ...o,
    y: 144,
    joints: o.joints.map((v, i) => (i < 4 ? -1 : i === 13 || i === 15 ? 52 : v))
  }))
  leg.at(-1).joints.splice(0, 4, 408, 99, 473, 104)
  assert.equal(groundReach(leg), true)
  assert.equal(groundReach([...leg.slice(0, 3), ...series().slice(3)]), false)
  assert.equal(groundReach(series()), false)
})
