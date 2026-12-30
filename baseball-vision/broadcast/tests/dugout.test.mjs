import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseArchive, manualPlay, revisePlay } from '../public/analysis.mjs'
import { watchExamples } from '../public/watch-examples.mjs'
import { exampleRecord, planAt, setPlan, comparePlans, playsKnownBy } from '../public/dugout.mjs'

const example = (source = 'practice') => exampleRecord(watchExamples[source], source)
const goal = (o = {}) => ({
  ms: 0,
  side: 'home',
  kind: 'start',
  target: 80,
  limitMs: 300,
  note: '한 박자 빨리',
  ...o
})
const review = (d, ms = Infinity) => comparePlans(d, ms).rows
const plate = (code, ms, side = 'home') =>
  manualPlay({ code, side, inning: 1, batter: '타자', pitcher: '투수' }, ms)

test('practice replay grades the measured swing and first step only when both were observed', () => {
  const d = example()
  setPlan(d.analysis, goal())
  assert.equal(review(d, 6099)[0].n, 0)
  const [row] = review(d, 6100)
  assert.equal(row.n, 1)
  assert.equal(row.ok, 1)
  assert.equal(row.candidates, 1)
  assert.equal(row.rate, 100)
  assert.equal(row.met, true)
  assert.equal(row.items[0].ms, 4100)
  assert.equal(row.items[0].duration, 300)
  assert.match(row.items[0].label, /0.30초/)
  setPlan(d.analysis, goal({ limitMs: 250 }))
  assert.equal(review(d)[0].met, false)
  assert.equal(review(d)[0].ok, 0)
  for (const e of d.analysis.vision.events) e.review = 'accept'
  assert.equal(review(d)[0].candidates, 0)
  d.analysis.vision.events[2].review = 'reject'
  assert.equal(review(d)[0].met, null)
  assert.equal(watchExamples.practice.actions[2].review, undefined)
})

test('untagged shots stay neutral, plan changes do not shift attribution and no pairing over an ad', () => {
  const d = example('batting')
  setPlan(d.analysis, goal())
  assert.equal(review(d)[0].n, 0)
  setPlan(d.analysis, goal({ side: 'both' }))
  setPlan(d.analysis, goal({ side: 'both', ms: 4300, kind: 'bunt' }))
  assert.equal(review(d, 4099).length, 2)
  assert.equal(planAt(d.analysis, 'both', 4299).kind, 'start')
  assert.equal(planAt(d.analysis, 'both', 4300).kind, 'bunt')
  assert.deepEqual(
    review(d)
      .filter((r) => r.plan.side === 'both')
      .map((r) => r.n),
    [1, 0]
  )
  d.spans = [{ kind: 'advert', start: 4320, end: 4340 }]
  assert.equal(
    review(d).reduce((n, r) => n + r.n, 0),
    0
  )
})

test('defensive coverage belongs to the fielding team, incomplete relationships are ungraded', () => {
  const d = example()
  const events = d.analysis.vision.events
  const run = events[2],
    cover = events[3]
  run.signals = ['towardSecond']
  cover.signals = ['coverSecond']
  setPlan(d.analysis, goal({ kind: 'cover', limitMs: 500 }))
  setPlan(d.analysis, goal({ kind: 'cover', limitMs: 600, side: 'away' }))
  const bySide = (side) => review(d).find((r) => r.plan.side === side)
  assert.equal(bySide('home').n, 0)
  assert.equal(bySide('away').ok, 1)
  cover.signals = []
  assert.equal(bySide('away').met, null)
})

test('direct outcomes use the review clock, ongoing plays never enter the plate denominator', () => {
  const d = example(),
    a = d.analysis
  const hit = plate('2B', 2700),
    out = plate('K', 2700),
    running = plate('SB', 1480)
  revisePlay(a, null, hit, 2800)
  revisePlay(a, null, running, 3200)
  revisePlay(a, hit, out, 6000)
  revisePlay(a, null, plate('HBP', 6100), 6200)
  setPlan(a, goal({ kind: 'extra' }))
  setPlan(a, goal({ side: 'away', kind: 'control', target: 60 }))
  assert.deepEqual(playsKnownBy(a, 2799), [])
  assert.equal(review(d, 3300).find((r) => r.plan.side === 'home').rate, 100)
  assert.equal(review(d, 6000).find((r) => r.plan.side === 'home').rate, 0)
  const defense = review(d).find((r) => r.plan.side === 'away')
  assert.deepEqual([defense.n, defense.ok, defense.rate, defense.met], [2, 1, 50, false])
  setPlan(a, goal({ kind: 'steal' }))
  assert.equal(review(d).find((r) => r.plan.side === 'home').n, 1)
  setPlan(a, goal({ kind: 'reach' }))
  assert.equal(review(d).find((r) => r.plan.side === 'home').rate, 50)
})

test('plans survive archive round-trips with safe fields, ordered boundaries and validated values', () => {
  const d = example()
  setPlan(d.analysis, goal({ ms: 6000, kind: 'stop' }))
  setPlan(d.analysis, goal())
  const read = () => parseArchive(JSON.stringify(d))
  assert.deepEqual(read().analysis.plans, d.analysis.plans)
  assert.equal(planAt(d.analysis, 'home', 6100), null)
  assert.equal(review(d).length, 1)
  assert.equal(review(d)[0].end, 6000)
  for (const bad of [
    { side: '__proto__' },
    { kind: 'constructor' },
    { ms: -1 },
    { target: 101 },
    { target: 1.5 },
    { limitMs: 0 },
    { note: 'a'.repeat(161) }
  ]) {
    d.analysis.plans = [goal(bad)]
    assert.throws(read, /작전/)
  }
  d.analysis.plans = [goal(), goal()]
  assert.throws(read, /작전/)
})

test('baseball placement uses bounded field coordinates and does not change measured grades', async () => {
  const { defensePositions, clampFielder, fieldRoles } = await import('../public/defense-map.mjs')
  const d = example()
  const before = d.analysis.vision.events.length
  for (const preset of ['normal', 'in', 'deep', 'left', 'right']) {
    const field = defensePositions(preset)
    assert.equal(field.length, 7)
    assert.deepEqual(
      field.map((p) => p.role),
      Object.keys(fieldRoles)
    )
    setPlan(d.analysis, goal({ field }))
    const saved = parseArchive(JSON.stringify(d))
    assert.deepEqual(saved.analysis.plans[0].field, field)
    assert.equal(review(saved)[0].ok, 1)
    assert.equal(saved.analysis.vision.events.length, before)
  }
  const field = defensePositions('normal')
  for (const [x, z] of [
    [0, -50],
    [8, 127],
    [-61, 80.7],
    [100, 100],
    [44, 4],
    [0, 800],
    [-300, 50]
  ]) {
    const p = clampFielder({ x, z })
    assert.ok(p.z >= Math.abs(p.x) - 0.01 && Math.hypot(p.x, p.z) < 117)
    field[0] = { ...field[0], ...p }
    assert.doesNotThrow(() => setPlan(d.analysis, goal({ field })))
  }
  for (const bad of [
    null,
    [],
    [field[1], ...field.slice(1)],
    [{ ...field[0], role: 'pitcher' }, ...field.slice(1)],
    [{ ...field[0], z: 600 }, ...field.slice(1)]
  ]) {
    const old = structuredClone(d.analysis.plans)
    assert.throws(() => setPlan(d.analysis, goal({ field: bad })), /배치/)
    assert.deepEqual(d.analysis.plans, old)
  }
})
