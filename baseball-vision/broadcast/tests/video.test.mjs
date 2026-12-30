import assert from 'node:assert/strict'
import test from 'node:test'
import { examplePath, verify } from '../verify.mjs'
import { answerSheet, demo } from '../public/demo.mjs'

test('decode the complete compressed video, exclude two ad breaks, blackout and replay', async () => {
  const report = await verify(examplePath, { boxes: demo, referenceMs: 3500 }, answerSheet)
  assert.deepEqual(report.events.map(e => [e.at, e.away, e.home, e.inning]), [
    [2500, 2, 2, 7], [6000, 3, 2, 7], [12500, 3, 2, 8], [18000, 3, 4, 8], [21000, 3, 4, 9]
  ])
  assert.equal(report.checks.length, 5)
  assert.ok(report.checks.every(c => c.result === 'match'))
  assert.deepEqual(report.counts.map(c => [c.at, ...c.values]), [
    [2500, 0, 1, 1], [4500, 1, 1, 1], [6000, 0, 0, 1], [12500, 1, 1, 0],
    [16500, 2, 1, 1], [18000, 0, 0, 1], [21000, 0, 0, 0]
  ])
  assert.deepEqual(report.spans.filter(s => s.kind === 'absent').map(s => [s.start, s.end]),
    [[0, 2500], [9000, 11500]])
  assert.ok(report.spans.some(s => s.kind === 'black' && s.start === 11500 && s.end === 12500))
  assert.ok(report.spans.some(s => s.kind === 'review' && s.start === 16000))
  assert.ok(report.activeMs > 10000 && report.activeMs < 18000)
})
