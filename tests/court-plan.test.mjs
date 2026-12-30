import test from 'node:test'
import assert from 'node:assert/strict'
import { person as p, frame as f, record } from './court-helpers.mjs'
import { chronicle, inspectCourt, eventCsv, CourtHistory } from '../web/court-analysis.mjs'
import { scorePlan, planFor } from '../web/court-plan.mjs'

const group = (width) => [
  p('A1', 16, 1),
  p('A2', 20, 5),
  p('A3', 25, 4),
  p('A4', 23, width + 1),
  p('A5', 18, 8),
  p('B1', 14, 4),
  p('B2', 21, 7),
  p('B3', 23, 4),
  p('B4', 23, 11)
]
test('unknown spans are excluded and eligible court time is weighted by video seconds', () => {
  const frames = [
    f(0, group(12)),
    f(0.1, group(7)),
    f(0.4, group(7).slice(0, 2)),
    f(0.5, group(9)),
    f(2, group(7))
  ]
  for (const row of frames) row.control = 'A1'
  const plan = { ...planFor('basketball'), width: 10 }
  const result = scorePlan(frames, [], plan, 'A', 'basketball', 'singles')
  const w = result.rows.find((x) => x.key === 'width')
  assert.ok(Math.abs(w.total - 0.4) < 0.0001)
  assert.ok(Math.abs(w.ratio - 0.25) < 0.0001)
  assert.equal(w.firstMiss, 0.1)
  assert.ok(w.skip > 0)
  const without = scorePlan(frames, [], plan, 'B', 'basketball', 'singles')
  assert.equal(without.rows[0].ratio, null)
  assert.equal(without.score, null)
})

test('tennis targets respect the measured course denominator and a manually rejected course', () => {
  const frames = [f(0, []), f(0.1, [])]
  const events = ['cross', 'line', 'middle', 'cross'].map((kind, i) => ({ t: i * 0.1, kind, side: 'A' }))
  const plan = { ...planFor('tennis'), cross: 60 }
  const row = scorePlan(frames, events, plan, 'A', 'tennis', 'singles').rows.find((x) => x.key === 'cross')
  assert.equal(row.ratio, 0.5)
  assert.equal(row.target, 0.6)
  assert.equal(row.met, false)
  const excluded = scorePlan(frames, events.slice(0, 1), plan, 'A', 'tennis', 'singles').rows.find(
    (x) => x.key === 'cross'
  )
  assert.equal(excluded.ratio, 1)
  assert.equal(excluded.met, null)
})

test('streaming and replay summaries match even across blank frames and exported event timing', () => {
  const frames = [
    f(0, group(10), 'A1'),
    f(0.1, group(10), 'A1'),
    f(0.3, group(10), 'A2'),
    f(0.4, group(10), 'A2'),
    f(0.5, [], null, null, { status: 'off' })
  ]
  const d = record(frames)
  const h = new CourtHistory({ ...d, frames: [], duration: 0 })
  for (const sample of frames) h.push(sample)
  const a = inspectCourt(h, 0.4)
  assert.deepEqual(a, inspectCourt(chronicle(d), 0.4))
  assert.equal(a.coverage.samples, 4)
  assert.ok(a.plan.rows.length >= 3)
  assert.equal(a.coverage.gaps, 0)
  assert.equal(inspectCourt(h, 0.55).coverage.gaps, 1)
  const csv = eventCsv(a)
  assert.ok(csv.includes('장면(초)') && csv.includes('수집(초)') && csv.includes('패스'))
  assert.equal(inspectCourt(h, 0.4, { confirmed: true }).events.length, 0)
  assert.throws(() => h.push(frames.at(-1)))
})

test('old shared targets are understood and a team override changes the evaluation only for that side', () => {
  const d = record([f(0, group(10), 'A1'), f(0.1, group(10), 'A1')])
  d.plan = planFor('basketball', 'cut')
  d.plans = { A: planFor('basketball', 'corner') }
  const h = chronicle(d)
  assert.equal(inspectCourt(h, 1, { side: 'A' }).plan.rows[0].label, '11m 이상')
  assert.equal(inspectCourt(h, 1, { side: 'B' }).plan.rows[0].label, '8.5m 이상')
  for (const bad of [{ A: { width: [] } }, { X: { width: 10 } }, ['cut'], { B: null }]) {
    assert.throws(() => chronicle({ ...d, plans: bad }))
  }
})

test('a long review accumulates only new measured seconds without changing an earlier report', async () => {
  const { courtDemo } = await import('../web/court-demos.mjs')
  for (const [sport, mode] of [
    ['basketball', 'singles'],
    ['tennis', 'singles'],
    ['tennis', 'doubles']
  ]) {
    const d = courtDemo(sport, mode)
    const h = chronicle(d)
    let count = 0
    for (const f of h.frames) {
      const people = f.players
      Object.defineProperty(f, 'players', {
        get() {
          count++
          return people
        }
      })
    }
    const first = inspectCourt(h, 16)
    const snapshot = JSON.stringify(first)
    const prior = count
    const more = inspectCourt(h, 16.2)
    assert.ok(count - prior < prior * 0.28, 'should not scan 16 seconds again')
    assert.equal(JSON.stringify(first), snapshot)
    assert.deepEqual(more, inspectCourt(chronicle(d), 16.2))
    for (const [from, t, side, confirmed] of [
      [0, 18, 'B', false],
      [0, 20, 'B', true],
      [1, 22, 'B', false],
      [1, 16, 'A', false],
      [0, 0, 'A', false]
    ]) {
      const opts = { from, side, confirmed }
      assert.deepEqual(inspectCourt(h, t, opts), inspectCourt(chronicle(d), t, opts))
    }
  }
})

test('a growing record closes missing-ball windows only once and re-evaluates targets on change', () => {
  const input = [0, 0.2, 0.5, 0.7, 1, 1.2, 1.4, 1.7, 1.9, 2.2, 2.5].map((t) =>
    f(t, group(9), t < 0.3 || t > 1.7 ? 'A1' : null)
  )
  const d = record(input)
  const h = new CourtHistory({ ...d, frames: [], duration: 0 })
  for (const [i, sample] of input.entries()) {
    h.push(sample)
    const report = inspectCourt(h, sample.t)
    const fresh = inspectCourt(chronicle(record(input.slice(0, i + 1))), sample.t)
    assert.deepEqual(report, fresh)
  }
  assert.equal(inspectCourt(h).coverage.missing.length, 1)
  h.record.plans = { A: planFor('basketball', 'cut') }
  assert.equal(inspectCourt(h).plan.rows[0].label, '8.5m 이상')
})

function phaseRecord() {
  const d = record(Array.from({ length: 61 }, (_, i) => f(i / 10, group(i < 20 ? 9 : i < 40 ? 12 : 8), 'A1')))
  d.plans = { A: planFor('basketball', 'cut') }
  d.planChanges = [
    { side: 'A', t: 2, plan: planFor('basketball', 'corner') },
    { side: 'A', t: 4, plan: planFor('basketball', 'spread') }
  ]
  return d
}
test('plan changes are causal and compare with the previous phase under identical thresholds', () => {
  const d = phaseRecord(),
    h = chronicle(d)
  const before = inspectCourt(h, 1.9).plan
  const current = inspectCourt(h, 3.9)
  const after = inspectCourt(h, 6).plan
  assert.equal(before.config.preset, 'cut')
  assert.equal(before.previous, null)
  assert.equal(before.rows[0].ratio, 1)
  assert.equal(current.plan.since, 2)
  assert.equal(current.plan.config.preset, 'corner')
  assert.equal(current.plan.rows[0].ratio, 1)
  assert.ok(Math.abs(current.plan.rows[0].total - 1.9) < 1e-6)
  assert.equal(current.plan.previous.rows[0].ratio, 0)
  assert.equal(current.plan.previous.rows[0].label, current.plan.rows[0].label)
  assert.equal(current.plan.previous.since, 0)
  assert.equal(current.coverage.samples, 40)
  assert.equal(after.previous.since, 2)
  assert.equal(after.previous.rows[0].ratio, 1)
  assert.equal(after.rows[0].ratio, 0)
  assert.equal(inspectCourt(h, 6, { side: 'B' }).plan.since, 0)
  assert.equal(inspectCourt(h, 3.9, { from: 2.2 }).plan.previous, null)
  assert.deepEqual(inspectCourt(h, 1.9).plan, before)
})
test('a possession crossing a tactical instruction never contaminates either phase', () => {
  const h = chronicle(phaseRecord())
  const transfer = (t, known, space, v = 'keep') => ({
    t,
    known,
    kind: 'pass',
    side: 'A',
    id: 'A1',
    to: 'A2',
    verdict: v,
    pass: { arrivalSpace: space, received: known }
  })
  h.events = [
    transfer(1, 1.4, 3),
    transfer(1.8, 2, 3),
    transfer(1.9, 2.1, 3),
    transfer(2, 2.4, 1),
    transfer(2.3, 2.8, 3, 'pending'),
    transfer(2.9, 3.4, 3, 'reject')
  ]
  const a = inspectCourt(h, 3.5).plan
  assert.equal(a.rows[2].total, 2)
  assert.equal(a.rows[2].ratio, 0.5)
  assert.equal(a.previous.rows[2].total, 1)
  assert.equal(inspectCourt(h, 3.5, { confirmed: true }).plan.rows[2].ratio, 0)
})
test('a saved phase is bound to a team and a real sample, with unambiguous ordering', () => {
  for (const row of [{ side: 'Z' }, { t: 0 }, { t: 2.12 }, { t: 9 }, { t: 4 }, { t: 5 }, { plan: 42 }]) {
    const d = phaseRecord()
    Object.assign(d.planChanges[0], row)
    assert.throws(() => chronicle(d), /계획/)
  }
})
test('exported phase history keeps the original targets and only comparisons with enough evidence', async () => {
  const { planTable, planCsv } = await import('../web/court-analysis.mjs')
  const h = chronicle(phaseRecord())
  const rows = planTable(h, 'A')
  assert.deepEqual(
    rows.map((p) => [p.since, p.until, p.config.preset, p.rows[0].ratio]),
    [
      [0, 2, 'cut', 1],
      [2, 4, 'corner', 1],
      [4, 6, 'spread', 0]
    ]
  )
  assert.deepEqual(
    rows.map((p) => p.rows[0].delta),
    [null, 1, -1]
  )
  const csv = planCsv(h)
  assert.match(csv, /이전 구간/)
  assert.match(csv, /외곽 공간 확보/)
  assert.equal(csv.trim().split('\r\n').length, 1 + 4 * 3)
})
