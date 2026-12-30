import test from 'node:test'
import assert from 'node:assert/strict'
import { RecordBook } from '../public/record.mjs'
import { emptyVision } from '../public/observations.mjs'
import { deriveGame, scorecard } from '../public/game.mjs'
import { collection, collectionStops, collectionMotions } from '../public/collection.mjs'
import { loadTool } from './dom-fixture.mjs'
import { action, feed, dataFor } from './game-fixture.mjs'

// Simulate a called strike before the first throw, two outs and a runner
// on second. Only the visible throws may count, even when the board jumps.
function sample(delta = 1, patch = {}) {
  const b = new RecordBook()
  const feedCount = (from, to, strikes, pitchTally, extra = {}) =>
    feed(b, from, to, { counts: [0, strikes, 2], graphics: { pitchTally, bases: 2, ...extra } })
  feedCount(0, 3500, 0, 28)
  feedCount(3500, 5000, 1, 28)
  feedCount(5000, 6500, 1, 28, patch)
  feedCount(6500, 10000, 1, 28)
  feedCount(10000, 11500, 2, 28)
  feedCount(11500, 17000, 2, 28 + delta)
  feedCount(17000, 18500, 2, 29 + delta, { call: 'K' })
  const v = emptyVision()
  v.stats.frames = 555
  v.events = [action(1, 8300), action(2, 15700)]
  return dataFor(b, v)
}

test('a strike recorded before the first delivery is never charged as a third pitch', () => {
  const d = sample(),
    g = deriveGame(d)
  const s = scorecard(d, g)
  assert.equal(s.quality.retained, 2)
  const first = s.quality.countAudit.unmatched[0]
  assert.equal(first.known, 4000)
  assert.deepEqual(first.followTally, { known: 12000, ms: 8300, pitchId: 1, from: 28, value: 29 })
  assert.equal(g.countSteps[1].pitchId, 1)
  assert.equal(g.pitchCounts.length, 1)
  assert.deepEqual(g.pitchCounts[0].before, [0, 1, 2])
  assert.equal(g.groups[0].draft.code, 'K')
  assert.equal(g.auto.length, 0) // no side change in this sample
  const frames = collection(d),
    checks = collectionStops(frames).tallyChecks.map((i) => frames[i])
  assert.equal(checks.length, 1)
  const f = checks[0]
  assert.equal(f.known, 12000)
  assert.match(f.items.find((i) => i.followTally).text, /추가 투구 근거 없음/)
  assert.equal(f.counts.pitches, 1)
  assert.equal(frames.at(-1).counts.pitches, 2)
  assert.ok(!frames.some((x) => x.known < 12000 && x.items.some((i) => i.followTally)))
  const motion = collectionMotions(d, frames)
  assert.equal(motion.source(f, 1).known, 8500)
})

test('a delayed two-pitch increase is reviewable without assigning the missing throw', () => {
  const d = sample(2),
    q = scorecard(d).quality
  assert.equal(q.retained, 2)
  assert.equal(q.countAudit.unmatched[0].followTally.value, 30)
  const a = collection(d).flatMap((f) => f.items.filter((i) => i.followTally))
  assert.equal(a.length, 1)
  assert.match(a[0].text, /28 → 30구 · 관찰 1구 · 투구 누락/)
})

test('interrupted, mixed, repeated, held and incomplete evidence cannot explain an unmatched step', () => {
  const absent = (d) => assert.ok(!deriveGame(d).countSteps.some((c) => c.followTally))
  for (const extra of [
    { pitcher: '김민호' },
    { batter: '박건우' },
    { bases: 1 },
    { slot: 5 },
    { pitchTally: 29 }
  ])
    absent(sample(1, extra))
  for (const delta of [-1, 0, 3]) absent(sample(delta))
  for (const kind of ['advert', 'channelBreak', 'review', 'frozen', 'gap', 'absent']) {
    const d = sample()
    const s = d.spans.find((s) => s.start === 4000)
    const end = s.end
    s.end = 5100
    d.spans.splice(d.spans.indexOf(s) + 1, 0, { start: 5100, end: 5200, kind }, { ...s, start: 5200, end })
    absent(d)
  }
  for (const edit of [
    (v) => v.events.unshift(action(0, 2200, 'repeat')),
    (v) => (v.events[0].hold = true),
    (v) => (v.events[0].ball = []),
    (v) => (v.losses = [{ start: 5700, ms: 5900 }])
  ]) {
    const d = sample()
    edit(d.analysis.vision)
    absent(d)
  }
})

test('count review opens the later comparison and the exact motion in the simulator', async (t) => {
  const { get } = await loadTool(t)
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(sample(2))])] } })
  get('analysisTabs').querySelector('[data-view=match]').click()
  const row = get('countList').querySelector('tbody tr')
  assert.match(row.textContent, /28 → 30구/)
  const buttons = row.querySelectorAll('button')
  buttons[buttons.length - 1].click()
  assert.match(get('collectTime').textContent, /12\.000/)
  assert.match(get('collectParkTime').textContent, /08\.400/)
  assert.match(get('collectTotals').textContent, /누적 투구 1/)
})
