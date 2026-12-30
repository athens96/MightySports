import test from 'node:test'
import assert from 'node:assert/strict'
import { FirstCall } from '../engine/first-call.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { validateVision } from '../public/observations.mjs'
import { deriveGame } from '../public/game.mjs'
import { collection, collectionMenu, collectionMotions, clipStart } from '../public/collection.mjs'
import { replayScene, nearBase } from '../public/park-scene.mjs'
import { camera, paintPlay } from '../public/park-renderer.mjs'
import { createCanvas } from '@napi-rs/canvas'
import { gameData } from './game-fixture.mjs'
import { JSDOM, VirtualConsole } from 'jsdom'
import { reportPage } from '../public/report-page.mjs'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { checkBaseSignals, signalMarks } from './check-base-signals.mjs'

function actor(pose, ms) {
  const arms =
    pose === 'spread'
      ? [545, 161, 455, 163, 573, 165, 427, 158]
      : pose === 'up'
        ? [526, 177, 459, 158, 521, 187, 470, 154]
        : [527, 178, 473, 178, 515, 190, 485, 190]
  const body = [520, 140, 480, 140, ...arms, 514, 195, 486, 195, 512, 237, 488, 237, 512, 288, 488, 288]
  const p = {
    x: 425,
    y: 100,
    w: 150,
    h: 200,
    id: 9,
    joints: Array.from({ length: 17 }, (_, i) =>
      i < 5 ? { x: 500, y: 114, c: 0.8 } : { x: body[2 * i - 10], y: body[2 * i - 9], c: 0.8 }
    )
  }
  return [{ ms, shift: { x: 0, y: 0 } }, p]
}
function measure(poses, pants = 34, change = false) {
  const detector = new FirstCall()
  const pixels = new Uint8ClampedArray(960 * 540 * 4).fill(31)
  pixels.fill(pants, 4 * 960 * 196)
  for (const [i, pose] of poses.entries()) {
    const [f, p] = actor(pose, 8240 + i * 100)
    if (change && i === 2) detector.reset()
    const result = detector.update(f, pixels, [p])
    if (result) return result
  }
}
function game(type = 'up') {
  const d = gameData()
  const events = d.analysis.vision.events
  const lane = events.at(-1)
  Object.assign(lane, {
    view: 'running',
    shotStart: 7300,
    signals: ['bodyTravel', 'firstLane'],
    player: [7900, 8000, 8100].map((ms, i) => ({ ms, x: 430 + i * 17, y: 192, foot: 234 }))
  })
  const r = measure(['rest', 'rest', type, type, 'rest'])
  const player = r.track.map(({ ms, x, y, foot, joints }) => ({ ms, x, y, foot, joints }))
  events.push({
    id: 8,
    kind: 'baseSignal',
    signals: [r.signal],
    signalTones: r.tones,
    approachId: 7,
    related: 4,
    view: 'field',
    shotStart: 7300,
    ms: r.ms,
    startMs: player[0].ms,
    endMs: player.at(-1).ms,
    confirmed: player.at(-1).ms,
    player,
    ball: []
  })
  return d
}

test('require a sustained arm change and a single dark sleeve and pants track', () => {
  assert.equal(measure(['rest', 'rest', 'up', 'up', 'rest']).signal, 'raisedCall')
  assert.equal(measure(['rest', 'rest', 'spread', 'spread', 'rest']).signal, 'spreadCall')
  for (const sequence of [
    ['rest', 'rest', 'up', 'rest', 'rest'],
    ['spread', 'spread', 'spread', 'spread', 'spread'],
    ['up', 'up', 'rest', 'rest', 'rest']
  ]) {
    assert.equal(measure(sequence), undefined)
  }
  assert.equal(measure(['rest', 'rest', 'up', 'up', 'rest'], 151), undefined)
  assert.equal(measure(['rest', 'rest', 'spread', 'spread', 'rest'], 30, true), undefined)
})
test('a gesture has separate replay and no effect on a pitch or batter score', () => {
  for (const type of ['up', 'spread']) {
    const d = parseArchive(JSON.stringify(game(type)))
    const g = deriveGame(d),
      p = g.groups.flatMap((g) => g.pitches).find((p) => p.id === 4)
    assert.equal(p.baseCall.id, 8)
    assert.ok(!p.actions.some((a) => a.id === 8))
    const frames = collection(d),
      menu = collectionMenu(d, frames),
      motion = collectionMotions(d, frames)
    const [k] = menu.stops.baseSignals
    assert.equal(frames[k].known, p.baseCall.confirmed)
    assert.ok(!frames.slice(0, k).some((f) => motion.at(f).some((a) => a.id === 8)))
    const group = motion.at(frames[k])
    assert.equal(clipStart(group, p.baseCall), 7900)
    assert.deepEqual(
      motion.choices(frames[k]).map((c) => c.id),
      [8, 7, 4]
    )
    const previous = replayScene(group, 8300)
    assert.equal(previous.people.find((p) => p.role === 'baseUmpire').gesture, undefined)
    const scene = replayScene(group, 8500)
    const player = scene.people.find((p) => p.role === 'baseUmpire')
    assert.equal(player.gesture, type === 'up' ? '한 팔 올림' : '양팔 펼침')
    assert.ok(type === 'up' ? player.leftY > player.rightY : player.leftX > 0.4 && player.rightX > 0.4)
    // The previous runner has an uncalibrated path and remains visible for 450 ms.
    assert.equal(nearBase(scene), null)
    assert.equal(nearBase(replayScene(group, 8560)), 1)
    const canvas = createCanvas(390, 320)
    paintPlay(canvas.getContext('2d'), camera({ yaw: -9, tilt: 51, bag: 1 }), scene)
    for (const review of ['accept', 'reject']) {
      const base = structuredClone(d)
      base.analysis.vision.events.at(-1).review = review
      assert.deepEqual(deriveGame(base).estimates, g.estimates)
      assert.equal(
        collectionMenu(base, collection(base)).stops.baseSignals.length,
        review === 'accept' ? 1 : 0
      )
    }
  }
})
test('a saved first-base gesture must agree with the same lane, arm measurements and confirmation clock', () => {
  for (const edit of [
    (e) => (e.approachId = 6),
    (e) => e.shotStart++,
    (e) => (e.signals = ['spreadCall']),
    (e) => e.ms++,
    (e) => e.confirmed++,
    (e) => (e.signalTones[0] = [4, 257]),
    (e) => e.signalTones.forEach((t) => (t[1] = 115)),
    (e) => (e.player[2].joints[10] = -1),
    (e) => e.player[2].joints.fill(-1),
    (e) => (e.player[1].foot = undefined),
    (e) => e.ball.push({ ms: e.ms, x: 300, y: 100 }),
    (e) => e.signalTones.pop(),
    (e) => (e.signalTones = null),
    (e) => e.player.splice(0),
    (e) => (e.kind = 'run')
  ]) {
    const v = game().analysis.vision
    assert.equal(validateVision(v), true)
    edit(v.events.at(-1))
    assert.equal(validateVision(v), false, String(edit))
  }
})
test('the first observation and additional evaluation windows are frozen independently of the detector', () => {
  for (const [suffix, expected] of [
    ['', 'd777adeb84f2e9a7777bee53d76c0878909fb5ba2b15a1bcb021e7bab2de1b26'],
    ['-additional', '7d73cfef97e7f8dc1b483d6ed83e4070ef43ab2d051b9cbc769f1d7ae9405dc5']
  ]) {
    const csv = readFileSync(new URL('../../docs/broadcast/first-umpire' + suffix + '.csv', import.meta.url))
    assert.equal(createHash('sha256').update(csv).digest('hex'), expected)
  }
  const perfect = new Map()
  for (const game of [13125, 13197]) {
    const events = signalMarks
      .filter((m) => m.game === game && m.at)
      .map((m, i) => ({
        kind: 'baseSignal',
        id: i + 1,
        ms: Math.round(m.at / 0.03),
        confirmed: Math.round((m.at + 3) / 0.03),
        signals: [m.gesture === 'spread' ? 'spreadCall' : 'raisedCall']
      }))
    perfect.set(game, { analysis: { vision: { events } } })
  }
  const { sets, outside } = checkBaseSignals(perfect)
  assert.equal(outside.length, 0)
  assert.deepEqual(
    Object.values(sets).map((s) => [s.positive, s.matched, s.quiet, s.partial]),
    [
      [6, 6, 2, 0],
      [4, 4, 3, 0],
      [18, 18, 4, 1]
    ]
  )
  const events = perfect.get(13197).analysis.vision.events
  const spread = events.find((e) => e.signals.includes('spreadCall'))
  spread.signals = ['raisedCall']
  for (const frame of [290986, 291012]) {
    events.push({ ...spread, id: events.length + 1, ms: Math.round(frame / 0.03) })
  }
  const checked = checkBaseSignals(perfect)
  assert.equal(checked.sets.development.mismatch, 1)
  assert.equal(checked.sets.check.false, 1)
  assert.deepEqual(
    checked.outside.map((e) => e.frame),
    [290986]
  )
})

test('downloaded report can revisit the approach, pose and pitch without including raw joints', (t) => {
  const env = new JSDOM('')
  globalThis.document = env.window.document
  const errors = []
  t.after(() => {
    delete globalThis.document
    env.window.close()
    assert.deepEqual(errors, [])
  })
  const html = reportPage(parseArchive(JSON.stringify(game('spread'))))
  assert.doesNotMatch(html, /"signalTones"|"joints"/)
  const virtualConsole = new VirtualConsole()
  virtualConsole.on('jsdomError', (err) => errors.push(err.message))
  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    url: 'file:///baseball-report.html',
    virtualConsole
  })
  t.after(() => dom.window.close())
  const doc = dom.window.document,
    get = (id) => doc.getElementById(id)
  const filter = get('scope')
  filter.value = 'baseSignals'
  filter.onchange()
  assert.equal(filter.value, 'baseSignals')
  assert.match(get('clipTime').textContent, /1루심 후보 · 위치 고정/)
  assert.equal(get('markers').querySelectorAll('[data-role=arm]').length, 2)
  assert.equal(get('markers').querySelectorAll('[data-role=baseUmpire]').length, 1)
  assert.ok([...doc.querySelectorAll('button')].some((b) => b.textContent.includes('양팔 펼침')))
})
