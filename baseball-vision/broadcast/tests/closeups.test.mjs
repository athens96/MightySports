import assert from 'node:assert/strict'
import test from 'node:test'
import { createCanvas } from '@napi-rs/canvas'
import { height, width } from '../engine/field.mjs'
import { unpack } from '../engine/pose.mjs'
import { PlayDetector } from '../engine/plays.mjs'
import { actionViews, countsFor, emptyVision, validateVision } from '../public/observations.mjs'

const wall = '#383045',
  grass = '#5c8c3e'

function poseRow({ grip = false, bent = false } = {}) {
  const row = new Float32Array(56)
  row.set([0.04, 0.16, 0.992, 0.84, 0.24], 51)
  const point = (index, x, y, c = 0.67) => row.set([y / height, x / width, c], index * 3)
  const y = bent ? 275 : 161
  point(0, 480, y)
  point(1, 510, y - 30)
  point(2, 450, y - 30)
  point(3, 548, y - 12)
  point(4, 412, y - 12)
  point(5, 656, 262)
  point(6, 314, 257)
  if (grip) {
    point(7, 714, 382)
    point(8, 433, 398)
    point(9, 636, 221)
    point(10, 673, 237)
  }
  return row
}

function frame({ background = wall, cap = false, disk } = {}) {
  const ctx = createCanvas(width, height).getContext('2d')
  ctx.fillStyle = background
  ctx.fillRect(0, 0, width, height)
  if (cap) {
    ctx.fillStyle = '#1658bd'
    ctx.fillRect(363, 36, 228, 96)
  }
  if (disk) {
    const [x, y, r = 25] = disk
    ctx.fillStyle = '#fffdf3'
    ctx.beginPath()
    ctx.arc(x, y, r, 0, 2 * Math.PI)
    ctx.fill()
  }
  return ctx.getImageData(0, 0, width, height).data
}

function scenario() {
  let row
  const game = new PlayDetector({ detect: async () => (row ? unpack(row) : []) })
  const log = new Map()
  async function scan(ms, person, opts, blocked) {
    row = person
    const result = await game.scan(ms, blocked ? null : frame(opts), blocked)
    for (const e of result.events) log.set(e.id, structuredClone(e))
    return result
  }
  function save() {
    const data = { ...emptyVision(), stats: { ...game.stats, dropped: 0 }, events: [...log.values()] }
    assert.equal(validateVision(data), true)
    return data
  }
  return { scan, save }
}

test('cropped upper body wider than the whole-body gate needs visible shoulders and multiple head landmarks', () => {
  const row = poseRow()
  row[55] = 0.12
  row.set([1.03, 1.04, 0.99], 45)
  const [person] = unpack(row)
  assert.ok(person.w > width * 0.6)
  assert.deepEqual(person.joints[15], { x: width - 1, y: height - 1, c: 0 })
  const profile = row.slice()
  profile[5 * 3 + 1] = 0.51
  profile[6 * 3 + 1] = 0.46
  assert.equal(unpack(profile).length, 1)
  const faceOnly = row.slice()
  faceOnly[5 * 3 + 2] = 0
  assert.deepEqual(unpack(faceOnly), [])
  const weak = row.slice()
  weak[55] = 0.08
  assert.deepEqual(unpack(weak), [])
  const tilted = row.slice()
  tilted[2] = 0.15
  tilted[8] = 0.13
  tilted[14] = 0.11
  assert.equal(unpack(tilted).length, 1)
  tilted[2] = 0.05
  assert.deepEqual(unpack(tilted), [])
  const small = row.slice()
  small.set([0.4, 0.3, 0.82, 0.47], 51)
  assert.deepEqual(unpack(small), [])
})

test('wall-only batting close-up survives a hidden wrist, records coverage and never invents a play', async () => {
  const { scan, save } = scenario()
  const hitter = poseRow({ grip: true })
  const frames = [hitter, poseRow(), poseRow()]
  let id
  for (const [i, row] of frames.entries()) {
    const r = await scan(i * 100, row, { cap: true })
    id ??= r.people[0].id
    assert.equal(r.view, 'batterClose')
    assert.equal(actionViews[r.view], '타자 확대')
    assert.equal(r.people[0].id, id)
    assert.equal(r.people[0].role, 'batter')
  }
  const v = save()
  assert.deepEqual(v.events, [])
  assert.equal(v.stats.fieldFrames, 0)
  assert.equal(v.stats.batterCloseFrames, 3)
  assert.equal(v.stats.offFieldPoses, 3)
  for (const patch of [{ offFieldPoses: 2 }, { closeFrames: 2 }, { pitcherCloseFrames: 1 }]) {
    assert.equal(validateVision({ ...v, stats: { ...v.stats, ...patch } }), false)
  }
  assert.ok(validateVision(emptyVision()))
})

test('a field portrait tracks the pitcher through a head drop and resets on ad, gap and cut', async () => {
  const { scan, save } = scenario()
  for (const [i, bent] of [false, true, false].entries()) {
    const r = await scan(i * 100, poseRow({ bent }), { background: grass, cap: true })
    assert.equal(r.view, 'pitcherClose')
    assert.equal(r.people[0].role, 'pitcher')
  }
  assert.equal((await scan(300, poseRow(), {}, 'ad')).view, 'blocked')
  const empty = await scan(400, poseRow())
  assert.equal(empty.view, 'other')
  assert.deepEqual(empty.people, [])
  assert.equal((await scan(500, poseRow({ grip: true }), { cap: true })).view, 'batterClose')
  assert.equal((await scan(900, poseRow())).view, 'other')
  assert.equal((await scan(1000, poseRow(), { background: grass })).view, 'playerClose')
  const v = save()
  assert.deepEqual(v.events, [])
  assert.equal(v.stats.pitcherCloseFrames, 3)
  assert.equal(v.stats.blocked, 1)
})

test('a slow, overlapping disk is measured at its center even with only a tight batting view', async () => {
  const { scan, save } = scenario()
  const row = poseRow({ grip: true })
  let result
  for (let i = 0; i < 12; i++) {
    result = await scan(i * 34, row, { cap: true, disk: [164 + i * 6, 105 + i * 4, 26 - i * 0.5] })
  }
  assert.equal(result.view, 'batterClose')
  const { events } = save()
  assert.equal(countsFor(events).pitch, 0)
  assert.equal(events.length, 1)
  assert.equal(events[0].kind, 'flight')
  assert.deepEqual(events[0].signals, ['roundFlight'])
  assert.equal(events[0].view, 'batterClose')
  assert.deepEqual(
    events[0].player.map((p) => p.ms),
    [0, 102, 204, 306]
  )
  for (const p of events[0].player) {
    assert.equal(p.joints[0], 656)
    assert.ok(p.joints.slice(16).every((n) => n === -1))
  }
  assert.deepEqual(result.ball, events[0].ball)
  assert.equal(result.ball.length, 12)
  for (const [i, p] of result.ball.entries()) {
    assert.equal(p.ms, 34 * i)
    assert.ok(Math.abs(p.x - (164 + i * 6)) < 3)
    assert.ok(Math.abs(p.y - (105 + i * 4)) < 3)
  }
  const blocked = await scan(420, null, {}, 'ad')
  assert.deepEqual(blocked.ball, [])
  for (let i = 0; i < 10; i++) await scan(460 + i * 34, null, { disk: [250 + i * 6, 180 + i * 5] })
  assert.equal(save().events[0].ball.length, 12)
  assert.equal(save().events.length, 1)
})

test('static discs, unsupported studio portraits and short fragments across a gap give no ball path', async () => {
  const { scan, save } = scenario()
  assert.equal((await scan(0, poseRow())).view, 'other')
  for (let i = 1; i < 14; i++) await scan(i * 34, null, { background: grass, disk: [418, 240] })
  for (const start of [900, 1510])
    for (let i = 0; i < 3; i++) {
      await scan(start + 50 * i, null, { background: grass, disk: [430 + i * 12, 240 + i * 7] })
    }
  assert.deepEqual(save().events, [])
})

test('a cropped head can sustain the same shoulders, never identify a new player across a gap', async () => {
  const { scan, save } = scenario()
  const actor = poseRow({ grip: true })
  const cropped = actor.slice()
  cropped.fill(0, 0, 15)
  const before = await scan(0, actor, { cap: true })
  const during = await scan(105, cropped, { cap: true })
  assert.equal(during.view, 'batterClose')
  assert.equal(during.people[0].id, before.people[0].id)
  assert.equal((await scan(490, cropped, { cap: true })).view, 'other')
  assert.equal(save().stats.batterCloseFrames, 2)
})

test('a wider player box alone cannot turn an established neutral close-up into a pitcher', async () => {
  const { scan, save } = scenario()
  const runner = poseRow()
  runner[52] = 0.31
  runner[54] = 0.69
  for (let i = 0; i < 6; i++) {
    const r = await scan(i * 100, runner, { cap: true, background: grass })
    assert.equal(r.view, 'playerClose')
  }
  const larger = await scan(600, poseRow(), { cap: true, background: grass })
  assert.equal(larger.view, 'playerClose')
  assert.equal(save().stats.pitcherCloseFrames, 0)
})

test('holding an enlarged frame does not add a second measurement or bridge a cut', async () => {
  const { scan, save } = scenario()
  for (let i = 0; i < 10; i++) {
    const opts = { background: grass, disk: [144 + 10 * i, 206 + 7 * i] }
    await scan(i * 66, null, opts)
    await scan(i * 66 + 33, null, opts)
  }
  const { events } = save()
  assert.equal(events.length, 1)
  assert.deepEqual(
    events[0].ball.map((p) => p.ms),
    Array.from({ length: 10 }, (_, i) => i * 66)
  )
  assert.deepEqual((await scan(700, null, { background: wall })).ball, [])
})
