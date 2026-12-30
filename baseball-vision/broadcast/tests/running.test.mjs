import assert from 'node:assert/strict'
import test from 'node:test'
import { createCanvas } from '@napi-rs/canvas'
import { width, height } from '../engine/field.mjs'
import { PlayDetector } from '../engine/plays.mjs'
import { FieldPlayers } from '../engine/field-players.mjs'
import { measuredAt } from '../public/live.mjs'
import { countsFor, emptyVision, fieldSequence, validateVision } from '../public/observations.mjs'

const canvas = createCanvas(width, height)
const brush = canvas.getContext('2d')

function field(paint) {
  brush.fillStyle = '#548c3e'
  brush.fillRect(0, 0, width, height)
  brush.fillStyle = '#ac6041'
  brush.fillRect(0, 265, width, 165)
  brush.fillStyle = '#ecece4'
  brush.fillRect(0, 477, width, 5)
  paint?.(brush)
  return brush.getImageData(0, 0, width, height).data
}

function runner(ctx, x, y, i, split = false) {
  ctx.fillStyle = '#162438'
  ctx.fillRect(x - 4, y - 18, 8, 7)
  ctx.fillStyle = '#efefee'
  ctx.fillRect(x - 6, y - (split ? 7 : 11), 12, 15)
  const stride = i % 4 < 2 ? 3 : 12
  for (const side of [-1, 1]) {
    ctx.beginPath()
    ctx.moveTo(x + side * 2, y + 5)
    ctx.lineTo(x + side * stride, y + 16)
    ctx.lineWidth = 5
    ctx.strokeStyle = '#efefee'
    ctx.stroke()
  }
}

function watch(opts = {}) {
  const game = new PlayDetector(opts)
  const events = new Map()
  return {
    async frame(i, paint, blocked, pending) {
      const res = await game.scan(i * 33, field(paint), blocked, pending)
      for (const e of res.events) events.set(e.id, structuredClone(e))
      return res
    },
    saved() {
      const result = {
        ...emptyVision(),
        events: [...events.values()].sort((a, b) => a.ms - b.ms || a.id - b.id),
        stats: { ...game.stats, dropped: 0 }
      }
      assert.ok(validateVision(result))
      return result
    }
  }
}

test('two distant runners and a faint intermittent ball remain independent in one shot', async () => {
  const { frame, saved } = watch({ detect: async () => [] })
  const seen = [2, 7, 12, 17, 21, 22]
  let res
  for (let i = 0; i < 24; i++) {
    res = await frame(i, (c) => {
      runner(c, 200 + 7 * i, 321, i, true)
      runner(c, 795 - 6 * i, 360, i)
      if (seen.includes(i)) {
        c.fillStyle = '#a3a3a3'
        c.fillRect(310 + 6 * i, 124 + 4 * i, 2, 2)
      }
    })
  }
  const { stats, events } = saved()
  const runs = events.filter((e) => e.kind === 'run')
  const ball = events.find((e) => e.kind === 'flight')
  assert.equal(res.view, 'running')
  assert.ok(stats.runningFrames > 10)
  assert.equal(res.people.length, 2)
  assert.equal(new Set(res.people.map((p) => p.id)).size, 2)
  assert.ok(res.people.every((p) => p.role === 'moving' && p.trail.length >= 5 && !p.joints))
  assert.equal(runs.length, 2)
  assert.ok(runs.every((e) => e.signals.includes('silhouette') && e.player.every((p) => !p.joints)))
  assert.ok(runs[0].player.at(-1).x > runs[0].player[0].x)
  assert.ok(runs[1].player.at(-1).x < runs[1].player[0].x)
  assert.deepEqual(ball.signals, ['infieldBall'])
  assert.deepEqual(res.ball, ball.ball)
  assert.deepEqual(
    ball.ball.map((p) => p.ms),
    seen.map((i) => i * 33)
  )
  for (const p of ball.ball) {
    assert.ok(Math.abs(p.x - 310 - (6 * p.ms) / 33) <= 1)
    assert.ok(Math.abs(p.y - 124 - (4 * p.ms) / 33) <= 1)
  }
  assert.deepEqual(countsFor(events), { pitch: 0, swing: 0, bunt: 0, field: 2, ball: 1, checked: 0, total: 3 })
  const group = fieldSequence(ball, events)
  assert.equal(group.length, 3)
  assert.equal(measuredAt(group, 600).paths.length, 2)
  assert.equal(measuredAt(group, 600).ball.length, 4)
  assert.equal(measuredAt(group, 50).ball.length, 0)
  runs[0].review = 'reject'
  assert.equal(fieldSequence(ball, events).length, 2)
  assert.deepEqual(fieldSequence(runs[0], events), [])
})

test('stopping at a base separates two runs by the same player in the same shot', async () => {
  const { frame, saved } = watch()
  for (let i = 0; i <= 108; i++) {
    const steps = Math.min(20, i) + Math.max(0, i - 83)
    await frame(i, (c) => runner(c, 170 + 7 * steps, 317, steps))
  }
  const runs = saved().events.filter((e) => e.kind === 'run')
  assert.equal(runs.length, 2)
  assert.equal(runs[0].shotStart, runs[1].shotStart)
  assert.ok(runs[0].endMs < runs[1].startMs)
  assert.equal(measuredAt(runs, 68 * 33).paths.length, 0)
  assert.deepEqual(fieldSequence(runs[0], runs), [runs[0]])
})

test('a busy screen worker keeps all tiny ball samples, then restores the pose cadence', async () => {
  const { frame, saved } = watch({ detect: async () => [] })
  const seen = [2, 7, 12, 17, 21, 22]
  for (let i = 0; i < 24; i++) {
    await frame(
      i,
      (ctx) => {
        runner(ctx, 230 + i * 7, 350, i)
        if (!seen.includes(i)) return
        ctx.fillStyle = '#a3a3a3'
        ctx.fillRect(310 + 6 * i, 124 + 4 * i, 2, 2)
      },
      null,
      3
    )
  }
  const { stats, events } = saved()
  assert.ok(stats.poseFrames < 6)
  assert.ok(stats.runningFrames > 0)
  assert.deepEqual(
    events.flatMap((e) => e.ball.map((p) => p.ms)),
    seen.map((i) => i * 33)
  )
  for (let i = 24; i < 31; i++) await frame(i)
  assert.ok(saved().stats.poseFrames >= stats.poseFrames + 2)
})

test('a sparse three-point ball needs a moving player and slow capture cadence', async () => {
  for (const mode of ['runner', 'no-runner', 'full-rate', 'off-course']) {
    const { frame, saved } = watch()
    for (let i = 0; i <= 24; i += mode === 'full-rate' ? 1 : 2) {
      await frame(i, (c) => {
        if (mode !== 'no-runner') runner(c, 200 + 6 * i, 321, i)
        if ([2, 12, 22].includes(i)) {
          c.fillStyle = '#a3a3a3'
          c.fillRect(310 + 6 * i, 124 + 4 * i + (i === 12 && mode === 'off-course' ? 37 : 0), 2, 2)
        }
      })
    }
    const balls = saved().events.flatMap((e) => e.ball)
    assert.deepEqual(
      balls.map((p) => p.ms),
      mode === 'runner' ? [66, 396, 726] : [],
      mode
    )
  }
})

test('an infield bounce joins two segments only at a shared observation', async () => {
  const { frame, saved } = watch()
  await frame(0)
  for (let i = 1; i <= 18; i++) {
    await frame(i, (c) => {
      c.fillStyle = '#f7f7fa'
      c.fillRect(454, 210 - 4 * Math.abs(i - 9), 2, 2)
    })
  }
  const { events } = saved()
  assert.equal(events.length, 1)
  const [e] = events
  assert.equal(e.kind, 'flight')
  assert.equal(e.ball.length, 18)
  assert.equal(e.ball.filter((p) => p.ms === 9 * 33).length, 1)
  assert.ok(e.ball[0].y < e.ball[8].y && e.ball[8].y > e.ball.at(-1).y)
})

test('a commercial or input gap discards both partial tracks and active trails', async () => {
  const { frame, saved } = watch()
  const paint = (i) => (c) => {
    runner(c, 230 + i * 7, 350, i)
    c.fillStyle = '#fafafe'
    if (i % 3 === 1) c.fillRect(140 + 11 * i, 163 + 2 * i, 2, 2)
  }
  for (let i = 0; i < 7; i++) await frame(i, paint(i))
  const blocked = await frame(7, paint(7), 'advert')
  assert.deepEqual([blocked.view, blocked.people, blocked.ball], ['blocked', [], []])
  for (let i = 8; i < 14; i++) await frame(i, paint(i))
  assert.deepEqual(saved().events, [])
  for (let i = 24; i < 44; i++) await frame(i, paint(i))
  const before = saved()
  assert.ok(before.events.some((e) => e.kind === 'run'))
  assert.ok(before.events.some((e) => e.kind === 'flight'))
  assert.ok(before.events.every((e) => e.startMs >= 24 * 33))
  const gap = await frame(60, paint(60))
  assert.equal(gap.view, 'field')
  assert.deepEqual([gap.people, gap.ball], [[], []])
  assert.equal(gap.stats.gaps, before.stats.gaps + 1)
})

test('camera motion, stationary uniforms, a base and chalk produce no movement events', async () => {
  const tracker = new FieldPlayers()
  const { frame, saved } = watch()
  for (let i = 0; i < 20; i++) {
    const pan = 5 * i
    const paint = (c) => {
      runner(c, 150 + pan, 330, i)
      c.fillStyle = 'white'
      c.fillRect(520 + pan, 306, 15, 15)
      c.fillRect(0, 241, 960, 2)
    }
    const f = { field: true, grass: 0.46, clay: 0.32, exposure: 1, ms: i * 33, shift: { x: pan, y: 0 } }
    const { people, movers } = tracker.update(f, field(paint), [], false)
    assert.equal(movers.length, 0)
    assert.ok(people.length <= 1)
    await frame(i, (c) => {
      runner(c, 150, 330, i)
      c.fillStyle = 'white'
      c.fillRect(520, 306, 15, 15)
      c.fillRect(0, 241, 960, 2)
      c.fillRect(650, 182, 2, 2)
    })
  }
  assert.deepEqual(saved().events, [])
})

test('a pitcher stays on the mound when a zoom moves the grass boundary with him', () => {
  const tracker = new FieldPlayers()
  for (let i = 0; i < 26; i++) {
    const x = 664 - i * 6,
      y = 199 + Math.floor(i / 3)
    const pixels = field((c) => {
      c.fillStyle = '#b6794b'
      c.beginPath()
      c.ellipse(x, y + 14, 60 + i * 0.38, 23, 0, 0, 2 * Math.PI)
      c.fill()
      runner(c, x, y, i)
    })
    const f = { field: true, grass: 0.56, clay: 0.29, ms: i * 33, exposure: 1, shift: { x: 0, y: 0 } }
    const { people, movers } = tracker.update(f, pixels, [], false)
    if (i > 3) assert.equal(people.length, 1)
    assert.equal(movers.length, 0)
  }
})

test('a runner approaching home uses knee and foot motion, not just changes in screen position', () => {
  for (const active of [true, false]) {
    const tracker = new FieldPlayers()
    const pixels = field()
    let result
    for (let i = 0; i < 9; i++) {
      const x = 478,
        y = 216 + 8 * i
      const stride = active && i % 2 ? 24 : 4,
        lift = active && i % 2 ? 34 : 4
      const joints = Array.from({ length: 17 }, () => ({ x, y, c: 1 }))
      joints[9].x -= 51
      joints[10].x += 51
      joints[15] = { x: x - stride, y: y + 120, c: 1 }
      joints[16] = { x: x + stride, y: y + 120 - lift, c: 1 }
      const body = { id: 2, role: 'player', x: x - 55, y: y - 140, w: 110, h: 280, joints }
      const f = { ms: i * 100, grass: 0.4, clay: 0.3, exposure: 1, shift: { x: 0, y: 0 } }
      result = tracker.update(f, pixels, [body], true)
    }
    assert.equal(result.people.length, 1)
    assert.equal(result.people[0].role, active ? 'moving' : 'player')
    assert.equal(result.movers.length, active ? 1 : 0)
    if (active) assert.equal(result.movers[0].running, 'legDrive')
  }
})

test('field sequence and validation respect shot bounds and old records', () => {
  const e = {
    id: 1,
    kind: 'run',
    view: 'running',
    ms: 400,
    startMs: 400,
    endMs: 700,
    confirmed: 700,
    shotStart: 300,
    signals: ['bodyTravel', 'legDrive'],
    ball: [],
    player: [
      { ms: 400, x: 105, y: 109 },
      { ms: 700, x: 188, y: 149 }
    ]
  }
  const ball = { ...e, id: 2, kind: 'flight', view: 'field', signals: ['infieldBall'], ball: e.player, player: [] }
  const v = { ...emptyVision(), events: [e, ball] }
  assert.ok(validateVision(v))
  assert.equal(fieldSequence(e, v.events).length, 2)
  ball.shotStart = 321
  assert.deepEqual(fieldSequence(e, v.events), [e])
  ball.shotStart = 701
  assert.equal(validateVision(v), false)
  delete e.shotStart
  delete ball.shotStart
  assert.ok(validateVision(v))
  assert.deepEqual(fieldSequence(e, v.events), [])
  v.stats.runningFrames = 1
  assert.equal(validateVision(v), false)
})
