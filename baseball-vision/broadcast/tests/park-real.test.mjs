import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { diamondWatch } from '../public/diamond-watch.mjs'
import { paintRealPark, watchPark } from '../public/park-renderer.mjs'
import { replayScene } from '../public/park-scene.mjs'
import { recordedClips } from '../public/recorded-clips.mjs'
import { watchExamples } from '../public/watch-examples.mjs'

const orbit = { yaw: 0, tilt: 46, zoom: 1 }
const canvas = () => createCanvas(198, 135)
const pixels = (c) => Buffer.from(c.data())

test('실측 투구 → 타구 → 화면 전환 → 수비와 역탐색을 관전과 같은 리얼 3D로 그린다', () => {
  const actions = recordedClips[11].analysis.vision.events
  const original = structuredClone(actions)
  const mini = canvas(), watch = canvas()
  const draw = (ms) => {
    const frame = replayScene(actions, ms, { smooth: true })
    const scene = paintRealPark(mini, frame, { orbit })
    const caption = watchPark(watch, 'real', frame)
    if (caption) assert.ok(pixels(mini).equals(pixels(watch)), String(ms))
    return scene
  }
  const incoming = draw(1200).ball.at(-1)
  assert.ok(incoming.z > draw(1350).ball.at(-1).z)
  assert.equal(draw(1400).ball.at(-1).z, 0)
  const contact = draw(1500).ball.at(-1)
  assert.equal(contact.layout, 'contact')
  const hit = draw(1650)
  assert.ok(hit.ball.at(-1).z > contact.z)
  assert.ok(hit.ball.every((p) => p.ms >= 1500))
  const before = pixels(mini)
  const cut = draw(2000)
  assert.deepEqual(cut.people, [])
  assert.deepEqual(cut.ball, [])
  assert.ok(!pixels(mini).equals(before))
  const field = draw(2250)
  assert.ok(field.people.length)
  assert.ok(field.ball.length && field.ball.every((p) => p.ms >= 2133 && p.layout === 'relative'))
  assert.deepEqual(draw(1650), hit)
  assert.ok(pixels(mini).equals(before))
  assert.deepEqual(actions, original)
})

test('투구와 타격 예제의 미확인 결과를 유지하고 연습 점수는 가상 자막으로 구분한다', () => {
  const pitch = diamondWatch(watchExamples.pitching)
  const bat = diamondWatch(watchExamples.batting)
  const practice = diamondWatch(watchExamples.practice)
  const c = canvas()
  for (const [read, t] of [[pitch, 3.35], [bat, 4.05], [practice, 4.05]]) {
    const frame = read.frame(t, true)
    assert.ok(paintRealPark(c, frame, { orbit }).ball.length)
    const saved = pixels(c)
    const missing = read.frame(5.6, true)
    assert.equal(paintRealPark(c, missing, { orbit }).ball.length, 0)
    assert.ok(!pixels(c).equals(saved))
    if (read !== pitch) assert.ok(missing.people.some(p => p.role === 'moving'))
    paintRealPark(c, read.frame(t, true), { orbit })
    assert.ok(pixels(c).equals(saved))
  }
  assert.equal(pitch.frame(10, true), null)
  for (const t of [4.1, 5.6, 8.7, 10]) {
    assert.equal(pitch(t).score, undefined)
    assert.equal(bat(t).score, undefined)
  }
  assert.deepEqual(practice(8.4).score, [2, 2])
  assert.deepEqual(practice(8.7).score, [2, 4])
  assert.deepEqual(practice(8.7).tags, ['가상 자막'])
})

test('제외한 측정값은 투수와 공으로 되살리지 않고 컷 이전의 잔상도 남기지 않는다', () => {
  const pitch = watchExamples.pitching.actions[0]
  const rejected = { ...pitch, review: 'reject' }
  for (const smooth of [true, false]) {
    const at = (events) => replayScene(events, 3350, { smooth })
    assert.ok(at([pitch]).ball.length)
    assert.deepEqual(at([rejected]).people, [])
    assert.deepEqual(at([rejected]).ball, [])
    assert.deepEqual(at([pitch, { ...rejected, shotStart: 3340, startMs: 3340 }]).ball, [])
    assert.deepEqual(at([{ ...pitch, ball: [] }]).ball, [])
  }
})
