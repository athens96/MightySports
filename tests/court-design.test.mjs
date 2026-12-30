import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chronicle } from '../web/court-analysis.mjs'
import { readCourt } from '../web/court-schema.mjs'
import { record, frame, person } from './court-helpers.mjs'
import * as plans from '../web/court-plan.mjs'

function drill(sport = 'basketball') {
  const d = record(
    Array.from({ length: 21 }, (_, i) =>
      frame(i / 10, [person('A1', 4 + i / 10, 5), person('A2', 7, 6), person('B1', 8, 4)])
    ),
    sport
  )
  if (sport === 'tennis') d.config.match = 'doubles'
  const design = {
    t: 0.5,
    side: 'A',
    seconds: 1,
    radius: 0.5,
    note: '복귀할 곳',
    targets: [
      { id: 'A1', x: 5.5, y: 5 },
      { id: 'A2', x: 9, y: 7 }
    ]
  }
  return { d, design }
}

for (const sport of ['basketball', 'tennis']) {
  test(sport + ' · only players explicitly assigned on the 2D board are graded, at the planned moment', () => {
    const { d, design } = drill(sport)
    const observations = JSON.stringify(d.frames)
    plans.putDesign(d, design)
    const h = chronicle(readCourt(JSON.stringify(d)))
    assert.deepEqual(plans.reviewDesigns(h, { until: 0.49 }), [])
    const [active] = plans.reviewDesigns(h, { until: 1.2 })
    assert.equal(active.status, 'open')
    assert.equal(active.hit, null)
    assert.ok(Math.abs(active.rows[0].distance - 0.3) < 0.0001)
    assert.equal(active.rows[0].met, null)
    const [full] = plans.reviewDesigns(h)
    assert.equal(full.status, 'ready')
    assert.equal(full.total, 2)
    assert.equal(full.hit, 1)
    assert.equal(full.rows[0].distance, 0)
    assert.equal(full.rows[1].met, false)
    assert.equal(full.at, 1.5)
    assert.equal(JSON.stringify(h.record.frames), observations)
    assert.deepEqual(h.events, chronicle(drill(sport).d).events)
    assert.deepEqual(plans.reviewDesigns(h, { side: 'B' }), [])
    const [late] = plans.reviewDesigns(h, { until: 1.5 })
    assert.deepEqual(late, full)
  })
}
test('a camera change or a ruled-out frame suspends grading and an absent player does not count as a miss', () => {
  for (const interrupt of ['cut', 'missing', 'switch', 'excluded', 'short']) {
    const { d, design } = drill()
    if (interrupt === 'cut') d.frames[8].scene++
    if (interrupt === 'excluded') d.edits.push({ type: 'ignore', t: 0.7, end: 0.9 })
    if (interrupt === 'missing') d.frames[15].players.shift()
    if (interrupt === 'switch') d.edits.push({ type: 'team', id: 'A1', side: 'B' })
    if (interrupt === 'short') d.frames.splice(12)
    plans.putDesign(d, design)
    const [result] = plans.reviewDesigns(chronicle(readCourt(d)))
    if (interrupt === 'missing' || interrupt === 'switch') {
      assert.equal(result.total, 1)
      assert.equal(result.hit, 0)
      assert.equal(result.rows[0].met, null)
    } else {
      assert.equal(result.hit, null)
      assert.notEqual(result.status, 'ready')
    }
  }
})
test('updating one team never alters the other, overlapping assignments end with the next plan for that side', () => {
  const { d, design } = drill()
  plans.putDesign(d, design)
  plans.putDesign(d, { ...design, side: 'B', targets: [{ id: 'B1', x: 8, y: 4 }] })
  plans.putDesign(d, { ...design, note: '덮어쓰기' })
  plans.putDesign(d, { ...design, t: 1 })
  assert.equal(d.designs.length, 3)
  const h = chronicle(d)
  assert.equal(plans.reviewDesigns(h, { side: 'A', until: 0.9 })[0].status, 'open')
  const [a, b] = plans.reviewDesigns(h, { side: 'A' })
  assert.equal(a.status, 'replaced')
  assert.equal(a.note, '덮어쓰기')
  assert.equal(b.hit, 1)
  assert.equal(plans.reviewDesigns(h, { side: 'B' })[0].hit, 1)
})
test('portable records validate target coordinates, player identifiers, windows and team/time uniqueness', () => {
  const { d, design } = drill('tennis')
  for (const invalid of [
    { seconds: 0 },
    { t: 0.45 },
    { radius: NaN },
    { side: '?' },
    { targets: [] },
    { note: 'x'.repeat(241) },
    { targets: [{ id: '<p>', x: 3, y: 4 }] },
    { targets: [{ id: 'A1', x: -12, y: 5 }] },
    { targets: [design.targets[0], design.targets[0]] }
  ])
    assert.throws(() => readCourt({ ...d, designs: [{ ...design, ...invalid }] }), /배치/)
  assert.throws(() => readCourt({ ...d, designs: [design, design] }), /배치/)
})

test('the plans sheet includes each assigned target, its deadline and observed distance within the requested time range', async () => {
  const { d, design } = drill()
  const { planCsv } = await import('../web/court-analysis.mjs')
  plans.putDesign(d, { ...design, note: '=A1+1' })
  const h = chronicle(d)
  const csv = (until) => planCsv(h, { until })
  assert.doesNotMatch(csv(0.49), /선수 배치|=A1/)
  const active = csv(1.2)
    .split('\r\n')
    .filter((l) => l.includes('선수 배치'))
  assert.equal(active.length, 2)
  assert.ok(active.every((l) => l.includes('관측 중') && l.includes("'=A1+1")))
  const lines = csv(1.6).trim().split('\r\n')
  assert.match(lines[0], /선수 번호.*목표 X.*목표 Y.*반경.*거리.*메모/)
  const [first, second] = lines.filter((l) => l.includes('선수 배치'))
  assert.match(first, /"도달".*"A1".*"5.500","5.000","0.500","0.000"/)
  assert.match(second, /"미달".*"A2"/)
  assert.ok(lines.every((l) => l.split('","').length === lines[0].split('","').length))
})

test('a goal after the last frame is pending only while recording, no late distance becomes a miss', async () => {
  const { design, d } = drill()
  plans.putDesign(d, { ...design, seconds: 3 })
  const h = chronicle(d)
  const { planCsv } = await import('../web/court-analysis.mjs')
  const { buildSummary } = await import('../web/court-summary.mjs')
  const { designResult } = await import('../web/court-design.mjs')
  const [done] = plans.reviewDesigns(h)
  assert.equal(done.status, 'short')
  assert.equal(done.total, 0)
  assert.equal(done.hit, null)
  assert.ok(done.rows.every((q) => q.distance == null && q.met == null))
  assert.match(designResult(done), /목표 시각 전 기록 종료/)
  assert.match(planCsv(h), /목표 시각 전 기록 종료/)
  assert.equal(buildSummary(d, h).teams[0].designs[0].status, 'short')
  for (const scope of [{ until: d.duration - 0.2 }, { until: d.duration, collecting: true }]) {
    assert.equal(plans.reviewDesigns(h, scope)[0].status, 'open')
    assert.equal(buildSummary(d, h, undefined, scope).teams[0].designs[0].status, 'open')
    assert.match(planCsv(h, scope), /관측 중/)
  }
})

test('a partially visible formation reports how many assignments were held separately', async () => {
  const { design, d } = drill('tennis')
  d.frames[15].players.splice(1, 1)
  plans.putDesign(d, design)
  const [result] = plans.reviewDesigns(chronicle(d))
  const { designResult } = await import('../web/court-design.mjs')
  assert.equal(result.total, 1)
  assert.equal(result.hit, 1)
  assert.match(designResult(result), /1 \/ 1명 도달.*1명 보류/)
})
