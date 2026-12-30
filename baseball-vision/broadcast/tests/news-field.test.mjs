import { test } from 'node:test'
import assert from 'node:assert/strict'
import { measurePath, compareField } from '../public/field-checks.mjs'
import { fieldWindows } from './check-news-field.mjs'

const player = {
  subject: 'runner',
  scene: 'first',
  from: 0,
  to: 11,
  points: [
    { f: 1, x: 50, y: 40, h: 80 },
    { f: 6, x: 120, y: 40, h: 78 },
    { f: 9, x: 150, y: 60, h: 77 }
  ]
}
const ms = (f) => Math.round(f / 0.03)
const point = (n, x, y) => ({ ms: ms(n), x, y })
const events = [
  { id: 1, kind: 'run', player: [point(3, 56, 40), point(5, 119, 40)] },
  { id: 2, kind: 'run', player: [point(9, 150, 68)] }
]

test('one trajectory can end before a separate player measurement appears', () => {
  const r = measurePath(player, events)
  assert.equal(r.continuous, 2)
  assert.equal(r.path, 1)
  assert.equal(r.observed, 3)
  assert.deepEqual(
    r.rows.map((p) => p.delta),
    [2, -1, 0]
  )
  assert.deepEqual(
    r.rows.map((p) => p.actual),
    [
      [56, 40],
      [119, 40],
      [150, 68]
    ]
  )
  const c = compareField([player], [{ ...events[0], review: 'reject' }, events[1]])
  assert.equal(c.groups.runner.observed, 1)
  assert.equal(c.groups.runner.all, 0)
  assert.equal(c.rows[0].rows[0].actual, undefined)
})

test('field ball samples keep exact frames, count extra spots and ignore pitch imagery', () => {
  const w = { ...player, subject: 'ball' }
  const flight = {
    kind: 'flight',
    view: 'field',
    id: 3,
    ball: [point(1, 53, 44), point(7, 119, 40), point(9, 146, 65)]
  }
  const duplicate = { ...flight, id: 4, ball: [point(1, 50, 40)] }
  const r = measurePath(w, [...events, { ...flight, kind: 'pitch', id: 5 }, flight, duplicate])
  assert.equal(r.continuous, 1)
  assert.equal(r.observed, 1)
  assert.equal(r.extras, 2)
  assert.deepEqual(
    r.rows.map((p) => p.matched),
    [[3, 4], [], []]
  )
  assert.equal(r.rows[2].matched.length, 0)
  assert.ok(r.rows[2].error > 5)
})

test('independent pre-analysis field targets include 15 players and eight ball paths', () => {
  const windows = [12, 13].flatMap(fieldWindows)
  const totals = compareField(windows, []).groups
  assert.deepEqual(
    Object.values(totals).map((g) => g.count),
    [37, 44, 55]
  )
  assert.equal(windows.length, 23)
  for (const w of windows) {
    assert.ok(w.points.every((p, i) => p.f >= w.from && p.f <= w.to && (!i || p.f > w.points[i - 1].f)))
    assert.ok(
      w.points.every(
        (p) => p.x >= 0 && p.x < 960 && p.y >= 0 && p.y < 540 && (w.subject === 'ball' || p.h > 0)
      )
    )
  }
})
