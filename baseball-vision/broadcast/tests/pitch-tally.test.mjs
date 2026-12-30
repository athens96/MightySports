import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { readPitchTally } from '../public/pitch-caption.mjs'
import { tallySummary } from '../public/pitch-tally.mjs'
import { readGraphics } from '../public/graphics.mjs'
import { readDigits, makeTemplates } from '../public/vision.mjs'
import { RecordBook } from '../public/record.mjs'
import { emptyVision } from '../public/observations.mjs'
import { playerLabels } from '../public/lineup.mjs'
import { deriveGame } from '../public/game.mjs'
import { collection, collectionStops } from '../public/collection.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { action, feed, dataFor } from './game-fixture.mjs'
import { tallyLabels, checkTally } from './check-tally.mjs'
import { league } from '../public/recorded-clips.mjs'
import { readMeasurement } from '../public/analysis.mjs'

test('the first game uses stable count observations and abstains on ambiguous glyphs', async () => {
  const d = await readMeasurement(league, false)
  const q = checkTally(d, 'lmbp')
  assert.equal(q.first.marked, 262)
  assert.ok(q.first.exact >= 257)
  assert.deepEqual(q.first.different, [])
  assert.equal(q.summary.length, 14)
  assert.ok(d.scorecard.tallies.length > 240)
})

function recording(stop = false) {
  const b = new RecordBook()
  const tally = (start, end, n) => feed(b, start, end, { graphics: { pitchTally: n } })
  tally(0, 3000, 0)
  tally(3000, 7000, 1)
  tally(7000, 9000, 3)
  if (stop) b.feed(9000, { kind: 'advert' })
  else tally(9000, 9250, 3)
  tally(9250, 12000, 4)
  tally(12000, 14000, 3)
  const v = emptyVision()
  v.stats.frames = 420
  v.events = [action(1, 1200), action(2, 5000), action(3, 8100)]
  return dataFor(b, v)
}
test('the displayed total has its own clock and never creates or removes a delivery', () => {
  const d = recording()
  const g = deriveGame(d)
  assert.deepEqual(
    g.tallies.map((r) => r.status),
    ['start', 'match', 'check', 'match', 'revised']
  )
  assert.deepEqual(g.tallies[1].pitchIds, [1])
  assert.equal(g.tallies[1].pitcherNo, '17')
  assert.equal(g.tallies[1].value, 1)
  assert.equal(g.tallies[1].known, 3500)
  const pitches = g.groups.flatMap((g) => g.pitches)
  assert.equal(pitches[0].facts.find((f) => f.tally).ms, 3500)
  assert.ok(
    pitches.every((p) => p.after.pitchTally == null && !p.facts.some((f) => /^타자 \d+$/.test(f.text)))
  )
  assert.ok(pitches[0].known < 3500)
  assert.equal(g.tallies[2].delta, 2)
  assert.equal(g.tallies[2].pitchIds.length, 1)
  assert.equal(g.groups.flatMap((t) => t.pitches).length, 3)
  assert.equal(g.auto.length, 0)
  const [summary] = tallySummary(g.tallies)
  assert.equal(summary.latest, 3)
  assert.equal(summary.agreed, 2)
  const frames = collection(d),
    stops = collectionStops(frames)
  assert.equal(stops.tallies.length, 5)
  assert.equal(stops.tallyChecks.length, 2)
  assert.equal(frames[stops.tallies[1]].known, 3500)
  assert.equal(frames[stops.tallies[1]].items.find((i) => i.tally).evidenceId, 1)
  const saved = parseArchive(JSON.stringify(d))
  assert.deepEqual(saved.scorecard.tallies, g.tallies)
  assert.deepEqual(playerLabels({ pitchTally: 0 }), ['자막 0구'])
})
test('an ad, a missing pitcher, an unconfirmed number and a rejected action cannot support a tally match', () => {
  const d = recording(true)
  const g = deriveGame(d)
  assert.equal(g.tallies[3].status, 'gap')
  assert.equal(g.tallies[3].pitchIds, undefined)
  d.analysis.vision.events[0].review = 'reject'
  assert.equal(deriveGame(d).tallies[1].status, 'check')
  const first = d.graphics.find((g) => g.field === 'pitchTally')
  first.value = 200
  assert.throws(() => parseArchive(JSON.stringify(d)), /JSON/)
  d.analysis.lineup = []
  assert.deepEqual(deriveGame(d).tallies, [])
  const b = new RecordBook()
  feed(b, 0, 1000)
  feed(b, 1000, 1500, { graphics: { pitchTally: 25 } })
  feed(b, 1500, 2500)
  assert.ok(!b.report().graphics.some((g) => g.field === 'pitchTally'))
})
test('the dedicated numeric box reads 0 and three digits without interpreting false MPH bands', () => {
  const bank = makeTemplates(createCanvas),
    ctx = createCanvas(96, 40).getContext('2d')
  for (const val of ['0', '21', '107', '250']) {
    ctx.fillStyle = '#222'
    ctx.fillRect(0, 0, 96, 40)
    ctx.fillStyle = 'white'
    ctx.font = 'bold 26px Arial'
    ctx.fillText(val, 10, 29)
    const r = readGraphics(
      { boxes: { pitchTally: true } },
      () => ctx.getImageData(0, 0, 96, 40),
      (im) => readDigits(im, bank)
    )
    assert.deepEqual(r, +val > 199 ? {} : { pitchTally: +val })
  }
  for (const n of [0, 88, 145, 255]) {
    const image = { width: 346, height: 25, data: new Uint8Array(346 * 25 * 4).fill(n) }
    for (const side of ['away', 'home', null]) assert.equal(readPitchTally(image, side), undefined)
  }
  assert.equal(tallyLabels('lmbp').filter((m) => m.value != null).length, 262)
  const before = tallyLabels('marineros'),
    after = tallyLabels('marineros', true)
  assert.deepEqual(
    before.filter((m, i) => m.value !== after[i].value).map((m) => m.index),
    [239]
  )
})
