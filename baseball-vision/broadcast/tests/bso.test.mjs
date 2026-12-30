import test from 'node:test'
import assert from 'node:assert/strict'
import { checkBso, bsoLabels } from './check-bso.mjs'
import { league, marineros } from '../public/recorded-clips.mjs'
import { readMeasurement } from '../public/analysis.mjs'
import { indexReport } from '../public/time-index.mjs'

test('count labels include unreadable frames and compare against confirmation time, not a later corrected state', async () => {
  for (const [name, sample, pitches, counts, bases] of [
    ['lmbp', league, 274, 263, 262],
    ['marineros', marineros, 288, 264, 264]
  ]) {
    const labels = bsoLabels(name)
    assert.equal(labels.length, pitches)
    assert.equal(labels.filter((a) => a.values != null).length, counts)
    assert.equal(labels.filter((a) => a.bases != null).length, bases)
    const d = await readMeasurement(sample, false)
    const result = checkBso(d, name)
    for (const row of [result, result.bases]) {
      assert.equal(row.marked, row.exact + row.missing.length + row.different.length)
      assert.deepEqual(row.different, [])
      assert.deepEqual(row.extra, [])
      assert.ok(row.confirmedLater.every((n) => row.missing.includes(n)))
    }
    const idx = indexReport(d)
    for (const n of result.confirmedLater) assert.ok(idx.at(labels[n - 1].at).counts == null)
  }
})

test('a visible zero is different from a missing lamp and a wrong baserunner is reported independently', () => {
  const a = bsoLabels('marineros')[0]
  const d = {
    spans: [{ start: a.at, end: a.at + 200, kind: 'active', event: 0, countIndex: 0 }],
    events: [{ confirmed: a.at, away: 0, home: 0, inning: 1 }],
    counts: [{ at: a.at - 500, confirmed: a.at, event: 0, values: [0, 0, 0] }],
    graphics: [{ field: 'bases', value: 1, at: a.at - 500, confirmed: a.at, end: a.at + 200 }]
  }
  const result = checkBso(d, 'marineros')
  assert.equal(result.exact, 1)
  assert.deepEqual(result.bases.different, [[1, 0, 1]])
  assert.equal(result.bases.exact, 0)
  d.spans[0].countIndex = null
  assert.equal(checkBso(d, 'marineros').exact, 0)
})
