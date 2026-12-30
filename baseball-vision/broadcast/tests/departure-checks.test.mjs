import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { RecordBook } from '../public/record.mjs'
import { validateVision, emptyVision } from '../public/observations.mjs'
import { deriveGame, scorecard } from '../public/game.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { collection, collectionStops, collectionMotions } from '../public/collection.mjs'
import { FieldNumbers } from '../engine/field-number.mjs'
import { UniformTracker } from '../engine/uniform.mjs'
import { loadTool } from './dom-fixture.mjs'
import { feed, dataFor, action } from './game-fixture.mjs'

function body(ms, x, stride = 15) {
  return {
    ms,
    x,
    y: 224,
    foot: 386,
    joints: [
      x - 33,
      141,
      x + 33,
      141,
      ...Array(8).fill(-1),
      x - 23,
      228,
      x + 23,
      228,
      ...Array(4).fill(-1),
      x - stride,
      stride < 14 ? 341 : 359,
      x + stride,
      stride < 14 ? 359 : 341
    ]
  }
}
function departure() {
  const b = new RecordBook()
  for (let ms = 0; ms < 3000; ms += 250) b.feed(ms, { kind: 'intermission' })
  const old = { bases: 0, pitchTally: 19 }
  feed(b, 3000, 8750, { counts: [1, 1, 0], graphics: old })
  feed(b, 8750, 10500, { counts: [1, 1, 1], graphics: old })
  feed(b, 10500, 21000, { counts: [0, 0, 1], graphics: { ...old, batter: '박건우', slot: 5 } })
  const v = emptyVision()
  v.stats.frames = 630
  const player = Array.from({ length: 7 }, (_, i) => body(3200 + i * 100, 704 + 11 * i, 4 + 4 * i))
  const fieldNumber = {
    no: '00',
    points: player.map((p) => ({ ms: p.ms, x: p.x, y: 176, weight: 1840, next: 535 }))
  }
  const walk = {
    id: 1,
    ms: 3200,
    shotStart: 3110,
    kind: 'walk',
    view: 'field',
    startMs: 3200,
    endMs: 3800,
    confirmed: 3800,
    signals: ['walkingBack'],
    player,
    fieldNumber,
    ball: []
  }
  const pitch = action(2, 16900)
  const path = (x) => Array.from({ length: 6 }, (_, i) => body(16500 + i * 100, x + i))
  Object.assign(pitch, {
    startMs: 16500,
    shotStart: 12100,
    player: path(270),
    platePlayers: { batter: path(560), catcher: path(452) },
    ball: [...pitch.ball, { ms: 17033, x: 514, y: 247 }],
    endMs: 17033,
    walkMatch: { id: 1, role: 'attack', hits: 7, spans: [{ first: 3200, last: 3800, hits: 7 }] }
  })
  v.events.push(walk, pitch)
  const d = dataFor(b, v)
  d.analysis.lineup.push({ side: 'away', slot: 2, name: '장준호', no: '00' })
  return d
}
test('a walk after intermission gets its own comparison only at the next batter, without a missing plate appearance or pitch', () => {
  const d = parseArchive(JSON.stringify(departure()))
  const g = deriveGame(d)
  assert.equal(g.departures.length, 1)
  const row = g.departures[0]
  assert.deepEqual(
    [row.batter, row.no, row.outAt, row.next, row.at, row.known],
    ['한이준', '00', 9250, '박건우', 11000, 17100]
  )
  assert.equal(g.turns[0].pitchIds.length, 0)
  assert.equal(g.estimates.length, 0)
  const frames = collection(d),
    stops = collectionStops(frames),
    timeline = collectionMotions(d, frames)
  assert.equal(stops.departures.length, 1)
  const f = frames[stops.departures[0]]
  assert.equal(f.known, 17100)
  for (const i of [1, 2]) assert.equal(timeline.at(timeline.source(f, i))[0].id, i)
  assert.equal(f.counts.pitches, 1)
  assert.equal(stops.field.length, 0)
  const original = scorecard(d)
  const review = original.turnReviews.find((r) => r.type === 'departure')
  assert.deepEqual([review.known, review.batter, review.actionId], [17100, '한이준', 1])
  assert.notEqual(review.actionId, row.pitchId)
  delete d.analysis.vision.events[1].walkMatch
  const plain = scorecard(d)
  assert.equal(plain.departures, undefined)
  assert.ok(!plain.turnReviews?.some((r) => r.type === 'departure'))
  for (const k of ['confirmed', 'provisional', 'videoBox', 'runs', 'final'])
    assert.deepEqual(original[k], plain[k])
})

test('screen gaps, ambiguous sides, changed counts and manual edits prevent a misleading match', () => {
  for (const change of [
    (d, e, p) => (p.walkMatch.role = 'defense'),
    (d, e) => (e.fieldNumber.no = '98'),
    (d, e) => (e.review = 'reject'),
    (d, e, p) => (p.review = 'reject'),
    (d) => d.analysis.lineup.push({ side: 'home', slot: 4, name: '대타', no: '00' }),
    (d) => (d.analysis.vision.losses = [{ start: 3800, ms: 4200, dropped: 11 }]),
    (d) => (d.spans[0].kind = 'absent'),
    (d) => d.analysis.plays.push({ ms: 5450, play: null, previous: null, known: 5800 }),
    (d) => (d.counts[1].values[0] = 2),
    (d) => (d.graphics.find((g) => g.field === 'bases').value = 2),
    (d) => d.analysis.vision.events.splice(1, 0, action(3, 5200, 'repeat'))
  ]) {
    const d = departure()
    change(d, ...d.analysis.vision.events)
    assert.deepEqual(deriveGame(d).departures, [], String(change))
  }
})

test('a held camera, duplicated pixels and disconnected uniform or number samples cannot prove a walk', async () => {
  for (const change of [
    (e) => e.player.forEach((p, i) => (p.pan = [11 * i, 0])),
    (e) =>
      e.player.forEach((p) => {
        p.joints[21] = 346
        p.joints[23] = 349
      }),
    (e) => e.player.forEach((p) => (p.joints[20] = p.joints[22] - 25)),
    (e) => (e.ball = [{ ms: e.ms, x: 50, y: 150 }]),
    (e) => (e.player[4].joints = undefined),
    (e) => e.fieldNumber.points.pop(),
    (e, p) => p.walkMatch.id++,
    (e, p) => p.walkMatch.hits--,
    (e, p) => p.walkMatch.spans[0].last++,
    (e, p) => (p.walkMatch = null),
    (e, p) => delete p.platePlayers.batter
  ]) {
    const v = departure().analysis.vision
    change(...v.events)
    assert.equal(validateVision(v), false, String(change))
  }
  const detector = new FieldNumbers(),
    track = { actor: 6, points: [] }
  const [walk] = departure().analysis.vision.events
  const digit = (p) => ({ matches: [{ x: p.x, y: 176, no: '00', weight: 1840 }] })
  let first
  for (const [i, p] of walk.player.entries()) {
    track.points.push({ ...p, id: 6, h: 300, w: 111 })
    const candidate = await detector.walk(
      [track],
      p.ms,
      null,
      () => digit(p),
      (q) => q
    )
    if (i < 4 || first) assert.equal(candidate, undefined)
    if (candidate) first = candidate
  }
  assert.equal(first.number.no, '00')
  assert.ok(first.number.points.length >= 5)
  assert.equal(track.running, undefined)
  assert.equal(track.event, undefined)
})
test('uniform comparison follows an ordinary cut and is forgotten across an interruption', () => {
  function compare(reset = false, same = false) {
    const [walk, pitch] = departure().analysis.vision.events
    const u = new UniformTracker()
    function note(path, red) {
      const pixels = new Uint32Array(960 * 540).fill(red ? 0xff2424ac : 0xffcecece)
      for (const p of path) u.note(new Uint8Array(pixels.buffer), p.joints)
    }
    note(walk.player, true)
    u.rememberWalk(walk)
    u.cut(!reset)
    note(pitch.player, same)
    note(pitch.platePlayers.batter, true)
    u.learn(pitch)
    assert.equal(walk.uniform, undefined)
    return pitch.walkMatch
  }
  assert.equal(compare()?.role, 'attack')
  assert.equal(compare(true), undefined)
  assert.equal(compare(false, true), undefined)
})
test('the app and a portable report seek the earlier walk or the later uniform comparison independently', async (t) => {
  const { get, click, downloaded } = await loadTool(t)
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(departure())])] } })
  const report = () => get('analysisTabs').querySelector('[data-view=report]').click()
  report()
  const link = get('reportSheets').querySelector('.videoBox button[data-source=unknown]')
  assert.match(link.textContent, /등번호 대조/)
  link.click()
  assert.equal(get('collectSource').value, '1')
  report()
  const panel = get('reportSheets').querySelector('.departureEvidence')
  assert.match(panel.textContent, /한이준 #00 이동 후보/)
  assert.match(panel.textContent, /직전 투구와 아웃 종류 미확인/)
  panel.querySelector('button').click()
  assert.equal(get('collectSource').value, '1')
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
  assert.equal(doc.getElementById('clipSource').value, '1')
  const buttons = doc.querySelectorAll('.departureEvidence button')
  buttons[0].click()
  const choices = doc.getElementById('clipSource')
  assert.equal(choices.options.length, 2)
  assert.equal(choices.value, '1')
  assert.match(doc.getElementById('markers').textContent, /#00/)
  buttons[3].click()
  assert.equal(choices.value, '2')
})
