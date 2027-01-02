import test from 'node:test'
import assert from 'node:assert/strict'
import { FilePace, FrameIntake, lossSummary } from '../public/frame-intake.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { validateVision } from '../public/observations.mjs'
import { collection, collectionStops } from '../public/collection.mjs'
import { ScreenClock } from '../public/live.mjs'
import { gameData } from './game-fixture.mjs'

function simulate(auto, processing = () => 52, frames = 1200) {
  const queue = new FrameIntake(),
    pace = new FilePace(),
    done = [],
    rates = new Set()
  let wall = 0,
    skipped = 0,
    peak = 0,
    oldest = 0,
    rate = 1
  for (let frame = 0; frame < frames; frame++) {
    while (done.length && done[0] <= wall) {
      done.shift()
      queue.done()
    }
    rate = auto ? pace.adjust(queue, false, wall) : 1
    rates.add(rate)
    if (queue.full(false, wall)) skipped++
    else {
      queue.push(wall)
      done.push((done.at(-1) ?? wall) + processing(frame))
    }
    peak = Math.max(peak, queue.pending)
    oldest = Math.max(oldest, wall - queue.sent[0])
    wall += 1000 / 30 / rate
  }
  return { skipped, peak, oldest: Math.round(oldest), time: Math.round(wall), rates: [...rates], rate }
}

test('a local file plays at normal speed unless the worker falls behind', () => {
  const ok = simulate(true, () => 18)
  assert.equal(ok.skipped, 0)
  assert.deepEqual(ok.rates, [1])
  assert.equal(ok.time, 40000)
  const slow = (frame) => (frame >= 300 && frame < 660 ? 75 : 22)
  const fixed = simulate(false, slow),
    auto = simulate(true, slow)
  assert.ok(fixed.skipped > 150)
  assert.equal(auto.skipped, 0)
  assert.equal(auto.rate, 1)
  assert.ok(auto.oldest < 400)
  assert.ok(auto.rates.includes(0.5))
  assert.ok(auto.time > fixed.time)
})
test('a delivery gap slows only when requested and recovery needs consecutive headroom', () => {
  const q = new FrameIntake(),
    a = new FilePace()
  assert.equal(a.adjust(q, true, 100), 0.75)
  assert.equal(a.adjust(q, false, 200), 0.75)
  q.push(1200)
  q.push(1210)
  assert.equal(a.adjust(q, false, 1220), 0.75)
  q.done()
  q.done()
  assert.equal(a.adjust(q, false, 2400), 0.75)
  assert.equal(a.adjust(q, false, 4600), 1)
  assert.equal(a.adjust(q, false, 7000), 1)
})

test('burst traffic is bounded by image count and age for both recordings and screens', () => {
  for (const [live, count, age] of [
    [true, 7, 235],
    [false, 12, 400]
  ]) {
    const q = new FrameIntake()
    for (let n = 0; n < count; n++) {
      assert.ok(!q.full(live, 10 + n * 20))
      q.push(10 + n * 20)
    }
    assert.equal(q.pending, count)
    assert.equal(q.full(live, 10 + count * 20), true)
    q.done()
    assert.equal(q.full(live, 10 + count * 20), false)
    assert.equal(q.full(live, 30 + age), true)
    assert.equal(q.full(live, 30 + age - 1), false)
    while (q.pending) q.done()
    assert.ok(!q.full(live, 5000))
  }
})
test('omitted frames keep source and queue counts distinct, including two close drops', () => {
  const d = gameData(),
    v = d.analysis.vision
  const q = new FrameIntake(),
    clock = new ScreenClock()
  clock.presentation(30)
  clock.presentation(34)
  assert.equal(clock.skipped, 3)
  q.miss('delivery', 920, 1052, clock.skipped)
  q.miss('queue', 1052, 1052)
  q.miss('queue', 1085, 1085)
  q.miss('queue', 3300, 3300)
  q.miss('delivery', 6750, 6817)
  v.losses = q.losses
  v.stats.dropped = q.skipped
  assert.ok(validateVision(v))
  const r = parseArchive(JSON.stringify(d))
  const x = r.scorecard.quality.losses
  assert.equal(x.delivery, 4)
  assert.equal(x.queue, 3)
  assert.equal(x.intervals, 4)
  assert.equal(x.affected, 2)
  assert.deepEqual(
    x.nearby.map((s) => [s.pitchId, s.known]),
    [
      [1, 1200],
      [1, 1200],
      [4, 6950]
    ]
  )
  assert.deepEqual(r.scorecard.quality.retained, 3)
  const a = collection(r),
    drops = collectionStops(a).drops
  assert.deepEqual(
    drops.map((i) => a[i].known),
    [1052, 1085, 3300, 6817]
  )
  assert.equal(a[drops[1]].items.find((i) => i.frameLoss).frameLoss.count, 2)
  v.stats.dropped++
  assert.equal(validateVision(v), false)
  v.stats.dropped--
  v.losses[3].reason = 'ad'
  assert.equal(validateVision(v), false)
})
test('only the inspection window near a release is marked, never an invented pitch', () => {
  const row = { ms: 1000, confirmed: 1200, id: 3 }
  for (const ms of [749, 750, 1325, 1500, 1501]) {
    const nearby = lossSummary([{ start: ms, ms, reason: 'queue', count: 2 }], [row]).nearby
    assert.equal(nearby.length, ms >= 750 && ms <= 1500 ? 1 : 0)
  }
  assert.deepEqual(lossSummary([{ start: 10, ms: 100, reason: 'delivery', count: 4 }], []).nearby, [])
})

test('BS018 60Hz 입력에서 타석이 안정되면 분석 대기가 컷으로 이어지는 연속 누락을 줄인다', () => {
  function playback(field) {
    const queue = new FrameIntake(), pending = []
    let previous = 0, shot = 0, gaps = 0, accepted = 0
    for (let i = 0; i < 60 * 12; i++) {
      const ms = Math.round(i * 1000 / 60)
      while (pending[0]?.end <= ms) queue.done(pending.shift())
      if (queue.full(true, ms, ms)) continue
      if (ms - previous > 280) {
        shot = ms
        gaps++
      }
      // BS018 worker replies at source times 8886, 8906 and 8954 ms.
      const end = Math.max(ms, pending.at(-1)?.end ?? 0) + [81, 30, 30][accepted % 3]
      pending.push({ ms, field, camera: { start: shot }, end })
      queue.push(ms)
      previous = ms
      accepted++
    }
    return { gaps, accepted }
  }
  const before = playback(false), after = playback(true)
  assert.ok(before.gaps > 0)
  assert.equal(after.gaps, 0)
  assert.ok(after.accepted >= before.accepted * 0.96)
})

test('필드가 끊기거나 시각이 역행하면 대기 제한을 이월하지 않고 파일 입력은 그대로 둔다', () => {
  for (const next of [
    null, { ms: 200, field: false }, { ms: 200, field: true, camera: { start: 200 } },
    { ms: 80, field: true, camera: { start: 0 } }, { ms: 390, field: true, camera: { start: 0 } }
  ]) {
    const q = new FrameIntake()
    for (let i = 0; i < 6; i++) q.push(i)
    for (const ms of [0, 100]) q.done({ ms, field: true, camera: { start: 0 } })
    assert.equal(q.full(true, 120, 120), true)
    assert.equal(q.full(false, 120, 120), false)
    assert.equal(q.full(true, 120, 90), false)
    assert.equal(q.full(true, 120, 400), false)
    q.done(next)
    assert.equal(q.full(true, 140, (next?.ms ?? 130) + 10), false)
  }
})
