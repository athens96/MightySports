import test from 'node:test'
import assert from 'node:assert/strict'
import { RecordBook } from '../public/record.mjs'
import { deriveGame, scorecard } from '../public/game.mjs'
import { collection, collectionMenu, collectionStats } from '../public/collection.mjs'
import { manualPlay } from '../public/scoring.mjs'
import { estimateData as scenario, action, feed, dataFor } from './game-fixture.mjs'

const suggestion = (opts) => deriveGame(scenario(opts)).estimates[0]
function beforeChange({ strikes = 1, bases = 1, outs = 1, skip, stop, runners = true, more = false } = {}) {
  const b = new RecordBook()
  const patch = { inning: 4, counts: [1, strikes, outs], graphics: { bases, pitchTally: 31 } }
  feed(b, 0, 5000, patch)
  feed(b, 5000, 6000, { ...patch, graphics: { bases, pitchTally: more ? 33 : 32 } })
  if (stop) b.feed(6000, { kind: 'black' })
  for (let ms = 6250; ms < 9500; ms += 250)
    b.feed(ms, { kind: 'absent', rhe: skip ? undefined : '2/4/0,2/4/1' })
  for (let ms = 9500; ms < 13000; ms += 250) b.feed(ms, { kind: 'intermission' })
  feed(b, 13000, 15500, {
    inning: 5,
    counts: [0, 0, 0],
    graphics: { side: 'away', slot: 1, batter: '이정수', pitcher: undefined, bases: 0 }
  })
  const v = scenario({ field: true }).analysis.vision
  v.events.push(action(2, 2410, 'swing', 1), { ...action(3, 3200, 'inplay', 1), view: 'field' })
  if (runners)
    v.events.push({
      ...action(4, 3670, 'run', 1),
      view: 'running',
      player: Array.from({ length: 6 }, (_, i) => ({
        x: 400 + i * 12,
        foot: 303,
        ms: 3570 + i * 40,
        joints: Array(24).fill(-1)
      }))
    })
  return dataFor(b, v)
}
test('when a runner is forced a third out does not establish that the hitter was out', () => {
  for (const bases of [1, 3, 5, 7]) {
    const d = beforeChange({ outs: 2, bases })
    const row = scorecard(d)
    const [e] = row.estimates
    assert.equal(e.code, null)
    assert.equal(e.playState.outs, 1)
    assert.match(e.label, /선행 주자/)
    assert.equal(row.provisional.pa, 0)
  }
  assert.equal(scorecard(beforeChange({ outs: 2, bases: 0 })).estimates[0].code, 'OUT')
})

test('a possible inning-ending double play needs base occupancy, motion, the totals and the next half', () => {
  const d = beforeChange()
  const s = scorecard(d)
  assert.equal(s.estimates[0].code, 'DP')
  assert.equal(s.estimates[0].known, 13500)
  assert.equal(s.estimates[0].playState.outs, 2)
  assert.equal(s.provisional.pa, 0)
  assert.equal(s.confirmed.pa, 0)
  for (const patch of [
    { skip: true },
    { stop: true },
    { strikes: 2 },
    { bases: 0 },
    { runners: false },
    { more: true }
  ]) {
    assert.deepEqual(deriveGame(beforeChange(patch)).estimates, [])
  }
  d.analysis.vision.events = d.analysis.vision.events.filter((e) => e.kind !== 'swing')
  assert.deepEqual(deriveGame(d).estimates, [])
})
test('plate camera, pitch trajectory, hitter and fresh count must agree on K or walk', () => {
  assert.equal(suggestion().code, 'K')
  assert.equal(suggestion({ balls: 3, outs: 0, to: 1 }).code, 'BB')
  assert.equal(suggestion({ balls: 3, outs: 0, from: 7, to: 7, runs: 1 }).code, 'BB')
  assert.equal(suggestion({ outs: 0, to: 1 }), undefined)
  assert.equal(suggestion({ strikes: 1 }), undefined)
  assert.equal(suggestion({ newCount: 1 }), undefined)
  assert.equal(suggestion({ balls: 3, outs: 0, from: 1, to: 5 }), undefined)
  for (const change of [
    (v) => (v.events[0].player = []),
    (v) => delete v.events[0].platePlayers,
    (v) => v.events[0].ball.pop(),
    (v) => (v.events[0].hold = true),
    (v) => (v.events[0].review = 'reject'),
    (v) => (v.follow[0].cut = 2900),
    (v) => delete v.follow
  ]) {
    const d = scenario()
    change(d.analysis.vision)
    assert.deepEqual(deriveGame(d).estimates, [])
  }
})

function partialPlate() {
  const book = new RecordBook()
  const patch = { counts: [0, 2, 1], graphics: { bases: 0, pitchTally: 5 } }
  feed(book, 0, 5200, patch)
  feed(book, 5250, 7000, { ...patch, graphics: { ...patch.graphics, mph: 89 } })
  feed(book, 7000, 7900, { ...patch, counts: [0, 2, 2] })
  feed(book, 8000, 12000, {
    counts: [0, 0, 2],
    graphics: { slot: 5, batter: '박건우', pitchTally: 6, bases: 0 }
  })
  const v = scenario().analysis.vision
  const p = v.events[0]
  p.ball = Array.from({ length: 9 }, (_, i) => ({ ms: 2000 + 33 * i, x: 390 + i * 9, y: 229 + i }))
  p.endMs = 2300
  p.confirmed = 2420
  v.events.push({
    ...action(2, 2390, 'swing', 1),
    signals: ['swingArc'],
    player: p.ball.slice(0, 7).map(({ ms }) => ({ ms: ms + 300, x: 545, y: 225 })),
    startMs: 2300,
    endMs: 2530
  })
  Object.assign(v.follow[0], { plateMs: 317, cut: 5120 })
  return dataFor(book, v)
}
test('a brief three-person view needs the swing, radar and the same pitcher plus one count for a strikeout hint', () => {
  const s = scorecard(partialPlate())
  assert.equal(s.estimates?.[0]?.code, 'K')
  assert.match(s.estimates[0].reason, /구속 자막/)
  assert.equal(s.provisional.pa, 0)
  for (const edit of [
    (d) => (d.graphics = d.graphics.filter((g) => g.field !== 'mph')),
    (d) => (d.graphics.findLast((g) => g.field === 'pitchTally').value = 7),
    (d) => d.analysis.vision.events.pop(),
    (d) => d.analysis.vision.events[1].player.pop() && d.analysis.vision.events[1].player.pop(),
    (d) => (d.analysis.vision.follow[0].cut = 3770),
    (d) => (d.analysis.vision.follow[0].fieldMs = 250),
    (d) => d.analysis.vision.events[0].ball.splice(0, 2),
    (d) => d.analysis.vision.events.push(action(9, 3410, 'contact', 1))
  ]) {
    const d = partialPlate()
    edit(d)
    assert.equal(deriveGame(d).estimates.length, 0)
  }
})
test('field camera only describes the visible advances and does not label the hit type', () => {
  assert.equal(suggestion({ field: true }).code, 'OUT')
  assert.equal(suggestion({ field: true, from: 1, outs: 2 }).code, 'DP')
  assert.equal(suggestion({ field: true, outs: 0, to: 1 }).code, 'REACH')
  assert.equal(suggestion({ field: true, outs: 0, to: 2 }).code, null)
  assert.match(suggestion({ field: true, outs: 0, to: 2 }).label, /2루/)
  assert.equal(suggestion({ field: true, outs: 0, from: 1, runs: 2 }).code, 'HR')
  assert.match(suggestion({ field: true, from: 4, runs: 1 }).label, /희생타/)
  const moved = suggestion({ field: true, from: 2, to: 4 })
  assert.match(moved.label, /2루 주자 → 3루 주자/)
  assert.equal(moved.code, null)
  assert.equal(suggestion({ field: true, outs: 0, to: 3 }), undefined)
})
function closePlay(patch = {}) {
  const d = scenario({ field: true, ...patch })
  const runner = Array.from({ length: 15 }, (_, i) => {
    const x = 390 + i * 15
    return {
      ms: 4200 + i * 100,
      x,
      foot: Math.round(458 - 0.48 * (x - 390)),
      joints: Array(24).fill(24),
      diamond: [-417, 844, 482, -231, -640, -174, 342]
    }
  })
  const run = {
    ...action(3, 4200, 'run', 1),
    player: runner,
    startMs: 4200,
    endMs: 5600,
    confirmed: 5800,
    signals: ['firstLane'],
    view: 'running',
    shotStart: 4100
  }
  const waiting = {
    ...run,
    id: 4,
    signals: ['legs'],
    player: runner.map((p) => ({ ...p, x: 548, foot: 379 }))
  }
  d.analysis.vision.events.push(action(2, 3000, 'inplay', 1), run, waiting)
  return d
}
test('with two strikes, an inning-ending double play also requires two flights and a runner and fielder at first', () => {
  function make() {
    const d = beforeChange({ strikes: 2, runners: false })
    const events = d.analysis.vision.events
    events[1].signals = ['swingArc']
    const [runner, other] = closePlay().analysis.vision.events.slice(-2)
    const player = { ...other, id: 7, player: other.player.map((p) => ({ ...p, x: 220, foot: 240 })) }
    const flight = (id, ms) => ({
      ...action(id, ms, 'flight', 1),
      signals: ['infieldBall'],
      shotStart: 4100,
      view: 'field',
      ball: Array.from({ length: 6 }, (_, i) => ({ x: 365 + i * 30, y: 290, ms: ms - 80 + i * 30 }))
    })
    events.push({ ...runner, id: 6 }, other, player, flight(8, 4400), flight(9, 4870))
    return d
  }
  const d = make()
  assert.equal(deriveGame(d).estimates[0]?.code, 'DP')
  assert.match(deriveGame(d).estimates[0].reason, /1루 접근/)
  for (const id of [2, 4, 6, 7, 8, 9]) {
    const d = make()
    d.analysis.vision.events = d.analysis.vision.events.filter((e) => e.id !== id)
    assert.equal(deriveGame(d).estimates.length, 0)
  }
})
test('a continuous view of two distinct players at first can refine a one-out hint only with the bases empty', () => {
  const d = closePlay()
  const s = scorecard(d)
  assert.equal(s.estimates[0].code, 'GO')
  assert.deepEqual(s.estimates[0].firstBase, { ms: 5300, known: 5800, actions: [3, 4] })
  assert.match(s.estimates[0].reason, /1루 부근/)
  assert.equal(s.plateLog[0].pitches[0].field[0].nearby, true)
  assert.equal(s.provisional.pa, 0)
  assert.equal(s.confirmed.pa, 0)
  assert.equal(deriveGame(closePlay({ outs: 0, to: 1 })).estimates[0].code, 'REACH')
  assert.equal(deriveGame(closePlay({ from: 1, to: 1 })).estimates[0].code, 'OUT')
  assert.equal(deriveGame(closePlay({ from: 1, outs: 2 })).estimates[0].code, 'DP')
  for (const mutate of [
    ([, , , other]) => (other.review = 'reject'),
    ([, , , other]) => other.player.splice(0, 12),
    ([, , , other]) => (other.shotStart = 4140),
    ([, , r, other]) => (other.player = structuredClone(r.player)),
    (a) => a.splice(1, 1),
    (a) => a.push({ ...a[3], id: 5 }),
    ([, , , other]) => other.player.forEach((p) => delete p.diamond),
    ([, , , other]) => other.player.forEach((p) => delete p.joints)
  ]) {
    const v = closePlay()
    mutate(v.analysis.vision.events)
    assert.equal(deriveGame(v).estimates[0].code, 'OUT')
  }
  assert.equal(deriveGame(closePlay({ breakAt: 'advert' })).estimates.length, 0)
})

test('a later pitch, a break or a replay blocks the comparison, a brief black transition is explicit', () => {
  for (const kind of ['advert', 'gap', 'frozen', 'manual', 'review'])
    assert.equal(suggestion({ breakAt: kind }), undefined, kind)
  for (const repeat of ['repeat', 'pitch']) assert.equal(suggestion({ repeat }), undefined, repeat)
  assert.match(suggestion({ breakAt: 'black' }).reason, /검은 화면/)
})
function delayedGraphic({ nameAt = 2000, countAt = 1750, hide, change, omitSwing, radar } = {}) {
  const b = new RecordBook()
  const a = { counts: [1, 1, 0], graphics: { pitchTally: 25, bases: 0 } }
  feed(b, 0, 1000, a)
  for (let ms = 1000; ms < 6000; ms += 250) {
    if (ms < countAt) b.feed(ms, { kind: 'absent' })
    else
      feed(b, ms, ms + 250, {
        ...a,
        graphics: {
          ...a.graphics,
          ...(radar && ms >= 4000 ? { mph: radar } : {}),
          pitchTally: hide ? undefined : 25,
          batter: ms < nameAt ? null : change ? '박건우' : '한이준'
        }
      })
  }
  feed(b, 6000, 9500, {
    counts: [0, 0, 1],
    graphics: { slot: 5, batter: '박건우', bases: 0 }
  })
  const v = scenario({ field: true }).analysis.vision
  const ball = v.events[0]
  ball.ball.push({ ms: 2140, x: 540, y: 238 }, { ms: 2200, x: 555, y: 236 })
  ball.endMs = 2200
  if (!omitSwing) v.events.push(action(2, 2340, 'swing', 1))
  v.events.push({ ...action(3, 3200, 'inplay', 1), view: 'field' })
  return dataFor(b, v)
}
test('a count visible before release and names settling in flight can support only a later fielding hint', () => {
  const d = delayedGraphic()
  const g = deriveGame(d)
  assert.deepEqual(g.groups[0].last.prior, {})
  assert.equal(g.estimates[0]?.code, 'OUT')
  assert.equal(g.estimates[0].known, 6500)
  assert.match(g.estimates[0].reason, /공이 날아갈 때/)
  assert.equal(scorecard(d, g).provisional.pa, 0)
  for (const patch of [
    { hide: true },
    { change: true },
    { nameAt: 2500 },
    { countAt: 2250 },
    { omitSwing: true }
  ])
    assert.deepEqual(deriveGame(delayedGraphic(patch)).estimates, [], JSON.stringify(patch))
})

test('a cut to the last few frames can use an early caption only after an independent speed and a field sequence', () => {
  const make = (opts = {}) => {
    const d = delayedGraphic({ countAt: 2000, radar: 84, ...opts })
    const p = d.analysis.vision.events[0]
    p.shotStart = p.startMs = 2000
    p.signals = ['plateFlight', 'lateArrival', 'deflection']
    p.ball = [0, 33, 66, 100].map((offset, i) => ({ ms: 2000 + offset, x: 510 + i, y: 225 + 3 * i }))
    const poses = (x) =>
      [0, 50, 100].map((offset) => ({ ms: 2000 + offset, x, y: 227, joints: Array(24).fill(-1) }))
    p.player = poses(417)
    p.platePlayers = { batter: poses(620), catcher: poses(546) }
    return d
  }
  const d = make(),
    g = deriveGame(d)
  assert.deepEqual(g.groups[0].last.prior, {})
  assert.equal(g.estimates[0]?.code, 'OUT')
  assert.match(g.estimates[0].reason, /주자 자막과 구속/)
  assert.equal(g.auto.length, 0)
  for (const opts of [{ radar: null }, { nameAt: 2500 }, { hide: true }, { omitSwing: true }]) {
    assert.deepEqual(deriveGame(make(opts)).estimates, [])
  }
})

test('a field relay ending just before an intermission requires the totals and contact, without relying on later innings', () => {
  function make({ noCard = false, wrong = false, stop = 'intermission' } = {}) {
    const b = new RecordBook()
    const patch = { counts: [2, 1, 1], graphics: { bases: 5, pitchTally: 7 } }
    feed(b, 0, 4500, patch)
    feed(b, 4500, 6250, { ...patch, graphics: { ...patch.graphics, mph: 83 } })
    feed(b, 6250, 8500, patch)
    for (let ms = 8500; ms < 12000; ms += 250)
      b.feed(ms, { kind: 'absent', rhe: noCard ? undefined : wrong ? '2/5/0,3/5/2' : '2/5/0,2/5/2' })
    for (let ms = 12000; ms < 14500; ms += 250) b.feed(ms, { kind: stop })
    const v = closePlay().analysis.vision
    const [p, cut, runner, other] = v.events
    const ball = (id, ms, kind) => ({
      ...action(id, ms, kind, 1),
      view: kind === 'contact' ? 'plate' : 'field',
      signals: kind === 'contact' ? ['outgoing'] : ['openField'],
      ball: Array.from({ length: 6 }, (_, i) => ({ ms: ms - 75 + i * 30, x: 495 + i * 12, y: 240 }))
    })
    v.events = [
      p,
      action(5, 2290, 'swing', 1),
      ball(6, 2410, 'contact'),
      cut,
      ball(7, 3600, 'flight'),
      runner,
      other,
      { ...other, id: 8, player: other.player.map((x) => ({ ...x, x: 230, foot: 210 })) }
    ]
    return dataFor(b, v)
  }
  const d = make(),
    h = deriveGame(d).estimates[0]
  assert.equal(h?.code, 'DP')
  assert.equal(h.known, 12000)
  assert.match(h.reason, /이닝 휴식 확인/)
  for (const edit of [{ noCard: true }, { wrong: true }, { stop: 'advert' }, { stop: 'frozen' }])
    assert.deepEqual(deriveGame(make(edit)).estimates, [])
  for (const id of [3, 4, 5, 6, 7, 8]) {
    const sample = make()
    sample.analysis.vision.events = sample.analysis.vision.events.filter((e) => e.id !== id)
    assert.deepEqual(deriveGame(sample).estimates, [])
  }
})

test('a held cutaway needs the changed bases on both sides and cannot select the out target', () => {
  function make({ stop = 'absent', to = 5, after = 5, tally = 11, arm = '김도윤' } = {}) {
    const book = new RecordBook()
    const patch = { counts: [3, 2, 1], graphics: { bases: 3, pitchTally: 11 } }
    feed(book, 0, 6500, patch)
    feed(book, 6500, 9500, { ...patch, graphics: { ...patch.graphics, bases: to } })
    for (let at = 9500; at < 19000; at += 250) book.feed(at, { kind: at === 10250 ? stop : 'absent' })
    feed(book, 19000, 23000, {
      counts: [0, 0, 2],
      graphics: { batter: '박건우', slot: 5, pitcher: arm, bases: after, pitchTally: tally }
    })
    const v = scenario({ field: true }).analysis.vision
    const held = {
      ...action(5, 14000),
      ball: [],
      signals: ['arms', 'stride', 'isolated'],
      player: [{ ms: 14000, x: 485, y: 250 }]
    }
    const ball = {
      ...action(4, 4400, 'flight', 1),
      view: 'field',
      signals: ['infieldBall'],
      ball: Array.from({ length: 6 }, (_, i) => ({ ms: 4320 + i * 30, x: 355 + i * 30, y: 280 }))
    }
    v.events.push(action(2, 2350, 'swing', 1), action(3, 3200, 'inplay', 1), ball, held)
    return dataFor(book, v)
  }
  const g = deriveGame(make()),
    h = g.estimates[0]
  assert.equal(h?.code, null)
  assert.equal(h.playState.outs, 1)
  assert.equal(g.groups.length, 1)
  assert.equal(g.auto.length, 0)
  assert.match(h.reason, /같은 주자 배치/)
  for (const patch of [{ stop: 'advert' }, { to: 3 }, { after: 3 }, { arm: '윤세진' }, { tally: 12 }])
    assert.deepEqual(deriveGame(make(patch)).estimates, [])
  for (const patch of [{ review: 'accept' }, { ball: [{}] }, { platePlayers: { batter: [{}] } }]) {
    const d = make()
    Object.assign(d.analysis.vision.events.at(-1), patch)
    assert.deepEqual(deriveGame(d).estimates, [])
  }
})

function fieldInsert({
  cut = 'black',
  tally = 12,
  pitcher = '김도윤',
  runner = 0,
  boardInBetween = false
} = {}) {
  const b = new RecordBook()
  const patch = { counts: [1, 1, 0], graphics: { bases: runner, pitchTally: 12 } }
  feed(b, 0, 6000, patch)
  b.feed(6000, { kind: cut })
  for (let ms = 6250; ms < 11500; ms += 250) {
    if (boardInBetween && ms <= 7500) feed(b, ms, ms + 250, patch)
    else b.feed(ms, { kind: 'absent' })
  }
  b.feed(11500, { kind: 'black' })
  feed(b, 11750, 15000, {
    counts: [0, 0, 1],
    graphics: { pitcher, batter: '박건우', slot: 5, bases: runner, pitchTally: tally }
  })
  const v = scenario({ field: true }).analysis.vision
  v.events.push(action(2, 2350, 'swing', 1), { ...action(3, 3200, 'inplay', 1), view: 'field' })
  v.events.push({
    ...action(4, 9000),
    signals: ['arms', 'stride', 'lateral'],
    player: Array.from({ length: 6 }, (_, i) => ({ ms: 8900 + i * 40, x: 280 + 30 * i, y: 310 })),
    ball: []
  })
  return dataFor(b, v)
}
test('paired wipes can bracket an excluded sideways run without deleting it or inferring an official out', () => {
  const d = fieldInsert()
  const g = deriveGame(d)
  assert.equal(g.estimates[0].code, 'OUT')
  assert.equal(g.estimates[0].known, 12250)
  assert.match(g.estimates[0].reason, /옆으로 이동/)
  assert.equal(g.auto.length, 0)
  assert.equal(g.groups.length, 1)
  assert.equal(d.analysis.vision.events.length, 4)
  for (const patch of [
    { cut: 'advert' },
    { cut: 'gap' },
    { cut: 'review' },
    { tally: 13 },
    { pitcher: '김민재' },
    { runner: 2 },
    { boardInBetween: true }
  ])
    assert.deepEqual(deriveGame(fieldInsert(patch)).estimates, [])
  for (const change of [
    (e) => (e.ball = [{ ms: 9000, x: 370, y: 250 }]),
    (e) => (e.platePlayers = { batter: e.player }),
    (e) => (e.review = 'accept'),
    (e) => (e.review = 'reject'),
    (e) => (e.kind = 'repeat'),
    (e) => (e.signals = ['stride']),
    (e) => (e.player[2].y = 407),
    (e) => (e.endMs = 11500)
  ]) {
    const bad = fieldInsert()
    change(bad.analysis.vision.events.at(-1))
    assert.deepEqual(deriveGame(bad).estimates, [])
  }
})
test('later evidence and the video estimate are timed separately and never credited to player stats', () => {
  const d = scenario(),
    s = scorecard(d),
    [h] = s.estimates
  assert.equal(h.batter, '한이준')
  assert.equal(h.no, '00')
  assert.equal(h.pitcher, '김도윤')
  assert.equal(h.pitcherNo, '17')
  assert.equal(h.ms, 2000)
  assert.equal(h.known, 6500)
  assert.equal(s.provisional.pa, 0)
  assert.equal(s.confirmed.pa, 0)
  const frames = collection(d),
    when = (k) => frames.findIndex((f) => f.items.some((x) => x.kind === k))
  assert.equal(frames[when('투구 후 화면')].known, 5267)
  assert.equal(frames[when('영상 추정')].known, h.known)
  assert.deepEqual(collectionStats(d, frames).at(frames.length - 1).rows, [])
  const { stops, labels } = collectionMenu(d, frames)
  assert.ok(stops.turns.includes(when('영상 추정')))
  for (const name of ['한이준', '김도윤']) {
    const key = Object.keys(labels).find((k) => labels[k].includes(name))
    assert.ok(stops[key].includes(when('영상 추정')))
  }
  d.analysis.plays = [manualPlay({ ...h, code: 'GO' }, 2000)]
  const reviewed = scorecard(d)
  assert.equal(reviewed.confirmed.pa, 1)
  assert.equal(reviewed.provisional.pa, 1)
  assert.equal(reviewed.estimates, undefined)
  assert.equal(reviewed.turns[0].estimate.code, 'K')
  assert.equal(reviewed.confirmed.home.batters[0].so, 0)
})

function betweenHitters({ gap = 'absent', runs = 1, to = 0, from = 0, nextOuts = 1 } = {}) {
  const book = new RecordBook()
  feed(book, 0, 6500, { inning: 7, counts: [2, 1, 1], graphics: { bases: from } })
  for (let at = 6500; at < 32500; at += 250) book.feed(at, { kind: at === 8250 ? gap : 'absent' })
  const shift = { inning: 7, home: 2 + runs, graphics: { batter: '박건우', slot: 5, bases: to } }
  feed(book, 32500, 34500, { ...shift, counts: [0, 0, nextOuts] })
  feed(book, 34500, 39000, { ...shift, counts: [0, 1, nextOuts] })
  const { vision } = scenario({ field: true }).analysis
  const first = vision.events[0]
  const make = (id) => {
    const p = id === 1 ? first : action(id, 30000)
    p.ball = Array.from({ length: 8 }, (_, i) => ({ ms: p.ms + i * 33, x: 410 + 12 * i, y: 235 + i * 3 }))
    p.endMs = p.ball.at(-1).ms
    p.confirmed = p.endMs + 180
    const path = (x) => p.ball.map(({ ms }) => ({ ms, x, y: 240, joints: Array(24).fill(-1) }))
    p.player = path(330)
    p.platePlayers = { batter: path(546), catcher: path(496) }
    return p
  }
  vision.events = [make(1), make(2)]
  vision.stats.frames = 1170
  vision.follow.push({
    pitchId: 2,
    ms: 30000,
    known: 33267,
    cut: null,
    plateMs: 2450,
    fieldMs: 0,
    samples: 79
  })
  return dataFor(book, vision)
}
test('a later first count can disambiguate a scoring play without assigning either hitter a result', () => {
  const d = betweenHitters(),
    game = deriveGame(d),
    [h] = game.estimates
  assert.deepEqual([h.pitchId, h.batter, h.code, h.ms, h.known], [1, '한이준', 'HR', 2000, 35000])
  assert.match(h.reason, /점수판 재등장/)
  assert.equal(game.turns[1].links[0].pitchId, 2)
  assert.equal(scorecard(d).provisional.pa, 0)
  const observed = collection(d).filter((f) => f.items.some((i) => i.kind === '영상 추정'))
  assert.deepEqual(
    observed.map((f) => f.known),
    [35000]
  )
  for (const change of [
    { runs: 0 },
    { runs: 2 },
    { from: 2 },
    { to: 1 },
    { nextOuts: 2 },
    ...['frozen', 'manual', 'advert', 'review', 'black', 'gap'].map((gap) => ({ gap }))
  ]) {
    assert.deepEqual(deriveGame(betweenHitters(change)).estimates, [], JSON.stringify(change))
  }
  for (const mutate of [
    (v) => v.follow.pop(),
    (v) => v.events.splice(1, 0, action(3, 8000, 'repeat')),
    (v) => v.events.splice(1, 0, action(3, 15000)),
    (v) => (v.events[1].player = []),
    (v) => (v.events[1].hold = true),
    (v) => (v.events[1].review = 'reject'),
    (v) => v.events[0].ball.splice(5)
  ]) {
    const source = betweenHitters()
    mutate(source.analysis.vision)
    assert.deepEqual(deriveGame(source).estimates, [], String(mutate))
  }
})

test('the bases can be bracketed by two real empty reads around the same pitch without changing the observation', () => {
  const play = () => {
    const d = closePlay()
    const before = d.graphics.find((s) => s.field === 'bases')
    d.graphics.push({ ...before, at: 3000, confirmed: 3500 })
    d.graphics.sort((a, b) => a.confirmed - b.confirmed)
    before.end = 1625
    return d
  }
  const d = play(),
    raw = JSON.stringify(d),
    g = deriveGame(d)
  assert.equal(g.estimates[0].code, 'GO')
  assert.deepEqual(g.estimates[0].emptyBases, { before: 1624, known: 3500 })
  assert.match(g.estimates[0].reason, /투구 전후 주자 없음/)
  assert.equal(g.groups[0].last.prior.bases, undefined)
  assert.equal(JSON.stringify(d), raw)
  for (const change of [
    (q, [a]) => (a.value = 1),
    (q, [, b]) => (b.value = 1),
    (q, [, b]) => (b.confirmed = 5600),
    (q, [, b]) => (b.at = 1850),
    (q, [, b]) => q.graphics.splice(q.graphics.indexOf(b), 1),
    (q) => q.analysis.vision.events.unshift(action(5, 1833, 'repeat')),
    (q) => q.counts.splice(1, 0, { at: 2600, confirmed: 2900, event: 0, values: [2, 2, 0] })
  ]) {
    const copy = play()
    change(
      copy,
      copy.graphics.filter((e) => e.field === 'bases')
    )
    assert.equal(deriveGame(copy).estimates.length, 0, String(change))
  }
})

function beforeDelayedName({
  breakKind,
  arrived = false,
  noChange = false,
  after = 12,
  early = false,
  nextBase
} = {}) {
  const b = new RecordBook()
  const initial = { inning: 7, counts: [1, 1, 0], graphics: { bases: 0, pitchTally: 10 } }
  feed(b, 0, 6000, initial)
  const outs = arrived ? 0 : 1
  feed(
    b,
    6000,
    8500,
    noChange
      ? initial
      : { ...initial, counts: [1, 1, outs], graphics: { bases: arrived ? 1 : 0, pitchTally: 10 } }
  )
  for (let ms = 8500; ms < 32000; ms += 250)
    b.feed(ms, { kind: breakKind && ms === 12000 ? breakKind : 'absent' })
  const next = { side: 'home', slot: 5, batter: '박건우', bases: nextBase ?? (arrived ? 2 : 0) }
  if (!early)
    feed(b, 32000, 34000, { inning: 7, counts: [0, 0, outs], graphics: { ...next, pitchTally: 11 } })
  feed(b, early ? 32000 : 34000, 36000, {
    inning: 7,
    counts: [1, 0, outs],
    graphics: { ...next, pitchTally: early ? after : 11 }
  })
  feed(b, 36000, 40000, { inning: 7, counts: [1, 0, outs], graphics: { ...next, pitchTally: after } })
  const v = betweenHitters().analysis.vision
  v.events.splice(
    1,
    0,
    action(3, 2450, 'swing', 1),
    { ...action(4, 3450, 'inplay', 1), view: 'field' },
    {
      ...action(5, 4200, 'run', 1),
      view: 'running',
      player: Array.from({ length: 6 }, (_, i) => ({
        x: 400 + i * 12,
        y: 240,
        ms: 4100 + i * 40,
        joints: Array(24).fill(-1)
      }))
    }
  )
  return dataFor(b, v)
}

test('only changes observed before the following delivery survive a name delayed past its release', () => {
  const d = beforeDelayedName(),
    g = deriveGame(d),
    [estimate] = g.estimates
  assert.deepEqual(
    [estimate.pitchId, estimate.code, estimate.known, estimate.playState.at],
    [1, 'OUT', 36500, 6500]
  )
  assert.match(estimate.reason, /같은 투수의 투구 수 10 → 12/)
  assert.equal(scorecard(d).provisional.pa, 0)
  assert.equal(g.turns[1].links[0].known, 34500)
  assert.deepEqual(
    collection(d)
      .filter((f) => f.items.some((i) => i.kind === '영상 추정'))
      .map((f) => f.known),
    [36500]
  )
  const [advanced] = deriveGame(beforeDelayedName({ arrived: true })).estimates
  assert.equal(advanced.code, 'REACH')
  assert.equal(advanced.playState.to, 1)
  assert.match(advanced.reason, /추가 진루 시점 미확인/)
  const [first] = deriveGame(beforeDelayedName({ early: true })).estimates
  assert.equal(first.code, 'OUT')
  assert.equal(first.known, 33267)
  for (const opts of [
    { noChange: true },
    { arrived: true, noChange: true },
    { nextBase: 2 },
    { after: 11 },
    { after: 13 },
    ...['frozen', 'advert', 'manual', 'black'].map((breakKind) => ({ breakKind }))
  ]) {
    assert.deepEqual(deriveGame(beforeDelayedName(opts)).estimates, [], JSON.stringify(opts))
  }
  for (const mutate of [
    (v) => v.events.splice(1, 1),
    (v) => v.events.splice(3, 1),
    (v) => v.follow.pop(),
    (v) => v.events.splice(4, 0, action(6, 11000, 'repeat')),
    (v) => (v.follow.at(-1).fieldMs = 630)
  ]) {
    const data = beforeDelayedName()
    mutate(data.analysis.vision)
    assert.deepEqual(deriveGame(data).estimates, [], String(mutate))
  }
})
