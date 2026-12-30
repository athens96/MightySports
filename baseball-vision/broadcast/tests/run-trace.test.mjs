import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { setTimeout as delay } from 'node:timers/promises'
import { league } from '../public/recorded-clips.mjs'
import { deriveGame, scorecard } from '../public/game.mjs'
import { stamp, readMeasurement } from '../public/analysis.mjs'
import { collection, collectionMotions, collectionStops, collectionMenu } from '../public/collection.mjs'
import { reportPage } from '../public/report-page.mjs'
import { broadcastBook } from './build-league.mjs'
import { checkPitchers } from './check-jersey.mjs'
import { loadTool } from './dom-fixture.mjs'

test('run candidates agree with the independent scoring order without reading the box or scorer annotations', async () => {
  const d = await readMeasurement(league, false)
  const game = deriveGame(d),
    sc = scorecard(d, game)
  const check = checkPitchers(game, sc.quality.comparison)
  assert.equal(check.visible, 274)
  assert.equal(check.twoDigits, 258)
  assert.deepEqual(check.nameMismatch, [])
  assert.ok(check.nameMatched >= 270)
  assert.deepEqual(check.jerseyMismatch, [])
  const baseline = sc.runPaths
  delete d.analysis.comparison
  delete d.analysis.pitchChecks
  delete d.scorecard
  const independent = scorecard(d)
  assert.deepEqual(independent.runPaths, baseline)
  assert.equal(independent.confirmed.pa, 0)
  assert.equal(independent.confirmed.scoring.rows.length, 0)
  const scores = broadcastBook().events.filter((e) => e.scorers.length)
  assert.deepEqual(
    baseline.map((s) => [s.inning, s.batter, s.score, s.scored.map((r) => r?.batter)]),
    scores.map((s) => [s.inning, s.batter, s.after.score, s.scorers])
  )
  assert.deepEqual(
    baseline.map((s) => s.scored[0].bases.map((b) => b.to)),
    [[2, 4], [1, 3, 4], [1, 2, 3, 4], [4], [2, 3, 4], [4], [2, 3, 4]]
  )
  assert.equal(baseline.at(-1).code, 'ADV')
  assert.equal(baseline.at(-1).mid, true)
  assert.equal(baseline.filter((x) => x.mid).length, 1)
  assert.ok(
    baseline.every((x) => x.known >= x.at && x.at >= x.ms && x.scored.every((p) => p.known <= x.known))
  )
  const revised = await readMeasurement(league, true)
  assert.deepEqual(
    deriveGame(revised).runPaths.map((r) => r.scored),
    baseline.map((r) => r.scored)
  )
})

test('two earlier scoring plays can share a caption without collapsing their pitch IDs, even in a player filter', async () => {
  const d = await readMeasurement(league, false)
  const g = deriveGame(d)
  const frames = collection(d),
    m = collectionMotions(d, frames)
  const steps = collectionStops(frames).scoring
  assert.equal(steps.length, 6)
  const [one, two] = g.runPaths
  assert.equal(one.known, two.known)
  const f = frames[steps.find((k) => frames[k].known === one.known)]
  const choices = m.choices(f)
  const count = f.items.find((i) => i.tally)
  assert.equal(count.tally.pitcher, 'Ezequiel Zabaleta')
  const reading = d.analysis.vision.events.find((e) => e.id === count.evidenceId)
  assert.equal(reading.kind, 'pitch')
  assert.deepEqual(
    choices.map((c) => c.id),
    [one.pitchId, two.pitchId, reading.id, two.scored[0].pitchId]
  )
  assert.deepEqual(
    choices.map((c) => c.ms),
    [one.ms, two.ms, reading.ms, two.scored[0].origin]
  )
  for (const c of choices) {
    assert.equal(m.source(f, c.id), c.source)
    assert.ok(c.source.known < f.known)
    assert.ok(m.at(c.source).some((e) => e.id === c.id))
    assert.ok(m.at(c.source).every((e) => e.confirmed <= c.source.known))
  }
  const menu = collectionMenu(d, frames)
  const who = Object.keys(menu.labels).find((k) => k.includes('Maitán') && k.includes('batter'))
  assert.ok(menu.stops[who].includes(frames.indexOf(f)))
  assert.ok(frames.every((a) => a.items.filter((i) => i.runPath).every((i) => i.runPath.known === a.known)))
  const future = { known: one.ms - 1, items: [{ evidenceId: one.pitchId }] }
  assert.deepEqual(m.choices(future), [])
  assert.equal(m.source(future), future)
})

test('no candidate is carried through an ad, an edited score, a rejected play or an unrelated count', async () => {
  const d = await readMeasurement(league, false)
  const baseline = deriveGame(d).runPaths
  const before = baseline[1],
    p = before.scored[0]
  const event = d.analysis.vision.events.find((e) => e.id === p.pitchId)
  event.review = 'reject'
  const row = deriveGame(d).runPaths.find((s) => s.at === before.at)
  assert.notEqual(row?.scored?.[0]?.batter, p.batter)
  delete event.review
  const step = d.spans.find((s) => s.start > before.ms && s.end < before.at)
  assert.ok(step)
  const current = step.kind
  step.kind = 'advert'
  assert.equal(
    deriveGame(d).runPaths.find((s) => s.at === before.at),
    undefined
  )
  step.kind = current
  d.events.at(-1).type = 'corrected'
  assert.equal(deriveGame(d).runPaths.length, 0)
})

test('the app opens the selected scoring or reaching delivery without moving the collection clock', async (t) => {
  const { get, click } = await loadTool(t, { query: '?input=game&mode=auto' })
  for (let i = 0; i < 400 && !get('reportSheets').querySelector('.runPaths button'); i++) await delay(20)
  const rows = () => get('reportSheets').querySelectorAll('.runPaths tbody tr')
  assert.equal(rows().length, 7, get('tip').textContent)
  const lookup = (i, col) => {
    get('analysisTabs').querySelector('[data-view=report]').click()
    rows()[i].cells[col].querySelector('button').click()
  }
  lookup(0, 7)
  const original = get('collectTime').textContent
  assert.match(get('collectParkTime').textContent, /근거 투구/)
  const select = get('collectSource')
  assert.equal(select.options.length, 4)
  assert.match(select.options[2].textContent, /투구 수 대조.*Zabaleta/)
  assert.match(select.selectedOptions[0].textContent, /2회말.*Miguel/)
  lookup(1, 7)
  assert.equal(get('collectTime').textContent, original)
  assert.match(select.selectedOptions[0].textContent, /4회말.*Miguel/)
  const scoring = get('collectParkTime').textContent
  lookup(1, 2)
  assert.equal(get('collectTime').textContent, original)
  assert.match(select.selectedOptions[0].textContent, /Maitán 출루/)
  assert.notEqual(get('collectParkTime').textContent, scoring)
  select.selectedIndex = 1
  select.onchange()
  assert.equal(get('collectParkTime').textContent, scoring)
  await click('collect3D')
  assert.match(get('simRows').textContent, /05:52|1:05:52/)
  await click('simulationClose')
  lookup(6, 6)
  assert.match(get('collectEvent').textContent, /1–5.*2–5|2–5/)
  get('analysisTabs').querySelector('[data-view=report]').click()
  const check = get('reportSheets').querySelector('.videoBox button[data-source=check]')
  assert.ok(check)
  check.click()
  assert.match(get('collectEvent').textContent, /안타 후보/)
  assert.match(select.selectedOptions[0].textContent, /Rincones/)
  get('collectScope').value = 'hits'
  get('collectScope').onchange()
  assert.match(get('collectSource').selectedOptions[0].textContent, /Rincones|Vicuña/)
  get('analysisTabs').querySelector('[data-view=players]').click()
  get('teamChoice').querySelector('[data-team=home]').click()
  const panel = get('playerTables').querySelector('.videoBox')
  assert.match(panel.textContent, /Kevin Maitán #55/)
  panel.querySelector('button[data-source=run]').click()
  assert.match(get('collectEvent').textContent, /득점 후보|득점/)
})
test('a portable HTML report stores one projected clip per source and resolves each shared-time link', async (t) => {
  const d = await readMeasurement(league, false)
  const dom = new JSDOM('<!doctype html>')
  globalThis.document = dom.window.document
  t.after(() => {
    dom.window.close()
    delete globalThis.document
  })
  const page = reportPage(d)
  const report = new JSDOM(page, { runScripts: 'dangerously', url: 'file:///match.html' })
  t.after(() => report.window.close())
  const doc = report.window.document
  const rows = doc.querySelectorAll('.runPaths tbody tr'),
    paths = deriveGame(d).runPaths
  const source = doc.getElementById('clipSource')
  const get = (id) => doc.getElementById(id).textContent
  assert.equal(rows.length, 7)
  for (const [i, r] of rows.entries()) {
    const b = r.cells[7].querySelector('button')
    b.click()
    assert.equal(get('time'), stamp(paths[i].known))
    if (!source.hidden) assert.equal(source.value, String(paths[i].pitchId))
    assert.match(get('clipTime'), /근거 투구/)
    if (i === 0) {
      assert.equal(source.options.length, 4)
      assert.match(source.options[2].textContent, /투구 수 대조.*Zabaleta/)
      const clock = get('clipTime')
      source.selectedIndex = 3
      source.onchange()
      assert.match(source.selectedOptions[0].textContent, /Maitán 출루/)
      assert.notEqual(get('clipTime'), clock)
    }
  }
  rows[1].cells[2].querySelector('button').click()
  assert.equal(source.value, String(paths[1].scored[0].pitchId))
  assert.equal(get('time'), stamp(paths[0].known))
  const drives = doc.querySelectorAll('.videoBox button[data-source=drive]')
  assert.equal(drives.length, 5)
  for (const b of drives) {
    b.click()
    assert.equal(get('time'), b.dataset.evidence)
    if (!source.hidden) assert.equal(source.value, b.dataset.pitch)
    assert.match(get('title'), /타점 후보/)
  }
  const checks = doc.querySelectorAll('.videoBox button[data-source=check]')
  assert.equal(checks.length, 6)
  for (const b of checks) {
    b.click()
    assert.equal(get('time'), b.dataset.evidence)
    if (!source.hidden) assert.equal(source.value, b.dataset.pitch)
    assert.match(get('clipTime'), /근거 투구/)
  }
  const menu = doc.getElementById('scope')
  menu.value = 'hits'
  menu.onchange()
  assert.match(source.selectedOptions[0].textContent, /Rincones|Vicuña/)
})
