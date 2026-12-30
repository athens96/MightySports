import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { parseArchive } from '../public/analysis.mjs'
import { showReport } from '../public/analysis-view.mjs'

test('two batters with one name on a team keep separate plate appearance counts', (t) => {
  const env = new JSDOM('<div id="sheets"></div>')
  globalThis.document = env.window.document
  t.after(() => {
    env.window.close()
    delete globalThis.document
  })
  const d = JSON.parse(readFileSync(new URL('../../docs/broadcast/kbo-example.json', import.meta.url), 'utf8'))
  // The 2025 Samsung–Kiwoom games had two players called 이주형, batting 4th and 8th.
  const counts = [4, 8].map((slot) => {
    const player = d.batters.find((b) => b.team === 'KIA' && b.slot === slot)
    const own = d.events.filter((e) => e.team === 'KIA' && e.batter === player.name)
    for (const e of own) e.batter = '이주형'
    player.name = '이주형'
    return String(own.length)
  })
  const sheets = document.getElementById('sheets')
  showReport(parseArchive(JSON.stringify(d)), () => {}, sheets)
  const table = sheets.querySelector('table[aria-label="KIA 타자"]')
  const rows = [...table.tBodies[0].rows].map((r) => [...r.cells].map((c) => c.textContent))
  assert.deepEqual(
    rows.filter((r) => r[2] === '이주형').map((r) => [r[0], r[4]]),
    [
      ['4', counts[0]],
      ['8', counts[1]]
    ]
  )
})
