// Build a compact scorebook from the published facts for LMBP game 13125.
// No video timestamps, detector output, manual scorecard or original prose
// from the play feed is used here. No requests are made by the verifier.
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { parseArchive } from '../public/analysis.mjs'
import { ongoing, outcomes, playerStats } from '../public/scoring.mjs'

const sides = ['away', 'home']
const slotKey = (side, id) => side + '/' + id
const forces = (event) => event?.result.event === 'Out forzado en la base'
function classify({ eventType, event }) {
  const code = {
    single: '1B',
    double: '2B',
    triple: '3B',
    home_run: 'HR',
    walk: 'BB',
    intent_walk: 'IBB',
    caught_stealing_1b: 'CS',
    stolen_base_2b: 'SB',
    stolen_base_3b: 'SB',
    field_error: 'E',
    grounded_into_double_play: 'DP',
    fielders_choice: 'FC',
    wild_pitch: 'WP'
  }[eventType]
  if (code) return code
  if (event.startsWith('Ponche ')) return 'K'
  if (event === 'Elevado de sacrificio') return 'SF'
  if (event === 'Toque de sacrificio') return 'SH'
  if (event === 'Elevado suave') return 'PO'
  if (event === 'Elevado de foul' || event === 'Elevado') return 'FO'
  if (event === 'Rodado') return 'GO'
  throw new Error('형식을 확인할 플레이가 있습니다. ' + event)
}

function positions(record, end, code, gameId) {
  const bases = [null, null, null]
  const scorers = []
  for (const r of end.runners) {
    if (r.movement.isOut) continue
    const name = r.details.runner.fullName
    if (r.movement.end === 'score') {
      scorers.push(name)
      continue
    }
    const base = ['1B', '2B', '3B'].indexOf(r.movement.end)
    assert.ok(base >= 0 && !bases[base])
    bases[base] = name
  }
  // Two runner rows still carry the base from a previous double. Mark
  // the separately checked TV base lamps instead of treating the repeated
  // source field as reliable. No credited hits, outs or runs depend on it.
  const { inning, halfInning } = record.about
  const seventh = inning === 7 && halfInning === 'bottom' && code === 'WP' && bases[1] === 'Kevin Vicuña'
  const ninth = inning === 9 && halfInning === 'top' && code === 'GO' && bases[1] === 'Edgar Duran'
  if (gameId === 13125 && (seventh || ninth)) {
    bases[2] = bases[1]
    bases[1] = null
  }
  return { bases, scorers, adjusted: gameId === 13125 && (seventh || ninth) }
}

export function fromFeed({ response }) {
  const ref = buildFeed(response, {
    team: { away: '게레로스 데 라라', home: '카시케스 데 디스트리토 카피탈' },
    gameId: 13125,
    date: '2026-05-03',
    ids: [10038, 10033]
  })
  checkBook(ref)
  return ref
}

export function buildFeed(response, { team, gameId, date, ids, notes }) {
  const source = 'https://www.lmbp.net/juego/' + gameId
  const { gameData, liveData } = response
  assert.equal(gameData.datetime.officialDate, date)
  assert.deepEqual(
    sides.map((side) => gameData.teams[side].id),
    ids
  )
  assert.equal(gameData.status.abstractGameState, 'Final')
  const { plays, boxscore, linescore, decisions } = liveData
  const all = plays.allPlays
  const slots = { away: 1, home: 1 },
    seen = new Map(),
    events = []
  let pa = 1
  for (let i = 0; i < all.length; i++) {
    const record = all[i]
    const { inning, halfInning } = record.about
    assert.ok(!forces(record) && (halfInning === 'top' || halfInning === 'bottom'))
    const side = halfInning === 'top' ? 'away' : 'home'
    const half = side === 'away' ? '초' : '말'
    const code = classify(record.result)
    const complete = !ongoing(code)
    const { batter, pitcher } = record.matchup
    const key = slotKey(side, batter.id)
    if (!seen.has(key)) seen.set(key, slots[side])
    assert.equal(seen.get(key), slots[side])
    const prev = events.at(-1)
    const before =
      prev?.inning === inning && prev.half === half
        ? structuredClone(prev.after)
        : { outs: 0, bases: [null, null, null], score: prev?.after.score.slice() ?? [0, 0] }
    const final = forces(all[i + 1]) ? all[++i] : record
    if (final !== record) {
      assert.ok(['DP', 'FC'].includes(code))
      assert.deepEqual(final.about, record.about)
      assert.equal(batter.id, final.matchup.batter.id)
      assert.equal(final.count.outs, record.count.outs + 1)
    }
    const { bases, scorers, adjusted } = positions(record, final, code, gameId)
    const after = { outs: final.count.outs, bases, score: [final.result.awayScore, final.result.homeScore] }
    assert.equal(
      Number(complete) + before.bases.filter(Boolean).length,
      after.outs - before.outs + scorers.length + bases.filter(Boolean).length
    )
    events.push({
      seq: events.length + 1,
      pa,
      inning,
      half,
      team: team[side],
      slot: slots[side],
      batter: batter.fullName,
      pitcher: pitcher.fullName,
      code,
      outcome: outcomes[code],
      completedPA: complete,
      scorers,
      rbi: code === 'WP' ? 0 : scorers.length,
      before,
      after,
      ...(record.reviewNote ? { note: record.reviewNote } : {}),
      ...(adjusted ? { note: '주자 위치는 다음 투구 전 VTV 중계의 3루 표시와 대조' } : {})
    })
    if (complete) {
      slots[side] = (slots[side] % 9) + 1
      pa++
    }
  }
  const score = sides.map((side) => linescore.teams[side].runs)
  const game = {
    date: gameData.datetime.officialDate,
    series: 'LMBP',
    ...team,
    score,
    scoreOrder: [team.away, team.home],
    winner: score[0] === score[1] ? null : score[0] > score[1] ? team.away : team.home,
    innings: sides.map((side) => linescore.innings.map((i) => i[side].runs ?? null)),
    source: source + '?option=boxscore',
    playSource: source + '?option=playbyplay',
    ...(notes ? { notes } : {})
  }
  const batters = [],
    pitchers = []
  for (const side of sides) {
    const club = boxscore.teams[side]
    const players = new Map(Object.values(club.players).map((p) => [p.person.id, p]))
    const names = new Set()
    for (const id of club.batters) {
      const { person, jerseyNumber, position, stats } = players.get(id)
      const b = stats.batting
      const slot = seen.get(slotKey(side, id))
      if (!slot && !b.pa && !b.runs && !b.gamesPlayed) continue
      assert.ok(slot)
      batters.push({
        team: team[side],
        name: person.fullName,
        no: String(jerseyNumber),
        slot,
        role: position.abbreviation,
        starter: !names.has(slot),
        pa: b.pa,
        ab: b.atBats,
        hits: b.hits,
        doubles: b.h2b,
        triples: b.h3b,
        hr: b.homeRuns,
        runs: b.runs,
        rbi: b.rbi,
        bbh: b.baseOnBalls + b.hbp + (b.intentionalWalks ?? 0),
        walks: b.baseOnBalls + (b.intentionalWalks ?? 0),
        so: b.strikeOuts
      })
      names.add(slot)
    }
    for (const id of club.pitchers) {
      const { person, jerseyNumber, stats } = players.get(id)
      const p = stats.pitching
      const result =
        id === decisions.winner.id
          ? '승'
          : id === decisions.loser.id
            ? '패'
            : id === decisions.save.id
              ? '세'
              : ''
      const faced = events.filter(
        (e) => e.team !== team[side] && e.pitcher === person.fullName && e.completedPA
      )
      const wp = events.filter(
        (e) => e.team !== team[side] && e.pitcher === person.fullName && e.code === 'WP'
      )
      pitchers.push({
        team: team[side],
        name: person.fullName,
        no: String(jerseyNumber),
        result,
        ip: p.inningsPitched,
        outs: p.outs,
        pitches: p.pitches,
        bf: faced.length,
        hits: p.hits,
        runs: p.runs,
        er: p.earnedRuns,
        bbh: p.baseOnBalls + (p.intentionalWalks ?? 0),
        so: p.strikeOuts,
        hr: p.homeRuns,
        wp: wp.length
      })
    }
  }
  return parseArchive(JSON.stringify({ game, events, batters, pitchers }))
}

export function checkPlayerTotals({ game, events, batters, pitchers }) {
  const rows = events.map((e) => ({ ...e, side: e.half === '초' ? 'away' : 'home', no: '' }))
  for (const side of sides) {
    const box = playerStats(rows, side)
    const verify = (actual, source, keys) => {
      const expected = source.filter((p) => p.team === game[side])
      assert.equal(actual.length, expected.length)
      for (const p of actual) {
        const target = expected.find((t) => t.name === p.name)
        assert.ok(target, p.name)
        for (const k of keys) assert.equal(p[k] ?? 0, target[k], p.name + ' ' + k)
      }
    }
    verify(box.batters, batters, [
      'pa',
      'slot',
      'ab',
      'hits',
      'doubles',
      'triples',
      'hr',
      'runs',
      'rbi',
      'bbh',
      'so'
    ])
    verify(box.pitchers, pitchers, ['bf', 'hits', 'bbh', 'so', 'wp'])
  }
}
export function checkBook(ref) {
  checkPlayerTotals(ref)
  const { game, events, pitchers } = ref
  assert.equal(events.filter((e) => e.completedPA).length, 71)
  assert.equal(events.filter((e) => !e.completedPA && e.code === 'WP').length, 2)
  assert.equal(events.filter((e) => e.note).length, 2)
  assert.deepEqual(
    sides.map((s) => pitchers.filter((p) => p.team === game[s]).reduce((sum, p) => sum + p.pitches, 0)),
    [143, 138]
  )
}
// A wild pitch can split one appearance between two league records.
// Some outs have no pitch event and some raw strike fields read three
// after a foul. Preserve those numbers exactly for a separate audit.
export function leagueCalls({ response }) {
  let pa = 1,
    n = 0
  const rows = ['pa,ordinal,call,balls,strikes']
  for (const record of response.liveData.plays.allPlays) {
    if (forces(record)) continue
    for (const p of record.playEvents) {
      if (p.type !== 'pitch') continue
      const c = p.details.call.code,
        { balls, strikes } = p.count
      assert.match(c, /^(?:BC|FL|SL|SW|H1B|H2B|BB|FC|HR)$/)
      assert.ok([balls, strikes].every((i) => Number.isInteger(i) && i >= 0 && i <= 4))
      rows.push([pa, ++n, c, balls, strikes].join(','))
    }
    if (record.result.eventType !== 'wild_pitch') {
      n = 0
      pa++
    }
  }
  assert.equal(pa, 72)
  return rows.join('\n') + '\n'
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [input, out, calls] = process.argv.slice(2)
  if (!input || !out) throw Error('node tests/build-lmbp-reference.mjs 공개경기.json 대조표.json')
  const feed = JSON.parse(readFileSync(input))
  const book = fromFeed(feed)
  if (calls) writeFileSync(calls, leagueCalls(feed))
  writeFileSync(out, JSON.stringify(book, null, 2) + '\n')
  console.log(book.game.date, book.game.score, book.batters.length, book.pitchers.length, book.events.length)
}
