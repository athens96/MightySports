import { test } from 'node:test'
import assert from 'node:assert/strict'
import { UniformTracker } from '../engine/uniform.mjs'
import { firstStance, besideFirstThrow, extendStance } from '../engine/field-players.mjs'
import { firstPixel } from '../engine/diamond.mjs'
import { emptyVision, validateVision, fieldSequence } from '../public/observations.mjs'
import { fieldPlays, replayCues, fieldText, baseCues } from '../public/field-plays.mjs'
import { indexReport } from '../public/time-index.mjs'
import { sideAt } from '../public/uniform-evidence.mjs'
import { replayScene } from '../public/park-scene.mjs'
import { measuredAt } from '../public/live.mjs'
import { gradeOne, targets } from './check-uniforms.mjs'

const pitchColor = [205, 35, 33],
  hitColor = [155, 155, 165],
  faded = [142, 65, 65]
const pixels = new Uint8ClampedArray(960 * 540 * 4)
const diamond = [-417, 844, 482, -231, -640, -174, 342]
const [x, foot] = firstPixel(diamond).map(Math.round)
const y = foot - 72
function pose(ms, color, u) {
  const q = new Array(24).fill(-1)
  for (const [i, v] of [
    [0, y - 35],
    [12, y + 8],
    [20, foot - 4]
  ])
    q.splice(i, 4, x - 12, v, x + 12, v)
  for (let j = y - 35; j < y + 9; j++)
    for (let i = x - 22; i < x + 23; i++) pixels.set(color, (j * 960 + i) * 4)
  u.note(pixels, q)
  return { ms, x, y, foot, joints: q, diamond }
}
function play(pitcher = pitchColor, batter = hitColor) {
  const u = new UniformTracker()
  const track = (c) => [800, 900, 1000, 1100].map((ms) => pose(ms, c, u))
  const pitch = {
    id: 1,
    kind: 'pitch',
    ms: 1000,
    startMs: 800,
    endMs: 1100,
    confirmed: 1100,
    view: 'plate',
    signals: ['plate'],
    ball: [],
    player: track(pitcher),
    platePlayers: { batter: track(batter) }
  }
  u.learn(pitch)
  u.cut(true)
  function subject(colors, step = 90) {
    const player = colors.map((v, i) => pose(1800 + i * step, v, u))
    const e = {
      id: 2,
      related: 1,
      kind: 'run',
      view: 'running',
      signals: ['legs'],
      ball: [],
      player,
      shotStart: 1500,
      startMs: 1800,
      ms: 1800,
      endMs: player.at(-1).ms,
      confirmed: player.at(-1).ms
    }
    u.update(e)
    return e
  }
  return { u, pitch, subject }
}
test('a uniform represents the comparison with this delivery, including reversed colours and true gaps', () => {
  for (const [p, b, expected] of [
    [pitchColor, hitColor, 'defense'],
    [hitColor, pitchColor, 'attack']
  ]) {
    const { u, pitch, subject } = play(p, b)
    const run = subject(Array(6).fill(faded))
    assert.equal(run.uniform?.role, expected)
    assert.equal(run.uniform.hits, 6)
    assert.equal(validateVision({ ...emptyVision(), events: [pitch, run] }), true)
    assert.deepEqual(Object.keys(run.uniform).sort(), ['hits', 'role', 'spans'])
    assert.equal(sideAt(run.uniform, 1799), undefined)
    assert.equal(sideAt(run.uniform, 1800), expected)
    assert.equal(sideAt(run.uniform, 2251), undefined)
    const scene = replayScene([pitch, run], 1980)
    assert.equal(scene.people[0].squad, expected)
    assert.equal(measuredAt([pitch, run], 1980).paths[0].color, expected === 'attack' ? '#ff997e' : '#69ffcf')
    const gap = subject([...Array(4).fill(faded), [0, 0, 0], [0, 0, 0], ...Array(4).fill(faded)])
    assert.equal(gap.uniform.spans.length, 2)
    assert.equal(sideAt(gap.uniform, 2160), undefined)
    assert.equal(replayScene([pitch, gap], 2160).people[0].squad, undefined)
    u.cut(false)
    assert.equal(subject(Array(7).fill(faded)).uniform, undefined)
  }
})
test('similar tops, single frames, dark patches, a changed actor or a wrong pitch never identify a team', () => {
  const { subject, u } = play()
  for (const colors of [
    Array(3).fill(faded),
    Array(5).fill([15, 15, 12]),
    [...Array(5).fill(faded), ...Array(5).fill(hitColor)]
  ])
    assert.equal(subject(colors).uniform, undefined)
  assert.equal(subject(Array(6).fill(faded), 245).uniform, undefined)
  assert.equal(play(hitColor, [135, 140, 155]).subject(Array(6).fill(hitColor)).uniform, undefined)
  const r = subject(Array(6).fill(faded))
  r.signals.push('batterRun')
  u.update(r)
  assert.equal(r.uniform, undefined)
  r.signals.pop()
  r.related = 3
  u.update(r)
  assert.equal(r.uniform, undefined)
})
test('a measured stance adds a second body but cannot create a runner, approach, or catch', () => {
  const { pitch, subject } = play()
  const stance = subject(Array(6).fill(faded))
  Object.assign(stance, { signals: ['basePose'], kind: 'stance' })
  const path = stance.player.map((p) => ({ ...p, id: 8 }))
  const end = path.at(-1).ms
  assert.equal(firstStance(path, end)?.length, 6)
  for (const invalid of [{ id: 3 }, { diamond: null }, { x: x + 300 }, { foot: null }, { joints: null }]) {
    assert.equal(firstStance([...path.slice(0, -1), { ...path.at(-1), ...invalid }], end), undefined)
  }
  const events = [pitch, stance]
  assert.ok(validateVision({ ...emptyVision(), events }))
  assert.deepEqual(fieldSequence(stance, events), [stance])
  assert.deepEqual(baseCues(events), [])
  assert.deepEqual(
    replayCues(events).map((a) => a.role),
    ['uniform']
  )
  const scene = replayScene(events, end)
  assert.equal(scene.people[0].running, false)
  const d = { analysis: { vision: { events } }, spans: [], events: [], counts: [] }
  const [s] = fieldPlays(d, indexReport(d))
  assert.equal(s.defense, true)
  assert.deepEqual(s.routes, [])
  assert.match(fieldText(s), /1루 주변 수비 자세/)
  assert.doesNotMatch(fieldText(s), /선수 이동|포구/)
  d.spans.push({ start: 1200, end: 1300, kind: 'advert' })
  assert.deepEqual(fieldPlays(d, indexReport(d)), [])
})
test('tampering with the interval, poses, pitch reference or count invalidates the archive', () => {
  const { pitch, subject } = play()
  const r = subject(Array(6).fill(faded))
  for (const change of [
    (_, e) => e.uniform.hits++,
    (_, e) => (e.uniform.role = 'home'),
    (_, e) => e.uniform.spans[0].last--,
    (_, e) => e.uniform.spans.push({ ...e.uniform.spans[0] }),
    (_, e) => delete e.player[0].joints,
    (_, e) => (e.related = null),
    (p) => delete p.platePlayers,
    (_, e) => e.signals.push('basePose'),
    (_, e) => (e.kind = 'stance')
  ]) {
    const events = structuredClone([pitch, r])
    change(...events)
    assert.equal(validateVision({ ...emptyVision(), events }), false)
  }
})
test('each measured torso counts only once at a marked instant, even if two players overlap', () => {
  const { pitch, subject } = play()
  const r = subject(Array(6).fill(faded))
  const point = [x, y - 18]
  const rows = gradeOne({ pa: 1, n: 54, pos: [point, point, null, null] }, [pitch, r])
  assert.equal(rows.length, 2)
  assert.equal(rows.filter((x) => x.event).length, 1)
  assert.equal(rows.filter((x) => x.correct === false).length, 1)
  assert.equal(targets.length, 20)
})

test('a throw can corroborate the location of a body by first even when jersey colours cannot separate teams', () => {
  const { pitch, subject } = play(hitColor, hitColor)
  const actor = subject(Array(6).fill(hitColor))
  const path = actor.player.map((p) => ({ ...p, id: 8 }))
  const axes = [1320, 678, -509, -303, -841, 184, 413]
  const pass = Array.from({ length: 9 }, (_, i) => ({
    ms: 1600 + i * 32,
    x: 417 + i * 5,
    y: 361 - i * 22.5,
    diamond: i < 8 ? [1195, 596, -456, -271, -753, 165, 370] : axes
  }))
  const poses = path.map((p) => ({
    ...p,
    x: 494,
    y: 176,
    foot: 222,
    joints: [481, 135, 507, 135, ...p.joints.slice(4)],
    diamond: axes
  }))
  const toss = { kind: 'throw', related: pitch.id, shotStart: 1500, ball: pass }
  const check = (t, p = poses) => besideFirstThrow(p, t, pitch, 1500)
  assert.ok(check(toss))
  for (const edit of [
    { related: 2 },
    { shotStart: 1300 },
    { kind: 'flight' },
    { ball: pass.slice(4) },
    { ball: pass.slice().reverse() },
    { ball: pass.map((p) => ({ ...p, ms: p.ms - 500 })) }
  ]) {
    assert.equal(check({ ...toss, ...edit }), false)
  }
  assert.equal(
    check(
      toss,
      poses.map((q) => ({ ...q, x: 800 }))
    ),
    false
  )
  const track = { event: { kind: 'stance', signals: ['besideThrow'], endMs: poses[1].ms }, points: poses }
  assert.deepEqual(extendStance(track, poses.slice(3)), poses.slice(2))
  poses[2].id = 16
  assert.equal(extendStance(track, poses.slice(3)), undefined)
  poses[2].id = 8
  const event = { ...actor, kind: 'stance', signals: ['besideThrow'], player: poses }
  const v = { ...emptyVision(), events: [pitch, event] }
  assert.ok(validateVision(v))
  const [s] = fieldPlays({ analysis: { vision: v } }, indexReport({ spans: [] }))
  assert.match(fieldText(s), /1루 곁 선수.*포구 미확인/)
  assert.equal(s.stances, undefined)
  assert.equal(s.defense, undefined)
  assert.equal(s.routes.length, 0)
  event.signals.push('basePose')
  assert.equal(validateVision(v), false)
})
