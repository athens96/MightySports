import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { compareReference, parseArchive, readMeasurement } from '../public/analysis.mjs'
import { referenceBox, compareBook, plateTargets } from '../public/links.mjs'
import { deriveGame } from '../public/game.mjs'
import { checkBook } from './build-lmbp-reference.mjs'
import { broadcastBook } from './build-league.mjs'
import { loadTool } from './dom-fixture.mjs'
import { league } from '../public/recorded-clips.mjs'
import { collection, collectionMenu } from '../public/collection.mjs'
import { playerFilter } from '../public/game.mjs'
import { estimateData } from './game-fixture.mjs'

const source = readFileSync(new URL('../../docs/broadcast/lmbp-reference.json', import.meta.url), 'utf8')
test('independent linescore, 71 plate appearances and 2 wild pitches reproduce 33 player lines', () => {
  const d = parseArchive(source)
  checkBook(d)
  assert.deepEqual(d.game.score, [2, 5])
  const { batters, pitchers } = referenceBox(d)
  assert.equal(batters.length, 19)
  assert.equal(pitchers.length, 14)
  const selected = broadcastBook()
  const r = plateTargets(selected)
  assert.deepEqual(
    r.filter((e) => !e.completedPA).map((e) => [e.code, e.pa, e.before.bases, e.after.bases]),
    [
      ['WP', 55, [null, 'Kevin Vicuña', null], [null, null, 'Kevin Vicuña']],
      ['WP', 70, [null, null, 'Edgar Duran'], [null, null, null]]
    ]
  )
  assert.equal(r.at(-2).code, '1B')
  assert.equal(r.at(-2).batter, 'Geraldo Quintero')
  assert.equal(r.at(-1).code, 'K')
  assert.deepEqual(
    r.filter((e) => e.completedPA).map((e) => e.pa),
    Array.from({ length: 71 }, (_, i) => i + 1)
  )
  assert.deepEqual(
    batters.filter((p) => p.team === d.game.away).reduce((n, p) => n + p.hits, 0),
    6
  )
  assert.deepEqual(
    batters.filter((p) => p.team === d.game.home).reduce((n, p) => n + p.hits, 0),
    12
  )
  assert.equal(batters.find((p) => p.name === 'Edgar Duran').no, '0')
  assert.equal(selected.batters.find((p) => p.name === 'Edgar Duran').no, '9')
  assert.equal(selected.batters.find((p) => p.name === 'Edgar Duran').bookNo, '0')
  assert.equal(
    pitchers.reduce((n, p) => n + p.pitches, 0),
    281
  )
})

test('the independent league book measures outcomes without attributing an extra plate appearance or hit', async () => {
  const raw = await readMeasurement(league, false),
    reviewed = await readMeasurement(league, true)
  const external = compareReference(raw.events, broadcastBook())
  assert.deepEqual(raw.analysis.comparison, external)
  assert.equal(raw.scorecard.bookCheck.expected, 71)
  assert.equal(raw.scorecard.bookCheck.reviewed, 0)
  assert.equal(raw.scorecard.bookCheck.compared, raw.scorecard.provisional.pa)
  assert.equal(raw.scorecard.bookCheck.totals.same, raw.scorecard.bookCheck.compared)
  assert.equal(raw.scorecard.bookCheck.totals.missing + raw.scorecard.bookCheck.compared, 71)
  const { bookCheck: a, playerCheck: b } = reviewed.scorecard
  assert.equal(a.other, 2)
  assert.equal(a.reviewed, 71)
  assert.deepEqual(a.totals, { same: 66, pending: 2, family: 3 })
  assert.deepEqual(a.extra, [])
  assert.deepEqual(
    a.rows.filter((r) => r.result === 'pending').map((r) => r.code),
    ['OUT', 'ADV', 'REACH']
  )
  for (const side of ['away', 'home']) {
    const mismatches = [...b[side].batters, ...b[side].pitchers].filter((r) => r.different.length)
    assert.deepEqual(
      mismatches.map((r) => r.book.name),
      [side === 'away' ? 'Geraldo Quintero' : 'Diego Moreno']
    )
    assert.deepEqual(mismatches[0].different, ['hits'])
    assert.equal(mismatches[0].recorded.hits, null)
    assert.equal(mismatches[0].book.hits, side === 'away' ? 1 : 2)
  }
  const copy = structuredClone(raw)
  delete copy.analysis.comparison
  const pure = parseArchive(JSON.stringify(copy))
  for (const key of [
    'turns',
    'confirmed',
    'provisional',
    'captions',
    'quality',
    'battingEvidence',
    'movements',
    'final'
  ]) {
    assert.deepEqual(pure.scorecard[key], raw.scorecard[key])
  }
  assert.equal(pure.scorecard.bookCheck, undefined)
  assert.equal(pure.scorecard.playerCheck, undefined)
  const saved = JSON.parse(JSON.stringify(reviewed))
  saved.scorecard.playerCheck.away.batters[0].book.hits = 33
  saved.scorecard.bookCheck.totals.same = 71
  assert.deepEqual(parseArchive(JSON.stringify(saved)).scorecard.bookCheck, a)
  saved.analysis.comparison.box.batters[0].hits = 99
  assert.throws(() => parseArchive(JSON.stringify(saved)), /참고 경기/)
})

test('a reference classifies each advisory hint without filling the missing video result', () => {
  for (const [data, code, label] of [
    [{}, 'K', 'same'],
    [{}, 'GO', 'different'],
    [{ field: true }, 'FO', 'pending'],
    [{ field: true, to: 2, outs: 0 }, '2B', 'partial'],
    [{ field: true, to: 1, outs: 0 }, '1B', 'pending']
  ]) {
    const g = deriveGame(estimateData(data))
    const orig = structuredClone(g.estimates)
    const target = {
      completedPA: true,
      seq: 1,
      pa: 1,
      inning: 9,
      half: '말',
      slot: 4,
      batter: '한이준',
      no: '00',
      pitcher: '김도윤',
      pitcherNo: '17',
      code
    }
    const compare = (...entries) => compareBook({ plateTargets: entries }, g)
    const check = compare(target)
    assert.deepEqual(check.totals, { missing: 1 })
    assert.equal(check.compared, 0)
    assert.deepEqual(check.hints, { [label]: 1 })
    assert.equal(check.rows[0].estimate.result, label)
    assert.equal(compare(target, target).hints, undefined)
    assert.equal(compare({ ...target, pitcherNo: '18' }).hints.identity, 1)
    assert.equal(compare({ ...target, slot: 5 }).hints, undefined)
    assert.deepEqual(g.estimates, orig)
    assert.deepEqual(g.combined, [])
  }
})

test('skipped, duplicated and conflicting entries stay local to their half, batting position and player', async () => {
  const d = await readMeasurement(league, true)
  const game = deriveGame(d)
  const ref = d.analysis.comparison
  const rows = () => compareBook(ref, game).rows
  const first = game.combined.shift()
  assert.equal(rows()[0].result, 'missing')
  assert.equal(rows()[1].result, 'same')
  game.combined.push(first, { ...first, ms: first.ms + 1 })
  assert.equal(rows()[0].result, 'ambiguous')
  game.combined.pop()
  first.code = 'BB'
  assert.equal(rows()[0].result, 'different')
  first.no = '999'
  assert.equal(rows()[0].result, 'identity')
  assert.equal(rows()[1].result, 'same')
  ref.plateTargets.push({ ...ref.plateTargets[0] })
  assert.equal(rows()[0].result, 'ambiguous')
  assert.equal(rows()[1].result, 'same')
})

test('a player timeline starts with known names and uses original, ordered evidence steps', async () => {
  const data = await readMeasurement(league, true)
  const frames = collection(data),
    { labels, stops } = collectionMenu(data, frames)
  const key = playerFilter('home', { name: 'Miguel Hernández', no: '43' }, false)
  assert.match(labels[key], /8번 타석/)
  const selected = stops[key]
  assert.deepEqual(
    selected,
    [...new Set(selected)].sort((a, b) => a - b)
  )
  const items = selected.flatMap((i) => frames[i].items)
  assert.equal(items.filter((a) => a.revision?.play?.batter === 'Miguel Hernández').length, 4)
  assert.ok(items.filter((a) => a.action?.kind === 'pitch').length >= 5)
  assert.ok(stops[playerFilter('home', { name: 'Jonney Rosario', no: '42' }, true)].length > 20)
  const observation = deriveGame(data)
    .turns.flatMap((t) => t.links ?? [])
    .find((p) => p.missing.includes('batter') && p.known > p.ms)
  assert.ok(observation)
  const actual =
    stops[playerFilter(observation.side, { name: observation.batter, no: observation.no }, false)]
  assert.ok(actual.some((i) => frames[i].known === observation.known))
  assert.ok(
    !actual.some(
      (i) =>
        frames[i].known < observation.known &&
        frames[i].items.some((e) => e.action?.id === observation.pitchId)
    )
  )
})

test('the game opens on differences and allows inspecting the actual motion, scorebook and attribution', async (t) => {
  const { get } = await loadTool(t, { query: '?input=game&view=match' })
  for (let n = 0; n < 300 && get('measuredClip').selectedIndex !== 3; n++) await delay(20)
  assert.equal(get('measuredClip').selectedIndex, 3, get('tip').textContent)
  const panel = get('bookReview')
  assert.equal(panel.hidden, false)
  assert.match(panel.textContent, /기록지 투구 281구.*영상 기준표 274구/)
  assert.match(panel.textContent, /결과 일치 66타석/)
  assert.match(panel.textContent, /판정 보류/)
  assert.equal(panel.querySelectorAll('tbody tr').length, 7)
  assert.match(panel.textContent, /Geraldo Quintero/)
  panel.querySelector('button').click()
  assert.equal(panel.querySelectorAll('tbody tr').length, 73)
  const first = panel.querySelector('tbody button')
  assert.ok(first)
  first.click()
  assert.equal(get('atBatsView').hidden, false)
  assert.match(get('paTitle').textContent, /Gilberto Jiménez/)
  const pick = (v) =>
    get('analysisTabs')
      .querySelector('[data-view=' + v + ']')
      .click()
  pick('players')
  assert.match(get('playerTables').textContent, /Edgar Duran #9 → Edgar Duran #0/)
  assert.match(get('playerTables').textContent, /Geraldo Quintero/)
  assert.match(get('playerTables').textContent, /보류 \/ 1/)
  const links = get('playerTables').querySelectorAll('[aria-label$="이름이 보인 투구"] button')
  ;[...links].find((b) => b.textContent === 'Gilberto Jiménez').click()
  assert.equal(get('captureView').hidden, false)
  const picker = get('collectScope')
  assert.match(picker.selectedOptions[0].textContent, /Gilberto Jiménez/)
  assert.equal(get('collectCursor').value, '0')
  assert.ok(Number(get('collectCursor').max) > 5)
  const when = get('collectTime').textContent
  get('collectAll').click()
  assert.equal(picker.value, 'all')
  assert.equal(get('collectTime').textContent, when)
  pick('report')
  assert.match(get('reportSheets').textContent, /Luis Perez/)
  assert.match(get('reportSheets').textContent, /승 Juan Romero/)
  assert.match(get('reportSheets').textContent, /세부 분류 차이 3타석/)
})
