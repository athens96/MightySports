import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { parseLineup, lineupText, directory, checkLineup } from '../web/lineup.mjs'
import { empty, events, aggregate, resultHTML, csv, positionCSV, validate } from '../web/match.mjs'

const game = JSON.parse(readFileSync(new URL('../web/kick.json', import.meta.url)))
const lineup = parseLineup('#9 Lee A\n11,Luis José\n8\tJ. Chen', '9 Lee B\n77 박서준')

test('plain lines, pasted columns and commas make a per-side directory, never a result', () => {
  assert.equal(lineupText(lineup, 'H'), '9 Lee A\n11 Luis José\n8 J. Chen')
  assert.equal(directory(lineup)('H', 'luis  josé', '').no, '11')
  assert.equal(directory(lineup)('H', '', '9').name, 'Lee A')
  assert.equal(directory(lineup)('A', '', '9').name, 'Lee B')
  assert.equal(directory(lineup)('?', '', '9'), null)
  const ed = { ...empty(), lineup }
  assert.deepEqual(aggregate(game, ed).players, [])
  assert.equal(aggregate(game, ed).final, null)
  assert.equal(events(game, ed)[0].player, undefined)
})
test('a confirmed jersey can add a name with separate provenance, only after it is observed', () => {
  const ed = { ...empty(), lineup, players: { 2: { no: '9', side: 'A', numberAt: 3.5, numberSource: 'jersey' } } }
  assert.deepEqual(aggregate(game, ed, 3.4).players, [])
  const [row] = events(game, ed)
  assert.equal(row.nameSource, 'lineup')
  assert.equal(row.numberSource, 'jersey')
  assert.equal(row.player, 'Lee B')
  assert.match(csv(game, ed), /"Lee B","9","유니폼 확인","입력 명단"/)
  assert.match([...positionCSV(game, ed)].join(''), /"Lee B","9"/)
  assert.match(resultHTML(game, ed), /Lee B/)
  assert.equal(aggregate(game, ed).players[0].shot, 1)
  delete ed.lineup
  assert.equal(events(game, ed)[0].player, undefined)
  assert.equal(events(game, ed)[0].no, '9')
})
test('different tracks share one row and overlapping boxes cannot double count screen time', () => {
  const r = structuredClone(game)
  const frame = r.frames.find((f) => f.p.some((p) => p[0] === 2))
  frame.p.push([104, 'A', 'player', 30, 50, 55, 105])
  const ed = { ...empty(), lineup, players: { 2: { no: '9', side: 'A' }, 104: { name: 'Lee B', side: 'A' } } }
  const people = aggregate(r, ed).players
  assert.equal(people.length, 1)
  const duration = aggregate(game, { ...ed, players: { 2: ed.players[2] } }).players[0].visible
  assert.equal(people[0].visible, duration)
  assert.equal(people[0].shot, 1)
})
test('ambiguous names and conflicting external IDs cannot overwrite a reviewed identity', () => {
  const lookup = directory(parseLineup('7 Kim\n10 Kim', ''))
  assert.equal(lookup('H', 'Kim', ''), null)
  assert.equal(lookup('H', '', '10').name, 'Kim')
  const competing = directory(lineup, { players: [{ side: 'H', name: 'Other', no: '9' }] })
  assert.equal(competing('H', '', '9'), null)
  assert.equal(competing('H', 'Lee A', ''), null)
  const manual = { ...game.events[0], no: '9', player: 'Checked', reviewed: true }
  const ed = { ...empty(), lineup, patches: [manual] }
  assert.equal(events(game, ed)[0].player, 'Checked')
  assert.equal(events(game, ed)[0].nameSource, undefined)
})
test('bad rows from keyboard or JSON are rejected and player strings are escaped', () => {
  assert.throws(() => parseLineup('7 Lee\n#7 Han', ''), /중복/)
  assert.throws(() => parseLineup('', '17'), /오른쪽 팀 1/)
  assert.throws(() => checkLineup([{ side: '?', name: 'sample', no: '2' }]))
  assert.throws(() => validate({ ...game, edits: { ...empty(), lineup: [{ name: 'A' }] } }))
  const ed = { ...empty(), lineup: parseLineup('', '9 <test>'), players: { 2: { side: 'A', no: '9' } } }
  assert.doesNotMatch(resultHTML(game, ed), /<test>/)
  assert.match(resultHTML(game, ed), /&lt;test&gt;/)
})
