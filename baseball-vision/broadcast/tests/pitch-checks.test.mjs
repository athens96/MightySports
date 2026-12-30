import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadTool } from './dom-fixture.mjs'
import { parsePitchChecks } from '../public/pitch-checks.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { scorecard } from '../public/game.mjs'
import { action, gameData } from './game-fixture.mjs'
import { InputTimes } from '../public/time-index.mjs'
import { collection } from '../public/collection.mjs'

test('a ball center requires a matched pitch and the exact measured frame without interpolation', () => {
  const d = gameData()
  const sheet = '1\n4\n6.750'
  d.analysis.pitchChecks = parsePitchChecks(
    sheet,
    '',
    '',
    '1,1.010,460,230\n1,1.000,459,225\n4,4.000,490,220'
  )
  const c = scorecard(d).quality.comparison.centers
  assert.deepEqual(
    c.rows.map((p) => p.status),
    ['aligned', 'missing', 'offset']
  )
  assert.deepEqual([c.expected, c.measured, c.aligned], [3, 2, 1])
  assert.equal(c.rows[0].error, 5)
  assert.equal(c.rows[1].actual, undefined)
  assert.deepEqual(c.rows[2].actual, [462, 229])
  assert.ok(c.mean > 15)
  assert.deepEqual(parseArchive(JSON.stringify(d)).scorecard.quality.comparison.centers, c)
  d.analysis.vision.events[0].review = 'reject'
  assert.equal(scorecard(d).quality.comparison.centers.rows[0].status, 'noPitch')
  for (const bad of [
    '8,8,20,20',
    '1,1,960,1',
    '1,1.01,0,540',
    '1,1,-5,13',
    '1,1,4,',
    '1,3,9,5',
    '1,1,0,0\n1,1,1,1',
    '1,1,7,8,9'
  ])
    assert.throws(() => parsePitchChecks(sheet, '', '', bad))
  d.analysis.pitchChecks.centers[0].x = 961
  assert.throws(() => parseArchive(JSON.stringify(d)))
})

test('input-to-result durations use the actual received frame and expire at a pause or age limit', () => {
  const times = new InputTimes()
  times.add(4000, 23000)
  times.add(4090, 23150)
  assert.equal(times.elapsed(4000, 23444.2), 444)
  assert.equal(times.elapsed(4050, 23444.2), undefined)
  assert.equal(times.elapsed(4090, 23100), undefined)
  times.reset()
  assert.equal(times.elapsed(4090, 23900), undefined)
  times.add(6000, 25500)
  times.add(21010, 26000)
  assert.equal(times.elapsed(6000, 26200), undefined)
  assert.equal(times.elapsed(21010, 26200), 200)
})

test('actual latency is separate from media time, missing observations and rejected pitches', () => {
  const d = gameData()
  assert.equal(scorecard(d).quality.elapsed, undefined)
  const [first, next, , last] = d.analysis.vision.events
  first.elapsedMs = 600
  next.elapsedMs = 2500
  last.elapsedMs = 2000
  d.events[0].elapsedMs = 3000
  d.events[1].elapsedMs = 3001
  const q = scorecard(d).quality
  assert.deepEqual(q.elapsed.pitch, { n: 3, p50: 2000, p95: 2500, targetMs: 2000, over: 1 })
  assert.deepEqual(q.elapsed.score, { n: 2, p50: 3000, p95: 3001, targetMs: 3000, over: 1 })
  assert.equal(q.pitchDelay.p95, 200)
  next.review = 'reject'
  assert.equal(parseArchive(JSON.stringify(d)).scorecard.quality.elapsed.pitch.over, 0)
  d.events[0].elapsedMs = -3
  assert.throws(() => parseArchive(JSON.stringify(d)))
  delete d.events[0].elapsedMs
  next.elapsedMs = '10'
  assert.throws(() => parseArchive(JSON.stringify(d)))
})

test('first arrival precedes a path revision without exposing the later coordinates or counting twice', () => {
  const d = gameData()
  const pitch = d.analysis.vision.events[0]
  pitch.initial = { ms: 980, confirmed: 1040, withBall: false, elapsedMs: 92 }
  pitch.elapsedMs = 282
  const { quality: q } = parseArchive(JSON.stringify(d)).scorecard
  assert.equal(q.elapsed.initial.p50, 92)
  assert.equal(q.initialDelay.p50, 60)
  assert.equal(q.elapsed.pitch.p50, 282)
  const frames = collection(d)
  const early = frames.find((f) => f.known === 1040)
  assert.equal(early.counts.pitches, 0)
  assert.equal(early.items[0].action, undefined)
  assert.equal(early.items[0].kind, '첫 감지')
  assert.equal(frames.find((f) => f.known === pitch.confirmed).counts.pitches, 1)
  for (const patch of [{ ms: 870 }, { ms: 1090 }, { confirmed: 1210 }, { elapsedMs: -9 }, { withBall: 1 }]) {
    const other = structuredClone(d)
    Object.assign(other.analysis.vision.events[0].initial, patch)
    assert.throws(() => parseArchive(JSON.stringify(other)))
  }
})

test('partial annotations never call the other pitches false positives and show missing names independently', () => {
  const d = gameData()
  d.analysis.pitchChecks = parsePitchChecks('6.5,투구,박건우\n1,투구,다른선수\n15')
  const q = scorecard(d).quality
  assert.equal(q.withBall, 3)
  assert.deepEqual(q.pitchDelay, { n: 3, p50: 200, p95: 200 })
  assert.deepEqual(q.scoreDelay, { n: 2, p50: 500, p95: 500 })
  const c = q.comparison
  assert.equal(c.completeWindow, false)
  assert.equal(c.reviewed.found, 2)
  assert.equal(c.reviewed.batterMatch, 1)
  assert.equal(c.reviewed.batterWrong, 1)
  assert.equal(c.reviewed.extra, 0)
  assert.equal(c.reviewed.pending, 1)
  assert.equal(c.rows[1].offsetMs, 250)
  assert.equal(c.rows[2].status, 'pending')
  d.graphics = d.graphics.filter((g) => g.field !== 'batter')
  assert.equal(scorecard(d).quality.comparison.reviewed.batterUnknown, 2)
  d.analysis.pitchChecks = parsePitchChecks('1.501')
  assert.equal(scorecard(d).quality.comparison.reviewed.missed, 1)
})

test('excluding a detection preserves the original name comparison', () => {
  const d = gameData()
  d.analysis.pitchChecks = parsePitchChecks('1,투구,한이준\n4,투구,다른선수')
  const { original } = scorecard(d).quality.comparison
  d.analysis.vision.events[0].review = 'reject'
  d.analysis.vision.events[1].review = 'reject'
  const q = scorecard(d).quality.comparison
  assert.equal(original.batterMatch, 1)
  assert.equal(original.batterWrong, 1)
  assert.deepEqual(q.original, original)
  assert.equal(q.reviewed.missed, 2)
  assert.equal(q.reviewed.batterMatch, 0)
})

test('one-to-one assignment handles a duplicate, replay, ad, unknown ball, missing pitch and manual rejection', () => {
  const d = gameData()
  const events = d.analysis.vision.events
  events.unshift(action(20, 850))
  events.push(action(21, 9500, 'repeat'), action(22, 10500))
  events[1].ball = []
  d.analysis.pitchChecks = parsePitchChecks('00:01\n00:04,반복\n09.500,반복\n10.500,광고\n12', '0', '12.5')
  const quality = () => scorecard(d).quality
  const first = quality()
  assert.deepEqual(
    first.comparison.rows.map((r) => r.status),
    ['found', 'duplicate', 'false', 'extra', 'clear', 'false', 'miss']
  )
  assert.equal(first.comparison.reviewed.withBall, 0)
  assert.equal(first.comparison.reviewed.duplicated, 1)
  assert.equal(first.comparison.reviewed.wrong, 2)
  assert.equal(first.comparison.reviewed.extra, 1)
  for (const e of events.filter((e) => [20, 2, 22].includes(e.id))) e.review = 'reject'
  const edited = quality()
  assert.equal(edited.comparison.reviewed.wrong, 0)
  assert.equal(edited.comparison.reviewed.duplicated, 0)
  assert.equal(edited.comparison.original.wrong, 2)
  const archive = parseArchive(JSON.stringify({ ...d, scorecard: { quality: { detected: 9999 } } }))
  assert.deepEqual(archive.scorecard.quality, edited)
  assert.equal(quality().comparison.rows[0].pitchId, 1)
})

test('score evidence is unchanged by incorrect manual references and malformed checks cannot be imported', () => {
  const d = gameData(),
    card = scorecard(d)
  for (const line of [
    '',
    '1,오타',
    '00:61',
    '0.1234',
    '1,광고,이름',
    '2,투구,<b>',
    '2\n2.000',
    '-2',
    '3,투구,갑,을'
  ])
    assert.throws(() => parsePitchChecks(line))
  assert.throws(() => parsePitchChecks('4', '3'))
  assert.throws(() => parsePitchChecks('4', '1', '2'))
  assert.throws(() => parsePitchChecks('4', '--', '10'))
  d.analysis.pitchChecks = parsePitchChecks('4,광고\n6.75,반복', '1', '12')
  const result = scorecard(d)
  for (const k of ['final', 'confirmed', 'provisional', 'appearances', 'runs'])
    assert.deepEqual(result[k], card[k])
  d.analysis.pitchChecks.marks[0].kind = '__proto__'
  assert.throws(() => parseArchive(JSON.stringify(d)))
})

test('recording operator annotates a delivery, inspects the discrepancy and reloads the comparison', async (t) => {
  const { get, click, seek, saved, downloaded } = await loadTool(t)
  const load = async (d) =>
    get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(d)])] } })
  const view = (name) =>
    get('analysisTabs')
      .querySelector('[data-view=' + name + ']')
      .click()
  await get('videoFile').onchange({ target: { files: [{ name: 'sample.mp4' }] } })
  await load({ ...gameData(), sourceType: 'file' })
  await click('sameRecording')
  view('match')
  get('pitchSheet').open = true
  await seek(1130)
  await click('appendPitch')
  assert.match(get('pitchMarkers').value, /00:00:01.130,투구/)
  get('pitchMarkers').value += '\n00:04.200,투구,한이준\n00:08.2,투구'
  get('pitchFrom').value = '0'
  get('pitchTo').value = '12.5'
  await click('applyPitchChecks')
  assert.match(get('pitchCheckSummary').textContent, /일치 2\/3구/)
  assert.equal(get('pitchCheckList').querySelectorAll('tbody tr').length, 4)
  await click('checkAction')
  assert.equal(get('pitchCheckList').querySelectorAll('tbody tr').length, 2)
  get('pitchCheckList').querySelector('tbody tr td:nth-child(3) button').click()
  assert.match(get('playLabel').textContent, /06.750/)
  view('match')
  get('pitchMarkers').value = 'wrong'
  await click('applyPitchChecks')
  assert.match(get('pitchCheckMessage').textContent, /1행/)
  await click('saveAnalysis')
  const archive = await saved()
  assert.equal(archive.scorecard.quality.comparison.reviewed.missed, 1)
  await load(archive)
  view('match')
  assert.match(get('pitchMarkers').value, /한이준/)
  view('report')
  await click('saveReport')
  const page = await downloaded()
  assert.match(page, /투구 누락/)
  assert.match(page, /타자명/)
  view('match')
  get('pitchSheet').open = true
  await click('clearPitchChecks')
  await click('saveAnalysis')
  assert.equal((await saved()).analysis.pitchChecks, undefined)
})
