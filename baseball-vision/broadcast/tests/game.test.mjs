import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { RecordBook } from '../public/record.mjs'
import { manualPlay, parseArchive, playerStats } from '../public/analysis.mjs'
import { deriveGame, scorecard, boardSnapshot, runSummary, finalState } from '../public/game.mjs'
import { parseLineup, normalizeLineup, identify, formatLineup } from '../public/lineup.mjs'
import { action, gameData, lineup, feed, dataFor } from './game-fixture.mjs'
import { collection } from '../public/collection.mjs'
import { parsePitchChecks } from '../public/pitch-checks.mjs'

test('audit one-step count changes independently of annotations without inventing a pitch, out or result', () => {
  const d = gameData()
  assert.deepEqual(scorecard(d).quality.countAudit, { total: 1, matched: 1, unmatched: [], other: 2 })
  const first = d.analysis.vision.events[0]
  first.review = 'reject'
  const q = scorecard(d).quality
  assert.equal(q.retained, 2)
  assert.equal(q.countAudit.matched, 0)
  assert.deepEqual(q.countAudit.unmatched, [
    {
      from: 500,
      at: 1750,
      known: 2250,
      change: 'strike',
      before: [1, 1, 1],
      after: [1, 2, 1],
      batter: '한이준'
    }
  ])
  first.review = 'accept'
  assert.equal(scorecard(d).quality.countAudit.matched, 1)
  for (const kind of ['advert', 'black', 'frozen', 'gap', 'manual', 'review']) {
    const book = new RecordBook()
    feed(book, 0, 1750)
    book.feed(1750, { kind })
    feed(book, 2500, 5000, { counts: [2, 1, 1] })
    assert.deepEqual(deriveGame(dataFor(book, { events: [] })).countSteps, [])
  }
  const book = new RecordBook()
  feed(book, 0, 17000)
  feed(book, 17000, 20000, { counts: [2, 1, 1] })
  const missed = scorecard(dataFor(book, { events: [action(1, 1100)] }))
  assert.equal(missed.quality.countAudit.unmatched[0].from, 5500)
  assert.equal(missed.quality.countAudit.unmatched[0].change, 'ball')
  assert.equal(missed.provisional.pa, 0)
  assert.equal(missed.quality.retained, 1)
})

test('reconnecting identical name captions after a measured pitch preserves the raw board and confirmation time', () => {
  function data(kind = 'absent', fields = {}) {
    const book = new RecordBook()
    feed(book, 0, 1750)
    book.feed(1750, { kind })
    feed(book, 3000, 4750, { graphics: fields })
    const e = action(1, 2200)
    e.ball.splice(1, 0, { x: 448, y: 223, ms: 2150 })
    const d = dataFor(book, { events: [e] }, [
      ...lineup,
      { side: 'away', slot: 'P', name: '김구원', no: '7' }
    ])
    d.analysis.pitchChecks = parsePitchChecks('2.2,투구,한이준')
    return d
  }
  const d = data()
  const game = deriveGame(d)
  const p = game.groups[0].last
  assert.deepEqual(p.prior, {})
  assert.equal(p.linked.known, 3500)
  assert.equal(p.linked.batter, '한이준')
  assert.equal(p.linked.pitcher, '김도윤')
  assert.equal(game.groups[0].draft.no, '00')
  assert.deepEqual(game.turns[0].pitchIds, [])
  assert.equal(game.turns[0].links.length, 1)
  const c = scorecard(d)
  assert.equal(c.provisional.pa, 0)
  assert.equal(c.movements.home[0].linked, 1)
  assert.equal(c.quality.comparison.original.batterUnknown, 1)
  assert.equal(c.quality.comparison.reviewed.batterUnknown, 1)
  assert.equal(c.quality.comparison.withLinks.batterMatch, 1)
  assert.equal(c.quality.withBatter, 0)
  assert.equal(c.quality.linkedBatter, 1)
  assert.deepEqual(c.quality.matchups, {
    direct: 0,
    linked: 1,
    missing: 0,
    delay: { n: 1, p50: 1300, p95: 1300, max: 1300 }
  })
  assert.equal(collection(d).find((f) => f.items.some((i) => i.kind === '자막 연결')).known, 3500)
  const another = data()
  another.analysis.vision.events.push(action(2, 2700))
  const held = data()
  held.analysis.vision.events[0].hold = true
  const noBall = data()
  noBall.analysis.vision.events[0].ball = []
  for (const other of [
    another,
    held,
    noBall,
    data('advert'),
    data('black'),
    data('manual'),
    data('absent', { pitcher: '김구원' }),
    data('absent', { slot: 5, batter: '박건우' })
  ])
    assert.equal(deriveGame(other).groups[0]?.last.linked, undefined)
})

test('a name already on screen when the pitch starts is attached only once confirmed', () => {
  const book = new RecordBook()
  feed(book, 0, 2500)
  const e = action(1, 210)
  e.ball.splice(1, 0, { ms: 170, x: 450, y: 220 })
  const d = dataFor(book, { events: [e] })
  const p = deriveGame(d).groups[0].last
  assert.equal(p.prior.batter, undefined)
  assert.equal(p.linked.batter, '한이준')
  assert.equal(p.linked.known, 500)
  assert.equal(p.linked.from, 210)
  assert.equal(scorecard(d).provisional.pa, 0)
})

test('first pitch names require an uninterrupted one-step count and are never backdated to the release', () => {
  function fixture({ opening = [0, 0, 1], later = [0, 1, 1], gap = 'absent', at = 4000, next = {} } = {}) {
    const book = new RecordBook()
    for (let ms = 0; ms < at; ms += 250) book.feed(ms, { kind: ms === 1500 ? gap : 'absent' })
    feed(book, at, at + 2000, { counts: opening })
    feed(book, at + 2000, at + 4000, { counts: later, graphics: next })
    const e = action(1, 1000)
    e.ball = Array.from({ length: 7 }, (_, i) => ({ ms: e.ms + i * 33, x: 450 + i * 4, y: 221 + i }))
    e.endMs = e.ball.at(-1).ms
    return dataFor(book, { events: [e] })
  }
  const d = fixture()
  const g = deriveGame(d)
  const link = g.groups[0].last.linked
  assert.equal(link.batter, '한이준')
  assert.deepEqual(link.firstCount, [0, 1, 1])
  assert.deepEqual(g.groups[0].last.prior, {})
  assert.equal(g.turns[0].pitchIds.length, 0)
  assert.equal(link.known, 6500)
  assert.equal(collection(d).find((f) => f.items.some((i) => i.kind === '자막 연결')).known, 6500)
  assert.equal(g.auto.length, 0)
  const delayed = fixture({ opening: [1, 0, 0], at: 12250 })
  assert.equal(deriveGame(delayed).groups[0].last.linked.known, 12750)
  const intervening = fixture()
  intervening.analysis.vision.events.push(action(2, 5000))
  const contacted = fixture()
  contacted.analysis.vision.events.push(action(2, 1450, 'inplay', 1))
  function stepAfterSwing(shotStart = 0, opts) {
    const d = fixture(opts)
    const es = d.analysis.vision.events
    es[0].shotStart = 0
    es.push(action(2, 1400, 'swing', 1), { ...action(3, 2200, 'run', 1), shotStart })
    return d
  }
  const squared = (later = [1, 0, 1], count = 5, cross = false) => {
    const d = fixture({ later })
    const es = d.analysis.vision.events
    es[0].shotStart = 0
    es.push({
      ...action(2, 1400, 'bunt', 1),
      shotStart: cross ? 200 : 0,
      signals: ['batter', 'heldBat'],
      bat: Array.from({ length: count }, (_, i) => ({ ms: 1400 + i * 20, x: 503, y: 211, x2: 532, y2: 213 }))
    })
    return d
  }
  const bunted = deriveGame(squared())
  assert.deepEqual(bunted.groups[0].last.linked.firstCount, [1, 0, 1])
  assert.equal(bunted.groups[0].last.linked.known, 6500)
  assert.equal(bunted.auto.length, 0)
  const stepped = deriveGame(stepAfterSwing())
  assert.equal(stepped.groups[0].last.linked.known, 6500)
  assert.equal(stepped.groups[0].last.prior.batter, undefined)
  assert.equal(stepped.auto.length, 0)
  const weak = fixture()
  weak.analysis.vision.events[0].ball.length = 4
  for (const negative of [
    intervening,
    contacted,
    squared([0, 1, 1]),
    squared(undefined, 3),
    squared(undefined, 5, true),
    stepAfterSwing(1850),
    stepAfterSwing(0, { later: [1, 0, 1] }),
    stepAfterSwing(0, { next: { bases: 1 } }),
    weak,
    fixture({ gap: 'advert' }),
    fixture({ gap: 'black' }),
    fixture({ later: [0, 0, 1] }),
    fixture({ opening: [1, 1, 0] }),
    fixture({ later: [0, 1, 2] }),
    fixture({ next: { batter: '박건우', slot: 5 } }),
    fixture({ at: 19000 })
  ])
    assert.equal(deriveGame(negative).groups[0]?.last.linked, undefined)
})

test('the next scoreboard sample may confirm a name while a measured ball is still in the air', () => {
  const book = new RecordBook()
  book.feed(0, { kind: 'absent' })
  feed(book, 1250, 3000)
  const e = action(1, 1200)
  e.ball.splice(1, 0, { ms: 1166, x: 451, y: 218 })
  const d = dataFor(book, { events: [e] })
  const link = deriveGame(d).groups[0].last.linked
  assert.equal(link.duringFlight, true)
  assert.equal(link.known, 1750)
  assert.equal(link.batter, '한이준')
  e.ball.at(-1).ms = 1233
  assert.equal(deriveGame(d).groups[0].last.linked, undefined)
})

test('unclassified reach defers hit-dependent totals and runner advance never charges an automatic wild pitch', () => {
  const d = gameData()
  const form = { inning: 1, side: 'away', batter: '한이준', no: '27', slot: 4, pitcher: '김도윤' }
  const entries = ['OUT', 'ADV', 'REACH', '2B', '1B'].map((code, i) =>
    manualPlay(
      {
        ...form,
        code,
        ...(i === 1 ? { runners: '이민수 #1' } : {}),
        ...(i === 4 ? { batter: '박건우', no: '5', slot: 5 } : {})
      },
      (i + 1) * 1000
    )
  )
  d.analysis.plays = entries
  const result = parseArchive(JSON.stringify(d)).scorecard.confirmed
  const b = result.away.batters[0],
    p = result.home.pitchers[0],
    team = result.teams.away
  assert.deepEqual(
    [b.pa, b.ab, b.hits, b.knownHits, b.pendingHits, b.totalBases, b.avg, b.slg, b.doubles],
    [3, 3, null, 1, 1, null, null, null, 1]
  )
  assert.deepEqual([p.bf, p.wp, p.hits, p.knownHits, p.pendingHits], [4, 0, null, 2, 1])
  assert.deepEqual(
    [team.pa, team.ab, team.hits, team.knownHits, team.pendingHits, team.namedRuns],
    [4, 4, null, 2, 1, 1]
  )
  assert.throws(() => manualPlay({ ...form, code: 'ADV', rbi: 1 }, 1))
  entries[2].code = 'E'
  const fixed = scorecard(d).confirmed
  assert.equal(fixed.away.batters[0].avg, 1 / 3)
  assert.equal(fixed.teams.away.hits, 2)
  assert.equal(fixed.home.pitchers[0].hits, 2)
})

test('caption sightings survive a graphic gap, count only co-visible pitches, and split on a different batter', () => {
  const book = new RecordBook()
  feed(book, 0, 1800)
  book.feed(2000, { kind: 'absent' })
  feed(book, 2500, 4000, { graphics: { pitcher: '김구원' } })
  feed(book, 4000, 6000, { graphics: { slot: 5, batter: '박건우' } })
  const d = dataFor(book, { events: [action(1, 1000), action(2, 2200), action(3, 3400)] }, [
    ...lineup,
    { side: 'away', slot: 'P', name: '김구원', no: '7' }
  ])
  const game = deriveGame(d)
  assert.equal(game.turns.length, 2)
  const [first, second] = game.turns
  assert.equal(first.batter, '한이준')
  assert.deepEqual(first.pitchIds, [1, 3])
  assert.equal(first.ballTracks, 2)
  assert.deepEqual(first.pitchers, ['김도윤 #17', '김구원 #7'])
  assert.equal(second.batter, '박건우')
  assert.deepEqual(second.pitchIds, [])
  assert.equal(game.auto.length, 0)
  d.analysis.plays.push(manualPlay({ ...second, code: '1B' }, second.seen))
  assert.equal(deriveGame(d).turns[1].code, '1B')
  const split = structuredClone(d)
  split.spans.find((s) => s.kind === 'absent').kind = 'advert'
  assert.equal(deriveGame(split).turns.length, 3)
  split.analysis.lineup = []
  assert.deepEqual(deriveGame(split).turns, [])
})

test('extra-base hits, unknown credit and multiple stints in a batting slot remain separate', () => {
  const d = gameData()
  d.analysis.vision.events = []
  const form = {
    inning: 7,
    side: 'home',
    slot: 4,
    batter: '김수현',
    no: '0',
    pitcher: '이우진',
    pitcherNo: '17'
  }
  const line = (code, n, change = {}) => manualPlay({ ...form, code, ...change }, n * 1000)
  d.analysis.plays = [
    line('2B', 1),
    line('3B', 2),
    line('K', 3),
    line('WP', 4, { runners: '대주자 #11' }),
    line('HR', 5, { no: '00', runners: '김수현#00', pitcherNo: '58' }),
    line('1B', 6, { no: '00', pitcher: '', pitcherNo: '' }),
    line('HBP', 7, { no: '00', pitcherNo: '58' }),
    line('IBB', 8, { no: '00', pitcherNo: '58' }),
    line('BB', 9, { slot: 5, batter: '타자', no: '21', pitcherNo: '58' })
  ]
  const result = parseArchive(JSON.stringify(d)).scorecard
  assert.equal(result.confirmed.pa, 8)
  const [first, second, walk, runner] = result.confirmed.home.batters
  assert.deepEqual(
    [first.no, first.ab, first.hits, first.doubles, first.triples, first.totalBases, first.avg, first.slg],
    ['0', 3, 2, 1, 1, 5, 2 / 3, 5 / 3]
  )
  assert.deepEqual(
    [second.no, second.ab, second.hits, second.hr, second.runs, second.hitByPitch, second.walks],
    ['00', 2, 2, 1, 1, 1, 1]
  )
  assert.equal(first.runs, undefined)
  assert.equal(walk.avg, null)
  assert.equal(walk.slg, null)
  assert.deepEqual([runner.name, runner.no, runner.runs, runner.pa], ['대주자', '11', 1, undefined])
  assert.deepEqual(
    result.personnel.map((c) => [c.ms, c.slot, c.from.no, c.to.no]),
    [
      [5000, 4, '0', '00'],
      [5000, 'P', '17', '58']
    ]
  )
  const summary = result.confirmed.teams.home
  assert.deepEqual(
    [summary.pa, summary.ab, summary.hits, summary.namedRuns, summary.missingPitcher, summary.unassignedHits],
    [8, 5, 4, 2, 1, 1]
  )
  assert.throws(() => line('2B', 1, { runners: '김수현 #0,김수현#0' }))
  assert.throws(() => line('2B', 1, { runners: '김수현,김수현 #00' }))
  assert.throws(() => line('2B', 1, { runners: '김수현 #1000' }))
  const uncertain = playerStats([line('HR', 1, { runners: '김수현' })], 'home', [
    { ...lineup[2], name: '김수현', no: '00' }
  ]).batters
  assert.equal(uncertain[0].runs, undefined)
  assert.match(uncertain[1].role, /동명이인/)
  for (const order of [
    ['김수현', '김수현 #00'],
    ['김수현 #00', '김수현']
  ]) {
    const plays = [line('1B', 1), ...order.map((runners, j) => line('WP', j + 2, { runners }))]
    const { batters } = playerStats(plays, 'home')
    assert.equal(batters[0].runs, undefined)
    assert.equal(batters.find((b) => b.no === '00').runs, 1)
    assert.equal(batters.find((b) => b.role?.includes('동명이인')).runs, 1)
  }
})

test('a reviewed result after a short caption cut links only with the exact player and never creates a measured pitch', () => {
  const b = new RecordBook()
  feed(b, 0, 2000)
  for (let i = 2000; i < 8000; i += 250) b.feed(i, { kind: 'absent' })
  const d = dataFor(b, { events: [action(1, 4000)] })
  const hit = { side: 'home', inning: 9, slot: 4, batter: '한이준', no: '00', code: '1B' }
  const check = (patch = {}) => {
    d.analysis.plays = [manualPlay({ ...hit, ...patch }, 4100)]
    return deriveGame(d).turns[0]
  }
  assert.equal(check().recordMs, 4100)
  assert.equal(check().pitchIds.length, 0)
  assert.equal(check({ no: '' }).recordMs, null)
  assert.equal(check({ slot: 5 }).recordMs, null)
  d.spans.at(-1).kind = 'advert'
  assert.equal(check().recordMs, null)
})

test('a new face in the same slot or on the mound needs an observed named pitch, not just a number', () => {
  const book = new RecordBook()
  const bench = [
    ...lineup,
    { side: 'home', slot: 4, name: '대타', no: '25' },
    { side: 'away', slot: 'P', name: '구원', no: '32' }
  ]
  feed(book, 0, 2000)
  feed(book, 2000, 4000, { graphics: { batter: null, pitcher: null, batterNo: '25', pitcherNo: '32' } })
  feed(book, 4000, 6000, { graphics: { batter: '대타', pitcher: '구원', batterNo: '25', pitcherNo: '32' } })
  const d = dataFor(book, { events: [action(1, 1000), action(2, 3000), action(3, 5000)] }, bench)
  const game = deriveGame(d)
  assert.deepEqual(
    game.personnel.map((c) => [c.ms, c.known, c.side, c.to.no]),
    [
      [5000, 5200, 'home', '25'],
      [5000, 5200, 'away', '32']
    ]
  )
  const seen = collection(d).filter((f) => f.items.some((i) => i.kind === '선수 변경'))
  assert.equal(seen.length, 1)
  assert.equal(seen[0].known, 5200)
  d.analysis.vision.events[2].review = 'reject'
  assert.equal(deriveGame(d).personnel.length, 0)
})

test('lineup matches unique team, name and slot, preserving jersey 0, 00 and substitutions', () => {
  assert.equal(identify(lineup, { side: 'home', slot: 4 }).no, '00')
  assert.equal(identify(lineup, { side: 'away', slot: 1 }).no, '0')
  const bench = [...lineup, { side: 'home', slot: 4, name: '대타', no: '21' }]
  assert.equal(identify(bench, { side: 'home', slot: 4 }).batter, '')
  assert.equal(identify(bench, { side: 'home', slot: 4, batter: '대타' }).no, '21')
  assert.equal(identify(lineup, { side: 'away', slot: 4, batter: '한이준' }).ambiguous, true)
  assert.deepEqual(parseLineup(formatLineup(lineup, 'away'), formatLineup(lineup, 'home')), lineup)
  assert.throws(() => normalizeLineup([null]))
  assert.throws(() => parseLineup('4,박현준,11\n4,박현준,11', ''))
  for (const value of ['0,X', '10,박현준', 'P,,2', '4,이름,1234', '4,<박현준>,2', '1,이름,2,3'])
    assert.throws(() => parseLineup(value, ''))
})

test('pitchers sharing a name require disambiguation and use a distinct stat line per jersey', () => {
  const d = gameData()
  d.analysis.lineup.push({ side: 'away', name: '김도윤', slot: 'P', no: '56' })
  const game = deriveGame(d)
  assert.equal(game.auto.length, 0)
  assert.equal(game.groups[0].last.identity.pitcherAmbiguous, true)
  assert.equal(game.groups[0].draft.pitcherNo, '')
  const plays = ['0', '00', '0', ''].map((pitcherNo, i) =>
    manualPlay({ ...game.groups[0].draft, code: 'K', pitcherNo }, i + 1)
  )
  assert.deepEqual(
    playerStats(plays, 'away').pitchers.map((p) => [p.no, p.so]),
    [
      ['0', 2],
      ['00', 1],
      [undefined, 1]
    ]
  )
  assert.throws(() => manualPlay({ ...plays[0], pitcher: '' }, 1))
  assert.throws(() => manualPlay({ ...plays[0], pitcherNo: '나' }, 1))
})

test('observed numbers disambiguate identical names but a number alone or a mismatch cannot add a statistic', () => {
  const d = gameData()
  d.analysis.lineup.push(
    { side: 'away', name: '김도윤', slot: 'P', no: '56' },
    { side: 'home', name: '한이준', slot: 4, no: '0' }
  )
  const first = (field, value) => ({ field, value, at: 0, confirmed: 500, end: 4750 })
  const bat = first('batterNo', '00'),
    arm = first('pitcherNo', '56')
  d.graphics.unshift(bat, arm)
  const confirmed = parseArchive(JSON.stringify(d)).scorecard
  assert.equal(confirmed.captions[0].pitcherNo, '56')
  assert.equal(confirmed.captions[0].no, '00')
  assert.equal(confirmed.movements.home[0].no, '00')
  bat.value = '0'
  assert.equal(scorecard(d).captions[0].no, '0')
  bat.value = '09'
  assert.equal(deriveGame(d).groups[0].last.identity.ambiguous, true)
  assert.equal(scorecard(d).captions.length, 0)
  bat.value = '00'
  arm.value = '58'
  assert.equal(deriveGame(d).groups[0].last.identity.pitcherAmbiguous, true)
  assert.equal(scorecard(d).captions.length, 0)
  arm.value = '56'
  d.graphics = d.graphics.filter((g) => !['pitcher', 'batter'].includes(g.field))
  const matched = deriveGame(d).groups[0]
  assert.equal(matched.draft.batter, '한이준')
  assert.equal(matched.draft.pitcher, '김도윤')
  assert.equal(matched.last.identity.fromNumber, true)
  assert.equal(matched.last.identity.pitcherFromNumber, true)
  assert.equal(scorecard(d).provisional.pa, 0)
  assert.deepEqual(scorecard(d).movements, { away: [], home: [] })
  bat.value = 0
  assert.throws(() => parseArchive(JSON.stringify(d)))
})

test('each field expires on unreadable frames and needs three new readings after an interruption', () => {
  const b = new RecordBook()
  feed(b, 0, 1000)
  feed(b, 1000, 1500, { graphics: { bases: null, batter: '대타' } })
  feed(b, 1500, 1750, { kind: 'advert' })
  feed(b, 1750, 2750)
  const report = b.report()
  assert.deepEqual(boardSnapshot(report, 250), {})
  assert.equal(boardSnapshot(report, 500).bases, 2)
  assert.equal(boardSnapshot(report, 1000).bases, undefined)
  assert.equal(boardSnapshot(report, 1250).batter, undefined)
  assert.equal(boardSnapshot(report, 1250).slot, 4)
  assert.deepEqual(boardSnapshot(report, 1500), {})
  assert.deepEqual(boardSnapshot(report, 2000), {})
  assert.equal(boardSnapshot(report, 2250).batter, '한이준')
  assert.equal(report.graphics.filter((g) => g.field === 'batter').length, 2)
  assert.equal(b.graphics.at(2500).pitcher, '김도윤')
  const bad = structuredClone(report)
  bad.graphics[0].value = 'invalid'
  assert.throws(() => parseArchive(JSON.stringify(bad)))
})

test('groups consecutive deliveries, synchronizes confirmation times and isolates provisional batting lines', () => {
  const data = parseArchive(JSON.stringify(gameData()))
  const game = deriveGame(data)
  assert.equal(game.groups.length, 2)
  assert.deepEqual(
    game.groups.map((g) => g.pitches.length),
    [2, 1]
  )
  assert.equal(game.groups[0].pitches[0].change, 'strike')
  assert.equal(game.groups[0].pitches[0].known, 2250)
  assert.equal(game.groups[0].last.known, 5250)
  assert.deepEqual(
    game.auto.map((p) => p.code),
    ['K', 'HR']
  )
  const stats = scorecard(data)
  assert.equal(stats.confirmed.pa, 0)
  assert.equal(stats.provisional.pa, 2)
  assert.equal(stats.provisional.away.pitchers[0].bf, 2)
  assert.equal(stats.provisional.home.batters[1].hr, 1)
  assert.equal(stats.provisional.home.batters[1].rbi, null)
  assert.equal(stats.provisional.home.batters[1].runs, undefined)
  assert.deepEqual(stats.runs.scores.home, { 9: 2 })
  assert.deepEqual(stats.runs.remaining, { away: 2, home: 2 })
  assert.equal(stats.final.status, 'caption')
  assert.equal(stats.final.winner, 'home')
  assert.match(stats.description, /추정/)
  assert.equal(finalState({ ...data, endConfirmedByUser: true }).status, 'confirmed')
  assert.deepEqual(finalState({ ...data, graphics: [] }), { score: [2, 4], winner: null, status: 'open' })
})

test('two-strike contact becomes a possible foul only once the same hitter faces another pitch', () => {
  const book = new RecordBook()
  feed(book, 0, 9000, { counts: [1, 2, 1] })
  const events = [action(1, 1000), action(2, 1250, 'contact', 1), action(3, 5500)]
  const d = dataFor(book, { events })
  const initial = deriveGame(d)
  assert.equal(initial.groups.length, 1)
  const pitch = initial.groups[0].pitches[0]
  assert.equal(pitch.possibleFoul, true)
  assert.equal(pitch.known, 5700)
  assert.equal(pitch.suggestion, null)
  assert.equal(initial.combined.length, 0)
  const labels = () => collection(d).filter((frame) => frame.items.some((e) => e.text.includes('파울')))
  assert.deepEqual(
    labels().map((f) => f.known),
    [5700]
  )
  events[1].kind = 'swing'
  assert.deepEqual(labels(), [])
  events[1].kind = 'contact'
  events[2].review = 'reject'
  assert.deepEqual(labels(), [])
  delete events[2].review
  d.graphics = d.graphics.filter((g) => g.field !== 'batter')
  assert.deepEqual(labels(), [])
  const interrupted = new RecordBook()
  feed(interrupted, 0, 2000, { counts: [1, 2, 1] })
  interrupted.feed(2000, { kind: 'advert' })
  feed(interrupted, 2250, 9000, { counts: [1, 2, 1] })
  const afterBreak = deriveGame(dataFor(interrupted, { events }))
  assert.equal(afterBreak.groups.length, 2)
  assert.ok(!afterBreak.groups[0].last.possibleFoul)
})

test('a swing, extra out, score or movement alone never assigns hits, strikeouts or RBIs', () => {
  const data = gameData()
  data.graphics = data.graphics.filter((g) => g.field !== 'call')
  const game = deriveGame(data)
  assert.equal(game.groups[0].draft.code, 'K')
  assert.equal(game.groups[1].draft.code, null)
  assert.equal(game.auto.length, 0)
  assert.match(game.groups[1].last.title, /득점/)
  data.analysis.vision.events = []
  assert.equal(deriveGame(data).groups.length, 0)
})

test('reviews replace matching automatic entries exactly once, and rejected evidence stops supporting them', () => {
  const data = gameData()
  data.analysis.plays = [
    manualPlay({ ...deriveGame(data).groups[1].draft, code: '2B', rbi: 1, runners: '대주자' }, 6750)
  ]
  const game = deriveGame(data)
  assert.equal(game.combined.length, 2)
  assert.equal(game.groups[1].record.code, '2B')
  const stats = scorecard(data)
  assert.equal(stats.confirmed.pa, 1)
  assert.equal(stats.provisional.home.batters[1].hr, 0)
  assert.equal(stats.provisional.home.batters[1].hits, 1)
  data.analysis.plays = []
  data.analysis.vision.events.find((e) => e.kind === 'swing' && e.related === 4).review = 'reject'
  assert.deepEqual(
    deriveGame(data).auto.map((p) => p.code),
    ['K']
  )
  data.analysis.vision.events[1].review = 'reject'
  assert.equal(deriveGame(data).auto.length, 0)
})

test('outcomes never cross blackouts, advertisements, unreadable scores, repeats or another delivery', () => {
  for (const kind of [
    'manual',
    'black',
    'advert',
    'review',
    'absent',
    'unreadable',
    'frozen',
    'gap',
    'repeat',
    'pitch'
  ]) {
    const data = gameData()
    const book = new RecordBook()
    feed(book, 0, 4500, { counts: [1, 2, 1] })
    if (['repeat', 'pitch'].includes(kind)) {
      data.analysis.vision.events.splice(3, 0, action(10, 4550, kind))
      feed(book, 4500, 4750, { counts: [1, 2, 1] })
    } else feed(book, 4500, 4750, { kind })
    feed(book, 4750, 6000, { counts: [0, 0, 2], graphics: { call: 'K', slot: 5, batter: '박건우' } })
    const game = deriveGame(dataFor(book, data.analysis.vision))
    const check = game.groups.flatMap((g) => g.pitches).find((p) => p.id === 2)
    assert.equal(check.eligible, false, kind)
    assert.equal(check.after.call, undefined, kind)
  }
})

test('captions require a unique batter and supporting context, rejecting stale, mismatched and conflicting data', () => {
  for (const variant of ['lineup', 'wrong-side', 'early', 'unknown', 'contact', 'different-pitch']) {
    const d = gameData()
    if (variant === 'lineup') d.analysis.lineup = []
    if (variant === 'wrong-side') d.graphics.find((g) => g.field === 'side').value = 'away'
    if (variant === 'early') d.graphics.find((g) => g.value === 'K').at = 3800
    if (variant === 'unknown') d.graphics = d.graphics.filter((g) => g.field !== 'batter')
    if (variant === 'contact') d.analysis.vision.events.splice(3, 0, action(12, 4500, 'contact', 2))
    if (variant === 'different-pitch') d.counts[1].values = [1, 1, 1]
    assert.ok(!deriveGame(d).auto.some((p) => p.code === 'K'), variant)
  }
})

test('overlapping interruptions invalidate a pitch even when the anchor is in a good frame', () => {
  const b = new RecordBook()
  feed(b, 0, 1750)
  feed(b, 1750, 2000, { kind: 'advert' })
  feed(b, 2000, 4750, { counts: [1, 2, 1] })
  feed(b, 4750, 6500, { counts: [0, 0, 2], graphics: { call: 'K', slot: 5, batter: '박건우' } })
  const d = dataFor(b, gameData().analysis.vision)
  const pitch = d.analysis.vision.events[1]
  pitch.startMs = 1999
  assert.ok(!deriveGame(d).groups.some((g) => g.ms === pitch.ms))
  assert.ok(!collection(d).some((f) => f.items.some((i) => i.action?.id === pitch.id)))
  pitch.startMs = 2000
  assert.ok(deriveGame(d).auto.some((p) => p.code === 'K'))
})

test('abstains when home run total conflicts with observed runners, or an out or sacrifice lacks supporting changes', () => {
  const d = gameData()
  const prior = d.graphics.find((g) => g.field === 'bases')
  const label = d.graphics.find((g) => g.value === 'HR')
  for (const mask of [0, 3, 5, 6, 7]) {
    prior.value = mask
    assert.equal(deriveGame(d).groups[1].automatic, undefined)
  }
  prior.value = 2
  assert.equal(deriveGame(d).groups[1].automatic.code, 'HR')
  for (const code of ['SF', 'FO', 'SH', 'GO']) {
    label.value = code
    assert.equal(deriveGame(d).groups[1].automatic, undefined)
  }
})

test('real measured Korean news excerpts retain movement evidence without invented scoreboard data', () => {
  for (const [name, length] of [
    ['mbc-motion', 2],
    ['mbc-plate', 2],
    ['mbc-running', 0]
  ]) {
    const data = parseArchive(
      readFileSync(new URL('../../docs/broadcast/' + name + '.json', import.meta.url), 'utf8')
    )
    const game = deriveGame(data)
    assert.equal(game.groups.length, length)
    assert.equal(game.auto.length, 0)
    assert.equal(finalState(data).status, 'unknown')
    if (name === 'mbc-motion') assert.equal(game.groups[0].last.actions.length, 6)
  }
})

test('resync never allocates runs; a later downward correction invalidates the earlier split', () => {
  const d = gameData()
  d.events.push({ at: 13100, confirmed: 13600, inning: 9, away: 2, home: 5, type: 'resync' })
  assert.equal(runSummary(d).remaining.home, 3)
  assert.equal(finalState(d).winner, null)
  d.events.push({ at: 14000, confirmed: 14500, inning: 9, away: 2, home: 2, type: 'corrected' })
  assert.deepEqual(runSummary(d).scores.home, {})
  assert.equal(runSummary(d).remaining.home, 2)
})
