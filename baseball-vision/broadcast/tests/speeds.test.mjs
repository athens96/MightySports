import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { createCanvas } from '@napi-rs/canvas'
import { parseArchive } from '../public/analysis.mjs'
import { collection, collectionStops } from '../public/collection.mjs'
import { readPitchBand, mphBox } from '../public/pitch-caption.mjs'
import { speedSummary } from '../public/pitch-speeds.mjs'
import { readGraphics } from '../public/graphics.mjs'
import { makeTemplates, readDigits } from '../public/vision.mjs'
import { deriveGame } from '../public/game.mjs'
import { RecordBook } from '../public/record.mjs'
import { reportPage } from '../public/report-page.mjs'
import { emptyVision } from '../public/observations.mjs'
import { action, feed, dataFor } from './game-fixture.mjs'
import { loadTool } from './dom-fixture.mjs'

function fixture({
  at = 5000,
  show = { mph: 90, pitchType: 'FF' },
  stop = '',
  short = false,
  changed = false
} = {}) {
  const b = new RecordBook()
  feed(b, 0, at - 1500)
  for (let ms = at - 1500; ms < at; ms += 250)
    if (stop && ms === at - 1250) b.feed(ms, { kind: stop })
    else feed(b, ms, ms + 250)
  feed(b, at, at + (short ? 500 : 2000), {
    graphics: { ...show, ...(changed ? { slot: 5, batter: '박건우' } : {}) }
  })
  feed(b, at + (short ? 500 : 2000), at + 5000)
  const v = emptyVision()
  v.stats.frames = 320
  v.events = [action(1, 1500)]
  return dataFor(b, v)
}

test('only a calibrated speed box or a labeled MPH band is read', () => {
  for (const game of ['marineros', 'lmbp']) {
    const profile = JSON.parse(
      readFileSync(new URL('../../docs/broadcast/' + game + '-profile.json', import.meta.url))
    )
    assert.deepEqual(profile.boxes.mph, mphBox)
  }
  for (const l of [20, 129, 230])
    for (const side of ['away', 'home']) {
      const image = { width: 346, height: 25, data: new Uint8Array(346 * 25 * 4).fill(l) }
      assert.equal(readPitchBand(image, side), undefined)
      assert.deepEqual(
        readGraphics(
          { boxes: { mph: mphBox } },
          () => image,
          () => 150
        ),
        {}
      )
    }
  const bank = makeTemplates(createCanvas),
    ctx = createCanvas(96, 40).getContext('2d')
  for (const word of ['145', '135', '230', '12', '000']) {
    ctx.fillStyle = '#202020'
    ctx.fillRect(0, 0, 96, 40)
    ctx.fillStyle = 'white'
    ctx.font = 'bold 26px Arial'
    ctx.fillText(word, 12, 29)
    const r = readGraphics(
      { boxes: { kmh: true } },
      () => ctx.getImageData(0, 0, 96, 40),
      (im) => readDigits(im, bank)
    )
    assert.deepEqual(r, +word < 200 && +word >= 50 ? { kmh: +word } : {})
  }
})
test('separate release, radar and confirmation times survive JSON and replay', () => {
  const d = fixture()
  const saved = parseArchive(JSON.stringify(d))
  const p = deriveGame(saved).groups[0].last
  assert.equal(p.facts.filter((f) => f.speed).length, 1)
  assert.ok(!p.facts.some((f) => /^타자 (90|FF)$/.test(f.text)))
  assert.ok(p.known < 5500)
  assert.equal(p.after.mph, undefined)
  assert.equal(p.after.pitchType, undefined)
  const [r] = saved.scorecard.speeds
  assert.equal(r.ms, 1500)
  assert.equal(r.at, 5000)
  assert.equal(r.known, 5500)
  assert.equal(r.unit, 'mph')
  assert.equal(r.value, 90)
  assert.equal(r.pitchType, 'FF')
  assert.equal(r.pitcher, '김도윤')
  assert.equal(r.pitcherNo, '17')
  assert.equal(r.side, 'away')
  const events = collection(saved),
    stops = collectionStops(events)
  assert.equal(stops.speeds.length, 1)
  const frame = events[stops.speeds[0]]
  assert.equal(frame.known, 5500)
  const item = frame.items.find((e) => e.speed)
  assert.equal(item.at, 1500)
  assert.equal(item.evidenceId, 1)
  assert.match(item.text, /145 km\/h \(90 mph\).*포심/)
  assert.equal(saved.scorecard.provisional.pa, 0)
  const other = deriveGame(fixture({ at: 2250, show: { kmh: 151 } })).speeds[0]
  assert.equal(other.pitchType, undefined)
  const [rollup] = speedSummary([r, other])
  assert.equal(rollup.average, 147.9)
  assert.equal(rollup.max, 151)
  assert.deepEqual(rollup.types, { FF: 1 })
  d.graphics.find((g) => g.field === 'mph').value = 300
  assert.throws(() => parseArchive(JSON.stringify(d)))
})
test('a speed alone cannot create a delivery or link across a break, competing release, or name change', () => {
  for (const args of [
    { short: true },
    { changed: true },
    { at: 1750 },
    { at: 9750 },
    { stop: 'advert' },
    { stop: 'manual' },
    { stop: 'gap' },
    { show: { pitchType: 'SL' } }
  ]) {
    assert.deepEqual(deriveGame(fixture(args)).speeds, [])
  }
  for (const events of [
    [],
    [action(1, 1500), action(2, 5250)],
    [action(1, 1500), action(2, 4050, 'repeat')],
    [{ ...action(1, 1500), ball: [] }],
    [{ ...action(1, 1500), hold: true }]
  ]) {
    const d = fixture()
    d.analysis.vision.events = events
    assert.deepEqual(deriveGame(d).speeds, [])
  }
  const d = fixture()
  d.graphics.push({ field: 'mph', value: 81, at: 7250, confirmed: 7750, end: 8500 })
  assert.deepEqual(deriveGame(d).speeds, [])
})

test('the player sheet opens the measured pitch at the moment speed was confirmed', async (t) => {
  const { get } = await loadTool(t)
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(fixture())])] } })
  get('analysisTabs').querySelector('[data-view=players]').click()
  get('teamChoice').querySelector('[data-team=home]').click()
  assert.equal(get('playerTables').querySelector('.speedEvidence'), null)
  get('teamChoice').querySelector('[data-team=away]').click()
  const panel = get('playerTables').querySelector('.speedEvidence')
  assert.match(panel.textContent, /김도윤 #17.*평균 144.8.*최고 145/)
  panel.querySelector('button').click()
  assert.match(get('collectTime').textContent, /05\.500/)
  assert.match(get('collectEvent').textContent, /01\.500/)
  get('collectScope').value = 'speeds'
  get('collectScope').onchange()
  assert.match(get('collectEvent').textContent, /145 km\/h/)
})
test('static HTML exposes the same speed filter and source timestamp', (t) => {
  const dom = new JSDOM('<!doctype html>')
  globalThis.document = dom.window.document
  t.after(() => {
    dom.window.close()
    delete globalThis.document
  })
  const page = reportPage(fixture())
  const report = new JSDOM(page, { runScripts: 'dangerously', url: 'file:///match.html' })
  t.after(() => report.window.close())
  const doc = report.window.document
  doc.querySelector('.speedEvidence button[data-evidence]').click()
  assert.match(doc.getElementById('time').textContent, /05\.500/)
  const scope = doc.getElementById('scope')
  scope.value = 'speeds'
  scope.onchange()
  assert.equal(scope.value, 'speeds')
  assert.match(doc.getElementById('title').textContent, /포심/)
})
