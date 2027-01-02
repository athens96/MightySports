import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { joint, sampleMotion } from '../../../web/sport-motion.mjs'
import { diamondWatch } from '../public/diamond-watch.mjs'
import { recordedClips } from '../public/recorded-clips.mjs'
import { watchExamples } from '../public/watch-examples.mjs'
import { LiveScene, replayScene } from '../public/park-scene.mjs'
import { platePose } from '../public/park-pose.mjs'
import { camera, paintPlay, paintRealPark, watchPark, watchParkAt } from '../public/park-renderer.mjs'

const pitcher = (scene) => scene.people.find((p) => p.role === 'pitcher')
const pitch = watchExamples.batting.actions[0]
const record = recordedClips[9]
const read = diamondWatch({ ...record, actions: record.analysis.vision.events })
const canvas = () => createCanvas(420, 270)
const pixels = (c) => Buffer.from(c.data())

test('실측 좌우 무릎과 글러브를 구별하고 투구 기록 시각을 1.55초 손목과 맞춘다', () => {
  for (const [reader, t, side] of [
    [diamondWatch(watchExamples.pitching), 3.3, -1],
    [diamondWatch(watchExamples.batting), 3.5, 1],
    [read, 18.9, -1]
  ]) {
    for (const smooth of [false, true]) {
      const scene = reader.frame(t, smooth)
      assert.ok(scene.people.every((p) => !p.pitchCue || p.role === 'pitcher'))
      const player = pitcher(scene)
      const raw = sampleMotion('baseball', 1.55)
      for (const h of [0.4, 0.47]) {
        const pose = platePose(player, h)
        assert.equal(pose.direction, side)
        const arm = pose.limb(1),
          mitt = pose.limb(-1)
        assert.ok(Math.abs(arm.hand[2] - pose.belt[2] - raw[joint.RightHand * 3 + 2] * 0.59) < 1e-6)
        assert.ok(arm.hand[2] > arm.elbow[2] && arm.elbow[2] > arm.shoulder[2])
        assert.ok(side * mitt.hand[0] < 0 && side * arm.hand[0] > 0)
        assert.ok(mitt.ankle[1] < 0.06 && arm.ankle[1] > 0.08)
      }
      reader.frame(t + 0.3, smooth)
      reader.frame(t - 0.8, smooth)
      assert.deepEqual(reader.frame(t, smooth), scene)
    }
  }
})

test('일반·관전 양쪽 3D와 정지 복기에서 투수만 바뀌고 평면·동작 줄이기·공은 유지된다', () => {
  const scene = read.frame(18.9, true)
  const original = structuredClone(scene)
  const basic = structuredClone(scene)
  delete pitcher(basic).pitchCue
  for (const mode of ['normal', 'panel', 'tilt', 'follow', 'real', 'flat']) {
    const paint = (frame, reduced = false) => {
      const c = canvas()
      if (mode === 'normal') paintPlay(c.getContext('2d'), camera({ pitch: true }), frame, null, { reduced })
      else if (mode === 'panel') paintRealPark(c, frame, { reduced })
      else watchPark(c, mode, frame, null, { reduced })
      return pixels(c)
    }
    const before = paint(basic)
    assert.equal(before.equals(paint(scene)), mode === 'flat', mode)
    assert.ok(before.equals(paint(scene, true)), mode)
  }
  for (const mode of ['tilt', 'real']) {
    const c = canvas()
    const draw = (t, playing) => watchParkAt(c, mode, read, { t, playing, smooth: playing, review: true })
    draw(18.9, true)
    const still = pixels(c)
    draw(18.9, false)
    assert.ok(still.equals(pixels(c)))
    draw(19.1, true)
    assert.ok(!still.equals(pixels(c)))
    draw(18.9, true)
    assert.ok(still.equals(pixels(c)))
  }
  assert.deepEqual(scene, original)
})

test('한 표본 누락은 이어지고 정지·가림·장면 전환·타석 도착만으로 투구하지 않는다', () => {
  const player = pitch.player
  const at = (rows, patch = {}) => pitcher(replayScene([{ ...pitch, player: rows, ...patch }], pitch.ms))
  assert.deepEqual(at(player.filter((q) => q.ms !== 3300)).pitchCue, at(player).pitchCue)
  assert.ok(!at(player.map((q) => ({ ...q, joints: player[0].joints }))).pitchCue)
  assert.ok(!at(player.map((q) => ({ ...q, joints: q.joints.with(8, -1).with(10, -1) }))).pitchCue)
  assert.ok(!at(player.filter((q) => q.ms < 3200 || q.ms >= 3500)).pitchCue)
  assert.ok(!at(player, { signals: [...pitch.signals, 'cutArrival'] }).pitchCue)
  assert.ok(!at(player, { kind: 'repeat' }).pitchCue)
  assert.ok(!at(player, { preview: true }).pitchCue)
  const practice = JSON.parse(readFileSync(new URL('../../docs/broadcast/practice.json', import.meta.url)))
  assert.ok(!pitcher(replayScene(practice.analysis.vision.events, 3550)).pitchCue)
  assert.ok(pitcher(diamondWatch(watchExamples.practice).frame(3.55, true)).pitchCue)
  assert.ok(!pitcher(replayScene([pitch, { ...pitch, startMs: 3600, shotStart: 3600 }], 3700))?.pitchCue)
})

test('연속된 마무리와 정지 표본은 구분하고 다음 장면이나 긴 공백으로 넘기지 않는다', () => {
  const at = (event, ms) => pitcher(replayScene([event], ms, { smooth: true }))
  const release = platePose(at(pitch, 3500), 0.47)
  const through = platePose(at(pitch, 3700), 0.47)
  assert.ok(through.limb(1).hand[1] < release.limb(1).hand[1] - 0.15)
  assert.ok(through.limb(1).ankle[1] > release.limb(1).ankle[1])
  const cut = { ...pitch, player: pitch.player.filter((q) => q.ms <= 3500 || q.ms >= 3900) }
  assert.ok(!at(cut, 3900).pitchCue)
  const held = { ...pitch, player: pitch.player.filter((q) => q.ms <= 3500) }
  assert.deepEqual(at(held, 3700).pitchCue, at(held, 3500).pitchCue)
  const before = at(pitch, 3250).pitchCue
  const later = { ...pitch, player: pitch.player.filter((q) => q.ms <= 3250), ball: [] }
  assert.deepEqual(at(later, 3200).pitchCue, at(pitch, 3200).pitchCue)
  assert.ok(before.elapsed < 0)
})

test('실시간 지연 창에서 확인된 같은 투수만 투구하고 다른 ID와 카메라로 이어지지 않는다', () => {
  for (const smooth of [true, false]) {
    const live = new LiveScene({ smooth })
    for (const q of pitch.player.filter((q) => q.ms >= 3200 && q.ms <= 3800)) {
      const joints = Array.from({ length: 17 }, (_, i) => {
        const x = q.joints[2 * i - 10],
          y = q.joints[2 * i - 9]
        return { x, y, c: x >= 0 && y >= 0 ? 1 : 0 }
      })
      const body = { id: 1, role: 'pitcher', x: q.x - 40, y: q.y - 80, w: 80, h: 160, joints }
      live.update({
        ms: q.ms,
        view: 'plate',
        camera: { start: 0 },
        people: [body, { ...body, id: 2, x: body.x + 200 }],
        ball: [],
        events: q.ms === 3700 ? [pitch] : []
      })
    }
    const scene = live.at(3500)
    assert.deepEqual(pitcher(scene).pitchCue, pitcher(replayScene([pitch], 3500)).pitchCue)
    assert.ok(!scene.people.find((p) => p.id === 2).pitchCue)
    assert.deepEqual(live.at(3500), scene)
    live.update({ ms: 3900, view: 'blocked' })
    assert.deepEqual(live.at(3500).people, [])
  }
})

// Shift the measured poses so the opening at 3200 precedes both BS018
// releases. Feed separate worker snapshots through the 300 ms live delay.
function livePitch(smooth, early, release, before, after) {
  const live = new LiveScene({ smooth })
  const shift = (rows, offset) => rows.map((q) => ({ ...q, ms: q.ms + offset }))
  const player = shift(pitch.player, early - 3200)
  const ball = shift(pitch.ball, release - pitch.ball[0].ms)
  const provisional = { ...pitch, player, startMs: player[0].ms, endMs: player.at(-1).ms, ms: early, ball: [] }
  const confirmed = { ...provisional, ms: release, ball }
  function frame(ms, event, id = 1) {
    const q = player.findLast((q) => q.ms <= ms)
    const joints = Array.from({ length: 17 }, (_, i) => {
      const x = q.joints[2 * i - 10], y = q.joints[2 * i - 9]
      return { x, y, c: x >= 0 && y >= 0 ? 1 : 0 }
    })
    return {
      ms, view: 'plate', camera: { start: 0 },
      people: [{ id, role: 'pitcher', x: q.x - 40, y: q.y - 80, w: 80, h: 160, joints }],
      events: event ? [event] : [], ball: event?.ball ?? [], ballKind: 'pitch'
    }
  }
  const times = [before, after, release, ...player.map((q) => q.ms)]
  for (const ms of [...new Set(times)].sort((a, b) => a - b)) {
    if (ms >= early - 400 && ms < before + 300) live.update(frame(ms))
  }
  return { live, provisional, confirmed, frame }
}

test('BS018 실시간 두 투구의 임시 시각을 정정해도 팔은 한 번만 나가고 공 시각에 맞는다', () => {
  for (const smooth of [true, false]) {
    for (const [early, release, before, after] of [
      [9530, 9830, 9657, 9663],
      [31080, 31430, 31285, 31311]
    ]) {
      const { live, provisional, confirmed, frame } = livePitch(smooth, early, release, before, after)
      const snapshot = structuredClone(confirmed)
      const a = pitcher(live.update(frame(before + 300, provisional)))
      const b = pitcher(live.update(frame(after + 300, confirmed)))
      assert.equal(a.ms, before)
      assert.equal(b.ms, after)
      assert.ok(a.pitchCue.elapsed < 0 && a.pitchCue.weight > 0 && a.pitchCue.weight < 1)
      assert.ok(b.pitchCue.elapsed >= a.pitchCue.elapsed && b.pitchCue.elapsed < 0)
      assert.equal(a.pitchCue.direction, b.pitchCue.direction)
      const hand = (p) => platePose(p, 0.47).limb(1).hand
      assert.ok(Math.hypot(...hand(a).map((x, i) => x - hand(b)[i])) < 0.1)
      const contact = live.present(release)
      assert.equal(pitcher(contact).pitchCue.elapsed, 0)
      assert.equal(pitcher(contact).pitchCue.weight, 1)
      const follow = live.present(release + 50)
      assert.ok(pitcher(follow).pitchCue.elapsed > 0)
      assert.ok(follow.ball.length)
      const fresh = livePitch(smooth, early, release, before, after).live
      fresh.update(frame(before + 300))
      fresh.update(frame(after + 300, confirmed))
      assert.deepEqual(follow, fresh.present(release + 50))
      assert.deepEqual(confirmed, snapshot)
      assert.deepEqual(live.at(after), fresh.at(after))
    }
  }
})

test('공이 늦게 처음 보이면 현재 자세로 합류하고 정정된 선수와 맞지 않으면 이전 투구를 버린다', () => {
  const { live, provisional, confirmed, frame } = livePitch(true, 9530, 9830, 9890, 9900)
  const first = pitcher(live.update(frame(10190, provisional)))
  assert.ok(first.pitchCue.elapsed < 0)
  const late = pitcher(live.update(frame(10200, confirmed)))
  assert.equal(late.pitchCue.elapsed, 0.07)
  assert.equal(pitcher(live.present(10000)).pitchCue.elapsed, 0.17)
  const other = { ...confirmed, player: confirmed.player.map((q) => ({ ...q, x: q.x + 200 })) }
  assert.ok(!pitcher(live.update(frame(10310, other))).pitchCue)
})

test('기존 공 경로까지 교체하면 마지막 자세에서 새 시각을 기다리되 다른 투구에는 적용하지 않는다', () => {
  for (const same of [true, false]) {
    const { live, provisional, confirmed, frame } = livePitch(false, 9530, 9830, 9657, 9663)
    const initial = { ...provisional, ball: confirmed.ball.slice(0, 3).map((q) => ({ ...q, ms: q.ms - 300 })) }
    assert.equal(pitcher(live.update(frame(9957, initial))).pitchCue.elapsed, 0.127)
    const next = same ? confirmed : { ...confirmed, id: confirmed.id + 1 }
    assert.equal(pitcher(live.update(frame(9963, next))).pitchCue.elapsed, same ? 0.127 : -0.167)
    for (const ms of [10000, 10100, 10200]) live.update(frame(ms, next))
    assert.equal(pitcher(live.present(10030)).pitchCue.elapsed, 0.2)
  }
})
