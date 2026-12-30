import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { loadTool } from './dom-fixture.mjs'
import { marineros } from '../public/recorded-clips.mjs'
import { alignScores, readMeasurement, parseArchive, manualPlay } from '../public/analysis.mjs'
import { collection } from '../public/collection.mjs'
import { playerStats, ongoing, scoringPlays } from '../public/scoring.mjs'
import { marinerosBook, reviewedRows } from './build-marineros.mjs'
import { checkPlayerTotals } from './build-lmbp-reference.mjs'
import { marinerosLabels } from './check-marineros.mjs'
import { checkTally } from './check-tally.mjs'

test('the second game keeps the league totals and the three untelevised PAs separate', () => {
  const ref = marinerosBook(),
    rows = reviewedRows(ref)
  checkPlayerTotals(ref)
  assert.equal(ref.events.filter((x) => x.completedPA).length, 78)
  assert.deepEqual(ref.game.score, [5, 6])
  assert.equal(ref.game.notes.length, 5)
  assert.equal(ref.batters.find((p) => p.name === 'Yefri Pérez').no, '41')
  assert.equal(rows.length, 79)
  assert.equal(rows.filter((p) => p.releaseSeen).length, 74)
  assert.deepEqual(
    rows.filter((p) => !p.releaseSeen).map((p) => p.code),
    ['SB', 'SB', 'SB', 'CS', 'IBB']
  )
  assert.equal(marinerosLabels('whole', 'reviewed').pitches.length, 288)
  const plays = rows.map((p) => manualPlay(p, p.ms))
  assert.deepEqual(scoringPlays(plays).rows.at(-1).total, [3, 6])
  const outs = plays.filter((p) => p.code === 'CS')
  assert.equal(outs.length, 1)
  assert.equal(ongoing('CS'), true)
  const runner = playerStats(outs, 'away').batters[0]
  assert.equal(runner.name, 'Angel Aguilar')
  assert.equal(runner.caughtStealing, 1)
  assert.equal(runner.pa, undefined)
  assert.equal(playerStats(plays, 'home').batters.find((b) => b.name === 'Kelvin Meleán').stolenBases, 2)
  assert.equal(playerStats(plays, 'away').batters.find((b) => b.name === 'Johan Lopez').stolenBases, 1)
  assert.deepEqual(
    plays.filter((p) => p.code === 'SB').map((p) => p.targetBase),
    [2, 2, 3]
  )
  assert.equal(playerStats(outs, 'home').pitchers[0].bf, 0)
  assert.throws(() => manualPlay({ ...rows.find((p) => p.code === 'CS'), rbi: 1 }, 100), /타점/)
  for (const side of ['away', 'home']) {
    const { pitchers } = playerStats(plays, side)
    const bf = pitchers.reduce((n, p) => n + p.bf, 0)
    assert.equal(bf, side === 'home' ? 34 : 41)
  }
  ref.game.notes = [{ text: 'not an annotation' }]
  assert.throws(() => parseArchive(JSON.stringify(ref)), /참고 기록/)
})

test('two score increments share a play only if the same batter remains visible without a pitch or gap', async () => {
  const d = await readMeasurement(marineros, false)
  const ref = marinerosBook()
  const check = (recording) => alignScores(d.events, ref, recording).find((r) => r.expected === 65)
  const r = check(d)
  assert.equal(r.result, 'match')
  assert.deepEqual(r.steps, [
    { time: 9079750, score: [5, 3] },
    { time: 9082250, score: [5, 4] }
  ])
  assert.equal(check().result, 'gap')
  assert.equal(check({ ...d, graphics: d.graphics.filter((g) => g.field !== 'batter') }).result, 'gap')
  assert.equal(
    check({ ...d, analysis: { vision: { events: [{ kind: 'pitch', ms: 9080000 }] } } }).result,
    'gap'
  )
  const spans = d.spans.map((s) => (s.start === 9081750 ? { ...s, kind: 'advert' } : s))
  assert.equal(check({ ...d, spans }).result, 'gap')
  assert.equal(d.analysis.comparison.rows.find((r) => r.expected === 42).result, 'gap')
  assert.equal(d.analysis.comparison.rows.find((r) => r.expected === 41).result, 'missing')
  assert.equal(d.events.at(-1).home, 5)
})

test('review time, final delivery and player credit never leak into the original measurement', async () => {
  const raw = await readMeasurement(marineros, false),
    reviewed = await readMeasurement(marineros, true)
  assert.equal(raw.sourceType, 'marinerosAuto')
  const counter = checkTally(raw, 'marineros')
  assert.equal(counter.first.exact, 258)
  assert.equal(counter.reviewed.exact, 259)
  assert.equal(counter.summary.length, 12)
  assert.deepEqual(counter.first.different, [[239, 6, 5]])
  assert.equal(reviewed.sourceType, 'marinerosReviewed')
  assert.equal(raw.scorecard.confirmed.pa, 0)
  assert.equal(raw.events.at(-1).home, 5)
  assert.equal(raw.scorecard.final.winner, 'home')
  assert.equal(raw.scorecard.final.status, 'caption')
  assert.deepEqual(raw.scorecard.final.score, [5, 6])
  assert.equal(raw.scorecard.final.walkOff.known, 11720750)
  const table = raw.graphics.find(
    (g) => g.field === 'linescore' && g.at === raw.scorecard.final.walkOff.second
  )
  assert.equal(table.confirmed, 11719750)
  assert.equal(table.confirmed + 1000, raw.scorecard.final.walkOff.known)
  assert.equal(raw.scorecard.final.walkOff.play.batter, 'Luis Sardiñas')
  assert.equal(reviewed.scorecard.confirmed.teams.away.caughtStealing, 1)
  assert.equal(reviewed.scorecard.confirmed.teams.home.stolenBases, 2)
  assert.equal(
    reviewed.scorecard.confirmed.home.batters.find((b) => b.name === 'Kelvin Meleán').stolenBases,
    2
  )
  assert.equal(reviewed.scorecard.confirmed.pa, 75)
  assert.equal(reviewed.scorecard.provisional.pa, 75)
  assert.deepEqual(reviewed.scorecard.bookCheck.totals, { same: 75, missing: 3 })
  assert.deepEqual(raw.events, reviewed.events)
  assert.equal(raw.analysis.vision.events.length, reviewed.analysis.vision.events.length)
  const frames = collection(reviewed)
  const edit = frames.find((f) => f.items.some((i) => i.revision?.play?.code === 'IBB'))
  assert.equal(edit.known, 10654000)
  assert.equal(frames.flatMap((f) => f.items).filter((i) => i.revision).length, 79)
  const at = frames.find((f) =>
    f.items.some((i) => i.revision?.play?.code === 'E' && i.revision.play.inning === 9)
  )
  assert.equal(at.known, 11719000)
  assert.equal(reviewed.analysis.plays.at(-1).scorers[0].split(' #')[0], 'Gabriel Rodriguez')
  assert.equal(raw.analysis.plays.length, 0)
})

test('source time links include same-time edits without revealing the next run', async (t) => {
  const { get, click } = await loadTool(t, {
    query: '?input=game&game=13197&view=capture&at=02:31:22.249'
  })
  for (let i = 0; i < 350 && get('measuredClip').selectedIndex !== 9; i++) await delay(20)
  assert.equal(get('collectScope').value, 'all')
  assert.match(get('collectScore').textContent, /5 – 3/)
  const at = get('collectAt')
  at.value = '9082.25'
  await click('collectGo')
  assert.match(get('collectScore').textContent, /5 – 4/)
  at.value = '11719'
  at.onkeydown({ key: 'Enter', preventDefault() {} })
  assert.match(get('collectEvent').textContent, /Luis Sardiñas 실책 출루/)
  assert.doesNotMatch(get('collectScore').textContent, /5 – 6/)
  at.value = '11720.749'
  await click('collectGo')
  assert.match(get('collectEvent').textContent, /종료 이닝표/)
  assert.doesNotMatch(get('collectEvent').textContent, /종료 추정/)
  at.value = '11720.75'
  await click('collectGo')
  assert.match(get('collectScore').textContent, /5 – 6/)
  assert.match(get('collectEvent').textContent, /종료 추정/)
  assert.match(get('collectVersion').textContent, /직접 75타석/)
  get('collectScope').value = 'steals'
  get('collectScope').onchange()
  assert.equal(get('collectCursor').max, '3')
  assert.match(get('collectEvent').textContent, /Angel Aguilar.*도루 실패/)
  at.value = '1871.5'
  await click('collectGo')
  assert.match(get('collectEvent').textContent, /Kelvin Meleán.*2루 도루/)
  assert.equal(get('collectCursor').value, '1')
  for (const [text, reason] of [
    ['1', /조건/],
    ['32000', /범위/],
    ['1:64', /형식/]
  ]) {
    at.value = text
    await click('collectGo')
    assert.match(get('collectSeekStatus').textContent, reason)
    assert.equal(get('collectCursor').value, '1')
  }
})

test('the full-game menu opens a specific recording, switches modes and preserves the timeline filters', async (t) => {
  const { get, click, saved } = await loadTool(t, {
    query: '?input=game&game=13197&view=capture&scope=speeds&mode=auto'
  })
  const menu = get('measuredClip')
  for (let i = 0; i < 350 && menu.selectedIndex !== 8; i++) await delay(20)
  assert.equal(menu.selectedIndex, 8, get('tip').textContent)
  assert.equal(get('collectScope').value, 'speeds')
  assert.match(get('collectEvent').textContent, /mph|MPH|구속/)
  get('collectScope').value = 'tallies'
  get('collectScope').onchange()
  assert.match(get('collectEvent').textContent, /누적|투구 수/)
  assert.match(get('analysisFoot').querySelector('a').href, /Marineros/)
  menu.selectedIndex = 9
  await menu.onchange()
  assert.equal(get('reportView').hidden, false)
  assert.match(get('reportView').textContent, /송출 공백/)
  assert.match(get('analysisOutcome').textContent, /세나도레스.*승리 추정/)
  assert.match(get('reportView').textContent, /도루 실패/)
  assert.match(get('reportView').textContent, /마지막 자막/)
  assert.match(get('reportView').textContent, /Luis Sardiñas/)
  assert.match(get('analysisOrigin').textContent, /영상 대조본/)
  await click('measuredReplay')
  assert.equal(get('simulation').hidden, false)
  await click('simulationClose')
  await click('saveAnalysis')
  assert.equal((await saved()).scorecard.confirmed.pa, 75)
})
