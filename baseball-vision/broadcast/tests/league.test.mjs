import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { loadTool } from './dom-fixture.mjs'
import { readMeasurement } from '../public/analysis.mjs'
import { normalizeLineup } from '../public/lineup.mjs'
import { nameReferences } from '../public/graphics.mjs'
import { league } from '../public/recorded-clips.mjs'
import { annotations, opening, ninth, whole, originalMarks, increaseCoverage } from './build-league.mjs'
import { playerStats, scoringPlays, teamTotals } from '../public/scoring.mjs'
import { pitchQuality } from '../public/pitch-checks.mjs'
import { deriveGame } from '../public/game.mjs'
import { combinePasses } from '../verify.mjs'
import { gameData } from './game-fixture.mjs'
const fixture = (name) =>
  JSON.parse(readFileSync(new URL('../../docs/broadcast/lmbp-' + name + '.json', import.meta.url)))
const profile = fixture('profile')
const lineup = normalizeLineup(profile.lineup)
test('one-lamp changes cover only one timed release and never replace the motion comparison', () => {
  const rows = ['found', 'miss', 'found', 'miss'].map((status, i) => ({
    kind: 'pitch',
    ms: 100 + i * 100,
    status
  }))
  const steps = [
    [0, 120],
    [150, 250],
    [260, 440],
    [455, 490],
    [500, 510]
  ].map(([from, at]) => ({ from, at }))
  assert.deepEqual(increaseCoverage(steps, { rows }, { fromMs: 0, toMs: 500 }), {
    marks: 4,
    empty: 1,
    multiple: 1,
    both: 1,
    motionOnly: 1,
    increaseOnly: 1,
    neither: 1
  })
})
test('two-pass recording uses the caption clock and unmodified motion without mixing other files or reviews', () => {
  const motion = gameData()
  motion.recording = { durationMs: motion.sourceMs + 32 }
  const board = structuredClone(motion)
  board.recording.durationMs -= 32
  delete board.analysis.vision
  motion.graphics = []
  const d = combinePasses(motion, board)
  assert.equal(d.analysis.vision.events.length, motion.analysis.vision.events.length)
  assert.deepEqual(d.graphics, board.graphics)
  assert.deepEqual(d.scorecard.final.score, [2, 4])
  assert.equal(d.scorecard.final.status, 'caption')
  assert.equal(d.scorecard.provisional.pa, 2)
  assert.equal(d.scorecard.confirmed.pa, 0)
  for (const mutate of [
    (a, b) => (b.teams.home = '다른 팀'),
    (a, b) => (b.recording.durationMs += 1000),
    (a, b) => (b.sourceMs += 1000),
    (a, b) => (b.events = []),
    (a, b) => b.analysis.plays.push({}),
    (a) => (a.analysis.vision.events[0].review = 'accept')
  ]) {
    const [a, b] = structuredClone([motion, board])
    mutate(a, b)
    assert.throws(() => combinePasses(a, b), /같은 녹화/)
  }
})

test('the full broadcast profile and scorer annotations are independent and refer to the same players', () => {
  const rows = fixture('review')
  assert.deepEqual(Object.keys(profile).sort(), [
    'boxes',
    'ending',
    'lineup',
    'nameSamples',
    'referenceMs',
    'teams'
  ])
  assert.equal(nameReferences(profile.nameSamples, lineup).length, 33)
  assert.equal(lineup.filter((p) => p.slot === 'P').length, 14)
  assert.equal(lineup.filter((p) => !p.no).length, 0)
  const plays = annotations({
    sourceMs: 10353900,
    events: [],
    spans: [],
    analysis: { lineup, vision: { events: [] } }
  }).map((r) => r.play)
  assert.equal(rows.filter((r) => r.releaseSeen === false).length, 2)
  const { total, lines } = scoringPlays(plays)
  assert.deepEqual(total, [2, 5])
  assert.deepEqual(lines, { away: { 6: 1, 9: 1 }, home: { 2: 1, 4: 2, 7: 2 } })
  const away = teamTotals(plays, 'away'),
    home = teamTotals(plays, 'home')
  assert.deepEqual([away.pa, away.ab, away.knownHits, away.pendingHits, away.hits], [35, 33, 5, 1, null])
  assert.deepEqual([home.pa, home.ab, home.hits, home.rbi], [36, 32, 12, 5])
  const { batters, pitchers } = playerStats(plays, 'home', lineup)
  const hitter = (no) => batters.find((p) => p.no === no)
  assert.deepEqual([hitter('43').ab, hitter('43').hits, hitter('43').rbi], [4, 2, 2])
  assert.deepEqual([hitter('13').ab, hitter('13').walks, hitter('13').so, hitter('13').rbi], [2, 1, 1, 2])
  assert.equal(hitter('39').hr, 1)
  assert.deepEqual([pitchers[0].bf, pitchers[0].hits, pitchers[0].so], [9, 0, 3])
  assert.equal(pitchers.at(-1).wp, 0)
})

test('pitch timings are independent of batter outcomes and preserve the two verification windows', () => {
  assert.deepEqual(whole.marks.slice(0, 37), opening.marks)
  assert.deepEqual(whole.marks.slice(-27), ninth.marks)
  assert.deepEqual(
    whole.marks.filter((m, i) => m.ms !== originalMarks.marks[i].ms).map((m) => m.ms),
    [3489867]
  )
  assert.equal(whole.marks.filter((m) => m.kind === 'warmup').length, 1)
  assert.equal(whole.marks.filter((m) => m.kind === 'noPitch').length, 1)
  const marks = whole.marks.filter((m) => m.kind === 'pitch')
  assert.equal(marks.length, 274)
  assert.equal(whole.centers.length, 508)
  assert.equal(new Set(whole.centers.map((p) => p.pitchMs)).size, 268)
  assert.ok(
    whole.centers.every((p) => {
      const frame = Math.round((p.ms * 30) / 1000)
      const delta = frame - Math.round((p.pitchMs * 30) / 1000)
      return (delta === 6 || delta === 10) && Math.round((frame * 1000) / 30) === p.ms
    })
  )
  assert.equal(originalMarks.centers, undefined)
  for (const r of fixture('review')) {
    if (r.releaseSeen === false || r.code === 'ADV') continue
    assert.ok(
      marks.some((m) => m.batter === r.batter && Math.abs(m.ms - r.ms) < 400),
      r.batter + ' at ' + r.ms
    )
  }
})

test('both bundled copies preserve measured paths, and only the reviewed version supplies player results', async () => {
  const auto = await readMeasurement(league, false)
  const reviewed = await readMeasurement(league, true)
  assert.deepEqual(auto.scorecard.final.score, [2, 5])
  assert.equal(auto.scorecard.final.status, 'caption')
  assert.equal(auto.scorecard.final.winner, 'home')
  assert.equal(auto.scorecard.confirmed.pa, 0)
  assert.equal(reviewed.scorecard.confirmed.pa, 71)
  assert.equal(reviewed.scorecard.turns.length, 71)
  assert.equal(reviewed.scorecard.turns.filter((t) => t.code).length, 71)
  assert.equal(auto.analysis.vision.stats.frames, reviewed.analysis.vision.stats.frames)
  assert.ok(auto.analysis.vision.stats.frames >= 310000)
  assert.deepEqual(auto.analysis.vision.events, reviewed.analysis.vision.events)
  const score = pitchQuality(auto, deriveGame(auto)).comparison.original
  assert.equal(score.expected, 274)
  assert.deepEqual(auto.scorecard.runs.reconciled.remaining, { away: 0, home: 0 })
  assert.equal(reviewed.scorecard.tables.length, 15)
  const { battingEvidence: e } = auto.scorecard
  assert.deepEqual(e, reviewed.scorecard.battingEvidence)
  assert.equal(e.intervals.length, 15)
  const batters = [...e.away, ...e.home]
  assert.equal(
    batters.reduce((n, p) => n + p.recaps, 0),
    38
  )
  assert.equal(
    batters.reduce((n, p) => n + p.hits, 0),
    12
  )
  assert.equal(
    batters.reduce((n, p) => n + p.noFurtherHit, 0),
    18
  )
  assert.equal(
    batters.reduce((n, p) => n + p.unknown, 0),
    15
  )
  assert.ok(
    reviewed.scorecard.turns.every(
      (t) => t.hitCheck?.hit !== 0 || !['1B', '2B', '3B', 'HR', 'REACH'].includes(t.code)
    )
  )
  assert.ok(reviewed.scorecard.tables.every((r) => r.totals.every((t, i) => t[1] === r.attributed[i])))
  auto.analysis.vision.events[0].review = 'reject'
  assert.equal(reviewed.analysis.vision.events[0].review, undefined)
})

test('a full broadcast opens on a scored report, seeks through the measured deliveries and keeps the raw view separate', async (t) => {
  const { get, click, saved } = await loadTool(t, { query: '?input=game' })
  const selector = get('measuredClip')
  for (let n = 0; n < 300 && selector.selectedIndex !== 3; n++) await delay(20)
  assert.equal(selector.selectedIndex, 3, get('tip').textContent)
  assert.equal(get('analysisPanel').hidden, false)
  assert.equal(get('reportView').hidden, false)
  assert.match(get('analysisOrigin').textContent, /영상 대조본/)
  assert.match(get('analysisTitle').textContent, /2 – 5/)
  assert.match(get('analysisOutcome').textContent, /카시케스.*승리 추정/)
  assert.match(get('reportView').textContent, /Miguel Hernández/)
  assert.match(get('reportView').textContent, /중계 자막으로 대조한 타자/)
  const totals = get('reportView').querySelector('[aria-label="요약 자막에 연결되지 않은 안타"] button')
  totals.click()
  assert.match(get('collectEvent').textContent, /4회초 · 교대 표 안타 2개 · 요약 자막 1개 · 미배정 1개/)
  assert.equal(get('analysisError').hidden, true)
  await click('measuredReplay')
  assert.equal(get('simulation').hidden, false)
  assert.match(get('playDetail').textContent, /공 \d+점/)
  await click('simulationClose')
  await click('measuredCollection')
  const scope = get('collectScope')
  assert.equal(scope.value, 'pitches')
  assert.ok(Number(get('collectCursor').max) > 150)
  const when = get('collectTime').textContent
  assert.match(get('collectEvent').textContent, /투구/)
  await click('collectNext')
  assert.notEqual(get('collectTime').textContent, when)
  scope.value = 'scores'
  scope.onchange()
  assert.ok(Number(get('collectCursor').max) >= 3)
  get('collectCursor').value = get('collectCursor').max
  get('collectCursor').oninput()
  assert.match(get('collectScore').textContent, /2 – 5/)
  selector.selectedIndex = 2
  await selector.onchange()
  assert.match(get('analysisOrigin').textContent, /자동 분석/)
  get('analysisTabs').querySelector('[data-view=match]').click()
  assert.equal(get('countAudit').hidden, false)
  const review = get('countList').querySelector('tbody button')
  assert.ok(review)
  review.click()
  assert.equal(get('collectTime').textContent, '확인 시각 ' + review.textContent)
  assert.equal(get('collectScope').value, 'all')
  await click('saveAnalysis')
  const auto = await saved()
  assert.equal(auto.sourceType, 'lmbpAuto')
  assert.equal(auto.scorecard.confirmed.pa, 0)
  assert.ok(auto.scorecard.provisional.pa > 0)
  assert.ok(auto.scorecard.provisional.pa < 71)
  selector.selectedIndex = 3
  await selector.onchange()
  await click('saveAnalysis')
  assert.equal((await saved()).scorecard.confirmed.pa, 71)
})
