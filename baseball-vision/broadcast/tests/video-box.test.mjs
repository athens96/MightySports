import test from 'node:test'
import assert from 'node:assert/strict'
import { deriveGame, videoBox, scorecard } from '../public/game.mjs'
import { projectBox } from '../public/video-box.mjs'
import { collection, collectionMotions, collectionStops } from '../public/collection.mjs'
import { readMeasurement } from '../public/analysis.mjs'
import { league } from '../public/recorded-clips.mjs'
import { estimateData } from './game-fixture.mjs'

test('an unresolved turn opens a confirmed measurement without credit or later data', () => {
  const d = estimateData({ strikes: 0 }),
    c = scorecard(d)
  assert.equal(c.confirmed.pa, 0)
  assert.equal(c.videoBox.rows[0].basis, 'unknown')
  assert.equal(c.videoBox.rows[0].pitchId, undefined)
  assert.equal(c.videoBox.away.pitchers.length, 0)
  const [r] = c.turnReviews
  assert.deepEqual(
    [r.type, r.batter, r.no, r.actionId, r.at, r.known],
    ['pitch', '한이준', '00', 1, 2000, 6500]
  )
  const fs = collection(d),
    m = collectionMotions(d, fs),
    stops = collectionStops(fs).turnReviews
  assert.equal(stops.length, 1)
  const f = fs[stops[0]]
  assert.equal(f.known, r.known)
  assert.deepEqual(f.items.find((i) => i.turnReview).turnReview, r)
  assert.equal(m.at(m.source(f, r.actionId))[0].id, 1)
  assert.ok(fs.filter((s) => s.known < r.known).every((s) => !s.items.some((i) => i.turnReview)))
  for (const edit of [
    (e) => (e.review = 'reject'),
    (e) => (e.hold = true),
    (e) => (e.ball.length = 2),
    (e) => (e.player = [])
  ]) {
    const x = structuredClone(d)
    edit(x.analysis.vision.events[0])
    assert.equal(scorecard(x).turnReviews, undefined, String(edit))
    assert.equal(collectionStops(collection(x)).turnReviews.length, 0)
  }
  assert.equal(scorecard(estimateData()).turnReviews, undefined)
})

test('projected outcomes need the pitch and plate observation and remain separate from accepted records', () => {
  const d = estimateData()
  const c = scorecard(d)
  assert.equal(c.confirmed.pa, 0)
  assert.equal(c.provisional.pa, 0)
  const { rows, home, away } = c.videoBox
  assert.equal(rows[0].basis, 'motion')
  assert.equal(rows[0].code, 'K')
  assert.equal(rows[1].basis, 'unknown')
  assert.equal(home.batters[0].no, '00')
  assert.equal(home.batters[0].so, 1)
  assert.equal(away.pitchers[0].so, 1)
  for (const mutate of [
    (p) => {
      p.review = 'reject'
    },
    (p) => {
      p.hold = true
    },
    (p) => {
      p.ball = []
    },
    (p) => delete p.platePlayers
  ]) {
    const copy = structuredClone(d)
    mutate(copy.analysis.vision.events[0])
    const b = videoBox(copy)
    assert.equal(b.home.batters[0].so, 0)
    assert.equal(b.away.pitchers.length, 0)
  }
})

test('a unique extra hit must fit the complete half and never upgrades a candidate into a player hit', async () => {
  const d = await readMeasurement(league, false)
  const g = deriveGame(d),
    box = projectBox(g)
  const selected = box.checks.find((e) => e.inning === 4 && e.side === 'away')
  assert.ok(selected)
  assert.equal(selected.batter, 'Diego Rincones')
  assert.ok(selected.known > selected.at && selected.at > selected.ms)
  const player = box.away.batters.find((p) => p.name === selected.batter)
  assert.equal(player.hitCandidates, 1)
  const r = box.rows.find((t) => t.pitchId === selected.pitchId)
  assert.equal(r.code, 'REACH')
  assert.equal(r.basis, 'motion')
  const half = (r) => r.inning === 4 && r.side === 'away'
  const interval = g.battingEvidence.intervals.find(half)
  const observed = g.turns.filter(half)
  function check(edit) {
    const input = {
      ...g,
      turns: structuredClone(observed),
      battingEvidence: { intervals: [{ ...interval }] }
    }
    edit(input.turns, input.battingEvidence.intervals[0])
    assert.deepEqual(projectBox(input).checks, [], String(edit))
  }
  for (const edit of [
    (ts, h) => h.errors++,
    (ts, h) => h.hits++,
    (ts, h) => h.hits--,
    (ts) => ts.pop(),
    (ts) => (ts[0].slot = ts[1].slot),
    (ts) => (ts[1].recap.conflict = {}),
    (ts) => delete ts.find((t) => t.estimate?.pitchId === selected.pitchId).estimate,
    (ts) => (ts.find((t) => t.estimate?.pitchId === selected.pitchId).estimate.playState.view = 'plate')
  ])
    check(edit)
  assert.deepEqual(projectBox(g), box)
})

test('whole-game preview is identical after deleting the reference, pitch marks and every manual result', async () => {
  const d = await readMeasurement(league, true)
  const checked = scorecard(d)
  const baseline = checked.videoBox
  assert.equal(checked.confirmed.pa, 71)
  delete d.analysis.comparison
  delete d.analysis.pitchChecks
  d.analysis.plays = []
  d.analysis.revisions = []
  const only = scorecard(d)
  assert.deepEqual(only.videoBox, baseline)
  assert.equal(only.confirmed.pa, 0)
  const { rows, checks, away, home } = baseline
  assert.equal(rows.length, 71)
  assert.equal(rows.filter((t) => t.basis === 'caption').length, only.provisional.pa)
  assert.equal(rows.filter((t) => t.basis === 'recap').length, 1)
  const missing = rows[11]
  assert.equal(missing.basis, 'recap')
  assert.equal(missing.code, '2B')
  assert.equal(missing.pitcher, undefined)
  assert.equal(missing.pitchId, undefined)
  assert.equal(away.batters.length + home.batters.length, 19)
  assert.equal(away.pitchers.length + home.pitchers.length, 14)
  assert.equal(checks.length, 3)
  const ti = home.batters.find((p) => p.no === '55')
  assert.equal(ti.name, 'Kevin Maitán')
  assert.equal(ti.hits, 2)
  assert.deepEqual(
    ti.scoring.map((r) => r.inning),
    [2, 4]
  )
  assert.equal(
    [...away.batters, ...home.batters].reduce((s, r) => s + (r.scoring?.length ?? 0), 0),
    7
  )
  const frames = collection(d),
    links = collectionMotions(d, frames),
    listeners = collectionStops(frames).hits
  assert.equal(listeners.length, 3)
  for (const r of [...rows, ...checks]) {
    if (!r.pitchId) continue
    const f = frames.find((f) => f.known === r.known)
    assert.ok(f)
    const selected = links.source(f, r.pitchId)
    assert.ok(
      links.at(selected).some((e) => e.id === r.pitchId),
      r.batter + ' ' + r.known
    )
    assert.ok(selected.known <= f.known)
  }
  const discovered = listeners.flatMap((i) => frames[i].items.flatMap((item) => item.hitCandidate ?? []))
  assert.deepEqual(
    discovered,
    checks.toSorted((a, b) => a.known - b.known)
  )
})
