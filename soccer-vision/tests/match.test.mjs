import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  validate,
  aggregate,
  shirtSuggestions,
  empty,
  csv,
  reportFile,
  events,
  latestCollected,
  nextEvidence,
  seconds,
  time,
  kitColors,
  confirmTeamColors,
  frameIndex,
  clockReadings,
  findClock,
  sample
} from '../web/match.mjs'
import { interpolate, transform } from '../web/pitch.mjs'

test('latest evidence can refer to an earlier play, and later names and numbers have separate limits', () => {
  const pass = { t: 10, known: 11, type: 'pass', namedAt: 15 }
  const shot = { t: 9, known: 12, type: 'shot' }
  const score = { t: 12.5, known: 13, type: 'score' }
  const rows = [shot, pass, score, { t: 19, hidden: true }, { t: 20, skipped: true }]
  assert.equal(latestCollected(rows), score)
  assert.equal(latestCollected(rows, false), shot)
  const r = {
    events: rows.slice(0, 3),
    settings: { end: 30 },
    shirts: [{ times: [20, 21, 22] }],
    finish: { t: 27 }
  }
  const ed = { ...empty(), players: { 1: { numberAt: 18 } } }
  assert.deepEqual(
    [10, 11, 12, 13, 15, 18, 22, 27].map((t) => nextEvidence(r, ed, t)),
    [11, 12, 13, 15, 18, 22, 27, 30]
  )
})
const game = validate(JSON.parse(readFileSync(new URL('../web/demo.json', import.meta.url))))
const kick = validate(JSON.parse(readFileSync(new URL('../web/kick.json', import.meta.url))))

test('rechecked passes can be restored without editing the automatic observations', () => {
  const e = game.events.find((row) => row.type === 'pass')
  const ed = { ...empty(), hidden: [e.id], transferChecks: { [e.id]: '다른 물체로 이동' } }
  validate({ ...game, edits: ed })
  assert.equal(events(game, ed).filter((row) => row.type === 'pass').length, 1)
  assert.match(csv(game, ed), /재검사 · 다른 물체로 이동/)
  ed.hidden = []
  assert.equal(events(game, ed).filter((row) => row.type === 'pass').length, 2)
  assert.equal(e.transferIssue, undefined)
  assert.throws(() => validate({ ...game, edits: { ...ed, transferChecks: { x: ['bad'] } } }))
})

test('clock search uses only actual readings and does not infer time across a break or repeat', () => {
  const read = (t, clock, period = '전반', clockAt = t) => ({ t, clockAt, clock, period, state: 'play', scene: 2 })
  const r = {
    frames: [
      read(0, '40:00'),
      read(0.2, '40:00', '전반', 0),
      read(3, '40:00'),
      read(6, '39:59'),
      { t: 7, state: 'off' },
      read(10, '39:59'),
      read(14, '39:54'),
      read(16, '39:52'),
      read(32, '39:59', '후반'),
      read(34, '39:57', '후반'),
      read(36, '39:59', '후반', 32)
    ]
  }
  const readings = clockReadings(r, empty())
  assert.equal(readings[0].end, 3)
  assert.equal(readings.length, 7)
  assert.deepEqual(
    findClock(readings, '39:59').map((h) => h.t),
    [6, 10, 32, 0, 34]
  )
  assert.deepEqual(
    findClock(readings, '39:59', '후반').map((h) => h.t),
    [32, 34]
  )
  const hidden = clockReadings(
    r,
    {
      ...empty(),
      skip: [
        [6, 7],
        [12, 15]
      ]
    },
    30
  )
  assert.deepEqual(
    findClock(hidden, '39:59').map((h) => h.t),
    [10, 0]
  )
  assert.deepEqual(findClock(readings, '39:41'), [])
  assert.throws(() => findClock(readings, '39:62'))
  assert.throws(() => findClock(readings, '90'))
  assert.equal(findClock([read(1, '104:24')], '104:25')[0].difference, 1)
})

test('jersey hints do not affect the scoring, need repeated observations and retain their timing', () => {
  const ed = empty()
  assert.deepEqual(
    shirtSuggestions(kick, ed).map((s) => s.no),
    ['77', '9']
  )
  assert.deepEqual(
    shirtSuggestions(kick, ed, 3.4).map((s) => s.no),
    ['77']
  )
  assert.equal(aggregate(kick, ed).score, null)
  assert.equal(aggregate(kick, ed).players.length, 0)
  ed.skip.push([1.4, 1.6])
  assert.deepEqual(
    shirtSuggestions(kick, ed).map((s) => s.no),
    ['9']
  )
  ed.players[2] = { no: '9', side: 'A', numberAt: 3.5, numberSource: 'jersey' }
  assert.equal(aggregate(kick, ed, 3.4).players.length, 0)
  assert.equal(aggregate(kick, ed, 3.5).players[0].shot, undefined)
  assert.equal(aggregate(kick, ed, 3.7).players[0].shot, 1)
  assert.equal(aggregate(kick, ed).score, null)
  assert.match(csv(kick, ed), /유니폼 확인/)
  assert.match(reportFile(kick, ed), /beIN SPORTS Türkiye/)
  assert.equal(kick.events[0].no, undefined)
})

test('malformed and unrelated jersey data cannot become an observation', () => {
  const h = kick.shirts[0]
  for (const patch of [
    { times: [1, 1.2, 1.2] },
    { times: [1, 3] },
    { no: '77<' },
    { track: '1' },
    { times: [1, 2, 999] }
  ])
    assert.throws(() => validate({ ...kick, shirts: [{ ...h, ...patch }] }))
  assert.throws(() => validate({ ...kick, shirts: [h, h] }))
  assert.deepEqual(shirtSuggestions({ ...kick, shirts: [{ ...h, scene: 12 }] }, empty()), [])
  assert.deepEqual(shirtSuggestions({ ...kick, shirts: [{ ...h, track: 1149 }] }, empty()), [])
})
test('original clock and exact sample borders', () => {
  assert.equal(time(3672.5, true), '1:01:12.5')
  assert.equal(seconds('1:01:12.5'), 3672.5)
  assert.equal(seconds('85:30'), 5130)
  for (const value of ['1:90', '-1', '', 'no time', '1.2:31']) assert.ok(Number.isNaN(seconds(value)))
  assert.equal(frameIndex(game.frames, -0.0001), -1)
  assert.equal(frameIndex(game.frames, 0), 0)
  assert.equal(frameIndex(game.frames, game.frames[53].t), 53)
  assert.equal(sample(game, empty(), game.info.duration + 10), null)
})
test('four captions from real footage and no inferred end of game', () => {
  assert.ok(game.frames.length > 400)
  assert.ok(game.summary.ball > 175)
  assert.equal(game.summary.play, game.frames.filter((f) => f.state === 'play').length)
  const ed = empty(),
    result = aggregate(game, ed)
  assert.deepEqual(result.score, [4, 0])
  assert.equal(result.final, null)
  assert.equal(result.winner, '종료 미확인')
  assert.deepEqual(
    result.players.map((p) => [p.name, p.goal]),
    [
      ['CHLOE KELLY', 3],
      ['CLAUDIA WALKER', 1]
    ]
  )
  assert.ok(result.list.some((e) => e.source === 'motion' && e.type === 'pass'))
  assert.ok(result.list.some((e) => e.source === 'motion' && e.type === 'shot'))
  assert.equal(result.totals.ball, game.summary.ball)
  assert.ok(result.hold < result.totals.play / game.fps)
  const goals = result.list.filter((e) => e.type === 'goal')
  assert.deepEqual(
    goals.map((e) => e.minute),
    ["10'", "69'", "81'", "83'"]
  )
  for (const [n, goal] of goals.entries()) {
    assert.ok(goal.known > goal.t)
    assert.equal(aggregate(game, ed, goal.t).teams.H.goal, n)
    assert.equal(aggregate(game, ed, goal.known).teams.H.goal, n + 1)
  }
  ed.final = [4, 0]
  assert.equal(aggregate(game, ed).winner, '에버턴 승리')
  assert.equal(aggregate(game, ed, 20).final, null)
})
test('review changes, saved edits, score conflicts and restoration', () => {
  const ed = empty(),
    goal = game.events.find((e) => e.type === 'goal')
  ed.hidden.push(goal.id)
  assert.deepEqual(aggregate(game, ed).score, [3, 0])
  ed.hidden = []
  ed.patches.push({ ...goal, side: 'A', reviewed: true, player: 'R. Lee', no: '13' })
  ed.final = [3, 3]
  const r = validate(JSON.parse(JSON.stringify({ ...game, edits: ed })))
  const m = aggregate(r, r.edits)
  assert.equal(m.winner, '무승부')
  assert.deepEqual(m.score, [3, 1])
  assert.equal(m.players.find((p) => p.no === '13').name, 'R. Lee')
  assert.equal(m.pending, game.events.length - 1)
  assert.match(reportFile(r, ed), /종료 점수와 기록 집계가 다릅니다/)
  assert.deepEqual(aggregate(game, empty()).score, [4, 0])
})
test('assign by track, swap inferred colours independently of goals and reviewed records', () => {
  const pass = game.events.find((e) => e.type === 'pass'),
    ed = empty()
  ed.swap = true
  assert.deepEqual(kitColors(game, ed), game.colors.toReversed())
  const flipped = aggregate(game, ed)
  assert.equal(flipped.teams.H.goal, 4)
  assert.notEqual(flipped.list.find((e) => e.id === pass.id).side, pass.side)
  ed.players[pass.track] = { side: 'A', no: '42', name: 'Mara' }
  const current = aggregate(game, ed)
  const assigned = current.players.find((p) => p.no === '42')
  assert.equal(assigned.side, 'A')
  assert.ok(assigned.visible > 0)
  assert.ok(assigned.pass >= 1)
})
test('ad exclusion removes both earned and late-known records and restores them without mutation', () => {
  const ed = empty(),
    goal = game.events.find((e) => e.type === 'goal')
  ed.skip = [
    [goal.known - 0.1, goal.known + 0.25],
    [18, 21]
  ]
  assert.equal(aggregate(game, ed).teams.H.goal, 3)
  assert.equal(sample(game, ed, 18).state, 'skip')
  assert.equal(sample(game, ed, 18).p.length, 0)
  assert.equal(sample(game, ed, 21).state, 'play')
  assert.ok(events(game, ed, { includeHidden: true }).find((e) => e.id === goal.id).skipped)
  assert.ok(aggregate(game, ed).hold < aggregate(game, empty()).hold)
  assert.equal(aggregate(game, empty()).teams.H.goal, 4)
})
test('a cropped recording can start at 1–2 and a subsequent goal increases the correct side', () => {
  const r = {
    ...game,
    events: [
      { t: 1, known: 2, side: '?', source: 'caption', score: [1, 2], type: 'score', id: 'a' },
      { t: 4, known: 5, side: 'H', source: 'caption', score: [2, 2], type: 'goal', id: 'b' }
    ]
  }
  assert.deepEqual(aggregate(r, empty(), 2).score, [1, 2])
  assert.deepEqual(aggregate(r, empty()).score, [2, 2])
  assert.equal(aggregate(r, empty()).teams.A.goal, 0)
})
test('untrusted imported text is not HTML or a spreadsheet formula', () => {
  const evil = '=2+5"<img src=x onerror=alert(1)>'
  const r = {
    ...game,
    settings: { ...game.settings, home: evil },
    events: [{ ...game.events[0], player: evil, note: evil, side: 'H' }]
  }
  const html = reportFile(r, empty())
  assert.doesNotMatch(html, /<img/)
  assert.match(html, /&lt;img/)
  assert.ok(csv(r, empty()).includes("'=2+5"))
  assert.ok(csv(r, empty()).startsWith('\uFEFF'))
  for (const item of [
    { version: 99 },
    { fps: 0 },
    { colors: ['<script>', '#ffffff'] },
    { frames: [game.frames[0], game.frames[0]] },
    { events: [{ ...game.events[0], type: 'constructor' }] },
    { events: [{ ...game.events[0], id: '"><img>' }] },
    { edits: { ...empty(), final: [999, -1] } },
    { edits: { ...empty(), skip: [[-5, 2]] } }
  ]) {
    assert.throws(() => validate({ ...game, ...item }))
  }
})
test('no extrapolated ball or cross-cut interpolation', () => {
  const i = game.frames.findIndex((f, i, list) => i > 0 && f.scene !== list[i - 1].scene)
  const before = game.frames[i - 1],
    after = game.frames[i]
  assert.equal(interpolate(game, empty(), after.t - 0.01), before)
  assert.equal(interpolate(game, empty(), after.t).scene, after.scene)
  const unseen = game.frames.find((f) => !f.b.length)
  assert.equal(interpolate(game, empty(), unseen.t + 0.01).b.length, 0)
  for (const tilt of [true, false])
    for (const [w, h] of [
      [350, 190],
      [450, 310],
      [700, 390]
    ]) {
      const project = transform(w, h, tilt)
      for (const x of [0, 105])
        for (const y of [0, 68]) {
          const [u, v] = project(x, y)
          assert.ok(u > 0 && u < w && v > 0 && v < h)
        }
    }
})

test('an early scoreboard goal keeps its scorer and later explanation hidden until both are read', () => {
  const r = {
    ...game,
    events: [
      {
        id: 'earlier',
        type: 'goal',
        source: 'caption',
        side: 'H',
        score: [1, 0],
        t: 3,
        known: 4,
        namedAt: 9,
        player: 'LEE',
        minute: "11'",
        note: 'LEE scored',
        firstMinute: '10:33',
        firstNote: 'H 1-0 A'
      }
    ]
  }
  const a = aggregate(r, empty(), 5)
  assert.deepEqual(a.score, [1, 0])
  assert.equal(a.players.length, 0)
  assert.equal(a.list[0].minute, '10:33')
  assert.equal(a.list[0].note, 'H 1-0 A')
  assert.equal(aggregate(r, empty(), 9).players[0].name, 'LEE')
})

test('four approaches measured before their captions, two contested remain unassigned', () => {
  const value = aggregate(game, empty())
  const shots = value.list.filter((e) => e.type === 'shot')
  assert.equal(shots.length, 4)
  assert.equal(value.unassignedShots, 2)
  assert.equal(value.teams.A.shot, 0)
  assert.equal(value.teams.H.shot, 2)
  for (const [i, goal] of value.list.filter((e) => e.type === 'goal').entries()) {
    assert.equal(shots[i].source, 'motion')
    assert.ok(shots[i].known < goal.t && goal.t - shots[i].t < 7)
  }
  const endHint = { t: 69, score: [4, 0] }
  assert.equal(aggregate(validate({ ...game, endHint }), empty()).final, null)
  assert.throws(() => validate({ ...game, detectedTeams: [1, 'foo'] }))
  assert.throws(() => validate({ ...game, frames: [{ ...game.frames[0], posts: ['x'] }] }))
})

test('report plots measured samples only, with the three pitch zones and exclusions accounted for', async () => {
  const { coverage } = await import('../web/coverage.mjs')
  const ed = empty()
  const before = coverage(game, ed)
  assert.equal(before.measured + before.flow, game.summary.ball)
  assert.equal(
    before.bins.reduce((n, x) => n + x.total, 0),
    game.frames.length
  )
  assert.equal(
    before.zones.reduce((a, b) => a + b),
    before.mapped
  )
  assert.equal(
    before.thirds.reduce((a, b) => a + b),
    before.mapped
  )
  const html = reportFile(game, ed)
  assert.match(html, /시간별 수집 현황/)
  assert.match(html, /공이 관측된 구역/)
  assert.doesNotMatch(html, /NaN|Infinity/)
  ed.skip = [[0, game.settings.end]]
  assert.equal(coverage(game, ed).mapped, 0)
  assert.equal(coverage(game, ed).reasons.skip, game.frames.length)
  assert.doesNotMatch(reportFile(game, ed), /공이 관측된 구역/)
})

test('a frame correction can be saved, exported, excluded and restored without inventing a touch', async () => {
  const { markBall } = await import('../web/ball.mjs')
  const { coverage } = await import('../web/coverage.mjs')
  const { positionCSV } = await import('../web/match.mjs')
  const raw = game.frames.find((f) => f.owner != null && f.b.length === 6)
  const r = { ...game, frames: [raw], events: [] }
  const ed = empty(),
    saved = JSON.stringify(raw)
  assert.equal(coverage(r, ed).mapped, 1)
  markBall(ed, raw, r.info, [403.1, 244])
  const view = sample(r, ed, raw.t)
  assert.equal(view.owner, null)
  assert.deepEqual(view.b, [403.1, 244, null, 'manual'])
  assert.equal(coverage(r, ed).mapped, 0)
  assert.equal(coverage(r, ed).manual, 1)
  assert.equal(aggregate(r, ed).totals.unknown, 1 / 6)
  const json = JSON.stringify({ ...r, edits: ed })
  assert.deepEqual(validate(JSON.parse(json)).edits.balls, ed.balls)
  assert.match([...positionCSV(r, ed)].join(''), /403.1.*244.*manual/)
  markBall(ed, raw, r.info, [])
  assert.deepEqual(sample(r, ed, raw.t).b, [])
  assert.equal(coverage(r, ed).removed, 1)
  assert.match(reportFile(r, ed), /제외한 표본 1장/)
  assert.match([...positionCSV(r, ed)].join(''), /removed/)
  ed.skip = [[raw.t, raw.t + 0.1]]
  assert.equal(coverage(r, ed).removed, 0)
  assert.doesNotMatch([...positionCSV(r, ed)].join(''), /removed/)
  ed.skip = []
  markBall(ed, raw, r.info, null)
  assert.deepEqual(sample(r, ed, raw.t), raw)
  assert.equal(JSON.stringify(raw), saved)
})

test('bad corrections cannot be imported and motion candidates retain the real source', async () => {
  const { markBall, pixelPosition } = await import('../web/ball.mjs')
  const e = game.events.find((e) => e.type === 'shot')
  const f = game.frames[frameIndex(game.frames, e.t + 0.04)]
  const ed = empty()
  for (const invalid of [[1280, 300], [-1, 1], [1, Infinity], ['10', 1], [1], [2, 3, 4], {}]) {
    assert.throws(() => validate({ ...game, edits: { ...ed, balls: { [f.t]: invalid } } }))
  }
  assert.throws(() => validate({ ...game, edits: { ...ed, balls: { 0.012345: [2, 2] } } }))
  assert.throws(() => markBall(ed, { ...f, state: 'skip' }, game.info, [1, 1]))
  const display = {
    getBoundingClientRect: () => ({ left: 31, top: 112, width: 640, height: 360 }),
    width: 1280,
    height: 720
  }
  assert.deepEqual(pixelPosition(display, { clientX: 131, clientY: 205 }), [200, 186])
  markBall(ed, f, game.info, [])
  const flagged = events(game, ed).find((o) => o.id === e.id)
  assert.equal(flagged.correctedBall, true)
  assert.match(flagged.note, /동작 재검토/)
  assert.doesNotMatch(e.note, /동작 재검토/)
  assert.deepEqual(aggregate(game, ed).score, [4, 0])
})

test('remaining time is estimated only from recent active processing, never a pause or catch-up', async () => {
  const { processingRate } = await import('../web/coverage.mjs')
  const window = []
  for (let i = 0; i < 8; i++) assert.equal(processingRate(window, 'running', i, i * 2, 60), null)
  assert.deepEqual(processingRate(window, 'running', 8, 16, 60), { rate: 2, remaining: 22 })
  assert.equal(processingRate(window, 'paused', 10, 16, 60), null)
  assert.equal(processingRate(window, 'running', 80, 16, 60), null)
  assert.equal(processingRate(window, 'running', 500, 46, 60), null)
  assert.equal(processingRate(window, 'loading', 502, 54, 60), null)
  assert.equal(processingRate(window, 'done', 504, 60, 60), null)
})

test('an airborne observation counts once in the timeline and stays out of field zones', async () => {
  const { coverage } = await import('../web/coverage.mjs')
  const frame = { ...game.frames[0], b: [324, 87, 0.12, 'air'], owner: null }
  const record = { ...game, frames: [frame], events: [] }
  const tally = coverage(record, empty())
  assert.equal(tally.air, 1)
  assert.equal(tally.flow, 1)
  assert.equal(tally.measured, 0)
  assert.equal(tally.mapped, 0)
  assert.match(reportFile(record, empty()), /높이 뜬 공/)
})

test('preflight ranges merge, and an interruption invalidates the middle of a pass', async () => {
  const { intervals } = await import('../web/match.mjs')
  assert.deepEqual(intervals('00:08~12, 0-3\n00:01 – 4'), [
    [0, 4],
    [8, 12]
  ])
  assert.throws(() => intervals('10-15', 0, 12))
  assert.throws(() => intervals('1:70-00:39'))
  const ed = empty()
  ed.skip = [[2.4, 2.6]]
  const r = {
    ...game,
    events: [{ id: 'jump', type: 'pass', from: 2, t: 3, known: 4, side: 'H', source: 'motion' }]
  }
  assert.equal(events(r, ed).length, 0)
  assert.equal(events(r, ed, { includeHidden: true })[0].skipped, true)
})
test('coordinates are streamed with separate fields for each player and ball, exclusions remove positions', async () => {
  const { positionCSV } = await import('../web/match.mjs')
  const ed = empty()
  const f = game.frames.find((f) => f.p.length && f.b.length)
  const r = { ...game, frames: [f] }
  ed.players[f.p[0][0]] = { side: 'H', name: '=SUM(5,6)', no: '14' }
  const doc = [...positionCSV(r, ed)].join('')
  assert.equal(doc.trim().split('\r\n').length, 2 + f.p.length)
  assert.match(doc, /"공"/)
  assert.match(doc, /"'=SUM/)
  ed.skip = [[0, r.settings.end]]
  const blank = [...positionCSV(r, ed)].join('')
  assert.match(blank, /수동 제외/)
  assert.doesNotMatch(blank, /SUM|expert|"공"/)
})
test('late number is not visible at the earlier time of a goal', () => {
  const r = { ...game, events: [{ ...game.events.find((e) => e.type === 'goal'), no: '17', numberAt: 23 }] }
  assert.equal(events(r, empty(), { until: 19 })[0].no, '')
  assert.equal(events(r, empty(), { until: 23 })[0].no, '17')
})

import { checkReference, compareReference, comparisonHTML, attachReference, rosterNumber } from '../web/match.mjs'
const sheet = checkReference(
  JSON.parse(readFileSync(new URL('../examples/everton-reference.json', import.meta.url)))
)

test('independent sheet confirms all four goals, fills numbers, preserves raw evidence', () => {
  const before = JSON.stringify(game)
  const compared = compareReference(game, sheet)
  assert.equal(compared.sameScore, true)
  assert.equal(compared.exact, 4)
  assert.equal(compared.extra.length, 0)
  const ed = attachReference(game, empty(), sheet)
  const result = aggregate(game, ed)
  assert.equal(result.final, null)
  assert.deepEqual(result.score, [4, 0])
  assert.deepEqual(
    result.players.map((p) => [p.no, p.goal]),
    [
      ['11', 3],
      ['9', 1]
    ]
  )
  assert.match(reportFile(game, ed), /팀·득점자·시각 일치 4\/4건/)
  assert.match(csv(game, ed), /"11","경기표"/)
  const confirmed = attachReference(game, ed, sheet, { confirm: true })
  assert.equal(aggregate(game, confirmed).winner, '에버턴 승리')
  assert.equal(aggregate(game, confirmed, 30).final, null)
  assert.match(reportFile(game, confirmed), /경기표로 종료 확인/)
  assert.equal(JSON.stringify(game), before)
  assert.throws(() => attachReference({ ...game, complete: false }, empty(), sheet, { confirm: true }))
  const patched = { ...ed, hidden: ['c0'] }
  assert.deepEqual(aggregate(game, patched).score, [3, 0])
  assert.throws(() => attachReference(game, patched, sheet, { confirm: true }))
  assert.equal(compareReference({ ...game, edits: patched }, sheet).exact, 4)
})

test('explicit broadcast names work across languages but cannot switch sides or use partial spelling', () => {
  const english = { ...game, settings: { ...game.settings, home: 'EVERTON', away: 'Oxford' } }
  assert.equal(compareReference(english, sheet).exact, 4)
  assert.throws(() =>
    compareReference({ ...english, settings: { ...game.settings, home: 'OXFORD', away: 'EVERTON' } }, sheet)
  )
  assert.throws(() => compareReference({ ...english, settings: { ...game.settings, home: 'EVE' } }, sheet))
  for (const teamAliases of [
    { H: ['Oxford'], A: ['OXFORD'] },
    { H: ['옥스퍼드'] },
    { A: ['에버턴'] },
    { A: ['  '] },
    { A: [123] },
    { H: 'Eve' },
    { x: [] }
  ]) {
    assert.throws(() => compareReference(game, { ...sheet, teamAliases }))
  }
})

test('a repeated scorer and missing early goal do not steal a later exact match', () => {
  const lost = { ...game, events: game.events.filter((e) => e.id !== 'c0') }
  const v = compareReference(lost, sheet)
  assert.equal(v.exact, 3)
  assert.equal(v.matches[0].status, '미관측')
  assert.equal(v.sameScore, false)
  assert.throws(() => attachReference(lost, empty(), sheet, { confirm: true }))
  const extra = {
    ...game,
    events: game.events.concat({ ...game.events.find((e) => e.id === 'c2'), id: 'unexpected' })
  }
  assert.equal(compareReference(extra, sheet).extra.length, 1)
  const ambiguous = { ...sheet, players: [...sheet.players, { ...sheet.players[0], no: '27' }] }
  assert.equal(rosterNumber(ambiguous, 'H', 'chloe Kelly'), '')
  assert.equal(rosterNumber(sheet, 'A', 'Chloe Kelly'), '')
  const numbers = { ...game, events: game.events.map((e) => (e.id === 'c1' ? { ...e, no: '27' } : e)) }
  assert.equal(events(numbers, { ...empty(), reference: sheet }).find((e) => e.id === 'c1').no, '27')
  assert.equal(compareReference({ ...game, events: [] }, sheet).sameScore, null)
  assert.throws(() => compareReference(game, { ...sheet, away: 'Other' }))
  for (const patch of [
    { url: 'javascript:alert(1)' },
    { players: [{ side: 'H', name: 'x', no: 'abc' }] },
    { goals: [] },
    { home: 12 },
    { score: [1] }
  ])
    assert.throws(() => checkReference({ ...sheet, ...patch }))
  const html = comparisonHTML(game, { ...sheet, title: '<img src=x>' })
  assert.doesNotMatch(html, /<img/)
  assert.match(html, /&lt;img/)
})

test('goal trace only suggests a unique shot within an uninterrupted camera view', async () => {
  const { goalTrace } = await import('../web/match.mjs')
  const rows = goalTrace(game, empty())
  assert.deepEqual(
    rows.map((g) => g.shot?.id),
    ['v0', 'v3', 'v4', 'v5']
  )
  assert.deepEqual(
    rows[0].steps.map((s) => s.t),
    [8.3333, 9, 12.5, 13.167]
  )
  const reviewed = { ...empty(), patches: [{ ...rows[0].shot, reviewed: true }] }
  assert.equal(goalTrace(game, reviewed)[0].steps[0].label, '확인한 슈팅')
  assert.equal(goalTrace(game, { ...empty(), skip: [[11, 11.1]] })[0].shot, null)
  assert.equal(
    goalTrace(
      { ...game, frames: game.frames.map((f) => (f.t >= 10 && f.t < 11 ? { ...f, scene: 9 } : f)) },
      empty()
    )[0].shot,
    null
  )
  assert.equal(
    goalTrace(
      { ...game, events: [...game.events, { ...game.events[0], id: 'second', t: 9, known: 10 }] },
      empty()
    )[0].shot,
    null
  )
  assert.equal(goalTrace(game, { ...empty(), swap: true })[0].shot, null)
  assert.equal(goalTrace(game, { ...empty(), hidden: ['v0'] })[0].shot, null)
  assert.equal(aggregate(game, empty()).unassignedShots, 2)
})

test('a confirmed shirt preserves caption timing but moving a goal does not fabricate a caption', async () => {
  const { goalTrace } = await import('../web/match.mjs')
  const first = goalTrace(game, empty())[0].goal
  const withNumber = { ...first, reviewed: true, no: '15', numberSource: 'jersey', numberAt: 14 }
  const trace = (g) => goalTrace(game, { ...empty(), patches: [g] })[0].steps.map((s) => s.label)
  assert.deepEqual(trace(withNumber), ['슈팅 후보', '동작 수집', '첫 점수 자막', '점수 반영'])
  assert.deepEqual(trace({ ...withNumber, t: 12.4 }), ['슈팅 후보', '동작 수집', '득점 기록', '기록 반영'])
  assert.ok(!trace({ ...withNumber, score: [2, 0] }).includes('첫 점수 자막'))
})

test('long pauses merge with manual breaks without renumbering or double counting seconds', async () => {
  const { playbackBreaks, skipToPlay } = await import('../web/match.mjs')
  const frames = game.frames.map((f) =>
    (f.t >= 5 && f.t < 8) || (f.t >= 9 && f.t < 9.5) ? { ...f, state: f.t < 7 ? 'off' : 'black' } : f
  )
  const breaks = playbackBreaks(
    { ...game, frames },
    {
      ...empty(),
      skip: [
        [7.5, 8.25],
        [7, 8.0],
        [12.2, 12.4]
      ]
    }
  )
  assert.deepEqual(breaks, [
    [5, 8.25],
    [12.2, 12.4]
  ])
  assert.equal(skipToPlay(breaks, 4.9), 4.9)
  assert.equal(skipToPlay(breaks, 5), 8.25)
  assert.equal(skipToPlay(breaks, 12.32), 12.4)
  assert.equal(skipToPlay(breaks, 18), 18)
  assert.equal(skipToPlay([], 12), 12)
})

test('늦은 정정은 판독 전까지 자동 사건을 보존하고 이후 동일 ID를 한 번만 대체한다', async () => {
  const { atPlayhead } = await import('../web/match.mjs')
  const initial = game.events.find((e) => e.id === 'v2')
  const patch = { ...initial, type: 'shot', other: undefined, known: 21, reviewed: true, note: '직접 확인' }
  const edits = { ...empty(), patches: [patch] }
  const get = (t) =>
    events(game, edits, { until: t })
      .filter((e) => e.id === initial.id)
      .map((e) => e.type)
  const live = (t) =>
    aggregate(game, edits, t)
      .list.filter((e) => e.id === initial.id)
      .map((e) => e.type)
  for (const read of [get, live]) {
    assert.deepEqual(read(19.4), [])
    assert.deepEqual(read(20), ['pass'])
    assert.deepEqual(read(21), ['shot'])
    assert.deepEqual(read(20), ['pass'])
    assert.deepEqual(read(Infinity), ['shot'])
  }
  assert.equal(atPlayhead(edits, 20).patches.length, 0)
  assert.equal(atPlayhead(edits, 22).patches.length, 1)
  assert.equal(edits.patches[0], patch)
})

test('유니폼을 확인하면 중계 조명이 바뀌어도 같은 두 색을 유지하고 순서만 맞바꾼다',()=>{
  const record=structuredClone(game),ed=empty()
  delete record.settings.colors
  const before=['#753b53','#efdcf4']
  record.colors=[...before]
  assert.equal(ed.kitConfirmed,undefined)
  assert.deepEqual(kitColors(record,ed),before)
  confirmTeamColors(record,ed,false)
  assert.equal(ed.kitConfirmed,true)
  record.colors[0]='#453136'
  record.colors[1]='#b78283'
  assert.deepEqual(kitColors(record,ed),before)
  confirmTeamColors(record,ed,true)
  assert.deepEqual(kitColors(record,ed),before.toReversed())
  const after=validate(JSON.parse(JSON.stringify({...record,edits:ed})))
  assert.deepEqual(kitColors(after,after.edits),before.toReversed())
  const fresh=empty()
  confirmTeamColors(record,fresh,true)
  assert.deepEqual(kitColors(record,fresh),record.colors.toReversed())
  assert.deepEqual(record.colors,['#453136','#b78283'])
  assert.deepEqual(kitColors(record,empty()),record.colors)
  for(const palette of [[before[0]],['invalid',before[0]],[before[0],before[0].toUpperCase()],false])
    assert.throws(()=>validate({...record,edits:{...ed,kitPalette:palette}}))
  assert.throws(()=>validate({...record,edits:{...ed,kitConfirmed:false}}))
})

test('자동 색은 화면에 도착한 시각에만 바뀌고 맞바꾸기는 그 순간의 두 색을 고정한다',async()=>{
  const {soccerReader}=await import('../web/commentary.mjs')
  const r=structuredClone(game),ed=empty()
  delete r.settings.colors
  r.colors=['#6b3829','#efdaf2']
  const first=['#903454','#daf2ff'],second=['#aa4041','#c4eedd']
  r.kitHistory=[{t:1,colors:first},{t:3,colors:second}]
  assert.doesNotThrow(()=>validate(r))
  assert.deepEqual(kitColors(r,ed,.9),kitColors({colors:null},ed))
  assert.deepEqual(kitColors(r,ed,1),first)
  assert.deepEqual(kitColors(r,ed,2.9999),first)
  assert.deepEqual(kitColors(r,ed),second)
  const read=soccerReader()
  assert.deepEqual(read(r,ed,1).sides.map(s=>s.color),first)
  assert.deepEqual(read(r,ed,3).sides.map(s=>s.color),second)
  assert.deepEqual(read(r,ed,2).sides.map(s=>s.color),first)
  confirmTeamColors(r,ed,true,2)
  assert.deepEqual(ed.kitPalette,first)
  assert.deepEqual(kitColors(r,ed,4),first.toReversed())
  assert.deepEqual(validate({...r,edits:ed}).edits.kitPalette,first)
  for(const kitHistory of [true,'',new Array(8).fill({t:2,colors:first}),[null],
    [{t:-1,colors:first}],[{t:Infinity,colors:first}],[{t:1,colors:['red','blue']}],
    [r.kitHistory[0],r.kitHistory[0]],r.kitHistory.toReversed()]){
    assert.throws(()=>validate({...r,kitHistory}))
  }
})
