import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { measureReturns, returnLabels, checkReturns } from './check-returns.mjs'

test('the comparison retains the 32 original windows and the one documented coordinate correction', () => {
  const file = (suffix) => new URL('../../docs/broadcast/catcher-returns' + suffix + '.csv', import.meta.url)
  const hash = (suffix) =>
    createHash('sha256')
      .update(readFileSync(file(suffix)))
      .digest('hex')
  assert.equal(hash(''), 'b00355c37f91125668688feb43e61a53129ba449127d2b1e7e090d8d88058874')
  assert.equal(hash('-review'), '2d2939c7abdd4d3625cfad01ebe006df25117a42ddab64f82518f43abf80ab2e')
  const a = returnLabels('v1'),
    b = returnLabels('v2')
  assert.deepEqual([a.length, b.length], [16, 16])
  const stats = measureReturns([], a.concat(b))
  assert.deepEqual(
    [stats.expected, stats.marked, stats.side, stats.above, stats.unmarked],
    [57, 19, 3, 4, 13]
  )
  assert.deepEqual(returnLabels('v2', true), b)
  const origin = a.find((r) => r.ms === 223000)
  assert.deepEqual(origin.points[0], { offset: 58, x: 514, y: 157 })
  origin.points[0] = { offset: 58, x: 493, y: 123 }
  assert.deepEqual(returnLabels('v1', true), a)
})

test('the frame clock never follows a later pitch estimate or snaps to a nearby white object', () => {
  const label = returnLabels('v2').find((r) => r.ms === 4442533)
  const frame = Math.round(label.ms * 0.03)
  const pitch = { kind: 'pitch', id: 1, ms: label.ms + 166 }
  const flight = {
    kind: 'return',
    signals: ['fromPlate', 'acrossInfield'],
    related: 1,
    ball: label.points.map(({ offset, x, y }, i) => ({
      ms: Math.round((frame + offset + (i === 2 ? 1 : 0)) / 0.03),
      x: x + 5 + i,
      y
    }))
  }
  const events = [pitch, flight]
  const stats = measureReturns(events, [label])
  assert.deepEqual([stats.aligned, stats.offset, stats.missing, stats.sideAligned], [1, 1, 1, 1])
  const miss = () => assert.equal(measureReturns(events, [label]).withPath, 0)
  flight.related = 2
  miss()
  flight.related = 1
  events.push({ ...pitch, id: 2 })
  miss()
  events.pop()
  pitch.ms = label.ms + 190
  miss()
  pitch.ms = label.ms
  const ungraded = measureReturns(events, [{ ms: label.ms, points: [], track: 'unmarked' }])
  assert.deepEqual([ungraded.withCenter, ungraded.marked, ungraded.ungradedPaths], [0, 0, 1])
  const d = { recording: { durationMs: 11901500 }, analysis: { vision: { events } } }
  assert.equal(checkReturns(d, 'v2').reviewed.aligned, 1)
  assert.throws(() => checkReturns(d, 'v1'))
  pitch.review = 'accept'
  assert.throws(() => checkReturns(d, 'v2'))
})
