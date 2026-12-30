import test from 'node:test'
import assert from 'node:assert/strict'
import { marineros, league } from '../public/recorded-clips.mjs'
import { deriveGame, scorecard } from '../public/game.mjs'
import { readMeasurement } from '../public/analysis.mjs'
import { traceCause } from '../public/run-trace.mjs'
import { collection } from '../public/collection.mjs'
import { marinerosBook } from './build-marineros.mjs'

test('a run and an out with multiple runners suggests only the lead runner after the next named batter', async () => {
  const d = await readMeasurement(marineros, false)
  delete d.analysis.comparison
  delete d.analysis.pitchChecks
  delete d.scorecard
  const g = deriveGame(d)
  const found = g.runPaths.filter((r) => r.leadOnly)
  assert.deepEqual(
    found.map((r) => r.scored[0]?.batter),
    ['Yoel Yanqui', 'Yoel Yanqui', 'Rayder Ascanio']
  )
  const rows = g.runPaths.map((r) => [r.inning, r.batter, r.score, r.scored.map((o) => o?.batter).sort()])
  const truth = marinerosBook()
    .events.filter((e) => e.inning !== 5 && e.scorers.length)
    .map((e) => [e.inning, e.batter, e.after.score, [...e.scorers].sort()])
  assert.deepEqual(rows, truth)
  assert.equal(scorecard(d, g).confirmed.pa, 0)
  const log = collection(d)
  for (const r of found) {
    const f = log.find((f) => f.items.some((i) => i.runPath?.pitchId === r.pitchId))
    assert.equal(f.known, r.known)
    assert.ok(r.known >= r.at && r.known >= r.scored[0].known)
    assert.match(traceCause(r), /선행 주자만/)
    assert.equal(r.code, null)
    assert.equal(r.scored.length, 1)
    assert.deepEqual(r.scored[0].bases.map((b) => b.to).slice(-2), [3, 4])
  }
})

test('a missing swing, field view or runner origin cannot be replaced by the saved reference', async () => {
  const d = await readMeasurement(marineros, false)
  const r = deriveGame(d).runPaths.find((p) => p.leadOnly)
  for (const edit of [
    (v) => (v.follow.find((f) => f.pitchId === r.pitchId).fieldMs = 0),
    (v) => (v.events.find((e) => e.kind === 'swing' && e.related === r.pitchId).review = 'reject'),
    (v) => (v.events.find((e) => e.id === r.scored[0].pitchId).review = 'reject')
  ]) {
    const input = structuredClone(d)
    edit(input.analysis.vision)
    const row = deriveGame(input).runPaths.find((x) => x.at === r.at)
    assert.ok(!row?.scored.some((x) => x?.batter === r.scored[0].batter))
  }
})

test('repeated base lights after relief keep the pre-change visit separate and an explicit ad drops identity', async () => {
  const d = await readMeasurement(league, false)
  const path = deriveGame(d).runPaths.find((r) => r.scored[0]?.afterRelief)
  assert.ok(path)
  const runner = path.scored[0]
  assert.equal(runner.batter, 'Dennis Ortega')
  assert.ok(runner.bases.at(-2).at < runner.afterRelief && runner.afterRelief < path.ms)
  assert.match(traceCause(path), /대주자/)
  const stop = d.spans.find(
    (s) => s.kind === 'channelBreak' && s.start > runner.bases.at(-2).at && s.start < runner.afterRelief
  )
  assert.ok(stop)
  stop.kind = 'advert'
  const after = deriveGame(d).runPaths.find((r) => r.at === path.at)
  assert.equal(after?.scored[0]?.batter, undefined)
})

test('RBI candidates fit independent scoring plays and never enter player statistics', async () => {
  const { broadcastBook } = await import('./build-league.mjs')
  const { collectionStops, collectionMotions } = await import('../public/collection.mjs')
  const { projectBox } = await import('../public/video-box.mjs')
  for (const [sample, book] of [
    [league, broadcastBook()],
    [marineros, marinerosBook()]
  ]) {
    const d = await readMeasurement(sample, false)
    delete d.scorecard
    delete d.analysis.comparison
    delete d.analysis.pitchChecks
    const g = deriveGame(d),
      s = scorecard(d, g),
      box = s.videoBox
    const frames = collection(d),
      stops = collectionStops(frames).drives,
      links = collectionMotions(d, frames)
    const claims = stops.flatMap((i) => frames[i].items.flatMap((item) => item.rbiCandidate ?? []))
    assert.equal(
      box.drives.reduce((s, p) => s + p.runs, 0),
      5
    )
    assert.equal(claims.length, box.drives.length)
    assert.ok([...box.home.pitchers, ...box.away.pitchers].every((p) => p.rbiCandidates === undefined))
    assert.equal(
      [...box.home.batters, ...box.away.batters].reduce((s, p) => s + (p.rbiCandidates ?? 0), 0),
      5
    )
    assert.equal(s.confirmed.pa, 0)
    for (const r of box.drives) {
      const truth = book.events.filter((e) => e.inning === r.inning && e.batter === r.batter && e.rbi > 0)
      assert.equal(truth.length, 1)
      assert.equal(truth[0].rbi, r.runs)
      assert.deepEqual([...r.scorers].sort(), [...truth[0].scorers].sort())
      const f = frames.find((f) => f.items.some((item) => item.rbiCandidate?.pitchId === r.pitchId))
      assert.equal(f.known, r.known)
      assert.ok(r.known >= r.at && r.at > r.ms)
      assert.ok(links.at(links.source(f, r.pitchId)).some((e) => e.id === r.pitchId))
    }
    for (const patch of [
      { mid: true },
      { outsAdded: 1 },
      { scored: [null] },
      { batter: '가상 선수' },
      { source: 'walkOff' }
    ]) {
      const altered = { ...g, runPaths: g.runPaths.map((x) => ({ ...x, ...patch })) }
      assert.deepEqual(projectBox(altered).drives, [])
    }
    if (sample === marineros) {
      const p = box.home.batters.find((p) => p.name === 'Luis Sardiñas')
      assert.equal(p.rbiCandidates, 2)
      const other = projectBox({ ...g, battingEvidence: { intervals: [] } })
      assert.deepEqual(
        other.drives.map((x) => x.basis),
        ['홈런']
      )
      assert.ok(box.drives.some((r) => r.known > g.runPaths.find((p) => p.pitchId === r.pitchId).known))
    }
  }
})
