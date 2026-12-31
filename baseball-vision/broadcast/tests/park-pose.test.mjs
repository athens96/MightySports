import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { watchExamples } from '../public/watch-examples.mjs'
import { recordedClips } from '../public/recorded-clips.mjs'
import { diamondWatch } from '../public/diamond-watch.mjs'
import { platePose } from '../public/park-pose.mjs'
import { watchPark } from '../public/park-renderer.mjs'

const batting = diamondWatch(watchExamples.batting)
const pitching = diamondWatch(watchExamples.pitching)
const actor = (read, t, role) => read.frame(t, true).people.find((p) => p.role === role)
const stance = (read, t, role) => platePose(actor(read, t, role), 0.47)
const distance = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]))
const pixels = (c) => Buffer.from(c.data())
const modes = ['tilt', 'follow', 'real']

test('실측 손 이동과 어깨 회전으로 준비·내림·회수가 이어지고 두 손은 같은 배트를 잡는다', () => {
  const poses = [3.9, 4.1, 4.3].map((t) => stance(batting, t, 'batter'))
  const [ready, down, finish] = poses
  const tip = (pose) => pose.shaft(0.68)
  assert.ok(tip(ready)[0] > 0.35 && tip(down)[0] < -0.45 && tip(finish)[0] < -0.4)
  assert.ok(tip(ready)[1] - tip(down)[1] > 0.7 && tip(finish)[1] - tip(down)[1] > 0.6)
  assert.ok(distance(ready.belt, down.belt) > 0.07 && Math.abs(ready.twist - finish.twist) > 1)
  assert.ok(stance(batting, 3.25, 'batter').limb(-1).ankle[1] > ready.limb(-1).ankle[1] + 0.07)
  let previous
  for (let i = 0; i <= 42; i++) {
    const pose = stance(batting, 3.65 + i / 60, 'batter')
    assert.ok(Math.abs(distance(pose.shaft(0), tip(pose)) - 0.68) < 1e-9)
    assert.deepEqual(pose.limb(-1).hand, pose.shaft(0.075))
    assert.deepEqual(pose.limb(1).hand, pose.shaft(0))
    if (previous) assert.ok(distance(tip(previous), tip(pose)) < 0.5)
    previous = pose
  }
})

test('기록 양쪽 타석에서 배트가 몸의 반대쪽으로 이동하며 시점이나 공이 자세를 결정하지 않는다', () => {
  for (const [i, start, end, sign] of [
    [7, 52.32, 52.54, -1],
    [11, 126.46, 126.83, 1]
  ]) {
    const clip = recordedClips[i]
    const read = diamondWatch({ ...clip, actions: clip.analysis.vision.events })
    const first = actor(read, start, 'batter'),
      last = actor(read, end, 'batter')
    assert.equal(Math.sign(first.x), sign)
    assert.equal(Math.sign(last.x), sign)
    const ready = platePose(first, 0.47),
      through = platePose(last, 0.47)
    assert.ok(ready.shaft(0.68)[0] * sign < 0 && through.shaft(0.68)[0] * sign > 0)
    assert.ok(distance(ready.shaft(0.68), through.shaft(0.68)) > 0.8)
    const scene = read.frame(end, true)
    const before = structuredClone(scene)
    for (const mode of modes) {
      const canvas = createCanvas(200, 130)
      watchPark(canvas, mode, scene)
      const still = pixels(canvas)
      watchPark(canvas, mode, { ...scene, ball: [] })
      assert.ok(!pixels(canvas).equals(still))
      watchPark(canvas, mode, scene)
      assert.ok(pixels(canvas).equals(still))
    }
    assert.deepEqual(scene, before)
  }
})

test('실측 번트 구간에만 두 손을 벌리고 배트의 관측 기울기를 따른다', () => {
  const clip = recordedClips[6]
  const read = diamondWatch({ ...clip, actions: clip.analysis.vision.events })
  for (const t of [61.399, 61.401, 61.568, 61.602, 61.399]) {
    const batter = actor(read, t, 'batter')
    const pose = platePose(batter, 0.47)
    const wide = t >= 61.4 && t < 61.601
    assert.ok(Math.abs(distance(pose.limb(1).hand, pose.limb(-1).hand) - (wide ? 0.21 : 0.075)) < 1e-9)
    if (wide) {
      const rise = pose.shaft(0.68)[1] - pose.shaft(0)[1]
      assert.ok(Math.abs(rise - 0.68 * Math.sin(batter.bunt.tilt)) < 1e-9)
    }
  }
})

test('정지·누락된 손은 공이 지나가도 강한 스윙을 만들지 않는다', () => {
  for (const missing of [false, true]) {
    const record = structuredClone(watchExamples.batting)
    for (const e of record.actions) {
      const series = e.kind === 'swing' ? e.player : e.platePlayers?.batter
      if (!series?.length) continue
      const first = structuredClone(series[0])
      for (const q of series) {
        if (missing) q.joints.fill(-1, 8, 12)
        else Object.assign(q, { x: first.x, y: first.y, joints: first.joints })
      }
    }
    const read = diamondWatch(record)
    for (const t of [3.9, 4.03, 4.15, 4.3]) {
      const p = actor(read, t, 'batter')
      assert.ok((p.gripTravel ?? 0) < 1e-9)
      const pose = platePose(p, 0.47)
      assert.ok(pose.shaft(0.68)[1] > pose.shaft(0)[1] + 0.33)
    }
  }
})

test('마운드 실측에서 들린 무릎·보폭·체중 이동·미트 회전이 구별되고 가려진 팔이 다시 들리지 않는다', () => {
  const [ready, lift, stride, reach] = [1.4, 2.5, 3, 3.3].map((t) => stance(pitching, t, 'pitcher'))
  assert.ok(lift.limb(-1).ankle[1] - ready.limb(-1).ankle[1] > 0.2)
  assert.ok(stride.limb(-1).ankle[2] - stride.limb(1).ankle[2] > 0.45)
  assert.ok(reach.chest[2] - lift.chest[2] > 0.25)
  assert.ok(stride.twist - reach.twist > 1)
  assert.ok(distance(stride.limb(1).hand, reach.limb(1).hand) > 0.55)
  assert.ok(distance(stride.limb(-1).hand, reach.limb(-1).hand) > 0.2)
  const low = stance(batting, 3.8, 'catcher').limb(-1).hand
  const high = stance(batting, 4.1, 'catcher').limb(-1).hand
  assert.ok(high[1] > low[1] + 0.09 && Math.abs(high[0] - low[0]) > 0.05)
  const frozen = stance(batting, 4.1, 'pitcher')
  for (const t of [4.13, 4.24, 4.37, 4.42]) {
    const held = stance(batting, t, 'pitcher')
    assert.deepEqual(held.limb(1), frozen.limb(1))
  }
})

test('실측 5 Hz에서도 손은 움직이고 300ms 간격의 표본에 없는 내림 동작은 재생 시각으로 채우지 않는다', () => {
  for (const step of [2, 3]) {
    const record = structuredClone(watchExamples.batting)
    for (const event of record.actions) {
      const thin = (series) => series.filter((_, i) => i % step === 0)
      if (event.kind === 'swing') event.player = thin(event.player)
      if (event.platePlayers?.batter) event.platePlayers.batter = thin(event.platePlayers.batter)
      event.ball = []
    }
    const read = diamondWatch(record)
    const scene = read.frame(4.1, true)
    assert.deepEqual(scene.ball, [])
    const pose = stance(read, 4.1, 'batter')
    assert.ok(step === 2 ? pose.shaft(0.68)[1] < 0.5 : pose.shaft(0.68)[1] > 0.95)
    for (const mode of modes) {
      const canvas = createCanvas(220, 143)
      const options = { smooth: false, playing: false }
      watchPark(canvas, mode, scene, null, options)
      const before = pixels(canvas)
      for (const t of [4.3, 2.5, 3.75, 4.1]) watchPark(canvas, mode, read.frame(t, true), null, options)
      assert.ok(before.equals(pixels(canvas)))
    }
  }
})

test('7.8초 상대 위치의 미확인 선수는 담장·베이스·전술선 없이 표시하고 보정된 화면으로 복귀한다', () => {
  const scene = batting.frame(7.8, true)
  assert.ok(scene.people.length && scene.people.every((p) => p.layout === 'relative' && !p.squad))
  const original = structuredClone(scene)
  const canvas = createCanvas(222, 144)
  for (const mode of modes) {
    const known = batting.frame(3.9, true)
    watchPark(canvas, mode, known)
    const before = pixels(canvas)
    assert.match(
      watchPark(canvas, mode, scene, { role: 'runner' }, { drawTactics: assert.fail }),
      /상대 위치 추정/
    )
    const data = pixels(canvas)
    let grass = 0
    for (let i = 0; i < data.length; i += 4) if (data[i + 1] > data[i] && data[i + 1] > data[i + 2]) grass++
    assert.ok(grass > canvas.width * canvas.height * 0.91)
    watchPark(canvas, mode, scene)
    assert.ok(data.equals(pixels(canvas)))
    watchPark(canvas, mode, known)
    assert.ok(before.equals(pixels(canvas)))
  }
  assert.deepEqual(scene, original)
})
