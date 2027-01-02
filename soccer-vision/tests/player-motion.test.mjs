import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createCanvas } from '@napi-rs/canvas'
import { empty } from '../web/match.mjs'
import { fieldMotion, playerMotions } from '../web/motion.mjs'
import { soccerTactic, tacticInk } from '../../web/watch-map.mjs'
import { soccerReader } from '../web/commentary.mjs'
import { watchPitch } from '../web/pitch.mjs'
import { motionInfo, sampleMotion, joint } from '../../web/sport-motion.mjs'

const read = (name) => JSON.parse(readFileSync(new URL('../web/' + name + '.json', import.meta.url)))
const review = {
  anchors: [
    [29.56, 55.96],
    [23.14, 48.6]
  ]
}
function rigs(r, t, options, ed = empty()) {
  const m = fieldMotion(r, ed, t)
  return m ? playerMotions(r, ed, t, m.bodies, options) : new Map()
}
const at = (rig, i) => rig.project((...p) => p, 1, i, 0, 0)
const active = (list) => [...list.values()].find((q) => q.strike)?.strike

test('프리킥과 패스 복기는 발 관측 시각에 위상과 좌우가 맞고 실시간은 이탈을 기다린다', () => {
  for (const [name, t, id, key, contact] of [
    ['kick', 2.9, 2, 'torschuss', 0.895],
    ['demo', 17.5, 91, 'bg_pass', 1.317]
  ]) {
    const r = read(name),
      f = r.frames.find((q) => q.t === t),
      options = { anchors: [f.b.slice(4), r.frames[r.frames.indexOf(f) + 1].b.slice(4)] }
    const before = structuredClone(r)
    const rig = rigs(r, t, options).get(id)
    assert.equal(rig.strike.key, key)
    assert.equal(rig.strike.age, 0)
    assert.equal(rig.strike.mirror, false)
    assert.equal(rig.weight, 1)
    assert.equal(at(rig, 11)[2], sampleMotion(key, contact)[joint.RightFoot * 3 + 1])
    assert.equal(active(rigs(r, t)), undefined)
    assert.equal(active(rigs(r, t + 0.22)).id, id)
    assert.equal(active(rigs(r, t + 0.22, { checking: true })), undefined)
    const partial = { ...r, complete: false, events: [], frames: r.frames.filter((q) => q.t <= t) }
    assert.equal(active(rigs(partial, t)), undefined)
    partial.frames.push(...r.frames.filter((q) => q.t > t && q.t <= t + 0.22))
    assert.equal(active(rigs(partial, t + 0.22)).key, key)
    assert.deepEqual(r, before)
    const mirrored = read(name)
    mirrored.frames.find((q) => q.t === t).contact.foot = 'L'
    const left = rigs(mirrored, t, options).get(id)
    assert.equal(left.strike.mirror, true)
    assert.equal(at(left, 10)[2], at(rig, 11)[2])
    assert.equal(at(left, 11)[2], at(rig, 10)[2])
  }
})

test('공 보정·장면 전환·누락·다른 소유자와 경합에 킥을 만들지 않는다', () => {
  for (const change of [
    (f) => f.scene++,
    (f) => (f.period = 2),
    (f) => (f.p = f.p.filter((p) => p[0] !== 2)),
    (f) => (f.contact.track = 4),
    (f) => (f.contact.state = 'duel'),
    (f) => (f.owner = 4),
    (f) => (f.b[3] = 'flow')
  ]) {
    const r = read('kick')
    change(r.frames.find((f) => f.t === 2.9))
    assert.equal(active(rigs(r, 3.1, review)), undefined)
  }
  for (const patch of [{ skip: [[2.92, 2.95]] }, { balls: { 2.9: [0, 0] } }])
    assert.equal(active(rigs(read('kick'), 3.1, review, { ...empty(), ...patch })), undefined)
})

test('공중 공만으로 헤딩을 만들지 않고 확인된 같은 선수의 머리 근접 기록만 허용한다', () => {
  const r = read('kick'),
    f = r.frames.find((q) => q.t === 2.9)
  delete f.contact
  f.b = [838, 505, 0.9, 'air']
  r.events = []
  assert.equal(active(rigs(r, 3.02)), undefined)
  r.events.push({ id: 'head', source: 'manual', type: 'shot', scene: 2, t: 2.9, track: 2, note: '헤딩' })
  const rig = rigs(r, 3.02).get(2)
  assert.equal(rig.strike.key, 'kopfball')
  assert.ok(Math.abs(at(rig, 0)[2] - sampleMotion('kopfball', 1.233 + 0.12)[joint.LeftArm * 3 + 1]) < 1e-5)
  r.events[0].known = 3.3
  assert.equal(active(rigs(r, 3.02)), undefined)
})

test('달리기·드리블 주기와 골키퍼 준비는 보폭과 영상 시각을 따르고 짧은 누락에서 이어진다', () => {
  for (const [key, speed, owner] of [
    ['la_lauf', 7, null],
    ['la_traben', 2.6, null],
    ['la_dribbeln', 3, 7],
    ['tw_bereit', 0, null]
  ]) {
    const frames = Array.from({ length: 21 }, (_, i) => {
      const x = 20 + (i * speed) / 10
      return {
        map: true,
        scene: 1,
        state: 'play',
        t: i / 10,
        owner,
        b: [120, 150, 0.9, 'expert', x + 0.3, 35],
        p: i === 10 ? [] : [[7, 'A', speed ? 'player' : 'keeper', 100, 100, 140, 180, x, 35]]
      }
    })
    const r = { fps: 10, settings: {}, events: [], frames },
      ed = empty()
    const rig = rigs(r, 1).get(7)
    const phase = fieldMotion(r, ed, 1).bodies.get(7).phase
    const sample = sampleMotion(key, speed ? (phase / (2 * Math.PI)) * motionInfo(key).period : 1)
    const j = joint.LeftHand * 3
    const [x, y, z] = at(rig, 4)
    assert.ok(Math.hypot(x - sample[j + 2], y + sample[j], z - sample[j + 1]) < 0.001, key)
    rigs(r, 1.7)
    assert.deepEqual(at(rigs(r, 1).get(7), 4), [x, y, z])
    assert.notDeepEqual(at(rigs(r, 1.12).get(7), 4), [x, y, z])
  }
})

test('관전 3D 양쪽에서 같은 초에 복기 킥을 그리고 멈춤·역탐색은 재현되며 2D·동작 줄이기는 그대로다', () => {
  const r = read('kick'),
    ed = empty()
  const drawTactics = Object.assign(() => {}, review)
  for (const mode of ['tilt', 'real', 'flat']) {
    const c = createCanvas(684, 444)
    function paint(t, replay, smooth = true, reduced = false) {
      assert.ok(watchPitch(c, r, ed, mode, { t, playing: smooth, smooth, drawTactics, replay, reduced }))
      return c.toBuffer('image/png')
    }
    const normal = paint(2.82, false)
    const replay = paint(2.82, true)
    assert.equal(normal.equals(replay), mode === 'flat', mode)
    const paused = paint(2.82, true, false)
    paint(3.18, true)
    assert.ok(paused.equals(paint(2.82, true, false)))
    assert.ok(paint(2.82, true, false, true).equals(paint(2.82, false, false, true)))
  }
})

test('실제 19.8초 전술 복기에서 패스 91번만 준비하고 양쪽 3D에서 이를 표시한다', () => {
  const r = read('demo'),
    ed = empty()
  const cue = soccerReader()(r, ed, 19.8)
  const play = soccerTactic(cue)
  const drawTactics = tacticInk(play, 0.1, 17.45)
  const { anchors } = drawTactics
  assert.equal(active(rigs(r, 17.45, { anchors })).id, 91)
  assert.equal(active(rigs(r, 17.45, { anchors: [anchors[1], anchors[0]] })), undefined)
  for (const mode of ['tilt', 'real']) {
    const paint = (replay) => {
      const c = createCanvas(684, 444)
      assert.ok(watchPitch(c, r, ed, mode, { t: 17.45, smooth: true, drawTactics, replay }))
      return c.toBuffer('image/png')
    }
    assert.ok(!paint(true).equals(paint(false)))
  }
})

test('60Hz 복기에서 접촉 전후 발목은 같은 동작을 따라 움직인다', () => {
  const r = read('kick')
  let previous
  for (let frame = -8; frame <= 12; frame++) {
    const t = 2.9 + frame / 60
    const rig = rigs(r, t, review).get(2)
    const ankle = at(rig, 11)
    if (previous) assert.ok(Math.hypot(...ankle.map((q, i) => q - previous[i])) < 0.26)
    const expected = sampleMotion('torschuss', motionInfo('torschuss').contact + frame / 60)
    assert.ok(Math.abs(ankle[2] - expected[joint.RightFoot * 3 + 1]) < 0.00001)
    previous = ankle
  }
})

test('2.9초에는 직전과 같은 오른발 관측만 회복하고 공의 다음 경로나 킥 판정을 쓰지 않는다', () => {
  const r = read('kick'),
    ed = empty(),
    t = 2.9
  const { bodies } = fieldMotion(r, ed, t),
    body = bodies.get(2),
    before = structuredClone(body)
  const rig = playerMotions(r, ed, t, bodies).get(2)
  assert.equal(rig.strike, null)
  assert.ok(rig.pose[11][2] > 0.9)
  assert.ok(rig.pose[11][2] > body.pose[11][2])
  assert.deepEqual(rig.pose.slice(0, 11), body.pose.slice(0, 11))
  assert.deepEqual(body, before)
  assert.equal(rigs(r, 2.8).get(2).pose, undefined)
  assert.equal(rigs(r, 3).get(2).pose, undefined)
  assert.ok(rigs(r, 2.98).get(2).pose[11][2] < rig.pose[11][2])
  assert.equal(rigs(r, 3.1).get(2).strike.key, 'torschuss')
  const prefix = { ...r, complete: false, events: [], frames: r.frames.slice(0, 30) }
  const same = playerMotions(prefix, ed, t, bodies).get(2)
  assert.deepEqual(same.pose, rig.pose)
  assert.deepEqual(at(same, 13), at(rig, 13))
  const measured = fieldMotion(prefix, ed, t)
  assert.ok(measured.bodies.get(2).pose[11][2] > 0.9)
  assert.equal(playerMotions(prefix, ed, t, measured.bodies).get(2).pose, undefined)
  const noTouch = read('kick')
  delete noTouch.frames[29].contact
  const normal = rigs(noTouch, t).get(2)
  assert.deepEqual(at(normal, 12), at(rig, 12))
  assert.notDeepEqual(at(normal, 13), at(rig, 13))
  assert.equal(rigs(r, t, review).get(2).pose, undefined)
})

test('접촉 보완과 드리블은 보정·누락·경합·관전 보류를 건너뛰고 실제 이동은 유지한다', () => {
  const r = read('kick')
  for (const options of [{ suppressActions: true }, { checking: true }])
    assert.equal(rigs(r, 2.9, options).get(2).pose, undefined)
  for (const change of [
    (f) => (f.contact.weight = 0.2),
    (f) => (f.owner = 4),
    (f) => (f.contact.foot = 'L'),
    (f) => (f.contact.state = 'duel'),
    (f) => (f.ballReviewed = true),
    (f) => (f.b = []),
    (f) => (f.b[3] = 'manual'),
    (f) => (f.b[3] = 'flow'),
    (f) => f.scene++
  ]) {
    const record = read('kick')
    change(record.frames[28])
    assert.equal(rigs(record, 2.9).get(2)?.pose, undefined)
  }
  const d = read('demo'),
    t = 8.6
  const hand = (r, options, ed) => at(rigs(r, t, options, ed).get(2), 4)
  const run = hand(d, { suppressActions: true })
  assert.notDeepEqual(hand(d), run)
  assert.deepEqual(hand(d, { checking: true }), run)
  const f = d.frames.findLast((q) => q.t <= t)
  assert.deepEqual(hand(d, {}, { ...empty(), balls: { [f.t]: [] } }), run)
  for (const patch of [
    { b: [] },
    { b: f.b.with(3, 'flow') },
    { b: f.b.with(3, 'manual') },
    { ballReviewed: true },
    { contact: { state: 'duel' } },
    { owner: null },
    { owner: 3 }
  ]) {
    const record = read('demo')
    Object.assign(
      record.frames.find((q) => q.t === f.t),
      patch
    )
    assert.deepEqual(hand(record), run)
  }
})

test('프리킥 일반 재생에서 2.9초 발목 보완은 3D에만 보이며 동작 줄이기에서는 생략한다', () => {
  const r = read('kick'),
    ed = empty(),
    noTouch = read('kick')
  delete noTouch.frames[29].contact
  for (const mode of ['tilt', 'real', 'flat']) {
    const paint = (record, reduced = false) => {
      const canvas = createCanvas(684, 444)
      assert.ok(watchPitch(canvas, record, ed, mode, { t: 2.9, playing: true, smooth: true, reduced }))
      return canvas.toBuffer('image/png')
    }
    assert.equal(paint(r).equals(paint(noTouch)), mode === 'flat', mode)
    assert.ok(paint(r, true).equals(paint(noTouch, true)))
  }
})
