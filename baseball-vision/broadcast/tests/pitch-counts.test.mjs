import { league } from '../public/recorded-clips.mjs'
import { readMeasurement } from '../public/analysis.mjs'
import { checkCalls } from './check-calls.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { clipStart, collection, collectionMotions, collectionStops } from '../public/collection.mjs'
import { reportPage } from '../public/report-page.mjs'
import { loadTool } from './dom-fixture.mjs'
import { RecordBook } from '../public/record.mjs'
import { feed, action, gameData, dataFor } from './game-fixture.mjs'
import { deriveGame, scorecard } from '../public/game.mjs'
import { emptyVision } from '../public/observations.mjs'
import { parseArchive } from '../public/analysis.mjs'
function two({
  before = [1, 2, 1],
  after = before,
  barrier,
  delay = 0,
  follow = {},
  kind = 'swing',
  extra,
  stop = 3000,
  second = 8250
} = {}) {
  const book = new RecordBook()
  feed(book, 0, stop, { counts: before })
  for (let i = stop; i < stop + delay; i += 250) book.feed(i, { kind: barrier ?? 'absent' })
  feed(book, stop + delay, second + 1500, { counts: after, ...follow })
  const vision = emptyVision()
  vision.stats.frames = 360
  const hit = action(2, 1350, kind, 1)
  hit.player = action(2, 1350).ball.map((p) => ({ ...p, joints: Array(24).fill(-1) }))
  if (kind === 'contact') hit.ball = action(2, 1350).ball
  vision.events = [action(1, 1000), hit, ...(extra ? [extra] : []), action(5, second)]
  return dataFor(book, vision)
}

test('a visible lamp and a later reading of a hidden lamp have different clocks', () => {
  const d = gameData(),
    a = deriveGame(d)
  assert.deepEqual(a.pitchCounts, [
    {
      pitchId: 1,
      ms: 1000,
      at: 1750,
      known: 2250,
      before: [1, 1, 1],
      after: [1, 2, 1],
      change: 'strike',
      evidence: 'pitch'
    }
  ])
  const later = two({ delay: 1250, after: [2, 2, 1] })
  const clean = parseArchive(JSON.stringify(later))
  const game = deriveGame(clean),
    r = game.pitchCounts[0]
  assert.equal(r.known, 8450)
  assert.equal(r.ms, 1000)
  assert.equal(r.at, 4250)
  assert.equal(r.change, 'ball')
  assert.equal(r.later, true)
  assert.equal(r.foul, undefined)
  assert.equal(r.hidden, true)
  assert.equal(game.groups[0].pitches[0].change, '')
  const card = scorecard(clean)
  assert.deepEqual(card.plateLog[0].pitches[0].countEvidence, r)
  assert.equal(card.provisional.pa, 0)
  assert.equal(card.confirmed.pa, 0)
  assert.deepEqual(deriveGame(later).pitchCounts, game.pitchCounts)
  assert.deepEqual(
    deriveGame(two({ delay: 750, before: [0, 1, 1], after: [0, 2, 1] })).pitchCounts[0].change,
    'strike'
  )
})
test('an unchanged two-strike count needs both measured motion and the following pitch', () => {
  const d = two(),
    g = deriveGame(d)
  assert.equal(g.pitchCounts.length, 1)
  const r = g.pitchCounts[0]
  assert.deepEqual(r.before, r.after)
  assert.equal(r.change, 'held')
  assert.equal(r.foul, true)
  assert.equal(r.nextId, 5)
  assert.equal(r.known, 8450)
  const frames = collection(d),
    indices = collectionStops(frames)
  assert.deepEqual(indices.fouls, indices.countLinks)
  const frame = frames[indices.fouls[0]],
    motion = collectionMotions(d, frames)
  assert.equal(frame.known, r.known)
  assert.ok(frames.filter((f) => f.known < r.known).every((f) => f.items.every((e) => !e.countEvidence)))
  assert.deepEqual(
    motion.choices(frame).map((c) => c.id),
    [5, 1, 2]
  )
  assert.equal(motion.source(frame, r.pitchId).known, 1200)
  assert.equal(motion.source(frame, r.nextId).known, 8450)
  assert.deepEqual(
    motion.at(motion.source(frame, 2)).map((e) => e.id),
    [1, 2]
  )
  assert.deepEqual(
    motion.at(motion.source(frame, r.pitchId)).map((e) => e.id),
    [1]
  )
  const hit = d.analysis.vision.events[1]
  hit.player.length = 1
  assert.deepEqual(deriveGame(d).pitchCounts, [])
  hit.kind = 'contact'
  assert.deepEqual(deriveGame(d).pitchCounts, [])
  const touched = two({ kind: 'contact', before: [0, 1, 0], after: [0, 2, 0] })
  const c = deriveGame(touched).pitchCounts[0]
  assert.deepEqual(
    [c.change, c.evidence, c.known, c.foul, c.later],
    ['strike', 'contact', 8450, true, undefined]
  )
  touched.analysis.vision.events.pop()
  const standalone = deriveGame(touched).pitchCounts[0]
  assert.equal(standalone.known, 3500)
  assert.equal(standalone.foul, undefined)
})

test('the ledger and foul step expose only verified motion and a separate departing path', () => {
  const extra = action(3, 1600, 'contact', 1)
  extra.ball = action(3, 1600).ball
  const d = two({ extra })
  const entries = scorecard(d).plateLog[0].pitches
  assert.deepEqual(entries[0].exit, { ms: 1600, known: 1800, samples: 3 })
  const frames = collection(d),
    stops = collectionStops(frames)
  const motion = collectionMotions(d, frames)
  const frame = frames[stops.fouls[0]]
  const source = motion.source(frame, 3)
  assert.equal(source, frames[stops.contacts[0]])
  assert.equal(source.known, 1800)
  assert.deepEqual(
    motion.choices(frame).map((c) => c.id),
    [5, 1, 3, 2]
  )
  const sequence = motion.at(source)
  assert.deepEqual(
    sequence.map((e) => e.id),
    [1, 2, 3]
  )
  assert.equal(clipStart(sequence, extra), 900)
  assert.equal(clipStart(sequence.slice(1), extra), 1500)
  assert.equal(clipStart(sequence, { ...extra, shotStart: 1450 }), 1500)
  assert.deepEqual(
    motion.at(frames[stops.swings[0]]).map((e) => e.id),
    [1, 2]
  )
  assert.ok(!motion.choices({ ...frame, known: 1700 }).some((c) => c.id === 3))
  extra.review = 'reject'
  assert.deepEqual(collectionStops(collection(d)).contacts, [])
  assert.equal(scorecard(d).plateLog[0].pitches[0].exit, undefined)
})
test('breaks, extra anchors, ambiguous names and changed play state forbid inferred continuations', () => {
  for (const barrier of ['manual', 'advert', 'black', 'gap', 'frozen', 'review']) {
    assert.deepEqual(deriveGame(two({ barrier, delay: 500 })).pitchCounts, [], barrier)
  }
  for (const conf of [
    { second: 47500 },
    { second: 3250 },
    { delay: 13250, second: 20000 },
    { extra: action(3, 4000, 'repeat') },
    { extra: { ...action(3, 4000), review: 'reject' } },
    { follow: { graphics: { bases: 0 } } },
    { follow: { home: 3 } },
    { follow: { graphics: { batter: '박건우', slot: 5 } } },
    { follow: { graphics: { pitcher: '새투수' } } },
    { follow: { graphics: { call: 'GO' } } },
    { after: [1, 2, 2] },
    { after: [0, 0, 1] },
    { after: [3, 2, 1] }
  ]) {
    assert.deepEqual(deriveGame(two(conf)).pitchCounts, [], JSON.stringify(conf))
  }
  const noName = two()
  noName.graphics = noName.graphics.filter((g) => g.field !== 'batter')
  assert.deepEqual(deriveGame(noName).pitchCounts, [])
  const short = two()
  short.analysis.vision.events.at(-1).ball.length = 2
  assert.deepEqual(deriveGame(short).pitchCounts, [])
  const early = two({ after: [2, 2, 1], stop: 1250 })
  early.counts[1].at = 1050
  assert.deepEqual(deriveGame(early).pitchCounts, [])
})
test('a correction just outside the original follow window preserves both readings and excludes the increment', () => {
  const book = new RecordBook(),
    before = [2, 2, 2]
  feed(book, 0, 7500, { counts: before })
  feed(book, 7500, 13500, { counts: [3, 2, 2] })
  feed(book, 13500, 19000, { counts: before })
  const d = dataFor(book, { ...emptyVision(), events: [action(1, 1000), action(2, 16000)] })
  const g = deriveGame(d),
    sc = scorecard(d)
  assert.deepEqual(g.pitchCounts, [])
  assert.equal(g.countCorrections.length, 1)
  const [r] = g.countCorrections
  assert.equal(r.known, 8000)
  assert.equal(r.reverted.known, 14000)
  assert.deepEqual(sc.countCorrections, g.countCorrections)
  const frames = collection(d),
    rows = collectionStops(frames).countLinks.map((i) => frames[i])
  assert.deepEqual(
    rows.map((f) => f.known),
    [8000, 14000]
  )
  const items = rows.map((f) => f.items.find((i) => i.countEvidence))
  assert.equal(items[0].countEvidence.reverted, undefined)
  assert.match(items[1].text, /3–2 → 2–2.*보류/)
  d.analysis.vision.events.splice(1, 0, action(8, 11000))
  assert.deepEqual(deriveGame(d).countCorrections, [])
})

function compareViews(scope, source, clock) {
  assert.match(clock.textContent, /08\.450/)
  assert.equal(source.options.length, 3)
  assert.equal(source.value, '1')
  assert.match(source.selectedOptions[0].textContent, /파울 후보 투구/)
  source.value = '5'
  source.onchange()
  assert.equal(source.value, '5')
  assert.match(clock.textContent, /08\.450/)
  assert.match(source.selectedOptions[0].textContent, /다음 투구/)
  source.value = '2'
  source.onchange()
  assert.match(source.selectedOptions[0].textContent, /스윙 동작/)
  assert.match(clock.textContent, /08\.450/)
  for (const value of ['fouls', 'countLinks']) {
    scope.value = value
    scope.onchange()
    assert.equal(source.value, '1')
    assert.match(clock.textContent, /08\.450/)
  }
}
test('player links and collection filters start on the original pitch in the running tool', async (t) => {
  const { get } = await loadTool(t)
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(two())])] } })
  get('analysisTabs').querySelector('[data-view=players]').click()
  get('teamChoice').querySelector('[data-team=home]').click()
  const b = get('playerTables').querySelector('.plateLedger .countLink')
  assert.ok(b, get('tip').textContent)
  assert.match(b.textContent, /파울 후보.*재확인/)
  b.click()
  compareViews(get('collectScope'), get('collectSource'), get('collectTime'))
  assert.match(get('collectParkTime').textContent, /근거 투구/)
})
test('downloaded HTML lets the reader see both deliveries at the same confirmation time', (t) => {
  const dom = new JSDOM('<!doctype html>')
  globalThis.document = dom.window.document
  t.after(() => {
    dom.window.close()
    delete globalThis.document
  })
  const report = new JSDOM(reportPage(two()), { runScripts: 'dangerously', url: 'file:///pitch.html' })
  t.after(() => report.window.close())
  const doc = report.window.document,
    get = (id) => doc.getElementById(id)
  doc.querySelector('.countLink').click()
  compareViews(get('scope'), get('clipSource'), get('time'))
  assert.match(get('clipTime').textContent, /근거 투구/)
})

test('league calls are used only after collection, and each changed reading appears on its own clock', async () => {
  const d = await readMeasurement(league, false)
  const g = deriveGame(d),
    check = checkCalls(g, d.scorecard.quality.comparison)
  assert.equal(check.eligible, 184)
  assert.equal(check.foul.reference, 47)
  assert.deepEqual(check.skippedTurns, [3, 4, 6, 9, 12, 47, 54, 71])
  assert.ok(check.compared >= 174)
  assert.deepEqual(check.differences, [])
  assert.equal(check.same, check.compared)
  assert.ok(check.foul.compared >= 18)
  assert.deepEqual(check.foul.extra, [])
  const r = g.pitchCounts.find((r) => r.original?.at === 1167500)
  assert.deepEqual(r.original.after, [1, 0, 1])
  assert.deepEqual(r.after, [0, 1, 1])
  assert.ok(r.known > 1174750)
  const second = g.pitchCounts.find((n) => n.pitchId === r.nextId)
  assert.deepEqual(second.before, r.after)
  assert.equal(second.startCount.at, 1174250)
  assert.equal(second.change, 'ball')
  assert.ok(!g.groups.flatMap((t) => t.pitches).find((p) => p.id === r.nextId).prior.counts)
  const steps = collection(d).filter((f) => f.items.some((i) => i.countEvidence?.pitchId === r.pitchId))
  assert.deepEqual(
    steps.map((f) => f.known),
    [r.original.known, r.known]
  )
  assert.equal(steps[0].items.find((i) => i.countEvidence).countEvidence.original, undefined)
  assert.match(steps[1].items.find((i) => i.countEvidence).text, /표시 정정/)
  const clean = {
    ...d,
    analysis: { ...d.analysis, comparison: undefined, pitchChecks: undefined, plays: [], revisions: [] }
  }
  assert.deepEqual(deriveGame(clean).pitchCounts, g.pitchCounts)
  const interrupted = structuredClone(clean)
  const blank = interrupted.spans.find((s) => s.start === 1168250)
  assert.equal(blank.kind, 'absent')
  blank.kind = 'advert'
  assert.ok(!deriveGame(interrupted).pitchCounts.some((row) => row.pitchId === r.pitchId && row.original))
  const rejected = structuredClone(clean)
  rejected.analysis.vision.events.find((e) => e.id === r.nextId).review = 'reject'
  assert.ok(!deriveGame(rejected).pitchCounts.some((row) => row.pitchId === r.pitchId && row.original))
  // Supply a wrong value to the independent scorer and make sure it
  // reports a difference instead of looking for another ordinal.
  const changed = structuredClone(g.pitchCounts)
  changed.find((k) => k.pitchId === r.pitchId).after = [1, 0, 1]
  const result = checkCalls({ ...g, pitchCounts: changed }, d.scorecard.quality.comparison)
  assert.equal(result.same, check.same - 1)
  assert.equal(result.differences[0].pa, 10)
})
