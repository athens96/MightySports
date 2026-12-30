import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { parseArchive } from '../public/analysis.mjs'
import { deriveGame, scorecard } from '../public/game.mjs'
import { fieldText, fromPitch } from '../public/field-plays.mjs'
import { collection, collectionStops } from '../public/collection.mjs'
import { loadTool } from './dom-fixture.mjs'

const load = (name) =>
  parseArchive(readFileSync(new URL('../../docs/broadcast/' + name + '.json', import.meta.url), 'utf8'))

test('measured runner and ball approach home and first without inferring a plate result, occupied base or score', () => {
  for (const [name, from, to] of [
    ['mbc-running', 3, 0],
    ['mbc-first', 0, 1]
  ]) {
    const d = load(name)
    const { field, groups, combined } = deriveGame(d)
    assert.equal(field.length, 1)
    assert.equal(groups.length + combined.length, 0)
    assert.deepEqual(field[0].changes, [])
    assert.deepEqual(
      field[0].routes.map((p) => [p.from, p.to]),
      [[from, to]]
    )
    assert.deepEqual(
      field[0].arrivals.map((p) => p.to),
      [to]
    )
    assert.equal(d.scorecard.final.status, 'unknown')
    const snapshots = collection(d)
    const calculated = snapshots.find((f) => f.items.some((i) => i.kind === '이동 추정'))
    assert.deepEqual(collectionStops(snapshots).movement, [snapshots.indexOf(calculated)])
    assert.equal(calculated.known, field[0].known)
    assert.equal(calculated.counts.auto, 0)
  }
})
test('no direction is assigned through an ad, without a diamond, with jitter or after a broken fit', () => {
  const copy = load('mbc-running')
  for (const event of copy.analysis.vision.events)
    for (const p of [...event.ball, ...event.player]) delete p.diamond
  const [plain] = deriveGame(copy).field
  assert.deepEqual(plain.routes, [])
  assert.deepEqual(plain.arrivals, [])
  assert.doesNotMatch(fieldText(plain), /방향/)
  const ad = load('mbc-running')
  ad.spans.push({ start: 30500, end: 30600, kind: 'advert' })
  assert.equal(deriveGame(ad).field.length, 0)
  const broken = load('mbc-running')
  broken.analysis.vision.events[0].player.forEach((p, i) => {
    if (i % 4 === 3) delete p.diamond
  })
  assert.equal(deriveGame(broken).field[0].routes.length, 0)
  const noisy = load('mbc-running')
  const player = noisy.analysis.vision.events[0].player
  player.forEach((p, i) => {
    p.x += i % 2 ? 280 : -280
  })
  assert.equal(deriveGame(noisy).field[0].routes.length, 0)
})
test('field rows use separately confirmed base and score changes, never borrowing the next shot', () => {
  const d = load('practice')
  const game = deriveGame(d)
  assert.equal(game.groups.length, 1)
  assert.equal(game.auto[0].code, 'HR')
  assert.equal(game.groups[0].last.known, 8500)
  assert.equal(game.field[0].ms, 4800)
  assert.match(fieldText(game.field[0]), /타자의 주루 추정/)
  assert.deepEqual(game.field[0].changes, [])
  assert.equal(game.field[1].ms, 6467)
  assert.deepEqual(
    game.field[1].changes.map((c) => c.text),
    ['2루 주자 → 주자 없음', '점수 2–2 → 2–4']
  )
  assert.deepEqual(game.field[2].changes, [])
  assert.equal(game.auto[0].rbi, null)
  d.analysis.vision.events.find((e) => e.kind === 'swing').review = 'reject'
  const revised = scorecard(d)
  assert.equal(revised.field[0].batterRun, undefined)
  assert.equal(revised.movements.home[0].departures, 0)
  assert.equal(revised.field[0].people, 3)
})
test('a saved first-base throw plays the same-shot measured tracks without a pitch', async (t) => {
  const { get, click } = await loadTool(t)
  await click('analysisToggle')
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(load('mbc-first'))])] } })
  get('analysisTabs').querySelector('[data-view=atBats]').click()
  assert.equal(get('paDetail').hidden, true)
  assert.equal(get('fieldReview').hidden, false)
  assert.match(get('fieldList').textContent, /1루 방향 공/)
  assert.doesNotMatch(get('fieldList').textContent, /투구부터/)
  get('fieldList').querySelector('button').click()
  assert.equal(get('simulation').hidden, false)
  assert.equal(get('simRows').children.length, 6)
  assert.equal(get('seekPlay').hidden, true)
  await click('simulationClose')
})
test('start from a pitch only through the selected field cut, with no later play, rejection or interruption', async (t) => {
  const d = load('practice')
  const game = deriveGame(d)
  const pitch = game.groups[0].pitches[0]
  const scene = game.field[0]
  const ids = [pitch.id, pitch.actions.find((a) => a.kind === 'swing').id, ...scene.actions]
  assert.deepEqual(fromPitch(scene, pitch), ids)
  assert.deepEqual(fromPitch(scene, { ...pitch, actions: pitch.actions.slice(0, 2) }), [])
  const cut = structuredClone(d)
  cut.spans.push({ start: 4720, end: 4780, kind: 'advert' })
  cut.spans.sort((a, b) => a.start - b.start)
  assert.equal(deriveGame(cut).field.length, 0)
  const { get, click } = await loadTool(t)
  await click('analysisToggle')
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(d)])] } })
  const tab = (where) =>
    get('analysisTabs')
      .querySelector('[data-view=' + where + ']')
      .click()
  tab('atBats')
  const first = get('fieldList').querySelector('tbody tr td:nth-child(2) button')
  assert.equal(first.textContent, '투구부터')
  first.click()
  assert.equal(get('simulation').hidden, false)
  assert.equal(get('simRows').children.length, ids.length)
  assert.equal(Number(get('simTime').max), scene.end)
  await click('simulationClose')
  tab('report')
  const btn = [...get('reportView').querySelectorAll('button.jump')].find((b) =>
    b.textContent.endsWith('06.100')
  )
  assert.ok(btn)
  btn.click()
  assert.equal(get('captureView').hidden, false)
  assert.match(get('collectTime').textContent, /06\.100/)
  assert.doesNotMatch(get('collectPlayers').textContent, /홈런/)
})
