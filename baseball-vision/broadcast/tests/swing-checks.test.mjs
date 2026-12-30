import test from 'node:test'
import assert from 'node:assert/strict'
import { checkSwings, checkClipSwings } from './swing-checks.mjs'

const table = ['swing', 'take', 'swing', 'partial', 'bunt'].map((action, i) => ({
  ms: 1000 + 5000 * i,
  action
}))
const comparison = {
  rows: table.map((r, i) => ({ ms: r.ms, kind: 'pitch', pitchId: i + 1, status: i === 2 ? 'miss' : 'found' }))
}
const hit = (related, ms) => ({ kind: 'swing', related, ms })
test('held bats have their own misses, extra calls and duplicates apart from swings', () => {
  const hold = (id, ms) => ({ kind: 'bunt', related: id, ms, bat: Array(6).fill({}) })
  const r = checkSwings(
    [hold(5, 21200), hold(5, 21300), hold(3, 11200), hold(1, 1100), { ...hold(2, 6200), review: 'reject' }],
    comparison,
    table
  )
  assert.equal(r.bunt.detected, 0)
  assert.deepEqual(r.posture, {
    detected: 1,
    missed: [],
    extra: [1000],
    duplicate: [21000],
    unmatched: [11200]
  })
  assert.deepEqual(checkSwings([], comparison, table).posture.missed, [21000])
})
test('the swing audit follows the linked pitch, with no credit for extras, a second signal or a missing pitch', () => {
  const events = [
    hit(1, 1450),
    hit(1, 1575),
    hit(2, 6500),
    hit(3, 11500),
    hit(4, 16400),
    { ...hit(5, 21400), review: 'reject' },
    hit(6, 35000)
  ]
  const checked = checkSwings(events, comparison, table)
  assert.deepEqual(checked.swing, { marked: 2, detected: 1, noPitch: 1 })
  assert.deepEqual(checked.take, { marked: 1, detected: 1, noPitch: 0 })
  assert.deepEqual(checked.partial, { marked: 1, detected: 1, noPitch: 0 })
  assert.deepEqual(checked.bunt, { marked: 1, detected: 0, noPitch: 0 })
  assert.deepEqual(checked.missed, [11000])
  assert.deepEqual(checked.extra, [6000])
  assert.deepEqual(checked.unmatched, [11500])
  assert.deepEqual(checked.duplicate, [1000])
})
test('a late-inning comparison can use part of the label table but must reject conflicting or unknown actions', () => {
  const one = { rows: comparison.rows.slice(3) }
  assert.equal(checkSwings([], one, table).swing.marked, 0)
  for (const invalid of [table.slice(0, 3), [...table, table[3]], [...table, { ms: 30000, action: 'run' }]])
    assert.throws(() => checkSwings([], one, invalid))
  assert.throws(() => checkClipSwings({ sourceType: 'other', scorecard: { quality: { comparison } } }))
})
