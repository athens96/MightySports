import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { parseArchive } from '../public/analysis.mjs'
import { showPlayers, showReport } from '../public/analysis-view.mjs'
import { createKboFinder } from '../public/kbo-finder.mjs'
import { ks5 } from '../public/ks5.mjs'

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
const json = readFileSync(new URL('../../docs/broadcast/kbo-example.json', import.meta.url), 'utf8')

function page(t) {
  const env = new JSDOM(html)
  globalThis.document = env.window.document
  t.after(() => {
    env.window.close()
    delete globalThis.document
  })
  return (id) => document.getElementById(id)
}

test('the finder offers the latest game first and keeps a doubleheader in playing order', async (t) => {
  const get = page(t)
  const game = (id, date) => ({ id, date, away: 'KT', home: 'LG', score: [1, 2] })
  const games = [
    game('20260328KTLG02026', '2026-03-28'),
    game('20260704KTLG12026', '2026-07-04'),
    game('20260704KTLG22026', '2026-07-04'),
    game('20261012KTLG02026', '2026-10-12')
  ]
  await createKboFinder({ served: true, open() {}, load: async () => Response.json({ games }) }).refresh()
  const ids = [...get('kboGame').options].map((o) => o.value)
  assert.deepEqual(
    ids,
    [games[3], games[1], games[2], games[0]].map((g) => g.id)
  )
  assert.equal(get('kboGame').value, games[3].id)
})

test('tables with missing values say what the dash means, and complete references do not', (t) => {
  const get = page(t)
  const dash = /–는 원자료에 없/
  const d = parseArchive(json)
  showPlayers(d, 'away')
  assert.match(get('playersHint').textContent, dash)
  assert.doesNotMatch(get('playersHint').textContent, /등번호는 경기 기록을 따릅니다/)
  showReport(d, () => {})
  assert.match(get('reportSheets').textContent, dash)
  assert.doesNotMatch(get('reportSheets').textContent, /박스스코어로 집계/)

  showPlayers(ks5, 'away')
  assert.match(get('playersHint').textContent, /등번호는 경기 기록을 따릅니다/)
  showReport(ks5, () => {})
  assert.match(get('reportSheets').textContent, /박스스코어로 집계/)
  assert.doesNotMatch(get('playersHint').textContent + get('reportSheets').textContent, dash)
})
