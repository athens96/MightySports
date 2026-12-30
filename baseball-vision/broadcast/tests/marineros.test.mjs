import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { identify } from '../public/lineup.mjs'
import { gameData, action } from './game-fixture.mjs'
import { marinerosLabels, measureMarineros, checkRecording } from './check-marineros.mjs'
const profile = JSON.parse(
  readFileSync(new URL('../../docs/broadcast/marineros-profile.json', import.meta.url))
)

test('the first inning and later innings are disjoint and exclude hidden pitches from timing', () => {
  const a = marinerosLabels('opening'),
    h = marinerosLabels(),
    w = marinerosLabels('whole')
  assert.equal(a.checks.toMs + 1, h.checks.fromMs)
  assert.deepEqual(w.pitches, [...a.pitches, ...h.pitches])
  assert.equal(a.pitches.length, 47)
  assert.equal(h.pitches.length, 241)
  assert.deepEqual(
    h.hidden.map((r) => r.no),
    [64, 205, 237, 243]
  )
  assert.ok(h.hidden.every((x) => !h.checks.marks.some((y) => x.ms === y.ms)))
  assert.deepEqual(
    ['swing', 'take', 'partial', 'bunt'].map((k) => h.pitches.filter((r) => r.action === k).length),
    [93, 143, 3, 2]
  )
  assert.equal(h.checks.centers.length, 144)
  assert.equal(w.checks.centers.length, 207)
  assert.equal(new Set(h.checks.centers.map((r) => r.pitchMs)).size, 48)
  assert.throws(() => marinerosLabels('extra'))
  assert.throws(() => marinerosLabels('whole', 'latest'))
  assert.throws(() => checkRecording(gameData()), /검토 전/)
})
test('preserve pre-detection marks and keep later coordinate reviews on the same frames', () => {
  const a = marinerosLabels('holdout', 'original')
  const b = marinerosLabels('holdout', 'blind')
  const c = marinerosLabels('holdout', 'reviewed')
  const pick = (x) => x.pitches.find((r) => r.no === 159).ms
  assert.equal(pick(a), 8180050)
  assert.equal(pick(b), 8180450)
  assert.deepEqual(
    c.pitches.flatMap((r, i) => (r.action !== b.pitches[i].action ? [[r.no, r.action]] : [])),
    [
      [77, 'bunt'],
      [97, 'bunt'],
      [125, 'partial'],
      [228, 'swing']
    ]
  )
  const points = (x) => x.checks.centers.map((p) => p.ms)
  assert.deepEqual(points(a), points(b))
  assert.deepEqual(points(b), points(c))
  const changed = b.checks.centers.filter((p, i) => {
    const r = c.checks.centers[i]
    return p.x !== r.x || p.y !== r.y
  })
  assert.deepEqual(
    changed.map((r) => Math.round(r.ms * 0.03)),
    [197408, 215065, 265175, 308164, 321465]
  )
  assert.deepEqual(
    a.checks.centers.map((r) => r.x),
    b.checks.centers.map((r) => r.x)
  )
  assert.deepEqual(
    a.checks.centers.map((r) => r.y),
    b.checks.centers.map((r) => r.y)
  )
})
test('a shared team number is ambiguous until the caption distinguishes the hitter', () => {
  const b = { side: 'home', batterNo: '23' }
  assert.equal(identify(profile.lineup, b).batter, 'Lazaro Alonso')
  assert.equal(identify(profile.lineup, { ...b, batterNo: '41' }).batter, 'Yefri Pérez')
  const duplicate = profile.lineup.map((p) => (p.name === 'Yefri Pérez' ? { ...p, no: '23' } : p))
  const unknown = identify(duplicate, b)
  assert.equal(unknown.batter, '')
  assert.equal(unknown.ambiguous, true)
  for (const batter of ['Yefri Pérez', 'Lazaro Alonso']) {
    const m = identify(duplicate, { ...b, batter })
    assert.equal(m.no, '23')
    assert.equal(m.ambiguous, false)
  }
})
test('a duplicate is not a second pitch and only matching frames can earn location credit', () => {
  const { pitches, checks } = marinerosLabels()
  const r = pitches[2],
    ms = r.ms
  const e = action(1, ms),
    d = gameData()
  e.player = [{ ms }]
  e.platePlayers = { batter: [{ ms }], catcher: [{ ms }] }
  const [a, b, c] = checks.centers
  e.ball = [a, { ...b, ms: b.ms + 1 }, { ...c, x: c.x + 6 }]
  const repeat = action(2, ms + 100),
    noise = action(3, ms + 1000),
    before = action(4, checks.fromMs - 1),
    held = action(5, ms + 5000)
  d.sourceMs = ms + 6000
  d.analysis.vision.events = [before, e, repeat, action(6, ms + 240, 'swing', 1), noise, held]
  const prior = { side: r.side, batter: r.batter, no: r.batterNo, pitcher: r.pitcher, pitcherNo: r.pitcherNo }
  const active = [e, repeat, noise].map((a) => ({ actions: [a], id: a.id, prior, identity: prior }))
  const g = { groups: [{ pitches: active }] }
  const out = () => measureMarineros(d, 'holdout', 'blind', g)
  const report = out()
  assert.equal(report.accepted.found, 1)
  assert.equal(report.accepted.missed, 2)
  assert.equal(report.accepted.duplicated, 1)
  assert.equal(report.accepted.extra, 1)
  assert.equal(report.original.extra, 2)
  assert.equal(report.accepted.pending, 238)
  assert.equal(report.centers.expected, 3)
  assert.equal(report.centers.measured, 2)
  assert.equal(report.centers.aligned, 1)
  assert.equal(report.triplets, 1)
  assert.equal(report.swings.take.detected, 1)
  assert.equal(report.direct.both, 1)
  assert.deepEqual(report.wrong, [])
  active[0].linked = { ...prior, missing: ['pitcher'] }
  assert.equal(out().linked.both, 1)
  active[0].linked = { ...prior, missing: ['pitcher'], pitcherNo: '999' }
  assert.deepEqual(
    out().wrong.map((r) => r.role),
    ['pitcher']
  )
  active[0].linked = { ...prior, missing: [], fromNumber: true, pitcherFromNumber: true }
  assert.deepEqual(out().direct, { batter: 0, pitcher: 0, both: 0 })
  assert.equal(d.analysis.pitchChecks, undefined)
})
