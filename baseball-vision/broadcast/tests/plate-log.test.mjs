import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTool } from './dom-fixture.mjs'
import { gameData, estimateData, gameBook, dataFor } from './game-fixture.mjs'
import { deriveGame, scorecard } from '../public/game.mjs'
import { collection, collectionStops } from '../public/collection.mjs'
import { plateLog } from '../public/plate-log.mjs'
import { manualPlay, revisePlay } from '../public/analysis.mjs'

function revised() {
  const d = gameData()
  const first = manualPlay(
    {
      side: 'home',
      inning: 9,
      batter: '한이준',
      no: '00',
      slot: 4,
      pitcher: '김도윤',
      pitcherNo: '17',
      code: 'K'
    },
    4000
  )
  revisePlay(d.analysis, null, first, 11750)
  revisePlay(d.analysis, first, { ...first, code: 'FO' }, 11750)
  revisePlay(d.analysis, null, { ...first, code: 'SB', ms: 1000 }, 11750)
  return d
}

test('a batter ledger joins multiple fragments, retains actions once and separates revised and provisional outcomes', () => {
  const d = revised()
  const sc = scorecard(d)
  assert.equal(sc.plateLog.length, 2)
  const [a, b] = sc.plateLog
  assert.deepEqual(a.outcome, { basis: 'review', code: 'FO', ms: 4000, known: 11750, revision: 1 })
  assert.deepEqual(b.outcome, { basis: 'caption', code: 'HR', ms: 6750, known: 9500 })
  assert.deepEqual(
    a.pitches.map((p) => p.pitchId),
    [1, 2]
  )
  const p = a.pitches[1]
  assert.equal(p.pitcherNo, '17')
  assert.equal(p.samples, 3)
  assert.deepEqual(p.counts, [1, 2, 1])
  assert.deepEqual(p.swing, { ms: 4300, known: 4500 })
  assert.equal(sc.confirmed.pa, 1)
  assert.equal(sc.provisional.pa, 2)
  const frames = collection(d)
  assert.deepEqual(
    collectionStops(frames).swings.map((i) => frames[i].known),
    [4500, 7200]
  )
  const game = deriveGame(d)
  const t = game.turns[0]
  t.pitchIds.shift()
  t.links = [{ pitchId: 1 }, { pitchId: 2 }]
  assert.deepEqual(
    plateLog(d, game)[0].pitches.map((x) => x.pitchId),
    [1, 2]
  )
  d.analysis.vision.events.find((a) => a.id === 3).review = 'reject'
  assert.deepEqual(collectionStops(collection(d)).swings.length, 1)
  assert.equal(scorecard(d).plateLog[0].pitches.at(-1).swing, undefined)
})

test('a missing delivery stays missing, an outcome suggestion does not become a credited appearance', () => {
  const d = estimateData()
  const sc = scorecard(d)
  assert.equal(sc.plateLog[0].outcome.basis, 'estimate')
  assert.equal(sc.plateLog[0].outcome.known, 6500)
  assert.equal(sc.plateLog[1].pitches.length, 0)
  assert.equal(sc.provisional.pa, 0)
  const game = deriveGame(d)
  game.turns[1].recap = { code: '2B', known: 11500 }
  assert.deepEqual(plateLog(d, game)[1].outcome, { basis: 'summary', code: '2B', known: 11500 })
  const { book, vision } = gameBook()
  const empty = dataFor(book, vision)
  empty.graphics = []
  empty.analysis.plays = [manualPlay({ side: 'home', inning: 9, batter: '신규타자', code: '2B' }, 4000)]
  const [r] = scorecard(empty).plateLog
  assert.equal(r.outcome.revision, 0)
  assert.equal(r.pitches[0].ms, 4000)
  const conflict = gameData()
  conflict.analysis.plays = empty.analysis.plays
  const logs = scorecard(conflict).plateLog
  assert.equal(logs.find((x) => x.batter === '신규타자').pitches.length, 0)
})

test('a player opens the exact swing, pitch and revision even at a shared timestamp', async (t) => {
  const { get } = await loadTool(t)
  const d = revised()
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(d)])] } })
  function first() {
    get('analysisTabs').querySelector('[data-view=players]').click()
    get('teamChoice').querySelector('[data-team=home]').click()
    const row = get('playerTables').querySelector('.plateLedger details')
    row.open = true
    return row
  }
  let row = first()
  assert.match(row.textContent, /4번 한이준 #00.*스윙 1/)
  row.querySelector('.swingStep').click()
  assert.match(get('collectTime').textContent, /04\.500/)
  assert.match(get('collectEvent').textContent, /스윙/)
  assert.doesNotMatch(get('collectPlayers').textContent, /뜬공/)
  get('collectScope').value = 'swings'
  get('collectScope').onchange()
  assert.equal(get('collectCursor').max, '1')
  first().querySelector('[data-basis=review]').click()
  assert.match(get('collectTime').textContent, /11\.750/)
  assert.match(get('collectEvent').textContent, /삼진 → 한이준 뜬공 아웃/)
  const link = first().querySelector('div > span button')
  link.click()
  assert.equal(get('atBatsView').hidden, false)
  assert.match(get('paStamp').textContent, /01\.000/)
})
