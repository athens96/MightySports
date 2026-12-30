import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseSeason, readSeason, seasonBox, seasonText, compareSeasons } from '../public/season-card.mjs'
import { validGraphics } from '../public/lineup.mjs'
import { deriveGame, scorecard } from '../public/game.mjs'
import { collection } from '../public/collection.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { RecordBook } from '../public/record.mjs'
import { emptyVision } from '../public/observations.mjs'
import { action, feed, dataFor, lineup } from './game-fixture.mjs'

const first = '00|25,6,2,240',
  second = '00|26,7,3,269'
const read = (path) => readFileSync(new URL('../../docs/broadcast/' + path, import.meta.url), 'utf8')
test('season cards balance hits and the three printed digits, keeping #0 distinct from #00', () => {
  const rows = read('marineros-season.csv').trim().split(/\r?\n/).slice(1)
  assert.equal(rows.length, 44)
  for (const row of rows) {
    const [, , no, ...values] = row.split(',')
    const card = parseSeason(no + '|' + values.join(','))
    assert.equal(card.no, no)
    assert.deepEqual([card.ab, card.hits, card.rbi, card.avg], values.map(Number))
  }
  for (const name of ['lmbp', 'marineros'])
    assert.deepEqual(JSON.parse(read(name + '-profile.json')).boxes.season, seasonBox)
  assert.equal(seasonText(parseSeason('00|1,0,0,000')), '#00 · 1타수 0안타 0타점 · 타율 .000')
  for (const value of [
    '1|24,6,0,249',
    '2|0,0,0,001',
    '9|22,23,4,100',
    '|12,2,1,167',
    '99|050,2,3,040',
    '1|10,4,-1,400',
    null,
    3,
    {},
    '1-0|K'
  ]) {
    assert.equal(parseSeason(value), null)
    assert.equal(validGraphics([{ field: 'season', value, at: 0, confirmed: 500, end: 1000 }], 1000), false)
  }
  for (const grey of [0, 32, 108, 210, 255])
    assert.equal(
      readSeason({ width: 710, height: 100, data: new Uint8Array(710 * 400).fill(grey) }, () => {
        throw Error('blank')
      }),
      null
    )
})

function fixture({ gap = false, other = false, swap = false, code = first, missing = 0 } = {}) {
  const book = new RecordBook(),
    v = emptyVision(),
    players = [...lineup]
  let now = 0
  for (let i = 0; i <= 9; i++) {
    if (i === missing && i > 0) continue
    const slot = 1 + ((3 + i) % 9)
    const batter = slot === 4 ? '한이준' : slot === 5 ? '박건우' : '타자' + slot
    if (!players.some((p) => p.side === 'home' && p.slot === slot))
      players.push({ side: 'home', slot, name: batter, no: '1' + slot })
    const patch = { inning: i > 4 ? 2 : 1, counts: [0, 0, 0], graphics: { slot, batter, bases: 0 } }
    feed(book, now, now + 1500, patch)
    now += 1500
    if (slot === 4) {
      for (let j = 0; j < 8; j++)
        book.feed(now + 250 * j, {
          kind: j === 3 && gap ? 'advert' : 'absent',
          season: i === 0 ? code : second
        })
      now += 2000
    }
    if ((other && i === 0) || (swap && i === 9)) patch.graphics = { slot: 5, batter: '박건우' }
    feed(book, now, now + 2250, patch)
    now += 2250
  }
  v.stats.frames = 1400
  v.events = [action(1, 4800)]
  return dataFor(book, v, players)
}
test('a bracketed lower third becomes available only after the same name returns, and never scores a hit', () => {
  const d = fixture()
  const g = deriveGame(d),
    t = g.turns[0]
  assert.equal(g.turns.length, 10)
  assert.equal(t.season.known, 4000)
  assert.equal(t.season.hits, 6)
  assert.equal(t.seasonChange.hits, 1)
  assert.equal(t.seasonChange.rbi, 1)
  assert.equal(t.seasonChange.known, g.turns.at(-1).season.known)
  assert.equal(d.counts.filter((c) => c.confirmed >= 1500 && c.confirmed < 3500).length, 0)
  const a = collection(d)
  assert.equal(a.find((f) => f.items.some((x) => x.kind === '시즌 대조')).known, 4000)
  const result = a.find((f) => f.items.some((x) => x.text.includes('안타 +1')))
  assert.equal(result.known, t.seasonChange.known)
  assert.equal(result.items.find((x) => x.text.includes('안타 +1')).at, 4800)
  const saved = parseArchive(JSON.stringify(d))
  assert.deepEqual(saved.scorecard.turns[0].seasonChange, t.seasonChange)
  assert.equal(saved.scorecard.provisional.pa, 0)
  assert.equal(saved.scorecard.confirmed.pa, 0)
  d.graphics.find((g) => g.field === 'season').value = '00|25,5,2,240'
  assert.throws(() => parseArchive(JSON.stringify(d)))
})
test('season changes abstain across ads, missing slots, wrong numbers and unobserved deliveries', () => {
  for (const bad of [
    { gap: true },
    { other: true },
    { swap: true },
    { missing: 2 },
    { code: second },
    { code: '0|25,6,2,240' },
    { code: '00|24,6,2,250' }
  ]) {
    const t = scorecard(fixture(bad)).turns[0]
    assert.equal(t.seasonChange, undefined)
    if (bad.code?.startsWith('0|')) assert.equal(t.seasonMismatch.no, '0')
  }
  const d = fixture()
  d.analysis.vision.events = []
  assert.equal(deriveGame(d).turns[0].seasonChange, undefined)
  const turns = deriveGame(fixture()).turns
  for (const stop of ['manual', 'gap', 'frozen']) {
    delete turns[0].seasonChange
    compareSeasons(turns, { stops: [{ start: 4500, end: 4750, kind: stop }] }, () => ({
      balls: 1,
      lastMs: 4800
    }))
    assert.equal(turns[0].seasonChange, undefined)
  }
})
test('a two-second same-slot name correction before a 0-0 start is not another visit', () => {
  const b = new RecordBook()
  feed(b, 0, 2500, { counts: [0, 0, 0] })
  feed(b, 2500, 8550, { graphics: { slot: 4, batter: '대타' }, counts: [0, 0, 0] })
  const d = dataFor(b, emptyVision(), [...lineup, { side: 'home', slot: 4, name: '대타', no: '19' }])
  const g = deriveGame(d)
  assert.equal(g.turns.length, 1)
  assert.equal(g.turns[0].replaced.batter, '한이준')
  assert.equal(g.turns[0].batter, '대타')
  const row = collection(d).find((f) => f.items.some((x) => x.kind === '타자명 정정'))
  assert.equal(row.known, g.turns[0].replaced.known)
  d.analysis.vision.events = [action(1, 1700)]
  assert.equal(deriveGame(d).turns.length, 2)
})
