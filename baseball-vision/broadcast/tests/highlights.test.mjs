import test from 'node:test'
import assert from 'node:assert/strict'
import { deriveGame } from '../public/game.mjs'
import { gameHighlights } from '../public/highlights.mjs'
import { manualPlay, revisePlay } from '../public/analysis.mjs'
import { gameData, estimateData } from './game-fixture.mjs'
import { loadTool } from './dom-fixture.mjs'

const select = (d) => gameHighlights(d, deriveGame(d))

test('the report selects credited appearances, not estimated runs or the comparison roster', () => {
  const d = gameData()
  const [arm, bat] = select(d)
  assert.deepEqual(
    [arm.side, arm.pitcher, arm.rank, arm.player.name, arm.player.no],
    ['away', true, 1, '김도윤', '17']
  )
  assert.deepEqual(
    [bat.side, bat.pitcher, bat.player.slot, bat.player.name, bat.player.no, bat.rank],
    ['home', false, 5, '박건우', '7', 4]
  )
  assert.equal(arm.provisional && bat.provisional, true)
  assert.equal(arm.links[0].pitch.ms, 4000)
  assert.equal(bat.links[0].pitch.ms, 6750)
  assert.equal(bat.links[0].known, 9500)
  assert.deepEqual(select(estimateData()), [])
  d.analysis.comparison = { box: { home: { batters: [{ name: '대조 타자', hits: 10, totalBases: 40 }] } } }
  assert.deepEqual(select(d), [arm, bat])
})

test('known hits count separately from pending reaches, revisions and namesakes', () => {
  const d = gameData()
  d.analysis.vision.events = []
  d.analysis.lineup = []
  const play = (ms, no, code) =>
    manualPlay({ side: 'home', inning: 9, slot: 2, batter: '이진', no, code }, ms)
  const first = play(1000, '0', '2B')
  const second = play(2000, '00', '2B')
  const later = play(4000, '0', 'REACH')
  for (const p of [first, second, later]) revisePlay(d.analysis, null, p, 11000)
  const [a] = select(d)
  assert.equal(a.rank, 2)
  assert.equal(a.player.no, '0')
  assert.equal(a.player.knownHits, 1)
  assert.equal(a.player.hits, null)
  assert.equal(a.links.length, 1)
  assert.equal(a.links[0].pitch, undefined)
  assert.equal(a.provisional, false)
  revisePlay(d.analysis, second, { ...second, code: 'HR' }, 11000)
  const [b] = select(d)
  assert.equal(b.player.no, '00')
  assert.equal(b.rank, 4)
  assert.equal(b.links[0].revision, 3)
})

test('summary links open a pitch or the later result directly from the top of the report', async (t) => {
  const { get } = await loadTool(t)
  const d = gameData()
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(d)])] } })
  function summary() {
    get('analysisTabs').querySelector('[data-view=report]').click()
    const report = get('reportSheets')
    assert.equal(report.querySelector('table').getAttribute('aria-label'), '이닝별 득점 관찰')
    const h = report.querySelector('.highlightCards')
    assert.match(h.textContent, /김도윤 #17.*탈삼진.*5번 타자 박건우 #7.*잠정 포함.*1홈런/)
    return h.querySelector('section:last-child')
  }
  summary().querySelector('button').click()
  assert.match(get('collectTime').textContent, /09\.500/)
  assert.match(get('collectEvent').textContent, /홈런/)
  summary().querySelector('button + button').click()
  assert.equal(get('atBatsView').hidden, false)
  assert.match(get('paStamp').textContent, /06\.750/)
})
