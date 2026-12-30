import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { RecordBook } from '../public/record.mjs'
import { buildReport, display, drawStrip, showChecks, table } from '../public/report.mjs'

const markup = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
function view(t) {
  const dom = new JSDOM(markup)
  globalThis.document = dom.window.document
  t.after(() => {
    dom.window.close()
    delete globalThis.document
  })
  return (id) => document.getElementById(id)
}

function add(book, ms, away, home) {
  for (let i = 0; i < 3; i++) book.feed(ms + i * 250, { kind: 'score', away, home, inning: 8 })
}

test('the report and display agree and never infer a winner from end of playback', (t) => {
  const ui = view(t)
  const book = new RecordBook()
  add(book, 0, 2, 2)
  book.feed(750, { kind: 'advert' })
  add(book, 1500, 2, 4)
  ui('checks').value = '0.6,2,2\n1,9,9\n2,2,4,8\n2,2,3'
  display(book, { complete: true })
  showChecks(book)
  table(book, 'events')
  drawStrip(book)
  const report = buildReport(book, 'example')
  assert.equal(report.outcome, '마지막으로 확인한 점수')
  assert.equal(report.example, true)
  assert.equal(report.checks.filter((c) => c.result === 'match').length, 2)
  assert.equal(ui('checkSummary').textContent, '일치 2 · 불일치 1 · 미확인 1')
  assert.equal(ui('awayScore').textContent, String(report.events[1].away))
  assert.equal(ui('homeScore').textContent, String(report.events[1].home))
  assert.equal(ui('history').rows.length, 2)
  assert.equal(ui('strip').children.length, report.spans.length)
  table(book, 'gaps')
  assert.match(ui('history').textContent, /광고 표식/)
  assert.equal(ui('history').rows.length, 1)
  ui('official').checked = true
  display(book, { complete: true })
  assert.equal(buildReport(book, 'file').outcome, '해솔 승리 · 직접 확인')
})

test('a final caption is only tentative and a later pitch cancels it in the UI and export', (t) => {
  const ui = view(t)
  const book = new RecordBook()
  add(book, 0, 1, 2)
  for (let ms = 750; ms <= 2250; ms += 250)
    book.feed(ms, { kind: 'score', away: 1, home: 2, inning: 8, graphics: { final: true } })
  display(book, { complete: true })
  assert.match(ui('result').textContent, /해솔 승리 추정/)
  const report = buildReport(book, 'file')
  assert.equal(report.outcome, report.scorecard.description)
  assert.equal(report.endConfirmedByUser, false)
  const vision = {
    events: [
      { id: 1, kind: 'pitch', ms: 1700, confirmed: 1900, startMs: 1600, endMs: 1800, ball: [], player: [] }
    ]
  }
  display(book, { complete: true, vision })
  assert.equal(ui('result').textContent, '마지막으로 확인한 점수')
  assert.equal(buildReport(book, 'file', { vision }).scorecard.final.winner, null)
})

test('ball count table uses the confirmed count and blanks it during a break', (t) => {
  const ui = view(t)
  const book = new RecordBook()
  for (const ms of [0, 250, 500]) book.feed(ms, { kind: 'score', away: 0, home: 1, counts: [2, 1, 0] })
  display(book, { running: true })
  table(book, 'counts')
  assert.equal(ui('balls').textContent, '볼 2')
  assert.equal(ui('outs').textContent, '아웃 0')
  assert.equal(ui('history').rows[0].cells[3].textContent, '2')
  book.feed(750, { kind: 'advert' })
  display(book, { running: true })
  assert.equal(ui('outs').textContent, '아웃 –')
  assert.equal(ui('homeScore').textContent, '1')
})

test('no scoreboard keeps the result unconfirmed, and an invalid reference explains the row', (t) => {
  const ui = view(t)
  const book = new RecordBook()
  book.feed(0, { kind: 'black' })
  display(book, { complete: true })
  assert.equal(ui('official').disabled, true)
  assert.equal(ui('awayScore').textContent, '–')
  assert.equal(ui('result').textContent, '확인한 점수가 없습니다')
  ui('checks').value = '1,2,3\n11,안녕'
  showChecks(book)
  assert.match(ui('checkSummary').textContent, /2행/)
})
