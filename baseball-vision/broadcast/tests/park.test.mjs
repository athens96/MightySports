import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createCanvas } from '@napi-rs/canvas'
import { DiamondTracker, fitDiamond, fitLane, foulLines, moundOval } from '../engine/diamond.mjs'
import { camera, paintPark, paintPlay } from '../public/park-renderer.mjs'
import {
  base,
  bases,
  nearBase,
  fieldPoint,
  firstApproach,
  mound,
  displayDelay,
  LiveScene,
  replayScene,
  previewScene,
  previewLength
} from '../public/park-scene.mjs'
import { validateVision, visibleEvents } from '../public/observations.mjs'

test('outgoing plate view cancels camera movement without inventing a landing, linking a cut or moving the archive pixels', () => {
  const event = (dx, dy) => ({
    kind: 'contact',
    view: 'plate',
    startMs: 1000,
    endMs: 1150,
    ball: [0, 1, 2, 3].map((k) => ({
      ms: 1000 + 50 * k,
      x: 510 + k * (42 + dx),
      y: 245 + k * (dy - 17),
      pan: [dx * k, dy * k]
    })),
    player: []
  })
  const e = event(-8, 17)
  const saved = structuredClone(e)
  const a = replayScene([event(0, 0)], 1150).ball
  const b = replayScene([e], 1150).ball
  assert.deepEqual(a, b)
  assert.equal(a[0].z, 0)
  assert.equal(a[0].x, 0)
  assert.equal(a[3].layout, 'contact')
  assert.ok(a[3].x < a[2].x && a[3].z > a[2].z && a[3].y > a[2].y)
  assert.ok(Math.abs(a[2].x - 2 * a[1].x) < 0.01)
  assert.equal(replayScene([e], 1125).ball.at(-1).x, -2.5)
  assert.deepEqual(replayScene([e], 1450).ball, b)
  assert.deepEqual(replayScene([e], 1580).ball, [])
  assert.deepEqual(replayScene([e, { ...e, startMs: 1200, shotStart: 1200, ball: [] }], 1200).ball, [])
  assert.deepEqual(e, saved)
})

test('automatically frame a calibrated base, release on ambiguous or distant movement and centre it when rotated', () => {
  for (const [bag, [x, z]] of bases.entries()) {
    const p = { x, z, layout: 'diamond', role: 'moving' }
    const shot = { people: [p], ball: [] }
    assert.equal(nearBase(shot), bag)
    assert.equal(nearBase({ people: [{ ...p, x: x + 11 }], ball: [] }, bag), bag)
    assert.equal(nearBase({ people: [p, { ...p, x: x + 17 }], ball: [] }, bag), null)
    assert.equal(nearBase({ people: [{ ...p, layout: 'relative' }], ball: [] }, bag), null)
    assert.equal(nearBase({ people: [], ball: [p] }, bag), null)
    assert.equal(nearBase({ people: [p], ball: [{ ...p, layout: 'relative' }] }, bag), null)
    assert.equal(nearBase({ people: [p], ball: [{ ...p, z: z + 25 }] }, bag), null)
    for (const tilt of [25, 46, 73])
      for (const yaw of [-45, 0, 45]) {
        const [u, v] = camera({ yaw, tilt, bag })(x, 0, z)
        assert.ok(Math.hypot(u - 220, v - 150) < 35)
      }
  }
})

const saved = (name) =>
  JSON.parse(readFileSync(new URL('../../docs/broadcast/mbc-' + name + '.json', import.meta.url))).analysis
    .vision
function ground(draw) {
  const ctx = createCanvas(960, 540).getContext('2d')
  ctx.fillStyle = '#4d963d'
  ctx.fillRect(0, 0, 960, 540)
  ctx.fillStyle = '#c78958'
  const line = (x1, y1, x2, y2) => {
    ctx.beginPath()
    ctx.moveTo(x1, y1)
    ctx.lineTo(x2, y2)
    ctx.strokeStyle = 'white'
    ctx.lineWidth = 2.5
    ctx.stroke()
  }
  draw(ctx, line)
  return ctx.getImageData(0, 0, 960, 540).data
}

test('the two baselines determine orientation and home, independently of which line is longer', () => {
  const pixels = ground((ctx, line) => {
    ctx.beginPath()
    ctx.ellipse(480, 268, 53, 17, 0, 0, Math.PI * 2)
    ctx.fill()
    line(60, 252, 480, 400)
    line(480, 400, 930, 241)
  })
  const oval = moundOval(pixels),
    lines = foulLines(pixels)
  assert.ok(oval && lines.length >= 2)
  const fit = fitDiamond(oval, lines)
  assert.ok(fit)
  assert.deepEqual(fit, fitDiamond(oval, [lines[1], lines[0]]))
  assert.ok(Math.abs(fit[0] - 480) < 3 && Math.abs(fit[1] - 400) < 3)
  assert.ok(fit[2] > 0 && fit[4] < 0)
  assert.equal(fitDiamond(oval, lines.slice(0, 1)), undefined)
  assert.equal(fitDiamond(oval, [lines[0], lines[0]]), undefined)
  const tracker = new DiamondTracker()
  const f = { ms: 0, cut: true, grass: 0.75, clay: 0.11, dx: 0, dy: 0 }
  assert.deepEqual(tracker.update(f, pixels), fit)
  const moved = tracker.update({ ...f, ms: 32, dx: 11, dy: 3, cut: false }, pixels)
  assert.equal(moved[0], fit[0] + 11)
  assert.equal(moved[1], fit[1] + 3)
  const patch = [{ ms: 0 }, { ms: 32 }]
  tracker.attach(patch)
  assert.deepEqual(
    patch.map((p) => p.diamond),
    [fit, moved]
  )
  assert.equal(tracker.update({ ...f, ms: 2000, clay: 0, cut: false }, pixels), null)
  assert.equal(tracker.update({ ...f, ms: 2050, clay: 0 }, pixels), null)
  assert.equal(tracker.history.size, 0)
})

test('a tight first-base view needs a shorter, offset running lane', () => {
  const baseline = (_, line) => line(160, 80, 840, 420)
  assert.equal(fitLane(ground(baseline)), undefined)
  const fit = fitLane(
    ground((c, line) => {
      baseline(c, line)
      line(510, 224, 825, 381.5)
    })
  )
  assert.ok(fit)
  const atFirst = replayScene(
    [
      {
        kind: 'run',
        startMs: 0,
        endMs: 33,
        ball: [],
        player: [{ ms: 0, x: 470, y: 212, foot: 235, diamond: fit }]
      }
    ],
    0
  ).people[0]
  assert.ok(Math.hypot(atFirst.x - base, atFirst.z - base) < 1)
  assert.equal(
    fitLane(
      ground((_, line) => {
        line(200, 170, 810, 320)
        line(200, 120, 810, 270)
      })
    ),
    undefined
  )
})

test('a partly obscured running lane needs a nearby white base on the infield side and a second stripe', () => {
  const render = (mode) =>
    ground((ctx, line) => {
      ctx.fillRect(0, 212, 960, 328)
      line(160, 563.2, 930, 193.6)
      if (mode !== 'missing lane') line(520, 420.4, 606, 379.12)
      if (mode !== 'missing bag') {
        ctx.save()
        if (mode === 'elsewhere') ctx.translate(-210, 101)
        if (mode === 'outside') ctx.translate(0, 20)
        ctx.beginPath()
        ctx.moveTo(534, 369)
        ctx.lineTo(547, 363)
        ctx.lineTo(566, 367)
        ctx.lineTo(553, 376)
        ctx.fillStyle = 'white'
        ctx.fill()
        ctx.restore()
      }
      ctx.fillStyle = '#13274a'
      ctx.fillRect(0, 424, 860, 45)
    })
  for (const mode of ['missing lane', 'missing bag', 'elsewhere', 'outside'])
    assert.equal(fitLane(render(mode)), undefined, mode)
  const fit = fitLane(render('both'))
  assert.ok(fit)
  const p = fieldPoint({ x: 550, y: 370, diamond: fit })
  assert.ok(Math.hypot(p.x - base, p.z - base) < 0.45)
})

test('an approach toward first survives a camera pan but needs sustained forward movement along the lane', () => {
  const path = Array.from({ length: 9 }, (_, i) => {
    const pan = 14 * i
    const x = 390 + i * 22
    return {
      ms: 100 * i,
      diamond: [-417 - pan, 844, 482, -231, -640, -174, 342],
      x: x - pan,
      foot: Math.round(458 - 0.48 * (x - 390)),
      joints: Array(24).fill(2)
    }
  })
  assert.ok(firstApproach(path))
  assert.equal(firstApproach(path.slice(1, 6)), undefined)
  assert.equal(firstApproach(path.map((a, i) => ({ ...a, ms: i < 4 ? a.ms : a.ms + 900 }))), undefined)
  assert.equal(firstApproach(path.map((a, i) => ({ ...a, x: 550 - 14 * i, foot: 380 }))), undefined)
  assert.equal(firstApproach(path.map((a) => ({ ...a, foot: a.foot - 105 }))), undefined)
  assert.equal(firstApproach(path.map((a) => ({ ...a, joints: undefined }))), undefined)
})

test('home slide data approaches home in 3D and leaves its 2D evidence unchanged', () => {
  const v = saved('running'),
    { events } = v,
    before = structuredClone(v)
  assert.ok(validateVision(v))
  const early = replayScene(events, 30364),
    late = replayScene(events, 31031)
  assert.equal(early.people.length, 1)
  assert.equal(early.people[0].layout, 'diamond')
  assert.ok(early.people[0].x < -3 && early.people[0].z > 3)
  assert.ok(early.ball[0].z > 15)
  assert.equal(late.ball.length, 6)
  assert.ok(late.ball.at(-1).z < 7)
  assert.ok(Math.hypot(late.people[0].x, late.people[0].z) < 2.5)
  assert.equal(replayScene(events, 30363).ball.length, 0)
  assert.equal(replayScene(events, 32100).people.length, 0)
  assert.deepEqual(replayScene(events, 30364), early)
  assert.deepEqual(before, v)
})

test('a seek into an exclusion clears both markers and their hold, while panning keeps same-shot runners', () => {
  const { events } = saved('running')
  const spans = [{ kind: 'advert', start: 31370, end: 31400 }]
  const at = (ms) => replayScene(visibleEvents(events, spans, ms), ms)
  assert.ok(at(31365).ball.length && at(31365).people.length)
  assert.equal(at(31375).people.length, 0)
  assert.equal(at(31401).ball.length, 0)
  const movement = {
    kind: 'inplay',
    signals: ['panToField'],
    ms: 30700,
    startMs: 30700,
    endMs: 30700,
    player: [],
    ball: []
  }
  assert.equal(replayScene([...events, movement], 30800).people.length, 1)
  assert.equal(replayScene([...events, { ...movement, signals: ['cutToField'] }], 30800).people.length, 0)
})

test('ground metadata is optional and imported cameras cannot have a singular transform', () => {
  const v = saved('running')
  const p = v.events[0].player[0]
  for (const attr of [
    { pan: [0] },
    { pan: [0, 1e9] },
    { diamond: [0, 0, 1, 1, 2, 2, 50] },
    { diamond: [0, 0, 1, 1, 1, -1, 0] },
    { foot: 540 },
    { foot: '12' }
  ]) {
    const input = structuredClone(v)
    Object.assign(input.events[0].player[0], attr)
    assert.ok(!validateVision(input))
  }
  delete p.diamond
  delete p.foot
  assert.ok(validateVision(v))
  assert.equal(replayScene(v.events, p.ms).people[0].layout, 'relative')
  const next = v.events[0].player[1]
  assert.equal(replayScene(v.events, next.ms).people[0].path.length, 1)
})

test('the same ball progresses from mound to plate with no made-up pitch when missing', () => {
  const events = saved('plate').events
  const [pitch] = events,
    start = pitch.ball[0].ms,
    end = pitch.ball.at(-1).ms
  const at = (t) => replayScene(events, t)
  assert.equal(at(start - 1).ball.length, 0)
  assert.ok(at(start).ball[0].z > mound * 0.8)
  assert.ok(at(start + 50).ball.at(-1).z < at(start).ball[0].z)
  assert.equal(at(end).ball.at(-1).z, 0)
  assert.equal(at(end).people.filter((p) => p.role === 'batter').length, 1)
  assert.equal(replayScene([{ ...pitch, ball: [] }], start).ball.length, 0)
  const motion = saved('motion').events
  assert.equal(replayScene(motion, 55055).people.filter((p) => p.role === 'batter').length, 1)
})

test('the batter leaves the box once, with one basis for runners in the same view, until the cut', () => {
  const origin = { ms: 100, x: 610, y: 320, foot: 409 }
  const departure = {
    id: 3,
    kind: 'run',
    shotStart: 0,
    related: 1,
    signals: ['batterRun'],
    ball: [],
    startMs: 100,
    endMs: 300,
    player: [origin, { ...origin, ms: 200, x: 580 }, { ...origin, ms: 300, x: 551 }]
  }
  const field = {
    ...departure,
    id: 4,
    signals: [],
    player: departure.player.map((p) => ({ ...p, x: p.x + 130 }))
  }
  const swing = {
    kind: 'swing',
    related: 1,
    startMs: 0,
    endMs: 0,
    player: [{ ms: 0, x: 623, y: 319 }],
    ball: []
  }
  const events = [swing, departure, field]
  const before = replayScene(events, 70).people
  assert.equal(before.length, 1)
  assert.equal(before[0].role, 'batter')
  const people = replayScene(events, 250).people
  assert.equal(people.length, 2)
  assert.equal(people.filter((p) => p.fromBatter).length, 1)
  assert.equal(people[0].id, 'batter')
  assert.ok(people[0].x > before[0].x)
  assert.ok(people.every((p) => p.layout === 'plate' && p.running))
  assert.ok(people[1].x < people[0].x)
  const other = {
    ...field,
    id: 5,
    shotStart: 320,
    startMs: 320,
    endMs: 320,
    player: [{ ...origin, ms: 320 }]
  }
  const after = replayScene([...events, other], 320).people
  assert.equal(after.length, 1)
  assert.equal(after[0].layout, 'relative')
  assert.equal(after[0].fromBatter, undefined)
})

test('live input shares one delayed clock for players and ball and clears on a cut, gap or exclusion', () => {
  const feed = new LiveScene()
  function frame(ms, start = 0) {
    const camera = { start, x: Math.round(ms / 10), y: 0 }
    return {
      ms,
      camera,
      view: 'running',
      ballKind: 'flight',
      people: [
        { id: 1, role: 'moving', x: 220 + ms / 4 + camera.x, y: 180, w: 12, h: 24 },
        { id: 2, role: 'player', x: 170 + camera.x, y: 200, w: 15, h: 29 }
      ],
      ball: ms < 200 ? [] : [0, 50, 100, 150, 200].map((t) => ({ ms: t, x: 400 + t, y: 240 }))
    }
  }
  let scene
  for (let i = 0; i <= displayDelay; i += 50) scene = feed.update(frame(i))
  assert.equal(scene.ms, 0)
  assert.equal(scene.people.length, 2)
  assert.equal(scene.ball.length, 1)
  const later = feed.update(frame(displayDelay + 75))
  assert.equal(later.ms, 75)
  assert.equal(later.ball.at(-1).ms, 75)
  assert.equal(later.people[0].ms, 75)
  assert.ok(later.people[0].x > scene.people[0].x)
  assert.equal(later.people[1].x, scene.people[1].x)
  assert.ok(later.ball.at(-1).x > scene.ball[0].x)
  assert.equal(feed.update(frame(400, 400)).people.length, 0)
  assert.equal(feed.update(frame(1000, 400)).ball.length, 0)
  assert.deepEqual(feed.update({ view: 'blocked', ms: 1010 }), { ms: 1010, ball: [], people: [] })
  assert.equal(feed.frames.length, 0)
})

test('orbit preserves the diamond, height moves the ball upward, and the cached field stays clean', () => {
  const park = createCanvas(440, 300)
  const ctx = park.getContext('2d')
  const view = camera()
  const home = view(0, 0, 0),
    first = view(base, 0, base)
  assert.ok(first[0] > home[0] && first[1] < home[1])
  assert.ok(view(0, 5, mound)[1] < view(0, 0, mound)[1])
  assert.ok(camera({ infield: true })(base, 0, base)[0] > first[0])
  for (const yaw of [-45, 0, 45])
    for (const tilt of [25, 46, 73]) {
      const project = camera({ yaw, tilt })
      for (const [x, z] of [
        [0, 0],
        [0, 117],
        [69, 69],
        [-69, 69],
        [base, base]
      ]) {
        const [u, v] = project(x, 0, z)
        assert.ok(u >= 0 && u < 440 && v >= 0 && v < 300)
      }
    }
  paintPark(ctx, view)
  const before = park.toBuffer('image/png')
  const actors = createCanvas(440, 300).getContext('2d')
  for (const ms of [0, 1100, 1500, 2000, 4540, previewLength]) {
    const scene = previewScene(ms)
    assert.equal(scene.people.length, 10)
    actors.drawImage(park, 0, 0)
    paintPlay(actors, view, scene)
    if (scene.ball.length) {
      const p = scene.ball.at(-1),
        [x, y] = view(p.x, p.y, p.z)
      const [r, g, b] = actors.getImageData(Math.floor(x), Math.floor(y), 1, 1).data
      assert.ok(r >= 240 && g >= 213 && b >= 85)
    }
  }
  assert.deepEqual(before, park.toBuffer('image/png'))
})
