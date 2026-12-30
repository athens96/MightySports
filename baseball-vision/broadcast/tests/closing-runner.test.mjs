import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { loadTool } from './dom-fixture.mjs'
import { RecordBook } from '../public/record.mjs'
import { deriveGame, scorecard, finalState } from '../public/game.mjs'
import { collection, collectionMotions } from '../public/collection.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { action, dataFor, estimateData, feed } from './game-fixture.mjs'

function closingGame() {
  const b = new RecordBook()
  feed(b, 0, 5000, { counts: [1, 1, 0], graphics: { bases: 0, pitchTally: 33 } })
  feed(b, 5000, 6750, { counts: [1, 1, 0], graphics: { bases: 4, pitchTally: 34 } })
  const last = { counts: [0, 0, 0], graphics: { batter: '박건우', slot: 5, bases: 4, pitchTally: 34 } }
  feed(b, 6750, 9500, last)
  function show(start, until, value = { kind: 'absent' }) {
    for (let ms = start; ms < until; ms += 250) b.feed(ms, value)
  }
  show(9500, 15250)
  feed(b, 15250, 19750, { ...last, graphics: { ...last.graphics, pitchTally: 35 } })
  const end = {
    kind: 'score',
    endCard: true,
    away: 2,
    home: 3,
    graphics: { final: true, linescore: '1/0/1/0/0/0/0/0/0/2/10/1,0/0/0/1/0/0/1/0/1/3/8/2' }
  }
  show(19750, 24000)
  show(24000, 27500, end)
  show(27500, 33250)
  show(33250, 37000, end)
  show(37000, 38000)
  const v = estimateData({ field: true, from: 0, to: 4, outs: 0 }).analysis.vision
  v.stats.frames = 1140
  const player = Array.from({ length: 6 }, (_, i) => {
    const x = 472 + 12 * i
    return {
      ms: 10400 + i * 100,
      x,
      y: 231,
      joints: [x - 20, 181, x + 20, 181, ...Array(8).fill(-1), x - 14, 245, x + 14, 245, ...Array(8).fill(-1)]
    }
  })
  const fieldNumber = {
    no: '00',
    points: player.map(({ x, ms }) => ({ ms, x, y: 206, weight: 1840, next: 511 }))
  }
  const ball = Array.from({ length: 7 }, (_, i) => ({ ms: 15300 + 100 * i, x: 408 + 16 * i, y: 196 + 4 * i }))
  v.events.push(
    action(2, 2360, 'swing', 1),
    { ...action(3, 3010, 'inplay', 1), view: 'field' },
    {
      ...action(4, 10400, 'run'),
      view: 'running',
      shotStart: 10100,
      player,
      fieldNumber,
      endMs: 10900,
      confirmed: 10900
    },
    {
      ...action(5, 15300, 'flight'),
      view: 'field',
      signals: ['openField'],
      shotStart: 15200,
      ball,
      endMs: 15900,
      confirmed: 15900
    },
    {
      ...action(6, 16200, 'run'),
      view: 'running',
      shotStart: 15200,
      player: player.map((p) => ({ ...p, ms: p.ms + 5800 })),
      endMs: 16700,
      confirmed: 16700
    }
  )
  return dataFor(b, v)
}

test('the last two cards can corroborate a runner at third, never a missing pitch, hit, RBI or individual run', () => {
  const d = parseArchive(JSON.stringify(closingGame()))
  const first = scorecard(d)
  const [row] = first.runPaths
  assert.equal(row.source, 'walkOff')
  assert.equal(row.code, null)
  assert.equal(row.pitchId, undefined)
  assert.equal(row.batter, '박건우')
  assert.deepEqual(
    row.scored.map((p) => [p.batter, p.no, p.pitchId, p.bases.map((b) => b.to)]),
    [['한이준', '00', 1, [3, 4]]]
  )
  assert.equal(row.jersey.actionId, 4)
  assert.equal(row.known, 34750)
  assert.equal(d.events.at(-1).home, 2)
  const frames = collection(d),
    m = collectionMotions(d, frames)
  const last = frames.find((f) => f.items.some((i) => i.walkOff))
  assert.deepEqual(last.board.score, [2, 3])
  assert.equal(last.counts.pitches, 1)
  assert.equal(frames.filter((f) => f.known <= last.known && f.items.some((i) => i.runPath)).length, 1)
  assert.ok(last.items.some((i) => i.runPath?.source === 'walkOff'))
  const review = first.turnReviews.find((r) => r.type === 'walkOff')
  assert.deepEqual([review.batter, review.known, review.actionId], ['박건우', 34750, 5])
  assert.deepEqual(last.items.find((i) => i.turnReview).turnReview, review)
  assert.deepEqual(
    m.choices(last).map((o) => o.id),
    [5, 6, 4, 1]
  )
  for (const id of [1, 4, 5, 6]) assert.ok(m.at(m.source(last, id)).some((e) => e.id === id))
  assert.equal(first.confirmed.pa, 0)
  assert.deepEqual(
    first.videoBox.home.batters.find((p) => p.no === '00')?.scoring?.map((s) => s.inning),
    [9]
  )
  delete d.analysis.vision.events[3].fieldNumber
  const other = scorecard(d)
  for (const k of ['final', 'runs', 'confirmed', 'provisional']) assert.deepEqual(first[k], other[k])
  assert.equal(other.runPaths, undefined)
})
test('a different jersey, ambiguity, conflicting workload or missing video breaks the link while retaining the team score', () => {
  for (const edit of [
    (d, r) => (r.fieldNumber.no = '99'),
    (d, r) => (r.review = 'reject'),
    (d, r) => (r.uniform = { role: 'defense' }),
    (d) => d.analysis.lineup.push({ side: 'away', name: '동명이인', no: '00', slot: 4 }),
    (d) => (d.graphics.findLast((g) => g.field === 'pitchTally').value = 36),
    (d) => {
      const i = d.spans.findIndex((s) => s.start === 9500)
      const old = d.spans[i]
      d.spans.splice(i, 1, { ...old, kind: 'channelBreak', end: 12000 }, { ...old, start: 12000 })
    },
    (d) => (d.analysis.vision.losses = [{ start: 10000, ms: 10500, dropped: 9 }]),
    (d) => (d.analysis.vision.events[0].review = 'reject'),
    (d) => d.analysis.vision.events.splice(4, 0, action(9, 11400)),
    (d) => (d.graphics.find((g) => g.field === 'bases' && g.value === 0).value = 2)
  ]) {
    const d = closingGame()
    edit(d, d.analysis.vision.events[3])
    assert.deepEqual(finalState(d).score, [2, 3], edit.toString())
    assert.equal(deriveGame(d).runPaths.length, 0, edit.toString())
  }
})
test('a closing report links the moving jersey sample and the four actual scenes in both viewers', async (t) => {
  const { get, click, downloaded } = await loadTool(t)
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(closingGame())])] } })
  const report = () => get('analysisTabs').querySelector('[data-view=report]').click()
  report()
  const button = get('reportSheets').querySelector('.videoBox button[data-source=unknown]')
  assert.match(button.textContent, /끝내기 장면/)
  button.click()
  assert.equal(get('collectSource').value, '5')
  assert.match(get('collectEvent').textContent, /종료 추정/)
  report()
  const panel = get('reportSheets').querySelector('.runPaths')
  assert.match(panel.textContent, /홈 통과 미확인/)
  const link = [...panel.querySelectorAll('button')].find((b) => b.textContent.startsWith('등번호'))
  link.click()
  assert.equal(get('collectFieldJersey').hidden, false)
  await click('collectFieldJersey')
  assert.match(get('simReading').textContent, /#00/)
  await click('simulationClose')
  report()
  await click('saveReport')
  const page = new JSDOM(await downloaded(), { runScripts: 'dangerously' })
  t.after(() => page.window.close())
  const doc = page.window.document
  doc.querySelector('.videoBox button[data-source=unknown]').click()
  assert.equal(doc.getElementById('clipSource').value, '5')
  doc.querySelector('.closingEvidence button').click()
  const choices = doc.getElementById('clipSource')
  assert.equal(choices.options.length, 4)
  assert.match(choices.options[2].textContent, /#00/)
  choices.value = '4'
  choices.onchange()
  assert.match(doc.getElementById('markers').textContent, /#00/)
})
