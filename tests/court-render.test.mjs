import test from 'node:test'
import assert from 'node:assert/strict'
import { animated, chart, mapClick, nearestDot, trail, heatPoints, viewAt } from '../web/court-render.mjs'
import { chronicle } from '../web/court-analysis.mjs'
import { courtDemo } from '../web/court-demos.mjs'
import { person, frame } from './court-helpers.mjs'

test('both sports use the same length scale on both axes and click coordinates invert even on smaller surfaces', () => {
  for (const sport of ['basketball', 'tennis'])
    for (const [w, h] of [
      [1000, 558],
      [320, 194]
    ]) {
      const c = chart(sport, w, h)
      const a = c.place({ x: 3, y: 4 }),
        b = c.place({ x: 4, y: 5 })
      assert.ok(Math.abs(b.x - a.x - b.y + a.y) < 1e-8)
      const q = mapClick(c, a)
      assert.ok(Math.abs(q.x - 3) < 1e-6 && Math.abs(q.y - 4) < 1e-6)
      assert.equal(nearestDot(c, a, [person('A1', 3, 4), person('B1', 5, 5)]).id, 'A1')
      assert.equal(nearestDot(c, a, [person('B1', 20, 5)]), null)
    }
})

test('a visual transition never crosses a cut, uses a future sample or advances a stopped review', () => {
  const samples = [
    frame(0, [person('A1', 11, 5)], 'A1'),
    frame(0.1, [person('A1', 11.6, 5)], 'A1'),
    frame(0.2, [person('A1', 12.2, 5)], 'A1')
  ]
  const mid = animated(samples, 0.15, 0.1)
  assert.ok(mid.players[0].x > 11 && mid.players[0].x < 11.6)
  assert.equal(animated(samples, 0.15, 0).players[0].x, 11.6)
  samples[2].players[0].x = 21.7
  assert.deepEqual(animated(samples, 0.15, 0.1), mid)
  samples[1].scene = 2
  assert.equal(animated(samples, 0.15, 0.1).players[0].x, 11.6)
  assert.equal(trail(samples, 1, 'A1', 1).length, 1)
  assert.equal(animated(samples, -1, 0).players.length, 0)
})

test('heat, player track and release comparison use only available observations', () => {
  const h = chronicle(courtDemo('basketball'))
  const e = h.events.find((e) => e.kind === 'pass')
  const pre = viewAt(h, e.t, { event: e, compare: true })
  assert.equal(pre.event, null)
  const after = viewAt(h, e.known, { event: e, compare: true })
  assert.equal(after.frame.t, e.t)
  assert.equal(after.event.key, e.key)
  assert.equal(after.decision, true)
  const obs = heatPoints(h.frames, 1, 2, 'A', 'A1')
  assert.ok(obs.length >= 10 && obs.length <= 21)
  assert.ok(obs.every((z) => z.t >= 1 && z.t <= 2))
})

test('the receiver and current defender are shown as they stood at first control', () => {
  const h = chronicle(courtDemo('basketball'))
  const e = h.events.find((e) => e.kind === 'kickout')
  const at = viewAt(h, e.known, { event: e, compare: 'arrival' })
  assert.equal(at.time, e.received)
  assert.equal(at.frame.contact.id, e.pass.to)
  assert.ok(at.frame.players.some((p) => p.id === e.pass.finalMark))
})

test('tennis comparison displays the receiver movement and recovery only at the relevant end of a measured flight', () => {
  const h = chronicle(courtDemo('tennis'))
  const event = h.events.find((e) => e.exchange?.phase === 'plusOne')
  const compare = (mode) => viewAt(h, 6, { event, compare: mode })
  const q = event.exchange
  assert.equal(compare(true).time, q.sent)
  assert.equal(compare('arrival').time, q.received)
  assert.equal(compare(true).arrival, null)
  const v = compare('arrival').arrival
  assert.deepEqual(v.before, q.receiverStart)
  assert.equal(v.after.y, event.path.at(-1).y)
  assert.deepEqual(v.returned, q.actual)
  assert.equal(viewAt(h, event.known - 0.05, { event, compare: 'arrival' }).arrival, null)
  const unknown = { ...event, exchange: { ...q, usable: false } }
  assert.equal(viewAt(h, 6, { event: unknown, compare: 'arrival' }).arrival, null)
})

test('타점에 가까운 선수는 공과 다른 색의 테두리로 표시한다', async () => {
  const { createRequire } = await import('node:module')
  const { foot } = await import('../tools/sources.mjs')
  const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
  const { renderCourt, renderOriginal } = await import('../web/court-render.mjs')
  const { record, ball } = await import('./court-helpers.mjs')
  const canvas = createCanvas(1450, 816)
  canvas.ownerDocument = { createElement: () => createCanvas(1, 1) }
  const player = { ...person('A1', 8, 5), u: 0.4, v: 0.5, h: 0.18, w: 0.1 }
  const source = record(
    [frame(0, [player], 'A1', { ...ball(13, 7, 'tennis'), u: 0.72, v: 0.37, w: 0.011, h: 0.017 })],
    'tennis'
  )
  const history = chronicle(source)
  const c = canvas.getContext('2d')
  const samples = (x, y) => {
    const { data } = c.getImageData(Math.round(x - 39), Math.round(y - 39), 78, 78)
    let yellow = 0,
      cyan = 0
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = data.subarray(i, i + 3)
      if (g > 218 && r > 185 && b < 163) yellow++
      if (r < 172 && g > 211 && b > 225) cyan++
    }
    return { yellow, cyan }
  }
  const board = chart('tennis', canvas.width, canvas.height)
  const view = renderCourt(canvas, history, 0, { trails: false })
  const p = board.place(player),
    q = board.place(source.frames[0].ball)
  assert.equal(samples(p.x, p.y).yellow, 0)
  assert.ok(samples(p.x, p.y).cyan > 40)
  assert.ok(samples(q.x, q.y).yellow > 40)
  renderOriginal(canvas, { frame: view.frame, show: true })
  const label = samples(player.u * canvas.width - player.w * canvas.width * 0.5, player.v * canvas.height)
  assert.equal(label.yellow, 0)
  assert.ok(label.cyan > 40)
  assert.ok(samples(0.72 * canvas.width, 0.37 * canvas.height).yellow > 40)
})
