import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { InputProbe } from '../public/vision.mjs'
import { PanelBreak, plateLayout, samePark } from '../public/intermission.mjs'
import { RecordBook } from '../public/record.mjs'
import { indexReport } from '../public/time-index.mjs'
import { considered, contextualPitch, visibleEvents } from '../public/observations.mjs'
import { PlayDetector } from '../engine/plays.mjs'
import { loadTool } from './dom-fixture.mjs'
import { demo, practice } from '../public/demo.mjs'
import { saveLayout } from '../public/screen-layout.mjs'

function scene(background = '#483941', ground = true) {
  const p = createCanvas(384, 216).getContext('2d')
  p.fillStyle = background
  p.fillRect(0, 0, 384, 216)
  if (ground)
    for (const [row, y] of [105, 124, 146, 160].entries()) {
      p.fillStyle = row % 2 ? '#48923f' : '#b6855d'
      p.fillRect(0, y, 384, 216 - y)
    }
  return p
}
const score = { kind: 'score', away: 3, home: 2, inning: 2, counts: [1, 2, 2] }
const card = { kind: 'absent', rhe: '3/4/0,2/2/1' }
const off = { kind: 'absent' }
const game = scene(),
  news = scene('#e2dfdf', false)
const panel = scene('#24252a', false)
panel.fillStyle = '#ddd'
panel.fillRect(192, 0, 192, 216)
function clock() {
  const probe = new InputProbe(createCanvas)
  const book = new RecordBook()
  function feed(first, reading, image = game, count = 1, checkPanel = true, breaks = true) {
    for (let i = 0; i < count; i++) {
      const ms = first + 250 * i
      book.feed(ms, probe.classify(image, reading, ms, checkPanel, breaks))
    }
    return book.status
  }
  return { feed, book, probe }
}
test('only a persistent central seam with no game captions pauses motion', () => {
  const { feed, book } = clock()
  assert.equal(feed(0, { kind: 'visual' }, panel, 2), 'visual')
  assert.equal(feed(500, { kind: 'visual' }, panel), 'panel')
  assert.equal(feed(1000, off, news), 'panel')
  assert.equal(feed(1500, off, news), 'absent')
  assert.equal(feed(1750, off, panel, 3), 'panel')
  assert.equal(feed(2500, score, panel), 'pending')
  assert.equal(feed(2750, score, panel, 2), 'active')
  assert.equal(feed(3250, off, panel, 4, false), 'absent')
  assert.deepEqual(
    book.events.map((e) => e.confirmed),
    [3000]
  )
  const side = scene('#24252a', false)
  side.fillStyle = '#ddd'
  side.fillRect(0, 0, 84, 216)
  assert.equal(feed(4250, off, side, 7), 'absent')
})
test('a wipe, a timestamp discontinuity or an isolated divider cannot sustain a break', () => {
  const track = new PanelBreak()
  for (const [ms, x] of [
    [0, 0.35],
    [250, 0.48],
    [500, 0.55],
    [750, 0.55],
    [2000, 0.55],
    [2250, 0.55]
  ])
    assert.equal(track.step(x, ms), false)
  assert.equal(track.step(0.55, 2500), true)
  assert.equal(track.step(0.35, 2750), true)
  assert.equal(track.step(0.35, 2000), false)
})
test('a real score and matching repeated totals hold through a studio and a different ballpark', () => {
  const { feed, probe, book } = clock()
  assert.equal(feed(0, score, game, 4), 'active')
  assert.equal(feed(1000, card, news, 4), 'absent')
  assert.equal(feed(2000, off, news, 4), 'intermission')
  assert.equal(feed(3000, { kind: 'frozen' }, news), 'frozen')
  assert.equal(feed(3250, off, scene('#04dafa'), 5), 'intermission')
  assert.equal(feed(4500, off, game), 'absent')
  assert.equal(probe.inning.active, false)
  assert.equal(feed(4750, score, game, 3), 'active')
  assert.deepEqual(
    book.events.map((e) => [e.away, e.home]),
    [[3, 2]]
  )
  assert.equal(book.graphics.items.find((g) => g.field === 'rhe').value, card.rhe)
  assert.equal(book.activeMs, 250)
  assert.equal(indexReport(book.report()).blocked({ startMs: 2450, endMs: 2750 }), true)
  assert.equal(indexReport(book.report()).blocked({ startMs: 4500, endMs: 4720 }), false)
})
test('a studio cannot restore a break and a game caption can, even with no prior field image', () => {
  const { feed } = clock()
  feed(0, score, news, 3)
  feed(750, card, news, 3)
  assert.equal(feed(1500, off, news, 2), 'intermission')
  assert.equal(feed(2000, off, game), 'intermission')
  assert.equal(feed(2250, score, news), 'pending')
  assert.equal(feed(2500, score, news, 2), 'active')
  const signature = (p) => plateLayout(p.getImageData(0, 0, 384, 216))
  assert.ok(samePark(signature(game), signature(scene('#493738'))))
  assert.ok(!samePark(signature(game), signature(scene('#00d5ee'))))
  assert.ok(!signature(news))
})
test('short, mismatching, rewound and disabled totals never suppress gameplay', () => {
  for (const [start, rhe, count] of [
    [400, card.rhe, 3],
    [750, card.rhe, 2],
    [750, '0/2/0,0/0/0', 5],
    [750, '?', 4]
  ]) {
    const { feed } = clock()
    feed(0, score, game, 3)
    feed(start, { ...card, rhe }, news, count)
    assert.equal(feed(2100, off, news), 'absent')
  }
  const { feed, probe } = clock()
  feed(0, score, game, 3)
  feed(750, card, news, 3)
  assert.equal(feed(1500, off, news), 'intermission')
  assert.equal(feed(1750, off, news, 1, true, false), 'absent')
  assert.equal(probe.inning.layouts.length, 0)
  assert.equal(feed(2000, off, news), 'absent')
})
test('a motion-only candidate in a held interval is excluded on merge and the replay cannot show a stale trail', () => {
  const pitch = { kind: 'pitch', signals: ['arms'], ms: 750, endMs: 800 }
  for (const kind of ['panel', 'intermission', 'channelBreak']) {
    const spans = [
      { kind, start: 500, end: 1000 },
      { kind: 'absent', start: 1000, end: 2500 }
    ]
    const held = contextualPitch(pitch, spans)
    assert.equal(considered(held), false)
    assert.equal(considered(contextualPitch(held, [])), true)
    assert.deepEqual(visibleEvents([pitch], spans, 950), [])
    assert.deepEqual(visibleEvents([pitch], spans, 1200), [])
  }
})
test('an out-of-band stop clears tracking without counting a non-existent frame', async () => {
  const detector = new PlayDetector({ detect: async () => [] })
  await detector.scan(0, null, 'panel')
  detector.block(1, 'intermission', false)
  const next = await detector.scan(33, null, 'intermission')
  assert.equal(next.stats.frames, 2)
  assert.equal(next.stats.blocked, 2)
})
test('file and screen profiles keep disabled pause options, preview and validation are non-destructive', async (t) => {
  const { get, click, downloaded } = await loadTool(t)
  await click('videoOptions')
  const open = (obj) => get('profileFile').onchange({ target: { files: [new Blob([JSON.stringify(obj)])] } })
  const layout = {
    ...saveLayout(demo, null, practice.teams, []),
    skipPanels: false,
    skipBreaks: false,
    skipChannel: false
  }
  await open(layout)
  await click('cancel')
  assert.ok(get('skipPanels').checked && get('skipBreaks').checked && get('skipChannel').checked)
  await open(layout)
  await click('apply')
  assert.ok(!get('skipPanels').checked && !get('skipBreaks').checked && !get('skipChannel').checked)
  await click('saveProfile')
  const p = JSON.parse(await downloaded())
  assert.deepEqual([p.skipPanels, p.skipBreaks, p.skipChannel], [false, false, false])
  await open({ ...p, skipChannel: 1 })
  assert.match(get('error').textContent, /자동 보류/)
  assert.equal(get('skipChannel').checked, false)
  await open({ ...p, skipPanels: 'true' })
  assert.match(get('error').textContent, /자동 보류/)
  assert.equal(get('skipPanels').checked, false)
  await open({ ...p, skipPanels: true })
  assert.ok(get('skipPanels').checked && !get('skipBreaks').checked)
})
