import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { InputProbe } from '../public/vision.mjs'
import { markAreas } from '../public/broadcast-mark.mjs'
import { RecordBook } from '../public/record.mjs'
import { indexReport } from '../public/time-index.mjs'
import { placeBoxes } from '../public/screen-layout.mjs'
import { practice, demo } from '../public/demo.mjs'
import { loadTool } from './dom-fixture.mjs'

const score = { kind: 'score', away: 1, home: 0, inning: 8 }
const absent = { kind: 'absent' }
const lower = { anchor: [0.08, 0.87, 0.08, 0.09] }
const inset = [0.1, 0.1, 0.8, 0.8]

function setup(boxes = demo, area = null) {
  const ctx = createCanvas(area ? 480 : 384, area ? 270 : 216).getContext('2d')
  const probe = new InputProbe(createCanvas),
    book = new RecordBook()
  const positions = area ? placeBoxes(boxes, area) : boxes
  const mark = (x) => {
    ctx.fillStyle = 'black'
    ctx.fillRect(x, 10, 44, 16)
    ctx.fillStyle = 'white'
    for (let j = 0; j < 4; j++) {
      ctx.fillRect(x + j * 10 + 3, 12, 3, 11)
      ctx.fillRect(x + j * 10 + 3, 13 + 2 * j, 8, 3)
    }
  }
  function feed(ms, reading, logos = '', options = {}) {
    const shade = options.shade ?? [32, 220, 98, 175, 70, 142][Math.floor(ms / 1000) % 6]
    ctx.fillStyle = 'rgb(' + shade + ',' + shade + ',' + shade + ')'
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
    ctx.save()
    if (area) ctx.translate(48, 27)
    if (logos.includes('l')) mark(25)
    if (logos.includes('r')) mark(315)
    if (logos === 'wall') {
      ctx.fillStyle = 'black'
      ctx.fillRect(285, 2, 56, 37)
    }
    ctx.restore()
    const r = probe.classify(ctx, reading, ms, false, false, options.disable ? null : positions, area)
    book.feed(ms, r)
    return r.kind
  }
  function learn(logos = 'r', options = {}) {
    for (let t = 0; t < 16000; t += 250) assert.equal(feed(t, score, logos, options), 'score')
  }
  function sequence(t, logos = '', options = {}) {
    for (let j = 0; j < 3; j++) feed(t + j * 250, absent, logos, options)
    return book.status
  }
  return { probe, book, learn, feed, sequence }
}

test('a mark independent of the score survives score loss, then a sustained double loss stops motion and clears on either return', () => {
  const { book, feed, learn, sequence } = setup()
  learn()
  assert.equal(sequence(16000, 'r'), 'absent')
  assert.equal(feed(16750, absent), 'absent')
  assert.equal(feed(17000, absent), 'absent')
  assert.equal(feed(17250, absent, 'r'), 'absent')
  assert.equal(sequence(17500), 'channelBreak')
  assert.equal(feed(18250, absent, 'r'), 'absent')
  assert.equal(sequence(18500), 'channelBreak')
  assert.equal(feed(19250, score), 'score')
  assert.equal(book.status, 'pending')
  feed(19500, score, 'r')
  feed(19750, score, 'r')
  assert.equal(book.status, 'active')
  assert.equal(book.events.length, 1)
  assert.equal(book.activeMs, 15250)
  const idx = indexReport(book.report())
  assert.ok(idx.blocked({ startMs: 17700, endMs: 18100 }))
  assert.ok(!idx.blocked({ startMs: 16300, endMs: 17400 }))
})
test('left and right marks inside the selected video must disappear together and be separate from any scoreboard', () => {
  assert.equal(markAreas(demo).length, 1)
  assert.equal(markAreas(practice.boxes)[0][0], 0)
  assert.equal(markAreas({ ...demo, foo: practice.boxes.anchor }).length, 0)
  const both = setup(lower)
  both.learn('lr')
  assert.equal(both.sequence(16000, 'l'), 'absent')
  assert.equal(both.sequence(16750, 'r'), 'absent')
  assert.equal(both.sequence(17500), 'channelBreak')
  const screen = setup(demo, inset)
  screen.learn('lr')
  assert.equal(screen.sequence(16000, 'r'), 'absent')
  assert.equal(screen.sequence(16750, 'l'), 'channelBreak')
  assert.equal(screen.sequence(17500, 'r'), 'absent')
})
test('a stationary shot, broad edge, missing logo or the scoreboard itself cannot arm automatic ad detection', () => {
  for (const [logos, options] of [
    ['r', { shade: 145 }],
    ['wall', {}],
    ['', {}],
    ['l', {}]
  ]) {
    const { learn, sequence } = setup()
    learn(logos, options)
    assert.equal(sequence(16000), 'absent')
  }
})
test('weak evidence, end and inning captions, repeat reads, score-only cuts and time gaps cannot create a break', () => {
  const { feed, learn, sequence } = setup()
  learn()
  for (let i = 0; i < 3; i++) assert.equal(feed(16000, absent), 'absent')
  assert.equal(feed(17000, absent), 'absent')
  assert.equal(feed(17250, absent), 'absent')
  assert.equal(feed(17500, { ...absent, rhe: '1/1/0,0/0/0' }), 'absent')
  assert.equal(feed(17750, { ...absent, recap: '1B' }), 'absent')
  assert.equal(feed(18000, { ...absent, season: '2026' }), 'absent')
  for (const [i, kind] of ['black', 'frozen', 'visual', 'advert', 'unreadable', 'manual'].entries())
    assert.equal(feed(18250 + i * 250, { kind }), kind)
  for (let t = 20000; t <= 21000; t += 250) feed(t, score)
  assert.equal(sequence(21250), 'absent')
  for (let t = 22000; t <= 23000; t += 250) feed(t, score, 'r')
  assert.equal(sequence(23250), 'channelBreak')
  assert.equal(feed(24000, { ...score, endCard: true }), 'score')
  for (let t = 0; t <= 750; t += 250) assert.equal(feed(t, absent), 'absent')
})
test('disabling a pause clears its appearance history and resuming without fresh evidence leaves motion on', () => {
  const { learn, sequence } = setup()
  learn()
  assert.equal(sequence(16000), 'channelBreak')
  assert.equal(sequence(16750, '', { disable: true }), 'absent')
  assert.equal(sequence(17500), 'absent')
})
test('a roster preview changes pause settings only when applied and leaves unspecified preferences alone', async (t) => {
  const { get, click } = await loadTool(t)
  await click('videoOptions')
  get('skipPanels').checked = false
  const data = { autoBoard: true, teams: practice.teams, lineup: practice.lineup, skipChannel: false }
  await get('profileFile').onchange({ target: { files: [new Blob([JSON.stringify(data)])] } })
  assert.equal(get('skipChannel').checked, true)
  assert.match(get('lineupHint').textContent, /자동 보류/)
  await click('useLineup')
  assert.equal(get('skipChannel').checked, false)
  assert.equal(get('skipPanels').checked, false)
  assert.equal(get('skipBreaks').checked, true)
})
