import assert from 'node:assert/strict'
import test from 'node:test'
import { fieldCutAfterPitch } from '../engine/plays.mjs'

test('a wider field with a similar brightness still needs a sudden stationary change in ground area', () => {
  const p = { kind: 'pitch', ms: 500, view: 'plate', ball: [1, 2, 3, 4], platePlayers: { batter: [1] } }
  const last = { grass: 0.19, clay: 0.18, field: true }
  const f = { ms: 1810, grass: 0.46, clay: 0.15, field: true, delta: 22, moving: 0.49, dx: 0, dy: 0 }
  const steady = [0, 2, 2, 1]
  assert.ok(fieldCutAfterPitch(f, p, steady, last))
  assert.ok(!fieldCutAfterPitch(f, p, steady))
  for (const change of [{ dx: 1 }, { dy: -3 }, { gap: true }, { moving: 0.31 }, { delta: 17 }])
    assert.ok(!fieldCutAfterPitch({ ...f, ...change }, p, steady, last))
  for (const change of [{ field: false }, { grass: 0.31 }, { clay: 0.4 }])
    assert.ok(!fieldCutAfterPitch(f, p, steady, { ...last, ...change }))
  assert.ok(!fieldCutAfterPitch(f, p, [0, 5, 12, 10], last))
})

test('an abrupt wide shot after release survives the hitter leaving the original layout', () => {
  const f = { ms: 1840, field: true, grass: 0.3, clay: 0.16, delta: 33, moving: 0.64, dx: 0, dy: 0 }
  const p = { ms: 500, kind: 'pitch', view: 'plate', ball: [1, 2, 3, 4], platePlayers: { batter: [1] } }
  const steady = [13, 1, 1, 2, 2]
  assert.ok(fieldCutAfterPitch(f, p, steady))
  for (const patch of [
    { ms: 1080 },
    { ms: 3100 },
    { field: false },
    { gap: true },
    { moundLayout: {} },
    { moving: 0.3 },
    { dx: 10 },
    { delta: 6 },
    { grass: 0 }
  ]) {
    assert.ok(!fieldCutAfterPitch({ ...f, ...patch }, p, steady))
  }
  for (const patch of [{ kind: 'repeat' }, { ball: [] }, { platePlayers: null }, { view: 'field' }]) {
    assert.ok(!fieldCutAfterPitch(f, { ...p, ...patch }, steady))
  }
  assert.ok(!fieldCutAfterPitch(f, p, [1, 1, 2]))
  assert.ok(!fieldCutAfterPitch(f, p, [1, 1, 12, 6]))
})
