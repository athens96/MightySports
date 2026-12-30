import test from 'node:test'
import assert from 'node:assert/strict'
import { RecordBook } from '../public/record.mjs'
import { parseLineup } from '../public/lineup.mjs'
import { deriveGame, turnPitches, scorecard } from '../public/game.mjs'
import { collection, collectionStats, collectionMenu } from '../public/collection.mjs'
import { action, feed, dataFor } from './game-fixture.mjs'
import { revisePlay } from '../public/analysis.mjs'

function motion(id, ms) {
  const e = action(id, ms)
  const path = (x) =>
    Array.from({ length: 8 }, (_, i) => ({ ms: ms - 20 + i * 33, x: x + 2 * i, y: 235 + i }))
  e.endMs = ms + 220
  e.confirmed = ms + 400
  e.ball = path(467)
  e.player = path(410)
  e.platePlayers = { batter: path(510), catcher: path(560) }
  return e
}

function latePair(change = {}) {
  const b = new RecordBook()
  for (let ms = 0; ms < 12000; ms += 250)
    b.feed(ms, { kind: ms === 5500 && change.breakAt ? change.breakAt : 'absent' })
  feed(b, 12000, 16000, { counts: [1, 0, 0], graphics: { bases: 0 } })
  feed(b, 16000, 20000, { counts: change.end ?? [1, 1, 0], graphics: { bases: 0, ...change.patch } })
  const events = [motion(1, 2200), motion(2, 12150)]
  if (change.extra) events.push(action(3, 14400, change.extra))
  return dataFor(b, { events })
}
test('a pair at the first scoreboard needs independent counts, matching names and both measured deliveries', () => {
  const d = latePair()
  const g = deriveGame(d)
  const t = g.turns[0]
  assert.equal(turnPitches(t).total, 2)
  assert.equal(turnPitches(t).lastId, 2)
  assert.deepEqual(
    t.links.map((l) => l.pitchId),
    [1, 2]
  )
  assert.equal(t.links[0].known, 16500)
  assert.deepEqual(g.groups[0].pitches[0].prior, {})
  const frames = collection(d)
  const recovery = frames.findIndex((f) => f.items.some((x) => x.text.includes('첫 두 투구')))
  assert.equal(frames[recovery].known, 16500)
  const { labels, stops } = collectionMenu(d, frames)
  const player = Object.keys(labels).find((k) => labels[k].includes('한이준'))
  assert.ok(stops[player].includes(recovery))
  assert.equal(
    stops[player].some((i) => frames[i].known < 12000),
    false
  )
  assert.equal(scorecard(d).provisional.pa, 0)
  for (const options of [
    { breakAt: 'advert' },
    { breakAt: 'black' },
    { patch: { bases: 1 } },
    { patch: { batter: '박건우', slot: 5 } },
    { patch: { pitcher: '다른투수' } },
    { end: [1, 1, 1] },
    { end: [1, 0, 0] },
    { end: [0, 2, 0] },
    { extra: 'repeat' },
    { extra: 'pitch' }
  ]) {
    const check = deriveGame(latePair(options))
    assert.ok(!check.turns.flatMap((t) => t.links ?? []).some((l) => l.secondCount), JSON.stringify(options))
  }
  const foul = latePair()
  foul.analysis.vision.events.splice(1, 0, action(3, 3450, 'inplay', 1))
  assert.equal(deriveGame(foul).groups[0].last.linked, undefined)
})

function afterCaption({ gap, code = '1-1|1B', extra, blank } = {}) {
  const b = new RecordBook()
  const batter = { inning: 1, counts: [0, 0, 1], graphics: { bases: 1 } }
  feed(b, 0, 2500, { ...batter, graphics: { slot: 3, batter: '전선수', bases: 1 } })
  feed(b, 2500, 5000, batter)
  for (let ms = 5000; ms < 24000; ms += 250) b.feed(ms, { kind: ms === 7000 && gap ? gap : 'absent' })
  feed(b, 24000, 27000, { ...batter, graphics: { slot: 5, batter: '박건우', bases: 3 } })
  feed(b, 27000, 30000, { ...batter, inning: 2 })
  for (let ms = 30000; ms < 32000; ms += 250) b.feed(ms, { kind: 'absent', recap: code })
  feed(b, 32000, 35000, { ...batter, inning: 2 })
  const pitch = motion(1, 11500)
  const cut = action(2, 13000, 'inplay', 1)
  const ball = { ...action(3, 14500, 'flight', 1), view: 'field', ball: motion(3, 14500).ball }
  const events = [pitch, cut]
  if (!blank) events.push(ball)
  if (extra) events.push(action(4, 18400, extra))
  const follow = [
    { pitchId: 1, ms: 11500, known: 14767, cut: 12700, plateMs: 550, fieldMs: 1770, samples: 79 }
  ]
  return dataFor(b, { events, follow }, parseLineup('P,김도윤,17', '3,전선수,19\n4,한이준,00\n5,박건우,7'))
}

test('a lone measured hit after the name disappears waits for the returning recap before attribution', () => {
  const d = afterCaption()
  const g = deriveGame(d)
  const t = g.turns.find((t) => t.slot === 4)
  assert.equal(t.links[0].afterCaption, true)
  assert.equal(t.links[0].known, 32500)
  assert.equal(g.auto[0].ms, 11500)
  assert.equal(g.auto[0].code, '1B')
  assert.equal(g.auto[0].no, '00')
  assert.equal(g.auto[0].pitcherNo, '17')
  assert.equal(scorecard(d).confirmed.pa, 0)
  const frames = collection(d)
  assert.equal(frames.find((f) => f.counts.auto).known, 32500)
  assert.equal(frames.find((f) => f.known === 11900).items.find((x) => x.action)?.participants, undefined)
  revisePlay(d.analysis, null, g.auto[0], 25000)
  const edited = collection(d)
  assert.deepEqual(edited.at(-1).counts.auto, 0)
  assert.equal(collectionStats(d, edited).at(edited.length - 1).checked, 1)
  assert.equal(scorecard(d).plateLog.filter((r) => r.batter === '한이준' && r.inning === 1).length, 1)
  for (const opts of [
    { gap: 'advert' },
    { gap: 'review' },
    { gap: 'manual' },
    { extra: 'pitch' },
    { extra: 'repeat' },
    { blank: true },
    { code: '1-0|FO' }
  ]) {
    assert.equal(deriveGame(afterCaption(opts)).auto.length, 0, JSON.stringify(opts))
  }
  for (const mutate of [
    (v) => v.events[0].ball.pop() && v.events[0].ball.splice(2),
    (v) => (v.events[0].hold = true),
    (v) => (v.events[0].platePlayers.batter = []),
    (v) => (v.follow = []),
    (v) => (v.events[2].review = 'reject')
  ]) {
    const d = afterCaption()
    mutate(d.analysis.vision)
    assert.equal(deriveGame(d).auto.length, 0)
  }
})

function heldPair({
  extra,
  stop,
  counts = [1, 2, 1],
  tally = 38,
  bases = 2,
  first = false,
  view = true
} = {}) {
  const b = new RecordBook()
  const prior = { counts: [0, 2, 1], graphics: { pitchTally: first ? 36 : 37 } }
  feed(b, 0, 4000, prior)
  for (let ms = 4000; ms < 26000; ms += 250) b.feed(ms, { kind: stop && ms === 17000 ? stop : 'absent' })
  feed(b, 26000, 30000, { ...prior, graphics: { pitchTally: 37 } })
  feed(b, 30000, 37500, { counts, graphics: { pitchTally: tally, bases } })
  const events = [motion(1, 25500)]
  if (extra) events.push(action(2, 28500, extra))
  const f = { pitchId: 1, ms: 25500, known: 28750, samples: 79, plateMs: 2600, fieldMs: 0, cut: null }
  return dataFor(b, { events, follow: view ? [f] : [] })
}
test('a late return of both names requires the same pair and one independent step on both counters', () => {
  for (const first of [false, true]) {
    const d = heldPair({ first })
    const g = deriveGame(d)
    const p = g.groups[0].last
    assert.deepEqual(p.prior, {})
    assert.equal(p.linked.batter, '한이준')
    assert.equal(p.linked.pitcher, '김도윤')
    assert.equal(p.linked.known, 30500)
    assert.deepEqual(p.linked.tallyStep, [37, 38])
    assert.deepEqual(p.linked.countStep, [
      [0, 2, 1],
      [1, 2, 1]
    ])
    assert.equal(turnPitches(g.turns[0]).total, 1)
    assert.equal(g.auto.length, 0)
    const frames = collection(d)
    assert.equal(frames.find((f) => f.items.some((i) => i.kind === '자막 연결')).known, 30500)
  }
  for (const patch of [
    { extra: 'pitch' },
    { extra: 'repeat' },
    { stop: 'advert' },
    { stop: 'black' },
    { stop: 'manual' },
    { bases: 4 },
    { tally: 39 },
    { tally: 37 },
    { counts: [2, 2, 1] },
    { counts: [1, 2, 2] },
    { view: false }
  ])
    assert.equal(deriveGame(heldPair(patch)).groups[0]?.last.linked, undefined, JSON.stringify(patch))
})

function overlappingRadar({ tally = 29, other = false, extra = false, silent = false, gap = false } = {}) {
  const b = new RecordBook()
  feed(b, 0, 6000, { graphics: { pitchTally: 27 } })
  const hide = { pitcher: null }
  feed(b, 6000, 9500, { graphics: { ...hide, mph: 81 } })
  feed(b, 9500, 16000, { graphics: hide })
  if (gap) b.feed(16000, { kind: 'advert' })
  feed(b, gap ? 16250 : 16000, 32000, { graphics: hide })
  feed(b, 32000, 35500, { graphics: { ...hide, mph: silent ? undefined : 89 } })
  feed(b, 35500, 42000, { graphics: { pitcher: other ? '선수교체' : '김도윤', pitchTally: tally } })
  const events = [motion(1, 2000), motion(3, 28000)]
  if (extra) events.splice(1, 0, motion(2, 13000))
  return dataFor(b, { events })
}
test('two measured deliveries and the same pitcher bracketing two speed panels can recover a covered name', () => {
  const d = overlappingRadar()
  const g = deriveGame(d)
  const p = g.groups.at(-1).last
  assert.equal(p.prior.pitcher, undefined)
  assert.deepEqual(p.linked?.coveredBySpeed, [27, 29])
  assert.equal(p.linked.known, 36000)
  assert.equal(p.linked.pitcher, '김도윤')
  assert.equal(p.speed.known, 36000)
  assert.equal(g.auto.length, 0)
  for (const patch of [
    { tally: 28 },
    { tally: 31 },
    { other: true },
    { extra: true },
    { silent: true },
    { gap: true }
  ])
    assert.equal(
      deriveGame(overlappingRadar(patch)).groups.at(-1).last.linked,
      undefined,
      JSON.stringify(patch)
    )
})

function coveredArm({
  first = false,
  replacement = false,
  interruption,
  extra,
  notPlate = false,
  afterCount
} = {}) {
  const book = new RecordBook()
  const prior = first ? [0, 0, 1] : [3, 2, 1]
  const ms = first ? 2400 : 20400
  const reset = ms + (first ? 10600 : 7600)
  let begin = 0
  if (!first) {
    feed(book, 0, 6000, { counts: prior })
    begin = 6000
  }
  const gap = { counts: prior, graphics: { pitcher: null } }
  feed(book, begin, ms + 1100, gap)
  const split = ms + 1100
  book.feed(
    split,
    interruption
      ? { kind: interruption }
      : {
          kind: 'score',
          away: 2,
          home: 2,
          inning: 9,
          counts: prior,
          graphics: { side: 'home', batter: '한이준', slot: 4, bases: 2 }
        }
  )
  feed(book, split + 250, reset, gap)
  feed(book, reset, reset + 9000, {
    counts: afterCount ?? (first ? [0, 1, 1] : prior),
    graphics: { pitcher: replacement ? '이정수' : '김도윤' }
  })
  const e = motion(1, ms)
  const events = [e]
  if (extra) events.push(action(2, ms + 6500, extra))
  const f = {
    pitchId: 1,
    ms,
    known: ms + 3250,
    samples: 79,
    plateMs: notPlate ? 350 : 2600,
    fieldMs: notPlate ? 1250 : 0,
    cut: notPlate ? ms + 1000 : null
  }
  return dataFor(book, { events, follow: [f] })
}
test('a covered pitcher returns only on a confirmed first count or between identical pitcher captions in the same turn', () => {
  for (const first of [true, false]) {
    const d = coveredArm({ first }),
      g = deriveGame(d)
    const t = g.turns[0],
      p = g.groups[0].pitches[0]
    assert.equal(p.prior.pitcher, undefined)
    assert.equal(p.linked?.armReturn, true)
    assert.equal(p.linked.pitcher, '김도윤')
    assert.equal(p.linked.pitcherNo, '17')
    assert.deepEqual(p.linked.missing, ['pitcher'])
    assert.equal(p.linked.known, first ? 13500 : 28500)
    assert.equal(turnPitches(t).total, 1)
    const frames = collection(d)
    const action = frames.flatMap((f) => f.items).find((x) => x.action)
    assert.equal(action.participants.pitcher, '')
    assert.equal(frames.find((f) => f.items.some((x) => x.kind === '자막 연결')).known, p.linked.known)
    for (const change of [
      { interruption: 'advert' },
      { interruption: 'manual' },
      { interruption: 'review' },
      { extra: 'pitch' },
      { extra: 'repeat' },
      { notPlate: true },
      { replacement: true },
      { afterCount: [2, 1, 1] }
    ]) {
      const g = deriveGame(coveredArm({ first, ...change }))
      assert.equal(g.groups[0]?.pitches[0].linked, undefined, JSON.stringify({ first, ...change }))
    }
  }
})

function secondHidden({ tally = 29, ending = [1, 2, 1], stop, wrong, other, skip } = {}) {
  const b = new RecordBook()
  feed(b, 0, 6500, { counts: [0, 1, 1], graphics: { pitchTally: 27 } })
  for (let ms = 6500; ms < 27500; ms += 250) b.feed(ms, { kind: ms === 9500 && stop ? stop : 'absent' })
  feed(b, 27500, 29000, { counts: ending, graphics: { pitcher: null } })
  for (let ms = 29000; ms < 32300; ms += 250) b.feed(ms, { kind: 'absent' })
  feed(b, 32500, 40000, {
    counts: ending,
    graphics: { pitchTally: tally, pitcher: wrong ? '다른투수' : '김도윤' }
  })
  const events = [motion(1, 3000), motion(2, 23000), action(3, 23300, 'swing', 2)]
  if (other) events.splice(1, 0, action(4, 12000, other))
  if (skip) events.pop()
  const follow = events
    .filter((e) => e.kind === 'pitch')
    .map(({ id, ms }) => ({
      pitchId: id,
      ms,
      known: ms + 3250,
      cut: null,
      samples: 79,
      plateMs: id === 2 ? 650 : 2450,
      fieldMs: 0
    }))
  return dataFor(b, { events, follow })
}
test('a covered second delivery requires two distinct lamps, two pitches on the counter and a bracketed pair', () => {
  const d = secondHidden(),
    g = deriveGame(d)
  const p = g.groups.flatMap((g) => g.pitches).find((p) => p.id === 2)
  assert.equal(p.linked.paired, true)
  assert.deepEqual(p.prior, {})
  assert.deepEqual(p.linked.tallyStep, [27, 29])
  assert.equal(p.linked.known, 33000)
  assert.equal(scorecard(d).provisional.pa, 0)
  assert.equal(collection(d).find((f) => f.items.some((i) => i.kind === '자막 연결')).known, 33000)
  for (const patch of [
    { tally: 28 },
    { tally: 30 },
    { skip: true },
    { ending: [1, 1, 1] },
    { ending: [2, 1, 1] },
    { ending: [1, 2, 2] },
    { stop: 'advert' },
    { stop: 'black' },
    { wrong: true },
    { other: 'pitch' },
    { other: 'repeat' }
  ])
    assert.ok(
      !deriveGame(secondHidden(patch)).turns.some((t) => t.links?.some((l) => l.paired)),
      JSON.stringify(patch)
    )
})

function twoBalls({
  gap = 'absent',
  tally = 36,
  out = 0,
  arm = '김도윤',
  number = 33,
  base = 0,
  thrower = arm
} = {}) {
  const book = new RecordBook()
  feed(book, 0, 6500, { inning: 7, counts: [2, 1, 0], graphics: { bases: 0, pitchTally: number } })
  for (let ms = 6500; ms < 30250; ms += 250) book.feed(ms, { kind: 'absent' })
  const row = (balls, shown, pitcher = '김도윤') => ({
    inning: 7,
    home: 3,
    counts: [balls, 0, out],
    graphics: { batter: '박건우', slot: 5, bases: base, pitchTally: shown, pitcher }
  })
  feed(book, 30250, 32250, row(0, 34))
  for (let ms = 32250; ms < 43750; ms += 250) book.feed(ms, { kind: ms === 38000 ? gap : 'absent' })
  feed(book, 43750, 46500, row(1, 35, arm))
  feed(book, 46500, 50000, row(2, null, null))
  feed(book, 50000, 56000, row(2, tally, thrower))
  const events = [motion(1, 2000), action(2, 2350, 'swing', 1), motion(3, 30000), motion(4, 42000)]
  const follow = events
    .filter((e) => e.kind === 'pitch')
    .map(({ id, ms }) => ({
      pitchId: id,
      ms,
      known: ms + 3250,
      cut: id === 4 ? null : ms + 1550,
      samples: 79,
      plateMs: id === 4 ? 2500 : 900,
      fieldMs: id === 4 ? 0 : 1550
    }))
  return dataFor(book, { events, follow })
}
test('two consecutive post-resync counts can identify an earlier delivery, but the run remains a video suggestion', () => {
  const d = twoBalls(),
    g = deriveGame(d)
  const t = g.turns[1]
  assert.deepEqual(
    t.links.map((l) => l.pitchId),
    [3, 4]
  )
  assert.deepEqual(t.links[0].resyncTally, [34, 35, 36])
  assert.equal(t.links[0].known, 50500)
  assert.deepEqual(g.groups.flatMap((g) => g.pitches).find((z) => z.id === 3).prior, {})
  assert.equal(g.estimates[0].code, 'HR')
  assert.equal(g.estimates[0].known, 50500)
  assert.deepEqual(
    collection(d)
      .filter((f) => f.items.some((i) => i.kind === '영상 추정'))
      .map((f) => f.known),
    [50500]
  )
  assert.equal(scorecard(d).provisional.pa, 0)
  for (const change of [
    { gap: 'advert' },
    { gap: 'frozen' },
    { tally: 35 },
    { tally: 37 },
    { arm: '새투수' },
    { thrower: '다른투수' },
    { base: 1 },
    { number: 34 },
    { out: 1 }
  ]) {
    const h = deriveGame(twoBalls(change))
    assert.equal(h.estimates.length, 0, JSON.stringify(change))
    if (!change.number && !change.out && !change.base)
      assert.ok(!h.turns.flatMap((t) => t.links ?? []).some((l) => l.resyncTally))
  }
  for (const mutate of [
    (v) => v.events.splice(1, 1),
    (v) => v.events.splice(3, 0, action(5, 35600, 'repeat')),
    (v) => v.events[3].ball.splice(3),
    (v) => v.events[2].player.splice(4),
    (v) => v.follow.pop(),
    (v) => (v.events[2].hold = true)
  ]) {
    const z = twoBalls()
    mutate(z.analysis.vision)
    assert.equal(deriveGame(z).estimates.length, 0, String(mutate))
  }
})

function afterLongBreak(opts = {}) {
  const b = new RecordBook()
  const counts = [0, 0, 2]
  feed(b, 0, 8000, { counts, graphics: { pitchTally: opts.old ?? 11 } })
  for (let ms = 8000; ms < 53000; ms += 250)
    b.feed(ms, { kind: ms === 26000 && opts.stop ? opts.stop : 'absent' })
  const radar = { mph: 77, pitcher: null }
  feed(b, 53000, 54000, { counts, graphics: radar })
  feed(b, 54000, 57000, { counts: [1, 0, 2], graphics: radar })
  feed(b, 57000, 73500, { counts: [1, 0, 2], graphics: { pitchTally: 13 } })
  feed(b, 73500, 74500, { counts: [1, 0, 2], graphics: opts.noRadar ? { pitcher: null } : radar })
  const end = opts.counts ?? [2, 0, 2]
  feed(b, 74500, 78000, { counts: end, graphics: opts.noRadar ? { pitcher: null } : radar })
  feed(b, 78000, 83000, { counts: end, graphics: { pitchTally: opts.tally ?? 14, ...opts.patch } })
  const events = [motion(1, 49300), motion(3, 69500)]
  const follow = events.map((e) => ({
    pitchId: e.id,
    ms: e.ms,
    known: e.ms + 3250,
    samples: 79,
    plateMs: 2600,
    fieldMs: 0,
    cut: null
  }))
  if (opts.extra) events.splice(1, 0, action(2, 60600, opts.extra))
  if (opts.single) follow.pop()
  return dataFor(b, { events, follow })
}
test('two fresh radar readings and consecutive counts identify a name only when the second tally returns', () => {
  const d = afterLongBreak()
  const g = deriveGame(d)
  const first = g.groups.flatMap((g) => g.pitches).find((p) => p.id === 1)
  assert.deepEqual(first.prior, {})
  assert.deepEqual(first.linked?.returnTally, [13, 14])
  assert.equal(first.linked.known, 78500)
  assert.equal(first.linked.readAt, 57500)
  assert.equal(g.auto.length, 0)
  assert.equal(turnPitches(g.turns[0]).total, 2)
  assert.equal(collection(d).find((f) => f.items.some((i) => i.kind === '자막 연결')).known, 78500)
  for (const patch of [
    { stop: 'advert' },
    { stop: 'black' },
    { old: 9 },
    { tally: 15 },
    { counts: [2, 0, 1] },
    { counts: [1, 0, 2] },
    { patch: { bases: 3 } },
    { patch: { pitcher: '투수교체' } },
    { noRadar: true },
    { single: true },
    { extra: 'pitch' },
    { extra: 'repeat' }
  ]) {
    const g = deriveGame(afterLongBreak(patch))
    // A hard stop may allow a separate, entirely post-break first count.
    // Never carry the pre-break pair across that boundary.
    const link = g.groups.flatMap((g) => g.pitches).find((p) => p.id === 1)?.linked
    if (patch.stop && link) assert.ok(link.from > 26000 && !link.returnTally)
    else assert.equal(link, undefined, JSON.stringify(patch))
  }
})
