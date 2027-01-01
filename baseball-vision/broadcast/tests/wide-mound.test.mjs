import test from 'node:test'
import assert from 'node:assert/strict'
import { obliqueMound } from '../engine/diamond.mjs'
import { WideMound, repeatedMound } from '../engine/wide-mound.mjs'
import { PlayDetector } from '../engine/plays.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { countsFor, emptyVision, validateVision, visibleEvents } from '../public/observations.mjs'
import { LiveScene, replayScene, mound } from '../public/park-scene.mjs'
import { diamondWatch } from '../public/diamond-watch.mjs'
import { platePose } from '../public/park-pose.mjs'
import { actorNames } from '../public/park-names.mjs'
import { RecordBook } from '../public/record.mjs'
import { deriveGame } from '../public/game.mjs'
import { dataFor, feed } from './game-fixture.mjs'

function field(mirror, missing) {
  const pixels = new Uint8Array(960 * 540 * 4)
  for (let x = 0; x < 960; x++) {
    const u = mirror ? 960 - x : x
    const line = Math.round(360 + (u - 240) * (u < 240 ? 0.38 : -0.07))
    for (let y = 0; y < 540; y++) {
      const chalk = Math.abs(y - line) < 2 && !(missing === 'line' && u < 240)
      const clay = missing !== 'clay' && ((u - 420) / 54) ** 2 + ((y - 296) / 12) ** 2 <= 1
      pixels.set(
        chalk ? [250, 250, 250, 255] : clay ? [188, 145, 90, 255] : [65, 130, 52, 255],
        4 * (x + y * 960)
      )
    }
  }
  return pixels
}

function body(i, mirror) {
  const X = (x) => (mirror ? 960 - x : x)
  const step = Math.max(0, i - 4)
  const x = 428 - 3 * step
  const drop = 4 * step
  const joints = Array.from({ length: 17 }, () => ({ x: X(x), y: 270 + drop, c: 0.9 }))
  for (const k of [5, 6]) joints[k] = { x: X(x - 3), y: 260 + drop, c: 0.9 }
  joints[9].y = i >= 7 ? 249 : 271
  joints[15] = { x: X(427 - Math.min(17, step * 6)), y: i === 4 ? 282 : 292, c: 0.9 }
  joints[16] = { x: X(429), y: 292, c: 0.9 }
  const h = 44 - 2 * step
  return { x: X(x) - 12, y: 296 - h, w: 24, h, joints }
}

async function motion(mirror = false, missing) {
  const wide = new WideMound()
  const pixels = field(mirror)
  for (let i = 0; i <= 8; i++) {
    const person = body(i, mirror)
    const frame = { ms: 100 * i, shift: { x: 0, y: 0 } }
    const seen = await wide.observe(frame, pixels, async () =>
      i === 4 && missing ? (missing === 'empty' ? [] : [person, person]) : [person]
    )
    if (seen) return seen
  }
}

function event(track) {
  const detector = new PlayDetector()
  detector.roles = { view: 'field' }
  detector.changed = []
  detector.ms = track.at(-1).ms
  const e = detector.event('moundMotion', detector.ms, ['obliqueMound'], track)
  return { ...e, shotStart: 0, view: 'mound' }
}

test('both lines, an isolated mound and a single uninterrupted player are required', async () => {
  assert.equal(obliqueMound(field(false, 'line')), undefined)
  assert.equal(obliqueMound(field(false, 'clay')), undefined)
  assert.equal(await motion(false, 'empty'), undefined)
  assert.equal(await motion(false, 'two'), undefined)
})

test('a mirrored mound approach preserves direction in live and saved scenes without a pitch or a ball', async () => {
  for (const mirror of [false, true]) {
    const track = await motion(mirror)
    assert.ok(track)
    const e = event(track)
    const book = new RecordBook()
    feed(book, 0, 3000)
    const data = dataFor(book, { ...emptyVision(), events: [e] })
    const archive = parseArchive(JSON.stringify(data))
    const saved = archive.analysis.vision.events
    assert.deepEqual(saved, [e])
    assert.equal(deriveGame(archive).groups.length, 0)
    for (const key of ['pitch', 'ball', 'field', 'swing']) assert.equal(countsFor(saved)[key], 0)
    const watch = diamondWatch({ ...archive, actions: saved })
    const live = new LiveScene()
    for (let ms = 0; ms <= e.ms; ms += 100)
      live.update({
        ms,
        view: 'field',
        camera: { start: 0 },
        events: ms === e.ms ? saved : [],
        people: [],
        ball: []
      })
    for (const ms of [800, 550, 700, 550]) {
      const scene = replayScene(saved, ms)
      assert.deepEqual(live.at(ms), scene)
      assert.deepEqual(watch.frame(ms / 1000, false), scene)
      const smooth = watch.frame(ms / 1000, true)
      assert.equal(smooth.people.length, 1)
      assert.ok(platePose(smooth.people[0], 1).limb(-1).ankle.every(Number.isFinite))
      assert.deepEqual(scene.ball, [])
      assert.equal(scene.people.length, 1)
      const p = scene.people[0]
      assert.equal(p.role, 'pitcher')
      assert.ok(p.z < mound)
      assert.equal(p.lean > 0, !mirror)
      assert.equal(
        actorNames(scene, () => ({ pitcher: 'unknown' })),
        undefined
      )
    }
    assert.deepEqual(replayScene(saved, e.endMs + 1).people, [])
    assert.deepEqual(visibleEvents(saved, [{ start: 510, end: 850, kind: 'black' }], 600), [])
    live.update({ ms: 830, view: 'blocked' })
    assert.deepEqual(live.at(700).people, [])
  }
})

test('do not relabel a flight or replay a static, reversed or interrupted pose sequence', async () => {
  const track = await motion()
  const e = event(track)
  const valid = (patch) => validateVision({ ...emptyVision(), events: [{ ...e, ...patch }] })
  assert.ok(valid({}))
  assert.ok(!valid({ ball: [{ ms: e.ms, x: 100, y: 100 }] }))
  assert.ok(!valid({ signals: ['backstop'] }))
  assert.ok(!valid({ backstopHome: 241 }))
  assert.ok(!valid({ player: e.player.map((p) => ({ ...p, joints: p.joints.with(20, -1).with(21, -1) })) }))
  assert.ok(!valid({ player: e.player.map((p) => ({ ...p, joints: p.joints.with(9, 289) })) }))
  assert.ok(!valid({ kind: 'pitch' }))
  assert.ok(!valid({ platePlayers: { batter: e.player } }))
  assert.ok(!valid({ player: e.player.filter((p) => p.ms !== 400) }))
  assert.ok(!valid({ player: e.player.map((p, i) => ({ ...p, pan: [i, 0] })) }))
  assert.ok(!valid({ player: e.player.map((p) => ({ ...p, x: 426 })) }))
  assert.ok(!valid({ player: e.player.map((p) => ({ ...p, joints: e.player[0].joints })) }))
  assert.ok(!valid({ player: e.player.map((p) => ({ ...p, x: 856 - p.x })) }))
  const repeat = track.map((p) => ({ ...p, ms: p.ms + 6500 }))
  assert.ok(repeatedMound(repeat, e))
  assert.ok(!repeatedMound(await motion(true), e))
})

test('the scan keeps a mound observation separate from pitch state and suppresses a same-view replay', async () => {
  const pixels = field(false)
  for (let i = 160 * 960; i < 180 * 960; i++) pixels.set([188, 145, 90, 255], 4 * i)
  let phase
  const detect = async () => []
  detect.detail = async (_, crop) => (crop.scale < 0.25 ? [body(phase, false)] : [])
  const detector = new PlayDetector({ detect })
  const events = []
  for (let ms = 0; ms <= 5900; ms += 100) {
    phase = Math.max(0, (ms % 5000) / 100 - 1)
    if (phase > 8) phase = 0
    const result = await detector.scan(ms, pixels)
    events.push(...result.events)
  }
  assert.deepEqual(
    events.map((e) => e.kind),
    ['moundMotion']
  )
  assert.equal(detector.lastPitch, null)
  assert.ok(validateVision({ ...emptyVision(), events }))
})
