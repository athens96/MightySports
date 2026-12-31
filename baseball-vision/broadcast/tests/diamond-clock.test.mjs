import test from 'node:test'
import assert from 'node:assert/strict'
import { diamondWatch } from '../public/diamond-watch.mjs'
import { watchExamples } from '../public/watch-examples.mjs'
import { observedTactic } from '../../../web/watch-plays.mjs'

test('누적 재생 시각에서 관측한 투구·스윙·출발은 직전 밀리초의 판독과 같다', () => {
  for (const hz of [20, 30, 59.94, 60, 120]) {
    const read = diamondWatch(watchExamples.practice)
    const exact = diamondWatch(watchExamples.practice)
    const kinds = new Set()
    let ms = 0
    for (let t = 0; t < 9; t += 1 / hz) {
      while ((ms + 1) / 1000 <= t) ms++
      const cue = read(t)
      assert.equal(cue.t, t)
      assert.ok(cue.at <= t)
      if (cue.board) assert.equal(cue.board.time, ms / 1000)
      const play = observedTactic(cue)
      assert.deepEqual(play, observedTactic(exact(ms / 1000)), hz + ' Hz · ' + t)
      if (play) kinds.add(cue.playEvidence.kind)
      for (const smooth of [false, true]) {
        const frame = read.frame(t, smooth)
        assert.equal(frame.ms, ms)
        assert.ok(frame.people.every(p => p.ms <= ms))
        assert.ok(frame.ball.every(p => p.ms <= ms))
      }
    }
    assert.deepEqual([...kinds], ['pitch', 'swing', 'departure'])
  }
})

test('정확한 밀리초는 보존하고 바로 앞 프레임에서 선수·공·자막을 앞당기지 않는다', () => {
  const read = diamondWatch(watchExamples.practice)
  for (const ms of [1800, 3733, 4004, 4167, 4200, 4300, 6100, 8500]) {
    const t = ms / 1000
    for (const smooth of [false, true]) {
      const frame = read.frame(t, smooth)
      assert.equal(frame.ms, ms)
      assert.deepEqual(read.frame(t + 1e-8, smooth), frame)
      for (const before of [t - 1e-8, t - 1e-12]) {
        assert.deepEqual(read.frame(before, smooth), read.frame((ms - 1) / 1000, smooth))
        assert.equal(read.frame(before, smooth, frame), null)
      }
      assert.equal(read.frame(t, smooth, frame), frame)
    }
  }
  assert.equal(read.frame(1.8 - 1e-12, true).people.length, 0)
  assert.ok(read.frame(1.8, true).people.length)
  assert.equal(read.frame(3.733 - 1e-12, true).ball.length, 0)
  assert.ok(read.frame(3.733, true).ball.length)
  assert.equal(read(4.199999999999993).board, undefined)
  assert.equal(read(4.2).playEvidence.kind, 'pitch')
  assert.equal(read(4.3 - 1e-12).playEvidence.kind, 'pitch')
  assert.equal(read(4.3).playEvidence.kind, 'swing')
  assert.deepEqual(read(8.5 - 1e-12).score, [2, 2])
  assert.deepEqual(read(8.5).score, [2, 4])
  const batting = diamondWatch(watchExamples.batting)
  assert.equal(batting(4.167 - 1e-12).board, undefined)
  assert.equal(batting(4.167).board.time, 4.167)
  assert.equal(batting(4.199999999999993).board.time, 4.199)
  assert.ok(observedTactic(batting(4.199999999999993)))
})

test('복기 캡처와 보정 프레임은 투구 확정 전에는 열리지 않는다', () => {
  const read = diamondWatch(watchExamples.practice)
  const cue = read(4.2)
  for (const smooth of [false, true]) {
    for (const t of [4.199999999999993, 4.2 - 1e-8]) {
      assert.deepEqual(read.motion({ ...cue, t }, { smooth }), [])
      assert.deepEqual(read.motion({ ...cue, captured: t }, { smooth }), [])
      assert.deepEqual(read.motion({ ...cue, t, captured: cue.t }, { smooth }), [])
    }
    const frames = read.motion(cue, { smooth })
    assert.ok(frames.length)
    for (const frame of frames) {
      assert.ok(frame.t <= cue.at)
      assert.equal(frame.board.time, frame.t)
      if (frame.preview) assert.equal(frame.preview.time, frame.t)
    }
  }
})
